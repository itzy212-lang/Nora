import { describe, it, expect } from 'vitest';
import { draftReplyParts } from '../draftReplyMessages';

describe('draft panel parts', () => {
  it('shows the draft first and the note as a separate bubble after it', () => {
    const parts = draftReplyParts({ reply: 'Ashana has not confirmed 3pm.', draft: 'Hi Nichole,\n\nShe has confirmed 3pm.\n\nKind regards' });
    expect(parts.map((p) => p.kind)).toEqual(['draft', 'note']);
    expect(parts[0].text).toContain('has confirmed 3pm');
    expect(parts[1].text).toContain('has not confirmed');
  });
  it('shows just the draft when there is no note', () => {
    expect(draftReplyParts({ reply: '', draft: 'Hi,\n\nText' }).map((p) => p.kind)).toEqual(['draft']);
  });
  it('never drops the draft when a note exists', () => {
    const parts = draftReplyParts({ reply: 'A note.', draft: 'Hi,\n\nBody' });
    expect(parts.some((p) => p.kind === 'draft' && p.text.includes('Body'))).toBe(true);
  });
  it('falls back to an inline email, or a plain answer', () => {
    const split = (raw) => ({ draft: /^Hi /m.test(raw) ? raw : '' });
    expect(draftReplyParts({ reply: 'Hi Sam,\n\nText' }, split)[0].kind).toBe('draft');
    expect(draftReplyParts({ reply: 'Just an answer.' }, split)[0].kind).toBe('plain');
    expect(draftReplyParts({})).toEqual([]);
  });
});
