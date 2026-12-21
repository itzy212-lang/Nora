// "Remember …" notes: the user tells Nora a fact in a project chat or an inbox reply and it is filed in that project's memory,
// word for word, so every later chat, draft and reply on the project knows it. No AI call is made to save it.
//   "Remember that Susan Singh has lasting power of attorney, her email is s@example.com"
//   "Remember this: the building owner's number is 07..."
//   "Forget that note" / "Delete the last note"  removes the most recent note saved this way.

export const NOTE_SOURCE_TYPE = 'user_note';

const REMEMBER = /^\s*(?:(?:hey |ok(?:ay)?,? )?(?:nora|ely),?\s*)?(?:please\s+|can you\s+|could you\s+|i want you to\s+|i need you to\s+|just\s+)*(?:remember|make a note(?: of)?|note down|note(?=\s*:|\s+that\b)|save (?:this|that|it)(?: to| in)? (?:the )?(?:project )?(?:memory|notes)|add (?:this|that)? ?to (?:the )?(?:project )?(?:memory|notes))\b[\s.]*(?:(?:that|this|the following)\b)?[\s.:,-]*/i;
const FORGET = /^\s*(?:please\s+)?(?:forget|delete|remove|undo)\s+(?:that|the last|my last|the previous)\s+(?:note|memory)\b/i;

/** Returns { kind: 'remember', text } | { kind: 'forget' } | { kind: 'remember_empty' } | null */
export function parseNoteCommand(prompt) {
  const p = String(prompt || '');
  if (FORGET.test(p)) return { kind: 'forget' };
  const m = p.match(REMEMBER);
  if (!m) return null;
  // "Note that" must be followed by content, and "note" alone at the start of a question is not a command.
  const text = p.slice(m[0].length).trim();
  if (!text) return { kind: 'remember_empty' };
  if (/\?\s*$/.test(text) && text.length < 80) return null;
  // A message that also asks for a reply or a draft is an instruction to Nora, not only a note, so it goes to the AI as usual.
  if (/\b(draft|reply to|respond to|write (?:a|an|the)|compose)\b|\btell (?:her|him|them)\b/i.test(text)) return null;
  return { kind: 'remember', text };
}

const dayLabel = (d = new Date()) => d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'Europe/London' });

export async function saveProjectNote({ sb, projectId, userId, text, openaiKey, fetchImpl = fetch }) {
  const clean = String(text).trim().slice(0, 4000);
  const body = `Note from the user (${dayLabel()}): ${clean}`;
  let embedding = null;
  if (openaiKey) {
    try {
      const r = await fetchImpl('https://api.openai.com/v1/embeddings', {
        method: 'POST', headers: { Authorization: `Bearer ${openaiKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: 'text-embedding-3-small', input: body.slice(0, 8000) }),
      });
      const d = await r.json();
      if (r.ok) embedding = d.data?.[0]?.embedding || null;
    } catch { /* the note is still saved; a missing embedding only affects search, and the full project memory is read in chat and inbox replies anyway */ }
  }
  const { data, error } = await sb.from('project_memory').insert({
    project_id: projectId, source_type: NOTE_SOURCE_TYPE, title: clean.slice(0, 80), content: body, summary: body,
    importance_score: 0.95,
    metadata: { source: 'remember_command', saved_by: userId || null, saved_at: new Date().toISOString() },
    ...(embedding ? { embedding } : {}),
  }).select('id').single();
  if (error) throw new Error(error.message);
  return { id: data.id, text: clean };
}

/** Removes the most recent note saved with "remember" in this project by this user. Returns the removed text or null. */
export async function forgetLastNote({ sb, projectId, userId }) {
  const { data } = await sb.from('project_memory').select('id,summary,metadata')
    .eq('project_id', projectId).eq('source_type', NOTE_SOURCE_TYPE).order('created_at', { ascending: false }).limit(10);
  const mine = (data || []).find((r) => !r.metadata?.saved_by || String(r.metadata.saved_by) === String(userId));
  if (!mine) return null;
  const { error } = await sb.from('project_memory').delete().eq('id', mine.id);
  if (error) throw new Error(error.message);
  return String(mine.summary || '').replace(/^Note from the user \([^)]*\): /, '');
}
