import { describe, it, expect } from 'vitest';
import { skipByName, skipFolderByName, skipByContent, chunkText } from '../document-index-rules.js';

describe('which files are read', () => {
  it('reads ordinary party wall documents', () => {
    for (const n of ['Section 2 Notice.pdf', 'Party Wall Award - 12 High St.pdf', 'Schedule of Condition.docx', 'Letter to owner.docx', 'Agreed surveyor appointment.pdf']) expect(skipByName(n)).toBe('');
  });
  it('skips drawings, structural drawings and calculations by name', () => {
    for (const n of ['Proposed Elevations.pdf', 'GA Plans rev B.pdf', 'Structural Calculations.pdf', 'SE drawing 101.pdf', 'Floor plan.pdf', 'detail.dwg']) expect(skipByName(n)).not.toBe('');
  });
  it('skips images and files in a drawings folder, and does not walk that folder', () => {
    expect(skipByName('site.jpg')).not.toBe('');
    expect(skipByName('Notice.pdf', ['Drawings'])).not.toBe('');
    expect(skipFolderByName('Structural')).toBe(true);
    expect(skipFolderByName('Correspondence')).toBe(false);
  });
  it('does not read back its own saved letters', () => {
    expect(skipByName('Letter 2026-12-18 - Access.docx')).toMatch(/memory/);
  });
  it('skips PDFs with little text, mostly figures, or too many pages', () => {
    expect(skipByContent({ text: 'A1 B2 kitchen 3000', pages: 1 })).toMatch(/little text/);
    expect(skipByContent({ text: ('word '.repeat(300)), pages: 1 })).toBe('');
    expect(skipByContent({ text: '1234 = 55 * 66 ' .repeat(200), pages: 1 })).toMatch(/figures/);
    expect(skipByContent({ text: 'word '.repeat(9000), pages: 90 })).toMatch(/too long/);
  });
});

describe('chunkText', () => {
  it('splits long text into sections and keeps short text whole', () => {
    expect(chunkText('Short letter.')).toEqual(['Short letter.']);
    const long = ('This is a sentence about the party wall. ').repeat(200);
    const parts = chunkText(long);
    expect(parts.length).toBeGreaterThan(3);
    expect(parts.every(p => p.length <= 1600)).toBe(true);
  });
});
