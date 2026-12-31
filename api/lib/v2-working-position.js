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
// Storage: ai_sessions.metadata.working_position for the conversation's own session row (api/lib/v2-session-state.js).
//
// Integrity, all mechanical and keyed to what the model DECLARES about where an entry came from (its "basis"):
//   user      the user said it            accepted  Nora suggested it and the user explicitly adopted it
//   record    a project record or document confirms it (facts only)
//   proposed  Nora suggested it, not adopted      received  another party asserted it      sent  the user's earlier email said it
// An argument, position or point for the recipient is only recorded as such on basis user or accepted. A fact only on user,
// accepted or record. Anything else is recorded as an unresolved entry that says where it came from, and only an explicit
// "adopt" operation (the user taking it up) turns it into a position. Private entries cannot become external ones except by
// adding a new external entry the user asked for. No operation deletes an entry or discards a replaced text.

export const POSITION_START = '<<<POSITION>>>';
export const POSITION_END = '<<<END_POSITION>>>';

// kind: what sort of entry it is. status: where it stands now.
export const KINDS = ['principal', 'supporting', 'position', 'fact', 'external', 'private', 'open'];
const KIND_HEADINGS = {
  principal: 'Principal argument (for the recipient)',
  supporting: 'Supporting arguments, most important first (for the recipient)',
  external: 'Other points the user wants said to the recipient',
  position: 'Positions the user has taken (these inform the correspondence)',
  fact: 'Established facts (confirmed by the user or the project record)',
  private: 'Discussed privately: never for the recipient',
  open: 'Unresolved, suggested by Nora, or asserted by others (not the user\'s position)',
};
const BASES = ['user', 'accepted', 'proposed', 'record', 'received', 'sent'];
const ADOPTED = new Set(['user', 'accepted']);
const NEEDS_ADOPTION = new Set(['principal', 'supporting', 'position', 'external']);

export function emptyPosition() { return { v: 1, next: 1, entries: [], log: [] }; }

