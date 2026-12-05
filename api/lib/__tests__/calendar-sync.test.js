import { describe, it, expect } from 'vitest';
import { runCalendarSync, isSyncableTask, taskTimes, normaliseTime, localParts, noraHash } from '../calendar-sync.js';

// A tiny in-memory stand-in for the database, enough for the sync rules.
function fakeDb(seed = {}) {
  const tables = { tasks: [], calendar_sync_links: [], external_calendar_events: [], ...seed };
  let n = 0;
  const builder = (name) => {
    const filters = [];
    let op = 'select', payload = null, onConflict = null;
    const rows = () => tables[name].filter(r => filters.every(f => f(r)));
    const api = {
      select() { return api; },
      insert(p) { op = 'insert'; payload = p; return api; },
      update(p) { op = 'update'; payload = p; return api; },
      upsert(p, o) { op = 'upsert'; payload = p; onConflict = o?.onConflict; return api; },
      delete() { op = 'delete'; return api; },
      eq(c, v) { filters.push(r => r[c] === v); return api; },
      in(c, vs) { filters.push(r => vs.includes(r[c])); return api; },
      gte(c, v) { filters.push(r => r[c] >= v); return api; },
      lte(c, v) { filters.push(r => r[c] <= v); return api; },
      then(resolve) {
        let data = null;
        if (op === 'select') data = rows();
        if (op === 'insert') { (Array.isArray(payload) ? payload : [payload]).forEach(p => tables[name].push({ id: `id${++n}`, ...p })); }
        if (op === 'update') rows().forEach(r => Object.assign(r, payload));
        if (op === 'delete') tables[name] = tables[name].filter(r => !filters.every(f => f(r)));
        if (op === 'upsert') {
          const keys = onConflict.split(',');
          for (const p of payload) {
            const hit = tables[name].find(r => keys.every(k => r[k] === p[k]));
            if (hit) Object.assign(hit, p); else tables[name].push({ id: `id${++n}`, ...p });
          }
        }
        return Promise.resolve({ data, error: null }).then(resolve);
      },
    };
    return api;
  };
  return { tables, from: builder };
}

// A fake calendar. Events live in "external"; create/update/remove behave like a real provider (modified stamps change).
function fakeAdapter(external = []) {
  let stamp = 0;
  const calls = { create: [], update: [], remove: [] };
  const adapter = {
    external, calls,
    async ensureNoraCalendar() { return 'nora-cal'; },
    async list() { return external.map(e => ({ ...e })); },
    async get(id) { return external.find(e => e.id === id) || null; },
    async create(p) { const e = { id: `ext${external.length + 1}`, calendarId: 'nora-cal', title: p.title, startIso: p.startLocal + 'Z', endIso: p.endLocal + 'Z', allDay: false, showAs: 'busy', modified: `m${++stamp}` }; external.push(e); calls.create.push(p); return { id: e.id, modified: e.modified }; },
    async update(id, p) { const e = external.find(x => x.id === id); e.title = p.title; e.modified = `m${++stamp}`; calls.update.push(p); return { id, modified: e.modified }; },
    async remove(id) { const i = external.findIndex(x => x.id === id); if (i >= 0) external.splice(i, 1); calls.remove.push(id); },
  };
  return adapter;
}

const NOW = new Date('2026-12-05T09:00:00Z');
const task = (over = {}) => ({ id: 't1', user_id: 'u1', task_type: 'meeting', title: 'Call with Mark', due_date: '2026-12-10', time: '14:00', end_time: '15:00', updated_at: '2026-12-01T00:00:00Z', ...over });
const run = (db, adapter) => runCalendarSync({ db, adapter, userId: 'u1', provider: 'outlook', timeZone: 'Europe/London', now: NOW });

describe('what gets synced', () => {
  it('timed appointments only', () => {
    expect(isSyncableTask(task())).toBe(true);
    expect(isSyncableTask(task({ task_type: 'soc' }))).toBe(true);
    expect(isSyncableTask(task({ task_type: 'email' }))).toBe(false);
    expect(isSyncableTask(task({ task_type: 'notice_consent_deadline' }))).toBe(false);
    expect(isSyncableTask(task({ time: '' }))).toBe(false);
    expect(isSyncableTask(task({ due_date: null }))).toBe(false);
  });
  it('reads times people actually type', () => {
    expect(normaliseTime('9:30')).toBe('09:30');
    expect(normaliseTime('2.15pm')).toBe('14:15');
    expect(normaliseTime('12am')).toBe('00:00');
    expect(normaliseTime('soon')).toBe('');
  });
  it('defaults the end to an hour after the start, and survives midnight', () => {
    expect(taskTimes(task({ end_time: null }))).toMatchObject({ endTime: '15:00', endDate: '2026-12-10' });
    expect(taskTimes(task({ time: '23:30', end_time: null }))).toMatchObject({ endTime: '00:30', endDate: '2026-12-11' });
  });
  it('converts UTC to local time in a zone, including summer time', () => {
    expect(localParts('2026-12-10T14:00:00Z', 'Europe/London')).toEqual({ date: '2026-12-10', time: '14:00' });
    expect(localParts('2026-07-10T13:00:00Z', 'Europe/London')).toEqual({ date: '2026-07-10', time: '14:00' });
  });
});

