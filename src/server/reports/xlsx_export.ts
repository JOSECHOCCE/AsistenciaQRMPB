import { ValidationError } from '../contracts/errors.js';
import { buildZip, colLetter, escapeXml } from '../utils/xlsx_zip.js';
import {
  exportAttendance, exportClock, exportGateLabel, scopedClassroomLabel, type AttendanceReportContent,
} from './export_summary.js';

type Cell = string | number;
interface Sheet {
  name: string;
  rows: Iterable<Cell[]>;
  widths: number[];
  tabular?: boolean;
}

const NS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const PACKAGE_REL = 'http://schemas.openxmlformats.org/package/2006/relationships';
const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';

function worksheet({ rows, widths, tabular }: Sheet) {
  const parts: string[] = [];
  let rowNumber = 0;
  for (const row of rows) {
    rowNumber++;
    if (rowNumber > 1_048_576) throw new ValidationError('El detalle supera el límite de filas de Excel. Reduce el período.');
    const cells = row.map((value, index) => {
      const address = colLetter(index) + rowNumber;
      if (typeof value === 'number') return '<c r="' + address + '"><v>' + value + '</v></c>';
      const text = escapeXml(value.replace(/[^\u0009\u000a\u000d\u0020-\ud7ff\ue000-\ufffd\u{10000}-\u{10ffff}]/gu, ''));
      return '<c r="' + address + '" t="inlineStr"><is><t xml:space="preserve">' + text + '</t></is></c>';
    });
    parts.push('<row r="' + rowNumber + '">' + cells.join('') + '</row>');
  }
  const cols = widths.map((width, index) =>
    '<col min="' + (index + 1) + '" max="' + (index + 1) + '" width="' + width + '" customWidth="1"/>');
  const freeze = tabular ? '<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>' : '';
  const filter = tabular && rowNumber > 1 ? '<autoFilter ref="A1:' + colLetter(widths.length - 1) + rowNumber + '"/>' : '';
  return XML + '<worksheet xmlns="' + NS + '">' + freeze + '<cols>' + cols.join('') + '</cols><sheetData>' +
    parts.join('') + '</sheetData>' + filter + '</worksheet>';
}

export function generateAttendanceXlsx(content: AttendanceReportContent): Buffer {
  const { records, untaken } = exportAttendance(content);
  const gate = content.scope.context !== 'CLASSROOM';
  const classroom = content.scope.context !== 'GATE';
  const hour = exportClock(content.timezone ?? 'America/Lima');
  const classroomLabel = scopedClassroomLabel(content);
  const students = new Set(records.map((record) => record.studentId));
  const headers = ['Fecha', 'Código', 'Estudiante', 'Sección'];
  if (gate) headers.push('Estado en puerta', 'Hora de ingreso');
  if (classroom) headers.push('Estado en aula', 'Hora de registro');
  const detail = function* () {
    yield headers;
    for (const record of records) {
      const row = [record.schoolDay, record.studentCode, record.studentLabel, record.sectionName];
      if (gate) row.push(exportGateLabel(record), hour(record.gate?.recordedAt));
      if (classroom) row.push(classroomLabel(record), hour(record.classroom?.recordedAt));
      yield row;
    }
  };
  const sheets: Sheet[] = [
    {
      name: 'Resumen', widths: [26, 62],
      rows: [
        ['Colegio', content.schoolName],
        ['Control', content.scope.context === 'BOTH' ? 'Puerta y Aula' : gate ? 'Puerta' : 'Aula'],
        ['Alcance', content.scope.studentLabel ?? content.scope.sectionLabel ?? 'Todo el colegio'],
        ['Desde', content.period.from], ['Hasta', content.period.to],
        ['Estudiantes con registros', students.size], ['Registros', records.length],
        ['Listas no tomadas', untaken.length],
        ['Generado', content.generatedAt], ['Responsable', content.generatedByName ?? ''],
      ],
    },
    {
      name: 'Detalle', rows: detail(), tabular: true,
      widths: [14, 18, 39, 25, ...headers.slice(4).map(() => 23)],
    },
  ];
  if (untaken.length) sheets.push({
    name: 'Listas no tomadas', tabular: true, widths: [14, 36, 22],
    rows: [
      ['Fecha', 'Sección', 'Estudiantes esperados'],
      ...untaken.map((list) => [list.schoolDay, list.sectionName, list.expectedCount]),
    ],
  });

  const members: { name: string; content: Buffer }[] = [];
  const add = (name: string, value: string) => members.push({ name, content: Buffer.from(value, 'utf8') });
  const paths = sheets.map((_, index) => 'worksheets/sheet' + (index + 1) + '.xml');
  add('[Content_Types].xml', XML + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
    '<Default Extension="xml" ContentType="application/xml"/>' +
    '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
    paths.map((path) => '<Override PartName="/xl/' + path + '" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>').join('') +
    '</Types>');
  add('_rels/.rels', XML + '<Relationships xmlns="' + PACKAGE_REL +
    '"><Relationship Id="rId1" Type="' + REL + '/officeDocument" Target="xl/workbook.xml"/></Relationships>');
  add('xl/workbook.xml', XML + '<workbook xmlns="' + NS + '" xmlns:r="' + REL + '"><bookViews><workbookView/></bookViews><sheets>' +
    sheets.map((sheet, index) => '<sheet name="' + escapeXml(sheet.name) + '" sheetId="' + (index + 1) + '" r:id="rId' + (index + 1) + '"/>').join('') +
    '</sheets></workbook>');
  add('xl/_rels/workbook.xml.rels', XML + '<Relationships xmlns="' + PACKAGE_REL + '">' +
    paths.map((path, index) => '<Relationship Id="rId' + (index + 1) + '" Type="' + REL + '/worksheet" Target="' + path + '"/>').join('') +
    '</Relationships>');
  sheets.forEach((sheet, index) => add('xl/' + paths[index], worksheet(sheet)));
  return buildZip(members);
}
