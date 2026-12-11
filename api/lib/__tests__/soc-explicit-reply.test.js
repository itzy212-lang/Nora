import { describe, it, expect } from 'vitest';
import { buildUserPrompt } from '../soc-brain-v2/live-processor.js';

const context = { sections: [], currentSection: null, recentNotes: [] };
const pending = { clarification_id: 'clar-3', question: 'Which wall is that crack on?' };

describe('explicit reply to a clarification', () => {
  it('normal notes keep the existing wording', () => {
    const p = buildUserPrompt({ context, pendingClarification: pending, noteText: 'The party wall' });
    expect(p).toContain('PENDING CLARIFICATION (asked on a previous note, not yet resolved)');
    expect(p).not.toContain('CLARIFICATION BEING ANSWERED');
  });
  it('a reply is told it is the answer to that question', () => {
    const p = buildUserPrompt({ context, pendingClarification: pending, noteText: 'The party wall', explicitReply: true });
    expect(p).toContain('CLARIFICATION BEING ANSWERED');
    expect(p).toContain('Which wall is that crack on?');
    expect(p).toContain('resolves_pending_clarification: true');
  });
  it('no question means no clarification text either way', () => {
    expect(buildUserPrompt({ context, pendingClarification: null, noteText: 'x', explicitReply: true })).toContain('No pending clarification.');
  });
});
