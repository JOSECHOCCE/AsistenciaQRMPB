import { exportAttendance, type AttendanceReportContent } from './export_summary.js';

export type AttendancePdfOptions = AttendanceReportContent;

// The persisted text represents PDF bytes as Latin-1. The download uses that encoding.
export function pdfText(value: string): string {
  const punctuation: Record<string, number> = {
    '€': 128, '…': 133, '‘': 145, '’': 146, '“': 147, '”': 148, '–': 150, '—': 151,
  };
  const latin = [...value.normalize('NFC').replace(/\s/g, ' ')].map((character) => {
    if (character in punctuation) return String.fromCharCode(punctuation[character]);
    const point = character.codePointAt(0) ?? 0;
    return point >= 32 && point <= 255 ? character : '?';
  }).join('');
  return latin.replace(/[\\()]/g, (character) => '\\' + character);
}

function attendanceLines(options: AttendancePdfOptions): string[] {
  const { records, untaken } = exportAttendance(options);
  const lines = [
    'REPORTE INSTITUCIONAL DE ASISTENCIA ESCOLAR',
    `Institución Educativa: ${options.schoolName}`,
    `Período: ${options.period.from} a ${options.period.to}`,
    `Alcance: ${options.scope.sectionLabel || 'Todas las secciones'}`,
    `Alumno: ${options.scope.studentLabel || 'Todos'} · Control: ${options.scope.context}`,
    `Fecha de Emisión: ${options.generatedAt}`,
    `Responsable: ${options.generatedByName || 'Personal Institucional Autorizado'}`,
    `Total registros: ${records.length}`,
    '',
  ];
  if (untaken.length) {
    lines.push(`Listas no tomadas: ${untaken.length}`);
    for (const list of untaken) {
      lines.push(`${list.schoolDay} · ${list.sectionName} · ${list.expectedCount} esperados · Lista no tomada`);
    }
    lines.push('');
  }
  if (!records.length && !untaken.length) lines.push('No se encontraron registros para el período y los filtros seleccionados.');
  for (const [index, row] of records.entries()) {
    lines.push(`${index + 1}. [${row.schoolDay}] ${row.studentCode} - ${row.studentLabel} (${row.sectionName})`);
    if (options.scope.context !== 'CLASSROOM') {
      const state = row.gate?.state || row.gateMissingState || 'N/A';
      const punctuality = row.gate?.punctuality ? ` · ${row.gate.punctuality}` : '';
      lines.push(`   Puerta: ${state}${punctuality}`);
    }
    if (options.scope.context !== 'GATE') {
      const status = row.classroom?.presence ||
        (row.classSessionState === 'CLOSED' ? 'No registrado' : 'Pendiente');
      const punctuality = row.classroom?.punctuality ? ` · ${row.classroom.punctuality}` : '';
      const justification = row.classroom?.justification && row.classroom.justification !== 'NONE'
        ? ` · ${row.classroom.justification}` : '';
      lines.push(`   Aula: ${status}${punctuality}${justification}`);
    }
  }
  return lines.flatMap((line) => line.match(/.{1,88}/gu) ?? ['']);
}

export function generateAttendancePdf(options: AttendancePdfOptions): string {
  const lines = attendanceLines(options);
  const perPage = 52;
  const pageCount = Math.ceil(lines.length / perPage);
  const pageIds = Array.from({ length: pageCount }, (_, index) => 5 + index * 2);
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    `<< /Type /Pages /Count ${pageCount} /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] >>`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
    `<< /Title (Reporte institucional de asistencia escolar) /Author (${pdfText(options.generatedByName || 'Sistema')}) >>`,
  ];
  for (const [index, id] of pageIds.entries()) {
    const text = lines.slice(index * perPage, (index + 1) * perPage)
      .map((line) => `(${pdfText(line)}) Tj\nT*`).join('\n');
    const stream = `BT\n/F1 10 Tf\n13 TL\n44 748 Td\n${text}\nET\n`;
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${id + 1} 0 R >>`);
    objects.push(`<< /Length ${stream.length} >>\nstream\n${stream}endstream`);
  }

  return serializePdf(objects, 4);
}

export function serializePdf(objects: string[], infoId?: number): string {
  let pdf = '%PDF-1.4\n%âãÏÓ\n';
  const offsets = [0];
  for (const [index, object] of objects.entries()) {
    offsets.push(pdf.length);
    pdf += `${index + 1} 0 obj\n${object}\nendobj\n`;
  }
  const startXref = pdf.length;
  const entries = offsets.slice(1).map((offset) => `${String(offset).padStart(10, '0')} 00000 n \n`).join('');
  pdf += `xref\n0 ${offsets.length}\n0000000000 65535 f \n${entries}`;
  const info = infoId ? ' /Info ' + infoId + ' 0 R' : '';
  pdf += `trailer\n<< /Size ${offsets.length} /Root 1 0 R${info} >>\nstartxref\n${startXref}\n%%EOF\n`;
  return pdf;
}
