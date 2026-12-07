import type { Pool, PoolClient } from 'pg';
import type { ClassroomService } from '../classroom/classroom_service.js';
import type { GateDayOverview, GateShiftOverview } from '../contracts/dtos/gate_overview.js';
import type { AttendanceDetailItem, UntakenClassroomList } from '../contracts/dtos/report.js';
import type {
  GateReportDay, GateReportSection, GateReportStudentStatus, ReportDay, ReportExportSection, ReportStudent,
} from '../contracts/dtos/school_reports.js';
import { ConflictError, NotFoundError, ValidationError } from '../contracts/errors.js';
import { resolveCalendar } from '../structure/calendar_resolver.js';
import { withFamilyTransaction } from '../families/family_transactions.js';
import type { ReportRosterMember } from '../reports/export_summary.js';
import type { Clock } from '../utils/clock.js';
import { isReportingWeekday, readClassroomReportDay, readReportCalendar } from './reporting_reads.js';
import type { BoardInput, ReportCalendarInput, ReportDayInput, ReportInput, SupervisionAccess } from './supervision_http.js';

type Database = Pool | PoolClient;

interface SectionRow {
  id: string;
  label: string;
  grade_id: string;
  grade_name: string;
  section_name: string;
  level_id: string;
  level_name: string;
  shift_id: string;
  shift_name: string;
  year_id: string;
  gate_id: string | null;
  gate_state: string | null;
  gate_quality: string | null;
  close_time: string | null;
}

interface GateShiftRow {
  id: string;
  name: string;
  level_name: string;
  year_id: string | null;
  state: GateShiftOverview['state'] | null;
  quality: string | null;
  open_time: string | null;
  close_time: string | null;
}

interface GatePerson {
  section_id: string;
  student_id: string;
  student_code: string;
  student_name: string;
  exempt: boolean;
  entry_id: string | null;
  arrival_at: Date | null;
  method: string | null;
  punctuality: string | null;
}

interface ReportSection {
  id: string;
  year_id: string;
  year_start: string;
  year_end: string;
  section_name: string;
  level_name: string;
  shift_name: string;
  shift_id: string;
  grade_id: string;
  grade_name: string;
  section_short: string;
  year_name: string;
}

function exportSection(row: ReportSection): ReportExportSection {
  return {
    id: row.id, shiftId: row.shift_id, shiftName: row.shift_name, levelName: row.level_name,
    gradeId: row.grade_id, gradeName: row.grade_name, sectionName: row.section_short, academicYear: row.year_name,
  };
}

const sectionScopeSql = `
  SELECT sec.id, gr.name || ' ' || sec.name AS label, lv.id AS level_id, lv.name AS level_name,
         gr.id AS grade_id, gr.name AS grade_name, sec.name AS section_name,
         sh.id AS shift_id, sh.name AS shift_name, yr.id AS year_id, gd.id AS gate_id,
         gd.state AS gate_state, gd.quality_status AS gate_quality,
         left(sched.close_time::text, 5) AS close_time
  FROM app.sections sec
  JOIN app.academic_years yr ON yr.id = sec.academic_year_id AND yr.school_id = sec.school_id
  JOIN app.grades gr ON gr.id = sec.grade_id AND gr.school_id = sec.school_id
  JOIN app.levels lv ON lv.id = gr.level_id AND lv.school_id = sec.school_id
  JOIN app.shifts sh ON sh.id = sec.shift_id AND sh.school_id = sec.school_id AND sh.level_id = lv.id
  LEFT JOIN app.gate_days gd ON $3::boolean AND gd.school_id = sec.school_id AND gd.shift_id = sh.id AND gd.school_day = $2
  LEFT JOIN app.schedules sched ON sched.id = gd.schedule_version_id AND sched.school_id = sec.school_id
  WHERE sec.school_id = $1 AND $2::date BETWEEN yr.start_date AND yr.end_date
    AND (sec.active OR EXISTS (
      SELECT 1 FROM app.gate_expected ge WHERE ge.gate_day_id = gd.id AND ge.school_id = sec.school_id AND ge.section_id = sec.id))
  ORDER BY lv.code, gr.code, sec.code, sec.id`;

