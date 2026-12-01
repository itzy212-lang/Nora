import { stampLOASignatures } from './loa-signing.js';

/** Plain white text in the notice template's acknowledgement section. No braces: it is not merged, only found. */
export const NOTICE_SIGN_MARKER = 'NOTICE_SIGN_HERE';
export const NOTICE_DATE_MARKER = 'NOTICE_DATE_HERE';

/**
 * Finds the two markers in the served notice PDF. Returns null when the template does not carry them.
 * Word/LibreOffice can split one run of text into several PDF text items ("NOTICE_" + "SIGN_HERE"), so each visual
 * line is joined before searching, and the marker is located by the item that holds its first character.
 */
export async function locateNoticeMarkers(pdfBytes, debug = null) {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const task = pdfjs.getDocument({ data: new Uint8Array(pdfBytes), useSystemFonts: true, disableFontFace: true });
  try {
    const doc = await task.promise;
    let placement = null;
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
      for (const line of lines) {
        line.items.sort((p, q) => p.transform[4] - q.transform[4]);
        let joined = '';
        const owner = [], offs = []; // owner[i] = item holding character i, offs[i] = that character's index inside the item
        for (const it of line.items) { for (let k = 0; k < it.str.length; k++) { owner.push(it); offs.push(k); } joined += it.str; }
        const squashed = joined.replace(/\s+/g, '');
        if (debug && /sign|date/i.test(joined) && debug.lines.length < 12) debug.lines.push(`p${pageNumber}: ${joined.slice(0, 120)}`);
        for (const [marker, key] of [[NOTICE_SIGN_MARKER, 'signature'], [NOTICE_DATE_MARKER, 'date']]) {
          let at = joined.indexOf(marker);
          if (at < 0) {
            // tolerate stray spaces inserted between split runs
            const sq = squashed.indexOf(marker);
            if (sq < 0) continue;
            let seen = 0; at = 0;
            for (let c = 0; c < joined.length; c++) { if (!/\s/.test(joined[c])) { if (seen === sq) { at = c; break; } seen++; } }
          }
          if (placement && placement.page !== pageNumber - 1) continue; // both markers must share one page; the first page that has one wins
          const item = owner[at];
          const x = item.transform[4] + (item.str.length ? item.width * (offs[at] / item.str.length) : 0);
          const y = item.transform[5];
          placement = placement || { page: pageNumber - 1 };
          const width = Math.min(210, page.view[2] - x - 12);
          placement[key] = key === 'signature' ? { x, y: y - 2, width, height: 34 } : { x, y: y - 2, width, height: 18 };
          placement[key + 'Anchor'] = { x, y, width: Math.max(marker.length * 6.5, 100), height: 14 };
        }
      }
    }
    if (debug) debug.pages = doc.numPages;
    return placement && placement.signature && placement.date ? placement : null;
  } finally { try { await task.destroy(); } catch {} }
}

const ukDate = (value) => new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(value));

/**
 * The served notice with the responder's signature and date placed on its acknowledgement page, in the same script
 * font as the letter of appointment. Returns null (and the caller carries on as before) when the notice has no markers.
 */
export async function stampNoticeAcknowledgement({ pdfBytes, signerName, signedAt, debug = null }) {
  const placement = await locateNoticeMarkers(pdfBytes, debug);
  if (!placement) return null;
  return stampLOASignatures(pdfBytes, [{ position: 1, signature: signerName, signedDate: ukDate(signedAt), verifiedAt: signedAt }], { 1: placement });
}
