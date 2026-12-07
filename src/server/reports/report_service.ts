import { Pool, type PoolClient } from 'pg';
import { randomBytes, randomUUID } from 'node:crypto';
import { Clock } from '../utils/clock.js';
import {
  ReportSummaryQuery,
  ReportSummaryQuerySchema,
  SummaryPage,
  SummaryPageSchema,
  ReportDetailQuery,
  ReportDetailQuerySchema,
  DailyHistoryPage,
  DailyHistoryPageSchema,
  StaffSnapshotItem,
  AttendanceDetailItem,
  SessionStaffSnapshot,
  CreateReportExportInput,
  CreateReportExportInputSchema,
  ReportExportReceipt,
  DownloadReportExportResult,
  UntakenClassroomList,
} from '../contracts/dtos/report.js';
import {
  calculateClassroomIndicators,
  calculateGateIndicators,
  DEFAULT_REPORT_METHODOLOGY,
} from './indicators.js';
import { generateAttendanceCsv } from './csv_export.js';
import { generateAttendancePdf } from './pdf_export.js';
import { generateIndividualReportZip, generateScopedAttendancePdf } from './scoped_pdf_export.js';
import { generateAttendanceXlsx } from './xlsx_export.js';
import { buildReportExportPreview, combineAttendanceRecords, type AttendanceReportContent, type ReportPrintLayout } from './export_summary.js';
import { REPORT_XLSX_MIME, REPORT_ZIP_MIME, type ReportExportSection } from '../contracts/dtos/school_reports.js';
import { ForbiddenError, NotFoundError, ValidationError } from '../contracts/errors.js';

interface ScopedExport {
  transaction: PoolClient;
  sectionIds: string[];
  scopeLabel: string;
  records?: AttendanceDetailItem[];
  gateRecords?: AttendanceDetailItem[];
  untakenClassroomLists: UntakenClassroomList[];
  layout?: ReportPrintLayout;
  batch?: boolean;
}

export class ReportService {
  constructor(
    private pool: Pool,
    private clock: Clock
  ) {}