const gateShiftOverviewSql = `
  SELECT sh.id, sh.name, lv.name AS level_name, yr.id AS year_id, gd.state, gd.quality_status AS quality,
         left(sched.open_time::text, 5) AS open_time, left(sched.close_time::text, 5) AS close_time
  FROM app.shifts sh
  JOIN app.levels lv ON lv.id = sh.level_id AND lv.school_id = sh.school_id
  LEFT JOIN LATERAL (
    SELECT id FROM app.academic_years WHERE school_id = sh.school_id AND $2::date BETWEEN start_date AND end_date
    ORDER BY start_date DESC, id LIMIT 1
  ) yr ON true
  LEFT JOIN app.gate_days gd ON gd.school_id = sh.school_id AND gd.shift_id = sh.id AND gd.school_day = $2
  LEFT JOIN LATERAL (
    SELECT id FROM app.schedules
    WHERE gd.id IS NULL AND school_id = sh.school_id AND context = 'GATE' AND scope_type = 'SHIFT' AND scope_id = sh.id
      AND status = 'ACTIVE' AND effective_from <= $2 AND (effective_to IS NULL OR effective_to >= $2)
    ORDER BY effective_from DESC, version DESC LIMIT 1
  ) planned ON true
  LEFT JOIN app.schedules sched ON sched.school_id = sh.school_id AND sched.id =
    CASE WHEN gd.id IS NULL THEN planned.id ELSE gd.schedule_version_id END
  WHERE sh.school_id = $1
  ORDER BY lv.code, sh.code, sh.id`;

const gatePeopleSql = `
  WITH selected AS (
    SELECT sec.id, sec.academic_year_id, gd.id AS gate_id
    FROM app.sections sec
    LEFT JOIN app.gate_days gd ON gd.school_id = sec.school_id AND gd.shift_id = sec.shift_id AND gd.school_day = $2
    WHERE sec.school_id = $1 AND sec.id = ANY($3::uuid[])
  ), expected AS (
    SELECT ge.section_id, ge.student_id, ge.gate_day_id, ge.exempt
    FROM selected x JOIN app.gate_expected ge ON ge.gate_day_id = x.gate_id AND ge.section_id = x.id AND ge.school_id = $1
    UNION ALL
    SELECT x.id, e.student_id, NULL::uuid, false
    FROM selected x
    JOIN app.enrollments e ON e.section_id = x.id AND e.academic_year_id = x.academic_year_id AND e.school_id = $1
    JOIN app.students st ON st.id = e.student_id AND st.school_id = e.school_id AND st.status = 'ACTIVE'
    WHERE x.gate_id IS NULL AND e.status IN ('ACTIVE', 'TRANSFERRED')
      AND e.valid_from <= $2 AND (e.valid_to IS NULL OR e.valid_to >= $2)
  )
  SELECT x.section_id, x.student_id, st.code AS student_code,
         concat_ws(' ', st.given_names, st.family_names) AS student_name,
         x.exempt, entry.id AS entry_id, entry.effective_arrival_at AS arrival_at, entry.method, entry.punctuality
  FROM expected x JOIN app.students st ON st.id = x.student_id AND st.school_id = $1
  LEFT JOIN LATERAL (
    SELECT id, effective_arrival_at, method, punctuality
    FROM app.gate_entries
    WHERE school_id = $1 AND gate_day_id = x.gate_day_id AND student_id = x.student_id AND status = 'ACTIVE'
    ORDER BY effective_arrival_at DESC, id LIMIT 1
  ) entry ON true
  ORDER BY st.family_names, st.given_names, st.id`;

function describeSection(row: SectionRow) {
  return {
    sectionId: row.id, label: row.label, shiftId: row.shift_id, shiftName: row.shift_name,
    levelId: row.level_id, levelName: row.level_name,
  };
}

export class DashboardService {
  constructor(
    private readonly pool: Pool,
    private readonly clock: Clock,
    private readonly classroom: Pick<ClassroomService, 'getClassroomBoard'>,
  ) {}

  private async sectionScope(scope: SupervisionAccess, schoolDay: string, gate: boolean, db: Database) {
    if (schoolDay > scope.schoolDay) throw new ValidationError('Selecciona una fecha escolar hasta hoy.');
    return (await db.query<SectionRow>(sectionScopeSql, [scope.schoolId, schoolDay, gate])).rows;
  }

  private async gateCalendar(scope: SupervisionAccess, schoolDay: string, sections: SectionRow[], db: Database) {
    const shifts = new Map(sections.filter((row) => !row.gate_id).map((row) => [row.shift_id, row]));
    const result = new Map<string, boolean>();
    for (const [id, row] of shifts) {
      const calendar = await resolveCalendar(db, scope.schoolId, {
        academicYearId: row.year_id, startDate: schoolDay, endDate: schoolDay, scopeType: 'SHIFT', scopeId: id,
      });
      result.set(id, calendar.days[0]?.isSchoolDay === true);
    }
    return result;
  }

