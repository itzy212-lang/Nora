import { describe, it, expect, beforeEach } from 'vitest';
import { signOAuthState, verifyOAuthState } from '../oauth-state.js';
beforeEach(() => { process.env.SUPABASE_SERVICE_ROLE_KEY = 'svc-key-test'; delete process.env.OAUTH_STATE_SECRET; });
describe('oauth state', () => {
  it('round-trips the identity it was issued for', () => { expect(verifyOAuthState(signOAuthState('me@example.com'))).toBe('me@example.com'); });
  it('rejects the old unsigned email-as-state (account takeover attempt)', () => { expect(verifyOAuthState('victim@example.com')).toBeNull(); });
  it('rejects tampering, another key and expiry', () => {
    const [p, m] = signOAuthState('me@example.com').split('.');
    const evil = Buffer.from(JSON.stringify({ i: 'victim@example.com', e: Date.now() + 1e6 })).toString('base64url');
    expect(verifyOAuthState(`${evil}.${m}`)).toBeNull();
    expect(verifyOAuthState(signOAuthState('me@example.com', -1))).toBeNull();
    const ok = signOAuthState('me@example.com'); process.env.SUPABASE_SERVICE_ROLE_KEY = 'other';
    expect(verifyOAuthState(ok)).toBeNull();
  });
});