  async getReportSummary(
    schoolId: string,
    actorId: string,
    query: ReportSummaryQuery
  ): Promise<SummaryPage> {
    // 1. Validar parámetros de entrada
    const clean = ReportSummaryQuerySchema.parse(query);

    if (clean.from && clean.to && clean.from > clean.to) {
      throw new ValidationError(
        'La fecha de inicio (from) no puede ser posterior a la fecha de fin (to)'
      );
    }

    // 2. Verificar existencia y estado del actor
    const accountRes = await this.pool.query(
      `SELECT id, active FROM app.accounts WHERE id = $1`,
      [actorId]
    );

    if (accountRes.rows.length === 0 || !accountRes.rows[0].active) {
      throw new ForbiddenError('Acceso denegado: cuenta inexistente o inactiva');
    }

    // 3. Autorización por rol institucional (ADMIN_OR_TUTOR_SCOPE)
    const adminCheck = await this.pool.query(
      `SELECT 1 FROM app.account_roles
       WHERE account_id = $1 AND school_id = $2 AND role = 'ADMIN'`,
      [actorId, schoolId]
    );

    const isAdmin = adminCheck.rows.length > 0;
    let allowedSectionIds: string[] | null = null;

    const todayStr = this.clock.now().toISOString().substring(0, 10);

    if (!isAdmin) {
      // Verificar si es docente con asignación de tutor activa para la fecha
      const tutorAssignments = await this.pool.query(
        `SELECT section_id
         FROM app.section_staff_assignments
         WHERE school_id = $1
           AND account_id = $2
           AND role_type = 'TUTOR'
           AND status = 'ACTIVE'
           AND valid_from <= $3
           AND (valid_to IS NULL OR valid_to >= $3)`,
        [schoolId, actorId, todayStr]
      );

      if (tutorAssignments.rows.length === 0) {
        throw new ForbiddenError(
          'Acceso restringido: requiere rol de administrador o asignación vigente de tutor de sección'
        );
      }

      allowedSectionIds = tutorAssignments.rows.map((r) => r.section_id);

      // Si envía filtro por sección, debe pertenecer a sus secciones asignadas
      if (clean.sectionId && !allowedSectionIds.includes(clean.sectionId)) {
        throw new ForbiddenError(
          'Acceso restringido: el tutor no tiene asignación vigente sobre la sección solicitada'
        );
      }

      // Si envía filtro por estudiante, debe estar matriculado en una de sus secciones asignadas
      if (clean.studentId) {
        const studentEnrollmentCheck = await this.pool.query(
          `SELECT 1 FROM app.enrollments
           WHERE school_id = $1 AND student_id = $2 AND section_id = ANY($3::UUID[]) AND status = 'ACTIVE'`,
          [schoolId, clean.studentId, allowedSectionIds]
        );

        if (studentEnrollmentCheck.rows.length === 0) {
          throw new ForbiddenError(
            'Acceso restringido: el estudiante no pertenece a la sección asignada al tutor'
          );
        }
      }
    }

    // 4. Determinar año lectivo y rango de fechas
    let academicYearId = clean.academicYearId;
    let fromDate = clean.from;
    let toDate = clean.to;

    if (!academicYearId) {
      const yearRes = await this.pool.query(
        `SELECT id, start_date, end_date
         FROM app.academic_years
         WHERE school_id = $1 AND status = 'ACTIVE'
         ORDER BY start_date DESC
         LIMIT 1`,
        [schoolId]
      );

      if (yearRes.rows.length > 0) {
        academicYearId = yearRes.rows[0].id;
        if (!fromDate) {
          fromDate = new Date(yearRes.rows[0].start_date)
            .toISOString()
            .substring(0, 10);
        }
      } else {
        throw new NotFoundError('No se encontró año académico activo en la institución');
      }
    }

    if (!fromDate) {
      fromDate = '2026-03-01';
    }
    if (!toDate) {
      toDate = todayStr;
    }

    // 5. Determinar etiquetas de alcance (scope)
    let sectionLabel: string | null = null;
    let studentLabel: string | null = null;

    if (clean.sectionId) {
      const secRes = await this.pool.query(
        `SELECT name FROM app.sections WHERE id = $1 AND school_id = $2`,
        [clean.sectionId, schoolId]
      );
      if (secRes.rows.length > 0) {
        sectionLabel = secRes.rows[0].name;
      }
    }

    if (clean.studentId) {
      const stuRes = await this.pool.query(
        `SELECT given_names, family_names FROM app.students WHERE id = $1 AND school_id = $2`,
        [clean.studentId, schoolId]
      );
      if (stuRes.rows.length > 0) {
        studentLabel = `${stuRes.rows[0].given_names} ${stuRes.rows[0].family_names}`;
      }
    }

    // Secciones efectivas a filtrar
    const targetSectionId = clean.sectionId || null;
    const targetSectionIds = !clean.sectionId && allowedSectionIds ? allowedSectionIds : null;
    const targetStudentId = clean.studentId || null;

    // 6. Conteo total de estudiantes en el alcance
    const studentsCountRes = await this.pool.query(
      `SELECT COUNT(DISTINCT student_id) as total_students
       FROM app.enrollments
       WHERE school_id = $1
         AND academic_year_id = $2
         AND status = 'ACTIVE'
         AND ($3::UUID IS NULL OR section_id = $3)
         AND ($4::UUID[] IS NULL OR section_id = ANY($4))
         AND ($5::UUID IS NULL OR student_id = $5)`,
      [schoolId, academicYearId, targetSectionId, targetSectionIds, targetStudentId]
    );
    const totalStudents = parseInt(studentsCountRes.rows[0]?.total_students || '0', 10);

    // 7. Conteo de días escolares lectivos evaluados en el período
    const daysCountRes = await this.pool.query(
      `SELECT COUNT(DISTINCT school_day) as total_days
       FROM app.class_sessions
       WHERE school_id = $1
         AND school_day >= $2 AND school_day <= $3
         AND ($4::UUID IS NULL OR section_id = $4)
         AND ($5::UUID[] IS NULL OR section_id = ANY($5))`,
      [schoolId, fromDate, toDate, targetSectionId, targetSectionIds]
    );
    const totalSchoolDays = parseInt(daysCountRes.rows[0]?.total_days || '0', 10);

    // 8. Cálculo de indicadores de Aula (si context !== 'GATE')
    let classroomIndicators = null;

    if (clean.context !== 'GATE') {
      const sessionsRes = await this.pool.query(
        `SELECT cs.id as session_id, cs.school_day, cs.state, cs.quality_status, cs.section_id, cs.attendance_ends_at,
                enr.student_id,
                cr.id as result_id, cr.presence, cr.punctuality, cr.justification,
                ex.id as formal_exemption_id
         FROM app.class_sessions cs
         JOIN app.enrollments enr ON enr.section_id = cs.section_id AND enr.status = 'ACTIVE'
              AND enr.valid_from <= cs.school_day AND (enr.valid_to IS NULL OR enr.valid_to >= cs.school_day)
         LEFT JOIN app.class_results cr ON cr.session_id = cs.id AND cr.student_id = enr.student_id AND cr.status = 'ACTIVE'
         LEFT JOIN app.exemptions ex ON ex.school_id = cs.school_id AND ex.student_id = enr.student_id
              AND ex.context IN ('CLASS', 'ALL') AND ex.status = 'APPROVED'
              AND ex.start_date <= cs.school_day AND ex.end_date >= cs.school_day
         WHERE cs.school_id = $1
           AND cs.school_day >= $2 AND cs.school_day <= $3
           AND ($4::UUID IS NULL OR cs.section_id = $4)
           AND ($5::UUID[] IS NULL OR cs.section_id = ANY($5))
           AND ($6::UUID IS NULL OR enr.student_id = $6)
         ORDER BY cs.school_day ASC`,
        [schoolId, fromDate, toDate, targetSectionId, targetSectionIds, targetStudentId]
      );

      let crPresent = 0;
      let crAbsentJustified = 0;
      let crAbsentUnjustified = 0;
      let crExempt = 0;
      let crPending = 0;
      let crOnTime = 0;
      let crLate = 0;
      let crUndetermined = 0;
      const asOf = this.clock.now();

      for (const row of sessionsRes.rows) {
        const isExempt = !!row.formal_exemption_id || row.presence === 'EXEMPT';

        const partialAtCutoff = row.state === 'OPEN' && row.attendance_ends_at && new Date(row.attendance_ends_at) <= asOf;
        if ((row.state === 'CLOSED' || partialAtCutoff) && row.quality_status !== 'REQUIRES_REVIEW') {
          if (isExempt) {
            crExempt++;
          } else if (row.presence === 'PRESENT') {
            crPresent++;
            if (row.punctuality === 'ON_TIME') crOnTime++;
            else if (row.punctuality === 'LATE') crLate++;
            else crUndetermined++;
          } else if (row.presence === 'ABSENT') {
            if (row.justification === 'JUSTIFIED') crAbsentJustified++;
            else crAbsentUnjustified++;
          } else {
            crPending++;
          }
        } else {
          // Sesión abierta, planificada o en revisión
          if (isExempt) crExempt++;
          else crPending++;
        }
      }

      classroomIndicators = calculateClassroomIndicators({
        present: crPresent,
        absentJustified: crAbsentJustified,
        absentUnjustified: crAbsentUnjustified,
        exempt: crExempt,
        pending: crPending,
        onTime: crOnTime,
        late: crLate,
        undetermined: crUndetermined,
      });
    }

    // 9. Cálculo de indicadores de Puerta (si context !== 'CLASSROOM')
    let gateIndicators = null;

    if (clean.context !== 'CLASSROOM') {
      const gateDaysRes = await this.pool.query(
        `SELECT gd.id as gate_day_id, gd.school_day, gd.state,
                enr.student_id,
                ge.id as entry_id, ge.punctuality,
                ex.id as formal_exemption_id
         FROM app.gate_days gd
         JOIN (
           SELECT DISTINCT student_id, section_id
           FROM app.enrollments
           WHERE school_id = $1 AND status = 'ACTIVE'
             AND ($4::UUID IS NULL OR section_id = $4)
             AND ($5::UUID[] IS NULL OR section_id = ANY($5))
             AND ($6::UUID IS NULL OR student_id = $6)
         ) enr ON TRUE
         LEFT JOIN app.gate_entries ge ON ge.gate_day_id = gd.id AND ge.student_id = enr.student_id AND ge.status = 'ACTIVE'
         LEFT JOIN app.exemptions ex ON ex.school_id = gd.school_id AND ex.student_id = enr.student_id
              AND ex.context IN ('GATE', 'ALL') AND ex.status = 'APPROVED'
              AND ex.start_date <= gd.school_day AND ex.end_date >= gd.school_day
         WHERE gd.school_id = $1
           AND gd.school_day >= $2 AND gd.school_day <= $3
         ORDER BY gd.school_day ASC`,
        [schoolId, fromDate, toDate, targetSectionId, targetSectionIds, targetStudentId]
      );

      let gEntries = 0;
      let gNoEntry = 0;
      let gExempt = 0;
      let gPending = 0;
      let gOnTime = 0;
      let gLate = 0;
      let gUndetermined = 0;

      for (const row of gateDaysRes.rows) {
        const isExempt = !!row.formal_exemption_id;

        if (row.state === 'CLOSED') {
          if (isExempt) {
            gExempt++;
          } else if (row.entry_id) {
            gEntries++;
            if (row.punctuality === 'ON_TIME') gOnTime++;
            else if (row.punctuality === 'LATE') gLate++;
            else gUndetermined++;
          } else {
            gNoEntry++;
          }
        } else {
          // Jornada abierta o en revisión
          if (isExempt) gExempt++;
          else gPending++;
        }
      }

      gateIndicators = calculateGateIndicators({
        entries: gEntries,
        noEntry: gNoEntry,
        exempt: gExempt,
        pending: gPending,
        onTime: gOnTime,
        late: gLate,
        undetermined: gUndetermined,
      });
    }

    // 10. Snapshots de tutores / personal responsable de las secciones del reporte
    const staffRes = await this.pool.query(
      `SELECT ssa.section_id, sec.name as section_name, ssa.account_id as tutor_id,
              acc.given_names, acc.family_names
       FROM app.section_staff_assignments ssa
       JOIN app.sections sec ON sec.id = ssa.section_id
       JOIN app.accounts acc ON acc.id = ssa.account_id
       WHERE ssa.school_id = $1
         AND ssa.role_type = 'TUTOR'
         AND ssa.status = 'ACTIVE'
         AND ($2::UUID IS NULL OR ssa.section_id = $2)
         AND ($3::UUID[] IS NULL OR ssa.section_id = ANY($3))
       ORDER BY sec.name ASC`,
      [schoolId, targetSectionId, targetSectionIds]
    );

    const staffSnapshots: StaffSnapshotItem[] = staffRes.rows.map((r) => ({
      sectionId: r.section_id,
      sectionName: r.section_name,
      tutorId: r.tutor_id,
      tutorName: `${r.given_names} ${r.family_names}`,
    }));

    const summaryResult: SummaryPage = {
      schoolId,
      academicYearId: academicYearId!,
      period: {
        from: fromDate,
        to: toDate,
      },
      scope: {
        sectionId: clean.sectionId || null,
        sectionLabel,
        studentId: clean.studentId || null,
        studentLabel,
      },
      totalStudents,
      totalSchoolDays,
      classroom: classroomIndicators,
      gate: gateIndicators,
      staffSnapshots,
      methodology: DEFAULT_REPORT_METHODOLOGY,
      generatedAt: this.clock.now().toISOString(),
      generatedBy: actorId,
    };

    return SummaryPageSchema.parse(summaryResult);
  }