  private async gateRows(scope: SupervisionAccess, schoolDay: string, sections: SectionRow[], db: Database,
    schoolDays?: Map<string, boolean>) {
    const calendar = schoolDays ?? await this.gateCalendar(scope, schoolDay, sections, db);
    const ids = sections.filter((row) => row.gate_id || calendar.get(row.shift_id)).map((row) => row.id);
    const roster = ids.length
      ? (await db.query<GatePerson>(gatePeopleSql, [scope.schoolId, schoolDay, ids])).rows
      : [];
    const peopleBySection = new Map<string, GatePerson[]>();
    for (const person of roster) {
      const people = peopleBySection.get(person.section_id) ?? [];
      people.push(person);
      peopleBySection.set(person.section_id, people);
    }
    return sections.map((row) => {
      const people = peopleBySection.get(row.id) ?? [];
      const entries = people.filter((item) => item.entry_id);
      const late = entries.filter((item) => item.punctuality === 'LATE').length;
      const onTime = entries.length - late;
      const pending = people.filter((item) => !item.entry_id && !item.exempt);
      const incomplete = row.gate_quality === 'REQUIRES_REVIEW' || row.gate_state === 'CANCELLED';
      return {
        ...describeSection(row),
        state: row.gate_state ?? (calendar.get(row.shift_id) ? 'NOT_STARTED' : 'NON_SCHOOL_DAY'),
        quality: row.gate_quality,
        closeTime: row.close_time,
        gateDayId: row.gate_id,
        expected: people.length,
        enrolledExempt: people.filter((person) => person.exempt && !person.entry_id).length,
        entries: entries.length,
        onTime,
        late,
        pending: incomplete ? null : pending.length,
        lastEntry: entries.reduce<Date | null>((latest, item) =>
          item.arrival_at && (!latest || item.arrival_at > latest) ? item.arrival_at : latest, null),
        recent: entries,
        pendingPeople: incomplete ? [] : pending,
      };
    });
  }

  private gateSnapshot<T>(read: (client: PoolClient) => Promise<T>) {
    return withFamilyTransaction(this.pool, async (client) => {
      await client.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
      return read(client);
    });
  }

  board(scope: SupervisionAccess, input: BoardInput) {
    return input.channel === 'GATE'
      ? this.gateSnapshot((client) => this.readBoard(scope, input, client))
      : this.readBoard(scope, input, this.pool);
  }

  gateOverview(scope: SupervisionAccess, schoolDay: string): Promise<GateDayOverview> {
    return this.gateSnapshot(async (db) => {
      const sections = await this.sectionScope(scope, schoolDay, true, db);
      const { rows: shiftRows } = await db.query<GateShiftRow>(gateShiftOverviewSql, [scope.schoolId, schoolDay]);
      const calendar = new Map<string, boolean>();
      const shifts: GateShiftOverview[] = [];
      for (const row of shiftRows) {
        const day = row.year_id ? (await resolveCalendar(db, scope.schoolId, {
          academicYearId: row.year_id, startDate: schoolDay, endDate: schoolDay, scopeType: 'SHIFT', scopeId: row.id,
        })).days[0] : undefined;
        const scheduled = day?.isSchoolDay === true;
        calendar.set(row.id, scheduled);
        shifts.push({
          id: row.id, name: row.name, levelName: row.level_name,
          state: row.state ?? (scheduled ? 'NOT_STARTED' : 'NON_SCHOOL_DAY'), quality: row.quality,
          dayReason: day?.reason ?? (row.year_id ? null : 'No hay un año lectivo para esta fecha.'),
          schedule: row.open_time && row.close_time ? { openTime: row.open_time, closeTime: row.close_time } : null,
          sections: [],
        });
      }
      const byShift = new Map(shifts.map(shift => [shift.id, shift]));
      const bySection = new Map(sections.map(section => [section.id, section]));
      for (const row of await this.gateRows(scope, schoolDay, sections, db, calendar)) {
        const section = bySection.get(row.sectionId);
        if (!section) continue;
        byShift.get(row.shiftId)?.sections.push({
          sectionId: row.sectionId, gradeId: section.grade_id, gradeName: section.grade_name, sectionName: section.section_name,
          expected: row.expected, entries: row.entries, onTime: row.recent.filter(person => person.punctuality === 'ON_TIME').length,
          late: row.late, exempt: row.enrolledExempt, pending: row.pending,
        });
      }
      const classroom = scope.classEnabled ? await db.query<{ count: number }>(
        `SELECT count(*)::int AS count FROM app.class_sessions
         WHERE school_id = $1 AND school_day = $2 AND state IN ('OPEN', 'CLOSING')`,
        [scope.schoolId, schoolDay],
      ) : null;
      const localTime = new Intl.DateTimeFormat('en-GB', {
        timeZone: scope.timezone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
      }).format(this.clock.now());
      return { schoolDay, localTime, shifts, openClassroomLists: classroom?.rows[0]?.count ?? 0 };
    });
  }

  reportCalendar(scope: SupervisionAccess, input: ReportCalendarInput) {
    return this.gateSnapshot((client) => readReportCalendar(client, scope, input));
  }

