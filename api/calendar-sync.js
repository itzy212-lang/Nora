// api/calendar-sync.js
//
// POST /api/calendar-sync   (Authorization: Bearer <user token>)   { action: 'status' | 'enable' | 'disable' | 'sync' | 'setProvider' | 'homiConnect' | 'homiDisconnect', timezone?, provider?, returnTo? }
// Two-way sync between Nora's calendar and the signed-in user's own Outlook or Google calendar (see lib/calendar-sync.js).
// The calendar is the user's own choice of Outlook or Google (calendar_provider), defaulting to their email provider.
// It does not have to match the mail. Same for every user.
import './lib/log-guard.js';
import { createClient } from '@supabase/supabase-js';
import { withUser } from './lib/api-auth.js';
import { providerFor, connectionsFor, syncUserCalendar } from './lib/calendar-sync-run.js';
import { homiConnectUrl, homiUnlink, HomiLinkError } from './lib/calendar-homi.js';

const db = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY);
export const config = { maxDuration: 60 };

const validZone = tz => { try { new Intl.DateTimeFormat('en-GB', { timeZone: tz }); return true; } catch { return false; } };

async function handler(req, res, auth) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  const userId = auth.userId;
  if (!userId) return res.status(400).json({ error: 'No user' });

  const action = String(req.body?.action || 'status');
  let provider = await providerFor(db, userId);
  const connections = await connectionsFor(db, userId);

  if (action === 'setProvider') {
    const next = ['gmail', 'outlook', 'homi'].includes(req.body?.provider) ? req.body.provider : null;
    if (!next) return res.status(400).json({ error: 'Choose Outlook, Google or Homi' });
    if (next !== provider) {
      if (provider) {
        // Leave their old calendar and its "Nora" calendar exactly as they are; only stop syncing and drop the read-only busy copies.
        await db.from('calendar_sync_state').update({ enabled: false, updated_at: new Date().toISOString() }).eq('user_id', userId).eq('provider', provider);
        await db.from('external_calendar_events').delete().eq('user_id', userId).eq('provider', provider);
        await db.from('calendar_sync_links').delete().eq('user_id', userId).eq('provider', provider);
      }
      const { error } = await db.from('user_integrations').update({ calendar_provider: next, updated_at: new Date().toISOString() }).eq('user_id', userId);
      if (error) return res.status(500).json({ error: 'Could not save that choice' });
    }
    provider = next;
  }

  if (action === 'homiConnect') {
    // Where Homi sends them back to must be this app, so the signed request cannot be used to bounce someone elsewhere.
    let back;
    try { back = new URL(String(req.body?.returnTo || '')); } catch { back = null; }
    if (!back || back.host !== req.headers.host) return res.status(400).json({ error: 'Bad return address' });
    try { return res.status(200).json({ url: homiConnectUrl(userId, back.toString()) }); }
    catch (e) { return res.status(400).json({ error: e instanceof HomiLinkError ? e.message : 'Could not start the connection' }); }
  }

  if (action === 'homiDisconnect') {
    try { await homiUnlink(userId); } catch (e) { return res.status(502).json({ error: e instanceof HomiLinkError ? e.message : 'Could not disconnect' }); }
    await db.from('calendar_sync_state').update({ enabled: false, updated_at: new Date().toISOString() }).eq('user_id', userId).eq('provider', 'homi');
    await db.from('external_calendar_events').delete().eq('user_id', userId).eq('provider', 'homi');
    await db.from('calendar_sync_links').delete().eq('user_id', userId).eq('provider', 'homi');
    return res.status(200).json({ ok: true });
  }

  if (!provider) return res.status(200).json({ provider: null, enabled: false, connections, message: 'Choose Outlook, Google or Homi for your calendar.' });

  const { data: state } = await db.from('calendar_sync_state').select('*').eq('user_id', userId).eq('provider', provider).maybeSingle();
  const summary = row => ({
    provider, connections, enabled: !!row?.enabled, needsReconnect: !!row?.needs_reconnect, lastSyncAt: row?.last_sync_at || null,
    lastError: row?.last_error || null, timezone: row?.timezone || 'Europe/London',
  });

  if (action === 'status' || action === 'setProvider') return res.status(200).json(summary(state));

  if (action === 'disable') {
    await db.from('calendar_sync_state').update({ enabled: false, updated_at: new Date().toISOString() }).eq('user_id', userId).eq('provider', provider);
    // Their calendar and the "Nora" calendar in it are left exactly as they are; only the read-only busy copies in Nora go.
    await db.from('external_calendar_events').delete().eq('user_id', userId).eq('provider', provider);
    // Forget which Nora item matched which event, so turning it on again later starts fresh. Otherwise a calendar deleted
    // in the meantime would look like every event had been deleted, and Nora would mark those items complete.
    await db.from('calendar_sync_links').delete().eq('user_id', userId).eq('provider', provider);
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
