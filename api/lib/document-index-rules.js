// api/lib/document-index-rules.js
//
// Which project files are worth reading into Nora's project memory, and which are not. Everything here is mechanical and
// free (file name, folder name, and the PDF's own text layer); no AI is involved. Drawings and structural engineers'
// drawings and calculations are left out on purpose: they cost a lot to read and their text (dimensions, labels, sums)
// only clutters Nora's searches.

export const MAX_FILE_BYTES = 25 * 1024 * 1024;
export const MAX_PAGES = 60;
export const MIN_WORDS_PER_PAGE = 120;
export const MAX_NUMERIC_RATIO = 0.3;
export const MAX_TEXT_CHARS = 200000;
export const MAX_CHUNKS = 60;
export const CHUNK_CHARS = 1500;

const DRAWING_WORDS = /\b(drawings?|dwgs?|dxf|elevations?|floor ?plans?|plans?|layouts?|ga|structural|calcs?|calculations?|engineers?|steelwork|foundations?\s+design|temporary works|tw)\b/i;
const READABLE_EXT = new Set(['pdf', 'docx', 'txt']);

export const extOf = (name) => String(name || '').toLowerCase().split('.').pop();

/** Reason a file should not be read, judged from its name and folder alone, or '' when it may be read. */
export function skipByName(name, pathNames = []) {
  const ext = extOf(name);
  if (!READABLE_EXT.has(ext)) return `not a readable file type (.${ext})`;
  if (/^Letter \d{4}-\d{2}-\d{2} - /.test(String(name || ''))) return 'already in project memory (saved from Main Chat)';
  const base = String(name || '').replace(/\.[^.]+$/, '').replace(/[_\-.]+/g, ' ');
  if (DRAWING_WORDS.test(base)) return 'looks like a drawing or structural calculation (file name)';
  for (const seg of pathNames) {
    if (DRAWING_WORDS.test(String(seg || '').replace(/[_\-.]+/g, ' '))) return 'in a drawings or structural folder';
  }
  return '';
}

/** Reason a folder should not be walked at all. */
export const skipFolderByName = (name) => DRAWING_WORDS.test(String(name || '').replace(/[_\-.]+/g, ' '));

/** Reason a PDF should not be indexed, judged from the text layer already extracted. */
export function skipByContent({ text, pages }) {
  const words = (String(text || '').match(/\S+/g) || []).length;
  const p = Math.max(1, pages || 1);
  if (p > MAX_PAGES) return `too long (${p} pages)`;
  if (words / p < MIN_WORDS_PER_PAGE) return 'very little text for its size (drawing or scan)';
  const body = String(text || '');
  const numeric = (body.match(/[0-9=+*\/^<>]/g) || []).length / Math.max(1, body.length);
  if (numeric > MAX_NUMERIC_RATIO) return 'mostly figures (calculation)';
  return '';
}

/** Split text into sections of about CHUNK_CHARS, breaking at a paragraph or sentence where possible. */
export function chunkText(text) {
  const clean = String(text || '').replace(/\r/g, '').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim().slice(0, MAX_TEXT_CHARS);
  const out = [];
  let i = 0;
  while (i < clean.length && out.length < MAX_CHUNKS) {
    let end = Math.min(clean.length, i + CHUNK_CHARS);
    if (end < clean.length) {
      const para = clean.lastIndexOf('\n\n', end);
      const sent = clean.lastIndexOf('. ', end);
      const cut = Math.max(para, sent);
      if (cut > i + CHUNK_CHARS * 0.5) end = cut + 1;
    }
    const piece = clean.slice(i, end).trim();
    if (piece) out.push(piece);
    i = end;
  }
  return out;
}
