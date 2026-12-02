// api/lib/public-link-guard.js
// 2 Dec 2026. Safeguards shared by the public, token-based endpoints (notice response links and Letter of
// Appointment signing links). Nothing here invalidates a link that is currently valid:
//  - a notice link with no expires_at (all existing ones) is treated as valid for 180 days from creation;
//    new links get an explicit expires_at (NOTICE_LINK_DAYS);
//  - an LOA request still waiting for signatures stops accepting its link 60 days after it was created (completed
//    and cancelled requests are handled as before).
// Rate limiting is per serverless instance (see api-auth.js rateLimited); it stops guessing and loops from one source,
// the Vercel firewall is the right tool for a distributed attack.
import { createClient } from '@supabase/supabase-js';
import { createHash } from 'node:crypto';
import { rateLimited } from './api-auth.js';

export const NOTICE_LINK_DAYS = 120;
const NOTICE_LEGACY_DAYS = 180;
export const LOA_PENDING_DAYS = 60;
const DAY = 86400000;

export const clientIp = req => String(req?.headers?.['x-forwarded-for'] || '').split(',')[0].trim() || String(req?.headers?.['x-real-ip'] || 'unknown');

let limiterDb = null;
/** Shared, persistent counter (table api_rate_limits via api_rate_check): holds across serverless instances and restarts.
 *  Fails open (returns false) if the database is unreachable or not configured, so a database fault never locks people out;
 *  the per-instance check above still applies. */
async function persistentLimited(key, limit, windowMs) {
  try {
    if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) return false;
    limiterDb ||= createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
    const { data, error } = await limiterDb.rpc('api_rate_check', { p_key: key, p_limit: limit, p_window_seconds: Math.max(1, Math.round(windowMs / 1000)) });
    return !error && data === false;
  } catch { return false; }
}

/** Sends 429 and returns true when this caller is going too fast. Keys: per IP, and (optionally) per link.
 *  Async: callers must `await` it. */
export async function throttled(req, res, bucket, { perIp = 60, perToken = 0, token = '', windowMs = 10 * 60000 } = {}) {
  const ipKey = `${bucket}:ip:${clientIp(req)}`;
  // Keyed on a hash of the whole value (a token or an email), so two different values never share a counter and the raw
  // value is never stored in the rate-limit table.
  const tokKey = perToken && token ? `${bucket}:tok:${createHash('sha256').update(String(token)).digest('hex').slice(0, 24)}` : '';
  const hit = rateLimited(ipKey, perIp, windowMs) || (tokKey && rateLimited(tokKey, perToken, windowMs))
    || (await persistentLimited(ipKey, perIp, windowMs)) || (tokKey && (await persistentLimited(tokKey, perToken, windowMs)));
  if (hit) { res.setHeader('Retry-After', '60'); res.status(429).json({ error: 'Too many requests. Please wait a few minutes and try again.' }); return true; }
  return false;
}

export function noticeLinkUnusable(link, now = Date.now()) {
  if (!link || link.revoked_at) return true;
  if (link.expires_at) return Date.parse(link.expires_at) < now;
  return link.created_at ? Date.parse(link.created_at) + NOTICE_LEGACY_DAYS * DAY < now : false;
}
export const noticeExpiryFromNow = () => new Date(Date.now() + NOTICE_LINK_DAYS * DAY).toISOString();

export function loaRequestExpired(request, now = Date.now()) {
  return !!request && request.status === 'pending' && !!request.created_at && Date.parse(request.created_at) + LOA_PENDING_DAYS * DAY < now;
}
