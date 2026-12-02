// api/lib/public-link-guard.js
// 2 Dec 2026. Safeguards shared by the public, token-based endpoints (notice response links and Letter of
// Appointment signing links). Nothing here invalidates a link that is currently valid:
//  - a notice link with no expires_at (all existing ones) is treated as valid for 180 days from creation;
//    new links get an explicit expires_at (NOTICE_LINK_DAYS);
//  - an LOA request still waiting for signatures stops accepting its link 60 days after it was created (completed
//    and cancelled requests are handled as before).
// Rate limiting is per serverless instance (see api-auth.js rateLimited); it stops guessing and loops from one source,
// the Vercel firewall is the right tool for a distributed attack.
import { rateLimited } from './api-auth.js';

export const NOTICE_LINK_DAYS = 120;
const NOTICE_LEGACY_DAYS = 180;
export const LOA_PENDING_DAYS = 60;
const DAY = 86400000;

export const clientIp = req => String(req?.headers?.['x-forwarded-for'] || '').split(',')[0].trim() || String(req?.headers?.['x-real-ip'] || 'unknown');

/** Sends 429 and returns true when this caller is going too fast. Keys: per IP, and (optionally) per link. */
export function throttled(req, res, bucket, { perIp = 60, perToken = 0, token = '', windowMs = 10 * 60000 } = {}) {
  const hit = rateLimited(`${bucket}:ip:${clientIp(req)}`, perIp, windowMs) || (perToken && token && rateLimited(`${bucket}:tok:${String(token).slice(0, 12)}`, perToken, windowMs));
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
