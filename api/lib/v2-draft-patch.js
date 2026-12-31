// api/lib/v2-draft-patch.js
//
// Deterministic protection for amendments, inside the single model call (30 Dec 2026).
//
// The current draft is shown to the model with its paragraphs numbered. For a change to part of the draft the model replies
// with a PATCH: the numbered paragraphs it replaces, deletes or inserts beside, with the new text. This module applies the
// patch. Every paragraph the patch does not name is kept byte for byte, with its original separators, because it is copied
// from the stored draft and never passes through the model. A consequential change is allowed: the model names every
// paragraph its change needs, and only those change. No model call is made here and nothing here reads what the text means.
// A patch that cannot be applied exactly is rejected (returns null); the caller then falls back to the existing
// guaranteed-draft repair, which asks for a complete draft.

export const PATCH_START = '<<<PATCH>>>';
export const PATCH_END = '<<<END_PATCH>>>';

function segments(draft) { return String(draft || '').split(/(\r?\n(?:[ \t]*\r?\n)+)/); }
export function draftParagraphs(draft) { return segments(draft).filter((_, i) => i % 2 === 0); }

export function numberedDraft(draft) {
  return draftParagraphs(draft).map((p, i) => `[${i}] ${p}`).join('\n\n');
}

const OP = /^@@\s*(replace|insert_after|insert_before|delete)\s+(\d+)(?:\s*-\s*(\d+))?\s*$/;

// Takes the patch block out of a reply. Returns { reply (block removed), ops|null, found }.
export function splitPatch(replyText) {
  const text = String(replyText || '');
  const start = text.indexOf(PATCH_START);
  if (start < 0) return { reply: text, ops: null, found: false, before: text, after: '' };
  const end = text.indexOf(PATCH_END, start);
  const inner = text.slice(start + PATCH_START.length, end < 0 ? undefined : end);
  const before = text.slice(0, start);
  const after = end < 0 ? '' : text.slice(end + PATCH_END.length);
  const ops = []; let cur = null; let bad = end < 0;
  for (const line of inner.split(/\r?\n/)) {
    const m = line.match(OP);
    if (m) { cur = { kind: m[1], start: Number(m[2]), end: m[3] === undefined ? Number(m[2]) : Number(m[3]), text: [] }; ops.push(cur); continue; }
    if (cur) cur.text.push(line);
    else if (line.trim()) bad = true; // text before the first operation line
  }
  for (const o of ops) o.text = o.text.join('\n').replace(/^\s*\n/, '').replace(/\s+$/, '');
  return { reply: (before + after).replace(/\n{3,}/g, '\n\n').trim(), ops: bad || !ops.length ? null : ops, found: true, before, after };
}

function valid(count, ops) {
  if (!count || !Array.isArray(ops) || !ops.length || ops.length > count * 3 + 2) return false;
  const replaced = []; const boundaries = new Set();
  for (const o of ops) {
    if (!Number.isInteger(o.start) || !Number.isInteger(o.end) || o.start < 0 || o.end >= count || o.start > o.end) return false;
    if (o.kind === 'delete' || o.kind === 'replace') {
      if (o.kind === 'replace' && !o.text) return false;
      if (o.kind === 'delete' && o.text) return false;
      if (replaced.some((r) => o.start <= r.end && r.start <= o.end)) return false;
      replaced.push(o);
    } else {
      if (!o.text || o.start !== o.end) return false;
      const b = o.kind === 'insert_before' ? o.start : o.end + 1;
      if (boundaries.has(`${o.kind}${b}`)) return false;
      boundaries.add(`${o.kind}${b}`);
    }
  }
  // an insertion may not sit inside a replaced or deleted range
  for (const o of ops) {
    if (o.kind !== 'insert_after' && o.kind !== 'insert_before') continue;
    const at = o.start;
    if (replaced.some((r) => at >= r.start && at <= r.end)) return false;
  }
  return true;
}

// Returns the new draft text, or null if the patch cannot be applied exactly.
export function applyPatch(draft, ops) {
  if (!String(draft || '').trim()) return null;
  const seg = segments(draft);
  const paras = seg.filter((_, i) => i % 2 === 0);
  if (!valid(paras.length, ops)) return null;
  const before = new Map(); const after = new Map(); const repl = new Map();
  for (const o of ops) {
    if (o.kind === 'insert_before') before.set(o.start, [...(before.get(o.start) || []), o.text]);
    else if (o.kind === 'insert_after') after.set(o.start, [...(after.get(o.start) || []), o.text]);
    else repl.set(o.start, o);
  }
  const out = [];
  for (let i = 0; i < paras.length;) {
    for (const t of before.get(i) || []) out.push({ text: t });
    const r = repl.get(i);
    if (r) {
      if (r.kind === 'replace') out.push({ text: r.text });
      for (let k = r.start; k <= r.end; k++) for (const t of after.get(k) || []) out.push({ text: t });
      i = r.end + 1;
    } else {
      out.push({ text: paras[i], index: i });
      for (const t of after.get(i) || []) out.push({ text: t });
      i++;
    }
  }
  if (!out.length) return null;
  return out.map((p, i) => {
    if (!i) return p.text;
    const prev = out[i - 1];
    const sep = Number.isInteger(prev.index) && p.index === prev.index + 1 ? seg[prev.index * 2 + 1] : '\n\n';
    return sep + p.text;
  }).join('');
}
