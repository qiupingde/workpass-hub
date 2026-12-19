import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

import { extractPdfText } from '../src/server/hr/pdf';

// Tiny synthetic text fits the page. No production data, auth or database needed.
function textPdf(length: number) {
  const stream = `BT /F1 0.001 Tf 10 750 Td (${'X'.repeat(length)}) Tj ET`;
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
  ];
  let pdf = '%PDF-1.4\n';
  const offsets = [0];
  for (const [i, object] of objects.entries()) {
    offsets.push(pdf.length);
    pdf += `${i + 1} 0 obj\n${object}\nendobj\n`;
  }
  const xref = pdf.length;
  pdf += `xref\n0 6\n0000000000 65535 f \n${offsets
    .slice(1)
    .map((n) => String(n).padStart(10, '0') + ' 00000 n \n')
    .join('')}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return new TextEncoder().encode(pdf);
}
test('Agent PDF text limit accepts exactly 250000 extracted characters', async () => {
  assert.equal((await extractPdfText(textPdf(249999))).length, 250000);
});
test('Agent PDF text limit rejects one character beyond its extraction bound', async () => {
  await assert.rejects(extractPdfText(textPdf(250000)), /PDF text is too long/);
});
test('Agent PDF extraction rejects a genuinely password-encrypted synthetic PDF', async () => {
  const bytes = await readFile(
    new URL('./fixtures/qa-agent-encrypted.pdf', import.meta.url)
  );
  await assert.rejects(
    extractPdfText(new Uint8Array(bytes)),
    /password protected/
  );
});
