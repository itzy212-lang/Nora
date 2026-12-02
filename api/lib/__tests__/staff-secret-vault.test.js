import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { sealSecret, openSecret, openSecretInfo, isEncrypted } from '../staff-secret-vault.js';

const saved = { ...process.env };
beforeEach(() => { process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-key-A'; delete process.env.STAFF_TOTP_SECRET; delete process.env.STAFF_TOTP_SECRET_PREVIOUS; delete process.env.SUPABASE_SERVICE_ROLE_KEY_PREVIOUS; });
afterEach(() => { process.env = { ...saved }; });

describe('staff TOTP secret vault', () => {
  it('round-trips and is not plaintext', () => {
    const s = sealSecret('JBSWY3DPEHPK3PXP');
    expect(isEncrypted(s)).toBe(true);
    expect(s).not.toContain('JBSWY3DPEHPK3PXP');
    expect(openSecret(s)).toBe('JBSWY3DPEHPK3PXP');
  });
  it('still accepts an existing plaintext secret and flags it for re-encryption', () => {
    expect(openSecretInfo('JBSWY3DPEHPK3PXP')).toEqual({ secret: 'JBSWY3DPEHPK3PXP', current: false });
  });
  it('survives introducing a dedicated key and rotating the service key', () => {
    const old = sealSecret('ABCDEFGH');
    process.env.STAFF_TOTP_SECRET = 'dedicated';
    expect(openSecretInfo(old)).toEqual({ secret: 'ABCDEFGH', current: false }); // opens via the service key, flagged for re-seal
    const fresh = sealSecret('ABCDEFGH');
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-key-B';
    expect(openSecret(fresh)).toBe('ABCDEFGH'); // dedicated key unaffected by service rotation
  });
  it('rotating the service key keeps old values readable through _PREVIOUS', () => {
    const old = sealSecret('ABCDEFGH');
    process.env.SUPABASE_SERVICE_ROLE_KEY_PREVIOUS = 'service-key-A';
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-key-B';
    expect(openSecretInfo(old)).toEqual({ secret: 'ABCDEFGH', current: false });
  });
  it('returns null for a value no key opens', () => {
    const old = sealSecret('ABCDEFGH');
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'unrelated';
    expect(openSecret(old)).toBeNull();
  });
});