  reportDay(scope: SupervisionAccess, input: ReportDayInput): Promise<ReportDay> {
    return this.gateSnapshot<ReportDay>((client) => {
      if (input.channel === 'GATE') return this.readGateReportDay(scope, input, client);
      if (!input.sectionId) throw new ValidationError('Selecciona una sección de Aula.');
      return readClassroomReportDay(client, scope, input.schoolDay, input.sectionId);
    });
  }

  private async readGateReportDay(scope: SupervisionAccess, { schoolDay, sectionId }: ReportDayInput, db: PoolClient): Promise<GateReportDay> {
    const base = { channel: 'GATE' as const, schoolDay };
    const selected = (await this.sectionScope(scope, schoolDay, true, db)).filter((section) => !sectionId || section.id === sectionId);
    if (sectionId && !selected.length) throw new NotFoundError('Sección no encontrada para la fecha.');
    const students: ReportStudent<GateReportStudentStatus>[] = [];
    const sections: GateReportSection[] = [];
    const rows = isReportingWeekday(schoolDay) ? await this.gateRows(scope, schoolDay, selected, db) : [];
    for (const row of rows) {
      if (row.state === 'NON_SCHOOL_DAY') continue;
      const onTime = row.recent.filter((person) => person.punctuality === 'ON_TIME').length;
      const state = row.pending === null ? 'REVIEW' :
        row.state === 'OPEN' || row.state === 'CLOSING' || row.state === 'CLOSED' ? row.state : 'NOT_STARTED';
      sections.push({
        sectionId: row.sectionId, state, onTime, late: row.late, withoutEntry: row.pending,
        undetermined: row.entries - onTime - row.late, exempt: row.enrolledExempt, expected: row.expected,
      });
      if (!sectionId) continue;
      for (const person of [...row.recent, ...row.pendingPeople]) {
        const status = !person.entry_id ? 'WITHOUT_ENTRY' :
          person.punctuality === 'ON_TIME' || person.punctuality === 'LATE' ? person.punctuality : 'UNDETERMINED';
        students.push({ id: person.student_id, name: person.student_name, status, recordedAt: person.arrival_at?.toISOString() ?? null });
      }
    }
    return { ...base, sections, ...(sectionId ? { students } : {}) };
  }

  private async readBoard(scope: SupervisionAccess, input: BoardInput, db: Database) {
    const meta = await this.sectionScope(scope, input.schoolDay, input.channel === 'GATE', db);
    const levels = [...new Map(meta.map((row) => [row.level_id, { id: row.level_id, name: row.level_name }])).values()];
    const levelId = input.levelId ?? levels[0]?.id;
    const atLevel = meta.filter((row) => row.level_id === levelId);
    const selected = atLevel.filter((row) => !input.sectionId || row.id === input.sectionId);
    const base = {
      levels, levelId, schoolDay: input.schoolDay, today: scope.schoolDay, timezone: scope.timezone,
      updatedAt: this.clock.nowUtc(), sectionOptions: atLevel.map(describeSection),
    };
    if (!selected.length) return { ...base, sections: [], recent: [], requests: [], previous: [] };

    if (input.channel === 'GATE') {
      const rows = await this.gateRows(scope, input.schoolDay, selected, db);
      const incidents = await this.gateIncidents(scope, input.schoolDay, selected, db);
      const recent = rows.flatMap((row) => row.recent.map((item) => ({
        id: item.entry_id, studentName: item.student_name, section: row.label, arrivalAt: item.arrival_at,
      }))).sort((a, b) => Number(b.arrivalAt) - Number(a.arrivalAt)).slice(0, 4);
      return {
        ...base, recent, requests: [], previous: [],
        sections: rows.map(({ recent: _recent, pendingPeople: _people, ...row }) => ({
          ...row, incidents: incidents.filter((incident) => incident.scope_id === row.gateDayId || incident.scope_id === row.sectionId ||
            incident.scope_id === row.shiftId || incident.scope_id === scope.schoolId).length,
        })),
      };
    }

    const ids = selected.map((row) => row.id);
    const [board, cases] = await Promise.all([
      this.classroom.getClassroomBoard(scope.actorId, scope.schoolId, { schoolDay: input.schoolDay, mode: 'admin' }),
      this.classroomCases(scope, input.schoolDay, ids),
    ]);
    return {
      ...base, ...cases, recent: [], isSchoolDay: board.calendarInfo.isSchoolDay,
      sections: board.sessions.filter((item) => ids.includes(item.sectionId)).map((item) => ({
        ...item, label: selected.find((row) => row.id === item.sectionId)?.label,
      })),
    };
  }

  pending(scope: SupervisionAccess, schoolDay: string, sectionId: string) {
    return this.gateSnapshot(async (client) => {
      const section = (await this.sectionScope(scope, schoolDay, true, client)).find((row) => row.id === sectionId);
      if (!section) throw new NotFoundError('Sección no encontrada para la fecha.');
      const [row] = await this.gateRows(scope, schoolDay, [section], client);
      if (row.pending === null) throw new ConflictError('El ingreso de esta sección está en revisión.');
      return {
        label: row.label, state: row.state, expected: row.expected, entries: row.entries, pending: row.pending,
        students: row.pendingPeople.map((person) => ({ name: person.student_name, code: person.student_code })),
      };
    });
  }

