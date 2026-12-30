import { describe, it, expect } from 'vitest';
import { applyEditorialPatch, editorialEligible, numberedDraft, runEditorialDraft } from '../v2-editorial-drafting.js';
import { withCachePrefixes } from '../prompt-cache.js';

const draft = 'Dear Mr Shah,\r\n\r\nThe status of the flank wall is unconfirmed.\n\n  Rights may have lapsed or transferred.\n\nAgreeing is not consent to the proposed works.\n\nKind regards,';
const patch = { id: 'p', start: 1, end: 1, kind: 'replace', instruction: 'Clarify the wall status' };
const plan = (operation, extra = {}) => JSON.stringify({ operation, purpose: 'Reply about the wall', say_points: ['Retain agreed points'], medium: 'email', ...extra });
const edits = (text) => JSON.stringify({ edits: [{ id: 'p', text }] });
function fixture(responses, overrides = {}) {
  const calls = [];
  return { calls, result: runEditorialDraft({
    systemPrompt: 'FULL PROFESSIONAL CONTEXT',
    prompt: 'Just change the first substantive paragraph.',
    effectiveVoice: { text: 'Authenticated user voice' },
    userBrainV2: { identity_content: 'Sender A', sign_off: 'Kind regards,' },
    examples: [{ id: '2', category: 'complex_analytical', content: 'Gold complex' }, { id: '1', category: 'short_factual_reply', content: 'Gold short' }],
    modeHint: 'draft', draft,
    ...overrides,
    callModel: async (messages, options) => { calls.push({ messages, options }); return responses.shift() || ''; },
  }) };
}

describe('editorial authority and mechanical boundaries', () => {
  it('uses the same authenticated model path for patches misclassified as discussion', () => {
    expect(editorialEligible({ surface: 'project_chat', modeHint: 'discuss', prompt: 'Change this', draft })).toBe(true);
    for (const modeHint of ['execute', 'email_summary', 'review']) expect(editorialEligible({ surface: 'project_chat', modeHint, prompt: 'Change this', draft })).toBe(false);
    expect(editorialEligible({ surface: 'inbox_draft', modeHint: 'draft', prompt: 'SILENT THREAD READ', draft })).toBe(false);
    expect(editorialEligible({ surface: 'other', modeHint: 'draft', prompt: 'Draft', draft })).toBe(false);
  });
  it('keeps rights, consent, greeting, sign-off and untouched whitespace exactly', () => {
    expect(numberedDraft(draft)).toContain('[2]   Rights may have lapsed or transferred.');
    const result = applyEditorialPatch(draft, [patch], edits('The flank wall status has not been established.'));
    expect(result.draft).toContain('  Rights may have lapsed or transferred.\n\nAgreeing is not consent to the proposed works.\n\nKind regards,');
    expect(result.protectedParagraphs).toBe(4);
  });
  it('retains original separators between untouched paragraphs', () => {
    const original = 'A\r\n\r\nB\n\n\nC\r\n\r\nD';
    expect(applyEditorialPatch(original, [{ ...patch, start: 3, end: 3 }], edits('E')).draft).toBe('A\r\n\r\nB\n\n\nC\n\nE');
  });
  it('rejects invalid spans, overlapping spans, duplicate IDs and unapproved deletion', () => {
    expect(applyEditorialPatch(draft, [{ ...patch, end: 99 }], edits('Wrong'))).toBeNull();
    expect(applyEditorialPatch(draft, [patch, { ...patch, id: 'q' }], edits('Wrong'))).toBeNull();
    expect(applyEditorialPatch(draft, [patch, patch], edits('Wrong'))).toBeNull();
    expect(applyEditorialPatch(draft, [patch], edits(''))).toBeNull();
    expect(applyEditorialPatch(draft, [patch], edits('<<<DRAFT>>>wrong'))).toBeNull();
  });
  it('supports explicit deletion and insertion without rewriting other paragraphs', () => {
    expect(applyEditorialPatch('A\n\nB\n\nC', [{ ...patch, allow_delete: true }], edits('')).draft).toBe('A\n\nC');
    expect(applyEditorialPatch('A\n\nB\n\nC', [{ ...patch, kind: 'insert_before' }], edits('New')).draft).toBe('A\n\nNew\n\nB\n\nC');
  });
  it('keeps the full professional context and cache with planner, not writer; uses both gold examples', async () => {
    const f = fixture([plan('patch', { patches: [patch], material_note: 'Not requested', draft_only: true }), edits('New wording')]);
    const result = await f.result;
    expect(result.operation).toBe('patch');
    expect(result.reply).toBe('');
    expect(result.draft).toContain('Agreeing is not consent');
    expect(f.calls.length).toBe(2);
    expect(f.calls[0].messages[0].content.startsWith('FULL PROFESSIONAL CONTEXT')).toBe(true);
    expect(f.calls[1].messages[0].content).not.toContain('FULL PROFESSIONAL CONTEXT');
    expect(f.calls[1].messages[0].content).toContain('Gold complex');
    expect(f.calls[1].messages[0].content).toContain('Gold short');
    expect(f.calls[1].messages[1].content).toContain('Sender A');
    expect(f.calls[1].options.cachePrefixes).toEqual([]);
    const prefix = 'a'.repeat(5000), messages = [{ role: 'system', content: prefix + 'plan' }];
    expect(withCachePrefixes(messages, [prefix])[0].content[0].text).toBe(prefix);
  });
  it('repeats exact text without another model call', async () => {
    const f = fixture([plan('repeat')]);
    expect((await f.result).draft).toBe(draft);
    expect(f.calls.length).toBe(1);
  });
  it('does not replace working draft with excerpt or discussion', async () => {
    const excerpt = await fixture([plan('excerpt'), '<<<DRAFT>>>Only this paragraph.<<<END_DRAFT>>>']).result;
    expect(excerpt).toMatchObject({ operation: 'excerpt', draft: null, reply: 'Only this paragraph.' });
    expect(await fixture([plan('discuss', { discussion_reply: 'Yes, that is the distinction.' })]).result).toMatchObject({ operation: 'discuss', draft: null });
  });
  it('rejects invalid plans or writer output without silently rewriting the email', async () => {
    const f = fixture(['invalid', plan('patch', { patches: [patch] }), 'invalid', edits('')]);
    expect(await f.result).toMatchObject({ operation: 'failed', draft: null, validation: { status: 'invalid', plan_attempts: 2, writer_attempts: 2 } });
    expect(f.calls.length).toBe(4);
  });
  it('rejects unrequested commentary and wrong sign-off for a new email, then repairs', async () => {
    const f = fixture([plan('full'), '<<<DRAFT>>>Hi Bob,\n\nThanks.\n\nKind regards,\nRobin<<<END_DRAFT>>>', '<<<DRAFT>>>Hi Bob,\n\nThanks.\n\nKind regards,<<<END_DRAFT>>>'], { draft: null });
    const r = await f.result;
    expect(r.draft).toBe('Hi Bob,\n\nThanks.\n\nKind regards,');
    expect(r.validation.writer_attempts).toBe(2);
  });
  it('does not silently remove a material fact based on a mechanical diagnostic', async () => {
    const r = await fixture([plan('full', { exact_terms: ['£4,500', '£6,000'] }), '<<<DRAFT>>>Hi Bob,\n\n£4,500.\n\nKind regards,<<<END_DRAFT>>>'], { draft: null }).result;
    expect(r.validation.exact_terms_missing).toBe(1);
    expect(r.draft).toContain('£4,500');
  });
});
