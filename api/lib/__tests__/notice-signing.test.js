import { describe, it, expect } from 'vitest';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import { stampNoticeAcknowledgement, locateNoticeMarkers } from '../../_lib/notice-signing.js';

const build = async (withMarkers) => {
  const d = await PDFDocument.create(); const f = await d.embedFont(StandardFonts.Helvetica);
  d.addPage([595, 842]).drawText('Notice', { x: 50, y: 780, size: 12, font: f });
  const p = d.addPage([595, 842]);
  p.drawText('Signature:', { x: 50, y: 640, size: 11, font: f });
  p.drawText('Date:', { x: 50, y: 590, size: 11, font: f });
  if (withMarkers) {
    p.drawText('NOTICE_SIGN_HERE', { x: 140, y: 640, size: 11, font: f, color: rgb(1, 1, 1) });
    p.drawText('NOTICE_DATE_HERE', { x: 140, y: 590, size: 11, font: f, color: rgb(1, 1, 1) });
  }
  return new Uint8Array(await d.save());
};

describe('notice acknowledgement signing', () => {
  it('finds the two white markers on the acknowledgement page and stamps a PDF', async () => {
    const bytes = await build(true);
    const placement = await locateNoticeMarkers(bytes);
    expect(placement.page).toBe(1);
    const out = await stampNoticeAcknowledgement({ pdfBytes: bytes, signerName: 'Sam Smith', signedAt: '2026-12-01T11:35:00Z' });
    expect(out.subarray(0, 5).toString()).toBe('%PDF-');
    expect((await PDFDocument.load(out)).getPageCount()).toBe(2);
  });
  it('returns null for a notice without the markers, so the old behaviour carries on', async () => {
    expect(await stampNoticeAcknowledgement({ pdfBytes: await build(false), signerName: 'x', signedAt: '2026-12-01T11:35:00Z' })).toBeNull();
  });
  it('still finds markers that sit after black words on the same line, or are split across text runs', async () => {
    const d = await PDFDocument.create(); const f = await d.embedFont(StandardFonts.Helvetica);
    const p = d.addPage([595, 842]);
    p.drawText('Signed ', { x: 50, y: 640, size: 11, font: f });
    p.drawText('NOTICE_', { x: 50 + f.widthOfTextAtSize('Signed ', 11), y: 640, size: 11, font: f, color: rgb(1, 1, 1) });
    p.drawText('SIGN_HERE', { x: 50 + f.widthOfTextAtSize('Signed NOTICE_', 11), y: 640, size: 11, font: f, color: rgb(1, 1, 1) });
    p.drawText('Date: NOTICE_DATE_HERE', { x: 50, y: 600, size: 11, font: f });
    const placement = await locateNoticeMarkers(new Uint8Array(await d.save()));
    expect(placement).not.toBeNull();
    expect(placement.signature.x).toBeGreaterThan(50 + f.widthOfTextAtSize('Signed', 11));
    expect(placement.date.x).toBeGreaterThan(50 + f.widthOfTextAtSize('Date:', 11));
  });
});
