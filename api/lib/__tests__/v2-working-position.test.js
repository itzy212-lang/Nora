import { describe, it, expect } from 'vitest';
import { emptyPosition, applyPositionOps, renderPosition, splitPositionOps, verifyNoLoss, POSITION_START, POSITION_END } from '../v2-working-position.js';
import { conversationMessages, buildTurnPrompt, paragraphDelta, amendmentRule, BACKFILL_POSITION_NOTE } from '../v2-turn-context.js';
import { splitPatch, applyPatch, numberedDraft } from '../v2-draft-patch.js';
import { addVersion, earlierWordingBlock, versionsFromMessages } from '../v2-draft-versions.js';
import { inferModeHint } from '../../ely-smart.js';

const sentence = 'Any right to use or enclose upon either wall may have survived the demolition, continued while the land stayed unbuilt, passed to Mr Shah with the adjoining land, and still be exercisable for his proposed works; Mr French is to determine each of those separately.';

describe('working position bookkeeping', () => {
  it('adds entries with ids and keeps the full sentence, however long', () => {
    const p = applyPositionOps(emptyPosition(), { add: [{ kind: 'position', text: sentence, basis: 'user' }, { kind: 'supporting', text: 'No fee contribution.', basis: 'user' }] });
    expect(p.entries.map(e => e.id)).toEqual(['p1', 'p2']);
    expect(renderPosition(p)).toContain(sentence);
  });
  it('never deletes: superseding and rejecting keep the text and show it as one line', () => {
    let p = applyPositionOps(emptyPosition(), { add: [{ kind: 'supporting', text: 'Consequences of a rival surveyor lead the email.' }, { kind: 'supporting', text: 'Fran may seek costs.' }] });
    const before = p;
    p = applyPositionOps(p, { supersede: [{ id: 'p1', by: { kind: 'supporting', text: 'Consequences are one line.' } }], reject: ['p2'] });
    expect(p.entries.length).toBe(3);
    expect(p.entries.find(e => e.id === 'p1')).toMatchObject({ status: 'superseded', by: 'p3' });
    expect(p.entries.find(e => e.id === 'p2').status).toBe('rejected');
    expect(renderPosition(p)).toMatch(/\[p2\] Fran may seek costs\. \(rejected by the user\)/);
    expect(verifyNoLoss(before, p)).toBe(true);
  });
  it('a new principal argument replaces the old one automatically', () => {
    let p = applyPositionOps(emptyPosition(), { add: [{ kind: 'principal', text: 'Consequences lead.' }] });
    p = applyPositionOps(p, { add: [{ kind: 'principal', text: 'Burden of proof leads.' }] });
    expect(p.entries.filter(e => e.kind === 'principal' && e.status === 'current').map(e => e.text)).toEqual(['Burden of proof leads.']);
  });
  it('order, reword and resolve work; malformed operations are ignored', () => {
    let p = applyPositionOps(emptyPosition(), { add: [{ kind: 'supporting', text: 'A' }, { kind: 'supporting', text: 'B' }, { kind: 'open', text: 'Terms?' }] });
    p = applyPositionOps(p, { order: ['p2', 'p1'], reword: [{ id: 'p1', text: 'A, in full' }], resolve: ['p3'], supersede: [{ id: 'nope' }], add: [{ kind: 'bogus', text: 'x' }, { kind: 'fact' }, null], reject: [42] });
    expect(p.entries.map(e => e.id)).toEqual(['p2', 'p1', 'p3']);
    expect(p.entries.find(e => e.id === 'p1')).toMatchObject({ text: 'A, in full', prev: ['A'] });
    expect(p.entries.find(e => e.id === 'p3').status).toBe('resolved');
    expect(applyPositionOps(p, null)).toEqual(p);
  });
  it('current entries are never truncated, however many there are', () => {
    const add = Array.from({ length: 80 }, (_, i) => ({ kind: 'supporting', text: `Point ${i} ${'x'.repeat(300)}` }));
    const text = renderPosition(applyPositionOps(emptyPosition(), { add }));
    for (let i = 0; i < 80; i++) expect(text).toContain(`Point ${i} `);
  });
});

