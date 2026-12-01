import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import { stampLOASignatures } from './loa-signing.js';

/** Plain white text in the notice template's acknowledgement section. No braces: it is not merged, only found. */
export const NOTICE_SIGN_MARKER = 'NOTICE_SIGN_HERE';
export const NOTICE_DATE_MARKER = 'NOTICE_DATE_HERE';

/**
 * Finds the signature and date markers on every page of the served notice that has both: the acknowledgement pages
 * (a notice pack can hold several, e.g. Section 6, Section 1 and Section 2). Returns [] when the template has none.
 * Word/LibreOffice can split one run of text into several PDF text items ("NOTICE_" + "SIGN_HERE"), so each visual
 * line is joined before searching, and the marker is located by the item that holds its first character.
 */
export async function locateNoticePlacements(pdfBytes, debug = null) {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const task = pdfjs.getDocument({ data: new Uint8Array(pdfBytes), useSystemFonts: true, disableFontFace: true });
  try {
    const doc = await task.promise;
    const found = [];
    for (let pageNumber = 1; pageNumber <= doc.numPages; pageNumber++) {
      const page = await doc.getPage(pageNumber);
      const content = await page.getTextContent();
      const items = content.items.filter((i) => typeof i.str === 'string' && i.str.length && i.transform);
      const lines = [];
      for (const item of items) {
        const y = item.transform[5];
        let line = lines.find((l) => Math.abs(l.y - y) < 3);
        if (!line) { line = { y, items: [] }; lines.push(line); }
        line.items.push(item);
      }
      let placement = null;
      for (const line of lines) {
        line.items.sort((p, q) => p.transform[4] - q.transform[4]);
        let joined = '';
        const owner = [], offs = []; // owner[i] = item holding character i, offs[i] = that character's index inside the item
        for (const it of line.items) { for (let k = 0; k < it.str.length; k++) { owner.push(it); offs.push(k); } joined += it.str; }
        const squashed = joined.replace(/\s+/g, '');
        if (debug && /sign|date|notice_|opt_|surv_/i.test(joined) && debug.lines.length < 30) debug.lines.push(`p${pageNumber}: ${joined.slice(0, 120)}`);
        for (const [marker, key] of [[NOTICE_SIGN_MARKER, 'signature'], [NOTICE_DATE_MARKER, 'date']]) {
          let at = joined.indexOf(marker);
          if (at < 0) {
            // tolerate stray spaces inserted between split runs
            const sq = squashed.indexOf(marker);
            if (sq < 0) continue;
            let seen = 0; at = 0;
            for (let c = 0; c < joined.length; c++) { if (!/\s/.test(joined[c])) { if (seen === sq) { at = c; break; } seen++; } }
          }
          const item = owner[at];
          const x = item.transform[4] + (item.str.length ? item.width * (offs[at] / item.str.length) : 0);
          const y = item.transform[5];
          placement = placement || { page: pageNumber - 1 };
          const width = Math.min(210, page.view[2] - x - 12);
          placement[key] = key === 'signature' ? { x, y: y - 2, width, height: 34 } : { x, y: y - 2, width, height: 18 };
          placement[key + 'Anchor'] = { x, y, width: Math.max(marker.length * 6.5, 100), height: 14 };
        }
      }
      if (placement && placement.signature && placement.date) found.push(placement);
    }
    if (debug) { debug.pages = doc.numPages; debug.acknowledgementPages = found.map((f) => f.page + 1); }
    return found;
  } finally { try { await task.destroy(); } catch {} }
}

/** First acknowledgement page's placement, or null (kept for callers that only need one). */
export async function locateNoticeMarkers(pdfBytes, debug = null) {
  return (await locateNoticePlacements(pdfBytes, debug))[0] || null;
}

/**
 * White markers in the notice template, placed at the END of the last line of each option (so nothing is pushed along):
 * the options the responder did NOT choose get a red line through them.
 */
