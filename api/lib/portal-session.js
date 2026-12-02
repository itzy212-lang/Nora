// api/lib/portal-session.js
// 2 Dec 2026 security review. Client-portal session tokens used to be plain base64 JSON ({uid,pid,exp}) with no
// signature, so anyone could write one for any portal user. They are now HMAC-SHA256 signed with a server-side key.
// Key: PORTAL_SESSION_SECRET if it is set, otherwise derived from the Supabase service key (already a server secret),
// so no new environment variable is needed. Old unsigned tokens stop working; portal users simply sign in again.
import { createHmac, timingSafeEqual } from 'crypto';

const key = () => createHmac('sha256', 'nora-portal-session-v2').update(process.env.PORTAL_SESSION_SECRET || process.env.SUPABASE_SERVICE_ROLE_KEY || '').digest();
const b64u = b => Buffer.from(b).toString('base64url');
const sig = payload => createHmac('sha256', key()).update(payload).digest();

export function signPortalSession({ uid, pid }, days = 30) {
  const payload = b64u(JSON.stringify({ uid, pid, exp: Date.now() + days * 86400000 }));
  return `v2.${payload}.${b64u(sig(payload))}`;
}

/** Returns { uid, pid, exp } for a genuine, unexpired token, otherwise null. */
export function verifyPortalSession(token) {
  try {
    if (typeof token !== 'string') return null;
    const [v, payload, mac] = token.split('.');
    if (v !== 'v2' || !payload || !mac) return null;
    const want = sig(payload); const got = Buffer.from(mac, 'base64url');
    if (got.length !== want.length || !timingSafeEqual(got, want)) return null;
    const d = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (!d.uid || !d.pid || !d.exp || Date.now() > d.exp) return null;
    return d;
  } catch { return null; }
}
