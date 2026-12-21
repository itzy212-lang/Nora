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

const lc = (v) => String(v || '').toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();

/** Label for an adjoining owner on the notes card: "Name, address". */
export function aoLabelOf(ao) {
  const name = [ao?.name, ao?.name2].filter(Boolean).join(' & ');
  const addr = ao?.premise || ao?.address || ao?.reg_addr || '';
  return [name, addr].filter(Boolean).join(', ');
}

/**
 * Which adjoining owner (if exactly one) a note is about, by a full name or the street address appearing in it.
 * Returns { ao_id, ao_label } or null. Several matches, or none, means the note stays at project level.
 */
export function matchAoForNote(text, aos = []) {
  const t = ` ${lc(text)} `;
  const hits = [];
  for (const ao of Array.isArray(aos) ? aos : []) {
    const names = [ao?.name, ao?.name2, ...String(ao?.name || '').split(/[,&]| and /i)].map(lc).filter((n) => n.split(' ').length >= 2);
    const street = lc(ao?.premise || ao?.address || '').split(' ').slice(0, 3).join(' '); // "5 kingsley road"
    const byName = names.some((n) => t.includes(` ${n} `));
    const byAddress = /^\d/.test(street) && street.split(' ').length >= 3 && t.includes(` ${street} `);
    if (byName || byAddress) hits.push(ao);
  }
  if (hits.length !== 1) return null;
  const ao = hits[0];
  return { ao_id: String(ao.id || ao.num || ''), ao_label: aoLabelOf(ao) };
}

export function noteContent({ text, day, aoLabel }) {
  return `Note from the user (${day})${aoLabel ? ` about ${aoLabel}` : ''}: ${String(text).trim()}`;
}

async function embed({ body, openaiKey, fetchImpl }) {
  if (!openaiKey) return null;
  try {
    const r = await fetchImpl('https://api.openai.com/v1/embeddings', {
      method: 'POST', headers: { Authorization: `Bearer ${openaiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: 'text-embedding-3-small', input: body.slice(0, 8000) }),
    });
    const d = await r.json();
    return r.ok ? (d.data?.[0]?.embedding || null) : null;
  } catch { return null; } // the note is still saved; a missing embedding only affects search, and the full project memory is read in chat and inbox replies anyway
}

export async function saveProjectNote({ sb, projectId, userId, text, openaiKey, fetchImpl = fetch, aoId = null, aoLabel = null }) {
  const clean = String(text).trim().slice(0, 4000);
  const body = noteContent({ text: clean, day: dayLabel(), aoLabel });
  const embedding = await embed({ body, openaiKey, fetchImpl });
  const { data, error } = await sb.from('project_memory').insert({
    project_id: projectId, source_type: NOTE_SOURCE_TYPE, title: clean.slice(0, 80), content: body, summary: body,
    importance_score: 0.95,
    metadata: { source: 'remember_command', saved_by: userId || null, saved_at: new Date().toISOString(), text: clean, ao_id: aoId, ao_label: aoLabel },
    ...(embedding ? { embedding } : {}),
  }).select('id').single();
  if (error) throw new Error(error.message);
  return { id: data.id, text: clean };
}

/** Lists a project's saved notes, newest first. */
export async function listProjectNotes({ sb, projectId }) {
  const { data, error } = await sb.from('project_memory').select('id,summary,metadata,created_at')
    .eq('project_id', projectId).eq('source_type', NOTE_SOURCE_TYPE).order('created_at', { ascending: false }).limit(500);
  if (error) throw new Error(error.message);
  return (data || []).map((r) => ({
    id: r.id, created_at: r.created_at,
    text: r.metadata?.text ?? String(r.summary || '').replace(/^Note from the user \([^)]*\)(?: about [^:]*)?: /, ''),
    ao_id: r.metadata?.ao_id || null, ao_label: r.metadata?.ao_label || null,
  }));
}

/** Changes a note's wording and/or which adjoining owner it is about. What Nora reads changes with it. */
export async function updateProjectNote({ sb, projectId, id, text, aoId, aoLabel, openaiKey, fetchImpl = fetch }) {
  const { data: row, error: re } = await sb.from('project_memory').select('id,metadata,created_at')
    .eq('id', id).eq('project_id', projectId).eq('source_type', NOTE_SOURCE_TYPE).maybeSingle();
  if (re) throw new Error(re.message);
  if (!row) return null;
  const meta = { ...(row.metadata || {}) };
  if (text !== undefined) meta.text = String(text).trim().slice(0, 4000);
  if (aoId !== undefined) { meta.ao_id = aoId || null; meta.ao_label = aoId ? (aoLabel || null) : null; }
  meta.edited_at = new Date().toISOString();
  const body = noteContent({ text: meta.text, day: dayLabel(new Date(row.created_at)), aoLabel: meta.ao_label });
  const embedding = await embed({ body, openaiKey, fetchImpl });
  const { error } = await sb.from('project_memory').update({
    title: meta.text.slice(0, 80), content: body, summary: body, metadata: meta, ...(embedding ? { embedding } : {}),
  }).eq('id', id).eq('project_id', projectId);
  if (error) throw new Error(error.message);
  return { id };
}

/** Deletes saved notes (and only notes) of this project. Returns how many were removed. */
export async function deleteProjectNotes({ sb, projectId, ids }) {
  const list = (Array.isArray(ids) ? ids : []).map(String).slice(0, 500);
  if (!list.length) return 0;
  const { data, error } = await sb.from('project_memory').delete()
    .eq('project_id', projectId).eq('source_type', NOTE_SOURCE_TYPE).in('id', list).select('id');
  if (error) throw new Error(error.message);
  return (data || []).length;
}

/** Removes the most recent note saved with "remember" in this project by this user. Returns the removed text or null. */
export async function forgetLastNote({ sb, projectId, userId }) {
  const { data } = await sb.from('project_memory').select('id,summary,metadata')
    .eq('project_id', projectId).eq('source_type', NOTE_SOURCE_TYPE).order('created_at', { ascending: false }).limit(10);
  const mine = (data || []).find((r) => !r.metadata?.saved_by || String(r.metadata.saved_by) === String(userId));
  if (!mine) return null;
  const { error } = await sb.from('project_memory').delete().eq('id', mine.id);
  if (error) throw new Error(error.message);
  return String(mine.summary || '').replace(/^Note from the user \([^)]*\)(?: about [^:]*)?: /, '');
}
