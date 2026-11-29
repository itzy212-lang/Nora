import { describe, it, expect } from 'vitest';
import { effectiveStatus, newCode, sameCode } from '../staff-access.js';

const iso = ms => new Date(Date.now() + ms).toISOString();
describe('staff access consent', () => {
  it('codes are six digits and compared exactly', () => {
    for (let i = 0; i < 50; i++) expect(newCode()).toMatch(/^\d{6}$/);
    expect(sameCode('012345', '012345')).toBe(true);
    expect(sameCode('012345', '012346')).toBe(false);
    expect(sameCode('12345', '012345')).toBe(false);
  });
  it('a pending code stops working after it expires', () => {
    expect(effectiveStatus({ status: 'pending', code_expires_at: iso(60000) })).toBe('pending');
    expect(effectiveStatus({ status: 'pending', code_expires_at: iso(-1000) })).toBe('expired');
  });
  it('granted access lapses on time; ended and declined stay as they are', () => {
    expect(effectiveStatus({ status: 'granted', access_expires_at: iso(60000) })).toBe('granted');
    expect(effectiveStatus({ status: 'granted', access_expires_at: iso(-1) })).toBe('expired');
    expect(effectiveStatus({ status: 'ended' })).toBe('ended');
    expect(effectiveStatus({ status: 'declined' })).toBe('declined');
  });
});