  private async gateIncidents(scope: SupervisionAccess, schoolDay: string, sections: SectionRow[], db: Database) {
    const ids = [...new Set([scope.schoolId, ...sections.flatMap((row) => [row.id, row.shift_id, row.gate_id]).filter(Boolean)])];
    return (await db.query(
      `SELECT id, scope_id, kind, reason, status, started_at, ended_at
       FROM app.operational_incidents
       WHERE school_id = $1 AND context IN ('GATE', 'BOTH') AND scope_id = ANY($2::uuid[])
         AND (started_at AT TIME ZONE $4)::date <= $3
         AND (ended_at IS NULL OR (ended_at AT TIME ZONE $4)::date >= $3)
       ORDER BY started_at DESC, id`,
      [scope.schoolId, ids, schoolDay, scope.timezone],
    )).rows;
  }

  async incident(scope: SupervisionAccess, schoolDay: string, sectionId: string) {
    const section = (await this.sectionScope(scope, schoolDay, true, this.pool)).find((row) => row.id === sectionId);
    if (!section) throw new NotFoundError('Sección no encontrada para la fecha.');
    return { label: section.label, incidents: await this.gateIncidents(scope, schoolDay, [section], this.pool) };
  }

  private async classroomCases(scope: SupervisionAccess, schoolDay: string, ids: string[]) {
    const [requests, previous] = await Promise.all([
      this.pool.query(
        `SELECT c.id, c.type, c.reason, c.requested_change AS "requestedChange", c.version,
                c.evidence_key IS NOT NULL AS "hasEvidence", c.school_day::text AS "schoolDay",
                concat_ws(' ', st.given_names, st.family_names) AS "studentName",
                concat_ws(' ', a.given_names, a.family_names) AS "requesterName",
                cs.state AS "sessionState", coalesce(cs.section_id, enrollment.section_id) AS "sectionId",
                current_result.presence AS "currentPresence", current_result.justification AS "currentJustification",
                CASE WHEN substitute.id IS NOT NULL THEN concat_ws(' ', substitute.given_names, substitute.family_names)
                  END AS "replacementName",
                replacement_result.presence AS "replacementPresence"
         FROM app.corrections c
         JOIN app.students st ON st.id = c.student_id AND st.school_id = c.school_id
         JOIN app.accounts a ON a.id = c.requested_by
         LEFT JOIN app.class_sessions cs ON cs.school_id = c.school_id AND cs.id = coalesce(c.target_id, (
           SELECT candidate.id FROM app.class_sessions candidate
           JOIN app.enrollments e ON e.section_id = candidate.section_id AND e.school_id = candidate.school_id
           WHERE candidate.school_id = c.school_id AND candidate.school_day = c.school_day AND e.student_id = c.student_id
           ORDER BY candidate.created_at DESC, candidate.id DESC LIMIT 1
         ))
         LEFT JOIN LATERAL (
           SELECT e.section_id FROM app.enrollments e
           WHERE e.school_id = c.school_id AND e.student_id = c.student_id
             AND e.status IN ('ACTIVE', 'TRANSFERRED') AND e.valid_from <= c.school_day
             AND (e.valid_to IS NULL OR e.valid_to >= c.school_day)
           ORDER BY e.valid_from DESC, e.id LIMIT 1
         ) enrollment ON true
         LEFT JOIN LATERAL (
           SELECT r.presence, r.justification
           FROM app.class_results r WHERE r.school_id = c.school_id AND r.session_id = cs.id
             AND r.student_id = c.student_id AND r.status = 'ACTIVE'
           ORDER BY r.recorded_at DESC, r.id LIMIT 1
         ) current_result ON true
         LEFT JOIN app.class_roster replacement_roster ON replacement_roster.session_id = cs.id
           AND replacement_roster.school_id = c.school_id
           AND replacement_roster.student_id::text = c.requested_change->>'replacementStudentId'
         LEFT JOIN app.students substitute ON substitute.id = replacement_roster.student_id AND substitute.school_id = c.school_id
         LEFT JOIN app.class_results replacement_result ON replacement_result.session_id = cs.id
           AND replacement_result.school_id = c.school_id AND replacement_result.student_id = substitute.id
           AND replacement_result.status = 'ACTIVE'
         WHERE c.school_id = $1 AND c.context = 'CLASS' AND c.school_day = $2 AND c.status = 'SUBMITTED'
           AND coalesce(cs.section_id, enrollment.section_id) = ANY($3::uuid[])
         ORDER BY c.requested_at, c.id LIMIT 50`,
        [scope.schoolId, schoolDay, ids],
      ),
      this.pool.query(
        `SELECT cs.id, cs.section_id AS "sectionId", cs.school_day::text AS "schoolDay"
         FROM app.class_sessions cs WHERE cs.school_id = $1 AND cs.school_day < $2
           AND cs.section_id = ANY($3::uuid[]) AND cs.state = 'OPEN'
         ORDER BY cs.school_day DESC, cs.id LIMIT 25`,
        [scope.schoolId, schoolDay, ids],
      ),
    ]);
    return { requests: requests.rows, previous: previous.rows };
  }

