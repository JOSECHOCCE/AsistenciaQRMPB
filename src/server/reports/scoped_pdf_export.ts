import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { AttendanceDetailItem } from '../contracts/dtos/report.js';
import type { ReportExportSection } from '../contracts/dtos/school_reports.js';
import { buildZip } from '../utils/xlsx_zip.js';
import { pdfText, serializePdf } from './pdf_export.js';
import {
  exportAttendance, exportClock, exportGateLabel, scopedClassroomLabel,
  type AttendanceReportContent, type ReportRosterMember,
} from './export_summary.js';

const PAGE_WIDTH = 595.28;
const PAGE_HEIGHT = 841.89;
const MARGIN = 28.35;
const WIDTH = PAGE_WIDTH - 2 * MARGIN;
const ROW_HEIGHT = 14.74;
const TABLE_BOTTOM = 790;
const ACCENT = '.45 .15 .25';
const TEXT = '.13 .12 .15';
const MUTED = '.35 .31 .35';
const LINE = '.8 .76 .78';
const REGULAR_WIDTHS = [278,278,355,556,556,889,667,191,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,278,278,584,584,584,556,1015,667,667,722,722,667,611,778,722,278,500,667,556,833,722,778,667,778,722,667,611,722,667,944,667,667,611,278,278,278,469,556,333,556,556,500,556,556,278,556,556,222,222,500,222,833,556,556,556,556,333,500,278,556,500,722,500,500,500,334,260,334,584];
const BOLD_WIDTHS = [278,333,474,556,556,889,722,238,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,333,333,584,584,584,611,975,722,722,722,722,667,611,778,722,278,556,722,611,833,722,778,667,778,722,667,611,722,667,944,667,667,611,333,278,333,584,556,333,556,611,556,611,556,333,611,611,278,278,556,278,889,611,611,611,611,389,556,333,611,556,778,556,556,500,389,280,389,584];
const TITLES = {
  school: 'Reporte de todo el colegio', shift: 'Reporte por turno', grade: 'Reporte de grado completo',
  section: 'Reporte de sección', student: 'Reporte de estudiante',
};
const PERIODS = { DAY: 'Día', WEEK: 'Semana', MONTH: 'Mes', YEAR: 'Año lectivo' };
const CONTROL: Record<string, string> = { GATE: 'Puerta', CLASSROOM: 'Aula', BOTH: 'Puerta y Aula' };
const dayLabel = (day: string) => day.slice(8, 10) + '/' + day.slice(5, 7) + '/' + day.slice(0, 4);
const number = new Intl.NumberFormat('es-PE').format;

type Column = { title: string; width: number; right?: boolean };
type Group = { label: string; index: number; count: number };
type Fact = { row: AttendanceDetailItem; gate: string; classroom: string };
type Metric = { title: string; label: string; channel: 'gate' | 'classroom' };
type Table = { columns: Column[]; rows: string[][]; groups?: Group[]; title?: string };

const GATE: Metric[] = [
  { title: 'A tiempo', label: 'A tiempo', channel: 'gate' },
  { title: 'Tard.', label: 'Tardanza', channel: 'gate' },
  { title: 'Sin ing.', label: 'Sin ingreso', channel: 'gate' },
  { title: 'Otros', label: '*', channel: 'gate' },
];
const AULA: Metric[] = [
  { title: 'Pres.', label: 'Presente', channel: 'classroom' },
  { title: 'No reg.', label: 'No registrado', channel: 'classroom' },
  { title: 'Pend.', label: 'Pendiente', channel: 'classroom' },
  { title: 'Otros', label: '*', channel: 'classroom' },
];

function width(value: string, size: number, bold = false) {
  const widths = bold ? BOLD_WIDTHS : REGULAR_WIDTHS;
  return [...value.normalize('NFD').replace(/\p{M}/gu, '')].reduce((total, char) =>
    total + (widths[char.charCodeAt(0) - 32] ?? (char === '—' || char === '…' ? 1000 : 556)), 0) * size / 1000;
}

