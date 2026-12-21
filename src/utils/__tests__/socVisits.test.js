import { describe, it, expect } from 'vitest';
import { getSocVisits, upsertVisit, removeVisitForTask, socFieldsFromVisits, latestVisit, allSocDatesText } from '../socVisits';

describe('SOC visits', () => {
  it('turns a single old date into one visit', () => {
    const v = getSocVisits({ soc_agreed_date: '2026-12-09', soc_status: 'complete' });
    expect(v).toHaveLength(1);
    expect(v[0]).toMatchObject({ date: '2026-12-09', status: 'complete' });
  });
  it('booking another visit keeps the first, and the card shows the latest', () => {
    let v = [{ id: 'a', date: '2026-12-09', status: 'complete' }];
    v = upsertVisit(v, { date: '2027-01-20', time: '10:00', status: 'booked', taskId: 't2' });
    expect(v).toHaveLength(2);
    const f = socFieldsFromVisits(v);
    expect(f.soc_agreed_date).toBe('2027-01-20');
    expect(f.soc_visits.map((x) => x.date)).toEqual(['2026-12-09', '2027-01-20']);
  });
  it('re-dating the same diary task changes that visit only', () => {
    let v = upsertVisit([], { date: '2026-12-09', status: 'booked', taskId: 't1' });
    v = upsertVisit(v, { date: '2027-01-20', status: 'booked', taskId: 't2' });
    v = upsertVisit(v, { date: '2027-01-27', status: 'booked', taskId: 't2' });
    expect(v.map((x) => x.date).sort()).toEqual(['2026-12-09', '2027-01-27']);
  });
  it('removing a booking removes only its visit, and the earlier one shows again', () => {
    let v = upsertVisit([], { date: '2026-12-09', status: 'complete', taskId: 't1' });
    v = upsertVisit(v, { date: '2026-12-22', status: 'booked', taskId: 't2' });
    v = removeVisitForTask(v, 't2');
    expect(socFieldsFromVisits(v).soc_agreed_date).toBe('2026-12-09');
    expect(removeVisitForTask(v, '')).toHaveLength(1);
  });
  it('ignores cancelled visits for the card', () => {
    const v = [{ id: 'a', date: '2026-12-09', status: 'complete' }, { id: 'b', date: '2026-12-22', status: 'cancelled' }].map((x) => ({ time: '', task_id: '', ...x }));
    expect(latestVisit(v).date).toBe('2026-12-09');
    expect(socFieldsFromVisits(v).soc_status).toBe('complete');
  });
  it('clears the single-date fields when nothing is left', () => {
    expect(socFieldsFromVisits([])).toMatchObject({ soc_agreed_date: null, soc_status: null, soc_visits: [] });
  });
  it('lists every date for an award', () => {
    const ao = { soc_visits: [{ date: '2026-12-09', status: 'complete' }, { date: '2027-01-20', status: 'booked' }, { date: '2027-02-01', status: 'cancelled' }] };
    expect(allSocDatesText(ao)).toBe('9th December 2026 and 20th January 2027');
    expect(allSocDatesText({ soc_agreed_date: '2026-12-09' })).toBe('9th December 2026');
  });
});
