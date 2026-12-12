// Editing a copy of a PDF: put your signature on a line you drew, add text such as a date, remove or reorder pages and
// join other PDFs on. Everything works on bytes in memory and produces a NEW file; the original is never touched.
import { PDFDocument, StandardFonts, rgb, degrees } from 'pdf-lib';

/**
 * Positions on a page are kept as fractions of the page AS DISPLAYED (u across from the left, v down from the top),
 * so they do not depend on screen size. This turns a displayed position into PDF page coordinates, allowing for a
 * page whose /Rotate is 0, 90, 180 or 270.
 */
export function displayToUser(u, v, w, h, rotation = 0) {
  const r = ((Math.round(rotation / 90) * 90) % 360 + 360) % 360;
  if (r === 90) return { x: v * w, y: u * h };
  if (r === 180) return { x: (1 - u) * w, y: v * h };
  if (r === 270) return { x: (1 - v) * w, y: (1 - u) * h };
  return { x: u * w, y: (1 - v) * h };
}

/** Size of the page as it is displayed. */
export function displaySize(w, h, rotation = 0) {
  const r = ((Math.round(rotation / 90) * 90) % 360 + 360) % 360;
  return r === 90 || r === 270 ? { w: h, h: w } : { w, h };
}

/** Where a signature image of a given shape goes for a line drawn from u1 to u2 at height v (fractions of the displayed page). */
export function signatureBox({ u1, u2, v, baseline, aspect, displayW, displayH }) {
  const left = Math.min(u1, u2);
  const widthU = Math.max(Math.abs(u2 - u1), 0.02);
  const widthPt = widthU * displayW;
  const heightPt = widthPt * aspect;              // aspect = image height / width
  const heightV = heightPt / displayH;
  return { u: left, vTop: v - baseline * heightV, widthU, heightV, widthPt, heightPt };
}

export function imageKind(bytes) {
  if (bytes[0] === 0x89 && bytes[1] === 0x50) return 'png';
  if (bytes[0] === 0xff && bytes[1] === 0xd8) return 'jpg';
  return null;
}

export function base64ToBytes(b64) {
  const clean = String(b64 || '').replace(/^data:[^,]+,/, '');
  const bin = atob(clean);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function bytesToBase64(bytes) {
  let s = '';
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) s += String.fromCharCode.apply(null, bytes.subarray(i, i + step));
  return btoa(s);
}

/**
 * sources: { [id]: Uint8Array }         the PDFs everything is taken from (the opened one, anything added)
 * pages:   [{ source, index }]          the final page order (a page left out is removed)
 * marks:   [{ page, type:'signature', u1, u2, v } | { page, type:'text', u, v, text, size }]   `page` is the position in `pages`
 * signature: { bytes, baseline, aspect } the saved signature image (baseline 0..1 from its top)
 */
export async function buildEditedPdf({ sources, pages, marks = [], signature = null }) {
  const out = await PDFDocument.create();
  const loaded = {};
  for (const id of Object.keys(sources)) loaded[id] = await PDFDocument.load(sources[id], { ignoreEncryption: true });
  const font = await out.embedFont(StandardFonts.Helvetica);
  let image = null;
  if (signature?.bytes && marks.some(m => m.type === 'signature')) {
    const kind = imageKind(signature.bytes);
    if (kind) image = kind === 'png' ? await out.embedPng(signature.bytes) : await out.embedJpg(signature.bytes);
  }
  for (let i = 0; i < pages.length; i++) {
    const { source, index } = pages[i];
    const [copied] = await out.copyPages(loaded[source], [index]);
    const page = out.addPage(copied);
    const { width: w, height: h } = page.getSize();
    const rot = page.getRotation().angle || 0;
    const disp = displaySize(w, h, rot);
    for (const m of marks.filter(x => x.page === i)) {
      if (m.type === 'signature' && image) {
        const box = signatureBox({ u1: m.u1, u2: m.u2, v: m.v, baseline: signature.baseline, aspect: image.height / image.width, displayW: disp.w, displayH: disp.h });
        // the image's bottom-left corner, as displayed, converted to page coordinates
        const at = displayToUser(box.u, box.vTop + box.heightV, w, h, rot);
        page.drawImage(image, { x: at.x, y: at.y, width: box.widthPt, height: box.heightPt, rotate: degrees(rot) });
      } else if (m.type === 'text' && m.text) {
        const size = m.size || 11;
        const at = displayToUser(m.u, m.v, w, h, rot);
        page.drawText(String(m.text), { x: at.x, y: at.y, size, font, color: rgb(0, 0, 0), rotate: degrees(rot) });
      }
    }
  }
  return out.save();
}

export async function pageCount(bytes) {
  return (await PDFDocument.load(bytes, { ignoreEncryption: true })).getPageCount();
}