function clean(text, max = 1200) {
  return String(text ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
}

// Applies one operations object to a position and returns the new position. Unknown or malformed operations are skipped.
// Entry ids are assigned here (p1, p2, ...) and never reused.
export function applyPositionOps(position, ops) {
  const pos = position && Array.isArray(position.entries)
    ? { v: 1, next: Number(position.next) || 1, entries: position.entries.map((e) => ({ ...e })), log: Array.isArray(position.log) ? position.log.slice(-300) : [] }
    : emptyPosition();
  if (!ops || typeof ops !== 'object') return pos;
  const byId = new Map(pos.entries.map((e) => [e.id, e]));
  const note = (op, id) => { pos.log.push({ op, id }); if (pos.log.length > 300) pos.log.shift(); };
  const add = (item, replaces) => {
    const text = clean(item?.text);
    let kind = KINDS.includes(item?.kind) ? item.kind : null;
    if (!text || !kind) return null;
    const basis = BASES.includes(item?.basis) ? item.basis : 'user';
    const entry = { id: `p${pos.next}`, kind, text, basis, status: 'current' };
    // Provenance rules: an argument, position or recipient point needs the user's own words or their explicit adoption;
    // a fact needs the user's words, their adoption or a project record. Anything else is recorded as unresolved.
    const adopted = ADOPTED.has(basis);
    if ((NEEDS_ADOPTION.has(kind) && !adopted) || (kind === 'fact' && !adopted && basis !== 'record')) { entry.intended = kind; entry.kind = kind = 'open'; }
    pos.next += 1;
    // Only one principal argument is current at a time: a new one supersedes the old one.
    if (kind === 'principal') for (const e of pos.entries) if (e.kind === 'principal' && e.status === 'current') { e.status = 'superseded'; e.by = entry.id; }
    if (replaces) entry.replaces = replaces;
    pos.entries.push(entry); byId.set(entry.id, entry); note('add', entry.id);
    return entry;
  };
  const list = (v) => (Array.isArray(v) ? v : []);
  for (const item of list(ops.add)) add(item);
  for (const s of list(ops.supersede)) {
    const e = byId.get(s?.id);
    if (!e || e.status !== 'current') continue;
    e.status = 'superseded'; note('supersede', e.id);
    if (s.by && typeof s.by === 'object') { const n = add({ kind: s.by.kind || e.kind, text: s.by.text, basis: s.by.basis || 'user' }, e.id); if (n) e.by = n.id; }
  }
  for (const r of list(ops.reject)) { const e = byId.get(r?.id ?? r); if (e && e.status === 'current') { e.status = 'rejected'; note('reject', e.id); } }
  for (const r of list(ops.resolve)) { const e = byId.get(r?.id ?? r); if (e && e.status === 'current') { e.status = 'resolved'; note('resolve', e.id); } }
  // adopt: the user has taken up something that was only suggested, asserted by another party or in an earlier sent email.
  for (const a of list(ops.adopt)) {
    const e = byId.get(a?.id);
    const kind = KINDS.includes(a?.kind) && a.kind !== 'private' && a.kind !== 'open' ? a.kind : null;
    if (!e || e.status !== 'current' || !kind || ADOPTED.has(e.basis) || e.basis === 'record' || e.kind === 'private') continue;
    e.kind = kind; e.basis = 'accepted'; delete e.intended; note('adopt', e.id);
  }
  // reword keeps the wording it replaces.
  for (const w of list(ops.reword)) {
    const e = byId.get(w?.id); const text = clean(w?.text);
    if (e && e.status === 'current' && text && text !== e.text) { e.prev = [...(e.prev || []), e.text]; e.text = text; note('reword', e.id); }
  }
  // order: ids in the new order. Entries not named keep their relative order after those that are.
  const order = list(ops.order).filter((id) => byId.has(id));
  if (order.length > 1) {
    const rank = new Map(order.map((id, i) => [id, i]));
    const named = pos.entries.filter((e) => rank.has(e.id)).sort((a, b) => rank.get(a.id) - rank.get(b.id));
    let i = 0;
    pos.entries = pos.entries.map((e) => (rank.has(e.id) ? named[i++] : e));
    note('order', order.join(','));
  }
  return pos;
}

// True when no entry of `before` is missing from `after` and every earlier wording is still held (as text or in prev).
export function verifyNoLoss(before, after) {
  const now = new Map((after?.entries || []).map((e) => [e.id, e]));
  for (const e of before?.entries || []) {
    const n = now.get(e.id);
    if (!n) return false;
    if (n.text !== e.text && !(n.prev || []).includes(e.text)) return false;
    if (e.status !== 'current' && n.status === 'current') return false;
  }
  return true;
}

const oneLine = (text, n = 150) => (text.length > n ? text.slice(0, n - 1).trimEnd() + '…' : text);
const BASIS_NOTE = {
  accepted: ' (suggested by Nora, adopted by the user)',
  proposed: ' (suggested by Nora, not adopted by the user)',
  received: ' (asserted in correspondence received from another party, not established)',
  sent: ' (from an earlier email the user sent, not confirmed as their current position)',
};

// The text the model sees. Current entries in full; withdrawn entries one line each.
export function renderPosition(position) {
  const entries = position?.entries || [];
  if (!entries.length) return '';
  const current = entries.filter(e => e.status === 'current');
  const blocks = [];
  for (const kind of KINDS) {
    const items = current.filter(e => e.kind === kind);
    if (!items.length) continue;
    blocks.push(`${KIND_HEADINGS[kind]}:\n${items.map(e => `- [${e.id}] ${e.text}${BASIS_NOTE[e.basis] || ''}${e.intended ? ` (recorded as unresolved because it was not the user's own: it was put forward as a ${e.intended})` : ''}`).join('\n')}`);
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
The working position is what the user has decided, argued, rejected and left open so far in this conversation. Drafts are written from it and from the user's latest words, never from an earlier draft: a draft is only what a previous reply produced, and it may have lost something that is still the user's position. The user's latest words always override the record.
Keep it up to date in the same reply. When the user's message adds, changes, withdraws or re-ranks something, end the reply with ${POSITION_START}{operations}${POSITION_END} and nothing after it; leave it out when nothing changed. The user does not see it.
Operations (JSON, all keys optional): {"add":[{"kind":"principal|supporting|position|fact|external|private|open","text":"one complete sentence","basis":"user|accepted|proposed|record|received|sent"}],"supersede":[{"id":"p3","by":{"kind":"...","text":"..."}}],"reject":["p4"],"resolve":["p5"],"adopt":[{"id":"p6","kind":"position"}],"reword":[{"id":"p2","text":"..."}],"order":["p2","p1"]}
Basis says where an entry came from. "user": the user said it. "accepted": you suggested it and the user explicitly took it up in their latest message. "proposed": you suggested it and they have not. "record": a project record or document confirms it. "received": another party asserted it in correspondence. "sent": it is from an earlier email the user sent. Only "user" and "accepted" make something the user's argument, position or point for the recipient; a fact also needs "record". Anything else is kept as unresolved, with where it came from. When the user later takes one up, use "adopt". An assertion in a received email is never an established fact until the user or a project record confirms it.
Write each entry as a complete proposition that keeps its qualifications and distinctions exactly as the user drew them: do not reduce a position to a topic label and do not merge two distinct points into one entry. Never remove an entry because it is old or because the latest draft left it out; only the user withdrawing, replacing or rejecting it ends it (supersede or reject). If the user changes which argument leads, add the new principal argument; the old one is replaced automatically.
"private" entries are discussion that stays between you and the user: they never go into correspondence, and nothing makes them external except the user asking for that point to be said, which you record as a new "external" entry. The principal argument, the supporting arguments and the "external" entries are what the user wants said to the recipient; positions and facts inform the correspondence without having to appear in it.`;

export const POSITION_SURFACES = new Set(['project_chat', 'main_chat']);
