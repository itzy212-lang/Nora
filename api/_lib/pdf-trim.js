import { PDFDocument } from 'pdf-lib';

/**
 * 1 Dec 2026: Word always keeps an empty paragraph after a table or a final section, and when that lands at the
 * bottom of a page it becomes a blank last page after conversion to PDF. Drops trailing pages that carry no text
 * and no images (never the first page). Used for letters of appointment and for every PDF made by generate-doc
 * (notices, awards, ...). Returns the same bytes when nothing needs removing, and never throws for the caller to handle:
 * on any problem the original bytes are returned.
 */
export async function trimTrailingBlankPages(pdfBytes) {
  const original = Buffer.from(pdfBytes);
  let task;
  try {
    const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
    const imageOps = new Set([pdfjs.OPS.paintImageXObject, pdfjs.OPS.paintInlineImageXObject, pdfjs.OPS.paintImageMaskXObject, pdfjs.OPS.paintImageXObjectRepeat, pdfjs.OPS.paintJpegXObject].filter((v) => v !== undefined));
    task = pdfjs.getDocument({ data: new Uint8Array(pdfBytes), useSystemFonts: true, disableFontFace: true });
    const doc = await task.promise;
    let keep = doc.numPages;
    while (keep > 1) {
      const page = await doc.getPage(keep);
      const content = await page.getTextContent();
      if (content.items.some((i) => typeof i.str === 'string' && i.str.trim())) break;
      const ops = await page.getOperatorList();
      if (ops.fnArray.some((fn) => imageOps.has(fn))) break;
      keep--;
    }
    if (keep === doc.numPages) return original;
    const pdf = await PDFDocument.load(pdfBytes);
    for (let n = pdf.getPageCount(); n > keep; n--) pdf.removePage(n - 1);
    return Buffer.from(await pdf.save());
  } catch (e) {
    console.warn('[pdf-trim] could not check for blank pages, leaving the PDF as it is:', e?.message || e);
    return original;
  } finally {
    try { await task?.destroy(); } catch {}
  }
}