function wrap(value: string, limit: number) {
  const lines: string[] = [];
  let current = '';
  for (const word of value.trim().split(/\s+/u)) {
    const candidate = (current ? current + ' ' : '') + word;
    if (width(candidate, 9) <= limit) {
      current = candidate;
      continue;
    }
    if (current) lines.push(current);
    current = '';
    for (const character of word) {
      if (width(current + character, 9) > limit && current) {
        lines.push(current);
        current = '';
      }
      current += character;
    }
  }
  return [...lines, current];
}

function fit(value: string, limit: number, size: number, bold = false) {
  const clean = value.replace(/\s/g, ' ');
  if (width(clean, size, bold) <= limit) return clean;
  let shortened = '';
  for (const character of clean) {
    if (width(shortened + character + '…', size, bold) > limit) break;
    shortened += character;
  }
  return shortened.trimEnd() + '…';
}

function text(x: number, top: number, value: string, size = 9, bold = false, color = TEXT, right = false) {
  const left = right ? x - width(value, size, bold) : x;
  return 'BT /F' + (bold ? 2 : 1) + ' ' + size + ' Tf ' + color + ' rg 1 0 0 1 ' +
    left.toFixed(2) + ' ' + (PAGE_HEIGHT - top).toFixed(2) + ' Tm (' + pdfText(value) + ') Tj ET';
}

function shade(top: number, height: number, color: string) {
  return color + ' rg ' + MARGIN + ' ' + (PAGE_HEIGHT - top - height).toFixed(2) + ' ' + WIDTH + ' ' + height + ' re f';
}

function rule(top: number, color = LINE, thickness = .35) {
  const y = (PAGE_HEIGHT - top).toFixed(2);
  return color + ' RG ' + thickness + ' w ' + MARGIN + ' ' + y + ' m ' + (PAGE_WIDTH - MARGIN) + ' ' + y + ' l S';
}

let crest: Buffer | null | undefined;
function reportCrest(schoolName: string) {
  const name = schoolName.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9 ]/g, '').trim();
  if (!/^(?:iep\s+)?maria parado de bellido(?:\s+ayacucho)?$/.test(name)) return null;
  if (crest === undefined) {
    try { crest = readFileSync(join(process.cwd(), 'public', 'workspace', 'report-export', 'school-crest.jpg')); }
    catch { crest = null; }
  }
  return crest;
}

function groupBy<T>(items: Iterable<T>, key: (value: T) => string) {
  const groups = new Map<string, T[]>();
  for (const row of items) {
    const id = key(row);
    const existing = groups.get(id);
    if (existing) existing.push(row);
    else groups.set(id, [row]);
  }
  return groups;
}

