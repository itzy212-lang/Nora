// api/lib/calendar-sync.js
//
// Two-way calendar sync between Nora and the user's own calendar (Outlook or Google). Same for every user.
//
// What is synced, and where:
//   Nora -> their calendar : timed appointments (SoC appointments, site visits, meetings, calls, other appointments)
//                            are written to a separate calendar called "Nora", never to the main diary.
//   their calendar -> Nora : changes made to those events (moved, retitled) come back, last edit wins; anything else
//                            in their calendars is read as a read-only busy block so they can see when they are free.
// Tasks, deadlines and untimed items are not synced.
//
// Safety rules:
//   - Nothing in Nora is ever deleted by the sync. If a synced event is deleted in their calendar, the Nora item is marked
//     complete with a note, so the record stays. (A Nora item that has genuinely been deleted removes its calendar event.)
//   - If listing their calendar fails, nothing is changed that run (a failed read is never treated as "everything was deleted").
//   - Only events inside a window (a week back to six months ahead) are looked at.
//
// The provider-specific calls live in calendar-outlook.js / calendar-google.js and are passed in as an "adapter", so the
// rules here are the same for both and can be tested without either.

export const SYNC_TASK_TYPES = ['soc', 'site_visit', 'meeting', 'call', 'appointment'];
export const WINDOW_DAYS_BACK = 7;
export const WINDOW_DAYS_AHEAD = 180;

const pad = n => String(n).padStart(2, '0');

