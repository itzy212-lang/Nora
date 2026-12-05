// api/lib/calendar-outlook.js — the Outlook (Microsoft Graph) side of calendar sync. See calendar-sync.js for the rules.
//
// The token comes from the user's connected Outlook account (email_accounts). Mail sends refresh with a mail-only scope,
// so the calendar asks for its own token here (not saved over the mail one). If Microsoft says the calendar permission
// was never granted, the error carries needsReconnect so the user is asked to reconnect Outlook once.

const GRAPH = 'https://graph.microsoft.com/v1.0';
const NORA_CALENDAR_NAME = 'Nora';

export class CalendarPermissionError extends Error {
  constructor(message) { super(message); this.needsReconnect = true; }
}

async function calendarToken(db, account) {
  if (!account?.refresh_token) throw new CalendarPermissionError('Outlook is not connected');
  const res = await fetch(`https://login.microsoftonline.com/${process.env.MICROSOFT_TENANT_ID || 'common'}/oauth2/v2.0/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: process.env.MICROSOFT_CLIENT_ID || '',
      client_secret: process.env.MICROSOFT_CLIENT_SECRET || '',
      refresh_token: account.refresh_token,
      grant_type: 'refresh_token',
      scope: 'offline_access https://graph.microsoft.com/Calendars.ReadWrite',
    }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.access_token) {
    const code = String(data.error || '');
    const detail = String(data.error_description || '');
    if (code === 'invalid_grant' || code === 'consent_required' || code === 'interaction_required' || /AADSTS65001|AADSTS70011|AADSTS500011/.test(detail)) {
      throw new CalendarPermissionError('Outlook calendar permission has not been granted yet');
    }
    throw new Error(`Outlook token refresh failed (${res.status}${code ? ` ${code}` : ''})`);
  }
  // Microsoft can rotate the refresh token; keep the newest one so the connection does not lapse.
  if (data.refresh_token && data.refresh_token !== account.refresh_token) {
    await db.from('email_accounts').update({ refresh_token: data.refresh_token, updated_at: new Date().toISOString() }).eq('id', account.id);
  }
  return data.access_token;
}

export async function outlookAdapter({ db, account, timeZone = 'Europe/London' }) {
  const token = await calendarToken(db, account);

  async function graph(path, { method = 'GET', body, headers = {}, allow404 = false } = {}) {
    const res = await fetch(path.startsWith('http') ? path : `${GRAPH}${path}`, {
      method,
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', Prefer: 'outlook.timezone="UTC"', ...headers },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (allow404 && (res.status === 404 || res.status === 410)) return null;
    if (res.status === 401 || res.status === 403) throw new CalendarPermissionError('Outlook calendar permission has not been granted yet');
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new Error(`Outlook calendar request failed (${res.status}): ${text.slice(0, 160)}`);
    }
    return method === 'DELETE' || res.status === 204 ? {} : res.json();
  }

  const toIso = dt => (dt ? `${String(dt).replace(/\.\d+$/, '')}Z` : null); // Graph returns UTC wall-clock text without the Z
  const normalise = (e, calendarId) => ({
    id: e.id,
    calendarId,
    title: e.subject || '',
    startIso: toIso(e.start?.dateTime),
    endIso: toIso(e.end?.dateTime),
    allDay: !!e.isAllDay,
    showAs: (e.showAs || 'busy').toLowerCase(),
    modified: e.lastModifiedDateTime || null,
  });

  let noraCalendarId = null;
  const adapter = {
    async ensureNoraCalendar() {
      if (noraCalendarId) return noraCalendarId;
      const list = await graph('/me/calendars?$select=id,name&$top=50');
      const found = (list.value || []).find(c => c.name === NORA_CALENDAR_NAME);
      noraCalendarId = found ? found.id : (await graph('/me/calendars', { method: 'POST', body: { name: NORA_CALENDAR_NAME } })).id;
      return noraCalendarId;
    },

    async list({ from, to }) {
      const calendars = (await graph('/me/calendars?$select=id,name,isRemovable&$top=50')).value || [];
      const events = [];
      for (const cal of calendars.slice(0, 10)) {
        let url = `/me/calendars/${encodeURIComponent(cal.id)}/calendarView?startDateTime=${encodeURIComponent(from.toISOString())}&endDateTime=${encodeURIComponent(to.toISOString())}&$top=100&$select=id,subject,start,end,isAllDay,showAs,lastModifiedDateTime,isCancelled`;
        for (let page = 0; url && page < 20; page++) {
          const data = await graph(url);
          for (const e of data.value || []) if (!e.isCancelled) events.push(normalise(e, cal.id));
          url = data['@odata.nextLink'] || null;
        }
      }
      return events;
    },

    async get(id) {
      const e = await graph(`/me/events/${encodeURIComponent(id)}`, { allow404: true });
      return e && !e.isCancelled ? normalise(e, null) : null;
    },

    async create(p) {
      const calendarId = await adapter.ensureNoraCalendar();
      const e = await graph(`/me/calendars/${encodeURIComponent(calendarId)}/events`, { method: 'POST', body: toGraphEvent(p) });
      return { id: e.id, modified: e.lastModifiedDateTime || null };
    },

    async update(id, p) {
      const e = await graph(`/me/events/${encodeURIComponent(id)}`, { method: 'PATCH', body: toGraphEvent(p) });
      return { id, modified: e.lastModifiedDateTime || null };
    },

    async remove(id) {
      await graph(`/me/events/${encodeURIComponent(id)}`, { method: 'DELETE', allow404: true });
    },
  };
  return adapter;
}

function toGraphEvent(p) {
  return {
    subject: p.title,
    body: { contentType: 'text', content: p.notes || '' },
    start: { dateTime: p.startLocal, timeZone: p.timeZone },
    end: { dateTime: p.endLocal, timeZone: p.timeZone },
    location: { displayName: p.location || '' },
  };
}
