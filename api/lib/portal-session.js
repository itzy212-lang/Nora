// api/lib/portal-session.js
// 2 Dec 2026 security review. Client-portal session tokens used to be plain base64 JSON ({uid,pid,exp}) with no
// signature, so anyone could write one for any portal user. They are now HMAC-SHA256 signed with a server-side key.
// Key: PORTAL_SESSION_SECRET if it is set, otherwise derived from the Supabase service key (already a server secret),
// so no new environment variable is needed. Old unsigned tokens stop working; portal users simply sign in again.
import { createHmac, timingSafeEqual } from 'crypto';

import { ring } from './secret-ring.js';

// Signs with the newest secret; accepts any secret in the ring so a rotation does not sign portal users out.
const keys = () => (ring('PORTAL_SESSION_SECRET').length ? ring('PORTAL_SESSION_SECRET') : ['']).map(s => createHmac('sha256', 'nora-portal-session-v2').update(s).digest());
const b64u = b => Buffer.from(b).toString('base64url');
const sigWith = (k, payload) => createHmac('sha256', k).update(payload).digest();
const sig = payload => sigWith(keys()[0], payload);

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
    const got = Buffer.from(mac, 'base64url');
    const ok = keys().some(k => { const want = sigWith(k, payload); return got.length === want.length && timingSafeEqual(got, want); });
    if (!ok) return null;
    const d = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (!d.uid || !d.pid || !d.exp || Date.now() > d.exp) return null;
    return d;
  } catch { return null; }
}