export function ymd(date) {
  return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`;
}

/** "9:30", "09:30", "9.30am", "2:15 PM" -> "HH:MM" (24h), or '' when it is not a time. */
export function normaliseTime(value) {
  const m = String(value ?? '').trim().toLowerCase().match(/^(\d{1,2})(?:[:.](\d{2}))?\s*(am|pm)?$/);
  if (!m) return '';
  let h = Number(m[1]);
  const min = Number(m[2] || 0);
  if (m[3] === 'pm' && h < 12) h += 12;
  if (m[3] === 'am' && h === 12) h = 0;
  if (h > 23 || min > 59) return '';
  return `${pad(h)}:${pad(min)}`;
}

export function isSyncableTask(task) {
  if (!task || !SYNC_TASK_TYPES.includes(String(task.task_type || '').toLowerCase())) return false;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(task.due_date || ''))) return false;
  return !!normaliseTime(task.time || task.start_time);
}

/** The local start and end of a task (date and "HH:MM"), end defaulting to an hour after the start. */
export function taskTimes(task) {
  const startTime = normaliseTime(task.time || task.start_time);
  const startDate = String(task.due_date);
  let endTime = normaliseTime(task.end_time);
  let endDate = /^\d{4}-\d{2}-\d{2}$/.test(String(task.end_date || '')) ? String(task.end_date) : startDate;
  if (!endTime || `${endDate}T${endTime}` <= `${startDate}T${startTime}`) {
    const [h, m] = startTime.split(':').map(Number);
    const t = new Date(Date.UTC(2000, 0, 1, h + 1, m));
    endTime = `${pad(t.getUTCHours())}:${pad(t.getUTCMinutes())}`;
    endDate = t.getUTCDate() === 1 ? startDate : ymd(new Date(Date.parse(`${startDate}T00:00:00Z`) + 86400000));
  }
  return { startDate, startTime, endDate, endTime };
}

/** A fingerprint of everything the sync carries, to tell whether Nora's side changed since the last sync. */
export function noraHash(task) {
  const t = taskTimes(task);
  return JSON.stringify([String(task.title || '').trim(), t.startDate, t.startTime, t.endDate, t.endTime]);
}

export function taskToEventPayload(task, timeZone) {
  const t = taskTimes(task);
  return {
    title: String(task.title || 'Nora appointment').trim() || 'Nora appointment',
    location: String(task.ao_address_snapshot || task.project_address_snapshot || '').trim(),
    notes: String(task.description || '').trim(),
    startLocal: `${t.startDate}T${t.startTime}:00`,
    endLocal: `${t.endDate}T${t.endTime}:00`,
    timeZone,
  };
}

/** A UTC instant -> the local calendar date and "HH:MM" in a time zone. */
export function localParts(iso, timeZone) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-GB', {
    timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
  }).formatToParts(d).filter(p => p.type !== 'literal').map(p => [p.type, p.value]));
  return { date: `${parts.year}-${parts.month}-${parts.day}`, time: `${parts.hour}:${parts.minute}` };
}

function windowFor(now = new Date()) {
  const from = new Date(now.getTime() - WINDOW_DAYS_BACK * 86400000);
  const to = new Date(now.getTime() + WINDOW_DAYS_AHEAD * 86400000);
  return { from, to, fromYmd: ymd(from), toYmd: ymd(to) };
}

/**
 * Runs one sync for one user and provider.
 *   db       - a service-role Supabase client
 *   adapter  - { ensureNoraCalendar, list({from,to}), get(id), create(payload), update(id,payload), remove(id) }
 *              list() returns [{ id, calendarId, title, startIso, endIso, allDay, showAs, modified }]; create/update return { id, modified }
 *   returns  - counts, for the status line
 */
export async function runCalendarSync({ db, adapter, userId, provider, timeZone = 'Europe/London', now = new Date() }) {
  const result = { pushed: 0, updatedHere: 0, updatedThere: 0, removedThere: 0, closedHere: 0, busyBlocks: 0 };
  const { from, to, fromYmd, toYmd } = windowFor(now);
  const noraCalendarId = await adapter.ensureNoraCalendar();

  // Read their calendars first. If this throws, nothing has been changed yet.
  const external = await adapter.list({ from, to });
  const extById = new Map(external.map(e => [e.id, e]));

  const { data: taskRows, error: taskError } = await db.from('tasks').select('*')
    .eq('user_id', userId).in('task_type', SYNC_TASK_TYPES).gte('due_date', fromYmd).lte('due_date', toYmd);
  if (taskError) throw new Error(`Could not read tasks: ${taskError.message}`);
  const tasks = (taskRows || []).filter(isSyncableTask);

  const { data: linkRows, error: linkError } = await db.from('calendar_sync_links').select('*').eq('user_id', userId).eq('provider', provider);
  if (linkError) throw new Error(`Could not read sync links: ${linkError.message}`);
  const links = new Map((linkRows || []).map(l => [l.task_id, l]));

  const saveLink = async (task, ext, existing) => {
    const row = { user_id: userId, provider, task_id: task.id, external_id: ext.id, nora_hash: noraHash(task), external_modified: ext.modified || null, synced_at: new Date().toISOString() };
    if (existing) await db.from('calendar_sync_links').update(row).eq('id', existing.id);
    else await db.from('calendar_sync_links').insert(row);
  };

  for (const task of tasks) {
    const link = links.get(task.id);

    // Not in their calendar yet: create it in the Nora calendar.
    if (!link) {
      const made = await adapter.create(taskToEventPayload(task, timeZone));
      await saveLink(task, made, null);
      result.pushed++;
      continue;
    }

    let ext = extById.get(link.external_id) || null;
    if (!ext) {
      // Missing from the list: confirm it is really gone before treating it as deleted.
      ext = await adapter.get(link.external_id);
      if (!ext) {
        const note = `Removed from your ${provider === 'gmail' ? 'Google' : provider === 'homi' ? 'Homi' : 'Outlook'} calendar on ${ymd(now)}.`;
        await db.from('tasks').update({ status: 'complete', completed_at: now.toISOString(), comment: [task.comment, note].filter(Boolean).join('\n') }).eq('id', task.id);
        await db.from('calendar_sync_links').delete().eq('id', link.id);
        result.closedHere++;
        continue;
      }
    }

    const noraChanged = noraHash(task) !== link.nora_hash;
    const extChanged = (ext.modified || null) !== (link.external_modified || null);
    if (!noraChanged && !extChanged) continue;

    // Both changed, or only one: the later edit wins.
    const noraEdited = Date.parse(task.updated_at || 0) || 0;
    const extEdited = Date.parse(ext.modified || 0) || 0;
    const takeTheirs = extChanged && (!noraChanged || extEdited >= noraEdited);

    if (takeTheirs) {
      if (ext.allDay) { await saveLink(task, ext, link); continue; } // an all-day event cannot carry a time; leave it be
      const s = localParts(ext.startIso, timeZone);
      const e = localParts(ext.endIso, timeZone);
      if (!s || !e) { await saveLink(task, ext, link); continue; }
      const changes = { due_date: s.date, time: s.time, start_time: s.time, end_time: e.time, end_date: e.date !== s.date ? e.date : null };
      if (ext.title && ext.title.trim() && ext.title.trim() !== String(task.title || '').trim()) changes.title = ext.title.trim();
      await db.from('tasks').update(changes).eq('id', task.id);
      await saveLink({ ...task, ...changes }, ext, link);
      result.updatedHere++;
    } else {
      const updated = await adapter.update(link.external_id, taskToEventPayload(task, timeZone));
      await saveLink(task, updated || ext, link);
      result.updatedThere++;
    }
  }

  // A synced Nora item that no longer exists at all (deleted, not just out of the window): remove its calendar event.
  const seen = new Set(tasks.map(t => t.id));
  const orphanLinks = [...links.values()].filter(l => !seen.has(l.task_id));
  if (orphanLinks.length) {
    const { data: stillThere, error } = await db.from('tasks').select('id').in('id', orphanLinks.map(l => l.task_id));
    if (error) throw new Error(`Could not check tasks: ${error.message}`);
    const present = new Set((stillThere || []).map(t => t.id));
    for (const l of orphanLinks) {
      if (present.has(l.task_id)) continue;
      try { await adapter.remove(l.external_id); } catch { /* already gone */ }
      await db.from('calendar_sync_links').delete().eq('id', l.id);
      result.removedThere++;
    }
  }

  // Everything else in their calendars is a read-only busy block (not Nora's own synced events).
  const linkedExternalIds = new Set([...links.values()].map(l => l.external_id));
  const { data: freshLinks } = await db.from('calendar_sync_links').select('external_id').eq('user_id', userId).eq('provider', provider);
  (freshLinks || []).forEach(l => linkedExternalIds.add(l.external_id));
  const blocks = external
    .filter(e => !linkedExternalIds.has(e.id) && e.showAs !== 'free')
    .map(e => ({
      user_id: userId, provider, external_id: e.id, calendar_id: e.calendarId || null,
      title: e.title || 'Busy', start_at: e.startIso, end_at: e.endIso, all_day: !!e.allDay,
      show_as: e.showAs || 'busy', updated_at: new Date().toISOString(),
    }));
  if (blocks.length) {
    const { error } = await db.from('external_calendar_events').upsert(blocks, { onConflict: 'user_id,provider,external_id' });
    if (error) throw new Error(`Could not save busy blocks: ${error.message}`);
  }
  // Remove stored blocks inside the window that are no longer in their calendar (or are now Nora-synced).
  const keep = new Set(blocks.map(b => b.external_id));
  const { data: stored } = await db.from('external_calendar_events').select('id, external_id').eq('user_id', userId).eq('provider', provider)
    .gte('start_at', from.toISOString()).lte('start_at', to.toISOString());
  const stale = (stored || []).filter(r => !keep.has(r.external_id)).map(r => r.id);
  if (stale.length) await db.from('external_calendar_events').delete().in('id', stale);
  result.busyBlocks = blocks.length;
  result.noraCalendarId = noraCalendarId;
  return result;
}
