// api/lib/calendar-sync-run.js — runs a calendar sync for one user, for whichever provider they use (Outlook or Google).
// Shared by the signed-in endpoint (api/calendar-sync.js) and the scheduled job (api/cron-calendar-sync.js).

import { runCalendarSync } from './calendar-sync.js';
import { outlookAdapter, CalendarPermissionError } from './calendar-outlook.js';
import { googleAdapter } from './calendar-google.js';
import { homiAdapter, homiConfigured, homiLinked } from './calendar-homi.js';

// The calendar can be a different one from the mail: calendar_provider if the user chose one, otherwise the email provider.
export async function providerFor(db, userId) {
  const { data } = await db.from('user_integrations').select('email_provider, calendar_provider').eq('user_id', userId).maybeSingle();
  const pick = v => (v === 'gmail' ? 'gmail' : v === 'outlook' ? 'outlook' : v === 'homi' ? 'homi' : null);
  return pick(data?.calendar_provider) || pick(data?.email_provider);
}

/** Which calendars this user has connected, plus their email provider (used by Settings). */
export async function connectionsFor(db, userId) {
  const { data: integ } = await db.from('user_integrations').select('email_provider, gmail_refresh_token, calendar_provider').eq('user_id', userId).maybeSingle();
  const { data: authUser } = await db.auth.admin.getUserById(userId);
  const email = String(authUser?.user?.email || '').toLowerCase();
  const { data: accounts } = await db.from('email_accounts').select('id, reconnect_required').eq('provider', 'outlook').in('user_id', [userId, email].filter(Boolean));
  return {
    emailProvider: integ?.email_provider || null,
    outlook: !!(accounts || []).length,
    gmail: !!integ?.gmail_refresh_token,
    homiAvailable: homiConfigured(), // the link to Homi is switched on for this server
    homi: integ?.calendar_provider === 'homi' ? await homiLinked(userId) : false, // only asked of Homi for people who chose it
  };
}

async function buildAdapter(db, userId, provider, timeZone) {
  if (provider === 'homi') return homiAdapter({ userId });
  if (provider === 'gmail') {
    const { data: integration } = await db.from('user_integrations').select('*').eq('user_id', userId).maybeSingle();
    if (!integration?.gmail_refresh_token) throw new CalendarPermissionError('Google is not connected');
    return googleAdapter({ db, integration, timeZone });
  }
  // Outlook accounts are keyed by the user's email address (older rows) or their id.
  const { data: authUser } = await db.auth.admin.getUserById(userId);
  const email = String(authUser?.user?.email || '').toLowerCase();
  const { data: accounts } = await db.from('email_accounts').select('*').eq('provider', 'outlook').in('user_id', [userId, email].filter(Boolean));
  const account = (accounts || [])[0];
  if (!account || account.reconnect_required) throw new CalendarPermissionError('Outlook needs reconnecting');
  return outlookAdapter({ db, account, timeZone });
}

/** Runs one sync and records the outcome in calendar_sync_state. Never throws; returns { ok, ... }. */
export async function syncUserCalendar(db, { userId, provider, timeZone }) {
  const stamp = { updated_at: new Date().toISOString() };
  try {
    const adapter = await buildAdapter(db, userId, provider, timeZone);
    const counts = await runCalendarSync({ db, adapter, userId, provider, timeZone });
    await db.from('calendar_sync_state').update({
      ...stamp, nora_calendar_id: counts.noraCalendarId || null, needs_reconnect: false, last_error: null, last_sync_at: new Date().toISOString(),
    }).eq('user_id', userId).eq('provider', provider);
    return { ok: true, counts };
  } catch (e) {
    const needsReconnect = !!e?.needsReconnect;
    console.warn(`[calendar-sync] ${provider} sync failed for ${userId}: ${e?.message}`);
    await db.from('calendar_sync_state').update({
      ...stamp, needs_reconnect: needsReconnect, last_error: String(e?.message || 'Sync failed').slice(0, 300),
    }).eq('user_id', userId).eq('provider', provider);
    return { ok: false, needsReconnect, error: e?.message || 'Sync failed' };
  }
}
