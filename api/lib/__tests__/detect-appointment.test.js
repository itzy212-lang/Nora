import { describe, it, expect } from 'vitest';
import { dayMonthPhrases } from '../../detect-appointment.js';

describe('detect-appointment helpers', () => {
  it('turns an ISO date into the phrases an email would use', () => {
    expect(dayMonthPhrases('2026-12-22')).toEqual(['22 December', 'December 22']);
    expect(dayMonthPhrases('2027-01-05')).toEqual(['5 January', 'January 5']);
  });
  it('returns nothing for a missing or odd date', () => {
    expect(dayMonthPhrases(null)).toEqual([]);
    expect(dayMonthPhrases('next Tuesday')).toEqual([]);
    expect(dayMonthPhrases('2026-13-01')).toEqual([]);
  });
});
