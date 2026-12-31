// Only recover a draft that was explicitly identified by the server/UI. Never infer from prose, length or greetings.
// Used to send the conversation's current draft with a request (context.previousDraft) and to restore it when a chat is reopened.
export function latestConfirmedDraft(messages = []) {
  if (!Array.isArray(messages)) return '';
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (!m || !['ely', 'assistant'].includes(m.role)) continue;
    const explicit = [m.draft, m.messageType === 'draft' ? m.content : '']
      .find(v => typeof v === 'string' && v.trim());
    if (explicit) return explicit;
    const marked = typeof m.content === 'string' && m.content.match(/<<<DRAFT>>>\s*([\s\S]*?)\s*<<<END_DRAFT>>>/);
    if (marked?.[1]?.trim()) return marked[1];
  }
  return '';
}