  async getReportDetail(
    schoolId: string,
    actorId: string,
    query: ReportDetailQuery
  ): Promise<DailyHistoryPage> {
    // 1. Validar parámetros de entrada
    const clean = ReportDetailQuerySchema.parse(query);

    if (clean.from && clean.to && clean.from > clean.to) {
      throw new ValidationError(
        'La fecha de inicio (from) no puede ser posterior a la fecha de fin (to)'
      );
    }

    // 2. Verificar existencia y estado del actor
    const accountRes = await this.pool.query(
      `SELECT id, active FROM app.accounts WHERE id = $1`,
      [actorId]
    );

    if (accountRes.rows.length === 0 || !accountRes.rows[0].active) {
      throw new ForbiddenError('Acceso denegado: cuenta inexistente o inactiva');
    }

    // 3. Autorización por rol institucional (ADMIN_OR_TUTOR_SCOPE)
    const adminCheck = await this.pool.query(
      `SELECT 1 FROM app.account_roles
       WHERE account_id = $1 AND school_id = $2 AND role = 'ADMIN'`,
      [actorId, schoolId]
    );

    const isAdmin = adminCheck.rows.length > 0;
    let allowedSectionIds: string[] | null = null;
    const todayStr = this.clock.now().toISOString().substring(0, 10);

    if (!isAdmin) {
      // Verificar si es docente con asignación de tutor activa para la fecha
      const tutorAssignments = await this.pool.query(
        `SELECT section_id
         FROM app.section_staff_assignments
         WHERE school_id = $1
           AND account_id = $2
           AND role_type = 'TUTOR'
           AND status = 'ACTIVE'
           AND valid_from <= $3
           AND (valid_to IS NULL OR valid_to >= $3)`,
        [schoolId, actorId, todayStr]
      );

      if (tutorAssignments.rows.length === 0) {
        throw new ForbiddenError(
          'Acceso restringido: requiere rol de administrador o asignación vigente de tutor de sección'
        );
      }

      allowedSectionIds = tutorAssignments.rows.map((r) => r.section_id);

      // Si envía filtro por sección, debe pertenecer a sus secciones asignadas
      if (clean.sectionId && !allowedSectionIds.includes(clean.sectionId)) {
        throw new ForbiddenError(
          'Acceso restringido: el tutor no tiene asignación vigente sobre la sección solicitada'
        );
      }

      // Si envía filtro por estudiante, debe estar matriculado en una de sus secciones asignadas
      if (clean.studentId) {
        const studentEnrollmentCheck = await this.pool.query(
          `SELECT 1 FROM app.enrollments
           WHERE school_id = $1 AND student_id = $2 AND section_id = ANY($3::UUID[]) AND status = 'ACTIVE'`,
          [schoolId, clean.studentId, allowedSectionIds]
        );

        if (studentEnrollmentCheck.rows.length === 0) {
          throw new ForbiddenError(
            'Acceso restringido: el estudiante no pertenece a la sección asignada al tutor'
          );
        }
      }
    }

    // 4. Determinar rango de fechas
    let fromDate = clean.from;
    let toDate = clean.to;

    if (!fromDate) {
      const yearRes = await this.pool.query(
        `SELECT start_date FROM app.academic_years WHERE school_id = $1 AND status = 'ACTIVE' ORDER BY start_date DESC LIMIT 1`,
        [schoolId]
      );
      if (yearRes.rows.length > 0) {
        fromDate = new Date(yearRes.rows[0].start_date).toISOString().substring(0, 10);
      } else {
        fromDate = '2026-03-01';
      }
    }

    if (!toDate) {
      toDate = todayStr;
    }

    const targetSectionId = clean.sectionId || null;
    const targetSectionIds = !clean.sectionId && allowedSectionIds ? allowedSectionIds : null;
    const targetStudentId = clean.studentId || null;

    // 5. Paginación
    const limit = clean.limit || 50;
    let offset = 0;
    if (clean.cursor) {
      const decoded = Buffer.from(clean.cursor, 'base64').toString('ascii');
      const parsed = parseInt(decoded, 10);
      if (!isNaN(parsed) && parsed >= 0) {
        offset = parsed;
      }
    }

    // Conteo total
    const countRes = await this.pool.query(
      `SELECT COUNT(*) as total_count
       FROM app.class_sessions cs
       JOIN app.sections sec ON sec.id = cs.section_id
       JOIN app.enrollments enr ON enr.section_id = cs.section_id AND enr.status = 'ACTIVE'
            AND enr.valid_from <= cs.school_day AND (enr.valid_to IS NULL OR enr.valid_to >= cs.school_day)
       JOIN app.students st ON st.id = enr.student_id
       WHERE cs.school_id = $1
         AND cs.school_day >= $2 AND cs.school_day <= $3
         AND ($4::UUID IS NULL OR cs.section_id = $4)
         AND ($5::UUID[] IS NULL OR cs.section_id = ANY($5))
         AND ($6::UUID IS NULL OR st.id = $6)`,
      [schoolId, fromDate, toDate, targetSectionId, targetSectionIds, targetStudentId]
    );
    const totalCount = parseInt(countRes.rows[0]?.total_count || '0', 10);

    // Consulta de registros detallados
    const items = await this.queryAttendanceDetailRecords(
      schoolId,
      fromDate,
      toDate,
      targetSectionId,
      targetSectionIds,
      targetStudentId,
      limit,
      offset
    );

    const nextCursor =
      offset + items.length < totalCount
        ? Buffer.from(String(offset + limit)).toString('base64')
        : null;

    const pageResult: DailyHistoryPage = {
      items,
      nextCursor,
      totalCount,
    };

    return DailyHistoryPageSchema.parse(pageResult);
  }

