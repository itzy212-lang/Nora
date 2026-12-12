import { describe, it, expect } from 'vitest';
import { splitForSpeech } from '../../hooks/useSpeech';
describe('splitForSpeech', () => {
  it('keeps short text whole', () => expect(splitForSpeech('Hello there. Bye.')).toEqual(['Hello there. Bye.']));
  it('splits long text at sentence ends under the limit', () => {
    const t = Array.from({ length: 200 }, (_, i) => `This is sentence number ${i}.`).join(' ');
    const p = splitForSpeech(t, 1200);
    expect(p.length).toBeGreaterThan(3);
    expect(p.every(x => x.length <= 1200)).toBe(true);
    expect(p.join(' ').replace(/\s+/g, ' ').trim()).toBe(t);
  });
  it('breaks a sentence with no stops', () => expect(splitForSpeech('a'.repeat(2500), 1200).length).toBe(3));
});
