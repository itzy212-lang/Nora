// What the Draft with Nora panel shows for one reply from the server.
//
// The server returns the draft and Nora's note separately ({ reply, draft }). 21 Dec 2026: the panel used
// `result.reply || result.draft`, so whenever Nora wrote a note alongside the draft (a recommendation, a flag) the note
// was shown and the draft was thrown away; three requests in a row showed only the note. Rule: when a draft came back,
// it is always shown first, exactly as returned, and any note is a separate bubble after it so the user can accept it,
// ignore it or go with the original draft.

/**
 * @param {{ reply?: string, draft?: string }} result  what the server returned
 * @param {(raw: string) => { draft: string }} splitLocal  fallback splitter for a reply that has the email inline
 * @returns {{ kind: 'draft' | 'note' | 'plain', text: string }[]}
 */
export function draftReplyParts(result = {}, splitLocal = () => ({ draft: '' })) {
  const reply = String(result.reply || '').trim();
  const draft = result.draftOperation ? String(result.draft || '') : String(result.draft || '').trim();

  if (draft) {
    const parts = [{ kind: 'draft', text: draft }];
    if (reply && reply !== draft) parts.push({ kind: 'note', text: reply });
    return parts;
  }

  if (result.draftOperation) return reply ? [{ kind: 'plain', text: reply }] : [];

  // No separate draft from the server: older behaviour, the email may be inline in the reply.
  const raw = reply;
  const inline = String(splitLocal(raw)?.draft || '').trim();
  if (inline) return [{ kind: 'draft', text: inline }];
  return raw ? [{ kind: 'plain', text: raw }] : [];
}