  /**
   * Consulta los registros detallados de asistencia (reutilizado por getReportDetail y exportaciones).
   */
  private async queryAttendanceDetailRecords(
    schoolId: string,
    fromDate: string,
    toDate: string,
    targetSectionId: string | null,
    targetSectionIds: string[] | null,
    targetStudentId: string | null,
    limit?: number,
    offset?: number,
    database: Pick<Pool, 'query'> = this.pool,
    includeHistoricalEnrollments = false,
  ): Promise<AttendanceDetailItem[]> {
    const enrollmentStates = includeHistoricalEnrollments ? "IN ('ACTIVE', 'TRANSFERRED')" : "= 'ACTIVE'";
    let querySql = `
      SELECT 
        st.id as student_id,
        st.code as student_code,
        st.given_names,
        st.family_names,
        enr.section_id,
        sec.name as section_name,
        cs.id as class_session_id,
        cs.school_day::text AS school_day,
        cs.state as class_session_state,
        cs.quality_status as class_quality_status,
        cs.opened_by as session_opened_by,
        acc_open.given_names as opened_by_given_names,
        acc_open.family_names as opened_by_family_names,
        cs.closed_by as session_closed_by,
        acc_close.given_names as closed_by_given_names,
        acc_close.family_names as closed_by_family_names,
        cr.id as class_result_id,
        cr.presence as class_presence,
        cr.punctuality as class_punctuality,
        cr.justification as class_justification,
        cr.recorded_at as class_recorded_at,
        cr.method as class_method,
        ex_class.id as class_exemption_id,
        gd.id as gate_day_id,
        gd.state as gate_day_state,
        ge.id as gate_entry_id,
        ge.punctuality as gate_punctuality,
        ge.observed_at as gate_observed_at,
        ge.recorded_at as gate_recorded_at,
        ge.method as gate_method,
        ex_gate.id as gate_exemption_id
      FROM app.class_sessions cs
      JOIN app.sections sec ON sec.id = cs.section_id AND sec.school_id = cs.school_id
      JOIN app.enrollments enr ON enr.section_id = cs.section_id AND enr.school_id = cs.school_id
           AND enr.academic_year_id = sec.academic_year_id AND enr.status ${enrollmentStates}
           AND enr.valid_from <= cs.school_day AND (enr.valid_to IS NULL OR enr.valid_to >= cs.school_day)
      JOIN app.students st ON st.id = enr.student_id AND st.school_id = cs.school_id
      LEFT JOIN app.accounts acc_open ON acc_open.id = cs.opened_by
      LEFT JOIN app.accounts acc_close ON acc_close.id = cs.closed_by
      LEFT JOIN app.class_results cr ON cr.session_id = cs.id AND cr.student_id = st.id AND cr.status = 'ACTIVE'
      LEFT JOIN app.exemptions ex_class ON ex_class.school_id = cs.school_id AND ex_class.student_id = st.id
           AND ex_class.context IN ('CLASS', 'ALL') AND ex_class.status = 'APPROVED'
           AND ex_class.start_date <= cs.school_day AND ex_class.end_date >= cs.school_day
      LEFT JOIN app.gate_days gd ON gd.school_id = cs.school_id AND gd.school_day = cs.school_day AND gd.shift_id = sec.shift_id
      LEFT JOIN app.gate_entries ge ON ge.gate_day_id = gd.id AND ge.student_id = st.id AND ge.status = 'ACTIVE'
      LEFT JOIN app.exemptions ex_gate ON ex_gate.school_id = cs.school_id AND ex_gate.student_id = st.id
           AND ex_gate.context IN ('GATE', 'ALL') AND ex_gate.status = 'APPROVED'
           AND ex_gate.start_date <= cs.school_day AND ex_gate.end_date >= cs.school_day
      WHERE cs.school_id = $1
        AND cs.school_day >= $2 AND cs.school_day <= $3
        AND ($4::UUID IS NULL OR cs.section_id = $4)
        AND ($5::UUID[] IS NULL OR cs.section_id = ANY($5))
        AND ($6::UUID IS NULL OR st.id = $6)
      ORDER BY cs.school_day DESC, st.family_names ASC, st.given_names ASC
    `;

    const params: unknown[] = [
      schoolId,
      fromDate,
      toDate,
      targetSectionId,
      targetSectionIds,
      targetStudentId,
    ];

    if (limit !== undefined && offset !== undefined) {
      querySql += ` LIMIT $7 OFFSET $8`;
      params.push(limit, offset);
    }

    const rowsRes = await database.query(querySql, params);

    return rowsRes.rows.map((row) => {
      const studentLabel = `${row.given_names} ${row.family_names}`;
      const schoolDayStr = new Date(row.school_day).toISOString().substring(0, 10);

      // Puerta
      let gate = null;
      let gateMissingState: string | null = null;
      if (row.gate_entry_id) {
        const recTime = row.gate_observed_at || row.gate_recorded_at;
        gate = {
          state: 'ENTRY',
          punctuality: row.gate_punctuality || 'UNDETERMINED',
          recordedAt: recTime ? new Date(recTime).toISOString() : null,
          method: row.gate_method || 'QR',
        };
        gateMissingState = null;
      } else {
        gate = null;
        if (row.gate_exemption_id) {
          gateMissingState = 'EXEMPT';
        } else if (row.gate_day_state === 'CLOSED') {
          gateMissingState = 'NO_ENTRY';
        } else {
          gateMissingState = 'PENDING';
        }
      }

      // Aula
      let classroom = null;
      if (row.class_presence) {
        classroom = {
          presence: row.class_presence,
          punctuality: row.class_punctuality || 'UNDETERMINED',
          justification: row.class_justification || 'NONE',
          recordedAt: row.class_recorded_at
            ? new Date(row.class_recorded_at).toISOString()
            : null,
          method: row.class_method || 'QR',
        };
      } else if (row.class_exemption_id) {
        classroom = {
          presence: 'EXEMPT',
          punctuality: 'UNDETERMINED',
          justification: 'NONE',
          recordedAt: null,
          method: 'ADMIN_RECORD',
        };
      }

      // Snapshot de responsables de sesión
      let staffSnapshot: SessionStaffSnapshot | null = null;
      if (row.session_opened_by || row.session_closed_by) {
        staffSnapshot = {
          openedBy: row.session_opened_by || null,
          openedByName: row.opened_by_given_names
            ? `${row.opened_by_given_names} ${row.opened_by_family_names}`
            : null,
          closedBy: row.session_closed_by || null,
          closedByName: row.closed_by_given_names
            ? `${row.closed_by_given_names} ${row.closed_by_family_names}`
            : null,
        };
      }

      return {
        studentId: row.student_id,
        studentCode: row.student_code,
        studentLabel,
        givenNames: row.given_names,
        familyNames: row.family_names,
        schoolDay: schoolDayStr,
        sectionId: row.section_id,
        sectionName: row.section_name,
        isSchoolDay: true,
        gate,
        gateMissingState,
        classroom,
        classSessionState: row.class_session_state,
        staffSnapshot,
      };
    });
  }

