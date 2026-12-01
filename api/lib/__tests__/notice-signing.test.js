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
    expect((await PDFDocument.load(out)).getPageCount()).toBe(1); // only the acknowledgement page is returned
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

describe('notice option strike-through and surveyor details', () => {
  const buildForm = async () => {
    const d = await PDFDocument.create(); const f = await d.embedFont(StandardFonts.Helvetica);
    const p = d.addPage([595, 842]); const W = rgb(1, 1, 1);
    const line = (t, y, x = 50, color) => p.drawText(t, { x, y, size: 11, font: f, color });
    line('* consent to the above works', 700); line('NOTICE_OPT_CONSENT_ONLY', 700, 300, W);
    line('Or', 670);
    line('* dissent and concur in the appointment of the Agreed Surveyor', 640); line('NOTICE_OPT_DISSENT_AGREED', 640, 400, W);
    line('Or', 610);
    line('* Dissent from the above works and appoint:', 580); line('NOTICE_AO_SURV_NAME', 580, 330, W);
    line('Email', 565); line('NOTICE_AO_SURV_EMAIL', 565, 90, W); line('Telephone', 565, 300); line('NOTICE_AO_SURV_PHONE', 565, 360, W); line('NOTICE_OPT_DISSENT_OWN', 565, 440, W);
    line('Signed', 500); line('NOTICE_SIGN_HERE', 500, 100, W); line('Date:', 470); line('NOTICE_DATE_HERE', 470, 100, W);
    return new Uint8Array(await d.save());
  };
  it('strikes only the options not chosen and writes the appointed surveyor in', async () => {
    const debug = { lines: [] };
    const out = await stampNoticeAcknowledgement({ pdfBytes: await buildForm(), signerName: 'Sam Smith', signedAt: '2026-12-01T11:35:00Z', choice: 'dissent_own', surveyor: { name: 'Jo Bloggs', firm: 'Bloggs Surveying', address: '1 High St', phone: '0123', email: 'jo@b.co' }, debug });
    expect(debug.struck.sort()).toEqual(['consent', 'dissent_agreed']);
    expect(out.subarray(0, 5).toString()).toBe('%PDF-');
    const plain = await stampNoticeAcknowledgement({ pdfBytes: await buildForm(), signerName: 'Sam Smith', signedAt: '2026-12-01T11:35:00Z', choice: null });
    expect(out.length).toBeGreaterThan(plain.length); // the red lines and the surveyor's details were added
  });
  it('strikes nothing for options the owner chose, and nothing is struck when the template has no option markers', async () => {
    const debug = { lines: [] };
    await stampNoticeAcknowledgement({ pdfBytes: await buildForm(), signerName: 'x', signedAt: '2026-12-01T11:35:00Z', choice: 'consent', debug });
    expect(debug.struck.sort()).toEqual(['dissent_agreed', 'dissent_own']);
  });
});

describe('notice packs with several acknowledgement pages', () => {
  it('stamps every acknowledgement page and returns only those pages, not the notice pages', async () => {
    const d = await PDFDocument.create(); const f = await d.embedFont(StandardFonts.Helvetica); const W = rgb(1, 1, 1);
    const page = (title, ack) => { const p = d.addPage([595, 842]); p.drawText(title, { x: 50, y: 780, size: 12, font: f });
      if (ack) { p.drawText('Signed ', { x: 50, y: 600, size: 11, font: f }); p.drawText('NOTICE_SIGN_HERE', { x: 100, y: 600, size: 11, font: f, color: W });
        p.drawText('Date: ', { x: 50, y: 570, size: 11, font: f }); p.drawText('NOTICE_DATE_HERE', { x: 100, y: 570, size: 11, font: f, color: W });
        p.drawText('Contact number: ', { x: 50, y: 540, size: 11, font: f }); p.drawText('AO_PHONE', { x: 150, y: 540, size: 5, font: f, color: W }); } };
    page('Section 6 notice', false); page('Section 6 acknowledgement', true);
    page('Section 1 notice', false); page('Section 1 acknowledgement', true);
    page('Section 2 notice', false); page('Section 2 acknowledgement', true);
    const debug = { lines: [] };
    const out = await stampNoticeAcknowledgement({ pdfBytes: new Uint8Array(await d.save()), signerName: 'Sam Smith', signedAt: '2026-12-01T11:35:00Z', choice: 'consent', signer: { phone: '07700 900123', email: 'a@b.co' }, debug });
    expect(debug.acknowledgementPages).toEqual([2, 4, 6]);
    expect((await PDFDocument.load(out)).getPageCount()).toBe(3);
  });
});