export const NOTICE_OPTION_MARKERS = {
  NOTICE_OPT_CONSENT_ONLY: 'consent',
  NOTICE_OPT_CONSENT_SOC: 'consent_soc',
  NOTICE_OPT_DISSENT_AGREED: 'dissent_agreed',
  NOTICE_OPT_DISSENT_OWN: 'dissent_own',
};
/**
 * White markers where the appointed surveyor's details are written (only when the owner appointed their own surveyor),
 * and where the responder's own contact details are written (always). Old names are kept working.
 */
export const NOTICE_SURVEYOR_MARKERS = {
  NOTICE_AO_SURVEYOR_NAME: 'name', NOTICE_AO_SURV_NAME: 'name',
  NOTICE_AO_SURVEYOR_FIRM: 'firm', NOTICE_AO_SURV_DETAILS: 'firm',
  NOTICE_AO_SURVEYOR_EMAIL: 'email', NOTICE_AO_SURV_EMAIL: 'email',
  NOTICE_AO_SURVEYOR_PHONE: 'phone', NOTICE_AO_SURV_PHONE: 'phone',
  // Same fields typed without the NOTICE_ prefix (or with the PHONR typo) still work.
  AO_SURVEYOR_NAME: 'name', AO_SURVEYOR_FIRM: 'firm', AO_SURVEYOR_EMAIL: 'email', AO_SURVEYOR_PHONE: 'phone', AO_SURVEYOR_PHONR: 'phone',
};
export const NOTICE_SIGNER_MARKERS = { NOTICE_AO_PHONE: 'phone', NOTICE_AO_EMAIL: 'email', AO_PHONE: 'phone', AO_EMAIL: 'email' };
const ALL_MARKERS = [...Object.keys(NOTICE_OPTION_MARKERS), ...Object.keys(NOTICE_SURVEYOR_MARKERS), ...Object.keys(NOTICE_SIGNER_MARKERS), NOTICE_SIGN_MARKER, NOTICE_DATE_MARKER].sort((x, y) => y.length - x.length);
const MARKER_RE = new RegExp(ALL_MARKERS.join('|'), 'g');

const winAnsi = (v) => String(v ?? '').replace(/[\u2018\u2019]/g, "'").replace(/[\u201C\u201D]/g, '"').replace(/[\u2013\u2014]/g, '-').replace(/[^\x20-\x7E\xA0-\xFF]/g, '?');

async function readLines(page) {
  const content = await page.getTextContent();
  const items = content.items.filter((i) => typeof i.str === 'string' && i.str.length && i.transform);
  const lines = [];
  for (const item of items) {
    const y = item.transform[5];
    let line = lines.find((l) => Math.abs(l.y - y) < 3);
    if (!line) { line = { y, items: [] }; lines.push(line); }
    line.items.push(item);
  }
  for (const line of lines) {
    line.items.sort((p, q) => p.transform[4] - q.transform[4]);
    line.owner = []; line.offs = []; line.joined = '';
    for (const it of line.items) { for (let k = 0; k < it.str.length; k++) { line.owner.push(it); line.offs.push(k); } line.joined += it.str; }
    line.size = Math.max(...line.items.map((i) => Math.hypot(i.transform[2], i.transform[3]) || 10));
  }
  return lines.sort((a, b) => b.y - a.y); // top of page first
}
const markerX = (line, at) => { const it = line.owner[at]; return it.transform[4] + (it.str.length ? it.width * (line.offs[at] / it.str.length) : 0); };
const findMarker = (line, marker) => { const at = line.joined.indexOf(marker); return at < 0 ? null : { at, x: markerX(line, at) }; };
const hasAnyMarker = (text) => { MARKER_RE.lastIndex = 0; return MARKER_RE.test(text); };

