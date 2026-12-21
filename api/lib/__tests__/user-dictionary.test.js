import { describe, it, expect } from 'vitest';
import { cleanWord } from '../../user-dictionary.js';

describe('user dictionary words', () => {
  it('accepts ordinary words, names and hyphenated words', () => {
    expect(cleanWord('Ashana')).toBe('Ashana');
    expect(cleanWord(' counter-notice ')).toBe('counter-notice');
    expect(cleanWord('O’Brien')).toBe("O'Brien");
  });
  it('rejects anything that is not a single word', () => {
    expect(cleanWord('')).toBeNull();
    expect(cleanWord('a')).toBeNull();
    expect(cleanWord('two words')).toBeNull();
    expect(cleanWord('hello1')).toBeNull();
    expect(cleanWord('<script>')).toBeNull();
    expect(cleanWord('x'.repeat(61))).toBeNull();
  });
});
