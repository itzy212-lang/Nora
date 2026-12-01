import { stampLOASignatures } from './loa-signing.js';

/** Plain white text in the notice template's acknowledgement section. No braces: it is not merged, only found. */
export const NOTICE_SIGN_MARKER = 'NOTICE_SIGN_HERE';
export const NOTICE_DATE_MARKER = 'NOTICE_DATE_HERE';

/** Finds the two markers in the served notice PDF. Returns null when the template does not carry them. */
export async function locateNoticeMarkers(pdfBytes) {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const task = pdfjs.getDocument({ data: new Uint8Array(pdfBytes), useSystemFonts: true, disableFontFace: true });
  try {
    const doc = await task.promise;
    let placement = null;
    for (let pageNumber = 1; pageNumber <= doc.numPages; pageNumber++) {
      const page = await doc.getPage(pageNumber);
      const content = await page.getTextContent();
      for (const item of content.items) {
        if (typeof item.str !== 'string') continue;
        const key = item.str.includes(NOTICE_SIGN_MARKER) ? 'signature' : item.str.includes(NOTICE_DATE_MARKER) ? 'date' : null;
        if (!key) continue;
        if (placement && placement.page !== pageNumber - 1) continue; // both markers must share one page; the first page that has one wins
        const x = item.transform[4], y = item.transform[5];
        placement = placement || { page: pageNumber - 1 };
        placement[key] = key === 'signature'
          ? { x, y: y - 2, width: Math.min(210, page.view[2] - x - 12), height: 34 }
          : { x, y: y - 2, width: Math.min(210, page.view[2] - x - 12), height: 18 };
        placement[key + 'Anchor'] = { x, y, width: Math.max(item.width, 100), height: 14 };
      }
    }
    return placement && placement.signature && placement.date ? placement : null;
  } finally { try { await task.destroy(); } catch {} }
}

const ukDate = (value) => new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(value));

/**
 * The served notice with the responder's signature and date placed on its acknowledgement page, in the same script
 * font as the letter of appointment. Returns null (and the caller carries on as before) when the notice has no markers.
 */
export async function stampNoticeAcknowledgement({ pdfBytes, signerName, signedAt }) {
  const placement = await locateNoticeMarkers(pdfBytes);
  if (!placement) return null;
  return stampLOASignatures(pdfBytes, [{ position: 1, signature: signerName, signedDate: ukDate(signedAt), verifiedAt: signedAt }], { 1: placement });
}
