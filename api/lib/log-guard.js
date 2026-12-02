// Log guard: keeps personal data and credentials out of Vercel's runtime logs.
//
// Imported (for its side effect only) by every serverless handler. It wraps
// console.log / info / warn / error / debug so that, whatever a developer or a
// third-party library passes in (strings, Error objects, API error bodies,
// objects), what is actually written has:
//   - email addresses, phone numbers, JWTs, Bearer/Basic credentials, long
//     opaque tokens and key=value secrets replaced with a marker,
//   - Error objects reduced to name, status/code and a redacted message
//     (no stack trace, no attached response bodies),
//   - objects serialised with long strings cut short,
//   - every argument capped in length.
//
// This is a safety net, not a licence to log content: call sites should still
// log identifiers, counts and status codes only.

const EMAIL = /[A-Z0-9._%+-]+@[A-Z0-9-]+(?:\.[A-Z0-9-]+)+/gi;
const JWT = /eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g;
const AUTH_SCHEME = /\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{8,}/gi;
const KEY_VALUE = /(["']?(?:password|passwd|secret|api[_-]?key|apikey|access[_-]?token|refresh[_-]?token|id[_-]?token|authorization|token|otp|verification[_-]?code)["']?\s*[:=]\s*)("[^"]*"|'[^']*'|[^\s,;}&)]+)/gi;
// 32+ character opaque strings (tokens, keys, base64 blobs). UUIDs are kept
// because they are the identifiers needed for troubleshooting.
const LONG_TOKEN = /\b(?![0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-)[A-Za-z0-9_+/=-]{32,}\b/g;
const UK_PHONE = /(?<![\w.])(?:\+44|0044|0)[\s()-]*\d(?:[\s()-]*\d){8,10}(?![\w.])/g;

const MAX_ARG = 600;
const MAX_STRING_IN_OBJECT = 160;

export function redact(text) {
  return String(text)
    .replace(JWT, '[token]')
    .replace(AUTH_SCHEME, '$1 [credential]')
    .replace(KEY_VALUE, '$1[redacted]')
    .replace(EMAIL, '[email]')
    .replace(UK_PHONE, '[phone]')
    .replace(LONG_TOKEN, '[token]');
}

function cap(text) {
  return text.length > MAX_ARG ? text.slice(0, MAX_ARG) + '…[cut]' : text;
}

function describeError(err) {
  const bits = [err.name || 'Error'];
  const status = err.status ?? err.statusCode ?? err.response?.status;
  const code = err.code;
  if (status != null) bits.push('status=' + status);
  if (code != null && typeof code !== 'object') bits.push('code=' + code);
  return bits.join(' ') + ': ' + redact(err.message || '');
}

function shorten(_key, value) {
  if (typeof value === 'string' && value.length > MAX_STRING_IN_OBJECT) return value.slice(0, MAX_STRING_IN_OBJECT) + '…[cut]';
  if (typeof Buffer !== 'undefined' && Buffer.isBuffer?.(value)) return '[buffer ' + value.length + ' bytes]';
  if (value instanceof Error) return describeError(value);
  return value;
}

export function formatArg(arg) {
  try {
    if (arg == null || typeof arg === 'number' || typeof arg === 'boolean' || typeof arg === 'bigint') return String(arg);
    if (typeof arg === 'string') return cap(redact(arg));
    if (arg instanceof Error) return cap(describeError(arg));
    if (typeof arg === 'function' || typeof arg === 'symbol') return '[' + typeof arg + ']';
    return cap(redact(JSON.stringify(arg, shorten) ?? String(arg)));
  } catch {
    return '[unprintable]';
  }
}

const FLAG = Symbol.for('nora.logGuard.installed');
if (!globalThis[FLAG]) {
  globalThis[FLAG] = true;
  for (const method of ['log', 'info', 'warn', 'error', 'debug']) {
    const original = console[method]?.bind(console);
    if (!original) continue;
    console[method] = (...args) => original(...args.map(formatArg));
  }
}