  /**
   * Crea una exportación institucional de reporte de asistencia en CSV
   * con neutralización estricta de inyección de fórmulas (RF-REP-03, S6, S7).
   */
  private async prepareExportContent(
    schoolId: string,
    actorId: string,
    input: CreateReportExportInput,
    scope?: ScopedExport,
  ) {
    const clean = CreateReportExportInputSchema.parse(input);
    const database = scope?.transaction ?? this.pool;

    if (clean.from && clean.to && clean.from > clean.to) {
      throw new ValidationError(
        'La fecha de inicio (from) no puede ser posterior a la fecha de fin (to)'
      );
    }

    // 1. Verificar cuenta activa
    const accountRes = await database.query(
      `SELECT id, active, given_names, family_names FROM app.accounts WHERE id = $1`,
      [actorId]
    );
    if (accountRes.rows.length === 0 || !accountRes.rows[0].active) {
      throw new ForbiddenError('Acceso denegado: cuenta inexistente o inactiva');
    }
    const actor = accountRes.rows[0];

    // 2. Verificar rol institucional (ADMIN_OR_TUTOR_SCOPE)
    const adminCheck = await database.query(
      `SELECT 1 FROM app.account_roles
       WHERE account_id = $1 AND school_id = $2 AND role = 'ADMIN'`,
      [actorId, schoolId]
    );
    const isAdmin = adminCheck.rows.length > 0;

    let allowedSectionIds: string[] | null = null;
    const todayStr = this.clock.now().toISOString().substring(0, 10);

    if (!isAdmin) {
      const tutorAssignments = await database.query(
        `SELECT section_id
         FROM app.section_staff_assignments
         WHERE school_id = $1
           AND account_id = $2
           AND role_type = 'TUTOR'
           AND status = 'ACTIVE'
           AND valid_from <= $3
           AND (valid_to IS NULL OR valid_to >= $3)`,
        [schoolId, actorId, todayStr]
      );

      if (tutorAssignments.rows.length === 0) {
        throw new ForbiddenError(
          'Acceso restringido: requiere rol de administrador o asignación vigente de tutor de sección'
        );
      }

      allowedSectionIds = tutorAssignments.rows.map((r) => r.section_id);

      if (clean.sectionId && !allowedSectionIds.includes(clean.sectionId)) {
        throw new ForbiddenError(
          'Acceso restringido: el tutor no tiene asignación vigente sobre la sección solicitada'
        );
      }

      if (clean.studentId) {
        const studentEnrollmentCheck = await database.query(
          `SELECT 1 FROM app.enrollments
           WHERE school_id = $1 AND student_id = $2 AND section_id = ANY($3::UUID[]) AND status = 'ACTIVE'`,
          [schoolId, clean.studentId, allowedSectionIds]
        );
        if (studentEnrollmentCheck.rows.length === 0) {
          throw new ForbiddenError(
            'Acceso restringido: el estudiante solicitado no pertenece a las secciones asignadas al tutor'
          );
        }
      }
    }

    // 3. Determinar rango de fechas
    let fromDate = clean.from;
    let toDate = clean.to;

    if (!fromDate) {
      const yearRes = await database.query(
        `SELECT start_date FROM app.academic_years WHERE school_id = $1 AND status = 'ACTIVE' ORDER BY start_date DESC LIMIT 1`,
        [schoolId]
      );
      if (yearRes.rows.length > 0) {
        fromDate = new Date(yearRes.rows[0].start_date).toISOString().substring(0, 10);
      } else {
        fromDate = '2026-03-01';
      }
    }

    if (!toDate) {
      toDate = todayStr;
    }

    const targetSectionId = clean.sectionId || null;
    const scopeIds = scope?.sectionIds.filter((id) => !allowedSectionIds || allowedSectionIds.includes(id));
    if (scopeIds && (!scopeIds.length || (targetSectionId && !scopeIds.includes(targetSectionId)))) {
      throw new ForbiddenError('La sección no pertenece al alcance del reporte.');
    }
    const targetSectionIds = scopeIds ?? (!clean.sectionId && allowedSectionIds ? allowedSectionIds : null);
    const targetStudentId = clean.studentId || null;

    // 4. Consultar registros detallados
    const sourceRecords = scope?.records ?? await this.queryAttendanceDetailRecords(
      schoolId,
      fromDate,
      toDate,
      targetSectionId,
      targetSectionIds,
      targetStudentId,
      undefined,
      undefined,
      database,
      scope !== undefined,
    );
    const records = scope?.gateRecords ? combineAttendanceRecords(scope.gateRecords, sourceRecords) : sourceRecords;
    // 5. Metadatos de contexto
    const schoolRes = await database.query(`SELECT name, timezone FROM app.schools WHERE id = $1`, [
      schoolId,
    ]);
    const schoolName = schoolRes.rows[0]?.name || 'Colegio';

    let sectionLabel: string | null = scope?.scopeLabel ?? null;
    if (!scope && clean.sectionId) {
      const secRes = await database.query(
        `SELECT name FROM app.sections WHERE id = $1 AND school_id = $2`,
        [clean.sectionId, schoolId]
      );
      sectionLabel = secRes.rows[0]?.name ?? null;
    }

    let studentLabel: string | null = null;
    if (clean.studentId) {
      const stuRes = await database.query(
        `SELECT given_names, family_names FROM app.students WHERE id = $1 AND school_id = $2`,
        [clean.studentId, schoolId]
      );
      if (stuRes.rows.length > 0) {
        studentLabel = `${stuRes.rows[0].given_names} ${stuRes.rows[0].family_names}`;
      }
    }

    const content: AttendanceReportContent = {
      schoolName,
      period: { from: fromDate, to: toDate },
      scope: { sectionLabel, studentLabel, context: clean.context || 'BOTH' },
      generatedAt: this.clock.now().toISOString(),
      generatedByName: `${actor.given_names} ${actor.family_names}`,
      timezone: schoolRes.rows[0]?.timezone,
      records,
      untakenClassroomLists: scope?.untakenClassroomLists,
      layout: scope?.layout,
    };
    return { clean, database, content };
  }

