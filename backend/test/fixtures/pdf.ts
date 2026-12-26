// Build a small text PDF with real page objects and an xref table.
export function makePdf(...pages: string[]): Buffer {
  const pageRefs = pages.map((_, index) => `${4 + index * 2} 0 R`);
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    `<< /Type /Pages /Kids [${pageRefs.join(' ')}] /Count ${pages.length} >>`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  for (const [index, text] of pages.entries()) {
    const lines = text.split('\n').map((line) => `(${line}) Tj`);
    const stream = `BT /F1 12 Tf 72 720 Td ${lines.join(' 0 -16 Td ')} ET`;
    objects.push(
      '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] ' +
        `/Resources << /Font << /F1 3 0 R >> >> /Contents ${5 + index * 2} 0 R >>`,
      `<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}\nendstream`,
    );
  }

  const parts = ['%PDF-1.4\n'];
  let offset = Buffer.byteLength(parts[0]);
  const offsets = ['0000000000 65535 f \n'];
  for (const [index, object] of objects.entries()) {
    offsets.push(`${String(offset).padStart(10, '0')} 00000 n \n`);
    const part = `${index + 1} 0 obj\n${object}\nendobj\n`;
    parts.push(part);
    offset += Buffer.byteLength(part);
  }
  parts.push(
    `xref\n0 ${offsets.length}\n${offsets.join('')}`,
    `trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${offset}\n%%EOF\n`,
  );
  return Buffer.from(parts.join(''));
}
