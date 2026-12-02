import { describe, it, expect } from 'vitest';
import { redact, formatArg } from '../log-guard.js';

describe('log guard', () => {
  it('redacts email addresses and phone numbers', () => {
    expect(redact('sender jane.doe@example.co.uk called 020 7946 0958')).toBe('sender [email] called [phone]');
    expect(redact('mobile +44 7700 900123')).toContain('[phone]');
  });

  it('redacts credentials, JWTs and key=value secrets', () => {
    expect(redact('Authorization: Bearer abcdefghijklmnop1234')).not.toContain('abcdefghijklmnop1234');
    expect(redact('eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.abcdefghijklmnop')).toBe('[token]');
    expect(redact('password=hunter2&x=1')).toBe('password=[redacted]&x=1');
    expect(redact('{"api_key":"sk-live-abc"}')).toContain('[redacted]');
    expect(redact('token ' + 'A'.repeat(40))).toContain('[token]');
  });

  it('keeps UUIDs and plain technical text readable', () => {
    const text = 'email 3f2a6c1e-8b4d-4e2a-9c1f-0a1b2c3d4e5f failed status=502 in 120ms';
    expect(redact(text)).toBe(text);
  });

  it('reduces an Error to name, status and a redacted message, with no stack', () => {
    const err = new Error('Key (email)=(jane@example.com) already exists');
    err.code = '23505';
    const out = formatArg(err);
    expect(out).toContain('Error');
    expect(out).toContain('code=23505');
    expect(out).not.toContain('jane@example.com');
    expect(out).not.toContain('at ');
  });

  it('shortens long strings inside objects and caps total length', () => {
    const out = formatArg({ body: 'x'.repeat(5000), to: 'a.b@example.com' });
    expect(out.length).toBeLessThan(700);
    expect(out).not.toContain('a.b@example.com');
  });

  it('never throws on circular objects', () => {
    const a = {}; a.self = a;
    expect(formatArg(a)).toBe('[unprintable]');
  });
});