  private async readExportSections(
    db: Database, scope: SupervisionAccess, input: Pick<ReportInput, 'from' | 'to' | 'levelId' | 'shiftId' | 'gradeId' | 'sectionId' | 'studentId'>,
  ) {
    const { rows } = await db.query<ReportSection>(
      `SELECT sec.id, ay.id AS year_id, ay.start_date::text AS year_start, ay.end_date::text AS year_end,
              concat_ws(' · ', gr.name, sec.name) AS section_name, lv.name AS level_name, sh.name AS shift_name,
              sh.id AS shift_id, gr.id AS grade_id, gr.name AS grade_name, sec.name AS section_short, ay.name AS year_name
       FROM app.sections sec
       JOIN app.academic_years ay ON ay.id = sec.academic_year_id AND ay.school_id = sec.school_id
       JOIN app.grades gr ON gr.id = sec.grade_id AND gr.school_id = sec.school_id
       JOIN app.levels lv ON lv.id = gr.level_id AND lv.school_id = sec.school_id
       JOIN app.shifts sh ON sh.id = sec.shift_id AND sh.school_id = sec.school_id AND sh.level_id = lv.id
       WHERE sec.school_id = $1 AND ay.start_date <= $3 AND ay.end_date >= $2
         AND ($4::uuid IS NULL OR lv.id = $4)
         AND ($5::uuid IS NULL OR sh.id = $5)
         AND ($6::uuid IS NULL OR sec.id = $6)
         AND ($7::uuid IS NULL OR EXISTS (
           SELECT 1 FROM app.students st WHERE st.id = $7 AND st.school_id = sec.school_id
         ))
         AND ($8::uuid IS NULL OR gr.id = $8)
       ORDER BY lv.code, sh.code, gr.code, sec.name, sec.id`,
      [scope.schoolId, input.from, input.to, input.levelId ?? null, input.shiftId ?? null, input.sectionId ?? null,
        input.studentId ?? null, input.gradeId ?? null],
    );
    return rows;
  }

  async exportOptions(scope: SupervisionAccess, input: Pick<ReportInput, 'from' | 'to'>) {
    const [rows, years] = await Promise.all([
      this.readExportSections(this.pool, scope, input),
      this.pool.query<{ id: string; name: string; startDate: string; endDate: string }>(
        `SELECT id, name, start_date::text AS "startDate", end_date::text AS "endDate"
         FROM app.academic_years WHERE school_id = $1 AND start_date <= $2
         ORDER BY start_date DESC, id`,
        [scope.schoolId, scope.schoolDay],
      ),
    ]);
    return { sections: rows.map(exportSection), academicYears: years.rows };
  }

  async reportScope(db: Database, scope: SupervisionAccess, input: ReportInput) {
    const rows = await this.readExportSections(db, scope, input);
    if (!rows.length) throw new ValidationError('No hay secciones para los filtros y las fechas elegidas.');

    const first = rows[0];
    let label = 'Todo el colegio';
    if (input.sectionId) label = `${first.level_name} · ${first.section_name}`;
    else if (input.gradeId) label = `${first.level_name} · ${first.grade_name} · Todas las secciones`;
    else if (input.shiftId) label = `${first.level_name} · ${first.shift_name}`;
    else if (input.levelId) label = first.level_name;

    const untakenClassroomLists = input.format !== 'CSV' && input.context !== 'GATE'
      ? await this.untakenClassroomLists(db, scope, input, rows)
      : [];
    return { sections: rows.map((row) => row.id), catalog: rows.map(exportSection), label, untakenClassroomLists };
  }

