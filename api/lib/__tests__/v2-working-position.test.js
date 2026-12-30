import { describe, it, expect } from 'vitest';
import { emptyPosition, applyPositionOps, renderPosition, splitPositionOps, POSITION_START, POSITION_END } from '../v2-working-position.js';
import { conversationMessages, buildTurnPrompt, paragraphDelta, AMENDMENT_RULE } from '../v2-turn-context.js';

const sentence = 'Any right to use or enclose upon either wall may have survived the demolition, continued while the land stayed unbuilt, passed to Mr Shah with the adjoining land, and still be exercisable for his proposed works; Mr French is to determine each of those separately.';

describe('working position bookkeeping', () => {
  it('adds entries with ids and keeps the full sentence, however long', () => {
    const p = applyPositionOps(emptyPosition(), { add: [{ kind: 'position', text: sentence, basis: 'user' }, { kind: 'supporting', text: 'No fee contribution.', basis: 'user' }] });
    expect(p.entries.map(e => e.id)).toEqual(['p1', 'p2']);
    expect(p.entries[0].text).toBe(sentence);
    expect(renderPosition(p)).toContain(sentence);
  });
  it('never deletes: superseding and rejecting keep the text and show it as one line', () => {
    let p = applyPositionOps(emptyPosition(), { add: [{ kind: 'supporting', text: 'Consequences of a rival surveyor lead the email.' }, { kind: 'supporting', text: 'Fran may seek costs.' }] });
    p = applyPositionOps(p, { supersede: [{ id: 'p1', by: { kind: 'supporting', text: 'Consequences are one line.' } }], reject: ['p2'] });
    expect(p.entries.length).toBe(3);
    expect(p.entries.find(e => e.id === 'p1').status).toBe('superseded');
    expect(p.entries.find(e => e.id === 'p1').by).toBe('p3');
    expect(p.entries.find(e => e.id === 'p2').status).toBe('rejected');
    const text = renderPosition(p);
    expect(text).toMatch(/No longer current:/);
    expect(text).toMatch(/\[p2\] Fran may seek costs\. \(rejected by the user\)/);
    expect(text).toMatch(/Consequences are one line\./);
  });
  it('a new principal argument replaces the old one automatically', () => {
    let p = applyPositionOps(emptyPosition(), { add: [{ kind: 'principal', text: 'Consequences lead.' }] });
    p = applyPositionOps(p, { add: [{ kind: 'principal', text: 'Burden of proof leads.' }] });
    expect(p.entries.filter(e => e.kind === 'principal' && e.status === 'current').map(e => e.text)).toEqual(['Burden of proof leads.']);
    expect(p.entries[0].status).toBe('superseded');
  });
  it('order, reword and resolve work; unknown or malformed operations are ignored', () => {
    let p = applyPositionOps(emptyPosition(), { add: [{ kind: 'supporting', text: 'A' }, { kind: 'supporting', text: 'B' }, { kind: 'open', text: 'Terms?' }] });
    p = applyPositionOps(p, { order: ['p2', 'p1'], reword: [{ id: 'p1', text: 'A, in full' }], resolve: ['p3'], supersede: [{ id: 'nope' }], add: [{ kind: 'bogus', text: 'x' }, { kind: 'fact' }, null], reject: [42] });
    expect(p.entries.map(e => e.id)).toEqual(['p2', 'p1', 'p3']);
    expect(p.entries.find(e => e.id === 'p1').text).toBe('A, in full');
    expect(p.entries.find(e => e.id === 'p3').status).toBe('resolved');
    expect(p.entries.length).toBe(3);
    expect(applyPositionOps(p, null)).toEqual(p);
  });
  it('current entries are never truncated, however many entries there are', () => {
    const add = Array.from({ length: 80 }, (_, i) => ({ kind: 'supporting', text: `Point ${i} ${'x'.repeat(300)}` }));
    const text = renderPosition(applyPositionOps(emptyPosition(), { add }));
    for (let i = 0; i < 80; i++) expect(text).toContain(`Point ${i} `);
  });
  it('marks something Nora suggested and the user has not taken up', () => {
    const p = applyPositionOps(emptyPosition(), { add: [{ kind: 'open', text: 'Ask Rob whether he can advise on this.', basis: 'proposed' }] });
    expect(renderPosition(p)).toMatch(/suggested by Nora, not yet accepted/);
  });
});