function count(facts: Fact[], metrics: Metric[]) {
  const counts = new Map<string, number>();
  for (const fact of facts) {
    for (const channel of ['gate', 'classroom'] as const) {
      const label = fact[channel];
      if (!label) continue;
      const known = metrics.some((metric) => metric.channel === channel && metric.label === label);
      const key = channel + '/' + (known ? label : '*');
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
  }
  return metrics.map((metric) => number(counts.get(metric.channel + '/' + metric.label) ?? 0));
}

function snapshotMember(row: AttendanceDetailItem): ReportRosterMember {
  return {
    studentId: row.studentId, studentCode: row.studentCode, studentLabel: row.studentLabel,
    sectionId: row.sectionId, from: row.schoolDay, to: row.schoolDay,
  };
}

function sectionName(section: ReportExportSection | undefined, fallback = '—') {
  return section ? section.gradeName + ' · ' + section.sectionName : fallback;
}

function attendanceTables(content: AttendanceReportContent): Table[] {
  const layout = content.layout!;
  const { records, untaken } = exportAttendance(content);
  const { from, to } = content.period;
  const bySection = new Map(layout.sections.map((item) => [item.id, item]));
  const hasGate = content.scope.context !== 'CLASSROOM';
  const hasAula = content.scope.context !== 'GATE';
  const metrics = [...(hasGate ? GATE : []), ...(hasAula ? AULA : [])];
  const classroomLabel = scopedClassroomLabel(content);
  const hour = exportClock(content.timezone ?? 'America/Lima');
  const facts = records.map((row) => {
    const label = hasAula ? classroomLabel(row) : '';
    return {
      row, gate: hasGate && (row.gate || row.gateMissingState) ? exportGateLabel(row) : '',
      classroom: label === 'Lista no tomada' || label === 'Sin registro' ? '' : label,
    };
  });

  function metricTable(title: string | undefined, leading: Column[], rows: string[][]): Table {
    const free = WIDTH - leading.reduce((sum, col) => sum + col.width, 0);
    const groups = [
      ...(hasGate ? [{ label: 'Puerta', index: leading.length, count: GATE.length }] : []),
      ...(hasAula ? [{ label: 'Aula', index: leading.length + (hasGate ? GATE.length : 0), count: AULA.length }] : []),
    ];
    return { title, groups, columns: [...leading, ...metrics.map((metric) =>
      ({ title: metric.title, width: free / metrics.length, right: true }))], rows };
  }

  function dailyTable(title: string | undefined, leading: Column[], rows: string[][]): Table {
    const free = WIDTH - leading.reduce((sum, col) => sum + col.width, 0);
    const headings = [...(hasGate ? ['Puerta'] : []), ...(hasAula ? ['Aula'] : [])];
    return { title, columns: [...leading, ...headings.map((heading) => ({ title: heading, width: free / headings.length }))], rows };
  }

  function dailyCells(fact?: Fact, coverage = false) {
    const joined = (label: string, time?: string | null) => label && time ? label + ' · ' + hour(time).slice(0, 5) : label || '—';
    return [
      ...(hasGate ? [joined(fact?.gate ?? '', fact?.row.gate?.recordedAt)] : []),
      ...(hasAula ? [coverage ? '— · Lista no tomada' : joined(fact?.classroom ?? '', fact?.row.classroom?.recordedAt)] : []),
    ];
  }

  const months = (day: string) => day.slice(0, 7);
  if (layout.kind === 'student') {
    const entries = new Map<string, { date: string; section: string; fact?: Fact; coverage: boolean }>();
    for (const fact of facts) {
      const { row } = fact;
      entries.set(row.schoolDay + '/' + row.sectionId, {
        date: row.schoolDay, section: sectionName(bySection.get(row.sectionId), row.sectionName), fact, coverage: false,
      });
    }
    for (const list of untaken) {
      const key = list.schoolDay + '/' + list.sectionId;
      const entry = entries.get(key);
      if (!entry?.fact?.classroom) entries.set(key, {
        date: list.schoolDay, section: sectionName(bySection.get(list.sectionId), list.sectionName), fact: entry?.fact, coverage: true,
      });
    }
    const tables: Table[] = [];
    if (layout.periodPreset === 'YEAR') {
      const byMonth = groupBy(facts, (fact) => months(fact.row.schoolDay));
      const periods = [...new Set([...entries.values()].map((entry) => months(entry.date)))].sort();
      tables.push(metricTable('Resumen por mes', [{ title: 'Mes', width: 91 }],
        periods.map((month) => [month, ...count(byMonth.get(month) ?? [], metrics)])));
    }
    tables.push(dailyTable('Historial por jornada', [{ title: 'Fecha', width: 76 }, { title: 'Sección', width: 89 }],
      [...entries.values()].sort((a, b) => a.date.localeCompare(b.date)).map((entry) =>
        [dayLabel(entry.date), entry.section, ...dailyCells(entry.fact, entry.coverage)])));
    return tables;
  }

  const memberKey = (row: { sectionId: string; studentId: string }) => row.sectionId + '/' + row.studentId;
  const roster = new Map(layout.roster.map((member) => [memberKey(member), member]));
  for (const fact of facts) if (!roster.has(memberKey(fact.row))) roster.set(memberKey(fact.row), snapshotMember(fact.row));
  const covered = new Set(untaken.map((list) => list.sectionId + '/' + list.schoolDay));

  function nominal(title?: string) {
    const byStudent = groupBy(facts, ({ row }) => memberKey(row));
    const showSection = layout.kind !== 'section';
    const columns = [{ title: 'N.º', width: 35, right: true },
      ...(showSection ? [{ title: 'Sección', width: 72 }] : []),
      { title: 'Apellidos y nombres', width: from === to ? 230 : 152 }];
    const ordered = [...roster.values()].sort((a, b) =>
      sectionName(bySection.get(a.sectionId)).localeCompare(sectionName(bySection.get(b.sectionId)), 'es-PE', { numeric: true }) ||
      a.studentLabel.localeCompare(b.studentLabel, 'es-PE') || a.studentId.localeCompare(b.studentId));
    const rows = ordered.map((member, index) => {
      const details = byStudent.get(memberKey(member)) ?? [];
      const prefix = [String(index + 1),
        ...(showSection ? [sectionName(bySection.get(member.sectionId), details[0]?.row.sectionName)] : []), member.studentLabel];
      return [...prefix, ...(from === to
        ? dailyCells(details[0], covered.has(member.sectionId + '/' + from) && !details[0]?.classroom)
        : count(details, metrics))];
    });
    return from === to ? dailyTable(title, columns, rows) : metricTable(title, columns, rows);
  }

  if (layout.kind === 'section' || layout.kind === 'grade') return [nominal()];

  function rollup(title: string, heading: string, key: (section: ReportExportSection) => string) {
    const keys = groupBy(layout.sections, key);
    const factsByGroup = groupBy(facts, ({ row }) => {
      const section = bySection.get(row.sectionId);
      return section ? key(section) : '—';
    });
    const membersByGroup = groupBy(roster.values(), (member) => {
      const section = bySection.get(member.sectionId);
      return section ? key(section) : '—';
    });
    return metricTable(title, [{ title: heading, width: 126 }, { title: 'Estud.', width: 49, right: true }],
      [...keys.keys()].map((group) => [
        group, number(new Set(membersByGroup.get(group)?.map((member) => member.studentId)).size),
        ...count(factsByGroup.get(group) ?? [], metrics),
      ]));
  }

  const tables = layout.kind === 'school'
    ? [rollup('Asistencia de estudiantes por turno', 'Turno', (section) => section.levelName + ' · ' + section.shiftName)]
    : [
      rollup('Asistencia de estudiantes por grado', 'Grado', (section) => section.gradeName),
      rollup('Totales de estudiantes por sección', 'Sección', (section) => sectionName(section)),
    ];
  if (layout.kind === 'school' && from !== to) {
    const bucket = layout.periodPreset === 'MONTH' ? (day: string) => {
      const value = new Date(day + 'T00:00:00Z');
      value.setUTCDate(value.getUTCDate() - (value.getUTCDay() + 6) % 7);
      return 'Semana del ' + dayLabel(value.toISOString().slice(0, 10));
    } : layout.periodPreset === 'WEEK' ? dayLabel : months;
    const evolution = groupBy([...facts].sort((a, b) => a.row.schoolDay.localeCompare(b.row.schoolDay)), ({ row }) => bucket(row.schoolDay));
    tables.push(metricTable('Evolución del período', [{ title: 'Período', width: 126 }],
      [...evolution].map(([key, rows]) => [key, ...count(rows, metrics)])));
  }
  if (layout.includeNominal) tables.push(nominal('Detalle de estudiantes'));
  return tables;
}

export function generateScopedAttendancePdf(content: AttendanceReportContent): string {
  const layout = content.layout!;
  const logo = reportCrest(content.schoolName);
  const left = logo ? MARGIN + 53 : MARGIN;
  const right = PAGE_WIDTH - MARGIN;
  const context = CONTROL[content.scope.context] ?? 'Asistencia';
  const period = (layout.periodPreset ? PERIODS[layout.periodPreset] + ' · ' : '') + dayLabel(content.period.from) +
    (content.period.from === content.period.to ? '' : '–' + dayLabel(content.period.to));
  const title = layout.familyCopy ? 'Informe individual de asistencia' : TITLES[layout.kind];
  const scopeLabel = [content.scope.sectionLabel, content.scope.studentLabel].filter(Boolean).join(' · ');
  const students = new Set([...layout.roster.map((member) => member.studentId), ...content.records.map((row) => row.studentId)]).size;
  const noLists = content.scope.context !== 'GATE' ? content.untakenClassroomLists?.length ?? 0 : 0;
  const streams: string[][] = [];
  let page: string[] = [];
  let cursor = 0;
  function beginPage() {
    page = [
      ...(logo ? ['q 42.52 0 0 42.52 ' + MARGIN + ' ' + (PAGE_HEIGHT - 73.7) + ' cm /Crest Do Q'] : []),
      text(left, 41, fit(content.schoolName, WIDTH - 199, 9, true), 9, true, ACCENT),
      text(left, 61, title, 14, true),
      text(left, 77, fit(scopeLabel, WIDTH - (left - MARGIN), 9), 9, false, MUTED),
      text(right, 41, context, 9, true, ACCENT, true),
      text(right, 61, period, 8, false, MUTED, true),
      rule(91, ACCENT, .65),
      text(MARGIN, 108, number(students) + (students === 1 ? ' estudiante' : ' estudiantes'), 9, true, ACCENT),
    ];
    if (noLists) page.push(text(right, 108, 'Listas no tomadas · ' + number(noLists), 8.5, false, MUTED, true));
    streams.push(page);
    cursor = 119;
  }
  beginPage();

  for (const table of attendanceTables(content)) {
    const headings = () => {
      if (table.title) {
        page.push(text(MARGIN, cursor + 11, table.title, 10, true));
        cursor += 17;
      }
      if (table.groups?.length) {
        for (const group of table.groups) {
          const start = MARGIN + table.columns.slice(0, group.index).reduce((sum, col) => sum + col.width, 0);
          const span = table.columns.slice(group.index, group.index + group.count).reduce((sum, col) => sum + col.width, 0);
          page.push(text(start + (span - width(group.label, 8, true)) / 2, cursor + 9, group.label, 8, true, ACCENT));
        }
        cursor += 12;
      }
      page.push(shade(cursor, 19, '.95 .92 .93'));
      let x = MARGIN;
      for (const col of table.columns) {
        page.push(text(x + (col.right ? col.width - 4 : 4), cursor + 13,
          fit(col.title, col.width - 8, 8, true), 8, true, TEXT, col.right));
        x += col.width;
      }
      cursor += 19;
      page.push(rule(cursor));
    };
    if (cursor > TABLE_BOTTOM - 67) beginPage();
    headings();
    if (!table.rows.length) {
      page.push(text(MARGIN + 4, cursor + 13, 'Sin registros para este período.', 9, false, MUTED));
      cursor += 23;
    }
    for (const [index, row] of table.rows.entries()) {
      const cells = table.columns.map((col, i) => wrap(row[i] ?? '', col.width - 8));
      const height = ROW_HEIGHT + (Math.max(...cells.map((cell) => cell.length)) - 1) * 10.5;
      if (cursor + height > TABLE_BOTTOM) { beginPage(); headings(); }
      if (index % 2) page.push(shade(cursor, height, '.98 .97 .975'));
      let x = MARGIN;
      for (const [i, col] of table.columns.entries()) {
        for (const [line, value] of cells[i].entries()) {
          const color = /^(Sin ingreso|No registrado|Tardanza|Pendiente)/.test(value) ? ACCENT : TEXT;
          page.push(text(x + (col.right ? col.width - 4 : 4), cursor + 10.4 + 10.5 * line, value, 9, false, color, col.right));
        }
        x += col.width;
      }
      cursor += height;
    }
    page.push(rule(cursor));
    cursor += 15;
  }

  const legend = [
    ...(content.scope.context !== 'CLASSROOM' ? ['Tard. = Tardanza · Sin ing. = Sin ingreso.'] : []),
    ...(content.scope.context !== 'GATE' ? [layout.familyCopy
      ? 'No registrado indica una lista de Aula cerrada sin marca para el estudiante.'
      : 'Pres. = Presente · No reg. = No registrado · Pend. = Pendiente.'] : []),
  ].join(' ');
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>', '',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>',
  ];
  if (logo) {
    // ASCII hex keeps the image stream compatible with the existing TEXT storage for PDFs.
    const image = logo.toString('hex') + '>';
    objects.push('<< /Type /XObject /Subtype /Image /Width 120 /Height 120 /ColorSpace /DeviceRGB /BitsPerComponent 8' +
      ' /Filter [/ASCIIHexDecode /DCTDecode] /Length ' + image.length + ' >>\nstream\n' + image + '\nendstream');
  }
  const pageIds = streams.map((_, index) => objects.length + 1 + index * 2);
  objects[1] = '<< /Type /Pages /Count ' + pageIds.length + ' /Kids [' + pageIds.map((id) => id + ' 0 R').join(' ') + '] >>';
  streams.forEach((commands, index) => {
    const id = pageIds[index];
    const body = [...commands, rule(798),
      text(MARGIN, 809, fit(legend, WIDTH, 7.4), 7.4, false, MUTED),
      text(MARGIN, 821, 'Emitido · ' + dayLabel(content.generatedAt.slice(0, 10)), 7.8, false, MUTED),
      text(right, 821, 'Página ' + (index + 1) + ' de ' + streams.length, 7.8, false, MUTED, true),
    ].join('\n');
    const resources = '/Font << /F1 3 0 R /F2 4 0 R >>' + (logo ? ' /XObject << /Crest 5 0 R >>' : '');
    objects.push('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ' + PAGE_WIDTH + ' ' + PAGE_HEIGHT + '] /Resources << ' +
      resources + ' >> /Contents ' + (id + 1) + ' 0 R >>', '<< /Length ' + body.length + ' >>\nstream\n' + body + '\nendstream');
  });
  return serializePdf(objects);
}

export function generateIndividualReportZip(content: AttendanceReportContent) {
  const layout = content.layout!;
  const roster = groupBy(layout.roster, (member) => member.studentId);
  const byStudent = groupBy(content.records, (record) => record.studentId);
  const files = [...roster].map(([studentId, memberships], index) => {
    const member = memberships[0];
    const eligible = (sectionId: string, date: string) => memberships.some((item) =>
      item.sectionId === sectionId && item.from <= date && item.to >= date);
    const pdf = generateScopedAttendancePdf({
      ...content,
      scope: { ...content.scope, studentLabel: member.studentLabel },
      records: (byStudent.get(studentId) ?? []).filter((row) => eligible(row.sectionId, row.schoolDay)),
      untakenClassroomLists: content.untakenClassroomLists?.filter((list) => eligible(list.sectionId, list.schoolDay)),
      layout: { ...layout, roster: memberships, kind: 'student', familyCopy: true, includeNominal: false },
    });
    const code = member.studentCode.replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 50);
    return { name: 'ficha-' + String(index + 1).padStart(3, '0') + (code ? '-' + code : '') + '.pdf',
      content: Buffer.from(pdf, 'latin1') };
  });
  return buildZip(files);
}
