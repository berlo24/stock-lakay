// Reçu PDF au format thermique 80 mm (largeur 226,77 pt), police à chasse fixe.
import PDFDocument from 'pdfkit';

export function receiptPdf(lines) {
  return new Promise((resolve, reject) => {
    const width = 226.77; // 80 mm
    const lineH = 9.2;
    const height = Math.max(200, 24 + lines.length * lineH + 24);
    const doc = new PDFDocument({ size: [width, height], margins: { top: 12, left: 8, right: 8, bottom: 12 } });
    const chunks = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
    doc.font('Courier').fontSize(7.6);
    let y = 12;
    for (const l of lines) { doc.text(l, 8, y, { lineBreak: false }); y += lineH; }
    doc.end();
  });
}