  async previewExport(
    schoolId: string, actorId: string, input: CreateReportExportInput, scope: ScopedExport,
    sections: ReportExportSection[], shiftId?: string, gradeId?: string,
  ) {
    const { content } = await this.prepareExportContent(schoolId, actorId, input, scope);
    return buildReportExportPreview(content, sections, { shiftId, gradeId, sectionId: input.sectionId, studentId: input.studentId });
  }

  async createExport(
    schoolId: string,
    actorId: string,
    input: CreateReportExportInput,
    scope?: ScopedExport,
  ): Promise<ReportExportReceipt> {
    const { clean, database, content } = await this.prepareExportContent(schoolId, actorId, input, scope);
    if (scope?.batch && (!clean.sectionId || clean.studentId || content.layout?.kind !== 'section')) {
      throw new ValidationError('Selecciona una sección para exportar fichas individuales.');
    }
    if (scope?.batch && !content.layout?.roster.length) {
      throw new ValidationError('La sección no tiene estudiantes matriculados en el período.');
    }
    if (scope && !scope.batch && !content.records.length && !scope.untakenClassroomLists.length) {
      throw new ValidationError('No hay registros para el reporte seleccionado.');
    }
    const { from: fromDate, to: toDate } = content.period;
    const formats = {
      PDF: { mime: 'application/pdf', generate: scope?.layout ? generateScopedAttendancePdf : generateAttendancePdf },
      CSV: { mime: 'text/csv; charset=utf-8', generate: generateAttendanceCsv },
      XLSX: { mime: REPORT_XLSX_MIME, generate: (data: AttendanceReportContent) => generateAttendanceXlsx(data).toString('base64') },
      ZIP: { mime: REPORT_ZIP_MIME, generate: (data: AttendanceReportContent) => generateIndividualReportZip(data).toString('base64') },
    };
    const formatKey = scope?.batch ? 'ZIP' : clean.format;
    const format = formats[formatKey];
    const fileName = `${scope?.batch ? 'fichas_individuales' : 'reporte_asistencia'}_${fromDate}_${toDate}.${formatKey.toLowerCase()}`;
    const fileContent = format.generate(content);

    const exportId = randomUUID();
    const downloadToken = randomBytes(24).toString('hex');
    const expiresAt = new Date(this.clock.now().getTime() + 24 * 60 * 60 * 1000); // 24 horas

    // 7. Persistir en app.exports
    await database.query(
      `INSERT INTO app.exports (
         id, school_id, actor_id, student_id, export_type, format, status,
         file_name, mime_type, file_content, download_token, expires_at, report_context, created_at, updated_at
       ) VALUES (
         $1, $2, $3, $4, $5, $6, 'READY',
         $7, $8, $9, $10, $11, $12, NOW(), NOW()
       )`,
      [
        exportId,
        schoolId,
        actorId,
        clean.studentId || null,
        `REPORT_${formatKey}`,
        formatKey,
        fileName,
        format.mime,
        fileContent,
        downloadToken,
        expiresAt.toISOString(),
        scope?.layout ? clean.context : null,
      ]
    );

    return {
      exportId,
      fileName,
      format: formatKey,
      status: 'READY',
      downloadToken,
      expiresAt: expiresAt.toISOString(),
      filterSummary: {
        from: clean.from || fromDate,
        to: clean.to || toDate,
        sectionId: clean.sectionId || null,
        studentId: clean.studentId || null,
        context: clean.context || 'BOTH',
      },
    };
  }

