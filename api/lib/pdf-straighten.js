// api/lib/pdf-straighten.js
//
// Some PDFs (a phone scan, a landscape plan, a photo of a page) mark a page as "rotated" (/Rotate 90, 180 or 270)
// instead of being drawn the right way up. The print service for tracked letters refuses those pages ("rotated at 270
// degrees"). This bakes the rotation into the page itself so it looks exactly the same but carries no /Rotate flag.
// Pages that are not rotated are left exactly as they are, and if nothing is rotated the original bytes are returned.
import { PDFDocument, degrees } from 'pdf-lib';

/** @returns {Promise<{ bytes: Uint8Array, changed: number }>} changed = how many pages were straightened */
export async function straightenPdf(input) {
  const src = await PDFDocument.load(input, { ignoreEncryption: true });
  const pages = src.getPages();
  const turned = pages.map(p => (((p.getRotation().angle || 0) % 360) + 360) % 360);
  const changed = turned.filter(a => a !== 0).length;
  if (!changed) return { bytes: input instanceof Uint8Array ? input : new Uint8Array(input), changed: 0 };

  const out = await PDFDocument.create();
  for (let i = 0; i < pages.length; i++) {
    const r = turned[i];
    if (r === 0) { const [copy] = await out.copyPages(src, [i]); out.addPage(copy); continue; }
    const embedded = await out.embedPage(pages[i]);
    const w = embedded.width, h = embedded.height;
    const swap = r === 90 || r === 270;
    const page = out.addPage(swap ? [h, w] : [w, h]);
    // The page is displayed turned clockwise by r, so draw it turned back the other way and move it into view.
    if (r === 90) page.drawPage(embedded, { x: 0, y: w, rotate: degrees(-90) });
    else if (r === 180) page.drawPage(embedded, { x: w, y: h, rotate: degrees(180) });
    else page.drawPage(embedded, { x: h, y: 0, rotate: degrees(90) });
  }
  return { bytes: await out.save(), changed };
}
