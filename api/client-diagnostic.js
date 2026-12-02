import './lib/log-guard.js';
import { createClient } from '@supabase/supabase-js';

// Added in September 2026 for a mobile tab-crash investigation: the browser leaves a
// timestamped trail of what it was doing right before each risky step, so there is
// real evidence to read afterwards.
//
// Hardened 2 December 2026 (Vercel compliance review). The endpoint used to accept
// anything from anyone and write it to Vercel's runtime logs. Now:
//   - the caller must be signed in to Nora (Supabase bearer token),
//   - the event name must look like an identifier,
//   - only numbers, booleans and short identifier-style strings are kept (free text,
//     URLs, names and addresses cannot be logged), at most two levels deep,
//   - the browser's user-agent comes from the request header, not the body,
//   - bodies are size-limited and callers are rate limited.
// Anything that fails these checks is dropped so nothing unvetted reaches the logs.

const MAX_BODY_CHARS = 4096;
const MAX_FIELDS = 30;
const RATE_LIMIT = 60;            // events per user per minute
const RATE_WINDOW_MS = 60_000;
const EVENT_NAME = /^[a-z][A-Za-z0-9_]{2,60}$/;
const FIELD_NAME = /^[A-Za-z][A-Za-z0-9_]{0,40}$/;
const SAFE_STRING = /^[A-Za-z0-9_.:-]{1,40}$/;

const buckets = new Map(); // userId -> { start, count }  (best effort, per server instance)

function allow(userId) {
  const now = Date.now();
  const b = buckets.get(userId);
  if (!b || now - b.start > RATE_WINDOW_MS) {
    buckets.set(userId, { start: now, count: 1 });
    if (buckets.size > 500) for (const [k, v] of buckets) if (now - v.start > RATE_WINDOW_MS) buckets.delete(k);
    return true;
  }
  b.count += 1;
  return b.count <= RATE_LIMIT;
}

// Reduce a breadcrumb trail to non-identifying event names. Button labels typed by
// the user ("tap: ...") can contain names, so they are collapsed to just "tap".
function cleanTrail(list) {
  return list.slice(0, 12).map(item => {
    const text = String(item);
    const m = /^\d{2}:\d{2}:\d{2} diag: ([A-Za-z0-9_]{1,60})$/.exec(text);
    return m ? 'diag:' + m[1] : /^\d{2}:\d{2}:\d{2} tap:/.test(text) ? 'tap' : 'other';
  });
}

export function sanitise(value, depth = 0, budget = { left: MAX_FIELDS }) {
  if (value === null) return null;
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'boolean') return value;
  if (typeof value === 'string') return SAFE_STRING.test(value) ? value : undefined;
  if (Array.isArray(value)) return depth <= 2 ? cleanTrail(value) : undefined;
  if (typeof value === 'object' && depth < 2) {
    const out = {};
    for (const [key, inner] of Object.entries(value)) {
      if (budget.left <= 0) break;
      if (!FIELD_NAME.test(key)) continue;
      budget.left -= 1;
      const clean = sanitise(inner, depth + 1, budget);
      if (clean !== undefined) out[key] = clean;
    }
    return out;
  }
  return undefined;
}

async function signedInUser(req) {
  const m = /^Bearer (.+)$/i.exec(req.headers.authorization || '');
  if (!m) return null;
  const url = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return null;
  const sb = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data, error } = await sb.auth.getUser(m[1]);
  return error ? null : data?.user || null;
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'POST only' });
    return;
  }
  try {
    const body = req.body;
    if (!body || typeof body !== 'object' || Array.isArray(body)) return res.status(204).end();
    if (JSON.stringify(body).length > MAX_BODY_CHARS) return res.status(413).end();
    const user = await signedInUser(req);
    if (!user) return res.status(401).end();
    if (!allow(user.id)) return res.status(429).end();
    const { event, ...rest } = body;
    if (typeof event !== 'string' || !EVENT_NAME.test(event)) return res.status(204).end();
    const fields = sanitise(rest) || {};
    delete fields.ua;
    const ua = String(req.headers['user-agent'] || '').replace(/[^\x20-\x7E]/g, '').slice(0, 160);
    console.log('[client-diagnostic]', JSON.stringify({ ts: new Date().toISOString(), event, ...fields, ua }));
  } catch (err) {
    console.warn('[client-diagnostic] failed to log:', err?.name);
  }
  // 204 — nothing to return, and keeps the response itself negligible.
  return res.status(204).end();
}