  /**
   * Obtiene metadatos de una exportación autorizada (RF-REP-03).
   */
  async getExport(
    schoolId: string,
    actorId: string,
    exportId: string
  ): Promise<ReportExportReceipt> {
    const accountRes = await this.pool.query(
      `SELECT id, active FROM app.accounts WHERE id = $1`,
      [actorId]
    );
    if (accountRes.rows.length === 0 || !accountRes.rows[0].active) {
      throw new ForbiddenError('Acceso denegado: cuenta inexistente o inactiva');
    }

    const exportRes = await this.pool.query(
      `SELECT id, school_id, actor_id, student_id, format, status, file_name,
              download_token, expires_at
       FROM app.exports
       WHERE id = $1 AND school_id = $2`,
      [exportId, schoolId]
    );

    if (exportRes.rows.length === 0) {
      throw new NotFoundError('Exportación no encontrada');
    }

    const exp = exportRes.rows[0];

    // Autorización por objeto: debe ser el creador o ADMIN en el colegio
    if (exp.actor_id !== actorId) {
      const adminCheck = await this.pool.query(
        `SELECT 1 FROM app.account_roles
         WHERE account_id = $1 AND school_id = $2 AND role = 'ADMIN'`,
        [actorId, schoolId]
      );
      if (adminCheck.rows.length === 0) {
        throw new ForbiddenError(
          'Acceso denegado: no autorizado para consultar esta exportación'
        );
      }
    }

    return {
      exportId: exp.id,
      fileName: exp.file_name,
      format: exp.format,
      status: exp.status,
      downloadToken: exp.download_token,
      expiresAt: new Date(exp.expires_at).toISOString(),
    };
  }

