import { describe, it, expect } from 'vitest';
import { findMisspellings, shouldCapitalise, matchCase } from '../spellcheck';

const known = new Set(['hello', 'i', 'will', 'be', 'there', 'at', 'the', 'house', 'tomorrow', 'please', 'see', 'attached', 'invoice', 'email', 'about', 'floor', 'visit', 'also', 'plans', 'bring', 'that']);
const isCorrect = (w) => known.has(w.toLowerCase());

describe('auto-capitals', () => {
  it('capitalises at the start of the email and of a line', () => {
    expect(shouldCapitalise('')).toBe(true);
    expect(shouldCapitalise('Hi Ashana,\n')).toBe(true);
    expect(shouldCapitalise('Hi Ashana,\n\n')).toBe(true);
  });
  it('capitalises after . ? ! plus a space', () => {
    expect(shouldCapitalise('I will be there. ')).toBe(true);
    expect(shouldCapitalise('Is that ok? ')).toBe(true);
    expect(shouldCapitalise('Great! ')).toBe(true);
    expect(shouldCapitalise('He said "go." ')).toBe(true);
  });
  it('does not capitalise mid-sentence or straight after the full stop', () => {
    expect(shouldCapitalise('I will be there')).toBe(false);
    expect(shouldCapitalise('I will be there.')).toBe(false);
    expect(shouldCapitalise('Hi Ashana, ')).toBe(false);
  });
  it('leaves abbreviations alone', () => {
    expect(shouldCapitalise('See e.g. ')).toBe(false);
    expect(shouldCapitalise('At No. ')).toBe(false);
    expect(shouldCapitalise('Please bring plans etc. ')).toBe(false);
  });
});

describe('finding misspellings', () => {
  const find = (t, o = {}) => findMisspellings(t, { isCorrect, startsSentence: true, ...o }).map((m) => m.word);
  it('flags unknown words with their position', () => {
    expect(findMisspellings('please see the atached invoice', { isCorrect })).toEqual([{ word: 'atached', start: 15, end: 22 }]);
  });
  it('skips names mid-sentence, acronyms, addresses, links and numbers', () => {
    expect(find('please see the Nichole house')).toEqual([]);
    expect(find('please see the RSJ house')).toEqual([]);
    expect(find('please email help@sq1consulting.co.uk about 2nd floor')).toEqual([]);
    expect(find('please visit www.example.com')).toEqual([]);
  });
  it('still checks a capitalised word that starts a sentence', () => {
    expect(find('Teh house. Also hello')).toContain('Teh');
    expect(find('The house. Teh invoice')).toContain('Teh');
  });
  it('does not flag the word still being typed', () => {
    expect(find('please see the atac', { caretIndex: 19 })).toEqual([]);
    expect(find('please see the atac ', { caretIndex: 20 })).toEqual(['atac']);
  });
  it('honours words the user chose to ignore', () => {
    expect(find('please see the atached', { ignore: new Set(['atached']) })).toEqual([]);
  });
});

describe('suggestion case', () => {
  it('copies the capitalisation of the original', () => {
    expect(matchCase('attached', 'Atached')).toBe('Attached');
    expect(matchCase('attached', 'atached')).toBe('attached');
    expect(matchCase('attached', 'ATACHED')).toBe('ATTACHED');
  });
});
