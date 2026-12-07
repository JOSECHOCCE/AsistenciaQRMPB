import { inflateRawSync } from 'node:zlib';
import { ValidationError } from '../contracts/errors.js';

const ALLOWED_EXTENSION = /\.(csv|xlsx)$/i;
const MACRO_EXTENSION = /\.(xlsm|xlsb|xltm|xlam|docm|dotm|pptm|vbs|js|exe|bat|cmd)$/i;
const MAX_ZIP_ENTRIES = 500;
const MAX_UNCOMPRESSED_BYTES = 25 * 1024 * 1024;
const MAX_XLSX_COL_INDEX = 16383; // Excel XFD

export interface ParsedSpreadsheet {
  headers: string[];
  rows: Record<string, string>[];
}

interface SpreadsheetOptions {
  allowPeruvianMobile?: boolean;
}

export function assertAllowedImportFileName(fileName: string): void {
  const trimmed = (fileName || '').trim();
  if (!trimmed) {
    throw new ValidationError('El nombre del archivo de importación es obligatorio');
  }
  if (trimmed.length > 255) {
    throw new ValidationError('El nombre del archivo de importación no puede exceder 255 caracteres');
  }
  if (MACRO_EXTENSION.test(trimmed)) {
    throw new ValidationError('No se admiten archivos con macros o ejecutables; exporta el padrón como CSV UTF-8 o XLSX sin macros');
  }
  if (!ALLOWED_EXTENSION.test(trimmed)) {
    throw new ValidationError('Formato de archivo no permitido; utiliza CSV UTF-8 (.csv) o Excel (.xlsx) sin macros');
  }
}

export function assertSafeCellValue(value: string): void {
  const stripped = value.replace(/^[\s\u0000-\u001F\uFEFF]+/, '');
  const lower = stripped.toLowerCase();
  if (
    stripped.startsWith('=') ||
    stripped.startsWith('+') ||
    stripped.startsWith('-') ||
    stripped.startsWith('@') ||
    stripped.startsWith('|') ||
    stripped.startsWith('%') ||
    lower.includes('cmd|') ||
    lower.includes('dde|') ||
    lower.includes('powershell')
  ) {
    throw new ValidationError(`Fórmulas o macros no permitidas detectadas en el archivo de importación: "${stripped}"`);
  }
}

