// api/lib/v2-working-position.js
//
// The working position of one conversation (30 Dec 2026).
//
// What it is: a record of what the user has decided, argued, rejected and left open in this conversation, kept apart from
// the drafts. A draft is output; the position is what the drafts are written from. When a revision reorganises a draft,
// the position is what stops an agreed argument disappearing with the paragraph it happened to sit in.
//
// How it is kept, with no extra model call: the model that answers the user's message also returns a short block of
// OPERATIONS (add, supersede, reject, resolve, reword, order) when something in this message changed the position. This
// module applies those operations by plain bookkeeping. It never reads the content to decide what matters, and it never
// deletes an entry: an entry the user withdraws moves to "superseded" or "rejected" with its full text kept, and is shown
// in one line. Current entries are shown in full, with no length limit, in the order the model gave them.
//
// Storage: ai_sessions.metadata.working_position for the conversation's own session row (checked against the signed-in user).

export const POSITION_START = '<<<POSITION>>>';
export const POSITION_END = '<<<END_POSITION>>>';

// kind: what sort of entry it is. status: where it stands now.
export const KINDS = ['principal', 'supporting', 'position', 'fact', 'external', 'private', 'open'];
const KIND_HEADINGS = {
  principal: 'Principal argument',
  supporting: 'Supporting arguments, most important first',
  position: 'Positions the user has taken',
  fact: 'Established facts',
  external: 'Intended for the external correspondence',
  private: 'Discussed privately, not for the recipient',
  open: 'Unresolved',
};
const BASES = ['user', 'accepted', 'proposed'];

export function emptyPosition() { return { v: 1, next: 1, entries: [] }; }