  async reportRoster(db: Database, scope: SupervisionAccess, input: ReportInput, sectionIds: string[]) {
    const { rows } = await db.query<ReportRosterMember>(
      `SELECT st.id AS "studentId", st.code AS "studentCode",
              concat_ws(', ', st.family_names, st.given_names) AS "studentLabel", e.section_id AS "sectionId",
              greatest(e.valid_from, ay.start_date)::text AS "from",
              least(coalesce(e.valid_to, ay.end_date), ay.end_date)::text AS "to"
       FROM app.enrollments e
       JOIN app.students st ON st.id = e.student_id AND st.school_id = e.school_id
       JOIN app.sections sec ON sec.id = e.section_id AND sec.school_id = e.school_id
         AND sec.academic_year_id = e.academic_year_id
       JOIN app.academic_years ay ON ay.id = sec.academic_year_id AND ay.school_id = e.school_id
       WHERE e.school_id = $1 AND e.section_id = ANY($2::uuid[]) AND e.status IN ('ACTIVE','TRANSFERRED')
         AND greatest(e.valid_from, ay.start_date) <= $4
         AND least(coalesce(e.valid_to, ay.end_date), ay.end_date) >= $3
         AND ($5::uuid IS NULL OR st.id = $5)
       ORDER BY st.family_names, st.given_names, st.id, e.valid_from, e.section_id`,
      [scope.schoolId, sectionIds, input.from, input.to, input.studentId ?? null],
    );
    return rows;
  }

  private async untakenClassroomLists(
    db: Database, scope: SupervisionAccess, input: ReportInput, sections: ReportSection[],
  ): Promise<UntakenClassroomList[]> {
    if (input.from >= scope.schoolDay) return [];

    const eligibleDates = await Promise.all(sections.map(async (section) => {
      const calendar = await resolveCalendar(db, scope.schoolId, {
        academicYearId: section.year_id,
        startDate: input.from > section.year_start ? input.from : section.year_start,
        endDate: input.to < section.year_end ? input.to : section.year_end,
        scopeType: 'SECTION',
        scopeId: section.id,
      });
      return calendar.days
        .filter((day) => day.isSchoolDay && day.date < scope.schoolDay)
        .map((day) => ({ sectionId: section.id, schoolDay: day.date }));
    }));
    const scheduled = eligibleDates.flat();
    if (!scheduled.length) return [];

    const { rows } = await db.query<{ section_id: string; school_day: string; section_name: string; expected_count: number }>(
      `WITH scheduled AS (
         SELECT section_id, school_day FROM unnest($2::uuid[], $3::date[]) AS days(section_id, school_day)
       )
       SELECT s.section_id, s.school_day::text AS school_day, concat_ws(' · ', gr.name, sec.name) AS section_name,
              count(DISTINCT e.student_id)::integer AS expected_count
       FROM scheduled s
       JOIN app.sections sec ON sec.id = s.section_id AND sec.school_id = $1
       JOIN app.grades gr ON gr.id = sec.grade_id AND gr.school_id = sec.school_id
       JOIN app.enrollments e ON e.school_id = sec.school_id AND e.section_id = sec.id
         AND e.academic_year_id = sec.academic_year_id AND e.status IN ('ACTIVE', 'TRANSFERRED')
         AND e.valid_from <= s.school_day AND (e.valid_to IS NULL OR e.valid_to >= s.school_day)
       LEFT JOIN app.class_sessions cs ON cs.school_id = sec.school_id AND cs.section_id = sec.id
         AND cs.school_day = s.school_day
       WHERE (cs.id IS NULL OR (cs.state = 'PLANNED' AND cs.opened_at IS NULL))
         AND ($4::uuid IS NULL OR e.student_id = $4)
       GROUP BY s.section_id, s.school_day, gr.name, sec.name
       ORDER BY s.school_day DESC, gr.name, sec.name, s.section_id`,
      [scope.schoolId, scheduled.map((day) => day.sectionId), scheduled.map((day) => day.schoolDay), input.studentId ?? null],
    );
    return rows.map((row) => ({
      sectionId: row.section_id, schoolDay: row.school_day, sectionName: row.section_name, expectedCount: row.expected_count,
    }));
  }

