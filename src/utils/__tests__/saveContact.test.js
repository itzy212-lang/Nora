import { describe, it, expect } from 'vitest';
import { saveContact, contactNotes } from '../saveContact';

// A small in-memory stand-in for the contacts table: select/eq/ilike/limit, insert, update.
function fakeSb(rows = []) {
  const table = rows.map(r => ({ ...r }));
  const calls = { inserted: [], updated: [] };
  const matchLike = (v, pat) => String(v || '').toLowerCase() === pat.replace(/\\(.)/g, '$1').toLowerCase();
  return {
    calls, table,
    from() {
      let filters = [];
      const q = {
        select() { return q; },
        eq(k, v) { filters.push(r => r[k] === v); return q; },
        ilike(k, pat) { filters.push(r => matchLike(r[k], pat)); return q; },
        limit() { return Promise.resolve({ data: table.filter(r => filters.every(f => f(r))), error: null }); },
        insert(arr) { const row = { id: `new${table.length}`, ...arr[0] }; table.push(row); calls.inserted.push(row); return { select: () => ({ maybeSingle: async () => ({ data: row, error: null }) }) }; },
        update(patch) { return { eq: (_k, id) => { const row = table.find(r => r.id === id); Object.assign(row, patch); calls.updated.push({ id, patch }); return { select: () => ({ maybeSingle: async () => ({ data: row, error: null }) }) }; } }; },
      };
      return q;
    },
  };
}

describe('saving a contact from the chat', () => {
  it('puts credentials and role in the notes', () => {
    expect(contactNotes({ credentials: 'MRICS', job_title: 'Director', notes: 'Website: example.co.uk' })).toBe('Credentials: MRICS\nRole: Director\nWebsite: example.co.uk');
    expect(contactNotes({})).toBe('');
  });
  it('adds a new contact for the signed-in user as a surveyor-type contact', async () => {
    const sb = fakeSb();
    const r = await saveContact(sb, 'u1', { name: 'Rob French', credentials: 'MRICS', firm: 'French Ltd', email: 'rob@french.co.uk', phone: '07700 900123' });
    expect(r.action).toBe('added');
    expect(sb.calls.inserted[0]).toMatchObject({ user_id: 'u1', type: 'surveyor', name: 'Rob French', firm: 'French Ltd', email: 'rob@french.co.uk', phone: '07700 900123', notes: 'Credentials: MRICS' });
  });
  it('updates instead of duplicating, found by email even if the name differs', async () => {
    const sb = fakeSb([{ id: 'c1', user_id: 'u1', name: 'R French', firm: null, email: 'rob@french.co.uk', phone: null, notes: 'Met at the Faculty event' }]);
    const r = await saveContact(sb, 'u1', { name: 'Rob French', firm: 'French Ltd', email: 'ROB@french.co.uk', credentials: 'MRICS' });
    expect(r.action).toBe('updated');
    expect(sb.calls.inserted).toHaveLength(0);
    expect(sb.table[0]).toMatchObject({ name: 'Rob French', firm: 'French Ltd', notes: 'Met at the Faculty event\nCredentials: MRICS' });
  });
  it('finds an existing person by exact name when there is no email, and never overwrites with blanks', async () => {
    const sb = fakeSb([{ id: 'c1', user_id: 'u1', name: 'Rob French', firm: 'Old Ltd', email: 'old@x.co', phone: '0123', notes: null }]);
    await saveContact(sb, 'u1', { name: 'rob french', phone: '' });
    expect(sb.table[0]).toMatchObject({ firm: 'Old Ltd', email: 'old@x.co', phone: '0123' });
  });
  it("does not touch another user's contact", async () => {
    const sb = fakeSb([{ id: 'c9', user_id: 'someone-else', name: 'Rob French', email: 'rob@french.co.uk' }]);
    const r = await saveContact(sb, 'u1', { name: 'Rob French', email: 'rob@french.co.uk' });
    expect(r.action).toBe('added');
  });
  it('needs a name and a signed-in user', async () => {
    await expect(saveContact(fakeSb(), 'u1', { name: ' ' })).rejects.toThrow('name');
    await expect(saveContact(fakeSb(), null, { name: 'A' })).rejects.toThrow('signed in');
  });
});
