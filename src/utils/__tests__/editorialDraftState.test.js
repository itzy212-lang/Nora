import { describe, it, expect } from 'vitest';
import { latestConfirmedDraft } from '../editorialDraftState.js';

describe('latestConfirmedDraft', () => {
  const draft = 'Dear Mr Shah,\n\nBody.\n\nKind regards,';
  it('returns the latest explicit draft, not a later plain reply', () => {
    expect(latestConfirmedDraft([{ role: 'ely', draft }, { role: 'ely', content: 'Hi, that looks like an email but is not a draft.' }])).toBe(draft);
  });
  it('reads a draft saved inside the message text between the draft markers', () => {
    expect(latestConfirmedDraft([{ role: 'assistant', content: `Note.\n<<<DRAFT>>>\n${draft}\n<<<END_DRAFT>>>` }])).toBe(draft);
  });
  it('never infers a draft from prose', () => {
    expect(latestConfirmedDraft([{ role: 'ely', content: 'Hi Alex,\n\nSome words.\n\nKind regards,' }])).toBe('');
    expect(latestConfirmedDraft(null)).toBe('');
  });
});