  async gateReport(db: Database, scope: SupervisionAccess, input: ReportInput, ids: string[]): Promise<AttendanceDetailItem[]> {
    const { rows } = await db.query(
      `SELECT ge.student_id, st.code AS student_code, concat_ws(' ', st.given_names, st.family_names) AS student_name,
              ge.section_id, gr.name || ' ' || sec.name AS section_name, gd.school_day::text AS day,
              ge.exempt, gd.state, gd.quality_status, entry.id AS entry_id,
              entry.effective_arrival_at AS arrival_at, entry.punctuality, entry.method
       FROM app.gate_days gd JOIN app.gate_expected ge ON ge.gate_day_id = gd.id AND ge.school_id = gd.school_id
       JOIN app.students st ON st.id = ge.student_id AND st.school_id = gd.school_id
       JOIN app.sections sec ON sec.id = ge.section_id AND sec.school_id = gd.school_id
       JOIN app.grades gr ON gr.id = sec.grade_id AND gr.school_id = gd.school_id
       LEFT JOIN LATERAL (
         SELECT id, effective_arrival_at, punctuality, method
         FROM app.gate_entries WHERE school_id = gd.school_id AND gate_day_id = gd.id
           AND student_id = ge.student_id AND status = 'ACTIVE'
         ORDER BY effective_arrival_at DESC, id LIMIT 1
       ) entry ON true
       WHERE gd.school_id = $1 AND gd.school_day BETWEEN $2 AND $3 AND ge.section_id = ANY($4::uuid[])
         AND ($5::uuid IS NULL OR ge.student_id = $5)
       ORDER BY gd.school_day DESC, st.family_names, st.given_names, st.id`,
      [scope.schoolId, input.from, input.to, ids, input.studentId ?? null],
    );
    if (rows.some((row) => row.quality_status === 'REQUIRES_REVIEW' || row.state === 'CANCELLED')) {
      throw new ConflictError('La selección contiene jornadas de Puerta canceladas o en revisión.');
    }
    return rows.map((row) => ({
      studentId: row.student_id, studentCode: row.student_code, studentLabel: row.student_name,
      sectionId: row.section_id, sectionName: row.section_name, schoolDay: row.day, isSchoolDay: true,
      gate: row.entry_id ? {
        state: 'ENTRY', punctuality: row.punctuality, recordedAt: row.arrival_at?.toISOString() ?? null, method: row.method,
      } : null,
      gateMissingState: row.entry_id ? null : row.exempt ? 'EXEMPT' : row.state === 'CLOSED' ? 'NO_ENTRY' : 'PENDING',
      classroom: null, classSessionState: null,
    }));
  }

  gateSeries(scope: SupervisionAccess, input: { from: string; to: string }) {
    return this.gateSnapshot(async (client) => {
      const { rows } = await client.query<{
        day: string;
        shift_name: string;
        level_name: string;
        expected: string;
        entries: string;
        late: string;
      }>(
        `WITH active_entries AS (
           SELECT DISTINCT ON (ge.gate_day_id, ge.student_id)
                  ge.gate_day_id, ge.student_id, ge.punctuality
           FROM app.gate_entries ge
           JOIN app.gate_days gd ON gd.id = ge.gate_day_id AND gd.school_id = ge.school_id
           WHERE ge.school_id = $1
             AND ge.status = 'ACTIVE'
             AND gd.school_day BETWEEN $2 AND $3
           ORDER BY ge.gate_day_id, ge.student_id, ge.effective_arrival_at DESC, ge.id
         )
         SELECT gd.school_day::text AS day,
                sh.name AS shift_name,
                lv.name AS level_name,
                COUNT(gx.student_id)::text AS expected,
                COUNT(ae.student_id)::text AS entries,
                COUNT(ae.student_id) FILTER (WHERE ae.punctuality = 'LATE')::text AS late
         FROM app.gate_days gd
         JOIN app.shifts sh ON sh.id = gd.shift_id AND sh.school_id = gd.school_id
         JOIN app.levels lv ON lv.id = sh.level_id AND lv.school_id = gd.school_id
         LEFT JOIN app.gate_expected gx ON gx.gate_day_id = gd.id AND gx.school_id = gd.school_id
         LEFT JOIN active_entries ae ON ae.gate_day_id = gd.id AND ae.student_id = gx.student_id
         WHERE gd.school_id = $1
           AND gd.school_day BETWEEN $2 AND $3
           AND gd.state <> 'CANCELLED'
         GROUP BY gd.school_day, sh.name, lv.name
         ORDER BY gd.school_day ASC`,
        [scope.schoolId, input.from, input.to],
      );

      const byDay = new Map<string, {
        day: string;
        expected: number;
        entries: number;
        onTime: number;
        late: number;
        morningExpected: number;
        morningEntries: number;
        morningLate: number;
        afternoonExpected: number;
        afternoonEntries: number;
        afternoonLate: number;
      }>();

      for (const row of rows) {
        const current = byDay.get(row.day) ?? {
          day: row.day,
          expected: 0,
          entries: 0,
          onTime: 0,
          late: 0,
          morningExpected: 0,
          morningEntries: 0,
          morningLate: 0,
          afternoonExpected: 0,
          afternoonEntries: 0,
          afternoonLate: 0,
        };
        const exp = Number(row.expected) || 0;
        const ent = Number(row.entries) || 0;
        const lat = Number(row.late) || 0;
        current.expected += exp;
        current.entries += ent;
        current.late += lat;
        current.onTime += Math.max(0, ent - lat);

        const isAfternoon =
          row.shift_name.toLowerCase().includes('tar') ||
          row.level_name.toLowerCase().includes('sec');
        if (isAfternoon) {
          current.afternoonExpected += exp;
          current.afternoonEntries += ent;
          current.afternoonLate += lat;
        } else {
          current.morningExpected += exp;
          current.morningEntries += ent;
          current.morningLate += lat;
        }
        byDay.set(row.day, current);
      }

      return {
        from: input.from,
        to: input.to,
        today: scope.schoolDay,
        days: Array.from(byDay.values()),
      };
    });
  }
}
