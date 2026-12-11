import './lib/log-guard.js';
import './lib/ai-usage-install.js'; // AI token tracking (api/lib/ai-usage.js)
export const config = {
  api: {
    bodyParser: false,
  },
};

async function getRawBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', chunk => chunks.push(chunk));
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function parseBoundary(contentType = '') {
  const match = contentType.match(/boundary=(?:"([^"]+)"|([^\s;]+))/i);
  return match ? (match[1] || match[2]) : null;
}

function parseMultipart(body, boundary) {
  const delimiter = Buffer.from(`--${boundary}`);
  const parts = [];
  let start = 0;

  while (start < body.length) {
    const delimIdx = body.indexOf(delimiter, start);
    if (delimIdx === -1) break;
    const afterDelim = delimIdx + delimiter.length;
    if (body[afterDelim] === 45 && body[afterDelim + 1] === 45) break;
    const headerStart = afterDelim + 2;
    const headerEnd = body.indexOf(Buffer.from('\r\n\r\n'), headerStart);
    if (headerEnd === -1) break;
    const headers = body.slice(headerStart, headerEnd).toString('utf8');
    const contentStart = headerEnd + 4;
    const nextDelim = body.indexOf(delimiter, contentStart);
    if (nextDelim === -1) break;
    const content = body.slice(contentStart, nextDelim - 2);
    parts.push({ headers, content });
    start = nextDelim;
  }

  return parts;
}

function getHeaderValue(headers, name) {
  const regex = new RegExp(`${name}:\\s*([^\\r\\n]+)`, 'i');
  const match = headers.match(regex);
  return match ? match[1].trim() : '';
}

function getFilenameFromHeaders(headers) {
  const cd = getHeaderValue(headers, 'content-disposition');
  const match = cd.match(/filename="?([^";]+)"?/i);
  return match ? match[1].trim() : 'audio.webm';
}

function getMimeFromHeaders(headers) {
  return getHeaderValue(headers, 'content-type') || 'audio/webm';
}

async function handler(req, res) {
  if (req.method === 'GET') {
    return res.status(200).json({ ok: true });
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  try {
    const apiKey = process.env.OPENAI_API_KEY;
    if (!apiKey) {
      return res.status(500).json({ success: false, error: 'OPENAI_API_KEY is not set' });
    }

    const contentType = req.headers['content-type'] || '';
    const boundary = parseBoundary(contentType);

    if (!boundary) {
      return res.status(400).json({ error: 'No multipart boundary found', contentType });
    }

    const rawBody = await getRawBody(req);
    const parts = parseMultipart(rawBody, boundary);

    if (!parts.length) {
      return res.status(400).json({ error: 'No parts parsed from multipart body', bodyLength: rawBody.length });
    }

    const audioPart = parts.find(p => {
      const cd = getHeaderValue(p.headers, 'content-disposition');
      return cd.includes('name="audio"') || cd.includes('name="file"');
    }) || parts[0];

    if (!audioPart || !audioPart.content?.length) {
      return res.status(400).json({ error: 'No audio content found', parts: parts.length });
    }

    const filename = getFilenameFromHeaders(audioPart.headers);
    const mimeType = getMimeFromHeaders(audioPart.headers);

    console.log('[transcribe] audio:', { filename, mimeType, size: audioPart.content.length });

    // Build multipart form for OpenAI directly via fetch — no SDK needed
    const boundary2 = '----OpenAIBoundary' + Date.now();
    const CRLF = '\r\n';

    const header = Buffer.from(
      `--${boundary2}${CRLF}` +
      `Content-Disposition: form-data; name="file"; filename="${filename}"${CRLF}` +
      `Content-Type: ${mimeType}${CRLF}${CRLF}`
    );
    const whisperPrompt =
      'Party Wall etc. Act 1996, adjoining owner, AO, building owner, BO, leaseholder, freeholder, ' +
      'notifiable works, section 1, section 2, section 3, section 6, section 10, section 10(4)(b), ' +
      's.10(4)(b), schedule of condition, party wall award, party fence wall, line of junction, ' +
      'agreed surveyor, appointed surveyor, third surveyor, dissent, consent, ' +
      'party wall notice, section 10 award, party structure notice, ' +
      'enclosure, underpinning, excavation, chimney breast, RSJ, steel beam, ' +
      'structural engineer, planning permission, building regulations, ' +
      'schedule of condition, schedule of conditions, ' +
      'hairline crack, hairline cracks, hairline, AO surveyor, BO surveyor, parties, hairline fracture, diagonal crack, settlement crack, shrinkage crack, ' +
      'abutting, abutment, adjoining, flank wall, party wall, party fence wall, ' +
      'millimetre, millimetres, mm, render, pointing, repointing, spalling, ' +
      'brickwork, blockwork, masonry, mortar joint, lintel, joist, rafter, ' +
      'damp proof course, DPC, threshold, soffit, reveal, cill, sill, ' +
      'perished, mezzanine, horizontal, vertical, diagonal.';

    const modelPart = Buffer.from(
      `${CRLF}--${boundary2}${CRLF}` +
      `Content-Disposition: form-data; name="model"${CRLF}${CRLF}` +
      `whisper-1${CRLF}` +
      // Added 2026-09-24, real, confirmed live bug: a genuine on-site
      // recording came back with large stretches transcribed as fluent
      // Welsh, interleaved with correct English party-wall content —
      // classic Whisper hallucination when language isn't pinned and
      // it hits an ambiguous stretch (quiet, muffled, a chunk boundary)
      // and guesses wrong instead of erring toward English. Forcing
      // language=en removes the guess entirely.
      `--${boundary2}${CRLF}` +
      `Content-Disposition: form-data; name="language"${CRLF}${CRLF}` +
      `en${CRLF}` +
      `--${boundary2}${CRLF}` +
      `Content-Disposition: form-data; name="prompt"${CRLF}${CRLF}` +
      `${whisperPrompt}${CRLF}` +
      `--${boundary2}--${CRLF}`
    );

    const formBody = Buffer.concat([header, audioPart.content, modelPart]);

    const whisperRes = await fetch('https://api.openai.com/v1/audio/transcriptions', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${apiKey}`,
        'Content-Type': `multipart/form-data; boundary=${boundary2}`,
      },
      body: formBody,
    });

    const whisperData = await whisperRes.json().catch(() => ({}));

    if (!whisperRes.ok) {
      return res.status(500).json({
        success: false,
        error: whisperData?.error?.message || `OpenAI returned ${whisperRes.status}`,
        whisperStatus: whisperRes.status,
      });
    }

    return res.status(200).json({
      success: true,
      text: whisperData.text || '',
    });

  } catch (error) {
    console.error('TRANSCRIBE ERROR:', error);
    return res.status(500).json({
      success: false,
      error: error.message || 'Transcription failed',
      stack: error.stack?.split('\n').slice(0, 3).join(' | '),
    });
  }
}


import { withAiGate } from './lib/ai-gate.js'; // plan check (api/lib/entitlements.js); record-only until ENTITLEMENTS_ENFORCE=1
export default withAiGate('voice', handler);
