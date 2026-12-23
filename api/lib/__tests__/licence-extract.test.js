import { describe, it, expect, vi } from 'vitest';
import { buildLicencePrompt, fillLicenceDetails } from '../licence-extract.js';
import { defaultLicenceData } from '../licence-template.js';

describe('licence extraction', () => {
  it('asks only for what the notes state and lists the real clause keys', () => {
    const p = buildLicencePrompt({ notes: 'call them Party A and Party B', data: defaultLicenceData('scaffold'), kind: 'scaffold', today: '2026-12-23' });
    expect(p).toContain('Today is 2026-12-23');
    expect(p).toContain('side_passage');
    expect(p).not.toContain('law_compliance');
    expect(p).toContain('Never invent names');
    expect(buildLicencePrompt({ notes: 'x', data: defaultLicenceData('access'), kind: 'access', today: '2026-12-23' })).toContain('law_compliance'.length ? 'working_hours' : '');
  });
  it('merges what the model returns into the current details and ignores junk', async () => {
    const chat = vi.fn().mockResolvedValue({ text: '```json\n{"bo_label":"Party A","ao_label":"Party B","period_weeks":8,"start_date":"2027-01-04","extension_rate":"300","clauses":{"side_passage":true},"extra_clauses":["Ensure that the gate is locked."],"made_up":1}\n```' });
    const current = defaultLicenceData('scaffold', { bo_names: ['A Ltd'], site_address: '1 High St' });
    const out = await fillLicenceDetails({ notes: 'notes', data: current, kind: 'scaffold', chat });
    expect(chat).toHaveBeenCalledWith('dispute_agreement', expect.objectContaining({ json: true }));
    expect(out.bo_label).toBe('Party A');
    expect(out.period_weeks).toBe(8);
    expect(out.start_date).toBe('2027-01-04');
    expect(out.extension_rate).toBe('£300');
    expect(out.clauses.side_passage).toBe(true);
    expect(out.extra_clauses).toEqual(['Ensure that the gate is locked.']);
    expect(out.bo_names).toEqual(['A Ltd']);
    expect(out.made_up).toBeUndefined();
  });
  it('an unreadable reply leaves the details as they were', async () => {
    const chat = vi.fn().mockResolvedValue({ text: 'sorry, no' });
    const current = defaultLicenceData('access', { site_address: '2 Low Rd' });
    const out = await fillLicenceDetails({ notes: 'n', data: current, kind: 'access', chat });
    expect(out.site_address).toBe('2 Low Rd');
    expect(out.licence_kind).toBe('access');
  });
});
