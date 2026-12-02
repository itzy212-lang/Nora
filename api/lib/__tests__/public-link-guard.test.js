import { describe, it, expect } from 'vitest';
import { noticeLinkUnusable, loaRequestExpired, throttled, NOTICE_LINK_DAYS } from '../public-link-guard.js';
const day = 86400000;
const res = () => { const r = { code: 200, body: null, headers: {}, setHeader(k, v) { r.headers[k] = v; }, status(c) { r.code = c; return r; }, json(b) { r.body = b; return r; } }; return r; };

describe('notice links', () => {
  it('existing links with no expiry stay valid for 180 days from creation, then stop', () => {
    expect(noticeLinkUnusable({ created_at: new Date(Date.now() - 10 * day).toISOString() })).toBe(false);
    expect(noticeLinkUnusable({ created_at: new Date(Date.now() - 200 * day).toISOString() })).toBe(true);
  });
  it('honours an explicit expiry and revocation', () => {
    expect(noticeLinkUnusable({ expires_at: new Date(Date.now() + day).toISOString() })).toBe(false);
    expect(noticeLinkUnusable({ expires_at: new Date(Date.now() - day).toISOString() })).toBe(true);
    expect(noticeLinkUnusable({ revoked_at: new Date().toISOString() })).toBe(true);
    expect(noticeLinkUnusable(null)).toBe(true);
    expect(NOTICE_LINK_DAYS).toBe(120);
  });
});
describe('LOA requests', () => {
  it('only a pending request that is more than 60 days old has expired', () => {
    const old = new Date(Date.now() - 70 * day).toISOString(), fresh = new Date(Date.now() - 5 * day).toISOString();
    expect(loaRequestExpired({ status: 'pending', created_at: fresh })).toBe(false);
    expect(loaRequestExpired({ status: 'pending', created_at: old })).toBe(true);
    expect(loaRequestExpired({ status: 'completed', created_at: old })).toBe(false);
  });
});
describe('throttled', () => {
  it('answers 429 once a source goes over its limit', async () => {
    const req = { headers: { 'x-forwarded-for': '203.0.113.' + Math.floor(Math.random() * 200) } };
    for (let i = 0; i < 3; i++) expect(await throttled(req, res(), 'unit', { perIp: 3 })).toBe(false);
    const r = res(); expect(await throttled(req, r, 'unit', { perIp: 3 })).toBe(true); expect(r.code).toBe(429);
  });
});
