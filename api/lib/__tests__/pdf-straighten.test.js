import { describe, it, expect } from 'vitest';
import { PDFDocument, degrees } from 'pdf-lib';
import { straightenPdf } from '../pdf-straighten.js';

async function sample(rotations) {
  const d = await PDFDocument.create();
  rotations.forEach((r, i) => { const p = d.addPage([300 + i, 500 + i]); p.drawText(`page ${i}`, { x: 20, y: 400 }); if (r) p.setRotation(degrees(r)); });
  return d.save();
}
describe('straightenPdf', () => {
  it('leaves an unrotated PDF alone', async () => {
    const bytes = await sample([0, 0]);
    const r = await straightenPdf(bytes);
    expect(r.changed).toBe(0);
    expect(r.bytes).toBe(bytes);
  });
  it('removes the rotation flag, keeps page count and turns the page size to match what was displayed', async () => {
    const r = await straightenPdf(await sample([0, 270, 90, 180]));
    expect(r.changed).toBe(3);
    const out = await PDFDocument.load(r.bytes);
    expect(out.getPageCount()).toBe(4);
    out.getPages().forEach(p => expect(p.getRotation().angle).toBe(0));
    const sizes = out.getPages().map(p => [Math.round(p.getWidth()), Math.round(p.getHeight())]);
    expect(sizes).toEqual([[300, 500], [501, 301], [502, 302], [303, 503]]);
  });
});
