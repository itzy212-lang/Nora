// Saving a contact proposed in the chat. Writes the same `contacts` rows the Contacts screen does (type 'surveyor', the
// only type that screen lists). The table has no column for credentials or job title, so they go in the notes line.

const clean = (v) => String(v ?? '').replace(/\s+/g, ' ').trim();
const likeEscape = (v) => clean(v).replace(/[\\%_]/g, (m) => `\\${m}`);

export function contactNotes({ credentials, job_title, notes } = {}) {
  return [
    clean(credentials) && `Credentials: ${clean(credentials)}`,
    clean(job_title) && `Role: ${clean(job_title)}`,
    String(notes ?? '').trim(),
  ].filter(Boolean).join('\n');
}

export async function saveContact(sb, userId, fields = {}) {
  const name = clean(fields.name);
  if (!userId) throw new Error('Not signed in.');
  if (!name) throw new Error('A contact needs a name.');
  const email = clean(fields.email);
  const incoming = {
    name,
    firm: clean(fields.firm) || null,
    email: email || null,
    phone: clean(fields.phone) || null,
    notes: contactNotes(fields) || null,
  };

  // The same person is found by email first, then by exact name, so adding someone twice updates them.
  let existing = null;
  if (email) {
    const { data, error } = await sb.from('contacts').select('*').eq('user_id', userId).ilike('email', likeEscape(email)).limit(1);
    if (error) throw error;
    existing = data?.[0] || null;
  }
  if (!existing) {
    const { data, error } = await sb.from('contacts').select('*').eq('user_id', userId).ilike('name', likeEscape(name)).limit(1);
    if (error) throw error;
    existing = data?.[0] || null;
  }

  if (!existing) {
    const { data, error } = await sb.from('contacts').insert([{ user_id: userId, type: 'surveyor', ...incoming }]).select().maybeSingle();
    if (error) throw error;
    return { action: 'added', contact: data || incoming };
  }

  // Update: only what the email gave replaces what is stored; the existing notes are kept and extended.
  const patch = {};
  for (const key of ['name', 'firm', 'email', 'phone']) if (incoming[key]) patch[key] = incoming[key];
  if (incoming.notes) {
    const old = String(existing.notes || '').trim();
    patch.notes = !old ? incoming.notes : old.includes(incoming.notes) ? old : `${old}\n${incoming.notes}`;
  }
  const { data, error } = await sb.from('contacts').update(patch).eq('id', existing.id).select().maybeSingle();
  if (error) throw error;
  return { action: 'updated', contact: data || { ...existing, ...patch } };
}
