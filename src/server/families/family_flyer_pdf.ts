import { deflateSync } from 'node:zlib';
import { encodeQrMatrix } from '../credentials/qr_matrix.js';
import { pdfText } from '../reports/pdf_export.js';

export interface FamilyFlyerItem {
  schoolName: string;
  academicYearName: string;
  studentName: string;
  studentCode: string;
  sectionLabel: string;
  rawCode: string;
  qrPayload: string;
  expiresAt: Date;
}

const pageWidth = 595.28;
const pageHeight = 841.89;
const margin = 48;
const contentWidth = pageWidth - margin * 2;
const ink = '0.13 0.09 0.08';
const wine = '0.478 0.141 0.227';
const expiryFormat = new Intl.DateTimeFormat('es-PE', {
  dateStyle: 'long', timeStyle: 'short', timeZone: 'America/Lima',
});

function estimatedWidth(text: string, fontSize: number): number {
  // Conservative widths for the two standard Helvetica faces used on the sheet.
  return Array.from(text.normalize('NFD').replace(/\p{M}/gu, '')).reduce((width, char) => {
    if (/[ MWmw@%]/.test(char)) return width + (char === ' ' ? 0.29 : 1);
    if (/[ilI1.,':;!|]/.test(char)) return width + 0.58;
    return width + (/[A-Z]/.test(char) ? 0.79 : 0.64);
  }, 0) * fontSize;
}

function wrapText(value: string, fontSize: number): string[] {
  const lines: string[] = [];
  let line = '';
  for (const word of value.trim().split(/\s+/u)) {
    const next = line ? line + ' ' + word : word;
    if (estimatedWidth(next, fontSize) <= contentWidth) {
      line = next;
      continue;
    }
    if (line) lines.push(line);
    line = '';
    for (const char of word) {
      if (estimatedWidth(line + char, fontSize) > contentWidth) {
        lines.push(line);
        line = '';
      }
      line += char;
    }
  }
  if (line) lines.push(line);
  return lines;
}

function renderPage(item: FamilyFlyerItem, index: number, total: number): string {
  const commands: string[] = [];
  const y = (top: number) => (pageHeight - top).toFixed(2);
  const text = (content: string, top: number, size: number, bold = false, color = ink) => {
    commands.push(color + ' rg BT /' + (bold ? 'F2' : 'F1') + ' ' + size + ' Tf ' + margin + ' ' + y(top) +
      ' Td (' + pdfText(content) + ') Tj ET');
  };
  const rule = (top: number) => commands.push(
    '0.86 0.81 0.77 RG 0.7 w ' + margin + ' ' + y(top) + ' m ' + (pageWidth - margin) + ' ' + y(top) + ' l S'
  );
  const wrappedText = (content: string, top: number, size: number, bold = false, color = ink): number => {
    const lines = wrapText(content, size);
    for (const line of lines) {
      text(line, top, size, bold, color);
      top += size + 4;
    }
    return top;
  };
  const fittedText = (content: string, top: number, size: number, maxHeight: number, bold = false, color = ink) => {
    while (size > 6 && wrapText(content, size).length * (size + 4) > maxHeight) size--;
    return wrappedText(content, top, size, bold, color);
  };

  let top = fittedText(item.schoolName, 58, 13, 60, true, wine);
  const yearLabel = /^año\b/iu.test(item.academicYearName) ? item.academicYearName : 'Año lectivo ' + item.academicYearName;
  top = fittedText(yearLabel, top + 3, 11, 32);
  rule(top + 5);
  text('Activación del Portal familiar', top + 43, 26, true);
  text('QR de activación familiar del estudiante', top + 74, 11, true, wine);

  top = fittedText(item.studentName, top + 105, 22, 92, true);
  top = fittedText(item.sectionLabel, top + 4, 12, 64);
  top = fittedText('Código del estudiante ' + item.studentCode, top + 3, 11, 30);

  const matrix = encodeQrMatrix(item.qrPayload);
  const qrSize = Math.min(184, 588 - top);
  const quietModules = 4;
  const dot = qrSize / (matrix.length + 2 * quietModules);
  const qrLeft = (pageWidth - qrSize) / 2;
  const qrBottom = pageHeight - top - qrSize - 7;
  commands.push('1 1 1 rg ' + qrLeft.toFixed(2) + ' ' + qrBottom.toFixed(2) + ' ' + qrSize + ' ' + qrSize + ' re f');
  commands.push('q 0 0 0 rg ' + dot.toFixed(6) + ' 0 0 ' + dot.toFixed(6) + ' ' +
    (qrLeft + quietModules * dot).toFixed(6) + ' ' + (qrBottom + quietModules * dot).toFixed(6) + ' cm');
  for (const [row, modules] of matrix.entries()) {
    let column = 0;
    while (column < modules.length) {
      if (!modules[column]) {
        column++;
        continue;
      }
      const start = column++;
      while (modules[column]) column++;
      commands.push(start + ' ' + (matrix.length - row - 1) + ' ' + (column - start) + ' 1 re');
    }
  }
  commands.push('f Q');

  top += qrSize + 30;
  text('Código manual de activación', top, 11, true);
  text(item.rawCode, top + 23, 17, true, wine);
  const expiry = expiryFormat.format(item.expiresAt);
  text('Código personal de un solo uso. Vence el ' + expiry + '.', top + 43, 10);

  top = wrappedText('1. Escanee el QR con la cámara del celular.', top + 75, 11);
  top = wrappedText('2. Complete sus datos y active el acceso al Portal familiar.', top + 3, 11);
  top = wrappedText('3. Inicie sesión para consultar los ingresos del estudiante.', top + 3, 11);
  wrappedText('Si tiene otro hijo en el colegio, use el mismo correo y contraseña con su volante.', top + 8, 10);
  rule(780);
  text('Portal familiar · ' + (index + 1) + ' de ' + total, 799, 10, false, wine);
  return commands.join('\n');
}

export function generateFamilyFlyersPdf(items: FamilyFlyerItem[]): Buffer {
  const pages = items.length
    ? items.map((item, index) => renderPage(item, index, items.length))
    : ['BT /F1 12 Tf 48 780 Td (Sin volantes para generar.) Tj ET'];
  const pageIds = pages.map((_, index) => 5 + index * 2);
  const objects: Array<string | Buffer> = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [' + pageIds.map(id => id + ' 0 R').join(' ') + '] /Count ' + pages.length + ' >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>',
  ];

  for (const [index, page] of pages.entries()) {
    const stream = deflateSync(Buffer.from(page, 'latin1'));
    objects.push('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ' + pageWidth + ' ' + pageHeight +
      '] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ' + (pageIds[index] + 1) + ' 0 R >>');
    objects.push(Buffer.concat([
      Buffer.from('<< /Length ' + stream.length + ' /Filter /FlateDecode >>\nstream\n'),
      stream,
      Buffer.from('\nendstream'),
    ]));
  }

  const parts: Buffer[] = [Buffer.from('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n', 'latin1')];
  const xref = ['0000000000 65535 f '];
  let offset = parts[0].length;
  for (const [index, object] of objects.entries()) {
    xref.push(String(offset).padStart(10, '0') + ' 00000 n ');
    const bytes = Buffer.concat([
      Buffer.from((index + 1) + ' 0 obj\n'),
      typeof object === 'string' ? Buffer.from(object, 'latin1') : object,
      Buffer.from('\nendobj\n'),
    ]);
    parts.push(bytes);
    offset += bytes.length;
  }
  parts.push(Buffer.from('xref\n0 ' + xref.length + '\n' + xref.join('\n') +
    '\ntrailer\n<< /Size ' + xref.length + ' /Root 1 0 R >>\nstartxref\n' + offset + '\n%%EOF\n'));
  return Buffer.concat(parts);
}