describe('working position integrity', () => {
  it('an assertion in a received email is not recorded as an established fact', () => {
    const p = applyPositionOps(emptyPosition(), { add: [{ kind: 'fact', text: 'The demolition was in 1952.', basis: 'received' }] });
    expect(p.entries[0]).toMatchObject({ kind: 'open', intended: 'fact', basis: 'received' });
    expect(renderPosition(p)).toMatch(/asserted in correspondence received from another party, not established/);
    expect(renderPosition(p)).not.toMatch(/Established facts/);
  });
  it('a fact needs the user, their adoption or a project record', () => {
    for (const basis of ['user', 'accepted', 'record']) expect(applyPositionOps(emptyPosition(), { add: [{ kind: 'fact', text: 'F', basis }] }).entries[0].kind).toBe('fact');
    for (const basis of ['proposed', 'sent']) expect(applyPositionOps(emptyPosition(), { add: [{ kind: 'fact', text: 'F', basis }] }).entries[0].kind).toBe('open');
  });
  it('a suggestion by Nora is not a position the user has adopted until adopt', () => {
    let p = applyPositionOps(emptyPosition(), { add: [{ kind: 'position', text: 'Ask Rob whether he can advise on survival of rights.', basis: 'proposed' }] });
    expect(p.entries[0]).toMatchObject({ kind: 'open', intended: 'position' });
    expect(renderPosition(p)).toMatch(/suggested by Nora, not adopted/);
    p = applyPositionOps(p, { adopt: [{ id: 'p1', kind: 'position' }] });
    expect(p.entries[0]).toMatchObject({ kind: 'position', basis: 'accepted' });
    expect(p.entries[0].intended).toBeUndefined();
  });
  it('an earlier sent email is recorded as an earlier position, not as the current one', () => {
    const p = applyPositionOps(emptyPosition(), { add: [{ kind: 'supporting', text: 'Rob French is limited to the boundary.', basis: 'sent' }] });
    expect(p.entries[0].kind).toBe('open');
    expect(renderPosition(p)).toMatch(/earlier email the user sent, not confirmed as their current position/);
  });
  it('adopt cannot touch a private entry, a user entry or a missing id; nothing turns private into external', () => {
    let p = applyPositionOps(emptyPosition(), { add: [{ kind: 'private', text: 'Fran is worried about costs.', basis: 'user' }, { kind: 'position', text: 'P', basis: 'user' }] });
    p = applyPositionOps(p, { adopt: [{ id: 'p1', kind: 'external' }, { id: 'p2', kind: 'external' }, { id: 'zz', kind: 'external' }] });
    expect(p.entries.map(e => e.kind)).toEqual(['private', 'position']);
    expect(renderPosition(p)).toMatch(/Discussed privately: never for the recipient:\n- \[p1\]/);
  });
  it('verifyNoLoss detects a missing entry, a lost wording or a revived superseded entry', () => {
    const a = applyPositionOps(emptyPosition(), { add: [{ kind: 'supporting', text: 'A' }] });
    expect(verifyNoLoss(a, { ...a, entries: [] })).toBe(false);
    expect(verifyNoLoss(a, { ...a, entries: [{ ...a.entries[0], text: 'changed' }] })).toBe(false);
    expect(verifyNoLoss(a, applyPositionOps(a, { reword: [{ id: 'p1', text: 'A2' }] }))).toBe(true);
    const sup = applyPositionOps(a, { supersede: [{ id: 'p1' }] });
    expect(verifyNoLoss(sup, { ...sup, entries: [{ ...sup.entries[0], status: 'current' }] })).toBe(false);
  });
});

describe('position block in the reply', () => {
  it('is removed from the visible reply and parsed', () => {
    const r = splitPositionOps(`Understood.\n${POSITION_START}{"add":[{"kind":"fact","text":"F","basis":"user"}]}${POSITION_END}`);
    expect(r.reply).toBe('Understood.'); expect(r.ops.add[0].text).toBe('F');
  });
  it('is removed even when the JSON is unusable, and a missing block changes nothing', () => {
    const bad = splitPositionOps(`Hello.\n${POSITION_START}{not json${POSITION_END}`);
    expect(bad).toMatchObject({ reply: 'Hello.', ops: null, found: true });
    expect(splitPositionOps('Plain.')).toEqual({ reply: 'Plain.', ops: null, found: false });
  });
});

