// api/calendar-sync.js
//
// POST /api/calendar-sync   (Authorization: Bearer <user token>)   { action: 'status' | 'enable' | 'disable' | 'sync', timezone? }
// Two-way sync between Nora's calendar and the signed-in user's own Outlook or Google calendar (see lib/calendar-sync.js).
// The provider is whichever one the user has connected for email. Same for every user.
import './lib/log-guard.js';
import { createClient } from '@supabase/supabase-js';
import { withUser } from './lib/api-auth.js';
import { providerFor, syncUserCalendar } from './lib/calendar-sync-run.js';

const db = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY);
export const config = { maxDuration: 60 };

const validZone = tz => { try { new Intl.DateTimeFormat('en-GB', { timeZone: tz }); return true; } catch { return false; } };

async function handler(req, res, auth) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  const userId = auth.userId;
  if (!userId) return res.status(400).json({ error: 'No user' });

  const action = String(req.body?.action || 'status');
  const provider = await providerFor(db, userId);
  if (!provider) return res.status(200).json({ provider: null, enabled: false, message: 'Connect Outlook or Google in Settings first.' });

  const { data: state } = await db.from('calendar_sync_state').select('*').eq('user_id', userId).eq('provider', provider).maybeSingle();
  const summary = row => ({
    provider, enabled: !!row?.enabled, needsReconnect: !!row?.needs_reconnect, lastSyncAt: row?.last_sync_at || null,
    lastError: row?.last_error || null, timezone: row?.timezone || 'Europe/London',
  });

  if (action === 'status') return res.status(200).json(summary(state));

  if (action === 'disable') {
    await db.from('calendar_sync_state').update({ enabled: false, updated_at: new Date().toISOString() }).eq('user_id', userId).eq('provider', provider);
    // Their calendar and the "Nora" calendar in it are left exactly as they are; only the read-only busy copies in Nora go.
    await db.from('external_calendar_events').delete().eq('user_id', userId).eq('provider', provider);
    return res.status(200).json({ ...summary(state), enabled: false });
  }

  const timeZone = validZone(req.body?.timezone) ? String(req.body.timezone) : (state?.timezone || 'Europe/London');

  if (action === 'enable') {
    await db.from('calendar_sync_state').upsert({
      user_id: userId, provider, enabled: true, timezone: timeZone, updated_at: new Date().toISOString(),
    }, { onConflict: 'user_id,provider' });
  } else if (action === 'sync') {
    if (!state?.enabled) return res.status(200).json(summary(state));
    // A sync a moment ago is still fresh: the Calendar page asks every time it opens.
    if (state.last_sync_at && Date.now() - Date.parse(state.last_sync_at) < 45000 && !req.body?.force) return res.status(200).json({ ...summary(state), skipped: true });
  } else {
    return res.status(400).json({ error: 'Unknown action' });
  }

  const outcome = await syncUserCalendar(db, { userId, provider, timeZone });
  const { data: after } = await db.from('calendar_sync_state').select('*').eq('user_id', userId).eq('provider', provider).maybeSingle();
  return res.status(200).json({ ...summary(after), ok: outcome.ok, counts: outcome.counts || null });
}

export default withUser(handler);
