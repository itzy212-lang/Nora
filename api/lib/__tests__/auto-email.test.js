import { describe, it, expect } from 'vitest';
import { splitName, buildAoResponseEmail } from '../auto-email.js';

describe('splitName', () => {
  it('splits a person, skipping titles', () => {
    expect(splitName('Varun Bahri')).toMatchObject({ first: 'Varun', last: 'Bahri', greeting: 'Hi Varun,' });
    expect(splitName('Mr John Smith').first).toBe('John');
    expect(splitName('Sheila')).toMatchObject({ first: 'Sheila', last: '' });
  });
  it('does not guess for companies or joint owners', () => {
    expect(splitName('BELSIZE COURT GARAGES LIMITED').greeting).toBe('Hello,');
    expect(splitName('John and Mary Smith').greeting).toBe('Hello,');
    expect(splitName('').greeting).toBe('Hello,');
  });
});

describe('buildAoResponseEmail', () => {
  const base = { bo: { name: 'Varun Bahri' }, aoAddress: '6 Village Close', boAddress: '7 Village Close', surveyorName: 'Itzik Darel' };
  it('consent subject to SOC', () => {
    const e = buildAoResponseEmail({ ...base, outcome: 'consent_soc' });
    expect(e.text).toContain('Hi Varun,');
    expect(e.text).toContain('6 Village Close has consented to the works, subject to a Schedule of Condition');
    expect(e.text).toContain('Itzik Darel will be in touch');
    expect(e.subject).toContain('7 Village Close');
  });
  it('unknown outcome sends nothing', () => expect(buildAoResponseEmail({ ...base, outcome: 'whatever' })).toBeNull());
});