describe('Nora -> their calendar', () => {
  it('creates a new appointment in their calendar and links it', async () => {
    const db = fakeDb({ tasks: [task()] });
    const adapter = fakeAdapter();
    const r = await run(db, adapter);
    expect(r.pushed).toBe(1);
    expect(adapter.calls.create[0]).toMatchObject({ title: 'Call with Mark', startLocal: '2026-12-10T14:00:00', endLocal: '2026-12-10T15:00:00', timeZone: 'Europe/London' });
    expect(db.tables.calendar_sync_links).toHaveLength(1);
  });
  it('a second run with nothing changed does nothing', async () => {
    const db = fakeDb({ tasks: [task()] });
    const adapter = fakeAdapter();
    await run(db, adapter);
    const r = await run(db, adapter);
    expect(r).toMatchObject({ pushed: 0, updatedHere: 0, updatedThere: 0, removedThere: 0, closedHere: 0 });
    expect(adapter.calls.create).toHaveLength(1);
  });
  it('a change made in Nora goes to their calendar', async () => {
    const db = fakeDb({ tasks: [task()] });
    const adapter = fakeAdapter();
    await run(db, adapter);
    db.tables.tasks[0].title = 'Call with Mark (moved)';
    db.tables.tasks[0].updated_at = '2026-12-05T08:00:00Z';
    const r = await run(db, adapter);
    expect(r.updatedThere).toBe(1);
    expect(adapter.external[0].title).toBe('Call with Mark (moved)');
  });
  it('a Nora item that no longer exists removes its calendar event', async () => {
    const db = fakeDb({ tasks: [task()] });
    const adapter = fakeAdapter();
    await run(db, adapter);
    db.tables.tasks.length = 0;
    const r = await run(db, adapter);
    expect(r.removedThere).toBe(1);
    expect(adapter.external).toHaveLength(0);
    expect(db.tables.calendar_sync_links).toHaveLength(0);
  });
});

describe('their calendar -> Nora', () => {
  it('a move made in their calendar updates the Nora item', async () => {
    const db = fakeDb({ tasks: [task()] });
    const adapter = fakeAdapter();
    await run(db, adapter);
    Object.assign(adapter.external[0], { startIso: '2026-12-11T10:00:00Z', endIso: '2026-12-11T11:30:00Z', modified: 'theirs', title: 'Call with Mark' });
    const r = await run(db, adapter);
    expect(r.updatedHere).toBe(1);
    expect(db.tables.tasks[0]).toMatchObject({ due_date: '2026-12-11', time: '10:00', end_time: '11:30' });
  });
  it('when both changed, the later edit wins', async () => {
    const db = fakeDb({ tasks: [task()] });
    const adapter = fakeAdapter();
    await run(db, adapter);
    db.tables.tasks[0].title = 'Nora version';
    db.tables.tasks[0].updated_at = '2026-12-05T08:00:00Z';
    Object.assign(adapter.external[0], { title: 'Their version', modified: '2026-12-05T08:30:00Z' });
    await run(db, adapter);
    expect(db.tables.tasks[0].title).toBe('Their version');
  });
  it('an event deleted in their calendar completes the Nora item, never deletes it', async () => {
    const db = fakeDb({ tasks: [task()] });
    const adapter = fakeAdapter();
    await run(db, adapter);
    adapter.external.length = 0;
    const r = await run(db, adapter);
    expect(r.closedHere).toBe(1);
    expect(db.tables.tasks).toHaveLength(1);
    expect(db.tables.tasks[0].status).toBe('complete');
    expect(db.tables.tasks[0].comment).toMatch(/Removed from your Outlook calendar/);
    expect(db.tables.calendar_sync_links).toHaveLength(0);
  });
  it('a failed read of their calendar changes nothing', async () => {
    const db = fakeDb({ tasks: [task()] });
    const adapter = fakeAdapter();
    await run(db, adapter);
    adapter.list = async () => { throw new Error('Graph is down'); };
    await expect(run(db, adapter)).rejects.toThrow('Graph is down');
    expect(db.tables.tasks[0].status).toBeUndefined();
    expect(db.tables.calendar_sync_links).toHaveLength(1);
  });
  it('other appointments become read-only busy blocks, but Nora-synced events and free time do not', async () => {
    const db = fakeDb({ tasks: [task()] });
    const adapter = fakeAdapter([
      { id: 'mine', calendarId: 'main', title: 'Dentist', startIso: '2026-12-12T09:00:00Z', endIso: '2026-12-12T10:00:00Z', allDay: false, showAs: 'busy', modified: 'a' },
      { id: 'free1', calendarId: 'main', title: 'Reminder', startIso: '2026-12-12T11:00:00Z', endIso: '2026-12-12T12:00:00Z', allDay: false, showAs: 'free', modified: 'b' },
    ]);
    await run(db, adapter);
    const r = await run(db, adapter);
    expect(r.busyBlocks).toBe(1);
    expect(db.tables.external_calendar_events.map(e => e.title)).toEqual(['Dentist']);
  });
  it('a busy block that disappears from their calendar is removed from Nora', async () => {
    const db = fakeDb();
    const adapter = fakeAdapter([{ id: 'x', calendarId: 'main', title: 'Gone', startIso: '2026-12-12T09:00:00Z', endIso: '2026-12-12T10:00:00Z', allDay: false, showAs: 'busy', modified: 'a' }]);
    await run(db, adapter);
    expect(db.tables.external_calendar_events).toHaveLength(1);
    adapter.external.length = 0;
    await run(db, adapter);
    expect(db.tables.external_calendar_events).toHaveLength(0);
  });
});

describe('change detection', () => {
  it('only the carried fields matter', () => {
    expect(noraHash(task())).toBe(noraHash(task({ description: 'different notes', priority: 'high' })));
    expect(noraHash(task())).not.toBe(noraHash(task({ time: '15:00' })));
  });
});