  /**
   * Descarga una exportación autorizada revalidando acceso y vigencia (RF-REP-03, S6, S7).
   */
  async downloadExport(
    schoolId: string,
    actorId: string,
    downloadToken: string,
    exportId?: string,
    database: Pick<Pool, 'query'> = this.pool,
  ): Promise<DownloadReportExportResult> {
    const accountRes = await database.query(
      `SELECT id, active FROM app.accounts WHERE id = $1`,
      [actorId]
    );
    if (accountRes.rows.length === 0 || !accountRes.rows[0].active) {
      throw new ForbiddenError('Acceso denegado: cuenta inexistente o inactiva');
    }

    let querySql = `
      SELECT id, school_id, actor_id, student_id, file_name, mime_type, file_content,
             download_token, expires_at, status
      FROM app.exports
      WHERE school_id = $1 AND download_token = $2
    `;
    const params: unknown[] = [schoolId, downloadToken];

    if (exportId) {
      querySql += ` AND id = $3`;
      params.push(exportId);
    }

    const exportRes = await database.query(querySql, params);

    if (exportRes.rows.length === 0) {
      throw new NotFoundError('Exportación no encontrada o token de descarga inválido');
    }

    const exp = exportRes.rows[0];

    // Validar estado de procesamiento
    if (exp.status === 'PENDING') {
      throw new ValidationError('La exportación aún se encuentra en procesamiento');
    }
    if (exp.status === 'FAILED') {
      throw new ValidationError('La exportación falló durante su procesamiento');
    }

    // Validar vencimiento
    if (this.clock.now() > new Date(exp.expires_at) || exp.status === 'EXPIRED') {
      throw new ValidationError('El enlace de descarga ha expirado');
    }

    // Autorización por objeto y rol
    const adminCheck = await database.query(
      `SELECT 1 FROM app.account_roles
       WHERE account_id = $1 AND school_id = $2 AND role = 'ADMIN'`,
      [actorId, schoolId]
    );
    const isAdmin = adminCheck.rows.length > 0;

    if (exp.actor_id !== actorId && !isAdmin) {
      throw new ForbiddenError(
        'Acceso denegado: no autorizado para descargar esta exportación'
      );
    }

    // Revalidación estricta de asignación vigente si el actor no es admin
    if (!isAdmin) {
      const todayStr = this.clock.now().toISOString().substring(0, 10);
      const tutorCheck = await database.query(
        `SELECT 1 FROM app.section_staff_assignments
         WHERE school_id = $1
           AND account_id = $2
           AND role_type = 'TUTOR'
           AND status = 'ACTIVE'
           AND valid_from <= $3
           AND (valid_to IS NULL OR valid_to >= $3)`,
        [schoolId, actorId, todayStr]
      );

      if (tutorCheck.rows.length === 0) {
        throw new ForbiddenError(
          'Acceso denegado: asignación de tutor revocada o vencida'
        );
      }
    }

    return {
      fileName: exp.file_name,
      mimeType: exp.mime_type,
      fileContent: exp.file_content,
    };
  }
}


