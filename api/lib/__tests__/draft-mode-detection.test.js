import { describe, it, expect } from 'vitest';
import { hasExplicitDraftRequest, confirmedDraftFromBody, inferModeHint } from '../../ely-smart.js';

const LONG = ' Mark has said the clause is acceptable but wants the cut-back dealt with separately. I want it to say the pad sits under the column and the flank wall stays as drafted, and that the tiles are cut back on the same basis as the parallel section, nothing more than that and no new rights for either owner.';

describe('drafting requests are recognised as drafting', () => {
  it('"I want to respond to X" with dictated content is a draft, however long', () => {
    expect(hasExplicitDraftRequest('I want to respond to Mark\'s email.' + LONG)).toBe(true);
    expect(hasExplicitDraftRequest('I need to reply to Mark and say the following.' + LONG)).toBe(true);
  });
  it('"Let\'s respond" with a long collaborative message is still discussion', () => {
    expect(hasExplicitDraftRequest('Let\'s respond to Mark\'s email.' + LONG)).toBe(false);
  });
  it('an explicit ask to talk it through still wins', () => {
    expect(hasExplicitDraftRequest('I want to respond to Mark but what do you think the best approach is?' + LONG)).toBe(false);
  });
});

describe('a marked draft earlier in the chat counts as a confirmed draft', () => {
  const history = [
    { role: 'user', content: 'I want to respond to Mark' },
    { role: 'assistant', content: 'Here you go.\n<<<DRAFT>>>\nHi Mark,\n\nBody.\n\nKind regards,\n<<<END_DRAFT>>>\nNote: one thing.' },
  ];
  it('is picked up from chat history', () => {
    expect(confirmedDraftFromBody({ chatHistory: history })).toContain('Hi Mark,');
  });
  it('an explicit previousDraft takes priority', () => {
    expect(confirmedDraftFromBody({ context: { previousDraft: 'X' }, chatHistory: history })).toBe('X');
  });
  it('only the latest assistant message counts', () => {
    expect(confirmedDraftFromBody({ chatHistory: [...history, { role: 'assistant', content: 'Just discussion.' }] })).toBe(null);
  });
  it('a correction after a working draft is a draft amendment', () => {
    expect(inferModeHint('project_chat', 'make it a bit shorter and warmer', { chatHistory: history })).toBe('draft');
    expect(inferModeHint('project_chat', 'make it a bit shorter and warmer', { chatHistory: [] })).toBe('discuss');
  });
});
