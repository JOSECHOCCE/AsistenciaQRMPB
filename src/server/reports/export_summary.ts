import type { AttendanceDetailItem, UntakenClassroomList } from '../contracts/dtos/report.js';
import type { ReportExportPreview, ReportExportSection, ReportPeriodPreset } from '../contracts/dtos/school_reports.js';

export interface ReportRosterMember {
  studentId: string;
  studentCode: string;
  studentLabel: string;
  sectionId: string;
  from: string;
  to: string;
}

export interface ReportPrintLayout {
  kind: 'school' | 'shift' | 'grade' | 'section' | 'student';
  periodPreset?: ReportPeriodPreset;
  includeNominal?: boolean;
  sections: ReportExportSection[];
  roster: ReportRosterMember[];
  familyCopy?: boolean;
}

export interface AttendanceReportContent {
  schoolName: string;
  period: { from: string; to: string };
  scope: { sectionLabel?: string | null; studentLabel?: string | null; context: string };
  generatedAt: string;
  generatedByName?: string | null;
  timezone?: string;
  records: AttendanceDetailItem[];
  untakenClassroomLists?: UntakenClassroomList[];
  layout?: ReportPrintLayout;
}

const detailKey = (item: AttendanceDetailItem) => item.studentId + '/' + item.sectionId + '/' + item.schoolDay;

export function combineAttendanceRecords(gate: AttendanceDetailItem[], classroom: AttendanceDetailItem[]) {
  const merged = new Map(gate.map((row) => [detailKey(row), row]));
  for (const row of classroom) {
    const key = detailKey(row);
    const match = merged.get(key);
    merged.set(key, match
      ? { ...row, gate: match.gate, gateMissingState: match.gateMissingState }
      : { ...row, gate: null, gateMissingState: null });
  }
  return [...merged.values()].sort((a, b) => b.schoolDay.localeCompare(a.schoolDay) ||
    a.studentLabel.localeCompare(b.studentLabel, 'es-PE') || a.sectionId.localeCompare(b.sectionId));
}

const listKey = (sectionId: string, schoolDay: string) => sectionId + '/' + schoolDay;

export function exportAttendance({ scope, records, untakenClassroomLists, layout }: AttendanceReportContent) {
  const untaken = scope.context === 'GATE' ? [] : untakenClassroomLists ?? [];
  if (!untaken.length || (scope.context !== 'CLASSROOM' && !layout)) return { records, untaken };
  const dates = new Set(untaken.map((list) => listKey(list.sectionId, list.schoolDay)));
  return {
    records: records.filter((item) => item.classroom || !dates.has(listKey(item.sectionId, item.schoolDay)) ||
      (scope.context === 'BOTH' && (item.gate || item.gateMissingState))),
    untaken,
  };
}

const gateLabels: Record<string, string> = {
  ON_TIME: 'A tiempo', LATE: 'Tardanza', UNDETERMINED: 'Sin clasificación',
  NO_ENTRY: 'Sin ingreso', EXEMPT: 'Exento', PENDING: 'Por ingresar',
};
const classroomLabels: Record<string, string> = {
  PRESENT: 'Presente', ABSENT: 'Ausencia histórica', EXEMPT: 'Exento',
  PENDING: 'Pendiente', PENDING_REVIEW: 'En revisión', INVALIDATED: 'Sin registrar',
};

export function exportGateLabel(record: AttendanceDetailItem) {
  return record.gate
    ? gateLabels[record.gate.punctuality] ?? 'Sin clasificación'
    : gateLabels[record.gateMissingState ?? ''] ?? 'Sin registro';
}

export function exportClassroomLabel(record: AttendanceDetailItem) {
  return classroomLabels[record.classroom?.presence ?? ''] ??
    (record.classSessionState === 'CLOSED' ? 'Sin registrar' : 'Pendiente');
}

export function scopedClassroomLabel(content: AttendanceReportContent) {
  const untaken = new Set(content.untakenClassroomLists?.map((list) => listKey(list.sectionId, list.schoolDay)));
  return (record: AttendanceDetailItem) => {
    if (!content.layout) return exportClassroomLabel(record);
    if (!record.classroom && untaken.has(listKey(record.sectionId, record.schoolDay))) return 'Lista no tomada';
    if (!record.classroom && !record.classSessionState) return 'Sin registro';
    const label = exportClassroomLabel(record);
    return label === 'Sin registrar' ? 'No registrado' : label;
  };
}

export function exportClock(timezone: string) {
  const formatter = new Intl.DateTimeFormat('es-PE', {
    timeZone: timezone, hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
  });
  return (date?: string | null) => date ? formatter.format(new Date(date)) : '';
}

export function buildReportExportPreview(
  content: AttendanceReportContent,
  sections: ReportExportSection[],
  selection: { shiftId?: string; gradeId?: string; sectionId?: string; studentId?: string },
): ReportExportPreview {
  const { records, untaken } = exportAttendance(content);
  const isGate = content.scope.context === 'GATE';
  const classStatus = scopedClassroomLabel(content);
  const status = isGate ? exportGateLabel : classStatus;
  const both = content.scope.context === 'BOTH';
  const people = new Set(records.map((record) => record.studentId));
  for (const member of content.layout?.roster ?? []) people.add(member.studentId);
  const rows: ReportExportPreview['rows'] = [];
  if (selection.studentId) {
    const hour = exportClock(content.timezone ?? 'America/Lima');
    const visits = records.map((record) => ({
      day: record.schoolDay,
      label: both ? 'Puerta · ' + exportGateLabel(record) + ' / Aula · ' + classStatus(record) : status(record),
      value: both ? [hour(record.gate?.recordedAt) || '—', hour(record.classroom?.recordedAt) || '—'].join(' / ')
        : hour(isGate ? record.gate?.recordedAt : record.classroom?.recordedAt) || '—',
    }));
    const represented = new Set(records.map((record) => listKey(record.sectionId, record.schoolDay)));
    const missing = untaken.filter((list) => !both || !represented.has(listKey(list.sectionId, list.schoolDay)))
      .map((list) => ({ day: list.schoolDay, label: 'Lista no tomada', value: '—' }));
    [...visits, ...missing].sort((first, second) => second.day.localeCompare(first.day)).slice(0, 4)
      .forEach((item) => rows.push({ label: item.day.slice(8) + '/' + item.day.slice(5, 7) + ' · ' + item.label, value: item.value }));
  } else if (selection.sectionId || selection.gradeId) {
    const counts = new Map<string, number>();
    for (const record of records) {
      const labels = both ? ['Puerta · ' + exportGateLabel(record), 'Aula · ' + classStatus(record)] : [status(record)];
      for (const label of labels) counts.set(label, (counts.get(label) ?? 0) + 1);
    }
    for (const [label, value] of [...counts].slice(0, 4)) rows.push({ label, value });
  } else {
    const sectionById = new Map(sections.map((section) => [section.id, section]));
    const groups = new Map<string, Set<string>>();
    for (const record of records) {
      const section = sectionById.get(record.sectionId);
      if (!section) continue;
      const label = selection.shiftId ? section.gradeName : section.levelName + ' · ' + section.shiftName;
      const group = groups.get(label) ?? new Set<string>();
      group.add(record.studentId);
      groups.set(label, group);
    }
    for (const [label, group] of [...groups].slice(0, 4)) rows.push({ label, value: group.size });
  }

  return {
    schoolName: content.schoolName, scopeLabel: content.scope.studentLabel ?? content.scope.sectionLabel ?? 'Todo el colegio',
    students: people.size, records: records.length, untakenLists: untaken.length, rows,
  };
}
