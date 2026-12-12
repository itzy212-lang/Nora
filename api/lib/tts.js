// Read-aloud voice (Google Cloud Text-to-Speech, Gemini voices). Server side only: the credentials in
// GOOGLE_TTS_CREDENTIALS never leave the server and are never logged. Nothing here changes what Nora says,
// it only turns text that is already on screen into speech.
import crypto from 'node:crypto';

const SCOPE = 'https://www.googleapis.com/auth/cloud-platform';
const MAX_BYTES_PER_CALL = 3500; // the service allows 4,000 bytes of text per call

export function ttsConfigFromEnv(env = process.env) {
  const n = (v, d) => { const x = Number(v); return Number.isFinite(x) && x > 0 ? x : d; };
  return {
    disabled: env.TTS_DISABLED === '1',
    credentials: env.GOOGLE_TTS_CREDENTIALS || '',
    region: (env.GOOGLE_TTS_REGION || 'eu').toLowerCase(),      // 'eu', 'us' or 'global'
    model: env.GOOGLE_TTS_MODEL || '',                         // empty = Chirp 3 HD (same voice family as Homi); set a Gemini model name to use Gemini-TTS instead
    voice: env.GOOGLE_TTS_VOICE || 'Charon',
    language: env.GOOGLE_TTS_LANGUAGE || 'en-gb',
    maxChars: n(env.GOOGLE_TTS_MAX_CHARS, 9000),                // most text read in one go (cost guard)
  };
}

export function endpointFor(region) {
  return region === 'global' ? 'https://texttospeech.googleapis.com/v1/text:synthesize'
    : `https://${region}-texttospeech.googleapis.com/v1/text:synthesize`;
}

