// api/lib/v2-draft-versions.js
//
// The versions of the working draft in one conversation (30 Dec 2026). Earlier draft bodies are not kept in the
// conversation turns, so they would be lost; they are kept here instead, and the model is given the wording that is in
// earlier versions but no longer in the current draft, once each, with the versions it appeared in. That is what lets
// Nora restore earlier wording, compare versions or recover something removed, without every old draft sitting in context.
//
// Mechanical only: paragraphs are matched by their exact words (whitespace-normalised). Nothing here reads what a
// paragraph means. Stored in ai_sessions.metadata.draft_versions.

import { draftParagraphs } from './v2-draft-patch.js';

const MAX_VERSIONS = 30;
const norm = (p) => p.replace(/\s+/g, ' ').trim();

export function addVersion(versions, text, at = new Date().toISOString()) {
  const list = Array.isArray(versions) ? versions.map((v) => ({ ...v })) : [];
  const t = String(text || '').trim();
  if (!t) return list;
  if (list.length && norm(list[list.length - 1].text) === norm(t)) return list;
  const v = (list.length ? list[list.length - 1].v : 0) + 1;
  list.push({ v, at, text: t });
  return list.slice(-MAX_VERSIONS);
}

// Wording in earlier versions that is not in the current draft. Newest first. Capped by size, oldest dropped first.
export function earlierWordingBlock(versions, currentDraft, { maxChars = 20000 } = {}) {
  const list = Array.isArray(versions) ? versions : [];
  if (list.length < 2) return '';
  const current = new Set(draftParagraphs(currentDraft).map(norm).filter(Boolean));
  const pool = new Map(); // normalised paragraph -> { text, vs:Set, last }
  for (const ver of list) {
    for (const raw of draftParagraphs(ver.text)) {
      const key = norm(raw); if (!key || current.has(key)) continue;
      const e = pool.get(key) || { text: raw.trim(), vs: new Set(), last: 0 };
      e.vs.add(ver.v); e.last = Math.max(e.last, ver.v); pool.set(key, e);
    }
  }
  if (!pool.size) return '';
  const range = (set) => { const a = [...set].sort((x, y) => x - y); const out = []; let s = a[0], p = a[0]; for (let i = 1; i <= a.length; i++) { if (a[i] === p + 1) { p = a[i]; continue; } out.push(s === p ? `v${s}` : `v${s}–v${p}`); s = a[i]; p = a[i]; } return out.join(', '); };
  const entries = [...pool.values()].sort((a, b) => b.last - a.last);
  const lines = []; let size = 0; let omitted = 0;
  for (const e of entries) { const line = `[${range(e.vs)}] ${e.text}`; if (size + line.length > maxChars) { omitted++; continue; } lines.push(line); size += line.length; }
  const cur = list[list.length - 1];
  const index = list.map((v) => `v${v.v} ${String(v.at).slice(11, 16)}`).join(', ');
  return `EARLIER WORDING OF THIS DRAFT (reference only. Use it if I ask you to restore, compare or recover earlier wording. It is never a source of positions.)\nVersions so far: ${index}. The current draft is v${cur.v}.\nParagraphs that were in earlier versions but are not in the current draft, newest first, with the versions they appeared in:\n${lines.join('\n\n')}${omitted ? `\n\n(${omitted} older paragraphs omitted for length.)` : ''}`;
}

// A conversation that began before versions were kept: build them from the drafts already saved in it (marked drafts in
// Nora's own messages, oldest first). `messages` is [{ role, content, created_at? }].
export function versionsFromMessages(messages) {
  let out = [];
  for (const m of Array.isArray(messages) ? messages : []) {
    if (!m || m.role !== 'assistant' || typeof m.content !== 'string') continue;
    const found = m.content.match(/<<<DRAFT>>>([\s\S]*?)<<<END_DRAFT>>>/);
    if (found && found[1].trim()) out = addVersion(out, found[1], m.created_at ? new Date(m.created_at).toISOString() : undefined);
  }
  return out;
}
