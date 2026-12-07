import type { PoolClient } from 'pg';
import type {
  ClassroomReportDay, ClassroomReportState, ClassroomReportStudentStatus, ReportCalendar,
  ReportChannel, ReportDayState, ReportSectionCalendar,
} from '../contracts/dtos/school_reports.js';
import { NotFoundError } from '../contracts/errors.js';
import { resolveCalendar } from '../structure/calendar_resolver.js';
import type { SupervisionAccess } from './supervision_http.js';

interface AcademicYear {
  id: string;
  starts: string;
  ends: string;
}

interface ReportingSection extends Omit<ReportSectionCalendar, 'days'> {
  yearId: string;
}

interface ClassroomSession {
  id: string;
  sectionId: string;
  schoolDay: string;
  state: 'PLANNED' | 'OPEN' | 'CLOSING' | 'CLOSED';
  quality: string;
  openedAt: Date | null;
}

export function isReportingWeekday(date: string) {
  const weekday = new Date(`${date}T00:00:00Z`).getUTCDay();
  return weekday >= 1 && weekday <= 5;
}

function periodRange(period: string, today: string) {
  if (period.length === 4) return { from: `${period}-01-01`, to: minDate(today, `${period}-12-31`) };
  const first = new Date(`${period}-01T00:00:00Z`);
  first.setUTCMonth(first.getUTCMonth() + 1, 0);
  return { from: `${period}-01`, to: minDate(today, first.toISOString().slice(0, 10)) };
}

function minDate(first: string, second: string) {
  return first < second ? first : second;
}

async function readSections(db: PoolClient, schoolId: string, from: string, to: string, sectionId?: string) {
  const { rows } = await db.query<ReportingSection>(
    `SELECT sec.id, gr.name AS "gradeName", sec.name AS "sectionName", lv.id AS "levelId", lv.name AS "levelName",
            sh.id AS "shiftId", sh.name AS "shiftName", yr.id AS "yearId"
     FROM app.sections sec
     JOIN app.academic_years yr ON yr.id = sec.academic_year_id AND yr.school_id = sec.school_id
     JOIN app.grades gr ON gr.id = sec.grade_id AND gr.school_id = sec.school_id
     JOIN app.levels lv ON lv.id = gr.level_id AND lv.school_id = sec.school_id
     JOIN app.shifts sh ON sh.id = sec.shift_id AND sh.school_id = sec.school_id AND sh.level_id = lv.id
     WHERE sec.school_id = $1 AND yr.start_date <= $3 AND yr.end_date >= $2
       AND ($4::uuid IS NULL OR sec.id = $4)
       AND (sec.active OR EXISTS (
         SELECT 1 FROM app.enrollments e WHERE e.school_id = sec.school_id
           AND e.section_id = sec.id AND e.academic_year_id = sec.academic_year_id
           AND e.status IN ('ACTIVE', 'TRANSFERRED') AND e.valid_from <= $3
           AND (e.valid_to IS NULL OR e.valid_to >= $2)
       ))
     ORDER BY lv.code, sh.code, gr.code, sec.name, sec.id`,
    [schoolId, from, to, sectionId ?? null],
  );
  return rows;
}

async function readClassSessions(db: PoolClient, schoolId: string, ids: string[], from: string, to: string) {
  const { rows } = await db.query<ClassroomSession>(
    `SELECT id, section_id AS "sectionId", school_day::text AS "schoolDay", state,
            quality_status AS quality, opened_at AS "openedAt"
     FROM app.class_sessions
     WHERE school_id = $1 AND section_id = ANY($2::uuid[]) AND school_day BETWEEN $3 AND $4`,
    [schoolId, ids, from, to],
  );
  return rows;
}

function classListState(session: ClassroomSession | undefined, date: string, today: string): ClassroomReportState {
  if (session?.quality === 'REQUIRES_REVIEW') return 'REVIEW';
  if (session?.state === 'CLOSED') return 'CLOSED';
  if (session && (session.state !== 'PLANNED' || session.openedAt)) return 'UNCLOSED';
  return date < today ? 'NOT_TAKEN' : 'NOT_STARTED';
}