/** Red strike-through of the options not chosen, and the appointed surveyor's details written in. Returns null if the notice has neither kind of marker. */
export async function annotateNoticeChoice(pdfBytes, { choice, surveyor, signer, debug = null } = {}) {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const task = pdfjs.getDocument({ data: new Uint8Array(pdfBytes), useSystemFonts: true, disableFontFace: true });
  const strikes = []; // {page, x1, x2, y, size}
  const texts = [];   // {page, x, y, size, text}
  try {
    const doc = await task.promise;
    for (let pageNumber = 1; pageNumber <= doc.numPages; pageNumber++) {
      const page = await doc.getPage(pageNumber);
      const lines = await readLines(page);
      if (debug) for (const l of lines) if (/NOTICE_|OPT_|SURV_/i.test(l.joined) && !/NOTICE_(SIGN|DATE)_HERE/.test(l.joined)) (debug.markerLines = debug.markerLines || []).push(`p${pageNumber}: ${l.joined.slice(0, 140)}`);
      if (choice) {
        for (const [marker, optionChoice] of Object.entries(NOTICE_OPTION_MARKERS)) {
          if (optionChoice === choice) continue;
          const mi = lines.findIndex((l) => findMarker(l, marker));
          if (mi < 0) continue;
          // The option is the run of lines around its marker, stopping at an "Or" line, another marker, or a paragraph gap.
          const gapLimit = lines[mi].size * 1.6;
          const stops = (l) => /^\s*or\s*$/i.test(l.joined.replace(MARKER_RE, '')) || (l !== lines[mi] && /NOTICE_OPT_/.test(l.joined));
          let top = mi, bottom = mi;
          while (top > 0 && !stops(lines[top - 1]) && lines[top - 1].y - lines[top].y <= gapLimit) top--;
          while (bottom < lines.length - 1 && !stops(lines[bottom + 1]) && lines[bottom].y - lines[bottom + 1].y <= gapLimit) bottom++;
          for (let i = top; i <= bottom; i++) {
            const l = lines[i];
            MARKER_RE.lastIndex = 0;
            const first = l.joined.search(MARKER_RE);
            const mk = first;
            const visible = mk >= 0 ? l.joined.slice(0, mk) : l.joined;
            if (!visible.trim()) continue;
            const x1 = l.items[0].transform[4];
            const x2 = mk >= 0 ? markerX(l, mk) : Math.max(...l.items.map((it) => it.transform[4] + it.width));
            if (x2 - x1 > 4) strikes.push({ page: pageNumber - 1, x1, x2, y: l.y + l.size * 0.32, size: l.size });
          }
          if (debug) (debug.struck = debug.struck || []).push(optionChoice);
        }
      }
      const fill = (markerMap, data, combineNameFirm) => {
        for (const l of lines) {
          const matches = [...l.joined.matchAll(MARKER_RE)].map((m) => ({ marker: m[0], at: m.index })).filter((m) => markerMap[m.marker]);
          const nameMatch = matches.find((m) => markerMap[m.marker] === 'name');
          const firmMatch = matches.find((m) => markerMap[m.marker] === 'firm');
          for (const match of matches) {
            const field = markerMap[match.marker];
            if (combineNameFirm && field === 'firm' && nameMatch) continue; // written together with the name
            let value = String(data[field] || '').trim();
            let endAt = match.at + match.marker.length;
            if (combineNameFirm && field === 'name' && firmMatch) {
              value = [value, String(data.firm || '').trim()].filter(Boolean).join(', ');
              endAt = firmMatch.at + firmMatch.marker.length;
            }
            if (!value) continue;
            // next visible character after the marker(s) = where this text must stop
            const masked = l.joined.replace(MARKER_RE, (t) => ' '.repeat(t.length));
            let nextAt = -1;
            for (let c = endAt; c < masked.length; c++) if (masked[c].trim()) { nextAt = c; break; }
            const x = markerX(l, match.at);
            const limit = nextAt >= 0 ? markerX(l, nextAt) - 3 : page.view[2] - 28;
            texts.push({ page: pageNumber - 1, x, y: l.y + 1, size: Math.min(l.size, 11), maxWidth: Math.max(limit - x, 20), text: winAnsi(value) });
          }
        }
      };
      // Markers are tiny (e.g. 5pt) so they do not push a line down; the text is written at the line's own size and
      // shrunk (down to 6pt) to fit before the next visible word on the line or the right margin.
      if (choice === 'dissent_own' && surveyor?.name) {
        fill(NOTICE_SURVEYOR_MARKERS, { name: surveyor.name, firm: [surveyor.firm, surveyor.address].map((v) => String(v || '').trim()).filter(Boolean).join(', '), email: surveyor.email, phone: surveyor.phone }, true);
      }
      if (signer) fill(NOTICE_SIGNER_MARKERS, signer, false);
    }
  } finally { try { await task.destroy(); } catch {} }
  if (!strikes.length && !texts.length) return null;
  const pdf = await PDFDocument.load(pdfBytes);
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  for (const t of texts) {
    const page = pdf.getPage(t.page);
    let size = t.size;
    while (size > 7 && font.widthOfTextAtSize(t.text, size) > t.maxWidth) size -= 0.5;
    if (font.widthOfTextAtSize(t.text, size) <= t.maxWidth) {
      page.drawText(t.text, { x: t.x, y: t.y, size, font, color: rgb(0, 0, 0) });
      continue;
    }
    // Too long for one line even at 7pt: two short lines at 7pt, still inside this line's height so nothing below is touched.
    const words = t.text.split(' '); let first = '';
    while (words.length && font.widthOfTextAtSize((first ? first + ' ' : '') + words[0], 7) <= t.maxWidth) first += (first ? ' ' : '') + words.shift();
    const rest = words.join(' ');
    let s2 = 7; while (s2 > 5.5 && font.widthOfTextAtSize(rest, s2) > t.maxWidth) s2 -= 0.5;
    page.drawText(first || rest, { x: t.x, y: t.y + 4, size: 7, font, color: rgb(0, 0, 0) });
    if (first && rest) page.drawText(rest, { x: t.x, y: t.y - 3.5, size: s2, font, color: rgb(0, 0, 0) });
  }
  for (const k of strikes) pdf.getPage(k.page).drawLine({ start: { x: k.x1, y: k.y }, end: { x: k.x2, y: k.y }, thickness: 1.3, color: rgb(0.82, 0.05, 0.05) });
  return Buffer.from(await pdf.save());
}

