import { describe, it, expect } from 'vitest';
import { getAwardHistory, awardFieldsFromHistory, addAward } from '../awardHistory';

describe('award history', () => {
  it('makes one entry from an old single date', () => {
    const h = getAwardHistory({ award_served_date: '2026-11-02' });
    expect(h).toHaveLength(1);
    expect(h[0].date).toBe('2026-11-02');
  });
  it('keeps every award and uses the latest date', () => {
    const ao = { status: 'award_served', award_history: [{ id: 'a', date: '2026-11-02' }] };
    const out = addAward(ao, { date: '2026-12-01' });
    expect(out.award_history).toHaveLength(2);
    expect(out.award_served_date).toBe('2026-12-01');
  });
  it('falls back to the earlier award when the latest is deleted', () => {
    const out = awardFieldsFromHistory([{ id: 'a', date: '2026-11-02' }], { status: 'award_served' });
    expect(out.award_served_date).toBe('2026-11-02');
  });
  it('resets status when the last award is deleted', () => {
    const out = awardFieldsFromHistory([], { status: 'award_served', award_generated_at: '2026-10-01' });
    expect(out.award_served_date).toBeNull();
    expect(out.status).toBe('award');
  });
  it('does not touch a complete owner', () => {
    const out = awardFieldsFromHistory([{ id: 'a', date: '2026-11-02' }], { status: 'complete' });
    expect(out.status).toBeUndefined();
  });
});