async function readCalendarSections(
  db: PoolClient, scope: SupervisionAccess, channel: ReportChannel, period: string, years: Map<string, AcademicYear>,
): Promise<ReportSectionCalendar[]> {
  const { from, to } = periodRange(period, scope.schoolDay);
  if (from > to) return [];
  const sections = await readSections(db, scope.schoolId, from, to);
  if (!sections.length) return [];

  const scheduledDates = new Map<string, string[]>();
  for (const section of sections) {
    const scopeId = channel === 'CLASS' ? section.id : section.shiftId;
    const key = `${section.yearId}:${scopeId}`;
    if (scheduledDates.has(key)) continue;
    const year = years.get(section.yearId)!;
    const calendar = await resolveCalendar(db, scope.schoolId, {
      academicYearId: section.yearId,
      startDate: from > year.starts ? from : year.starts,
      endDate: minDate(to, year.ends),
      scopeType: channel === 'CLASS' ? 'SECTION' : 'SHIFT',
      scopeId,
    });
    scheduledDates.set(key, calendar.days.filter((day) => day.isSchoolDay && isReportingWeekday(day.date)).map((day) => day.date));
  }

  const ids = sections.map((section) => section.id);
  const sessions = new Map<string, ClassroomSession>();
  const enrollmentRanges = new Map<string, Array<{ start: string; end: string | null }>>();
  if (channel === 'CLASS') {
    for (const session of await readClassSessions(db, scope.schoolId, ids, from, to)) {
      sessions.set(`${session.sectionId}:${session.schoolDay}`, session);
    }
    const { rows } = await db.query<{ section_id: string; start: string; end: string | null }>(
      `SELECT DISTINCT e.section_id, e.valid_from::text AS "start", e.valid_to::text AS "end"
       FROM app.enrollments e
       JOIN app.sections sec ON sec.id = e.section_id AND sec.school_id = e.school_id AND sec.academic_year_id = e.academic_year_id
       WHERE e.school_id = $1 AND e.section_id = ANY($2::uuid[]) AND e.status IN ('ACTIVE', 'TRANSFERRED')
         AND e.valid_from <= $4 AND (e.valid_to IS NULL OR e.valid_to >= $3)`,
      [scope.schoolId, ids, from, to],
    );
    for (const row of rows) {
      const ranges = enrollmentRanges.get(row.section_id) ?? [];
      ranges.push(row);
      enrollmentRanges.set(row.section_id, ranges);
    }
  }

  return sections.map(({ yearId, ...section }) => {
    const scopeId = channel === 'CLASS' ? section.id : section.shiftId;
    const dates = scheduledDates.get(`${yearId}:${scopeId}`) ?? [];
    const days: Record<string, ReportDayState> = {};
    for (const date of dates) {
      if (channel === 'GATE') {
        days[date] = 'SCHOOL_DAY';
        continue;
      }
      const state = classListState(sessions.get(`${section.id}:${date}`), date, scope.schoolDay);
      if (state === 'CLOSED' || state === 'UNCLOSED' || state === 'REVIEW' ||
          enrollmentRanges.get(section.id)?.some(({ start, end }) => start <= date && (!end || end >= date))) {
        days[date] = state;
      }
    }
    return { ...section, days };
  });
}

export async function readReportCalendar(
  db: PoolClient, scope: SupervisionAccess, input: { channel: ReportChannel; period?: string },
): Promise<ReportCalendar> {
  const { rows } = await db.query<AcademicYear>(
    `SELECT id, start_date::text AS starts, end_date::text AS ends FROM app.academic_years
     WHERE school_id = $1 AND start_date <= $2 ORDER BY start_date DESC`, [scope.schoolId, scope.schoolDay],
  );
  const years = new Map(rows.map((row) => [row.id, row]));
  let period = input.period ?? scope.schoolDay.slice(0, 7);
  let sections = await readCalendarSections(db, scope, input.channel, period, years);
  if (!input.period && !sections.some((section) => Object.keys(section.days).length) && rows.length) {
    const fallbackYear = minDate(scope.schoolDay, rows[0].ends).slice(0, 4);
    const past = await readCalendarSections(db, scope, input.channel, fallbackYear, years);
    const latest = past.flatMap((section) => Object.keys(section.days)).sort().at(-1);
    if (latest) {
      period = latest.slice(0, 7);
      sections = past.map((section) => ({
        ...section, days: Object.fromEntries(Object.entries(section.days).filter(([date]) => date.startsWith(period))),
      }));
    }
  }
  const availableYears = new Set([scope.schoolDay.slice(0, 4)]);
  for (const year of rows) {
    for (let value = Number(year.starts.slice(0, 4)); value <= Number(minDate(year.ends, scope.schoolDay).slice(0, 4)); value++) {
      availableYears.add(String(value));
    }
  }
  return { period, today: scope.schoolDay, timezone: scope.timezone, years: [...availableYears].sort().reverse(), sections };
}

