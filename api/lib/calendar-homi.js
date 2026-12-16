// api/lib/calendar-homi.js — the Homi side of calendar sync. See calendar-sync.js for the rules.
//
// Homi is a family organiser. A person can use their Homi calendar as the calendar Nora syncs with, instead of Outlook or Google. They connect it
// like the others: Nora sends them to Homi, they sign in to Homi with whatever account they like (it need not share an email address with their
// Nora login) and approve, and Homi remembers which Nora login that Homi account belongs to. Nora talks to Homi's server-to-server door (/api/sync/nora),
// which accepts only a shared secret:
//   HOMI_BASE_URL            where Homi lives, e.g. https://homi-chi.vercel.app
//   NORA_HOMI_SYNC_SECRET    the shared secret (the same value is set in Homi)
// Nora's appointments reach Homi in full for the person themselves and as a plain "<Name> is busy" for the rest of their family.
// Their Homi events come back here as read-only busy blocks, like any other calendar. Same for every user.

import { createHmac } from 'node:crypto';

export class HomiLinkError extends Error {
  constructor(message) { super(message); this.needsReconnect = false; }
}

export const homiConfigured = () => !!(process.env.HOMI_BASE_URL && process.env.NORA_HOMI_SYNC_SECRET);
const baseUrl = () => String(process.env.HOMI_BASE_URL).replace(/\/+$/, '');

async function callHomi(fetchImpl, action, noraUser, extra = {}) {
  let res;
  try {
    res = await fetchImpl(`${baseUrl()}/api/sync/nora`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${process.env.NORA_HOMI_SYNC_SECRET}` },
      body: JSON.stringify({ action, noraUser, ...extra }),
      signal: AbortSignal.timeout(20000),
    });
  } catch { throw new HomiLinkError('Could not reach Homi'); }
  const data = await res.json().catch(() => ({}));
  if (res.status === 401) throw new HomiLinkError('Homi did not accept the link key. Check it is the same in both apps.');
  if (res.status === 404) { const e = new HomiLinkError('Homi is not connected. Connect Homi in Settings.'); e.needsReconnect = true; throw e; }
  if (!res.ok || data.ok === false) throw new HomiLinkError(`Homi could not complete that (${res.status})`);
  return data;
}

/** Is this Nora login connected to a Homi account? A Homi that cannot be reached counts as not connected. */
export async function homiLinked(userId, fetchImpl = fetch) {
  if (!homiConfigured()) return false;
  try { return (await callHomi(fetchImpl, 'status', userId)).linked === true; } catch { return false; }
}

/** Remove the link on Homi's side. The calendar entries already copied across are left as they are. */
export async function homiUnlink(userId, fetchImpl = fetch) {
  if (!homiConfigured()) return;
  await callHomi(fetchImpl, 'unlink', userId);
}

/** The Homi page where the person signs in and approves. The request is signed so only Nora can ask, for this Nora login only, for ten minutes. */
export function homiConnectUrl(userId, returnTo, now = Date.now()) {
  if (!homiConfigured()) throw new HomiLinkError('The link to Homi is not set up on this server yet');
  const body = Buffer.from(JSON.stringify({ u: userId, r: returnTo, e: now + 10 * 60 * 1000 })).toString('base64url');
  const sig = createHmac('sha256', process.env.NORA_HOMI_SYNC_SECRET).update(body).digest('base64url');
  return `${baseUrl()}/connect/nora?state=${encodeURIComponent(`${body}.${sig}`)}`;
}

export async function homiAdapter({ userId, fetchImpl = fetch }) {
  if (!homiConfigured()) throw new HomiLinkError('The link to Homi is not set up on this server yet');
  const call = (action, extra) => callHomi(fetchImpl, action, userId, extra);

  const normalise = e => ({
    id: e.id, calendarId: e.calendarId || 'homi', title: e.title || '', startIso: e.startIso, endIso: e.endIso,
    allDay: !!e.allDay, showAs: 'busy', modified: e.modified || null,
  });

  const toHomi = p => ({ title: p.title, location: p.location || '', notes: p.notes || '', startLocal: p.startLocal, endLocal: p.endLocal, timeZone: p.timeZone });

  return {
    async ensureNoraCalendar() {
      const st = await call('status');
      if (!st.linked) { const e = new HomiLinkError('Homi is not connected. Connect Homi in Settings.'); e.needsReconnect = true; throw e; }
      return 'homi';
    },
    async list({ from, to }) {
      const data = await call('list', { from: from.toISOString(), to: to.toISOString() });
      return (data.events || []).map(normalise);
    },
    async get(id) {
      const data = await call('get', { id });
      return data.event ? normalise(data.event) : null;
    },
    async create(p) {
      const data = await call('create', { event: toHomi(p) });
      return { id: data.id, modified: data.modified || null };
    },
    async update(id, p) {
      const data = await call('update', { id, event: toHomi(p) });
      return { id, modified: data.modified || null };
    },
    async remove(id) { await call('remove', { id }); },
  };
}
