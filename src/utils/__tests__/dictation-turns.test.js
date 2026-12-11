import { describe, it, expect } from 'vitest';
import { applyMessage, emptyText, spoken, joinBase } from '../dictation/turns.js';

const turn = (transcript, over = {}) => ({ type: 'Turn', transcript, end_of_turn: false, turn_is_formatted: false, turn_order: 0, ...over });

describe('live words', () => {
  it('shows the sentence in progress as it changes', () => {
    let s = emptyText();
    s = applyMessage(s, turn('hairline'));
    expect(spoken(s)).toBe('hairline');
    s = applyMessage(s, turn('hairline crack bottom left'));
    expect(spoken(s)).toBe('hairline crack bottom left');
  });
  it('a sentence is final only when it has ended AND been formatted', () => {
    let s = applyMessage(emptyText(), turn('hairline crack bottom left corner', { end_of_turn: true, turn_is_formatted: false }));
    expect(s.committed).toBe('');
    expect(spoken(s)).toBe('hairline crack bottom left corner');
    s = applyMessage(s, turn('Hairline crack, bottom left corner.', { end_of_turn: true, turn_is_formatted: true }));
    expect(s).toMatchObject({ committed: 'Hairline crack, bottom left corner.', live: '' });
  });
  it('keeps finished sentences and adds the next', () => {
    let s = applyMessage(emptyText(), turn('First.', { end_of_turn: true, turn_is_formatted: true, turn_order: 0 }));
    s = applyMessage(s, turn('Second', { turn_order: 1 }));
    expect(spoken(s)).toBe('First. Second');
  });
  it('ignores messages that are not words', () => {
    const s = emptyText();
    expect(applyMessage(s, { type: 'Begin' })).toBe(s);
    expect(applyMessage(s, null)).toBe(s);
    expect(applyMessage(s, { type: 'Turn' })).toBe(s);
  });
});

describe('adding to what was already in the box', () => {
  it('puts the words after the existing text with one space', () => {
    expect(joinBase('Front bedroom.', 'hairline crack')).toBe('Front bedroom. hairline crack');
    expect(joinBase('Front bedroom.   ', 'hairline crack')).toBe('Front bedroom. hairline crack');
  });
  it('handles an empty box and nothing said', () => {
    expect(joinBase('', 'hairline crack')).toBe('hairline crack');
    expect(joinBase('Typed text', '')).toBe('Typed text');
    expect(joinBase(undefined, undefined)).toBe('');
  });
});
