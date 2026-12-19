// Synthetic research probe only. PDFKit and the Bengali TTF are supplied outside
// the application; this does not generate or accept employee payroll data.
const fs = require('node:fs');
const { createRequire } = require('node:module');
const path = require('node:path');

const [pdfkitPackage, bengaliFont, output] = process.argv.slice(2);
if (!pdfkitPackage || !bengaliFont || !output) {
  throw new Error(
    'Usage: node probe.cjs <pdfkit package.json> <Bengali TTF> <output.pdf>'
  );
}
const PDF = createRequire(path.resolve(pdfkitPackage))('pdfkit');
const fontDir = 'mobile/android/app/src/main/assets/payslip-fonts/';
const samples = [
  ['বেতন বিবরণী', bengaliFont],
  ['สลิปเงินเดือน', `${fontDir}noto-sans-thai-thai-400-normal.woff2`],
  ['वेतन पर्ची', `${fontDir}noto-sans-devanagari-devanagari-400-normal.woff2`],
  ['လစာရှင်းတမ်း', `${fontDir}noto-sans-myanmar-myanmar-400-normal.woff2`],
  ['ஊதிய விவரம்', `${fontDir}Lohit-Tamil.ttf`],
];
const doc = new PDF({ autoFirstPage: false, compress: true, tagged: true });
doc.pipe(fs.createWriteStream(output));
for (const [title, font] of samples) {
  doc.addPage();
  doc
    .font('Helvetica-Bold')
    .fontSize(20)
    .text('Payslip / ', { continued: true });
  doc.font(font);
  doc.markContent('Span', { actual: title });
  doc.text(title);
  doc.endMarkedContent();
  doc.font('Helvetica').fontSize(12).text('SGD 1,500.00');
}
doc.end();