/** Plain text for speaking: no tags, no markdown marks, no sign-off. */
export function cleanForSpeech(text) {
  return String(text || '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/[*_`#>|]+/g, ' ')
    .replace(/Kind regards,?\s*$/i, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

/** Splits at sentence ends so no call goes over the size limit. */
export function chunkText(text, maxBytes = MAX_BYTES_PER_CALL) {
  const out = [];
  let cur = '';
  const push = () => { if (cur.trim()) out.push(cur.trim()); cur = ''; };
  const sentences = String(text).match(/[^.!?\n]+[.!?]*\s*|\n+/g) || [String(text)];
  for (let s of sentences) {
    while (Buffer.byteLength(s) > maxBytes) { // a very long sentence: cut at a space
      let cut = s.lastIndexOf(' ', Math.floor(maxBytes / 2));
      if (cut < 1) cut = Math.floor(maxBytes / 2);
      push(); out.push(s.slice(0, cut).trim()); s = s.slice(cut);
    }
    if (Buffer.byteLength(cur + s) > maxBytes) push();
    cur += s;
  }
  push();
  return out;
}

export function parseCredentials(raw) {
  const v = String(raw || '').trim();
  if (!v) return null;
  const fromJson = (text) => {
    try {
      const j = JSON.parse(text);
      if (j.client_email && j.private_key) return { kind: 'service_account', email: j.client_email, key: String(j.private_key).replace(/\\n/g, '\n'), project: j.project_id || '' };
    } catch { /* not strict JSON: a pasted key often has real line breaks inside it, which JSON forbids */ }
    const grab = (name) => new RegExp(`"${name}"\\s*:\\s*"([^"]*)"`).exec(text)?.[1];
    const email = grab('client_email'); const key = grab('private_key');
    if (email && key) return { kind: 'service_account', email, key: key.replace(/\\n/g, '\n'), project: grab('project_id') || '' };
    return null;
  };
  if (v.startsWith('{')) return fromJson(v);
  if (v.startsWith('"{')) { try { return fromJson(JSON.parse(v)); } catch { return null; } }
  // The credentials file stored as base64 text
  if (/^[A-Za-z0-9+/=\s]+$/.test(v) && v.length > 200) {
    const decoded = fromJson(Buffer.from(v, 'base64').toString('utf8'));
    if (decoded) return decoded;
  }
  if (/^[\w-]{20,80}$/.test(v)) return { kind: 'api_key', key: v };
  return null;
}

const b64u = (b) => Buffer.from(b).toString('base64url');
let cached = { token: null, until: 0 };

export async function accessToken(cred, fetchImpl = fetch) {
  if (cached.token && Date.now() < cached.until) return cached.token;
  const now = Math.floor(Date.now() / 1000);
  const head = b64u(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claim = b64u(JSON.stringify({ iss: cred.email, scope: SCOPE, aud: 'https://oauth2.googleapis.com/token', iat: now, exp: now + 3300 }));
  const sig = crypto.createSign('RSA-SHA256').update(`${head}.${claim}`).sign(cred.key).toString('base64url');
  const r = await fetchImpl('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${head}.${claim}.${sig}` }),
  });
  if (!r.ok) throw Object.assign(new Error('token'), { status: r.status });
  const j = await r.json();
  cached = { token: j.access_token, until: Date.now() + 3000 * 1000 };
  return cached.token;
}

/** Returns an MP3 Buffer, or throws an error carrying only a status code (never the credentials). */
export async function synthesize(text, cfg, fetchImpl = fetch) {
  const cred = parseCredentials(cfg.credentials);
  if (!cred) throw Object.assign(new Error('no credentials'), { status: 503 });
  const clean = cleanForSpeech(text).slice(0, cfg.maxChars);
  if (!clean) throw Object.assign(new Error('empty'), { status: 400 });
  const headers = { 'Content-Type': 'application/json' };
  let url = endpointFor(cfg.region);
  if (cred.kind === 'service_account') {
    headers.Authorization = `Bearer ${await accessToken(cred, fetchImpl)}`;
    if (cred.project) headers['x-goog-user-project'] = cred.project;
  } else {
    url += `?key=${encodeURIComponent(cred.key)}`;
  }
  const parts = await Promise.all(chunkText(clean).map(async (piece) => {
    const r = await fetchImpl(url, {
      method: 'POST', headers,
      body: JSON.stringify({
        input: cfg.model
          ? { text: piece, prompt: 'Read this aloud in a clear, calm British English voice at a natural, unhurried pace.' }
          : { text: piece },
        voice: cfg.model
          ? { languageCode: cfg.language, name: cfg.voice, modelName: cfg.model }
          : { languageCode: cfg.language, name: `${cfg.language.replace(/-(\w+)$/, (_, r) => '-' + r.toUpperCase())}-Chirp3-HD-${cfg.voice}` },
        audioConfig: { audioEncoding: 'MP3' },
      }),
    });
    if (!r.ok) {
      // Google's own explanation (for example "API not enabled" or a missing role). It describes the setup, never the credential.
      let why = '';
      try { const e = (await r.json())?.error; why = `${e?.status || ''}: ${String(e?.message || '').slice(0, 300)}`; } catch { /* no body */ }
      throw Object.assign(new Error(`synthesize ${why}`.trim()), { status: r.status });
    }
    const j = await r.json();
    return Buffer.from(j.audioContent || '', 'base64');
  }));
  return Buffer.concat(parts);
}

/** What shape the stored credential has, without revealing any of it: length class, first character kind, and the
 *  NAMES (never values) of the fields if it is JSON. Used only to explain a failure in the logs. */
export function describeCredentials(raw) {
  const v = String(raw || '').trim();
  const out = { length: v.length, first: /[{"[]/.test(v[0] || '') ? v[0] : /[A-Za-z]/.test(v[0] || '') ? 'letter' : /\d/.test(v[0] || '') ? 'digit' : 'other', json: false };
  for (const text of [v, (() => { try { return JSON.parse(v); } catch { return null; } })()]) {
    if (typeof text !== 'string') continue;
    try { const j = JSON.parse(text); out.json = true; out.keys = Object.keys(j || {}).slice(0, 12); break; } catch { /* not JSON */ }
  }
  if (!out.json && /^[A-Za-z0-9+/=\s]+$/.test(v) && v.length > 100) {
    try { const j = JSON.parse(Buffer.from(v, 'base64').toString('utf8')); out.base64Json = true; out.keys = Object.keys(j || {}).slice(0, 12); } catch { out.base64Json = false; }
  }
  return out;
}
