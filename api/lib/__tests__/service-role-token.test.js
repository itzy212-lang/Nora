import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { isServiceRoleToken } from '../api-auth.js';

const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
const jwt = (role) => `${b64({ alg: 'HS256' })}.${b64({ role })}.sig`;
const saved = { ...process.env };
beforeEach(() => { process.env.SUPABASE_URL = 'https://example.supabase.co'; });
afterEach(() => { process.env = { ...saved }; vi.restoreAllMocks(); });

describe('isServiceRoleToken', () => {
  it('never makes a network call for an ordinary user token', async () => {
    const f = vi.spyOn(globalThis, 'fetch').mockResolvedValue({ ok: true, body: null });
    expect(await isServiceRoleToken(jwt('authenticated'))).toBe(false);
    expect(await isServiceRoleToken('not-a-token')).toBe(false);
    expect(f).not.toHaveBeenCalled();
  });
  it('accepts a service-role token only when Supabase confirms it', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce({ ok: true, body: null });
    expect(await isServiceRoleToken(jwt('service_role') + 'a')).toBe(true);
  });
  it('refuses a revoked or forged service-role token', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue({ ok: false, body: null });
    expect(await isServiceRoleToken(jwt('service_role') + 'b')).toBe(false);
  });
  it('refuses when the check itself fails', async () => {
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('down'));
    expect(await isServiceRoleToken(jwt('service_role') + 'c')).toBe(false);
  });
});
