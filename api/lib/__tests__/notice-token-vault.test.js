import { describe, it, expect, beforeEach } from 'vitest';
import { sealToken, openToken, openTokenInfo, isSealed } from '../notice-token-vault.js';

const clear = () => {
  for (const k of ['NOTICE_RESPONSE_LINK_SECRET', 'NOTICE_RESPONSE_LINK_SECRET_PREVIOUS', 'SUPABASE_SERVICE_ROLE_KEY', 'SUPABASE_SERVICE_ROLE_KEY_PREVIOUS']) delete process.env[k];
};

describe('notice token vault', () => {
  beforeEach(() => { clear(); process.env.NOTICE_RESPONSE_LINK_SECRET = 'unit-test-secret-one'; });
  it('round-trips and does not store the raw token', () => {
    const sealed = sealToken('abcDEF123_-token');
    expect(isSealed(sealed)).toBe(true);
    expect(sealed).not.toContain('abcDEF123_-token');
    expect(openToken(sealed)).toBe('abcDEF123_-token');
  });
  it('accepts legacy raw tokens', () => {
    expect(isSealed('rawLegacyToken')).toBe(false);
    expect(openToken('rawLegacyToken')).toBe('rawLegacyToken');
    expect(openTokenInfo('rawLegacyToken').current).toBe(false);
  });
  it('gives a different ciphertext each time', () => {
    expect(sealToken('same')).not.toBe(sealToken('same'));
  });
  it('refuses a value sealed with an unrelated key or tampered with', () => {
    const sealed = sealToken('secret-token');
    process.env.NOTICE_RESPONSE_LINK_SECRET = 'unit-test-secret-two';
    expect(openToken(sealed)).toBeNull();
    process.env.NOTICE_RESPONSE_LINK_SECRET = 'unit-test-secret-one';
    expect(openToken(sealed.slice(0, -2) + 'AA')).toBeNull();
  });
});

describe('introducing and rotating the secret', () => {
  beforeEach(clear);
  it('tokens sealed under the service key still open after NOTICE_RESPONSE_LINK_SECRET is introduced', () => {
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'old-service-key';
    const sealed = sealToken('link-token');
    process.env.NOTICE_RESPONSE_LINK_SECRET = 'brand-new-secret';
    const info = openTokenInfo(sealed);
    expect(info.token).toBe('link-token');
    expect(info.current).toBe(false); // flagged so the redirect re-seals it under the new secret
    expect(openTokenInfo(sealToken('x')).current).toBe(true);
  });
  it('tokens still open after the service key is rotated, via the _PREVIOUS variables', () => {
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'old-service-key';
    const sealed = sealToken('link-token');
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'new-service-key';
    expect(openToken(sealed)).toBeNull(); // proves the previous key is genuinely needed
    process.env.SUPABASE_SERVICE_ROLE_KEY_PREVIOUS = 'old-service-key';
    expect(openToken(sealed)).toBe('link-token');
  });
  it('tokens sealed under the dedicated secret survive any later service-key rotation', () => {
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'old-service-key';
    process.env.NOTICE_RESPONSE_LINK_SECRET = 'brand-new-secret';
    const sealed = sealToken('link-token');
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'another-new-service-key';
    expect(openToken(sealed)).toBe('link-token');
  });
});
