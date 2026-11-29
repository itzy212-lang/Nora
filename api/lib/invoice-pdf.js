// api/lib/invoice-pdf.js
// A plain one-page invoice PDF for a Nora subscription invoice. Seller details come from env so nothing is hard-coded:
//   BILLING_SELLER_NAME (default "TLE Technologies"), BILLING_SELLER_ADDRESS (lines separated by |), BILLING_VAT_NUMBER.
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';

const gbp = p => `£${((p || 0) / 100).toFixed(2)}`;
const date = d => (d ? new Date(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Europe/London' }) : '');

export async function invoicePdf({ invoice, customer, description }) {
  const doc = await PDFDocument.create();
  const page = doc.addPage([595, 842]);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const ink = rgb(0.1, 0.12, 0.16), dim = rgb(0.45, 0.48, 0.55);
  const text = (t, x, y, o = {}) => page.drawText(String(t ?? ''), { x, y, size: o.size || 11, font: o.bold ? bold : font, color: o.dim ? dim : ink });
  const right = (t, xr, y, o = {}) => { const f = o.bold ? bold : font; text(t, xr - f.widthOfTextAtSize(String(t), o.size || 11), y, o); };

  text('INVOICE', 50, 780, { size: 26, bold: true });
  const seller = process.env.BILLING_SELLER_NAME || 'TLE Technologies';
  text(seller, 50, 750, { bold: true });
  let y = 735;
  for (const line of String(process.env.BILLING_SELLER_ADDRESS || '').split('|').filter(Boolean)) { text(line.trim(), 50, y, { dim: true }); y -= 14; }
  if (process.env.BILLING_VAT_NUMBER) text(`VAT no. ${process.env.BILLING_VAT_NUMBER}`, 50, y, { dim: true });

  right(`Invoice ${invoice.number}`, 545, 780, { bold: true });
  right(`Issued ${date(invoice.issued_at)}`, 545, 764, { dim: true });
  right(invoice.status === 'paid' ? `PAID ${date(invoice.paid_at)}` : 'NOT PAID', 545, 748, { bold: true });

  text('Bill to', 50, 660, { dim: true, size: 10 });
  text(customer.company || customer.email, 50, 644, { bold: true });
  if (customer.company && customer.email) text(customer.email, 50, 630, { dim: true });

  page.drawLine({ start: { x: 50, y: 590 }, end: { x: 545, y: 590 }, thickness: 1, color: dim });
  text('Description', 50, 574, { dim: true, size: 10 }); right('Amount', 545, 574, { dim: true, size: 10 });
  text(description, 50, 552); right(gbp(invoice.net_pence), 545, 552);
  page.drawLine({ start: { x: 50, y: 530 }, end: { x: 545, y: 530 }, thickness: 0.5, color: dim });
  text('Subtotal', 350, 510); right(gbp(invoice.net_pence), 545, 510);
  text('VAT (20%)', 350, 492); right(gbp(invoice.vat_pence), 545, 492);
  text('Total', 350, 470, { bold: true }); right(gbp(invoice.gross_pence), 545, 470, { bold: true });
  text('Subscription is billed separately from wallet usage. Wallet top-ups are not invoiced.', 50, 80, { dim: true, size: 9 });
  return Buffer.from(await doc.save());
}
