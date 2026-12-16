import PDFDocument from 'pdfkit';
import type { InvoiceDoc } from './invoices.service.js';

/**
 * A4 invoice PDFs with pdfkit (no headless browser needed). Built-in Helvetica has no ₹ glyph,
 * so amounts print as "INR 1,20,000.00" (also the GST-preferred currency notation).
 */
const inr = (minor: number) =>
  `INR ${new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(minor / 100)}`;
const date = (d: Date) => new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', year: 'numeric' }).format(d);

function toBuffer(doc: PDFKit.PDFDocument): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    doc.on('data', (c: Buffer) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
    doc.end();
  });
}

export async function renderInvoicePdf(number: string, issuedAt: Date, d: InvoiceDoc): Promise<Buffer> {
  const doc = new PDFDocument({ size: 'A4', margin: 40, info: { Title: `${d.title} ${number}`, Author: d.seller.name } });
  const W = doc.page.width - 80;

  doc.font('Helvetica-Bold').fontSize(16).text(d.title, { align: 'right' });
  doc.font('Helvetica').fontSize(9).text(`No. ${number}`, { align: 'right' }).text(`Date ${date(issuedAt)}`, { align: 'right' });
  if (d.booking_code) doc.text(`Booking ${d.booking_code}`, { align: 'right' });
  if (d.month) doc.text(`Period ${d.month}`, { align: 'right' });
  for (const r of d.references ?? []) doc.text(r, { align: 'right' });
  doc.moveDown();

  const top = doc.y;
  const party = (label: string, p: InvoiceDoc['seller'], x: number) => {
    doc.font('Helvetica-Bold').fontSize(9).text(label, x, top, { width: W / 2 - 10 });
    doc.font('Helvetica').text(p.name, { width: W / 2 - 10 });
    if (p.address) doc.text(p.address, { width: W / 2 - 10 });
    if (p.gstin) doc.text(`GSTIN ${p.gstin}`, { width: W / 2 - 10 });
    if (p.state_code) doc.text(`State code ${p.state_code}`, { width: W / 2 - 10 });
  };
  party(d.issued_on_behalf ? 'Supplier (issued on behalf)' : 'Supplier', d.seller, 40);
  const afterSeller = doc.y;
  party('Recipient', d.buyer, 40 + W / 2);
  doc.y = Math.max(afterSeller, doc.y) + 10;
  doc.x = 40;
  doc.fontSize(9).text(`Place of supply: state code ${d.place_of_supply}`);
  doc.moveDown(0.5);

  // Table
  const cols = [
    { h: 'Description', w: 0.34 },
    { h: 'SAC', w: 0.08 },
    { h: 'Qty', w: 0.06 },
    { h: 'Taxable', w: 0.14 },
    { h: 'GST %', w: 0.07 },
    { h: 'Tax', w: 0.14 },
    { h: 'Total', w: 0.17 },
  ];
  const row = (cells: string[], bold = false) => {
    const y = doc.y;
    let x = 40;
    doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(8.5);
    let h = 0;
    cells.forEach((c, i) => {
      const w = cols[i].w * W;
      doc.text(c, x, y, { width: w - 4, align: i >= 2 ? 'right' : 'left' });
      h = Math.max(h, doc.y - y);
      x += w;
    });
    doc.y = y + h + 4;
    doc.x = 40;
  };
  row(cols.map((c) => c.h), true);
  doc.moveTo(40, doc.y).lineTo(40 + W, doc.y).stroke();
  doc.moveDown(0.3);
  for (const l of d.lines) {
    const tax = l.cgst_minor + l.sgst_minor + l.igst_minor;
    row([l.description, l.sac ?? '', String(l.qty), inr(l.taxable_minor), (l.rate_bps / 100).toFixed(1), inr(tax), inr(l.total_minor)]);
  }
  doc.moveTo(40, doc.y).lineTo(40 + W, doc.y).stroke();
  doc.moveDown(0.5);

  const total = (label: string, v: number, bold = false) => {
    doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(9).text(`${label}  ${inr(v)}`, { align: 'right' });
  };
  total('Taxable value', d.taxable_minor);
  if (d.cgst_minor) total('CGST', d.cgst_minor);
  if (d.sgst_minor) total('SGST', d.sgst_minor);
  if (d.igst_minor) total('IGST', d.igst_minor);
  total(d.title === 'Credit Note' ? 'Total credit' : 'Total', d.total_minor, true);

  if (d.notes?.length) {
    doc.moveDown();
    doc.font('Helvetica').fontSize(8);
    for (const n of d.notes) doc.text(n);
  }
  doc.moveDown(2).fontSize(8).fillColor('#666').text('This is a computer-generated document and does not require a signature.', { align: 'center' });
  return toBuffer(doc);
}

export async function renderReceiptPdf(r: {
  receiptNo: string;
  date: Date;
  payer: string;
  bookingCode: string;
  description: string;
  amountMinor: number;
  method: string;
  reference: string;
  issuer: string;
}): Promise<Buffer> {
  const doc = new PDFDocument({ size: 'A5', margin: 36, info: { Title: `Receipt ${r.receiptNo}` } });
  doc.font('Helvetica-Bold').fontSize(14).text('Payment Receipt');
  doc.font('Helvetica').fontSize(9).text(r.issuer).moveDown();
  const kv = (k: string, v: string) => doc.font('Helvetica-Bold').text(`${k}: `, { continued: true }).font('Helvetica').text(v);
  kv('Receipt', r.receiptNo);
  kv('Date', date(r.date));
  kv('Received from', r.payer);
  kv('Booking', r.bookingCode);
  kv('For', r.description);
  kv('Method', r.method);
  kv('Reference', r.reference);
  doc.moveDown().font('Helvetica-Bold').fontSize(13).text(inr(r.amountMinor));
  doc.moveDown(2).font('Helvetica').fontSize(7.5).fillColor('#666').text('Payment acknowledgement only — not a tax invoice. Tax invoices are issued separately.');
  return toBuffer(doc);
}
