// api/lib/calendar-google.js — the Google Calendar side of calendar sync. See calendar-sync.js for the rules.
//
// The token is the same Google token the Gmail connection already holds (api/lib/google-auth.js). A connection made
// before the calendar permission was added does not carry it, so Google answers 403 and the user is asked to reconnect
// Google once (the connect button now asks for calendar access).

import { getGoogleToken } from './google-auth.js';
import { CalendarPermissionError } from './calendar-outlook.js';

const API = 'https://www.googleapis.com/calendar/v3';
const NORA_CALENDAR_NAME = 'Nora';
const SEP = '|'; // external id = "<calendarId>|<eventId>"

export async function googleAdapter({ db, integration, timeZone = 'Europe/London' }) {
  const token = await getGoogleToken(db, integration, 'gmail');
  if (!token) throw new CalendarPermissionError('Google is not connected');

  async function call(path, { method = 'GET', body, allow404 = false } = {}) {
    const res = await fetch(`${API}${path}`, {
      method,
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (allow404 && (res.status === 404 || res.status === 410)) return null;
    if (res.status === 401 || res.status === 403) {
      const detail = await res.text().catch(() => '');
      if (res.status === 401 || /insufficient|scope|PERMISSION_DENIED|accessNotConfigured/i.test(detail)) throw new CalendarPermissionError('Google calendar permission has not been granted yet');
      throw new Error(`Google Calendar refused the request (403): ${detail.slice(0, 160)}`);
    }
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new Error(`Google Calendar request failed (${res.status}): ${text.slice(0, 160)}`);
    }
    return method === 'DELETE' || res.status === 204 ? {} : res.json();
  }

  const split = id => { const i = String(id).indexOf(SEP); return [String(id).slice(0, i), String(id).slice(i + 1)]; };
  const normalise = (e, calendarId) => {
    const allDay = !!e.start?.date && !e.start?.dateTime;
    return {
      id: `${calendarId}${SEP}${e.id}`,
      calendarId,
      title: e.summary || '',
      startIso: allDay ? `${e.start.date}T00:00:00Z` : new Date(e.start?.dateTime).toISOString(),
      endIso: allDay ? `${e.end?.date || e.start.date}T00:00:00Z` : new Date(e.end?.dateTime).toISOString(),
      allDay,
      showAs: e.transparency === 'transparent' ? 'free' : 'busy',
      modified: e.updated || null,
    };
  };

  let noraCalendarId = null;
  const adapter = {
    async ensureNoraCalendar() {
      if (noraCalendarId) return noraCalendarId;
      const list = await call('/users/me/calendarList?minAccessRole=owner&maxResults=100');
      const found = (list.items || []).find(c => c.summary === NORA_CALENDAR_NAME);
      noraCalendarId = found ? found.id : (await call('/calendars', { method: 'POST', body: { summary: NORA_CALENDAR_NAME, timeZone } })).id;
      return noraCalendarId;
    },

    async list({ from, to }) {
      const calendars = ((await call('/users/me/calendarList?maxResults=100')).items || [])
        .filter(c => c.selected !== false && !/#holiday@|#contacts@|addressbook#/.test(c.id)).slice(0, 10);
      const events = [];
      for (const cal of calendars) {
        let pageToken = '';
        for (let page = 0; page < 20; page++) {
          const q = new URLSearchParams({ timeMin: from.toISOString(), timeMax: to.toISOString(), singleEvents: 'true', showDeleted: 'false', maxResults: '250', ...(pageToken ? { pageToken } : {}) });
          const data = await call(`/calendars/${encodeURIComponent(cal.id)}/events?${q}`);
          for (const e of data.items || []) if (e.status !== 'cancelled' && (e.start?.dateTime || e.start?.date)) events.push(normalise(e, cal.id));
          pageToken = data.nextPageToken || '';
          if (!pageToken) break;
        }
      }
      return events;
    },

    async get(id) {
      const [cal, ev] = split(id);
      const e = await call(`/calendars/${encodeURIComponent(cal)}/events/${encodeURIComponent(ev)}`, { allow404: true });
      return e && e.status !== 'cancelled' ? normalise(e, cal) : null;
    },

    async create(p) {
      const cal = await adapter.ensureNoraCalendar();
      const e = await call(`/calendars/${encodeURIComponent(cal)}/events`, { method: 'POST', body: toGoogleEvent(p) });
      return { id: `${cal}${SEP}${e.id}`, modified: e.updated || null };
    },

    async update(id, p) {
      const [cal, ev] = split(id);
      const e = await call(`/calendars/${encodeURIComponent(cal)}/events/${encodeURIComponent(ev)}`, { method: 'PATCH', body: toGoogleEvent(p) });
      return { id, modified: e.updated || null };
    },

    async remove(id) {
      const [cal, ev] = split(id);
      await call(`/calendars/${encodeURIComponent(cal)}/events/${encodeURIComponent(ev)}`, { method: 'DELETE', allow404: true });
    },
  };
  return adapter;
}

function toGoogleEvent(p) {
  return {
    summary: p.title,
    description: p.notes || '',
    location: p.location || '',
    start: { dateTime: p.startLocal, timeZone: p.timeZone },
    end: { dateTime: p.endLocal, timeZone: p.timeZone },
  };
}
