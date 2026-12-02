import { describe, it, expect, beforeEach } from 'vitest';
import { sealToken, openToken, isSealed } from '../notice-token-vault.js';

describe('notice token vault', () => {
  beforeEach(() => { process.env.NOTICE_RESPONSE_LINK_SECRET = 'unit-test-secret-one'; });
  it('round-trips and does not store the raw token', () => {
    const sealed = sealToken('abcDEF123_-token');
    expect(isSealed(sealed)).toBe(true);
    expect(sealed).not.toContain('abcDEF123_-token');
    expect(openToken(sealed)).toBe('abcDEF123_-token');
  });
  it('accepts legacy raw tokens', () => {
    expect(isSealed('rawLegacyToken')).toBe(false);
    expect(openToken('rawLegacyToken')).toBe('rawLegacyToken');
  });
  it('gives a different ciphertext each time', () => {
    expect(sealToken('same')).not.toBe(sealToken('same'));
  });
  it('refuses a value sealed with another key or tampered with', () => {
    const sealed = sealToken('secret-token');
    process.env.NOTICE_RESPONSE_LINK_SECRET = 'unit-test-secret-two';
    expect(openToken(sealed)).toBeNull();
    process.env.NOTICE_RESPONSE_LINK_SECRET = 'unit-test-secret-one';
    expect(openToken(sealed.slice(0, -2) + 'AA')).toBeNull();
  });
});