describe('position block in the reply', () => {
  it('is removed from the visible reply and parsed', () => {
    const r = splitPositionOps(`Understood.\n${POSITION_START}{"add":[{"kind":"fact","text":"F"}]}${POSITION_END}`);
    expect(r.reply).toBe('Understood.');
    expect(r.ops.add[0].text).toBe('F');
  });
  it('is removed even when the JSON is unusable, and missing blocks change nothing', () => {
    const bad = splitPositionOps(`Hello.\n${POSITION_START}{not json${POSITION_END}`);
    expect(bad.reply).toBe('Hello.'); expect(bad.ops).toBeNull(); expect(bad.found).toBe(true);
    expect(splitPositionOps('Plain.')).toEqual({ reply: 'Plain.', ops: null, found: false });
  });
  it('keeps a draft intact when the block follows it', () => {
    const r = splitPositionOps(`<<<DRAFT>>>\nDear A,\n<<<END_DRAFT>>>\n${POSITION_START}{}${POSITION_END}`);
    expect(r.reply).toBe('<<<DRAFT>>>\nDear A,\n<<<END_DRAFT>>>');
  });
});

describe('turn context', () => {
  const draftTurn = 'Note first.\n<<<DRAFT>>>\nDear Mr Shah,\n\nBody.\n<<<END_DRAFT>>>';
  it('sends the conversation as turns and replaces draft bodies, keeping the latest only as a pointer when the current draft is supplied', () => {
    const hist = [{ role: 'user', content: 'u1' }, { role: 'assistant', content: draftTurn }, { role: 'user', content: 'u2' }, { role: 'assistant', content: draftTurn.replace('Body.', 'Body 2.') }, { role: 'user', content: 'now' }];
    const m = conversationMessages(hist, { currentPrompt: 'now', currentDraftSupplied: true });
    expect(m.map(x => x.role)).toEqual(['user', 'assistant', 'user', 'assistant']);
    expect(m[1].content).toMatch(/An earlier draft, since replaced/);
    expect(m[3].content).toMatch(/current draft, set out separately/);
    expect(JSON.stringify(m)).not.toMatch(/Body 2|Dear Mr Shah/);
    expect(m[1].content).toMatch(/^Note first\./);
  });
  it('keeps the latest draft inline when no current draft is supplied separately', () => {
    const m = conversationMessages([{ role: 'assistant', content: draftTurn }], { currentPrompt: 'x', currentDraftSupplied: false });
    expect(m[0].content).toContain('Dear Mr Shah');
  });
  it('puts the position before the user\'s words and the amendment rule after them, only when they apply', () => {
    const t = buildTurnPrompt({ prompt: 'Change paragraph 2.', positionText: 'Principal argument:\n- [p1] X', hasCurrentDraft: true, modeHint: 'draft', surface: 'project_chat' });
    expect(t.indexOf('WORKING POSITION')).toBeLessThan(t.indexOf('MY MESSAGE:'));
    expect(t.indexOf('Change paragraph 2.')).toBeLessThan(t.indexOf(AMENDMENT_RULE));
    expect(buildTurnPrompt({ prompt: 'Hi', hasCurrentDraft: true, modeHint: 'discuss', surface: 'project_chat' })).toBe('Hi');
    expect(buildTurnPrompt({ prompt: 'Draft it', hasCurrentDraft: false, modeHint: 'draft', surface: 'project_chat' })).toBe('Draft it');
  });
  it('counts surviving paragraphs without altering anything', () => {
    const a = 'One.\n\nTwo.\n\nThree.';
    expect(paragraphDelta(a, 'One.\n\nTwo changed.\n\nThree.\n\nFour.')).toEqual({ previous_paragraphs: 3, new_paragraphs: 4, kept_word_for_word: 2, changed_or_removed: 1, added: 2 });
  });
});