const D = 'Subject: Rob French\r\n\r\nDear Mr Shah,\n\nFirst point.\n\n  Second point.\n\nThird point.\n\nKind regards,';
describe('deterministic amendment protection', () => {
  it('numbers paragraphs', () => { expect(numberedDraft(D)).toMatch(/^\[0\] Subject: Rob French\n\n\[1\] Dear Mr Shah,\n\n\[2\] First point\./); });
  it('keeps every paragraph the patch does not name byte for byte, including separators', () => {
    const out = applyPatch(D, splitPatch('<<<PATCH>>>\n@@ replace 3\nSecond point, reworded.\n<<<END_PATCH>>>').ops);
    expect(out).toBe('Subject: Rob French\r\n\r\nDear Mr Shah,\n\nFirst point.\n\nSecond point, reworded.\n\nThird point.\n\nKind regards,');
    const keep = applyPatch(D, [{ kind: 'replace', start: 4, end: 4, text: 'X' }]);
    expect(keep.startsWith('Subject: Rob French\r\n\r\nDear Mr Shah,\n\nFirst point.\n\n  Second point.')).toBe(true);
  });
  it('supports a consequential change: several edits, inserts and deletes together', () => {
    const ops = splitPatch('<<<PATCH>>>\n@@ replace 2\nFirst, changed.\n@@ delete 4\n@@ insert_after 1\nNew opening line.\n<<<END_PATCH>>>').ops;
    expect(applyPatch(D, ops)).toBe('Subject: Rob French\r\n\r\nDear Mr Shah,\n\nNew opening line.\n\nFirst, changed.\n\n  Second point.\n\nKind regards,');
  });
  it('rejects a patch that cannot be applied exactly', () => {
    for (const bad of ['@@ replace 9\nX', '@@ replace 2-3\nA\n@@ delete 3', '@@ replace 2\n', '@@ delete 2\ntext', '@@ insert_after 2\n', 'text before\n@@ replace 2\nX']) {
      const sp = splitPatch(`<<<PATCH>>>\n${bad}\n<<<END_PATCH>>>`);
      expect(sp.ops === null || applyPatch(D, sp.ops) === null).toBe(true);
    }
    expect(splitPatch('<<<PATCH>>>\n@@ replace 2\nunterminated').ops).toBeNull();
    expect(applyPatch('', [{ kind: 'replace', start: 0, end: 0, text: 'x' }])).toBeNull();
  });
  it('takes the patch out of the reply and keeps surrounding text', () => {
    const sp = splitPatch('Done.\n<<<PATCH>>>\n@@ delete 2\n<<<END_PATCH>>>\nNote.');
    expect(sp.reply).toBe('Done.\n\nNote.'); expect(sp.ops).toEqual([{ kind: 'delete', start: 2, end: 2, text: '' }]);
  });
});

describe('draft versions', () => {
  const v1 = 'Dear A,\n\nOld point one.\n\nShared point.\n\nBest,';
  const v2 = 'Dear A,\n\nShared point.\n\nNew point.\n\nBest,';
  it('records new versions only when the text changes', () => {
    let v = addVersion([], v1, '2026-12-30T09:48:00Z'); v = addVersion(v, v1); v = addVersion(v, v2, '2026-12-30T15:25:00Z');
    expect(v.map(x => x.v)).toEqual([1, 2]);
  });
  it('offers wording from earlier versions that is no longer in the current draft, once, with its versions', () => {
    let v = addVersion([], v1, '2026-12-30T09:48:00Z'); v = addVersion(v, v2, '2026-12-30T15:25:00Z');
    const block = earlierWordingBlock(v, v2);
    expect(block).toMatch(/\[v1\] Old point one\./);
    expect(block).not.toMatch(/Shared point/);
    expect(block).toMatch(/v1 09:48, v2 15:25/);
    expect(block).toMatch(/never a source of positions/);
    expect(earlierWordingBlock([v[0]], v1)).toBe('');
  });
  it('caps the block by size, dropping the oldest wording first', () => {
    let v = []; for (let i = 0; i < 6; i++) v = addVersion(v, `Dear A,\n\nUnique ${i} ${'y'.repeat(400)}\n\nBest,`);
    const block = earlierWordingBlock(v, 'Current.', { maxChars: 1300 });
    expect(block).toMatch(/Unique 4/); expect(block).toMatch(/omitted for length/);
  });
});

