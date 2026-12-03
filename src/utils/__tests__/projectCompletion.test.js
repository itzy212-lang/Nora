import { describe, it, expect } from 'vitest';
import { completionCheck, socGeneratedFor } from '../projectCompletion.js';

describe('project completion rules', () => {
  it('outright consent can complete', () => {
    expect(completionCheck([{ id: 'a', status: 'consent' }]).ok).toBe(true);
  });
  it('consent subject to SoC is blocked until generated', () => {
    const ao = { id: 'a', name: 'Smith', status: 'consent_soc', address: '12 Example Road' };
    expect(completionCheck([ao], []).ok).toBe(false);
    expect(completionCheck([ao], [{ ao_id: 'a' }]).ok).toBe(true);
    expect(completionCheck([{ ...ao, soc_status: 'complete' }], []).ok).toBe(true);
    expect(completionCheck([{ id: 'b', status: 'consent', soc_required: true }], []).ok).toBe(false);
  });
  it('a booked (not generated) SoC does not count', () => {
    expect(socGeneratedFor({ id: 'a', soc_status: 'booked' }, [])).toBe(false);
  });
  it('matches a report by address when it has no ao_id', () => {
    expect(socGeneratedFor({ id: 'a', address: '12 Example Road, London' }, [{ ao_address: '12 Example Road' }])).toBe(true);
  });
  it('dissent paths are blocked until the award is served', () => {
    for (const status of ['dissented', 'surveyor_appointed', 'award_in_progress']) {
      expect(completionCheck([{ id: 'a', status }]).ok).toBe(false);
      expect(completionCheck([{ id: 'a', status, award_served_date: '2026-12-01' }]).ok).toBe(true);
    }
    expect(completionCheck([{ id: 'a', status: 'award_served' }]).ok).toBe(true);
  });
  it('no response yet blocks, and every blocker is listed', () => {
    const r = completionCheck([{ id: 'a', name: 'A', status: 'notice_served' }, { id: 'b', name: 'B', status: 'dissented' }]);
    expect(r.blockers.map(b => b.name)).toEqual(['A', 'B']);
  });
});
