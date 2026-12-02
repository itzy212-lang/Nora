// api/lib/oauth-state.js
// 2 Dec 2026 security review. The Microsoft connect flow used to carry the Nora user's email, unsigned, in the OAuth
// "state". Anyone could therefore start the flow with someone else's email as the state and attach THEIR OWN mailbox
// to that person's Nora account. The state is now issued by the server for the signed-in user only, expires after
// 15 minutes and carries an HMAC, so it cannot be made up or reused for another user.
import { createHmac, timingSafeEqual } from 'crypto';

import { ring } from './secret-ring.js';

const keys = () => (ring('OAUTH_STATE_SECRET').length ? ring('OAUTH_STATE_SECRET') : ['']).map(s => createHmac('sha256', 'nora-oauth-state-v1').update(s).digest());
const macWith = (k, p) => createHmac('sha256', k).update(p).digest();
const mac = p => macWith(keys()[0], p);

export function signOAuthState(identity, minutes = 15) {
  const p = Buffer.from(JSON.stringify({ i: String(identity), e: Date.now() + minutes * 60000 })).toString('base64url');
  return `${p}.${mac(p).toString('base64url')}`;
}

/** Returns the identity the state was issued for, or null. */
export function verifyOAuthState(state) {
  try {
    const [p, m] = String(state || '').split('.');
    if (!p || !m) return null;
    const got = Buffer.from(m, 'base64url');
    if (!keys().some(k => { const want = macWith(k, p); return got.length === want.length && timingSafeEqual(got, want); })) return null;
    const d = JSON.parse(Buffer.from(p, 'base64url').toString('utf8'));
    return d.i && Date.now() <= d.e ? String(d.i) : null;
  } catch { return null; }
}
