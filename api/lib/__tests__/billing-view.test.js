import { describe, it, expect } from 'vitest';
import { buildStatements, subscriptionNetPence } from '../billing-view.js';

const credit = (at, p, note) => ({ created_at: at, amount_pence: p, note });
const letter = (at, net, vat, extra = {}) => ({ created_at: at, price_net_pence: net, vat_pence: vat, testmode: false, sheets: 1, ...extra });

describe('usage statements', () => {
  it('runs opening balance -> top-ups -> usage (with VAT) -> closing balance, carrying forward each month', () => {
    const s = buildStatements(
      [credit('2026-10-05T10:00:00Z', 10000)],
      [letter('2026-10-20T10:00:00Z', 332, 66, { notice_id: 'n1' }), letter('2026-11-03T10:00:00Z', 338, 68)],
      new Date('2026-11-29T12:00:00Z'));
    const [nov, oct] = s;
    expect(oct).toMatchObject({ month: '2026-10', opening_pence: 0, topup_total_pence: 10000, net_pence: 332, vat_pence: 66, gross_pence: 398, closing_pence: 9602 });
    expect(oct.lines[0].description).toBe('Notice, hard copy (1 page)');
    expect(nov).toMatchObject({ month: '2026-11', opening_pence: 9602, topup_total_pence: 0, gross_pence: 406, closing_pence: 9196, current: true });
    expect(nov.lines[0].description).toBe('Tracked letter (1 page)');
  });
  it('ignores test letters, and has nothing for an account with no activity', () => {
    expect(buildStatements([], [letter('2026-11-03T10:00:00Z', 332, 66, { testmode: true })], new Date('2026-11-29'))).toEqual([]);
    expect(buildStatements([], [], new Date('2026-11-29'))).toEqual([]);
  });
  it('can go below zero when more was spent than added', () => {
    const [m] = buildStatements([], [letter('2026-11-03T10:00:00Z', 332, 66)], new Date('2026-11-29'));
    expect(m.closing_pence).toBe(-398);
  });
});

describe('subscription price', () => {
  it('is Core plus the bolt-ons, ex VAT', () => {
    expect(subscriptionNetPence([])).toBe(2000);
    expect(subscriptionNetPence(['soc'])).toBe(4000);
    expect(subscriptionNetPence(['soc', 'assistant'])).toBe(7900);
  });
});

import { addMonthsClamped, subscriptionPeriods, vatOn } from '../billing-view.js';
describe('subscription periods', () => {
  it('counts monthly from the day they subscribed', () => {
    const p = subscriptionPeriods('2026-10-15T10:00:00Z', new Date('2026-12-20T00:00:00Z'));
    expect(p).toEqual([
      { period_start: '2026-10-15', period_end: '2026-11-14' },
      { period_start: '2026-11-15', period_end: '2026-12-14' },
      { period_start: '2026-12-15', period_end: '2027-01-14' },
    ]);
  });
  it('clamps the 31st to short months and none before the start', () => {
    expect(addMonthsClamped('2026-01-31T00:00:00Z', 1).toISOString().slice(0, 10)).toBe('2026-02-28');
    expect(subscriptionPeriods('2027-01-01T00:00:00Z', new Date('2026-12-01T00:00:00Z'))).toEqual([]);
    expect(subscriptionPeriods(null)).toEqual([]);
  });
  it('vat is 20%', () => expect(vatOn(7900)).toBe(1580));
});
