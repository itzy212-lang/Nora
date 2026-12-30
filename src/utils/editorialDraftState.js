// Only recover a draft that was explicitly identified by the server/UI. Never infer from prose, length or greetings.
export function latestConfirmedDraft(messages = []) {
  if (!Array.isArray(messages)) return '';
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (!m || !['ely', 'assistant'].includes(m.role)) continue;
    if (m.draftOperation && !['full', 'patch', 'repeat'].includes(m.draftOperation)) continue;
    const explicit = [m.workingDraft, m.draft, m.messageType === 'draft' ? m.content : '']
      .find(v => typeof v === 'string' && v.trim());
    if (explicit) return explicit;
    const marked = typeof m.content === 'string' && m.content.match(/<<<DRAFT>>>\s*([\s\S]*?)\s*<<<END_DRAFT>>>/);
    if (marked?.[1]?.trim()) return marked[1];
  }
  return '';
}

// An editorial discussion/excerpt/clarification/failure is never a new sendable email, even when its wording looks like one.
export function inboxEditorialParts(result) {
  if (!result?.draftOperation) return null;
  const reply = typeof result.reply === 'string' ? result.reply : '';
  const draft = ['full', 'patch', 'repeat'].includes(result.draftOperation) && typeof result.draft === 'string' && result.draft.trim()
    ? result.draft : null;
  return { reply, draft, explanation: reply };
}