function detectCsvDelimiter(headerLine: string): string {
  let inQuotes = false;
  let commas = 0;
  let semicolons = 0;
  for (let i = 0; i < headerLine.length; i++) {
    const ch = headerLine[i];
    if (inQuotes) {
      if (ch === '"') {
        if (headerLine[i + 1] === '"') i++;
        else inQuotes = false;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      commas++;
    } else if (ch === ';') {
      semicolons++;
    }
  }
  return semicolons > commas ? ';' : ',';
}

function parseCsvLine(line: string, delimiter: string): string[] {
  const cells: string[] = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"') {
        if (line[i + 1] === '"') {
          current += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        current += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      cells.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  cells.push(current.trim());
  return cells;
}

function assertSafeDataCell(value: string, options: SpreadsheetOptions): void {
  if (options.allowPeruvianMobile && /^\+51[ -]*9(?:[ -]*[0-9]){8}$/.test(value)) return;
  assertSafeCellValue(value);
}

function parseCsvBuffer(raw: Buffer, options: SpreadsheetOptions): ParsedSpreadsheet {
  const text = raw.toString('utf-8').replace(/^\uFEFF/, '');
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  if (lines.length < 2) {
    return { headers: [], rows: [] };
  }

  const headerLine = lines[0];
  const delimiter = detectCsvDelimiter(headerLine);
  const headers = parseCsvLine(headerLine, delimiter).map((h) => h.trim());
  for (const h of headers) assertSafeCellValue(h);

  const rows: Record<string, string>[] = [];
  for (let i = 1; i < lines.length; i++) {
    const cols = parseCsvLine(lines[i], delimiter);
    const obj: Record<string, string> = {};
    for (let c = 0; c < headers.length; c++) {
      const val = cols[c] !== undefined ? cols[c] : '';
      assertSafeDataCell(val, options);
      obj[headers[c]] = val;
    }
    rows.push(obj);
  }

  return { headers, rows };
}

function readZipEntries(buf: Buffer): Map<string, Buffer> {
  const entries = new Map<string, Buffer>();
  // Locate End of Central Directory (EOCD) signature 0x06054b50
  let eocdOffset = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset < 0) {
    throw new ValidationError('El archivo XLSX está dañado o no es un paquete Excel válido');
  }

  const totalEntries = buf.readUInt16LE(eocdOffset + 10);
  if (totalEntries > MAX_ZIP_ENTRIES) {
    throw new ValidationError('El archivo XLSX supera la cantidad máxima segura de entradas internas');
  }

  const centralDirOffset = buf.readUInt32LE(eocdOffset + 16);
  let offset = centralDirOffset;
  let totalUncompressed = 0;

  for (let e = 0; e < totalEntries; e++) {
    if (offset + 46 > buf.length || buf.readUInt32LE(offset) !== 0x02014b50) {
      throw new ValidationError('Estructura interna inválida en el archivo XLSX');
    }
    const method = buf.readUInt16LE(offset + 10);
    const compressedSize = buf.readUInt32LE(offset + 20);
    const uncompressedSize = buf.readUInt32LE(offset + 24);
    const nameLen = buf.readUInt16LE(offset + 28);
    const extraLen = buf.readUInt16LE(offset + 30);
    const commentLen = buf.readUInt16LE(offset + 32);
    const localHeaderOffset = buf.readUInt32LE(offset + 42);

    if (offset + 46 + nameLen + extraLen + commentLen > buf.length) {
      throw new ValidationError('Entrada truncada en el directorio central del archivo XLSX');
    }
    const name = buf.subarray(offset + 46, offset + 46 + nameLen).toString('utf-8');
    offset += 46 + nameLen + extraLen + commentLen;

    const lowerName = name.replace(/\\/g, '/').toLowerCase();
    if (
      lowerName.includes('vbaproject') ||
      lowerName.endsWith('.bin') ||
      lowerName.includes('externallinks') ||
      lowerName === 'xl/calcchain.xml'
    ) {
      throw new ValidationError('El archivo Excel contiene macros, cadenas de cálculo o vínculos externos no permitidos');
    }

    if (
      lowerName === 'xl/sharedstrings.xml' ||
      lowerName === 'xl/worksheets/sheet1.xml'
    ) {
      const remainingBudget = MAX_UNCOMPRESSED_BYTES - totalUncompressed;
      if (uncompressedSize > remainingBudget || remainingBudget <= 0) {
        throw new ValidationError('El archivo XLSX descomprimido excede el límite seguro permitido');
      }
      if (localHeaderOffset + 30 > buf.length || buf.readUInt32LE(localHeaderOffset) !== 0x04034b50) {
        throw new ValidationError('Cabecera ZIP inválida en el archivo XLSX');
      }
      const lNameLen = buf.readUInt16LE(localHeaderOffset + 26);
      const lExtraLen = buf.readUInt16LE(localHeaderOffset + 28);
      const dataStart = localHeaderOffset + 30 + lNameLen + lExtraLen;
      if (dataStart > buf.length || dataStart + compressedSize > buf.length) {
        throw new ValidationError('Datos comprimidos fuera de rango en el archivo XLSX');
      }
      const compressed = buf.subarray(dataStart, dataStart + compressedSize);
      let content: Buffer;
      if (method === 0) {
        if (compressed.length > remainingBudget) {
          throw new ValidationError('El archivo XLSX descomprimido excede el límite seguro permitido');
        }
        content = compressed;
      } else if (method === 8) {
        try {
          content = inflateRawSync(compressed, { maxOutputLength: remainingBudget });
        } catch {
          throw new ValidationError('El archivo XLSX está corrupto o excede el límite seguro de descompresión');
        }
      } else {
        throw new ValidationError('Método de compresión XLSX no soportado');
      }

      totalUncompressed += content.length;
      if (totalUncompressed > MAX_UNCOMPRESSED_BYTES) {
        throw new ValidationError('El archivo XLSX descomprimido excede el límite seguro permitido');
      }
      entries.set(lowerName, content);
    }
  }

  return entries;
}

function decodeXmlEntities(str: string): string {
  return str
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

function colRefToIndex(ref: string): number {
  const letters = ref.replace(/\d+/g, '').toUpperCase();
  if (!letters || letters.length > 3) {
    throw new ValidationError(`Referencia de columna XLSX fuera de rango: '${ref}'`);
  }
  let idx = 0;
  for (let i = 0; i < letters.length; i++) {
    idx = idx * 26 + (letters.charCodeAt(i) - 64);
  }
  const zeroBased = idx - 1;
  if (zeroBased < 0 || zeroBased > MAX_XLSX_COL_INDEX) {
    throw new ValidationError(`Referencia de columna XLSX fuera de rango: '${ref}'`);
  }
  return zeroBased;
}

function parseXlsxBuffer(raw: Buffer, options: SpreadsheetOptions): ParsedSpreadsheet {
  const entries = readZipEntries(raw);
  const sheetXmlBuf = entries.get('xl/worksheets/sheet1.xml');
  if (!sheetXmlBuf) {
    throw new ValidationError('No se encontró la hoja principal (sheet1) en el archivo XLSX');
  }
  const sheetXml = sheetXmlBuf.toString('utf-8');
  if (/<(?:[A-Za-z_][\w.-]*:)?f(?:\s|\/|>)/i.test(sheetXml)) {
    throw new ValidationError('El archivo Excel contiene fórmulas no permitidas; exporta solo valores sin fórmulas');
  }

  const sharedStrings: string[] = [];
  const ssBuf = entries.get('xl/sharedstrings.xml');
  if (ssBuf) {
    const ssXml = ssBuf.toString('utf-8');
    const siMatches = ssXml.match(/<si\b[^>]*>[\s\S]*?<\/si>/g) || [];
    for (const si of siMatches) {
      const textParts = [...si.matchAll(/<t(?:\s+[^>]*)?>([\s\S]*?)<\/t>/g)].map((m) => decodeXmlEntities(m[1]));
      sharedStrings.push(textParts.join(''));
    }
  }

  const matrix: string[][] = [];
  const rowRegex = /<row\b[^>]*?(?:\/>|>([\s\S]*?)<\/row>)/g;
  let rm: RegExpExecArray | null;
  while ((rm = rowRegex.exec(sheetXml)) !== null) {
    const rowInner = rm[1];
    if (!rowInner) continue;
    const cells: string[] = [];
    const cellRegex = /<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g;
    let m: RegExpExecArray | null;
    while ((m = cellRegex.exec(rowInner)) !== null) {
      const attrs = m[1];
      const inner = m[2];
      const refMatch = attrs.match(/\br="([A-Z]+\d+)"/i);
      const colIdx = refMatch ? colRefToIndex(refMatch[1]) : cells.length;
      if (colIdx > MAX_XLSX_COL_INDEX) {
        throw new ValidationError('El archivo XLSX excede el número máximo permitido de columnas');
      }
      if (inner === undefined) {
        cells[colIdx] = '';
        continue;
      }
      const typeMatch = attrs.match(/\bt="([^"]+)"/);
      const cellType = typeMatch ? typeMatch[1] : '';

      let value = '';
      if (cellType === 's') {
        const vMatch = inner.match(/<v>(\d+)<\/v>/);
        value = vMatch ? (sharedStrings[Number(vMatch[1])] ?? '') : '';
      } else if (cellType === 'inlineStr') {
        value = [...inner.matchAll(/<t(?:\s+[^>]*)?>([\s\S]*?)<\/t>/g)].map((t) => decodeXmlEntities(t[1])).join('');
      } else {
        const vMatch = inner.match(/<v>([\s\S]*?)<\/v>/);
        value = vMatch ? decodeXmlEntities(vMatch[1]) : '';
      }

      const trimmed = value.trim();
      if (matrix.length === 0) {
        assertSafeCellValue(trimmed);
      } else {
        assertSafeDataCell(trimmed, options);
      }
      cells[colIdx] = trimmed;
    }
    if (cells.some((c) => c && c.length > 0)) {
      matrix.push(cells);
    }
  }

  if (matrix.length < 2) {
    return { headers: [], rows: [] };
  }

  const headers = matrix[0].map((h) => (h || '').trim());
  const rows: Record<string, string>[] = [];
  for (let i = 1; i < matrix.length; i++) {
    const obj: Record<string, string> = {};
    for (let c = 0; c < headers.length; c++) {
      if (!headers[c]) continue;
      obj[headers[c]] = (matrix[i][c] || '').trim();
    }
    rows.push(obj);
  }

  return { headers: headers.filter(Boolean), rows };
}

export function parseSpreadsheet(
  fileName: string,
  content: Buffer | string,
  options: SpreadsheetOptions = {}
): ParsedSpreadsheet {
  assertAllowedImportFileName(fileName);
  const buf = Buffer.isBuffer(content) ? content : Buffer.from(content, 'utf-8');
  const isZip = buf.length >= 4 && buf[0] === 0x50 && buf[1] === 0x4b && buf[2] === 0x03 && buf[3] === 0x04;

  if (/\.xlsx$/i.test(fileName)) {
    if (!isZip) {
      throw new ValidationError('El archivo con extensión .xlsx no tiene estructura válida de Excel');
    }
    return parseXlsxBuffer(buf, options);
  }

  if (isZip) {
    throw new ValidationError('El contenido del archivo no corresponde a CSV UTF-8');
  }

  return parseCsvBuffer(buf, options);
}
