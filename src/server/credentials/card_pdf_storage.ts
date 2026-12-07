import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';
import { lstat, mkdir, readFile, realpath, rename, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { ConflictError, NotFoundError } from '../contracts/errors.js';
import type {
  BatchPrintDownloadInfo,
  PdfBatchGeneratorParams,
  PdfCardArtifact,
  PdfCardGenerator,
  PdfCardGeneratorParams,
} from './credential_service.js';
import { encodeQrMatrix } from './qr_matrix.js';

const UUID_PART = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const UUID_RE = new RegExp(`^${UUID_PART}$`, 'i');
const ARTIFACT_PATH_RE = new RegExp(
  `^\\/storage\\/schools\\/(${UUID_PART})\\/(cards|batches)\\/(${UUID_PART})\\.pdf$`,
  'i'
);
const CR80_WIDTH = 242.65;
const CR80_HEIGHT = 153.01;
const CARD_PREVIEW_WIDTH = 300;
const CARD_PREVIEW_HEIGHT = 210;
const QR_BOX_SIZE = 78;
const PREVIEW_QR_PADDING = 4;
const CARD_QR_LEFT = 179;
const CARD_QR_TOP = 50;
const CARD_QR_SIZE = 56;
const QR_INK = '0.106 0.082 0.141 rg';

function pdfEscape(text: string): string {
  // Normalize accented Spanish characters to WinAnsi / safe ASCII-latin1 for Helvetica standard Type1 font
  const cleaned = String(text || '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/[^\x20-\xFF]/g, ' ')
    .trim();
  let out = '';
  for (let i = 0; i < cleaned.length; i++) {
    const ch = cleaned[i];
    const code = cleaned.charCodeAt(i);
    if (ch === '\\' || ch === '(' || ch === ')') {
      out += '\\' + ch;
    } else if (code > 126) {
      out += '\\' + code.toString(8).padStart(3, '0');
    } else {
      out += ch;
    }
  }
  return out;
}

function textEmWidth(value: string): number {
  return Array.from(value.normalize('NFD').replace(/\p{M}/gu, '')).reduce((width, char) => {
    if (char === ' ') return width + 0.28;
    if (/[MW@%]/.test(char)) return width + 1;
    if (/[mw]/.test(char)) return width + 0.85;
    if (/[A-Z]/.test(char)) return width + 0.79;
    if (/[il.,'’]/.test(char)) return width + 0.4;
    return width + 0.65;
  }, 0);
}

function fitStudentName(name: string, width: number): { fontSize: number; lines: string[] } {
  const text = name.normalize('NFC').trim().replace(/\s+/gu, ' ');
  const words = text.split(' ');
  for (const lineLimit of [2, 3, 4]) {
    for (let fontSize = 11.5; fontSize >= 5; fontSize -= 0.5) {
      const lines: string[] = [];
      let line = '';
      for (const word of words) {
        const next = line ? line + ' ' + word : word;
        if (line && textEmWidth(next) * fontSize > width) {
          lines.push(line);
          line = word;
        } else {
          line = next;
        }
      }
      lines.push(line);
      if (lines.length <= lineLimit && lines.length * (fontSize + 1) <= 31
          && lines.every(value => textEmWidth(value) * fontSize <= width)) {
        return { lines, fontSize };
      }
    }
  }
  // A presentation change must not prevent issuance for unusually long names.
  return { lines: [text], fontSize: 6.5 };
}

function readStoredCardQr(pdf: Buffer): boolean[][] {
  const unsupported = new ConflictError('Un carnet vigente no dispone de un PDF con QR apto para imprenta.');
  const file = pdf.toString('latin1');
  // Individual artifacts from the card generator contain one uncompressed content object.
  const page = /\n5 0 obj\n<< \/Type \/Page \/Parent 2 0 R \/MediaBox \[0 0 300\.00 210\.00\] [^\n]+ \/Contents 6 0 R >>\nendobj\n6 0 obj\n<< \/Length (\d+) >>\nstream\n/.exec(file);
  if (!page || !file.includes('/Kids [5 0 R] /Count 1 >>')) throw unsupported;
  const start = page.index + page[0].length;
  const end = start + Number(page[1]);
  if (!file.startsWith('\nendstream\nendobj\n', end)) throw unsupported;
  const commands = file.slice(start, end).split('\n');
  const ink = commands.indexOf(QR_INK);
  const layout = /^% StudentCardQR (\d+)$/.exec(commands[ink - 1] ?? '');
  const footer = commands.indexOf(layout ? '% EndStudentCardQR' : '0.949 0.808 0.733 rg', ink + 1);
  if (ink < 0 || footer <= ink + 1) throw unsupported;

  const boxes = commands.slice(ink + 1, footer).map((command) => {
    if (!/^(?:\d+\.\d{2} ){4}re f$/.test(command)) throw unsupported;
    return command.split(' ').slice(0, 4).map(Number);
  });
  const symbolSize = QR_BOX_SIZE - 2 * PREVIEW_QR_PADDING;
  const side = layout ? Number(layout[1]) : Math.round(symbolSize / boxes[0][2]);
  if (side < 21 || side > 177 || (side - 21) % 4 !== 0) throw unsupported;
  const cellSize = layout ? CARD_QR_SIZE / (side + 8) : symbolSize / side;
  const cardLeft = (CARD_PREVIEW_WIDTH - CR80_WIDTH) / 2;
  const cardBottom = (CARD_PREVIEW_HEIGHT - CR80_HEIGHT) / 2;
  const left = cardLeft + (layout ? CARD_QR_LEFT + 4 * cellSize : CR80_WIDTH - QR_BOX_SIZE - 11 + PREVIEW_QR_PADDING);
  const top = cardBottom + (layout ? CR80_HEIGHT - CARD_QR_TOP - 5 * cellSize : 24 + PREVIEW_QR_PADDING + symbolSize - cellSize);
  const matrix = Array.from({ length: side }, () => Array<boolean>(side).fill(false));
  for (const [x, y, width, height] of boxes) {
    const col = Math.round((x - left) / cellSize);
    const row = Math.round((top - y) / cellSize);
    if (row < 0 || row >= side || col < 0 || col >= side || matrix[row][col]
      || Math.abs(x - left - col * cellSize) > 0.02 || Math.abs(top - y - row * cellSize) > 0.02
      || Math.abs(width - cellSize) > 0.01 || Math.abs(height - cellSize) > 0.01) throw unsupported;
    matrix[row][col] = true;
  }
  if (!matrix[0][0] || !matrix[0][side - 1] || !matrix[side - 1][0]) throw unsupported;
  return matrix;
}

type CardFace = {
  schoolName: string;
  academicYearName: string;
  studentName: string;
  studentCode: string;
  groupLabel: string;
  shiftLabel: string;
  version: number;
  token?: string;
  credentialId: string;
  studentPhoto?: Buffer;
};

async function renderCardStream(x: number, y: number, card: CardFace, printQr?: boolean[][]): Promise<string> {
  const w = CR80_WIDTH;
  const h = CR80_HEIGHT;
  const commands = ['q'];
  const burgundy = '0.478 0.141 0.227 rg';
  const peach = '0.910 0.706 0.604 rg';
  const ink = '0.157 0.106 0.118 rg';
  const muted = '0.396 0.314 0.322 rg';
  const white = '1 1 1 rg';
  const line = '0.886 0.835 0.812 rg';

  // Drawing coordinates start at the upper-left corner of the card.
  const rect = (left: number, top: number, width: number, height: number, color: string) => {
    commands.push(color, [x + left, y + h - top - height, width, height].map(v => v.toFixed(2)).join(' ') + ' re f');
  };
  const text = (value: string, left: number, baseline: number, size: number, font: string, color: string, scale = 100) => {
    commands.push(color, 'BT /' + font + ' ' + size + ' Tf ' + scale.toFixed(2) + ' Tz ' +
      (x + left).toFixed(2) + ' ' + (y + h - baseline).toFixed(2) + ' Td (' + pdfEscape(value) + ') Tj ET');
  };
  const field = (value: string, left: number, baseline: number, size: number, width: number, font: string, color: string) => {
    const scale = Math.min(100, width / Math.max(size * textEmWidth(value), 1) * 100);
    text(value, left, baseline, size, font, color, scale);
  };

  rect(0, 0, w, h, '0.988 0.976 0.965 rg');
  rect(0, 0, w, 35, burgundy);
  rect(0, 35, w, 1, peach);
  rect(10, 8.5, 18, 18, peach);
  rect(10.4, 8.9, 17.2, 17.2, burgundy);
  const monogram = card.schoolName.toLowerCase().includes('maría parado de bellido') ||
    card.schoolName.toLowerCase().includes('maria parado de bellido') ? 'MPB' : 'IE';
  text(monogram, monogram === 'MPB' ? 12.4 : 15, 20.2, 6.3, 'F3', white);
  text('CARNET ESTUDIANTIL', 35, 13, 5.2, 'F2', peach);
  field(card.schoolName, 35, 25, 10.2, 154, 'F3', white);
  rect(194, 9, 0.35, 17, peach);
  text('AÑO LECTIVO', 201, 13, 4.6, 'F2', peach);
  const year = card.academicYearName.match(/\b\d{4}\b/)?.[0] ?? card.academicYearName;
  field(year, 201, 25, 9.3, 32, 'F4', white);

  if (card.studentPhoto) {
    const photo = await sharp(card.studentPhoto, { limitInputPixels: 20_000_000, failOn: 'warning' })
      .rotate()
      .resize(228, 330, { fit: 'cover', position: 'attention' })
      .flatten({ background: '#FCF9F6' })
      .toColourspace('srgb')
      .jpeg({ quality: 87 })
      .toBuffer();
    rect(10, 48.5, 51, 72.7, line);
    rect(10.4, 48.9, 50.2, 71.9, white);
    commands.push(
      'q 48 0 0 69.75 ' + (x + 11.5).toFixed(2) + ' ' + (y + h - 119.75).toFixed(2) + ' cm',
      'BI /W 228 /H 330 /BPC 8 /CS /DeviceRGB /F [/ASCIIHexDecode /DCTDecode] ID',
      photo.toString('hex').replace(/.{120}/g, '$&\n') + '>',
      'EI Q'
    );
  }

  const identityX = card.studentPhoto ? 68.5 : 10;
  const identityWidth = 166.5 - identityX;
  text('ESTUDIANTE', identityX, 53, 5.3, 'F2', burgundy);
  const { fontSize, lines } = fitStudentName(card.studentName, identityWidth);
  lines.forEach((value, i) => field(value, identityX, 55 + fontSize + i * (fontSize + 1), fontSize, identityWidth, 'F3', ink));
  rect(identityX, 86.5, identityWidth, 0.35, line);
  text('GRADO Y SECCIÓN', identityX, 95.4, 4.7, 'F2', muted);
  field(card.groupLabel, identityX, 104, 7.4, identityWidth, 'F2', ink);
  text('CÓDIGO ESTUDIANTIL', identityX, 113, 4.7, 'F2', muted);
  field(card.studentCode, identityX, 122, 7.2, identityWidth, 'F4', burgundy);

  rect(173, 47, 0.35, 78, line);
  const matrix = printQr ?? (card.token ? encodeQrMatrix(card.token) : null);
  rect(CARD_QR_LEFT - 0.3, CARD_QR_TOP - 0.3, CARD_QR_SIZE + 0.6, CARD_QR_SIZE + 0.6, line);
  rect(CARD_QR_LEFT, CARD_QR_TOP, CARD_QR_SIZE, CARD_QR_SIZE, white);
  if (matrix) {
    const moduleSize = CARD_QR_SIZE / (matrix.length + 8);
    commands.push('% StudentCardQR ' + matrix.length, QR_INK);
    for (let row = 0; row < matrix.length; row++) {
      for (let col = 0; col < matrix.length; col++) {
        if (!matrix[row][col]) continue;
        commands.push([
          x + CARD_QR_LEFT + (col + 4) * moduleSize,
          y + h - CARD_QR_TOP - (row + 5) * moduleSize,
          moduleSize, moduleSize,
        ].map(v => v.toFixed(2)).join(' ') + ' re f');
      }
    }
    commands.push('% EndStudentCardQR');
    text('CONTROL DE ASISTENCIA', 181, 114, 4.55, 'F2', muted);
  } else {
    text('CARNET VIGENTE', 184, 72, 5.2, 'F2', burgundy);
    text('Usar PDF individual', 183, 84, 5, 'F1', muted);
  }

  rect(0, 136, w, 0.45, line);
  rect(0, 136.45, w, h - 136.45, '0.949 0.910 0.890 rg');
  field(card.shiftLabel.toUpperCase(), 10, 146.9, 5.8, 148, 'F2', burgundy);
  text('ID ' + card.credentialId.slice(0, 8).toUpperCase() + ' · V' + card.version, 184, 146.6, 4.8, 'F4', muted);
  commands.push('Q');
  return commands.join('\n');
}

export async function renderBatchPrintPdf(
  batch: BatchPrintDownloadInfo,
  readCard: (artifactPath: string, checksum: string) => Promise<Buffer>
): Promise<Buffer> {
  const pages = [];
  for (const card of batch.cards) {
    const matrix = readStoredCardQr(await readCard(card.artifactPath, card.checksum));
    const content = await renderCardStream(0, 0, {
      schoolName: batch.schoolName,
      academicYearName: batch.academicYearName,
      shiftLabel: batch.shiftLabel,
      groupLabel: batch.groupLabel,
      studentName: card.studentName,
      studentPhoto: card.studentPhoto,
      studentCode: card.studentCode,
      credentialId: card.credentialId,
      version: card.version,
    }, matrix);
    pages.push({ width: CR80_WIDTH, height: CR80_HEIGHT, content });
  }
  return assemblePdf(pages);
}

function assemblePdf(pages: Array<{ width: number; height: number; content: string }>): Buffer {
  // Keep the original page/content object numbers so earlier card PDFs can still be read.
  const objects: string[] = [];
  const pageObjIds: number[] = [];
  let nextObjId = 5;

  const pageBlocks: Array<{ pageId: number; contentId: number; width: number; height: number; content: string }> = [];
  for (const p of pages) {
    const pageId = nextObjId++;
    const contentId = nextObjId++;
    pageObjIds.push(pageId);
    pageBlocks.push({ pageId, contentId, ...p });
  }

  objects.push('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');
  objects.push(
    `2 0 obj\n<< /Type /Pages /Kids [${pageObjIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pageObjIds.length} >>\nendobj\n`
  );
  objects.push('3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>\nendobj\n');
  objects.push('4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>\nendobj\n');

  const serifId = nextObjId++;
  const monoId = nextObjId;

  for (const pb of pageBlocks) {
    const streamBytes = Buffer.from(pb.content, 'latin1');
    objects.push(
      `${pb.pageId} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pb.width.toFixed(2)} ${pb.height.toFixed(
        2
      )}] /Resources << /Font << /F1 3 0 R /F2 4 0 R /F3 ${serifId} 0 R /F4 ${monoId} 0 R >> >> /Contents ${pb.contentId} 0 R >>\nendobj\n`
    );
    objects.push(
      `${pb.contentId} 0 obj\n<< /Length ${streamBytes.length} >>\nstream\n${pb.content}\nendstream\nendobj\n`
    );
  }

  objects.push(
    `${serifId} 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Times-Bold /Encoding /WinAnsiEncoding >>\nendobj\n`,
    `${monoId} 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Courier /Encoding /WinAnsiEncoding >>\nendobj\n`
  );

  const header = '%PDF-1.4\n%\xE2\xE3\xCF\xD3\n';
  const parts: Buffer[] = [Buffer.from(header, 'latin1')];
  const offsets: number[] = [0];
  let offset = parts[0].length;

  for (const obj of objects) {
    offsets.push(offset);
    const buf = Buffer.from(obj, 'latin1');
    parts.push(buf);
    offset += buf.length;
  }

  const xrefOffset = offset;
  const xrefLines = [`xref`, `0 ${objects.length + 1}`, `0000000000 65535 f `];
  for (let i = 1; i < offsets.length; i++) {
    xrefLines.push(`${String(offsets[i]).padStart(10, '0')} 00000 n `);
  }
  const trailer = `${xrefLines.join('\n')}\ntrailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  parts.push(Buffer.from(trailer, 'latin1'));
  return Buffer.concat(parts);
}

export class FileSystemPdfCardStorage implements PdfCardGenerator {
  private readonly rootDir: string;

  constructor(rootDir?: string) {
    this.rootDir = path.resolve(
      rootDir || process.env.CREDENTIAL_STORAGE_DIR || path.join(process.cwd(), '.private-storage', 'credentials')
    );
  }

  private resolveSafePath(schoolId: string, artifactPath: string): string {
    if (!UUID_RE.test(schoolId)) {
      throw new NotFoundError('Artefacto PDF no encontrado.');
    }
    const match = ARTIFACT_PATH_RE.exec(artifactPath);
    if (!match || match[1].toLowerCase() !== schoolId.toLowerCase()) {
      throw new NotFoundError('Artefacto PDF no encontrado.');
    }
    const [, matchedSchool, kind, fileUuid] = match;
    const schoolDir = path.resolve(this.rootDir, 'schools', matchedSchool);
    const target = path.resolve(schoolDir, kind, `${fileUuid}.pdf`);
    if (!target.startsWith(schoolDir + path.sep)) {
      throw new NotFoundError('Artefacto PDF no encontrado.');
    }
    return target;
  }

  private async writeAtomic(targetPath: string, bytes: Buffer): Promise<void> {
    await mkdir(path.dirname(targetPath), { recursive: true });
    const tmpPath = `${targetPath}.${process.pid}.${randomUUID()}.tmp`;
    try {
      await writeFile(tmpPath, bytes, { mode: 0o600, flag: 'wx' });
      await rename(tmpPath, targetPath);
    } catch (err) {
      await unlink(tmpPath).catch(() => {});
      throw err;
    }
  }

  async generateCardPdf(params: PdfCardGeneratorParams): Promise<PdfCardArtifact> {
    const artifactPath = `/storage/schools/${params.schoolId}/cards/${params.credentialId}.pdf`;
    const target = this.resolveSafePath(params.schoolId, artifactPath);

    // Single CR-80 card (242.65 x 153.01 pt) centered on a clean printable sheet with subtle cut frame
    const pageW = CARD_PREVIEW_WIDTH;
    const pageH = CARD_PREVIEW_HEIGHT;
    const cardW = CR80_WIDTH;
    const cardH = CR80_HEIGHT;
    const content = await renderCardStream((pageW - cardW) / 2, (pageH - cardH) / 2, {
      schoolName: params.schoolName || 'I.E.P. Maria Parado de Bellido',
      academicYearName: params.academicYearName || '2026',
      studentName: params.studentName || `Estudiante ${params.studentId.slice(0, 8)}`,
      studentCode: params.studentCode || params.studentId.slice(0, 12).toUpperCase(),
      groupLabel: params.groupLabel || 'Credencial escolar',
      shiftLabel: params.shiftLabel || 'Vigente',
      version: params.version || 1,
      token: params.token,
      studentPhoto: params.studentPhoto,
      credentialId: params.credentialId,
    });

    const bytes = assemblePdf([{ width: pageW, height: pageH, content }]);
    const checksum = createHash('sha256').update(bytes).digest('hex');
    await this.writeAtomic(target, bytes);
    return { artifactPath, checksum };
  }

  async generateBatchPdf(params: PdfBatchGeneratorParams): Promise<PdfCardArtifact> {
    const artifactPath = `/storage/schools/${params.schoolId}/batches/${params.batchId}.pdf`;
    const target = this.resolveSafePath(params.schoolId, artifactPath);

    // A4 portrait sheet (595.28 x 841.89 pt), 2 columns x 4 rows of CR-80 cards per page
    const pageW = 595.28;
    const pageH = 841.89;
    const cardW = CR80_WIDTH;
    const cardH = CR80_HEIGHT;
    const marginX = 42;
    const gapX = 25;
    const gapY = 20;
    const topStartY = pageH - 72;

    const perPage = 8;
    const pages: Array<{ width: number; height: number; content: string }> = [];
    const totalPages = Math.max(1, Math.ceil(params.items.length / perPage));

    for (let pageIdx = 0; pageIdx < totalPages; pageIdx++) {
      const slice = params.items.slice(pageIdx * perPage, (pageIdx + 1) * perPage);
      const chunks: string[] = [];
      chunks.push('0.478 0.141 0.227 rg');
      chunks.push(
        `BT /F2 11 Tf ${marginX.toFixed(2)} ${(pageH - 36).toFixed(2)} Td (${pdfEscape(
          `Lote de carnets · ${params.sectionLabel || 'Seccion'} (${params.items.length} estudiantes)`
        )}) Tj ET`
      );
      chunks.push('0.44 0.37 0.34 rg');
      chunks.push(
        `BT /F1 8 Tf ${marginX.toFixed(2)} ${(pageH - 50).toFixed(2)} Td (${pdfEscape(
          `Hoja ${pageIdx + 1} de ${totalPages} · Formato CR-80 listo para impresion`
        )}) Tj ET`
      );

      for (let i = 0; i < slice.length; i++) {
        const item = slice[i];
        const col = i % 2;
        const row = Math.floor(i / 2);
        const cx = marginX + col * (cardW + gapX);
        const cy = topStartY - (row + 1) * cardH - row * gapY;
        chunks.push(
          await renderCardStream(cx, cy, {
            schoolName: params.schoolName || 'I.E.P. Maria Parado de Bellido',
            academicYearName: params.academicYearName || '2026',
            studentName: item.studentName || `Estudiante ${item.studentId.slice(0, 8)}`,
            studentCode: item.studentCode || item.studentId.slice(0, 12).toUpperCase(),
            groupLabel: item.groupLabel || params.sectionLabel || 'Seccion',
            shiftLabel: item.shiftLabel || 'Vigente',
            version: item.version || 1,
            token: item.token,
            studentPhoto: item.studentPhoto,
            credentialId: item.credentialId,
          })
        );
      }
      pages.push({ width: pageW, height: pageH, content: chunks.join('\n') });
    }

    const bytes = assemblePdf(pages);
    const checksum = createHash('sha256').update(bytes).digest('hex');
    await this.writeAtomic(target, bytes);
    return { artifactPath, checksum };
  }

  async readPdfArtifact(schoolId: string, artifactPath: string, expectedChecksum: string): Promise<Buffer> {
    if (!/^[a-f0-9]{64}$/i.test(expectedChecksum)) {
      throw new NotFoundError('Artefacto PDF no disponible o íntegro.');
    }
    const target = this.resolveSafePath(schoolId, artifactPath);
    let bytes: Buffer;
    try {
      const stat = await lstat(target);
      if (stat.isSymbolicLink() || !stat.isFile()) {
        throw new NotFoundError('Artefacto PDF no disponible.');
      }
      const [realRoot, realTarget] = await Promise.all([realpath(this.rootDir), realpath(target)]);
      if (!realTarget.startsWith(realRoot + path.sep)) {
        throw new NotFoundError('Artefacto PDF no disponible.');
      }
      bytes = await readFile(realTarget);
    } catch (err) {
      if (err instanceof NotFoundError) throw err;
      throw new NotFoundError('El archivo PDF del carnet no está disponible en el almacenamiento privado.');
    }
    const actual = Buffer.from(createHash('sha256').update(bytes).digest('hex'), 'utf8');
    const expected = Buffer.from(expectedChecksum.toLowerCase(), 'utf8');
    if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) {
      throw new NotFoundError('El archivo PDF no superó la verificación de integridad.');
    }
    return bytes;
  }
}
