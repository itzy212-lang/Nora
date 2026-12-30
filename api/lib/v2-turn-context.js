// api/lib/v2-turn-context.js
//
// What the model receives for ONE turn, apart from the system prompt (30 Dec 2026). Single model call per request.
//
//   1. The conversation as a conversation: the user's and Nora's earlier turns are sent as turns, not flattened into the
//      system prompt as if they were documents. Draft bodies inside earlier Nora turns are replaced by a short marker: the
//      current draft is supplied separately (CURRENT DRAFT in the working memory), and an earlier draft is only output.
//   2. The working position of the conversation (api/lib/v2-working-position.js), in front of the user's words.
//   3. The amendment rule, after the user's words, when there is a current draft to amend.
//
// Nothing here reads content to decide what matters. It only arranges text that was supplied.

const DRAFT_BLOCK = /<<<DRAFT>>>[\s\S]*?<<<END_DRAFT>>>/g;
const HAS_DRAFT = /<<<DRAFT>>>[\s\S]*?<<<END_DRAFT>>>/;

// The amendment rule, in the wording that was tested on 12 real amendment requests (30 Dec 2026). It is the
// amendment part of the release-candidate rule only.
export const AMENDMENT_RULE = '(If I ask you to change the current draft, change only what I asked for and keep every other paragraph word for word; if I ask for the whole draft to be redone, shortened or tightened, every argument and point already in the current draft stays unless I tell you to drop it.)';

export const DRAFT_SURFACES_FOR_RULE = new Set(['project_chat', 'main_chat', 'inbox_draft', 'draft_with_ely']);

export function conversationMessages(chatHistory, { currentPrompt = '', currentDraftSupplied = false, max = 40 } = {}) {
  const raw = (Array.isArray(chatHistory) ? chatHistory : [])
    .filter((m) => m && typeof m.content === 'string' && m.content.trim())
    .map((m) => ({ role: m.role === 'user' ? 'user' : 'assistant', content: m.content }))
    .slice(-max);
  // The page may already include the message being answered as the last item.
  if (raw.length && raw[raw.length - 1].role === 'user' && raw[raw.length - 1].content.trim() === String(currentPrompt).trim()) raw.pop();
  // Which assistant turn holds the latest draft.
  let latest = -1;
  raw.forEach((m, i) => { if (m.role === 'assistant' && HAS_DRAFT.test(m.content)) latest = i; });
  return raw.map((m, i) => {
    if (m.role !== 'assistant' || !HAS_DRAFT.test(m.content)) return m;
    const keepInline = i === latest && !currentDraftSupplied;
    if (keepInline) return m;
    const marker = i === latest ? '[The draft I showed you here is the current draft, set out separately under CURRENT DRAFT.]' : '[An earlier draft, since replaced.]';
    return { role: 'assistant', content: m.content.replace(DRAFT_BLOCK, marker) };
  });
}

export function buildTurnPrompt({ prompt, positionText = '', hasCurrentDraft = false, modeHint = '', surface = '' }) {
  let out = String(prompt || '');
  if (positionText) {
    out = `WORKING POSITION OF THIS CONVERSATION (the record kept from what we have discussed; my message follows it and overrides it):\n${positionText}\n\n---\n\nMY MESSAGE:\n${out}`;
  }
  if (modeHint === 'draft' && hasCurrentDraft && DRAFT_SURFACES_FOR_RULE.has(surface)) out = `${out}\n\n${AMENDMENT_RULE}`;
  return out;
}

const norm = (p) => p.replace(/\s+/g, ' ').trim();
const paragraphs = (t) => String(t || '').split(/\r?\n(?:[ \t]*\r?\n)+/).map(norm).filter(Boolean);

// Recorded with the response, never used to alter or reject a draft. Counts how many of the previous draft's paragraphs
// survive word for word, so an amendment that rewrote the whole letter is visible in the logs.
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
