// api/lib/calendar-homi.js — the Homi side of calendar sync. See calendar-sync.js for the rules.
//
// Homi is a family organiser. A person who has a Homi account with the same email address can use their Homi calendar as the calendar
// Nora syncs with, instead of Outlook or Google. Nora talks to Homi's server-to-server door (/api/sync/nora), which accepts only a shared secret:
//   HOMI_BASE_URL            where Homi lives, e.g. https://homi-chi.vercel.app
//   NORA_HOMI_SYNC_SECRET    the shared secret (the same value is set in Homi)
// Nora's appointments reach Homi in full for the person themselves and as a plain "<Name> is busy" for the rest of their family.
// Their Homi events come back here as read-only busy blocks, like any other calendar. Same for every user.

export class HomiLinkError extends Error {
  constructor(message) { super(message); this.needsReconnect = false; }
}

export const homiConfigured = () => !!(process.env.HOMI_BASE_URL && process.env.NORA_HOMI_SYNC_SECRET);

export async function homiAdapter({ db, userId, fetchImpl = fetch }) {
  if (!homiConfigured()) throw new HomiLinkError('The link to Homi is not set up on this server yet');
  const { data: authUser } = await db.auth.admin.getUserById(userId);
  const email = String(authUser?.user?.email || '').trim().toLowerCase();
  if (!email) throw new HomiLinkError('Your Nora account has no email address to match to Homi');

  const base = String(process.env.HOMI_BASE_URL).replace(/\/+$/, '');
  async function call(action, extra = {}) {
    let res;
    try {
      res = await fetchImpl(`${base}/api/sync/nora`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${process.env.NORA_HOMI_SYNC_SECRET}` },
        body: JSON.stringify({ action, email, ...extra }),
        signal: AbortSignal.timeout(20000),
      });
    } catch { throw new HomiLinkError('Could not reach Homi'); }
    const data = await res.json().catch(() => ({}));
    if (res.status === 401) throw new HomiLinkError('Homi did not accept the link key. Check it is the same in both apps.');
    if (res.status === 404) throw new HomiLinkError(String(data.error || 'No Homi account found for your email address'));
    if (!res.ok || data.ok === false) throw new HomiLinkError(`Homi could not complete that (${res.status})`);
    return data;
  }

  const normalise = e => ({
    id: e.id, calendarId: e.calendarId || 'homi', title: e.title || '', startIso: e.startIso, endIso: e.endIso,
    allDay: !!e.allDay, showAs: 'busy', modified: e.modified || null,
  });

  const toHomi = p => ({ title: p.title, location: p.location || '', notes: p.notes || '', startLocal: p.startLocal, endLocal: p.endLocal, timeZone: p.timeZone });

  return {
    async ensureNoraCalendar() { await call('status'); return 'homi'; },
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