export async function readClassroomReportDay(
  db: PoolClient, scope: SupervisionAccess, schoolDay: string, sectionId: string,
): Promise<ClassroomReportDay> {
  const [section] = await readSections(db, scope.schoolId, schoolDay, schoolDay, sectionId);
  if (!section) throw new NotFoundError('Sección no encontrada para la fecha.');
  const base = { channel: 'CLASS' as const, schoolDay };
  const calendar = await resolveCalendar(db, scope.schoolId, {
    academicYearId: section.yearId, startDate: schoolDay, endDate: schoolDay, scopeType: 'SECTION', scopeId: sectionId,
  });
  if (!isReportingWeekday(schoolDay) || !calendar.days[0]?.isSchoolDay) {
    return { ...base, status: null, expected: 0, students: [] };
  }

  const [session] = await readClassSessions(db, scope.schoolId, [sectionId], schoolDay, schoolDay);
  const status = classListState(session, schoolDay, scope.schoolDay);
  if (!session || status === 'NOT_STARTED' || status === 'NOT_TAKEN') {
    const { rows } = await db.query<{ expected: number }>(
      `SELECT count(DISTINCT student_id)::int AS expected FROM app.enrollments
       WHERE school_id = $1 AND section_id = $2 AND academic_year_id = $3 AND status IN ('ACTIVE', 'TRANSFERRED')
         AND valid_from <= $4 AND (valid_to IS NULL OR valid_to >= $4)`,
      [scope.schoolId, sectionId, section.yearId, schoolDay],
    );
    const expected = rows[0].expected;
    return { ...base, status: expected ? status : null, expected, students: [] };
  }

  const { rows } = await db.query<{ id: string; name: string; status: ClassroomReportStudentStatus; recorded_at: Date | null }>(
    `SELECT st.id, concat_ws(' ', st.given_names, st.family_names) AS name,
            CASE WHEN result.method = 'SYSTEM_CLOSURE' THEN 'NOT_REGISTERED'
                 WHEN result.presence = 'PRESENT' THEN 'PRESENT'
                 WHEN result.presence = 'ABSENT' THEN 'HISTORICAL_ABSENCE'
                 WHEN result.presence = 'EXEMPT' OR roster.exempt THEN 'EXEMPT'
                 WHEN result.presence = 'PENDING_REVIEW' THEN 'REVIEW'
                 WHEN $3 = 'REVIEW' THEN 'REVIEW'
                 WHEN $3 = 'CLOSED' THEN 'NOT_REGISTERED' ELSE 'PENDING' END AS status,
            CASE WHEN result.method <> 'SYSTEM_CLOSURE' AND result.presence IN ('PRESENT', 'ABSENT', 'EXEMPT', 'PENDING_REVIEW')
                 THEN result.recorded_at END AS recorded_at
     FROM app.class_roster roster
     JOIN app.students st ON st.id = roster.student_id AND st.school_id = roster.school_id
     LEFT JOIN app.class_results result ON result.session_id = roster.session_id AND result.school_id = roster.school_id
       AND result.student_id = roster.student_id AND result.school_day = $4 AND result.status = 'ACTIVE'
     WHERE roster.school_id = $1 AND roster.session_id = $2
     ORDER BY st.family_names, st.given_names, st.id`,
    [scope.schoolId, session.id, status, schoolDay],
  );
  return { ...base, status, expected: rows.length, students: rows.map(({ recorded_at, ...student }) => ({
    ...student, recordedAt: recorded_at?.toISOString() ?? null,
  })) };
}
