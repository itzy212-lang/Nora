/**
 * latestMessage.js — the newest message in an email, without the earlier thread quoted underneath it.
 * Works on HTML (Outlook, Gmail, Apple Mail markers) and on plain text ("On … wrote:", "From: … Sent:", "-----Original Message-----").
 * If no marker is found, or cutting would leave nothing, the whole body is returned unchanged.
 */
const HTML_MARKERS = [
  /<div[^>]+id=["']?(?:divRplyFwdMsg|appendonsend)["']?/i,   // Outlook
  /<div[^>]+class=["'][^"']*gmail_quote/i,                    // Gmail
  /<blockquote[^>]+type=["']?cite/i,                          // Apple Mail
  /<blockquote/i,
  /<hr[^>]*>\s*<(?:div|p)[^>]*>\s*<(?:b|strong)>\s*From:/i,
];
const TEXT_MARKERS = [
  /-{2,}\s*Original Message\s*-{2,}/i,
  /_{10,}\s*(?:\r?\n)+\s*From:/i,
  /(?:^|\n)\s*On .{5,200}? wrote:\s*(?:\n|$)/i,
  /(?:^|\n)\s*From:\s.{0,200}(?:\r?\n|\s)+(?:Sent|Date):\s/i,
];

export function latestMessage(body) {
  const src = String(body || '');
  let cut = -1;
  for (const re of HTML_MARKERS) { const m = re.exec(src); if (m && (cut === -1 || m.index < cut)) cut = m.index; }
  let out = cut > 0 ? src.slice(0, cut) : src;
  if (cut === -1 || out.replace(/<[^>]+>/g, '').trim().length < 3) out = src;
  return out;
}

/** Same idea for text that is already plain (after HTML has been stripped to text). */
export function latestMessageText(text) {
  const src = String(text || '');
  let cut = -1;
  for (const re of TEXT_MARKERS) { const m = re.exec(src); if (m && (cut === -1 || m.index < cut)) cut = m.index; }
  const out = cut > 0 ? src.slice(0, cut).trim() : src;
  return out.length < 1 ? src : out;
}
