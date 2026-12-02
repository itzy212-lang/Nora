import { describe, it, expect, beforeEach } from 'vitest';
import { signPortalSession, verifyPortalSession } from '../portal-session.js';

beforeEach(() => { process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-key-for-test'; delete process.env.PORTAL_SESSION_SECRET; });

describe('portal session tokens', () => {
  it('accepts a genuine token', () => {
    expect(verifyPortalSession(signPortalSession({ uid: 'u1', pid: 'p1' }))).toMatchObject({ uid: 'u1', pid: 'p1' });
  });
  it('rejects the old unsigned base64 format (forgery)', () => {
    const forged = Buffer.from(JSON.stringify({ uid: 'victim', pid: 'p9', exp: Date.now() + 1e9 })).toString('base64');
    expect(verifyPortalSession(forged)).toBeNull();
  });
  it('rejects a tampered payload and a token signed with another key', () => {
    const t = signPortalSession({ uid: 'u1', pid: 'p1' }).split('.');
    const evil = Buffer.from(JSON.stringify({ uid: 'u1', pid: 'OTHER', exp: Date.now() + 1e9 })).toString('base64url');
    expect(verifyPortalSession(`v2.${evil}.${t[2]}`)).toBeNull();
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'a-different-key';
    expect(verifyPortalSession(t.join('.'))).toBeNull();
  });
  it('rejects an expired token', () => {
    expect(verifyPortalSession(signPortalSession({ uid: 'u1', pid: 'p1' }, -1))).toBeNull();
  });
});