describe('turn context', () => {
  const draftTurn = 'Note first.\n<<<DRAFT>>>\nDear Mr Shah,\n\nBody.\n<<<END_DRAFT>>>';
  it('replaces draft bodies with markers when the conversation keeps its own versions', () => {
    const hist = [{ role: 'user', content: 'u1' }, { role: 'assistant', content: draftTurn }, { role: 'user', content: 'u2' }, { role: 'assistant', content: draftTurn.replace('Body.', 'Body 2.') }, { role: 'user', content: 'now' }];
    const m = conversationMessages(hist, { currentPrompt: 'now', currentDraftSupplied: true });
    expect(m.map(x => x.role)).toEqual(['user', 'assistant', 'user', 'assistant']);
    expect(m[1].content).toMatch(/earlier draft version, kept separately/);
    expect(JSON.stringify(m)).not.toMatch(/Body 2|Dear Mr Shah/);
    expect(m[1].content).toMatch(/^Note first\./);
  });
  it('keeps every draft inline where no versions are kept', () => {
    const m = conversationMessages([{ role: 'assistant', content: draftTurn }], { currentPrompt: 'x', keepEarlierDrafts: true });
    expect(m[0].content).toContain('Dear Mr Shah');
  });
  it('puts position, numbered draft and earlier wording before the user\'s words and the reply rule after, only when they apply', () => {
    const t = buildTurnPrompt({ prompt: 'Change paragraph 2.', positionText: 'Principal argument:\n- [p1] X', currentDraft: D, earlierWording: 'EARLIER WORDING', modeHint: 'draft', surface: 'project_chat' });
    expect(t.indexOf('WORKING POSITION')).toBeLessThan(t.indexOf('CURRENT DRAFT'));
    expect(t.indexOf('CURRENT DRAFT')).toBeLessThan(t.indexOf('EARLIER WORDING'));
    expect(t.indexOf('EARLIER WORDING')).toBeLessThan(t.indexOf('MY MESSAGE:'));
    expect(t.indexOf('Change paragraph 2.')).toBeLessThan(t.indexOf('<<<PATCH>>>'));
    expect(t).toMatch(/rebuilt from the working position and the current draft together/);
    const discuss = buildTurnPrompt({ prompt: 'What do you think of paragraph 2?', currentDraft: D, modeHint: 'discuss', surface: 'project_chat' });
    expect(discuss).toMatch(/\[2\] First point/); expect(discuss).not.toMatch(/PATCH/);
    expect(buildTurnPrompt({ prompt: 'Hi', modeHint: 'discuss', surface: 'project_chat' })).toBe('Hi');
    expect(buildTurnPrompt({ prompt: 'Draft it', modeHint: 'draft', surface: 'project_chat' })).toBe('Draft it');
  });
  it('a rewrite is rebuilt from the position only when a position exists', () => {
    expect(amendmentRule({ hasPosition: false })).not.toMatch(/working position/);
    expect(amendmentRule({ hasPosition: true })).toMatch(/nothing recorded as private/);
  });
  it('counts surviving paragraphs without altering anything', () => {
    expect(paragraphDelta('One.\n\nTwo.\n\nThree.', 'One.\n\nTwo changed.\n\nThree.\n\nFour.')).toEqual({ previous_paragraphs: 3, new_paragraphs: 4, kept_word_for_word: 2, changed_or_removed: 1, added: 2 });
  });
});

describe('older conversations (31 Dec 2026)', () => {
  it('rebuilds versions from the drafts already saved in the conversation, oldest first, ignoring unmarked replies', () => {
    const v = versionsFromMessages([
      { role: 'user', content: 'x' },
      { role: 'assistant', content: 'Note.\n<<<DRAFT>>>\nDear A,\n\nOne.\n<<<END_DRAFT>>>', created_at: '2026-12-30T15:25:00Z' },
      { role: 'assistant', content: 'Just talking.' },
      { role: 'assistant', content: '<<<DRAFT>>>\nDear A,\n\nOne.\n<<<END_DRAFT>>>' },
      { role: 'assistant', content: '<<<DRAFT>>>\nDear A,\n\nTwo.\n<<<END_DRAFT>>>' },
    ]);
    expect(v.map(x => x.v)).toEqual([1, 2]);
    expect(v[0].at).toBe('2026-12-30T15:25:00.000Z');
    expect(versionsFromMessages(null)).toEqual([]);
  });
  it('asks once for the position to be built only when told to', () => {
    expect(buildTurnPrompt({ prompt: 'Next.', modeHint: 'discuss', surface: 'project_chat', backfillPosition: true })).toContain(BACKFILL_POSITION_NOTE);
    expect(buildTurnPrompt({ prompt: 'Next.', modeHint: 'discuss', surface: 'project_chat' })).toBe('Next.');
  });
});

describe('a change to drafted wording is a drafting request when a draft exists', () => {
  const body = { surface: 'project_chat', context: { previousDraft: 'Dear A,\n\nBody.' } };
  const mode = (prompt, b = body) => inferModeHint('project_chat', prompt, { ...b, prompt });
  it('the real miss and ordinary phrasings', () => {
    expect(mode("Just one last little thing to change, which is where we put we accept. That the original wall between numbers was once a party wall. Don't make that so definitive. Say, may once have been a party wall.")).toBe('draft');
    for (const p of ['Reword the second paragraph.', 'Say fine instead of acceptable.', 'Soften that a bit.', 'Where you put the deadline, make it Friday.']) expect(mode(p)).toBe('draft');
  });
  it('questions and discussion stay discussion, and nothing changes without a current draft', () => {
    expect(mode('What do you think of his last email?')).toBe('discuss');
    expect(mode('Let us discuss the fee point.')).toBe('discuss');
    expect(mode('Reword the second paragraph.', { surface: 'project_chat' })).toBe('discuss');
  });
});
