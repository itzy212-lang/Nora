// Reading a whole email for project memory, however long it is.
//
// 20 Dec 2026: the memory extraction used to read only the first 6,000-6,500 characters of an email, so anything after
// that was never read and no fact from it was stored (about 1 in 5 linked emails over 90 days were longer than that).
// Now the whole text is split into parts at paragraph or line breaks, every part is read, and the facts are joined.
// A part that fails stops the whole job (so it is retried) instead of quietly saving a partial result.

const ENTITIES = { '&nbsp;': ' ', '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'", '&apos;': "'", '&rsquo;': "'", '&lsquo;': "'", '&ldquo;': '"', '&rdquo;': '"', '&pound;': '£' };

/** Readable text from an email body: removes style, script and head blocks, tags and common entities. */
export function plainEmailText(body) {
  let t = String(body || '');
  t = t.replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(style|script|head)\b[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<\/(p|div|tr|li|h[1-6])>|<br\s*\/?>/gi, '\n')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&[a-z#0-9]+;/gi, (m) => ENTITIES[m.toLowerCase()] ?? ' ')
    .replace(/[ \t\r\f\v]+/g, ' ')
    .replace(/ ?\n ?/g, '\n')
    .replace(/\n{3,}/g, '\n\n');
  return t.trim();
}

/** Splits text into parts of at most `size` characters, breaking at a paragraph, line or sentence end where possible. Nothing is dropped. */
export function chunkText(text, size = 6000) {
  const s = String(text || '');
  if (s.length <= size) return s ? [s] : [];
  const parts = [];
  let i = 0;
  while (i < s.length) {
    let end = Math.min(i + size, s.length);
    if (end < s.length) {
      const window = s.slice(i, end);
      const floor = Math.floor(size * 0.6);
      const cut = Math.max(window.lastIndexOf('\n\n'), window.lastIndexOf('\n'), window.lastIndexOf('. '));
      if (cut >= floor) end = i + cut + 1;
    }
    parts.push(s.slice(i, end).trim());
    i = end;
  }
  return parts.filter(Boolean);
}

/**
 * Reads every part of the email and returns the facts, with exact repeats removed.
 * buildPrompt(partText, partNumber, totalParts) -> prompt string
 * callModel(prompt) -> the model's text answer (a JSON array of strings)
 */
export async function extractEmailFacts({ text, buildPrompt, callModel, chunkSize = 6000, parallel = 4 }) {
  const parts = chunkText(text, chunkSize);
  const results = new Array(parts.length);
  for (let start = 0; start < parts.length; start += parallel) {
    const batch = parts.slice(start, start + parallel).map(async (part, k) => {
      const idx = start + k;
      const raw = String((await callModel(buildPrompt(part, idx + 1, parts.length))) || '[]').replace(/```json|```/g, '').trim();
      const facts = JSON.parse(raw);
      if (!Array.isArray(facts) || facts.some((f) => typeof f !== 'string')) throw new Error('Invalid extraction format');
      results[idx] = facts;
    });
    await Promise.all(batch);
  }
  const seen = new Set();
  const out = [];
  for (const f of results.flat()) {
    const key = f.trim().toLowerCase();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(f.trim());
  }
  return { facts: out, parts: parts.length };
}
