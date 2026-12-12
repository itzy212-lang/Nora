import { describe, it, expect } from 'vitest';
import { PDFDocument, degrees } from 'pdf-lib';
import { displayToUser, displaySize, signatureBox, buildEditedPdf, pageCount, imageKind } from '../pdfEdit.js';

// 1x1 transparent PNG
const PNG = Uint8Array.from(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64'));

async function makePdf(n, rotate = 0) {
  const d = await PDFDocument.create();
  for (let i = 0; i < n; i++) { const p = d.addPage([600, 800]); if (rotate) p.setRotation(degrees(rotate)); }
  return d.save();
}

describe('page positions', () => {
  it('maps the displayed corners for every rotation', () => {
    expect(displayToUser(0, 0, 600, 800, 0)).toEqual({ x: 0, y: 800 });          // top-left of an upright page
    expect(displayToUser(1, 1, 600, 800, 0)).toEqual({ x: 600, y: 0 });
    expect(displayToUser(0, 0, 600, 800, 90)).toEqual({ x: 0, y: 0 });
    expect(displayToUser(1, 0, 600, 800, 90)).toEqual({ x: 0, y: 800 });
    expect(displayToUser(0, 0, 600, 800, 180)).toEqual({ x: 600, y: 0 });
    expect(displayToUser(0, 0, 600, 800, 270)).toEqual({ x: 600, y: 800 });
    expect(displaySize(600, 800, 90)).toEqual({ w: 800, h: 600 });
  });
  it('sits the signature baseline on the drawn line, tails below', () => {
    // image twice as wide as tall, baseline 70% down: line at v=0.5, width 0.4 of a 600x800 page
    const b = signatureBox({ u1: 0.5, u2: 0.1, v: 0.5, baseline: 0.7, aspect: 0.5, displayW: 600, displayH: 800 });
    expect(b.u).toBeCloseTo(0.1);
    expect(b.widthPt).toBeCloseTo(240);
    expect(b.heightPt).toBeCloseTo(120);
    // baseline of the image = top + 0.7 * height must equal the line
    expect(b.vTop + 0.7 * b.heightV).toBeCloseTo(0.5);
    // bottom of the image (tails) is below the line
    expect(b.vTop + b.heightV).toBeGreaterThan(0.5);
  });
});

describe('building the edited copy', () => {
  it('removes, reorders and joins pages without touching the source', async () => {
    const a = await makePdf(3); const b = await makePdf(2);
    const before = Buffer.from(a).toString('base64');
    const out = await buildEditedPdf({
      sources: { a, b },
      pages: [{ source: 'a', index: 2 }, { source: 'a', index: 0 }, { source: 'b', index: 1 }],
    });
    expect(await pageCount(out)).toBe(3);
    expect(Buffer.from(a).toString('base64')).toBe(before);
  });
  it('stamps a signature and text, on rotated pages too', async () => {
    for (const rot of [0, 90, 180, 270]) {
      const a = await makePdf(1, rot);
      const out = await buildEditedPdf({
        sources: { a }, pages: [{ source: 'a', index: 0 }],
        marks: [{ page: 0, type: 'signature', u1: 0.2, u2: 0.6, v: 0.8 }, { page: 0, type: 'text', u: 0.2, v: 0.9, text: '12 December 2026', size: 11 }],
        signature: { bytes: PNG, baseline: 0.7 },
      });
      const re = await PDFDocument.load(out);
      expect(re.getPageCount()).toBe(1);
      expect(out.length).toBeGreaterThan(a.length);
    }
  });
  it('recognises image types', () => {
    expect(imageKind(PNG)).toBe('png');
    expect(imageKind(Uint8Array.from([0xff, 0xd8, 1]))).toBe('jpg');
    expect(imageKind(Uint8Array.from([1, 2, 3]))).toBeNull();
  });
});
