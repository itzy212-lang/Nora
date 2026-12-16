import { describe, it, expect, afterEach, beforeEach } from 'vitest';
import { createHmac } from 'node:crypto';
import { homiAdapter, homiConfigured, homiConnectUrl, homiLinked, homiUnlink, HomiLinkError } from '../calendar-homi.js';

const SECRET = 'shh-test-secret';
const reply = (status, body) => ({ status, ok: status >= 200 && status < 300, json: async () => body });
function fakeFetch(answer) {
  const calls = [];
  const fn = async (url, init) => { calls.push({ url, init, body: JSON.parse(init.body) }); return typeof answer === 'function' ? answer(calls.at(-1)) : answer; };
  fn.calls = calls;
  return fn;
}
const payload = { title: 'Site visit', location: '12 Acacia Road', notes: 'Mr Jones', startLocal: '2027-07-01T10:00:00', endLocal: '2027-07-01T11:00:00', timeZone: 'Europe/London' };

describe('the Homi calendar link', () => {
  const was = { url: process.env.HOMI_BASE_URL, secret: process.env.NORA_HOMI_SYNC_SECRET };
  beforeEach(() => { process.env.HOMI_BASE_URL = 'https://homi.example.com/'; process.env.NORA_HOMI_SYNC_SECRET = SECRET; });
  afterEach(() => { process.env.HOMI_BASE_URL = was.url; process.env.NORA_HOMI_SYNC_SECRET = was.secret; if (was.url === undefined) delete process.env.HOMI_BASE_URL; if (was.secret === undefined) delete process.env.NORA_HOMI_SYNC_SECRET; });

  it('is closed until both settings exist', async () => {
    delete process.env.NORA_HOMI_SYNC_SECRET;
    expect(homiConfigured()).toBe(false);
    await expect(homiAdapter({ userId: 'u' })).rejects.toThrow(/not set up/);
  });

  it('sends the key and the Nora login id on every call, and nothing else about the person', async () => {
    const f = fakeFetch(reply(200, { ok: true, events: [] }));
    const a = await homiAdapter({ userId: 'u', fetchImpl: f });
    await a.list({ from: new Date('2027-01-01T00:00:00Z'), to: new Date('2027-02-01T00:00:00Z') });
    const c = f.calls[0];
    expect(c.url).toBe('https://homi.example.com/api/sync/nora');
    expect(c.init.headers.Authorization).toBe(`Bearer ${SECRET}`);
    expect(c.body).toEqual({ action: 'list', noraUser: 'u', from: '2027-01-01T00:00:00.000Z', to: '2027-02-01T00:00:00.000Z' });
  });

  it('reads Homi events as busy blocks', async () => {
    const f = fakeFetch(reply(200, { ok: true, events: [{ id: 'e1', calendarId: 'homi', title: 'Parents evening', startIso: 'a', endIso: 'b', allDay: false, showAs: 'busy', modified: 'm', fromNora: false }] }));
    const a = await homiAdapter({ userId: 'u', fetchImpl: f });
    expect(await a.list({ from: new Date(), to: new Date() })).toEqual([{ id: 'e1', calendarId: 'homi', title: 'Parents evening', startIso: 'a', endIso: 'b', allDay: false, showAs: 'busy', modified: 'm' }]);
  });

  it('creates, updates, finds and removes a booking, sending the details Homi needs', async () => {
    const f = fakeFetch(c => reply(200, c.body.action === 'get' ? { ok: true, event: null } : { ok: true, id: 'h1', modified: 'm1' }));
    const a = await homiAdapter({ userId: 'u', fetchImpl: f });
    expect(await a.create(payload)).toEqual({ id: 'h1', modified: 'm1' });
    expect(f.calls.at(-1).body.event).toEqual(payload);
    expect(await a.update('h1', { ...payload, title: 'Moved' })).toEqual({ id: 'h1', modified: 'm1' });
    expect(f.calls.at(-1).body).toMatchObject({ action: 'update', id: 'h1' });
    expect(await a.get('h1')).toBeNull();
    await a.remove('h1');
    expect(f.calls.at(-1).body).toMatchObject({ action: 'remove', id: 'h1' });
  });

  it('explains the usual problems without ever repeating the key', async () => {
    const mk = status => homiAdapter({ userId: 'u', fetchImpl: fakeFetch(reply(status, { error: 'No Homi account for that email' })) });
    await expect((await mk(401)).list({ from: new Date(), to: new Date() })).rejects.toThrow(/did not accept the link key/);
    await expect((await mk(404)).list({ from: new Date(), to: new Date() })).rejects.toThrow(/not connected/);
    await expect((await mk(500)).list({ from: new Date(), to: new Date() })).rejects.toThrow(/could not complete/);
    const down = await homiAdapter({ userId: 'u', fetchImpl: async () => { throw new Error(`boom ${SECRET}`); } });
    const err = await down.list({ from: new Date(), to: new Date() }).catch(e => e);
    expect(err).toBeInstanceOf(HomiLinkError);
    expect(err.message).not.toContain(SECRET);
    expect(err.needsReconnect).toBe(false);
    const unlinked = await (await mk(404)).list({ from: new Date(), to: new Date() }).catch(e => e);
    expect(unlinked.needsReconnect).toBe(true);
  });

  it('says whether a Nora login is connected, treating an unreachable Homi as not connected', async () => {
    expect(await homiLinked('u', fakeFetch(reply(200, { ok: true, linked: true })))).toBe(true);
    expect(await homiLinked('u', fakeFetch(reply(200, { ok: true, linked: false })))).toBe(false);
    expect(await homiLinked('u', async () => { throw new Error('down'); })).toBe(false);
    const f = fakeFetch(reply(200, { ok: true }));
    await homiUnlink('u', f);
    expect(f.calls[0].body).toEqual({ action: 'unlink', noraUser: 'u' });
  });

  it('refuses to create or sync when Homi says the login is not connected', async () => {
    const a = await homiAdapter({ userId: 'u', fetchImpl: fakeFetch(reply(200, { ok: true, linked: false })) });
    await expect(a.ensureNoraCalendar()).rejects.toMatchObject({ needsReconnect: true });
  });

  it('signs the connect request so only Nora can ask, for one login, for ten minutes', () => {
    const now = 1_800_000_000_000;
    const url = new URL(homiConnectUrl('nora-user-1', 'https://nora.example.com/settings', now));
    expect(url.origin + url.pathname).toBe('https://homi.example.com/connect/nora');
    const [body, sig] = url.searchParams.get('state').split('.');
    expect(sig).toBe(createHmac('sha256', SECRET).update(body).digest('base64url'));
    expect(JSON.parse(Buffer.from(body, 'base64url').toString())).toEqual({ u: 'nora-user-1', r: 'https://nora.example.com/settings', e: now + 600000 });
    expect(url.toString()).not.toContain(SECRET);
  });
});
