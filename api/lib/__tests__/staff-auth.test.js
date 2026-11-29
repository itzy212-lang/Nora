import { describe, it, expect } from 'vitest';
import { base32Encode, base32Decode, totpAt, verifyTotp, readCookie } from '../staff-auth.js';

// RFC 6238 test vectors (SHA-1, secret "12345678901234567890"); the spec's 8-digit codes end in these 6 digits.
const SECRET = base32Encode(Buffer.from('12345678901234567890'));
describe('TOTP', () => {
  it('matches the RFC 6238 vectors', () => {
    expect(totpAt(SECRET, Math.floor(59 / 30))).toBe('287082');
    expect(totpAt(SECRET, Math.floor(1111111109 / 30))).toBe('081804');
    expect(totpAt(SECRET, Math.floor(20000000000 / 30))).toBe('353130');
  });
  it('accepts the current and neighbouring steps, rejects others and bad input', () => {
    const now = 1111111109 * 1000;
    expect(verifyTotp(SECRET, '081804', now)).toBe(Math.floor(1111111109 / 30));
    expect(verifyTotp(SECRET, '081804', now + 30000)).not.toBeNull();
    expect(verifyTotp(SECRET, '081804', now + 90000)).toBeNull();
    expect(verifyTotp(SECRET, '12345', now)).toBeNull();
    expect(verifyTotp(SECRET, 'abcdef', now)).toBeNull();
  });
  it('base32 round-trips', () => { expect(base32Decode(base32Encode(Buffer.from('hello world'))).toString()).toBe('hello world'); });
  it('reads the staff cookie', () => { expect(readCookie({ headers: { cookie: 'a=1; nora_staff=tok%2B1; b=2' } })).toBe('tok+1'); });
});
