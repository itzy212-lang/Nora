// api/lib/dictation.js
//
// Live dictation (speech to text as you speak). Pure helpers, so they can be tested without a network or a microphone.
// The route that uses them is api/dictation.js. Same for every user: nothing here names a person, a provider or an account.
//
// Zone: audio goes to AssemblyAI's EU data zone by default. DICTATION_ZONE=us is the only way to use the US zone, and it must be set
// on purpose: if the EU zone fails, dictation falls back to the recording method (Whisper) and never quietly sends audio to the US.
// Limits: every cap below is OFF unless its environment variable is set to a number above zero (so nobody is capped today).
// DICTATION_DISABLED=1 switches live dictation off for everyone at once.

export const MAX_TERMS = 100;
const MAX_TERM_LENGTH = 50;

/** Words the speech service should listen for, most important first. Party wall and inspection vocabulary only: no names, no accounts. */
export const PARTY_WALL_TERMS = [
  // Words that were being misheard (hairline heard as "airline", AO/BO/parties wrongly written).
  'hairline crack', 'hairline', 'hairline cracks', 'hairline fracture', 'AO', 'BO', 'AO surveyor', 'BO surveyor', 'parties', 'party',
  // The Act and the people in it.
  'Party Wall etc. Act 1996', 'adjoining owner', 'adjoining owners', 'building owner', 'building owners', 'leaseholder', 'freeholder',
  'agreed surveyor', 'appointed surveyor', 'third surveyor', 'dissent', 'consent', 'notifiable works',
  'section 1', 'section 2', 'section 3', 'section 6', 'section 10', 'section 10(4)(b)', 's.10(4)(b)',
  'party wall notice', 'party structure notice', 'party wall award', 'section 10 award', 'party fence wall', 'party wall', 'line of junction',
  'schedule of condition', 'schedule of conditions',
  // Condition and construction words.
  'diagonal crack', 'settlement crack', 'shrinkage crack', 'abutting', 'abutment', 'adjoining', 'flank wall',
  'millimetre', 'millimetres', 'mm', 'render', 'pointing', 'repointing', 'spalling', 'brickwork', 'blockwork', 'masonry', 'mortar joint',
  'lintel', 'joist', 'rafter', 'damp proof course', 'DPC', 'threshold', 'soffit', 'reveal', 'cill', 'sill', 'perished',
  'mezzanine', 'horizontal', 'vertical', 'diagonal', 'enclosure', 'underpinning', 'excavation', 'chimney breast', 'RSJ', 'steel beam',
  'structural engineer', 'planning permission', 'building regulations',
];

/** The list to send: unique, each at most 50 characters, at most 100 in all. */
export function dictationTerms(extra = []) {
  const out = [];
  const seen = new Set();
  for (const raw of [...PARTY_WALL_TERMS, ...extra]) {
    const t = typeof raw === 'string' ? raw.replace(/\s+/g, ' ').trim() : '';
    if (!t || t.length > MAX_TERM_LENGTH) continue;
    const k = t.toLowerCase();
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(t);
    if (out.length >= MAX_TERMS) break;
  }
  return out;
}

const whole = (v) => { const n = Number(v); return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0; };

/** Caps from the environment. 0 means "no cap". */
export function limitsFromEnv(env = process.env) {
  return {
    perUserMonthSeconds: whole(env.DICTATION_MONTHLY_MINUTES_PER_USER) * 60,
    globalMonthSeconds: whole(env.DICTATION_MONTHLY_MINUTES_GLOBAL) * 60,
    perMinute: whole(env.DICTATION_STARTS_PER_MINUTE),
    disabled: env.DICTATION_DISABLED === '1',
    zone: String(env.DICTATION_ZONE || 'eu').toLowerCase() === 'us' ? 'us' : 'eu',
  };
}

/** True when any cap is set (usage only needs to be counted then). */
export const anyCap = (l) => l.perUserMonthSeconds > 0 || l.globalMonthSeconds > 0 || l.perMinute > 0;

/** usage = { userMonthSeconds, globalMonthSeconds, lastMinute }. A cap of 0 is never applied. */
export function decide(usage, l) {
  if (l.disabled) return { ok: false, reason: 'disabled' };
  if (l.perMinute > 0 && usage.lastMinute >= l.perMinute) return { ok: false, reason: 'rate' };
  if (l.perUserMonthSeconds > 0 && usage.userMonthSeconds >= l.perUserMonthSeconds) return { ok: false, reason: 'user_limit' };
  if (l.globalMonthSeconds > 0 && usage.globalMonthSeconds >= l.globalMonthSeconds) return { ok: false, reason: 'global_limit' };
  return { ok: true };
}

/** Where to mint the pass and where the browser connects, for a zone. */
export function zoneHosts(zone) {
  const z = zone === 'us' ? 'us' : 'eu';
  return { tokenUrl: `https://token.${z}.assemblyai.com/v1/token`, streamHost: `streaming.${z}.assemblyai.com` };
}

/**
 * Asks AssemblyAI for a short pass the browser can use once (the real key never leaves the server).
 * Returns { ok: true, token, host } or { ok: false, status }. Only a status is ever returned or logged: never the key or any words.
 */
export async function mintPass({ key, zone, seconds = 60, maxSession = 600, fetchImpl = fetch }) {
  const { tokenUrl, streamHost } = zoneHosts(zone);
  let res;
  try {
    res = await fetchImpl(tokenUrl, {
      method: 'POST',
      headers: { Authorization: key, 'Content-Type': 'application/json' },
      body: JSON.stringify({ product: 'streaming', expires_in_seconds: seconds, max_session_duration_seconds: maxSession }),
    });
  } catch { return { ok: false, status: 0 }; }
  const body = await res.json().catch(() => null);
  if (!res.ok || !body?.token) return { ok: false, status: res.status };
  return { ok: true, token: body.token, host: streamHost };
}

export const startOfMonthUtc = (now = new Date()) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString();
