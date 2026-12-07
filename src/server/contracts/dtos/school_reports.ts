export type ReportChannel = 'GATE' | 'CLASS';
export type ClassroomReportState = 'CLOSED' | 'UNCLOSED' | 'NOT_TAKEN' | 'NOT_STARTED' | 'REVIEW';
export type ReportDayState = ClassroomReportState | 'SCHOOL_DAY';

export interface ReportSectionCalendar {
  id: string;
  gradeName: string;
  sectionName: string;
  levelId: string;
  levelName: string;
  shiftId: string;
  shiftName: string;
  days: Record<string, ReportDayState>;
}

export interface ReportCalendar {
  period: string;
  today: string;
  timezone: string;
  years: string[];
  sections: ReportSectionCalendar[];
}

export type GateReportStudentStatus = 'ON_TIME' | 'LATE' | 'WITHOUT_ENTRY' | 'UNDETERMINED' | 'EXEMPT';
export type ClassroomReportStudentStatus = 'PRESENT' | 'NOT_REGISTERED' | 'PENDING' | 'REVIEW' | 'EXEMPT' | 'HISTORICAL_ABSENCE';

export interface ReportStudent<Status> {
  id: string;
  name: string;
  status: Status;
  recordedAt: string | null;
}

export interface GateReportSection {
  sectionId: string;
  state: 'OPEN' | 'CLOSING' | 'CLOSED' | 'NOT_STARTED' | 'REVIEW';
  expected: number;
  onTime: number;
  late: number;
  withoutEntry: number | null;
  undetermined: number;
  exempt: number;
}

export interface GateReportDay {
  channel: 'GATE';
  schoolDay: string;
  sections: GateReportSection[];
  students?: ReportStudent<GateReportStudentStatus>[];
}

export interface ClassroomReportDay {
  channel: 'CLASS';
  schoolDay: string;
  status: ClassroomReportState | null;
  expected: number;
  students: ReportStudent<ClassroomReportStudentStatus>[];
}

export type ReportDay = GateReportDay | ClassroomReportDay;

export const REPORT_XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
export const REPORT_ZIP_MIME = 'application/zip';
export type ReportPeriodPreset = 'DAY' | 'WEEK' | 'MONTH' | 'YEAR';

export interface ReportExportSection {
  id: string;
  gradeId: string;
  gradeName: string;
  sectionName: string;
  levelName: string;
  shiftId: string;
  shiftName: string;
  academicYear: string;
}

export interface ReportExportPreview {
  schoolName: string;
  scopeLabel: string;
  students: number;
  records: number;
  untakenLists: number;
  rows: { label: string; value: string | number }[];
}

export interface ReportExportOptions {
  sections: ReportExportSection[];
  academicYears: { id: string; name: string; startDate: string; endDate: string }[];
}
