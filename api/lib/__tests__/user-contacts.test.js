import { describe, it, expect, vi } from 'vitest';
import { usableContacts, loadUserContacts, resolveContacts } from '../user-contacts.js';

const fakeSb = (rows, error = null) => {
  const calls = [];
  const q = {
    select: () => q, order: () => q,
    eq: (k, v) => { calls.push([k, v]); return q; },
    limit: () => Promise.resolve({ data: rows, error }),
  };
  return { from: (t) => { calls.push(['from', t]); return q; }, calls };
};

describe('contacts for the chat', () => {
  it('ignores the browser\'s empty-fetch placeholder and rows with no name or email', () => {
    expect(usableContacts([{ __fetch_error: 'query succeeded but returned 0 rows' }, { name: 'A' }, { phone: '1' }, null])).toEqual([{ name: 'A' }]);
    expect(usableContacts(undefined)).toEqual([]);
  });
  it('uses the browser\'s contacts when it sent real ones', async () => {
    const sb = fakeSb([{ name: 'From DB' }]);
    const r = await resolveContacts({ sent: [{ name: 'Sent' }], sb, userId: 'u1' });
    expect(r).toEqual({ contacts: [{ name: 'Sent' }], source: 'browser' });
    expect(sb.calls).toEqual([]);
  });
  it('reads the signed-in user\'s own contacts when the browser sent none', async () => {
    const sb = fakeSb([{ name: 'Rob French', email: 'rob@x.co' }]);
    const r = await resolveContacts({ sent: [], sb, userId: 'u1' });
    expect(r.source).toBe('database');
    expect(r.contacts).toHaveLength(1);
    expect(sb.calls).toContainEqual(['from', 'contacts']);
    expect(sb.calls).toContainEqual(['user_id', 'u1']);
  });
  it('a placeholder-only list counts as nothing sent', async () => {
    const r = await resolveContacts({ sent: [{ __fetch_error: 'x' }], sb: fakeSb([{ name: 'B' }]), userId: 'u1' });
    expect(r.source).toBe('database');
  });
  it('fails quietly to an empty list, and never reads without a user', async () => {
    expect(await loadUserContacts(fakeSb(null, new Error('boom')), 'u1')).toEqual([]);
    expect(await loadUserContacts(fakeSb([{ name: 'A' }]), null)).toEqual([]);
    expect(await loadUserContacts(null, 'u1')).toEqual([]);
  });
});