const ukDate = (value) => new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(value));

/**
 * The served notice with the responder's signature and date placed on its acknowledgement page, in the same script
 * font as the letter of appointment. Returns null (and the caller carries on as before) when the notice has no markers.
 */
export async function stampNoticeAcknowledgement({ pdfBytes, signerName, signedAt, debug = null, choice = null, surveyor = null, signer = null }) {
  const placements = await locateNoticePlacements(pdfBytes, debug);
  if (!placements.length) return null;
  const signatures = placements.map((_, i) => ({ position: i + 1, signature: signerName, signedDate: ukDate(signedAt), verifiedAt: signedAt }));
  const map = Object.fromEntries(placements.map((pl, i) => [i + 1, pl]));
  let out = await stampLOASignatures(pdfBytes, signatures, map);
  try { out = (await annotateNoticeChoice(out, { choice, surveyor, signer, debug })) || out; }
  catch (e) { if (debug) debug.annotateError = String(e?.message || e).slice(0, 200); }
  // Only the acknowledgement page(s) go back to the owner; the notice's own pages are theirs already.
  try {
    const src = await PDFDocument.load(out);
    const keep = placements.map((pl) => pl.page);
    if (keep.length < src.getPageCount()) {
      const dst = await PDFDocument.create();
      for (const page of await dst.copyPages(src, keep)) dst.addPage(page);
      out = Buffer.from(await dst.save());
    }
  } catch (e) { if (debug) debug.extractError = String(e?.message || e).slice(0, 200); }
  return out;
}
