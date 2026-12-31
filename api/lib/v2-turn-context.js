// api/lib/v2-turn-context.js
//
// What the model receives for ONE turn, apart from the system prompt (30 Dec 2026). Single model call per request.
//
//   1. The conversation as a conversation: earlier turns are sent as turns, not flattened into the system prompt as if they
//      were documents. Draft bodies inside earlier Nora turns are replaced by a short marker when the conversation keeps
//      its own draft versions (api/lib/v2-draft-versions.js); otherwise they stay as they were.
//   2. In front of the user's words: the working position (api/lib/v2-working-position.js), the current draft with numbered
//      paragraphs, and the wording of earlier versions that is no longer in the current draft.
//   3. After the user's words: how to reply with a draft (patch for a change to part of it, complete draft for a rewrite).
//
// Nothing here reads content to decide what matters. It only arranges text that was supplied.

import { numberedDraft } from './v2-draft-patch.js';

const DRAFT_BLOCK = /<<<DRAFT>>>[\s\S]*?<<<END_DRAFT>>>/g;
const HAS_DRAFT = /<<<DRAFT>>>[\s\S]*?<<<END_DRAFT>>>/;

export const DRAFT_SURFACES_FOR_RULE = new Set(['project_chat', 'main_chat', 'inbox_draft', 'draft_with_ely']);

// The change-or-rewrite rule. The first clause is the amendment wording tested on 12 real requests (30 Dec 2026), now
// carried out by the patch (paragraphs not named are kept exactly). The second clause is for a whole-draft rewrite: it
// is rebuilt from the working position as well as the current draft, because the current draft may already have lost
// something that is still the user's position.
export function amendmentRule({ hasPosition }) {
  const rebuild = hasPosition
    ? 'rebuilt from the working position and the current draft together: every argument and point in the working position that is meant for the recipient stays, including any the current draft has lost, unless I tell you to drop it, and nothing recorded as private, unresolved or asserted by others is put as my position'
    : 'keeping every argument and point already in the current draft unless I tell you to drop it';
  return `(How to reply with a draft. If I ask you to change part of the current draft, change only what I asked for: reply with ${'<<<PATCH>>>'} … ${'<<<END_PATCH>>>'} instead of a draft, with one line per edit ("@@ replace 3", "@@ replace 3-4", "@@ insert_after 2", "@@ insert_before 0" or "@@ delete 5") followed by the new text. Name every paragraph your change needs, including any that must change because of it; every paragraph you do not name is kept word for word. If I ask for the whole draft to be redone, shortened or tightened, or for a new draft, reply with the complete draft between <<<DRAFT>>> and <<<END_DRAFT>>>, ${rebuild}.)`;
}

export function conversationMessages(chatHistory, { currentPrompt = '', keepEarlierDrafts = false, currentDraftSupplied = false, max = 40 } = {}) {
  const raw = (Array.isArray(chatHistory) ? chatHistory : [])
    .filter((m) => m && typeof m.content === 'string' && m.content.trim())
    .map((m) => ({ role: m.role === 'user' ? 'user' : 'assistant', content: m.content }))
    .slice(-max);
  // The page may already include the message being answered as the last item.
  if (raw.length && raw[raw.length - 1].role === 'user' && raw[raw.length - 1].content.trim() === String(currentPrompt).trim()) raw.pop();
  if (keepEarlierDrafts) return raw;
  let latest = -1;
  raw.forEach((m, i) => { if (m.role === 'assistant' && HAS_DRAFT.test(m.content)) latest = i; });
  return raw.map((m, i) => {
    if (m.role !== 'assistant' || !HAS_DRAFT.test(m.content)) return m;
    if (i === latest && !currentDraftSupplied) return m;
    const marker = i === latest ? '[The draft I showed you here is the current draft, set out separately.]' : '[An earlier draft version, kept separately and since replaced.]';
    return { role: 'assistant', content: m.content.replace(DRAFT_BLOCK, marker) };
  });
}

// For a conversation that began before the working position was kept: one line, once, asking for the record to be
// built from the conversation already in the turns. Same operations and same integrity rules as any other update.
export const BACKFILL_POSITION_NOTE = '(This conversation began before the working position was kept. In your position update for this reply, also record from our conversation so far what I have decided, argued, rejected or left open, as described under WORKING POSITION. Take it only from what I said or explicitly adopted; what other parties wrote is recorded as such.)';

export function buildTurnPrompt({ prompt, positionText = '', currentDraft = '', earlierWording = '', modeHint = '', surface = '', backfillPosition = false }) {
  const parts = [];
  if (positionText) parts.push(`WORKING POSITION OF THIS CONVERSATION (the record kept from what we have discussed; my message below overrides it):\n${positionText}`);
  const draftHere = !!(currentDraft && String(currentDraft).trim()) && DRAFT_SURFACES_FOR_RULE.has(surface);
  if (draftHere) parts.push(`CURRENT DRAFT (the latest draft, numbered by paragraph for reference. It is output from our discussion, not a source of positions):\n${numberedDraft(currentDraft)}`);
  if (draftHere && earlierWording) parts.push(earlierWording);
  let out = String(prompt || '');
  if (parts.length) out = `${parts.join('\n\n---\n\n')}\n\n---\n\nMY MESSAGE:\n${out}`;
  if (draftHere && modeHint === 'draft') out = `${out}\n\n${amendmentRule({ hasPosition: !!positionText })}`;
  if (backfillPosition) out = `${out}\n\n${BACKFILL_POSITION_NOTE}`;
  return out;
}

const norm = (p) => p.replace(/\s+/g, ' ').trim();
const paragraphs = (t) => String(t || '').split(/\r?\n(?:[ \t]*\r?\n)+/).map(norm).filter(Boolean);

// Recorded with the response. Counts how many of the previous draft's paragraphs survive word for word.
export function paragraphDelta(previousDraft, nextDraft) {
  const before = paragraphs(previousDraft);
  const after = paragraphs(nextDraft);
  const afterSet = new Set(after);
  const beforeSet = new Set(before);
  return {
    previous_paragraphs: before.length,
    new_paragraphs: after.length,
    kept_word_for_word: before.filter((p) => afterSet.has(p)).length,
    changed_or_removed: before.filter((p) => !afterSet.has(p)).length,
    added: after.filter((p) => !beforeSet.has(p)).length,
  };
}
