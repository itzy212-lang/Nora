import { describe, it, expect } from 'vitest';
import { splitDraftMessage, combineReplyAndDraft, expandNoteAndDraft } from '../splitDraftMessage.js';

const BODY = 'Hi,\n\nI am currently waiting for availability from the two appointed surveyors.\n\nKind regards,';

describe('splitDraftMessage', () => {
  it('recognises an email that opens "Hi," (the Kettlebaston case)', () => {
    const r = splitDraftMessage(BODY);
    expect(r.draft).toContain('waiting for availability');
    expect(r.intro).toBe('');
  });
  it('recognises it after an intro line', () => {
    const r = splitDraftMessage('Sorry. Here it is as plain text for you to select and copy:\n\n' + BODY);
    expect(r.intro).toMatch(/^Sorry/);
    expect(r.draft.startsWith('Hi,')).toBe(true);
  });
  it.each(['Hi Peter,', 'Dear Sir,', 'Hello,', 'Good morning,', 'Subject: x\n\nDear John,'])('recognises %s', (g) => {
    expect(splitDraftMessage(g + '\n\nBody text here.\n\nKind regards,').draft).toBeTruthy();
  });
  it('leaves ordinary chat alone', () => {
    expect(splitDraftMessage('The notice was served on 3 November. This is fine.').draft).toBe('');
  });
});

describe('note and draft in one message', () => {
  it('keeps the draft when a note came with it, even if the note mentions greetings', () => {
    const msg = combineReplyAndDraft('Your 20 November email said Hi everyone the first instalment is due later. I have kept that timing.', 'Hi Stephen,\n\nPlease see the attached invoice.\n\nKind regards,');
    const r = splitDraftMessage(msg);
    expect(r.draft).toBe('Hi Stephen,\n\nPlease see the attached invoice.\n\nKind regards,');
    expect(r.intro).toMatch(/20 November/);
  });
  it('a draft with no note is just the draft', () => {
    const r = splitDraftMessage(combineReplyAndDraft('', 'Hi Stephen,\n\nThanks.\n\nKind regards,'));
    expect(r.draft).toMatch(/^Hi Stephen/);
    expect(r.intro).toBe('');
  });
  it('no draft returns the note unchanged', () => {
    expect(combineReplyAndDraft('Just a note', '')).toBe('Just a note');
  });
});

describe('draft and note in separate bubbles', () => {
  it('splits one saved message into the draft alone, then the note', () => {
    const out = expandNoteAndDraft({ id: 'm1', role: 'ely', content: combineReplyAndDraft('**Note for you:** earlier email said X.', 'Hi Stephen,\n\nPlease see the invoice.\n\nKind regards,') });
    expect(out).toHaveLength(2);
    expect(splitDraftMessage(out[0].content).draft).toMatch(/^Hi Stephen/);
    expect(splitDraftMessage(out[0].content).intro).toBe('');
    expect(out[1].noteOnly).toBe(true);
    expect(out[1].content).toBe('Note for you: earlier email said X.');
  });
  it('leaves a draft with no note, a plain reply and user messages as they are', () => {
    expect(expandNoteAndDraft({ id: 'a', role: 'ely', content: combineReplyAndDraft('', 'Hi A,\n\nHello there.\n\nKind regards,') })).toHaveLength(1);
    expect(expandNoteAndDraft({ id: 'b', role: 'ely', content: 'Just a note.' })).toHaveLength(1);
    expect(expandNoteAndDraft({ id: 'c', role: 'user', content: 'Hi' })).toHaveLength(1);
  });
});