function clean(text, max = 1200) {
  return String(text ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
}

// Applies one operations object to a position and returns the new position. Unknown or malformed operations are skipped.
// Entry ids are assigned here (p1, p2, ...) and never reused.
export function applyPositionOps(position, ops) {
  const pos = position && Array.isArray(position.entries) ? { v: 1, next: Number(position.next) || 1, entries: position.entries.map(e => ({ ...e })) } : emptyPosition();
  if (!ops || typeof ops !== 'object') return pos;
  const byId = new Map(pos.entries.map(e => [e.id, e]));
  const add = (item, replaces) => {
    const text = clean(item?.text);
    const kind = KINDS.includes(item?.kind) ? item.kind : null;
    if (!text || !kind) return null;
    // Only one principal argument is current at a time: a new one supersedes the old one.
    if (kind === 'principal') for (const e of pos.entries) if (e.kind === 'principal' && e.status === 'current') { e.status = 'superseded'; e.by = `p${pos.next}`; }
    const entry = { id: `p${pos.next++}`, kind, text, basis: BASES.includes(item?.basis) ? item.basis : 'user', status: 'current' };
    if (replaces) entry.replaces = replaces;
    pos.entries.push(entry); byId.set(entry.id, entry);
    return entry;
  };
  const list = (v) => (Array.isArray(v) ? v : []);
  for (const item of list(ops.add)) add(item);
  for (const s of list(ops.supersede)) {
    const e = byId.get(s?.id);
    if (!e || e.status !== 'current') continue;
    e.status = 'superseded';
    if (s.by && typeof s.by === 'object') { const n = add({ kind: s.by.kind || e.kind, text: s.by.text, basis: s.by.basis || 'user' }, e.id); if (n) e.by = n.id; }
  }
  for (const r of list(ops.reject)) { const e = byId.get(r?.id ?? r); if (e && e.status === 'current') e.status = 'rejected'; }
  for (const r of list(ops.resolve)) { const e = byId.get(r?.id ?? r); if (e && e.status === 'current') e.status = 'resolved'; }
  for (const w of list(ops.reword)) { const e = byId.get(w?.id); const text = clean(w?.text); if (e && e.status === 'current' && text) e.text = text; }
  // order: ids in the new order. Entries not named keep their relative order after those that are.
  const order = list(ops.order).filter(id => byId.has(id));
  if (order.length > 1) {
    const rank = new Map(order.map((id, i) => [id, i]));
    const named = pos.entries.filter(e => rank.has(e.id)).sort((a, b) => rank.get(a.id) - rank.get(b.id));
    let i = 0;
    pos.entries = pos.entries.map(e => (rank.has(e.id) ? named[i++] : e));
  }
  return pos;
}

const oneLine = (text, n = 150) => (text.length > n ? text.slice(0, n - 1).trimEnd() + '…' : text);
const BASIS_NOTE = { accepted: ' (suggested by Nora, accepted by the user)', proposed: ' (suggested by Nora, not yet accepted)' };

// The text the model sees. Current entries in full; withdrawn entries one line each.
export function renderPosition(position) {
  const entries = position?.entries || [];
  if (!entries.length) return '';
  const current = entries.filter(e => e.status === 'current');
  const blocks = [];
  for (const kind of KINDS) {
    const items = current.filter(e => e.kind === kind);
    if (!items.length) continue;
    blocks.push(`${KIND_HEADINGS[kind]}:\n${items.map(e => `- [${e.id}] ${e.text}${BASIS_NOTE[e.basis] || ''}`).join('\n')}`);
  }
  const gone = entries.filter(e => e.status !== 'current');
  const label = { superseded: 'replaced by a later position', rejected: 'rejected by the user', resolved: 'resolved' };
  if (gone.length) blocks.push(`No longer current:\n${gone.map(e => `- [${e.id}] ${oneLine(e.text)} (${label[e.status] || e.status}${e.by ? `, see ${e.by}` : ''})`).join('\n')}`);
  return blocks.join('\n\n');
}

// Takes the position block out of the model's reply. The block is removed even when its JSON is unusable.
export function splitPositionOps(replyText) {
  const text = String(replyText || '');
  const start = text.indexOf(POSITION_START);
  if (start < 0) return { reply: text, ops: null, found: false };
  const end = text.indexOf(POSITION_END, start);
  const inner = text.slice(start + POSITION_START.length, end < 0 ? undefined : end).trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  const reply = (text.slice(0, start) + (end < 0 ? '' : text.slice(end + POSITION_END.length))).replace(/\n{3,}/g, '\n\n').trim();
  let ops = null;
  try { const parsed = JSON.parse(inner); ops = parsed && typeof parsed === 'object' ? parsed : null; } catch { ops = null; }
  return { reply, ops, found: true };
}

// Instruction to the model. One section, only on conversational surfaces. It states what to record, not how to think.
export const POSITION_CONTRACT = `WORKING POSITION (the record of this conversation)
The working position below is what the user has decided, argued, rejected and left open so far in this conversation. Drafts are written from it and from the user's latest words, never from an earlier draft: a draft is only what a previous reply produced. The user's latest words always override it.
Keep it up to date in the same reply. When the user's message adds, changes, withdraws or re-ranks something, end the reply with ${POSITION_START}{operations}${POSITION_END} and nothing after it; leave it out when nothing changed. The user does not see it.
Operations (JSON, all keys optional): {"add":[{"kind":"principal|supporting|position|fact|external|private|open","text":"one complete sentence","basis":"user|accepted|proposed"}],"supersede":[{"id":"p3","by":{"kind":"...","text":"..."}}],"reject":["p4"],"resolve":["p5"],"reword":[{"id":"p2","text":"..."}],"order":["p2","p1"]}
Record what the user said or accepted. Something you suggested and the user has not taken up is basis "proposed" and kind "open". Write each entry as a complete proposition that keeps its qualifications and distinctions exactly as the user drew them: do not reduce a position to a topic label, and do not merge two distinct points into one entry. Never remove an entry because it is old or because the latest draft left it out; only the user withdrawing, replacing or rejecting it ends it (supersede or reject). If the user changes which argument leads, add the new principal argument; the old one is replaced automatically. "external" entries are what the user wants said to the recipient; "private" entries are discussion that stays between you and the user.`;

export async function loadPosition(sb, sessionId, userId) {
  if (!sb || !sessionId || !userId) return null;
  try {
    const { data } = await sb.from('ai_sessions').select('id, metadata').eq('id', sessionId).eq('user_id', userId).maybeSingle();
    if (!data) return null;
    const p = data.metadata?.working_position;
    return { metadata: data.metadata || {}, position: p && Array.isArray(p.entries) ? p : emptyPosition() };
  } catch { return null; }
}

export async function savePosition(sb, sessionId, userId, metadata, position) {
  if (!sb || !sessionId || !userId) return false;
  try {
    const { error } = await sb.from('ai_sessions').update({ metadata: { ...(metadata || {}), working_position: position } }).eq('id', sessionId).eq('user_id', userId);
    return !error;
  } catch { return false; }
}

export const POSITION_SURFACES = new Set(['project_chat', 'main_chat']);
