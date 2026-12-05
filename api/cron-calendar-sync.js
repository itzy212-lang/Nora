// api/cron-calendar-sync.js — keeps every user's calendar sync up to date in the background (see lib/calendar-sync.js).
// Only Vercel's cron call, signed with CRON_SECRET, is accepted.
import './lib/log-guard.js';
import crypto from 'crypto';
import { createClient } from '@supabase/supabase-js';
import { syncUserCalendar } from './lib/calendar-sync-run.js';

export const config = { maxDuration: 120 };

const same = (a, b) => {
  const x = Buffer.from(String(a || '')); const y = Buffer.from(String(b || ''));
  return x.length === y.length && x.length > 0 && crypto.timingSafeEqual(x, y);
};

export default async function handler(req, res) {
  const header = String(req.headers?.authorization || '');
  if (!same(header, `Bearer ${process.env.CRON_SECRET}`)) return res.status(401).json({ error: 'Unauthorized' });

  const db = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY);
  const { data: rows, error } = await db.from('calendar_sync_state').select('user_id, provider, timezone')
    .eq('enabled', true).eq('needs_reconnect', false).order('last_sync_at', { ascending: true, nullsFirst: true }).limit(40);
  if (error) return res.status(500).json({ error: 'Could not load' });

  const startedAt = Date.now();
  let ran = 0, failed = 0;
  for (const r of rows || []) {
    if (Date.now() - startedAt > 90000) break; // leave the rest for the next run
    const out = await syncUserCalendar(db, { userId: r.user_id, provider: r.provider, timeZone: r.timezone || 'Europe/London' });
    ran++; if (!out.ok) failed++;
  }
  return res.status(200).json({ ran, failed });
}
