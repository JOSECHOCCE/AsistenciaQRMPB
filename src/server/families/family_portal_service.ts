import { randomUUID, randomBytes } from 'node:crypto';
import { Pool } from 'pg';
import { getAppPool } from '../db/pool.js';
import { Clock, SystemClock } from '../utils/clock.js';
import { AuthService } from '../auth/auth_service.js';
import {
  ForbiddenError,
  ValidationError,
  NotFoundError,
} from '../contracts/errors.js';
import { Student, StudentPage, StudentPageSchema } from '../contracts/dtos/student.js';
import { ClassSessionState } from '../contracts/dtos/classroom.js';
import {
  DailyHistory,
  DailyHistorySchema,
  PortalAttendanceRecord,
  GateMissingState,
  FamilySummary,
  FamilySummarySchema,
  FamilySummaryQuery,
  FamilySummaryQuerySchema,
  FamilyCalendar,
  FamilyCalendarSchema,
  FamilyCalendarQuery,
  FamilyCalendarQuerySchema,
  FamilyCalendarDay,
  CalendarGateState,
  CalendarClassroomState,
  DEFAULT_CALENDAR_LEGEND,
  FamilyHistoryQuery,
  FamilyHistoryQuerySchema,
  FamilyHistoryItem,
  FamilyHistoryPage,
  CreateExportInput,
  CreateExportInputSchema,
  ExportReceipt,
  DownloadExportResult,
  PortalProfile,
  PortalProfileSchema,
  PortalOverview,
  PortalOverviewSchema,
  type PortalHistoryRequest,
  PortalDayDetail,
  PortalMonthOption,
  PortalMilestone,
  PortalPublicNotice,
  PortalGateState,
  PortalClassState,
} from '../contracts/dtos/portal.js';

const PORTAL_MONTH_NAMES = [
  'enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio',
  'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre',
];
const PORTAL_MONTH_SHORT = [
  'Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun',
  'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic',
];

function toIsoDate(val: unknown): string {
  if (val instanceof Date) return val.toISOString().slice(0, 10);
  return String(val).slice(0, 10);
}

function addUtcDays(iso: string, delta: number): string {
  const dt = new Date(`${iso}T00:00:00Z`);
  dt.setUTCDate(dt.getUTCDate() + delta);
  return dt.toISOString().slice(0, 10);
}

function monthRange(ym: string): { start: string; end: string } {
  const y = parseInt(ym.slice(0, 4), 10);
  const m = parseInt(ym.slice(5, 7), 10);
  const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return {
    start: `${ym}-01`,
    end: `${ym}-${String(lastDay).padStart(2, '0')}`,
  };
}

function formatSchoolLocalTime(isoTimestamp: string | null, timezone: string): string | null {
  if (!isoTimestamp) return null;
  const dt = new Date(isoTimestamp);
  if (Number.isNaN(dt.getTime())) return null;
  try {
    return new Intl.DateTimeFormat('es-PE', {
      timeZone: timezone || 'America/Lima',
      hour: 'numeric',
      minute: '2-digit',
      hour12: true,
    }).format(dt);
  } catch {
    return new Intl.DateTimeFormat('es-PE', {
      timeZone: 'America/Lima',
      hour: 'numeric',
      minute: '2-digit',
      hour12: true,
    }).format(dt);
  }
}

function buildMonthOptions(startIso: string, endIso: string): PortalMonthOption[] {
  const out: PortalMonthOption[] = [];
  let y = parseInt(startIso.slice(0, 4), 10);
  let m = parseInt(startIso.slice(5, 7), 10);
  const endY = parseInt(endIso.slice(0, 4), 10);
  const endM = parseInt(endIso.slice(5, 7), 10);
  let guard = 0;
  while ((y < endY || (y === endY && m <= endM)) && guard < 24) {
    const ym = `${y}-${String(m).padStart(2, '0')}`;
    out.push({
      ym,
      year: y,
      month: m,
      label: `${PORTAL_MONTH_NAMES[m - 1]} de ${y}`,
      shortLabel: PORTAL_MONTH_SHORT[m - 1],
    });
    m++;
    if (m > 12) {
      m = 1;
      y++;
    }
    guard++;
  }
  return out;
}

export class FamilyPortalService {
  private readonly pool: Pool;
  private readonly clock: Clock;
  private readonly authService?: AuthService;

  constructor(pool?: Pool, clock?: Clock, authService?: AuthService) {
    this.pool = pool ?? getAppPool();
    this.clock = clock ?? new SystemClock();
    this.authService = authService;
  }

  /**
   * Verifica la existencia y estado activo de la cuenta del actor.
   */
  private async assertActiveAccount(actorId: string): Promise<void> {
    const res = await this.pool.query(
      `SELECT id, active FROM app.accounts WHERE id = $1`,
      [actorId]
    );
    if (res.rows.length === 0 || !res.rows[0].active) {
      throw new ForbiddenError('Acceso denegado: cuenta inexistente o inactiva');
    }
  }

  /**
   * Obtiene los roles activos del actor en la institución para la fecha escolar indicada.
   */
  private async getActiveRoles(actorId: string, schoolId: string, schoolDay: string): Promise<string[]> {
    const res = await this.pool.query(
      `SELECT role FROM app.account_roles
       WHERE account_id = $1
         AND school_id = $2
         AND valid_from <= $3
         AND (valid_to IS NULL OR valid_to >= $3)`,
      [actorId, schoolId, schoolDay]
    );
    return res.rows.map((r: { role: string }) => r.role);
  }

  /**
   * Lista los estudiantes vinculados al apoderado autenticado (RF-POR-01).
   * - Solo apoderados vigentes o administradores pueden acceder.
   * - Retorna únicamente estudiantes con vínculo familiar activo en la institución.
   */
  async listFamilyStudents(
    actorId: string,
    schoolId: string,
    query?: { cursor?: string; limit?: number }
  ): Promise<StudentPage> {
    await this.assertActiveAccount(actorId);

    const today = this.clock.todaySchoolDay();
    const roles = await this.getActiveRoles(actorId, schoolId, today);
    const isAdmin = roles.includes('ADMIN');
    const isGuardian = roles.includes('GUARDIAN');

    if (!isAdmin && !isGuardian) {
      throw new ForbiddenError('Acceso restringido: requiere rol de apoderado institucional o administrador');
    }

    const limit = Math.min(Math.max(query?.limit ?? 50, 1), 100);
    let offset = 0;
    if (query?.cursor) {
      try {
        const decoded = Buffer.from(query.cursor, 'base64').toString('utf8');
        const parsedOffset = parseInt(decoded, 10);
        if (!isNaN(parsedOffset) && parsedOffset >= 0) {
          offset = parsedOffset;
        }
      } catch {
        // En caso de cursor inválido, inicia en offset 0
      }
    }

    let studentsQuery: string;
    let params: any[];

    if (isGuardian && !isAdmin) {
      // Localizar el registro del apoderado en la escuela
      const guardianRes = await this.pool.query(
        `SELECT id FROM app.guardians WHERE account_id = $1 AND school_id = $2 AND status = 'ACTIVE'`,
        [actorId, schoolId]
      );
      if (guardianRes.rows.length === 0) {
        return { items: [], nextCursor: null };
      }
      const guardianId = guardianRes.rows[0].id;

      studentsQuery = `
        SELECT s.id, s.school_id, s.code, s.given_names, s.family_names,
               s.document_type, s.document_number, s.status, s.version, s.created_at, s.updated_at
        FROM app.guardian_student_links l
        JOIN app.students s ON s.id = l.student_id
        WHERE l.guardian_id = $1
          AND l.school_id = $2
          AND l.status = 'ACTIVE'
          AND l.valid_from <= $3
          AND (l.valid_to IS NULL OR l.valid_to >= $3)
          AND s.status = 'ACTIVE'
        ORDER BY s.family_names ASC, s.given_names ASC
        LIMIT $4 OFFSET $5
      `;
      params = [guardianId, schoolId, today, limit + 1, offset];
    } else {
      // ADMIN: consulta institucional
      studentsQuery = `
        SELECT s.id, s.school_id, s.code, s.given_names, s.family_names,
               s.document_type, s.document_number, s.status, s.version, s.created_at, s.updated_at
        FROM app.students s
        WHERE s.school_id = $1 AND s.status = 'ACTIVE'
        ORDER BY s.family_names ASC, s.given_names ASC
        LIMIT $2 OFFSET $3
      `;
      params = [schoolId, limit + 1, offset];
    }

    const res = await this.pool.query(studentsQuery, params);
    const hasMore = res.rows.length > limit;
    const rows = hasMore ? res.rows.slice(0, limit) : res.rows;
    const nextCursor = hasMore
      ? Buffer.from(String(offset + limit), 'utf8').toString('base64')
      : null;

    const items: Student[] = rows.map((r: any) => ({
      id: r.id,
      schoolId: r.school_id,
      code: r.code,
      givenNames: r.given_names,
      familyNames: r.family_names,
      documentType: r.document_type || null,
      documentNumber: r.document_number || null,
      status: r.status,
      version: Number(r.version),
      createdAt: r.created_at ? new Date(r.created_at).toISOString() : undefined,
      updatedAt: r.updated_at ? new Date(r.updated_at).toISOString() : undefined,
    }));

    return {
      items,
      nextCursor,
    };
  }

  /**
   * Consulta el estado de asistencia de hoy para un hijo vinculado (RF-POR-01).
   * - Autorización por objeto (CURRENT_GUARDIAN_LINK): rechaza con ForbiddenError si no hay vínculo activo vigente.
   * - Reporta de forma independiente control de puerta y control de aula.
   * - Invariante normativo: una sesión inconclusa nunca se reporta como falta definitiva al apoderado.
   */
  async getFamilyToday(
    actorId: string,
    schoolId: string,
    studentId: string
  ): Promise<DailyHistory> {
    await this.assertActiveAccount(actorId);

    const today = this.clock.todaySchoolDay();
    const roles = await this.getActiveRoles(actorId, schoolId, today);
    const isAdmin = roles.includes('ADMIN');
    const isGuardian = roles.includes('GUARDIAN');

    if (!isAdmin && !isGuardian) {
      throw new ForbiddenError('Acceso restringido: requiere rol de apoderado institucional o administrador');
    }

    // 1. Verificación de autorización por objeto (CURRENT_GUARDIAN_LINK)
    if (isGuardian && !isAdmin) {
      const linkCheck = await this.pool.query(
        `SELECT l.id
         FROM app.guardian_student_links l
         JOIN app.guardians g ON g.id = l.guardian_id
         WHERE g.account_id = $1
           AND g.school_id = $2
           AND g.status = 'ACTIVE'
           AND l.student_id = $3
           AND l.school_id = $2
           AND l.status = 'ACTIVE'
           AND l.valid_from <= $4
           AND (l.valid_to IS NULL OR l.valid_to >= $4)`,
        [actorId, schoolId, studentId, today]
      );

      if (linkCheck.rows.length === 0) {
        throw new ForbiddenError(
          'Acceso denegado: no cuenta con un vínculo familiar activo y vigente con el estudiante solicitado'
        );
      }
    }

    // 2. Obtener datos del estudiante
    const studentRes = await this.pool.query(
      `SELECT id, code, given_names, family_names, status FROM app.students
       WHERE school_id = $1 AND id = $2`,
      [schoolId, studentId]
    );

    if (studentRes.rows.length === 0) {
      throw new NotFoundError('Estudiante no encontrado en la institución');
    }

    const student = studentRes.rows[0];
    const studentLabel = `${student.given_names} ${student.family_names}`;

    // 3. Obtener sección activa mediante matrícula
    const enrollmentRes = await this.pool.query(
      `SELECT en.section_id, sec.name as section_name
       FROM app.enrollments en
       JOIN app.sections sec ON sec.id = en.section_id
       WHERE en.school_id = $1 AND en.student_id = $2 AND en.status = 'ACTIVE'
       ORDER BY en.valid_from DESC
       LIMIT 1`,
      [schoolId, studentId]
    );

    const sectionName = enrollmentRes.rows.length > 0 ? enrollmentRes.rows[0].section_name : 'Sin sección';
    const sectionId = enrollmentRes.rows.length > 0 ? enrollmentRes.rows[0].section_id : null;

    // 4. Determinar si hoy es día lectivo (año escolar activo o sesión programada)
    const ayCheck = await this.pool.query(
      `SELECT 1 FROM app.academic_years
       WHERE school_id = $1 AND status = 'ACTIVE' AND start_date <= $2 AND end_date >= $2`,
      [schoolId, today]
    );
    const isSchoolDay = ayCheck.rows.length > 0;

    // 5. Control de Puerta
    let gate: PortalAttendanceRecord | null = null;
    let gateMissingState: GateMissingState | null = null;

    const gateRes = await this.pool.query(
      `SELECT ge.id, gd.school_day, ge.punctuality, ge.method, ge.observed_at, ge.recorded_at, ge.effective_arrival_at
       FROM app.gate_entries ge
       JOIN app.gate_days gd ON gd.id = ge.gate_day_id
       WHERE ge.school_id = $1 AND ge.student_id = $2 AND gd.school_day = $3 AND ge.status = 'ACTIVE'
       ORDER BY ge.observed_at ASC
       LIMIT 1`,
      [schoolId, studentId, today]
    );

    if (gateRes.rows.length > 0) {
      const gRow = gateRes.rows[0];
      const recTime = gRow.observed_at || gRow.recorded_at;
      gate = {
        id: gRow.id,
        context: 'GATE',
        studentId,
        schoolDay: today,
        state: 'ENTRY',
        punctuality: gRow.punctuality || 'UNDETERMINED',
        justification: 'NONE',
        recordedAt: recTime ? new Date(recTime).toISOString() : null,
      };
      gateMissingState = null;
    } else {
      gate = null;
      // Verificar si tiene exención formal en puerta
      const exCheck = await this.pool.query(
        `SELECT 1 FROM app.exemptions
         WHERE school_id = $1 AND student_id = $2 AND context IN ('GATE', 'ALL') AND status = 'APPROVED'
           AND start_date <= $3 AND end_date >= $3`,
        [schoolId, studentId, today]
      );

      if (exCheck.rows.length > 0) {
        gateMissingState = 'EXEMPT';
      } else {
        // En jornada en curso se reporta como PENDING para el apoderado
        gateMissingState = 'PENDING';
      }
    }

    // 6. Control de Aula
    let classroom: PortalAttendanceRecord | null = null;
    let classSessionState: ClassSessionState | null = null;

    if (sectionId) {
      const sessionRes = await this.pool.query(
        `SELECT id, state, quality_status
         FROM app.class_sessions
         WHERE school_id = $1 AND section_id = $2 AND school_day = $3
         ORDER BY created_at DESC
         LIMIT 1`,
        [schoolId, sectionId, today]
      );

      if (sessionRes.rows.length > 0) {
        const cSession = sessionRes.rows[0];
        classSessionState = cSession.state as ClassSessionState;

        const resultRes = await this.pool.query(
          `SELECT id, presence, punctuality, justification, recorded_at, method
           FROM app.class_results
           WHERE session_id = $1 AND student_id = $2 AND status = 'ACTIVE'
           LIMIT 1`,
          [cSession.id, studentId]
        );

        if (resultRes.rows.length > 0) {
          const rRow = resultRes.rows[0];

          // Invariante normativo: si la sesión está abierta/inconclusa y la presencia
          // es ausencia provisional del sistema, no reportar falta destructiva al apoderado
          if (cSession.state === 'OPEN' && rRow.presence === 'ABSENT' && rRow.method === 'SYSTEM_CLOSURE') {
            classroom = null;
          } else {
            classroom = {
              id: rRow.id,
              context: 'CLASS',
              studentId,
              schoolDay: today,
              state: rRow.presence,
              punctuality: rRow.punctuality || 'UNDETERMINED',
              justification: rRow.justification || 'NONE',
              recordedAt: rRow.recorded_at ? new Date(rRow.recorded_at).toISOString() : null,
            };
          }
        } else {
          classroom = null;
        }
      } else {
        classSessionState = 'PLANNED';
        classroom = null;
      }
    }

    return {
      studentId,
      studentLabel,
      schoolDay: today,
      sectionLabel: sectionName,
      isSchoolDay,
      gate,
      gateMissingState,
      classroom,
      classSessionState,
    };
  }

  /**
   * RF-POR-02: Resumen familiar acumulado con dos bloques independientes (puerta y aula).
   * Fórmulas exactas según docs/07:
   * - Aula: P (presentes), A (ausentes con desglose AJ/AU), X (exentos), Q (pendientes).
   *   Tasa asistencia concluidos: 100 * P / (P + A).
   *   Cobertura: 100 * (P + A) / (P + A + Q).
   * - Puerta: E (ingresos), N (sin ingreso en concluidos), X (exentos), Q (pendientes).
   *   Tasa ingresos: 100 * E / (E + N).
   * - Puntualidad: T (tardanzas), O (puntuales), U (indeterminados).
   *   Tasa tardanza: 100 * T / (T + O).
   */
  async getFamilySummary(
    actorId: string,
    schoolId: string,
    studentId: string,
    query?: FamilySummaryQuery
  ): Promise<FamilySummary> {
    const parsedQuery = FamilySummaryQuerySchema.safeParse(query ?? {});
    if (!parsedQuery.success) {
      throw new ValidationError(`Parámetros de consulta inválidos: ${parsedQuery.error.message}`);
    }
    const validatedQuery = parsedQuery.data;

    // 1. Autorización institucional y por objeto
    const accountRes = await this.pool.query(
      `SELECT a.id, a.active FROM app.accounts a WHERE a.id = $1`,
      [actorId]
    );
    if (accountRes.rows.length === 0 || !accountRes.rows[0].active) {
      throw new ForbiddenError('Acceso denegado: cuenta inexistente o inactiva');
    }

    const rolesRes = await this.pool.query(
      `SELECT role FROM app.account_roles WHERE account_id = $1 AND school_id = $2`,
      [actorId, schoolId]
    );
    const roles = rolesRes.rows.map((r) => r.role);
    const isAdmin = roles.includes('ADMIN');
    const isGuardian = roles.includes('GUARDIAN');

    if (!isAdmin && !isGuardian) {
      throw new ForbiddenError('Acceso denegado: rol no autorizado para portal familiar');
    }

    if (isGuardian && !isAdmin) {
      const today = this.clock.now().toISOString().substring(0, 10);
      const linkCheck = await this.pool.query(
        `SELECT l.id
         FROM app.guardian_student_links l
         JOIN app.guardians g ON g.id = l.guardian_id
         WHERE g.account_id = $1
           AND g.school_id = $2
           AND g.status = 'ACTIVE'
           AND l.student_id = $3
           AND l.school_id = $2
           AND l.status = 'ACTIVE'
           AND l.valid_from <= $4
           AND (l.valid_to IS NULL OR l.valid_to >= $4)`,
        [actorId, schoolId, studentId, today]
      );

      if (linkCheck.rows.length === 0) {
        throw new ForbiddenError(
          'Acceso denegado: no cuenta con un vínculo familiar activo y vigente con el estudiante solicitado'
        );
      }
    }

    // 2. Obtener datos del estudiante
    const studentRes = await this.pool.query(
      `SELECT id, code, given_names, family_names, status FROM app.students
       WHERE school_id = $1 AND id = $2`,
      [schoolId, studentId]
    );

    if (studentRes.rows.length === 0) {
      throw new NotFoundError('Estudiante no encontrado en la institución');
    }

    const student = studentRes.rows[0];
    const studentLabel = `${student.given_names} ${student.family_names}`;

    // 3. Matrícula y sección
    const enrollmentRes = await this.pool.query(
      `SELECT en.section_id, en.valid_from, sec.name as section_name, sec.shift_id
       FROM app.enrollments en
       JOIN app.sections sec ON sec.id = en.section_id
       WHERE en.school_id = $1 AND en.student_id = $2 AND en.status = 'ACTIVE'
       ORDER BY en.valid_from DESC
       LIMIT 1`,
      [schoolId, studentId]
    );

    const sectionName = enrollmentRes.rows.length > 0 ? enrollmentRes.rows[0].section_name : 'Sin sección';
    const sectionId = enrollmentRes.rows.length > 0 ? enrollmentRes.rows[0].section_id : null;
    const shiftId = enrollmentRes.rows.length > 0 ? enrollmentRes.rows[0].shift_id : null;
    const enrollmentStart = enrollmentRes.rows.length > 0 && enrollmentRes.rows[0].valid_from
      ? new Date(enrollmentRes.rows[0].valid_from).toISOString().substring(0, 10)
      : '2026-03-01';

    const todayStr = this.clock.now().toISOString().substring(0, 10);
    const startDate = validatedQuery.startDate || enrollmentStart;
    const endDate = validatedQuery.endDate || todayStr;

    // 4. Bloque Aula
    let crPresent = 0;
    let crAbsentJustified = 0;
    let crAbsentUnjustified = 0;
    let crExempt = 0;
    let crPending = 0;
    let crOnTime = 0;
    let crLate = 0;
    let crUndetermined = 0;

    if (sectionId) {
      const sessionsRes = await this.pool.query(
        `SELECT cs.id, cs.school_day, cs.state, cs.quality_status,
                r.id as result_id, r.presence, r.punctuality, r.justification,
                roster.exempt as roster_exempt,
                ex.id as formal_exemption_id
         FROM app.class_sessions cs
         LEFT JOIN app.class_roster roster ON roster.session_id = cs.id AND roster.student_id = $2
         LEFT JOIN app.class_results r ON r.session_id = cs.id AND r.student_id = $2 AND r.status = 'ACTIVE'
         LEFT JOIN app.exemptions ex ON ex.school_id = $1 AND ex.student_id = $2
               AND ex.context IN ('CLASS', 'ALL') AND ex.status = 'APPROVED'
               AND ex.start_date <= cs.school_day AND ex.end_date >= cs.school_day
         WHERE cs.school_id = $1
           AND cs.section_id = $3
           AND cs.school_day >= $4
           AND cs.school_day <= $5
         ORDER BY cs.school_day ASC`,
        [schoolId, studentId, sectionId, startDate, endDate]
      );

      for (const row of sessionsRes.rows) {
        const isExempt = !!row.formal_exemption_id || row.roster_exempt === true || row.presence === 'EXEMPT';

        if (row.state === 'CLOSED') {
          if (isExempt) {
            crExempt++;
          } else if (row.presence === 'PRESENT') {
            crPresent++;
            if (row.punctuality === 'ON_TIME') crOnTime++;
            else if (row.punctuality === 'LATE') crLate++;
            else crUndetermined++;
          } else if (row.presence === 'ABSENT') {
            if (row.justification === 'JUSTIFIED') {
              crAbsentJustified++;
            } else {
              crAbsentUnjustified++;
            }
          } else {
            // Sin resultado en sesión cerrada y no exento -> falta injustificada
            crAbsentUnjustified++;
          }
        } else {
          // Sesión no cerrada (PLANNED, OPEN, CLOSING)
          crPending++;
        }
      }
    }

    const crAbsent = crAbsentJustified + crAbsentUnjustified;
    const crEvaluated = crPresent + crAbsent;
    const crAttendanceRate = crEvaluated > 0
      ? Math.round((100 * crPresent / crEvaluated) * 100) / 100
      : null;
    const crCoverageRate = (crEvaluated + crPending) > 0
      ? Math.round((100 * crEvaluated / (crEvaluated + crPending)) * 100) / 100
      : null;
    const crLateRate = (crLate + crOnTime) > 0
      ? Math.round((100 * crLate / (crLate + crOnTime)) * 100) / 100
      : null;

    // 5. Bloque Puerta
    let gtEntries = 0;
    let gtNoEntry = 0;
    let gtExempt = 0;
    let gtPending = 0;
    let gtOnTime = 0;
    let gtLate = 0;
    let gtUndetermined = 0;

    if (shiftId) {
      const gateDaysRes = await this.pool.query(
        `SELECT gd.id, gd.school_day, gd.state,
                ge.id as entry_id, ge.punctuality,
                ex.id as formal_exemption_id
         FROM app.gate_days gd
         LEFT JOIN LATERAL (
           SELECT ge.id, ge.punctuality
           FROM app.gate_entries ge
           WHERE ge.gate_day_id = gd.id AND ge.student_id = $2 AND ge.status = 'ACTIVE'
           ORDER BY ge.observed_at ASC
           LIMIT 1
         ) ge ON TRUE
         LEFT JOIN app.exemptions ex ON ex.school_id = $1 AND ex.student_id = $2
               AND ex.context IN ('GATE', 'ALL') AND ex.status = 'APPROVED'
               AND ex.start_date <= gd.school_day AND ex.end_date >= gd.school_day
         WHERE gd.school_id = $1
           AND gd.shift_id = $3
           AND gd.school_day >= $4
           AND gd.school_day <= $5
         ORDER BY gd.school_day ASC`,
        [schoolId, studentId, shiftId, startDate, endDate]
      );

      for (const row of gateDaysRes.rows) {
        const isExempt = !!row.formal_exemption_id;
        if (isExempt) {
          gtExempt++;
        } else if (row.entry_id) {
          gtEntries++;
          if (row.punctuality === 'ON_TIME') gtOnTime++;
          else if (row.punctuality === 'LATE') gtLate++;
          else gtUndetermined++;
        } else {
          if (row.state === 'CLOSED') {
            gtNoEntry++;
          } else {
            gtPending++;
          }
        }
      }
    }

    const gtEvaluated = gtEntries + gtNoEntry;
    const gtEntryRate = gtEvaluated > 0
      ? Math.round((100 * gtEntries / gtEvaluated) * 100) / 100
      : null;
    const gtLateRate = (gtLate + gtOnTime) > 0
      ? Math.round((100 * gtLate / (gtLate + gtOnTime)) * 100) / 100
      : null;

    return {
      studentId,
      studentLabel,
      sectionLabel: sectionName,
      startDate,
      endDate,
      classroom: {
        totalEvaluatedSessions: crEvaluated,
        present: crPresent,
        absent: crAbsent,
        absentJustified: crAbsentJustified,
        absentUnjustified: crAbsentUnjustified,
        exempt: crExempt,
        pending: crPending,
        attendanceRate: crAttendanceRate,
        coverageRate: crCoverageRate,
        punctuality: {
          onTime: crOnTime,
          late: crLate,
          undetermined: crUndetermined,
          lateRate: crLateRate,
        },
      },
      gate: {
        totalEvaluatedDays: gtEvaluated,
        entries: gtEntries,
        noEntry: gtNoEntry,
        exempt: gtExempt,
        pending: gtPending,
        entryRate: gtEntryRate,
        punctuality: {
          onTime: gtOnTime,
          late: gtLate,
          undetermined: gtUndetermined,
          lateRate: gtLateRate,
        },
      },
      computedAt: this.clock.now().toISOString(),
    };
  }

  /**
   * Obtiene el calendario escolar familiar con los dos controles independientes (puerta y aula)
   * por fecha, leyenda accesible y desglose veraz sin deducir ausencias ante datos faltantes (RF-POR-03).
   */
  async getFamilyCalendar(
    actorId: string,
    schoolId: string,
    studentId: string,
    query?: FamilyCalendarQuery
  ): Promise<FamilyCalendar> {
    await this.assertActiveAccount(actorId);

    const today = this.clock.todaySchoolDay();

    const rolesRes = await this.pool.query(
      `SELECT role FROM app.account_roles WHERE account_id = $1 AND school_id = $2`,
      [actorId, schoolId]
    );
    const roles = rolesRes.rows.map((r: { role: string }) => r.role);
    const isAdmin = roles.includes('ADMIN');
    const isGuardian = roles.includes('GUARDIAN');

    if (!isAdmin && !isGuardian) {
      throw new ForbiddenError('Acceso denegado: rol no autorizado para portal familiar');
    }

    // 1. Obtener datos del estudiante
    const studentRes = await this.pool.query(
      `SELECT id, given_names, family_names, code
       FROM app.students
       WHERE id = $1 AND school_id = $2`,
      [studentId, schoolId]
    );

    if (studentRes.rows.length === 0) {
      throw new NotFoundError('Estudiante no encontrado');
    }
    const student = studentRes.rows[0];
    const studentLabel = `${student.given_names} ${student.family_names}`;

    // 2. Verificación de autorización por objeto (CURRENT_GUARDIAN_LINK)
    if (isGuardian && !isAdmin) {
      const linkCheck = await this.pool.query(
        `SELECT l.id
         FROM app.guardian_student_links l
         JOIN app.guardians g ON g.id = l.guardian_id
         WHERE g.account_id = $1
           AND g.school_id = $2
           AND g.status = 'ACTIVE'
           AND l.student_id = $3
           AND l.school_id = $2
           AND l.status = 'ACTIVE'
           AND l.valid_from <= $4
           AND (l.valid_to IS NULL OR l.valid_to >= $4)`,
        [actorId, schoolId, studentId, today]
      );

      if (linkCheck.rows.length === 0) {
        throw new ForbiddenError(
          'Acceso denegado: no cuenta con un vínculo familiar activo y vigente con el estudiante solicitado'
        );
      }
    }

    // 2. Resolver fechas del calendario
    let startDate: string;
    let endDate: string;

    if (query?.month) {
      const match = query.month.match(/^(\d{4})-(\d{2})$/);
      if (!match) {
        throw new ValidationError('Formato de mes debe ser YYYY-MM');
      }
      const y = parseInt(match[1], 10);
      const m = parseInt(match[2], 10);
      const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
      startDate = `${query.month}-01`;
      endDate = `${query.month}-${String(lastDay).padStart(2, '0')}`;
    } else if (query?.startDate && query?.endDate) {
      if (query.startDate > query.endDate) {
        throw new ValidationError('startDate no puede ser posterior a endDate');
      }
      startDate = query.startDate;
      endDate = query.endDate;
    } else {
      // Default al mes escolar actual de 'today'
      const match = today.match(/^(\d{4})-(\d{2})/);
      const yearMonth = match ? match[0] : '2026-03';
      const y = parseInt(yearMonth.slice(0, 4), 10);
      const m = parseInt(yearMonth.slice(5, 7), 10);
      const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
      startDate = `${yearMonth}-01`;
      endDate = `${yearMonth}-${String(lastDay).padStart(2, '0')}`;
    }

    // 3. Matrícula activa del estudiante
    const enrollmentRes = await this.pool.query(
      `SELECT e.id, e.section_id, e.academic_year_id, e.valid_from, e.valid_to,
              sec.name as section_name, sec.shift_id
       FROM app.enrollments e
       JOIN app.sections sec ON sec.id = e.section_id
       WHERE e.school_id = $1 AND e.student_id = $2 AND e.status = 'ACTIVE'
       ORDER BY e.valid_from DESC
       LIMIT 1`,
      [schoolId, studentId]
    );

    let sectionName = 'Sin sección';
    let sectionId: string | null = null;
    let shiftId: string | null = null;
    let academicYearId: string | null = null;
    let enrollmentValidFrom = '1970-01-01';
    let enrollmentValidTo = '9999-12-31';

    if (enrollmentRes.rows.length > 0) {
      const enr = enrollmentRes.rows[0];
      sectionId = enr.section_id;
      shiftId = enr.shift_id;
      academicYearId = enr.academic_year_id;
      sectionName = enr.section_name;
      enrollmentValidFrom = enr.valid_from instanceof Date
        ? enr.valid_from.toISOString().slice(0, 10)
        : String(enr.valid_from);
      if (enr.valid_to) {
        enrollmentValidTo = enr.valid_to instanceof Date
          ? enr.valid_to.toISOString().slice(0, 10)
          : String(enr.valid_to);
      }
    }

    // 4. Consultar días base del calendario y overrides
    const calDaysMap = new Map<string, { isSchoolDay: boolean; dayType: string; description: string | null }>();
    if (academicYearId) {
      const calDaysRes = await this.pool.query(
        `SELECT date, is_school_day, day_type, description
         FROM app.calendar_days
         WHERE school_id = $1 AND academic_year_id = $2 AND date >= $3 AND date <= $4`,
        [schoolId, academicYearId, startDate, endDate]
      );
      for (const row of calDaysRes.rows) {
        const dStr = row.date instanceof Date ? row.date.toISOString().slice(0, 10) : String(row.date);
        calDaysMap.set(dStr, {
          isSchoolDay: row.is_school_day,
          dayType: row.day_type,
          description: row.description,
        });
      }
    }

    // Overrides de calendario (suspensiones, feriados extraordinarios)
    const overridesMap = new Map<string, { isSchoolDay: boolean; kind: string; reason: string }>();
    const overridesRes = await this.pool.query(
      `SELECT start_date, end_date, is_school_day, kind, reason, precedence
       FROM app.calendar_overrides
       WHERE school_id = $1 AND status = 'ACTIVE'
         AND start_date <= $3 AND end_date >= $2
       ORDER BY precedence DESC`,
      [schoolId, startDate, endDate]
    );
    for (const ov of overridesRes.rows) {
      const s = ov.start_date instanceof Date ? ov.start_date.toISOString().slice(0, 10) : String(ov.start_date);
      const e = ov.end_date instanceof Date ? ov.end_date.toISOString().slice(0, 10) : String(ov.end_date);
      let cur = new Date(`${s}T00:00:00Z`);
      const endD = new Date(`${e}T00:00:00Z`);
      while (cur <= endD) {
        const curStr = cur.toISOString().slice(0, 10);
        if (!overridesMap.has(curStr)) {
          overridesMap.set(curStr, {
            isSchoolDay: ov.is_school_day,
            kind: ov.kind,
            reason: ov.reason,
          });
        }
        cur.setUTCDate(cur.getUTCDate() + 1);
      }
    }

    // 5. Exenciones del estudiante en el rango
    const exemptionsRes = await this.pool.query(
      `SELECT start_date, end_date, context, reason
       FROM app.exemptions
       WHERE school_id = $1 AND student_id = $2 AND status = 'APPROVED'
         AND start_date <= $4 AND end_date >= $3`,
      [schoolId, studentId, startDate, endDate]
    );

    // 6. Consultar entradas de puerta en el rango
    const gateDaysRes = await this.pool.query(
      `SELECT gd.id, gd.school_day, gd.state,
              ge.punctuality, ge.observed_at
       FROM app.gate_days gd
       LEFT JOIN LATERAL (
         SELECT punctuality, observed_at
         FROM app.gate_entries
         WHERE gate_day_id = gd.id AND student_id = $2 AND status = 'ACTIVE'
         ORDER BY observed_at ASC
         LIMIT 1
       ) ge ON TRUE
       WHERE gd.school_id = $1 AND gd.school_day >= $3 AND gd.school_day <= $4
         ${shiftId ? 'AND gd.shift_id = $5' : ''}`,
      shiftId ? [schoolId, studentId, startDate, endDate, shiftId] : [schoolId, studentId, startDate, endDate]
    );
    const gateDayMap = new Map<string, { state: string; punctuality: string | null; observedAt: string | null; hasEntry: boolean }>();
    for (const row of gateDaysRes.rows) {
      const dStr = row.school_day instanceof Date ? row.school_day.toISOString().slice(0, 10) : String(row.school_day);
      gateDayMap.set(dStr, {
        state: row.state,
        punctuality: row.punctuality ?? null,
        observedAt: row.observed_at ? (row.observed_at instanceof Date ? row.observed_at.toISOString() : String(row.observed_at)) : null,
        hasEntry: !!row.observed_at,
      });
    }

    // 7. Consultar sesiones y resultados de aula en el rango
    const classSessionsRes = await this.pool.query(
      `SELECT cs.id, cs.school_day, cs.state as session_state, cs.quality_status,
              cr.presence, cr.punctuality, cr.justification, cr.recorded_at
       FROM app.class_sessions cs
       LEFT JOIN app.class_results cr ON cr.session_id = cs.id AND cr.student_id = $2 AND cr.status = 'ACTIVE'
       WHERE cs.school_id = $1 AND cs.school_day >= $3 AND cs.school_day <= $4
         ${sectionId ? 'AND cs.section_id = $5' : ''}`,
      sectionId ? [schoolId, studentId, startDate, endDate, sectionId] : [schoolId, studentId, startDate, endDate]
    );
    const classSessionMap = new Map<string, {
      sessionState: string;
      qualityStatus: string;
      presence: string | null;
      punctuality: string | null;
      justification: string | null;
      recordedAt: string | null;
    }>();
    for (const row of classSessionsRes.rows) {
      const dStr = row.school_day instanceof Date ? row.school_day.toISOString().slice(0, 10) : String(row.school_day);
      classSessionMap.set(dStr, {
        sessionState: row.session_state,
        qualityStatus: row.quality_status,
        presence: row.presence ?? null,
        punctuality: row.punctuality ?? null,
        justification: row.justification ?? null,
        recordedAt: row.recorded_at ? (row.recorded_at instanceof Date ? row.recorded_at.toISOString() : String(row.recorded_at)) : null,
      });
    }

    // 8. Construir cada día del calendario
    const days: FamilyCalendarDay[] = [];
    let curDate = new Date(`${startDate}T00:00:00Z`);
    const endDateObj = new Date(`${endDate}T00:00:00Z`);

    while (curDate <= endDateObj) {
      const dateStr = curDate.toISOString().slice(0, 10);
      const jsDay = curDate.getUTCDay(); // 0=Sunday, 1=Monday... 6=Saturday
      const dayOfWeek = jsDay === 0 ? 7 : jsDay;
      const isFuture = dateStr > today;

      // Determinar si está matriculado en esta fecha
      const isEnrolled = dateStr >= enrollmentValidFrom && dateStr <= enrollmentValidTo;

      // Determinar si es día lectivo por calendario / overrides / fin de semana
      let isSchoolDay = dayOfWeek >= 1 && dayOfWeek <= 5;
      let dayType: 'REGULAR' | 'WEEKEND' | 'HOLIDAY' | 'RECESS' | 'SUSPENSION' | 'NOT_ENROLLED' =
        dayOfWeek === 6 || dayOfWeek === 7 ? 'WEEKEND' : 'REGULAR';
      let dayTypeLabel = dayOfWeek === 6 || dayOfWeek === 7 ? 'Fin de semana' : 'Día lectivo';

      if (!isEnrolled) {
        isSchoolDay = false;
        dayType = 'NOT_ENROLLED';
        dayTypeLabel = 'Antes de matrícula escolar';
      } else if (overridesMap.has(dateStr)) {
        const ov = overridesMap.get(dateStr)!;
        isSchoolDay = ov.isSchoolDay;
        dayType = ov.kind === 'SUSPENSION' ? 'SUSPENSION' : (ov.kind === 'HOLIDAY' ? 'HOLIDAY' : 'RECESS');
        dayTypeLabel = ov.reason || 'Excepción de calendario';
      } else if (calDaysMap.has(dateStr)) {
        const cd = calDaysMap.get(dateStr)!;
        isSchoolDay = cd.isSchoolDay;
        dayType = cd.dayType as any;
        dayTypeLabel = cd.description || (cd.isSchoolDay ? 'Día lectivo' : 'Día no lectivo');
      }

      // Exenciones para este día
      const exForDay = exemptionsRes.rows.filter((ex: any) => {
        const s = ex.start_date instanceof Date ? ex.start_date.toISOString().slice(0, 10) : String(ex.start_date);
        const e = ex.end_date instanceof Date ? ex.end_date.toISOString().slice(0, 10) : String(ex.end_date);
        return dateStr >= s && dateStr <= e;
      });
      const hasGateExemption = exForDay.some((ex: any) => ex.context === 'GATE' || ex.context === 'ALL');
      const hasClassExemption = exForDay.some((ex: any) => ex.context === 'CLASS' || ex.context === 'ALL');

      // Resolver indicador de Puerta
      let gateIndicator: {
        state: CalendarGateState;
        label: string;
        icon: string;
        punctuality?: 'ON_TIME' | 'LATE' | 'UNDETERMINED' | null;
        recordedAt?: string | null;
      };

      if (!isEnrolled) {
        gateIndicator = { state: 'NOT_APPLICABLE', label: 'Sin matrícula vigente', icon: 'minus-circle' };
      } else if (isFuture) {
        gateIndicator = { state: 'FUTURE', label: 'Fecha futura', icon: 'calendar' };
      } else if (!isSchoolDay) {
        gateIndicator = { state: 'NOT_APPLICABLE', label: dayTypeLabel, icon: 'calendar-off' };
      } else if (hasGateExemption) {
        gateIndicator = { state: 'EXEMPT', label: 'Exonerado de ingreso general', icon: 'shield-check' };
      } else {
        const gd = gateDayMap.get(dateStr);
        if (gd && gd.hasEntry) {
          const punct = (gd.punctuality || 'ON_TIME') as 'ON_TIME' | 'LATE' | 'UNDETERMINED';
          const label = punct === 'LATE' ? 'Ingreso tarde' : (punct === 'ON_TIME' ? 'Ingreso puntual' : 'Ingreso registrado');
          const icon = punct === 'LATE' ? 'clock-alert' : 'check-circle';
          gateIndicator = {
            state: 'ENTRY',
            label,
            icon,
            punctuality: punct,
            recordedAt: gd.observedAt,
          };
        } else if (gd && gd.state === 'CLOSED') {
          gateIndicator = { state: 'NO_ENTRY', label: 'Sin ingreso registrado', icon: 'x-circle' };
        } else if (gd && gd.state === 'REQUIRES_REVIEW') {
          gateIndicator = { state: 'REQUIRES_REVIEW', label: 'Puerta en revisión', icon: 'alert-triangle' };
        } else {
          // Jornada de puerta en curso (OPEN) o día sin consolidar
          gateIndicator = { state: 'PENDING', label: 'Ingreso pendiente o jornada en curso', icon: 'hourglass' };
        }
      }

      // Resolver indicador de Aula
      let classIndicator: {
        state: CalendarClassroomState;
        label: string;
        icon: string;
        punctuality?: 'ON_TIME' | 'LATE' | 'UNDETERMINED' | null;
        justification?: 'NONE' | 'PENDING' | 'JUSTIFIED' | 'REJECTED';
      };

      if (!isEnrolled) {
        classIndicator = { state: 'NOT_APPLICABLE', label: 'Sin matrícula vigente', icon: 'minus-circle' };
      } else if (isFuture) {
        classIndicator = { state: 'FUTURE', label: 'Fecha futura', icon: 'calendar' };
      } else if (!isSchoolDay) {
        classIndicator = { state: 'NOT_APPLICABLE', label: dayTypeLabel, icon: 'calendar-off' };
      } else if (hasClassExemption) {
        classIndicator = { state: 'EXEMPT', label: 'Exonerado de asistencia en aula', icon: 'shield-check' };
      } else {
        const cs = classSessionMap.get(dateStr);
        if (cs) {
          if (cs.sessionState === 'CLOSED') {
            if (cs.presence === 'PRESENT') {
              const punct = (cs.punctuality || 'ON_TIME') as 'ON_TIME' | 'LATE' | 'UNDETERMINED';
              const label = punct === 'LATE' ? 'Presente en aula (tarde)' : 'Presente en aula (puntual)';
              const icon = punct === 'LATE' ? 'user-clock' : 'user-check';
              classIndicator = {
                state: 'PRESENT',
                label,
                icon,
                punctuality: punct,
              };
            } else if (cs.presence === 'ABSENT') {
              const just = (cs.justification || 'NONE') as 'NONE' | 'PENDING' | 'JUSTIFIED' | 'REJECTED';
              const label = just === 'JUSTIFIED' ? 'Falta justificada' : 'Falta injustificada';
              const icon = just === 'JUSTIFIED' ? 'file-text' : 'user-x';
              classIndicator = {
                state: 'ABSENT',
                label,
                icon,
                justification: just,
              };
            } else if (cs.presence === 'EXEMPT') {
              classIndicator = { state: 'EXEMPT', label: 'Exonerado de asistencia en aula', icon: 'shield-check' };
            } else {
              // Sin registro en sesión cerrada -> Falta injustificada
              classIndicator = {
                state: 'ABSENT',
                label: 'Falta injustificada',
                icon: 'user-x',
                justification: 'NONE',
              };
            }
          } else if (cs.qualityStatus === 'REQUIRES_REVIEW') {
            classIndicator = { state: 'REQUIRES_REVIEW', label: 'Sesión en revisión / reconciliación', icon: 'alert-triangle' };
          } else {
            // Sesión no cerrada (PLANNED, OPEN, CLOSING)
            classIndicator = { state: 'PENDING', label: 'Sesión de aula en curso', icon: 'hourglass' };
          }
        } else {
          // CRITICAL S9: No convierte datos faltantes en ausencia
          classIndicator = { state: 'PENDING', label: 'Sesión no iniciada / pendiente', icon: 'hourglass' };
        }
      }

      days.push({
        date: dateStr,
        dayOfWeek,
        isSchoolDay,
        dayType,
        dayTypeLabel,
        isFuture,
        gate: gateIndicator,
        classroom: classIndicator,
      });

      curDate.setUTCDate(curDate.getUTCDate() + 1);
    }

    return {
      studentId,
      studentLabel,
      sectionLabel: sectionName,
      startDate,
      endDate,
      days,
      legend: DEFAULT_CALENDAR_LEGEND,
      computedAt: this.clock.now().toISOString(),
    };
  }

  /**
   * Consulta el historial detallado de asistencia por estudiante con preservación estricta de la
   * sección histórica en la que se encontraba el alumno en cada fecha (RF-POR-04, S10, S11).
   */
  async getFamilyHistory(
    actorId: string,
    schoolId: string,
    studentId: string,
    query?: FamilyHistoryQuery
  ): Promise<FamilyHistoryPage> {
    await this.assertActiveAccount(actorId);

    const today = this.clock.todaySchoolDay();

    const rolesRes = await this.pool.query(
      `SELECT role FROM app.account_roles WHERE account_id = $1 AND school_id = $2`,
      [actorId, schoolId]
    );
    const roles = rolesRes.rows.map((r: { role: string }) => r.role);
    const isAdmin = roles.includes('ADMIN');
    const isGuardian = roles.includes('GUARDIAN');

    if (!isAdmin && !isGuardian) {
      throw new ForbiddenError('Acceso denegado: rol no autorizado para portal familiar');
    }

    // 1. Obtener estudiante
    const studentRes = await this.pool.query(
      `SELECT id, given_names, family_names, code
       FROM app.students
       WHERE id = $1 AND school_id = $2`,
      [studentId, schoolId]
    );

    if (studentRes.rows.length === 0) {
      throw new NotFoundError('Estudiante no encontrado');
    }
    const student = studentRes.rows[0];
    const studentLabel = `${student.given_names} ${student.family_names}`;

    // 2. Verificación de autorización por objeto (CURRENT_GUARDIAN_LINK)
    if (isGuardian && !isAdmin) {
      const linkCheck = await this.pool.query(
        `SELECT l.id
         FROM app.guardian_student_links l
         JOIN app.guardians g ON g.id = l.guardian_id
         WHERE g.account_id = $1
           AND g.school_id = $2
           AND g.status = 'ACTIVE'
           AND l.student_id = $3
           AND l.school_id = $2
           AND l.status = 'ACTIVE'
           AND l.valid_from <= $4
           AND (l.valid_to IS NULL OR l.valid_to >= $4)`,
        [actorId, schoolId, studentId, today]
      );

      if (linkCheck.rows.length === 0) {
        throw new ForbiddenError(
          'Acceso denegado: no cuenta con un vínculo familiar activo y vigente con el estudiante solicitado'
        );
      }
    }

    // 3. Resolver fechas
    let startDate: string | undefined;
    let endDate: string | undefined;

    if (query?.month) {
      const match = query.month.match(/^(\d{4})-(\d{2})$/);
      if (!match) {
        throw new ValidationError('Formato de mes debe ser YYYY-MM');
      }
      const y = parseInt(match[1], 10);
      const m = parseInt(match[2], 10);
      const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
      startDate = `${query.month}-01`;
      endDate = `${query.month}-${String(lastDay).padStart(2, '0')}`;
    } else {
      if (query?.startDate && query?.endDate && query.startDate > query.endDate) {
        throw new ValidationError('startDate no puede ser posterior a endDate');
      }
      startDate = query?.startDate;
      endDate = query?.endDate;
    }

    // 4. Obtener matrículas históricas del estudiante (para resolver sección histórica por fecha)
    const enrollmentsRes = await this.pool.query(
      `SELECT en.section_id, en.academic_year_id, en.valid_from, en.valid_to,
              sec.name as section_name
       FROM app.enrollments en
       JOIN app.sections sec ON sec.id = en.section_id
       WHERE en.school_id = $1 AND en.student_id = $2 AND en.status = 'ACTIVE'
       ORDER BY en.valid_from ASC`,
      [schoolId, studentId]
    );

    const currentSectionLabel = enrollmentsRes.rows.length > 0
      ? enrollmentsRes.rows[enrollmentsRes.rows.length - 1].section_name
      : 'Sin sección';

    // 5. Consultar días con actividad
    const daysRes = await this.pool.query(
      `SELECT DISTINCT school_day
       FROM (
         SELECT cs.school_day FROM app.class_sessions cs
         JOIN app.class_results cr ON cr.session_id = cs.id
         WHERE cs.school_id = $1 AND cr.student_id = $2 AND cr.status = 'ACTIVE'
         UNION
         SELECT gd.school_day FROM app.gate_days gd
         JOIN app.gate_entries ge ON ge.gate_day_id = gd.id
         WHERE gd.school_id = $1 AND ge.student_id = $2 AND ge.status = 'ACTIVE'
         UNION
         SELECT cs.school_day FROM app.class_sessions cs
         WHERE cs.school_id = $1 AND cs.section_id IN (
           SELECT section_id FROM app.enrollments WHERE school_id = $1 AND student_id = $2 AND status = 'ACTIVE'
         )
       ) d
       WHERE 1=1
         ${startDate ? 'AND school_day >= $3' : ''}
         ${endDate ? `AND school_day <= $${startDate ? 4 : 3}` : ''}
       ORDER BY school_day DESC`,
      [schoolId, studentId, ...(startDate ? [startDate] : []), ...(endDate ? [endDate] : [])]
    );

    const limit = Math.min(Math.max(query?.limit ?? 20, 1), 100);
    let offset = 0;
    if (query?.cursor) {
      try {
        const decoded = Buffer.from(query.cursor, 'base64').toString('utf8');
        const parsed = parseInt(decoded, 10);
        if (!isNaN(parsed) && parsed >= 0) offset = parsed;
      } catch {
        // cursor inválido -> offset 0
      }
    }

    const totalCount = daysRes.rows.length;
    const paginatedSchoolDays = daysRes.rows.slice(offset, offset + limit).map((r) => {
      return r.school_day instanceof Date ? r.school_day.toISOString().slice(0, 10) : String(r.school_day);
    });

    const nextCursor = offset + limit < totalCount
      ? Buffer.from(String(offset + limit), 'utf8').toString('base64')
      : null;

    // Consultar detalles para estos días
    const items: FamilyHistoryItem[] = [];

    for (const sDay of paginatedSchoolDays) {
      // Resolver sección histórica para este día específico (S11)
      let histSectionId: string = '';
      let histSectionName: string = 'Sin sección';

      const sessionRes = await this.pool.query(
        `SELECT cs.id as session_id, cs.section_id, cs.state as session_state,
                sec.name as section_name,
                cr.id as result_id, cr.presence, cr.punctuality, cr.justification, cr.recorded_at
         FROM app.class_sessions cs
         JOIN app.sections sec ON sec.id = cs.section_id
         LEFT JOIN app.class_results cr ON cr.session_id = cs.id AND cr.student_id = $2 AND cr.status = 'ACTIVE'
         WHERE cs.school_id = $1 AND cs.school_day = $3
           AND (cr.id IS NOT NULL OR cs.section_id IN (
             SELECT section_id FROM app.enrollments
             WHERE school_id = $1 AND student_id = $2 AND status = 'ACTIVE'
               AND valid_from <= $3 AND (valid_to IS NULL OR valid_to >= $3)
           ))
         ORDER BY cr.id NULLS LAST
         LIMIT 1`,
        [schoolId, studentId, sDay]
      );

      if (sessionRes.rows.length > 0) {
        histSectionId = sessionRes.rows[0].section_id;
        histSectionName = sessionRes.rows[0].section_name;
      } else {
        const enrMatch = enrollmentsRes.rows.find((en: any) => {
          const vf = en.valid_from instanceof Date ? en.valid_from.toISOString().slice(0, 10) : String(en.valid_from);
          const vt = en.valid_to ? (en.valid_to instanceof Date ? en.valid_to.toISOString().slice(0, 10) : String(en.valid_to)) : '9999-12-31';
          return sDay >= vf && sDay <= vt;
        });
        if (enrMatch) {
          histSectionId = enrMatch.section_id;
          histSectionName = enrMatch.section_name;
        } else if (enrollmentsRes.rows.length > 0) {
          histSectionId = enrollmentsRes.rows[0].section_id;
          histSectionName = enrollmentsRes.rows[0].section_name;
        }
      }

      if (query?.sectionId && histSectionId !== query.sectionId) {
        continue;
      }

      // Puerta
      const gateRes = await this.pool.query(
        `SELECT ge.id, ge.punctuality, ge.justification, ge.observed_at,
                gd.state as gate_state
         FROM app.gate_days gd
         LEFT JOIN LATERAL (
           SELECT id, punctuality, justification, observed_at
           FROM app.gate_entries
           WHERE gate_day_id = gd.id AND student_id = $2 AND status = 'ACTIVE'
           ORDER BY observed_at ASC
           LIMIT 1
         ) ge ON TRUE
         WHERE gd.school_id = $1 AND gd.school_day = $3
         LIMIT 1`,
        [schoolId, studentId, sDay]
      );

      let gateRecord: any = null;
      let gateMissingState: any = null;

      if (gateRes.rows.length > 0) {
        const gr = gateRes.rows[0];
        if (gr.id) {
          gateRecord = {
            id: gr.id,
            context: 'GATE',
            studentId,
            schoolDay: sDay,
            state: 'ENTRY',
            punctuality: gr.punctuality ?? null,
            justification: gr.justification ?? 'NONE',
            recordedAt: gr.observed_at ? (gr.observed_at instanceof Date ? gr.observed_at.toISOString() : String(gr.observed_at)) : null,
          };
        } else {
          gateMissingState = gr.gate_state === 'CLOSED' ? 'NO_ENTRY' : 'PENDING';
        }
      }

      // Aula
      let classroomRecord: any = null;
      let classSessionState: any = null;

      if (sessionRes.rows.length > 0) {
        const sr = sessionRes.rows[0];
        classSessionState = sr.session_state;
        if (sr.result_id) {
          classroomRecord = {
            id: sr.result_id,
            context: 'CLASS',
            studentId,
            schoolDay: sDay,
            state: sr.presence,
            punctuality: sr.punctuality ?? null,
            justification: sr.justification ?? 'NONE',
            recordedAt: sr.recorded_at ? (sr.recorded_at instanceof Date ? sr.recorded_at.toISOString() : String(sr.recorded_at)) : null,
          };
        } else if (sr.session_state === 'CLOSED') {
          classroomRecord = {
            id: randomUUID(),
            context: 'CLASS',
            studentId,
            schoolDay: sDay,
            state: 'ABSENT',
            punctuality: 'UNDETERMINED',
            justification: 'NONE',
            recordedAt: null,
          };
        }
      }

      items.push({
        schoolDay: sDay,
        sectionId: histSectionId,
        sectionName: histSectionName,
        isSchoolDay: true,
        gate: gateRecord,
        gateMissingState,
        classroom: classroomRecord,
        classSessionState,
        relevantCorrection: null,
      });
    }

    return {
      studentId,
      studentLabel,
      currentSectionLabel,
      items,
      nextCursor,
      totalCount,
    };
  }

  /**
   * Genera una constancia individual propia de asistencia escolar para el estudiante vinculado (RF-POR-04).
   */
  async createExport(
    actorId: string,
    schoolId: string,
    studentId: string,
    options?: CreateExportInput
  ): Promise<ExportReceipt> {
    await this.assertActiveAccount(actorId);

    const today = this.clock.todaySchoolDay();

    const rolesRes = await this.pool.query(
      `SELECT role FROM app.account_roles WHERE account_id = $1 AND school_id = $2`,
      [actorId, schoolId]
    );
    const roles = rolesRes.rows.map((r: { role: string }) => r.role);
    const isAdmin = roles.includes('ADMIN');
    const isGuardian = roles.includes('GUARDIAN');

    if (!isAdmin && !isGuardian) {
      throw new ForbiddenError('Acceso denegado: rol no autorizado para generar constancia familiar');
    }

    // 1. Obtener estudiante
    const studentRes = await this.pool.query(
      `SELECT id, given_names, family_names, code
       FROM app.students
       WHERE id = $1 AND school_id = $2`,
      [studentId, schoolId]
    );

    if (studentRes.rows.length === 0) {
      throw new NotFoundError('Estudiante no encontrado');
    }
    const student = studentRes.rows[0];
    const studentLabel = `${student.given_names} ${student.family_names}`;

    // 2. Verificación de autorización por objeto (CURRENT_GUARDIAN_LINK)
    if (isGuardian && !isAdmin) {
      const linkCheck = await this.pool.query(
        `SELECT l.id
         FROM app.guardian_student_links l
         JOIN app.guardians g ON g.id = l.guardian_id
         WHERE g.account_id = $1
           AND g.school_id = $2
           AND g.status = 'ACTIVE'
           AND l.student_id = $3
           AND l.school_id = $2
           AND l.status = 'ACTIVE'
           AND l.valid_from <= $4
           AND (l.valid_to IS NULL OR l.valid_to >= $4)`,
        [actorId, schoolId, studentId, today]
      );

      if (linkCheck.rows.length === 0) {
        throw new ForbiddenError(
          'Acceso denegado: no cuenta con un vínculo familiar activo y vigente con el estudiante solicitado'
        );
      }
    }

    const format = options?.format ?? 'CSV';
    const startDate = options?.startDate ?? '2026-03-01';
    const endDate = options?.endDate ?? today;

    if (startDate > endDate) {
      throw new ValidationError('startDate no puede ser posterior a endDate');
    }

    // 3. Obtener historial para generar el contenido
    const history = await this.getFamilyHistory(actorId, schoolId, studentId, {
      startDate,
      endDate,
      limit: 100,
    });

    let fileContent: string;
    let mimeType: string;
    const fileName = `constancia_${student.code}_${startDate}_${endDate}.${format.toLowerCase()}`;

    if (format === 'CSV') {
      mimeType = 'text/csv';
      const lines = [
        `CONSTANCIA DE ASISTENCIA ESCOLAR`,
        `Estudiante: ${studentLabel}`,
        `Codigo: ${student.code}`,
        `Periodo: ${startDate} a ${endDate}`,
        `Fecha de emision: ${this.clock.now().toISOString()}`,
        ``,
        `Fecha,Seccion,Ingreso_Puerta,Puntualidad_Puerta,Asistencia_Aula,Puntualidad_Aula,Justificacion`,
      ];
      for (const item of history.items) {
        const gateState = item.gate ? item.gate.state : (item.gateMissingState || 'PENDING');
        const gatePunct = item.gate?.punctuality || '';
        const classState = item.classroom ? item.classroom.state : (item.classSessionState || 'PENDING');
        const classPunct = item.classroom?.punctuality || '';
        const classJust = item.classroom?.justification || 'NONE';
        lines.push(`${item.schoolDay},${item.sectionName},${gateState},${gatePunct},${classState},${classPunct},${classJust}`);
      }
      fileContent = lines.join('\n');
    } else {
      mimeType = 'application/pdf';
      fileContent = `%PDF-1.4 CONSTANCIA DE ASISTENCIA ESCOLAR - ${studentLabel} (${student.code}) - PERIODO: ${startDate} A ${endDate}`;
    }

    const exportId = randomUUID();
    const downloadToken = randomBytes(24).toString('hex');
    const expiresAt = new Date(this.clock.now().getTime() + 24 * 60 * 60 * 1000); // 24 horas

    await this.pool.query(
      `INSERT INTO app.exports (
         id, school_id, actor_id, student_id, export_type, format, status,
         file_name, mime_type, file_content, download_token, expires_at, created_at, updated_at
       ) VALUES (
         $1, $2, $3, $4, 'FAMILY_CERTIFICATE', $5, 'READY',
         $6, $7, $8, $9, $10, NOW(), NOW()
       )`,
      [
        exportId,
        schoolId,
        actorId,
        studentId,
        format,
        fileName,
        mimeType,
        fileContent,
        downloadToken,
        expiresAt.toISOString(),
      ]
    );

    return {
      exportId,
      studentId,
      studentLabel,
      fileName,
      format,
      downloadToken,
      expiresAt: expiresAt.toISOString(),
      status: 'READY',
    };
  }

  /**
   * Descarga la constancia o exportación autorizada revalidando estrictamente el acceso y vigencia
   * del vínculo familiar al momento de la descarga (RF-POR-04, S12).
   */
  async downloadExport(
    actorId: string,
    schoolId: string,
    exportId: string,
    downloadToken: string
  ): Promise<DownloadExportResult> {
    await this.assertActiveAccount(actorId);

    const today = this.clock.todaySchoolDay();

    const rolesRes = await this.pool.query(
      `SELECT role FROM app.account_roles WHERE account_id = $1 AND school_id = $2`,
      [actorId, schoolId]
    );
    const roles = rolesRes.rows.map((r: { role: string }) => r.role);
    const isAdmin = roles.includes('ADMIN');
    const isGuardian = roles.includes('GUARDIAN');

    if (!isAdmin && !isGuardian) {
      throw new ForbiddenError('Acceso denegado: rol no autorizado para descargar constancia');
    }

    // 1. Obtener registro de exportación
    const exportRes = await this.pool.query(
      `SELECT id, school_id, actor_id, student_id, file_name, mime_type, file_content,
              download_token, expires_at, status
       FROM app.exports
       WHERE id = $1 AND school_id = $2`,
      [exportId, schoolId]
    );

    if (exportRes.rows.length === 0) {
      throw new NotFoundError('Exportación no encontrada');
    }
    const exp = exportRes.rows[0];

    // 2. Validar token
    if (exp.download_token !== downloadToken) {
      throw new NotFoundError('Token de descarga inválido');
    }

    // 3. Validar vencimiento
    if (this.clock.now() > new Date(exp.expires_at) || exp.status === 'EXPIRED') {
      throw new ValidationError('El enlace de descarga ha expirado');
    }

    // 4. Invariante S12: Revalidación estricta del vínculo familiar vigente al momento de la descarga
    if (isGuardian && !isAdmin) {
      const linkCheck = await this.pool.query(
        `SELECT l.id
         FROM app.guardian_student_links l
         JOIN app.guardians g ON g.id = l.guardian_id
         WHERE g.account_id = $1
           AND g.school_id = $2
           AND g.status = 'ACTIVE'
           AND l.student_id = $3
           AND l.school_id = $2
           AND l.status = 'ACTIVE'
           AND l.valid_from <= $4
           AND (l.valid_to IS NULL OR l.valid_to >= $4)`,
        [actorId, schoolId, exp.student_id, today]
      );

      if (linkCheck.rows.length === 0) {
        throw new ForbiddenError(
          'Acceso denegado: el vínculo familiar se encuentra revocado o inactivo al momento de descargar'
        );
      }
    }

    return {
      fileName: exp.file_name,
      mimeType: exp.mime_type,
      fileContent: exp.file_content,
    };
  }

  /**
   * Resuelve institución activa, fecha local del colegio, cuenta activa, rol GUARDIAN vigente
   * y perfil de apoderado activo en la escuela.
   */
  private async resolveActiveSchoolAndGuardian(actorId: string, schoolId: string) {
    const nowIso = this.clock.now().toISOString();
    const schoolRes = await this.pool.query(
      `SELECT id, name, timezone, gate_enabled, class_enabled, support_contact,
              (timezone(timezone, $2::timestamptz))::date::text AS today
       FROM app.schools
       WHERE id = $1 AND status = 'ACTIVE'`,
      [schoolId, nowIso]
    );
    if (schoolRes.rows.length === 0) {
      throw new ForbiddenError('Acceso restringido: requiere perfil y rol de apoderado vigentes');
    }
    const sc = schoolRes.rows[0];
    const today = String(sc.today).slice(0, 10);

    const guardRes = await this.pool.query(
      `SELECT g.id AS guardian_id, g.given_names, g.family_names,
              g.email AS guardian_email, g.phone,
              a.email AS account_email, a.given_names AS acc_given_names, a.family_names AS acc_family_names
       FROM app.accounts a
       JOIN app.account_roles r
         ON r.account_id = a.id
        AND r.school_id = $2
        AND r.role = 'GUARDIAN'
        AND r.valid_from <= $3::date
        AND (r.valid_to IS NULL OR r.valid_to >= $3::date)
       JOIN app.guardians g
         ON g.account_id = a.id
        AND g.school_id = $2
        AND g.status = 'ACTIVE'
       WHERE a.id = $1 AND a.active = TRUE
       ORDER BY g.created_at ASC, g.id ASC
       LIMIT 1`,
      [actorId, schoolId, today]
    );
    if (guardRes.rows.length === 0) {
      throw new ForbiddenError('Acceso restringido: requiere perfil y rol de apoderado vigentes');
    }
    const g = guardRes.rows[0];
    const givenNames = String(g.given_names || g.acc_given_names || '').trim();
    const familyNames = String(g.family_names || g.acc_family_names || '').trim();

    return {
      school: {
        id: String(sc.id),
        name: String(sc.name),
        timezone: String(sc.timezone || 'America/Lima'),
        today,
        gateEnabled: sc.gate_enabled !== false,
        classEnabled: sc.class_enabled !== false,
        supportContact: sc.support_contact ? String(sc.support_contact) : null,
      },
      guardian: {
        id: String(g.guardian_id),
        givenNames,
        familyNames,
        fullName: `${givenNames} ${familyNames}`.trim() || 'Apoderado',
        email: g.guardian_email ? String(g.guardian_email) : (g.account_email ? String(g.account_email) : null),
        phone: g.phone ? String(g.phone) : null,
      },
    };
  }

  /**
   * ST-26 · Perfil propio del apoderado y lista de estudiantes vinculados vigentes (solo lectura).
   */
  async getFamilyProfile(actorId: string, schoolId: string): Promise<PortalProfile> {
    const { school, guardian } = await this.resolveActiveSchoolAndGuardian(actorId, schoolId);

    const linksRes = await this.pool.query(
      `SELECT s.id, s.code, s.given_names, s.family_names,
              l.relationship, l.is_primary_contact, l.valid_from AS link_valid_from, l.valid_to AS link_valid_to,
              en.section_label, en.shift_name, en.ay_name, en.ay_start, en.ay_end
       FROM app.guardian_student_links l
       JOIN app.students s
         ON s.id = l.student_id
        AND s.school_id = $2
        AND s.status = 'ACTIVE'
       LEFT JOIN LATERAL (
         SELECT gr.name || ' ' || sec.name || ' · ' || lv.name AS section_label,
                sh.name AS shift_name,
                yr.name AS ay_name,
                yr.start_date AS ay_start,
                yr.end_date AS ay_end
         FROM app.enrollments e
         JOIN app.sections sec ON sec.id = e.section_id AND sec.school_id = $2
         JOIN app.grades gr ON gr.id = sec.grade_id AND gr.school_id = $2
         JOIN app.levels lv ON lv.id = gr.level_id AND lv.school_id = $2
         JOIN app.shifts sh ON sh.id = sec.shift_id AND sh.school_id = $2
         JOIN app.academic_years yr ON yr.id = e.academic_year_id AND yr.school_id = $2
         WHERE e.school_id = $2
           AND e.student_id = s.id
           AND e.status = 'ACTIVE'
         ORDER BY (CASE WHEN e.valid_from <= $3::date AND (e.valid_to IS NULL OR e.valid_to >= $3::date) THEN 0 ELSE 1 END),
                  e.valid_from DESC, e.id ASC
         LIMIT 1
       ) en ON TRUE
       WHERE l.guardian_id = $1
         AND l.school_id = $2
         AND l.status = 'ACTIVE'
         AND l.valid_from <= $3::date
         AND (l.valid_to IS NULL OR l.valid_to >= $3::date)
       ORDER BY s.family_names ASC, s.given_names ASC, s.id ASC`,
      [guardian.id, schoolId, school.today]
    );

    const students = linksRes.rows.map((r: any) => ({
      id: String(r.id),
      code: String(r.code),
      givenNames: String(r.given_names),
      familyNames: String(r.family_names),
      fullName: `${r.given_names} ${r.family_names}`.trim(),
      sectionLabel: r.section_label ? String(r.section_label) : 'Sin matrícula vigente',
      shiftName: r.shift_name ? String(r.shift_name) : null,
      relationship: String(r.relationship || 'LEGAL_GUARDIAN'),
      isPrimaryContact: Boolean(r.is_primary_contact),
      linkValidFrom: toIsoDate(r.link_valid_from),
      linkValidTo: r.link_valid_to ? toIsoDate(r.link_valid_to) : null,
      academicYearName: r.ay_name ? String(r.ay_name) : null,
      academicYearStart: r.ay_start ? toIsoDate(r.ay_start) : null,
      academicYearEnd: r.ay_end ? toIsoDate(r.ay_end) : null,
    }));

    return PortalProfileSchema.parse({
      school,
      guardian: {
        ...guardian,
        isPrimaryContactAny: students.some((st) => st.isPrimaryContact),
      },
      students,
      computedAt: this.clock.now().toISOString(),
    });
  }

  /**
   * ST-26 · Vista consolidada de un hijo vinculado: Hoy, franja semanal, últimos registros,
   * calendario mensual con controles independientes Puerta/Aula, totales del mes e hitos reales.
   */
  async getFamilyOverview(
    actorId: string,
    schoolId: string,
    studentId: string,
    requestedMonth?: string,
    history?: PortalHistoryRequest,
  ): Promise<PortalOverview> {
    const { school, guardian } = await this.resolveActiveSchoolAndGuardian(actorId, schoolId);
    const today = school.today;

    // 1. Autorización por objeto (CURRENT_GUARDIAN_LINK) ANTES de revelar existencia del estudiante
    const linkRes = await this.pool.query(
      `SELECT s.id, s.code, s.given_names, s.family_names
       FROM app.guardian_student_links l
       JOIN app.students s
         ON s.id = l.student_id
        AND s.school_id = $2
        AND s.status = 'ACTIVE'
       WHERE l.guardian_id = $1
         AND l.school_id = $2
         AND l.student_id = $3
         AND l.status = 'ACTIVE'
         AND l.valid_from <= $4::date
         AND (l.valid_to IS NULL OR l.valid_to >= $4::date)
       LIMIT 1`,
      [guardian.id, schoolId, studentId, today]
    );
    if (linkRes.rows.length === 0) {
      throw new ForbiddenError(
        'Acceso denegado: no cuenta con un vínculo familiar activo y vigente con el estudiante solicitado'
      );
    }
    const st = linkRes.rows[0];
    const studentFullName = `${st.given_names} ${st.family_names}`.trim();

    // 2. Validar mes solicitado (default: mes actual del colegio)
    const todayYm = today.slice(0, 7);
    let month = requestedMonth ?? todayYm;
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) {
      throw new ValidationError('Formato de mes debe ser YYYY-MM');
    }

    // 3. Matrículas históricas y vigente del estudiante (incluye TRANSFERRED para preservar cambio de sección)
    const enrollmentsRes = await this.pool.query(
      `SELECT e.id, e.section_id, e.academic_year_id, e.status, e.valid_from, e.valid_to,
              gr.level_id,
              gr.name || ' ' || sec.name || ' · ' || lv.name AS section_label,
              sec.shift_id, sh.name AS shift_name,
              yr.name AS ay_name, yr.start_date AS ay_start, yr.end_date AS ay_end, yr.status AS ay_status
       FROM app.enrollments e
       JOIN app.sections sec ON sec.id = e.section_id AND sec.school_id = $1
       JOIN app.grades gr ON gr.id = sec.grade_id AND gr.school_id = $1
       JOIN app.levels lv ON lv.id = gr.level_id AND lv.school_id = $1
       JOIN app.shifts sh ON sh.id = sec.shift_id AND sh.school_id = $1
       JOIN app.academic_years yr ON yr.id = e.academic_year_id AND yr.school_id = $1
       WHERE e.school_id = $1
         AND e.student_id = $2
         AND e.status IN ('ACTIVE', 'TRANSFERRED')
       ORDER BY e.valid_from ASC, e.id ASC`,
      [schoolId, studentId]
    );

    type EnrRow = {
      id: string;
      sectionId: string;
      levelId: string;
      academicYearId: string;
      status: string;
      validFrom: string;
      validTo: string | null;
      sectionLabel: string;
      shiftId: string;
      shiftName: string;
      ayName: string;
      ayStart: string;
      ayEnd: string;
      ayStatus: string;
    };

    const allEnrollments: EnrRow[] = enrollmentsRes.rows.map((r: any) => ({
      id: String(r.id),
      sectionId: String(r.section_id),
      levelId: String(r.level_id),
      academicYearId: String(r.academic_year_id),
      status: String(r.status),
      validFrom: toIsoDate(r.valid_from),
      validTo: r.valid_to ? toIsoDate(r.valid_to) : null,
      sectionLabel: String(r.section_label),
      shiftId: String(r.shift_id),
      shiftName: String(r.shift_name),
      ayName: String(r.ay_name),
      ayStart: toIsoDate(r.ay_start),
      ayEnd: toIsoDate(r.ay_end),
      ayStatus: String(r.ay_status),
    }));

    // A year remains available while this student has a roster in it.
    const historyYears = history
      ? [...new Map(allEnrollments.map(e => [e.academicYearId, e])).values()]
        .sort((a, b) => b.ayStart.localeCompare(a.ayStart) || a.academicYearId.localeCompare(b.academicYearId))
      : [];
    const historyYear = historyYears.find(e => e.academicYearId === history?.academicYearId)
      ?? historyYears.find(e => ['ACTIVE', 'OPEN'].includes(e.ayStatus) && e.ayStart <= today && today <= e.ayEnd)
      ?? historyYears[0];
    const historyYearId = historyYear?.academicYearId ?? null;
    const enrollments = history ? allEnrollments.filter(e => e.academicYearId === historyYearId) : allEnrollments;
    const currentEnrollment =
      enrollments.find((e) => e.status === 'ACTIVE' && e.validFrom <= today && (!e.validTo || e.validTo >= today)) ??
      [...enrollments].reverse().find((e) => e.status === 'ACTIVE') ??
      enrollments[enrollments.length - 1] ??
      null;

    // 4. Meses disponibles dinámicos del año escolar activo (o del año actual si no hay año escolar)
    let ayStart = currentEnrollment?.ayStart ?? `${today.slice(0, 4)}-01-01`;
    let ayEnd = currentEnrollment?.ayEnd ?? `${today.slice(0, 4)}-12-31`;
    let academicYearId = currentEnrollment?.academicYearId ?? null;
    let academicYearName = currentEnrollment?.ayName ?? null;

    if (!academicYearId && !history) {
      const ayRes = await this.pool.query(
        `SELECT id, name, start_date, end_date
         FROM app.academic_years
         WHERE school_id = $1 AND status IN ('ACTIVE', 'OPEN')
         ORDER BY (CASE WHEN start_date <= $2::date AND end_date >= $2::date THEN 0 ELSE 1 END), start_date DESC
         LIMIT 1`,
        [schoolId, today]
      );
      if (ayRes.rows.length > 0) {
        academicYearId = String(ayRes.rows[0].id);
        academicYearName = String(ayRes.rows[0].name);
        ayStart = toIsoDate(ayRes.rows[0].start_date);
        ayEnd = toIsoDate(ayRes.rows[0].end_date);
      }
    }

    const availableMonths = history && !historyYear ? [] : buildMonthOptions(ayStart, ayEnd);
    if (history && !availableMonths.some(option => option.ym === month)) {
      const first = availableMonths[0]?.ym ?? todayYm;
      const last = availableMonths.at(-1)?.ym ?? todayYm;
      month = todayYm < first ? first : todayYm > last ? last : todayYm;
    }
    if (!history && !availableMonths.some((m) => m.ym === todayYm)) {
      const ty = parseInt(todayYm.slice(0, 4), 10);
      const tm = parseInt(todayYm.slice(5, 7), 10);
      availableMonths.push({
        ym: todayYm,
        year: ty,
        month: tm,
        label: `${PORTAL_MONTH_NAMES[tm - 1]} de ${ty}`,
        shortLabel: PORTAL_MONTH_SHORT[tm - 1],
      });
      availableMonths.sort((a, b) => a.ym.localeCompare(b.ym));
    }

    // 5. Ventanas de fechas: mes solicitado + semana de hoy + últimos 20 días para «Últimos registros»
    const { start: monthStart, end: monthEnd } = monthRange(month);
    const todayDt = new Date(`${today}T00:00:00Z`);
    const todayDow = todayDt.getUTCDay() === 0 ? 7 : todayDt.getUTCDay(); // 1=Lun .. 7=Dom
    const weekStart = addUtcDays(today, -(todayDow - 1));
    const weekEnd = addUtcDays(weekStart, 6);
    const recentStart = addUtcDays(today, -20);
    const ctxStart = recentStart < weekStart ? recentStart : weekStart;
    const ctxEnd = weekEnd > today ? weekEnd : today;

    // 6. Consultar días del calendario y overrides en ambas ventanas
    const calDaysMap = new Map<string, { isSchoolDay: boolean; dayType: string; description: string | null }>();
    const ayIds = [...new Set([...enrollments.map((e) => e.academicYearId), ...(academicYearId ? [academicYearId] : [])])];
    if (ayIds.length > 0) {
      const calRes = await this.pool.query(
        `SELECT date, is_school_day, day_type, description
         FROM app.calendar_days
         WHERE school_id = $1
           AND academic_year_id = ANY($2::uuid[])
           AND ((date >= $3::date AND date <= $4::date) OR (date >= $5::date AND date <= $6::date))`,
        [schoolId, ayIds, monthStart, monthEnd, ctxStart, ctxEnd]
      );
      for (const r of calRes.rows) {
        const dStr = toIsoDate(r.date);
        calDaysMap.set(dStr, {
          isSchoolDay: Boolean(r.is_school_day),
          dayType: String(r.day_type),
          description: r.description ? String(r.description) : null,
        });
      }
    }

    type ScopedOverride = {
      academicYearId: string;
      startDate: string;
      endDate: string;
      scopeType: 'SCHOOL' | 'LEVEL' | 'SHIFT' | 'SECTION';
      scopeId: string | null;
      isSchoolDay: boolean;
      kind: string;
      reason: string;
    };
    const scopedOverrides: ScopedOverride[] = [];
    if (ayIds.length > 0) {
      const ovRes = await this.pool.query(
        `SELECT academic_year_id, start_date, end_date, scope_type, scope_id,
                is_school_day, kind, reason, precedence
         FROM app.calendar_overrides
         WHERE school_id = $1
           AND academic_year_id = ANY($2::uuid[])
           AND status = 'ACTIVE'
           AND ((start_date <= $4::date AND end_date >= $3::date)
             OR (start_date <= $6::date AND end_date >= $5::date))
         ORDER BY precedence DESC, created_at DESC`,
        [schoolId, ayIds, monthStart, monthEnd, ctxStart, ctxEnd]
      );
      for (const ov of ovRes.rows) {
        scopedOverrides.push({
          academicYearId: String(ov.academic_year_id),
          startDate: toIsoDate(ov.start_date),
          endDate: toIsoDate(ov.end_date),
          scopeType: String(ov.scope_type) as ScopedOverride['scopeType'],
          scopeId: ov.scope_id ? String(ov.scope_id) : null,
          isSchoolDay: Boolean(ov.is_school_day),
          kind: String(ov.kind),
          reason: ov.reason ? String(ov.reason) : 'Día especial de calendario',
        });
      }
    }

    // 7. Exenciones aprobadas (solo lectura histórica si existen)
    const exRes = await this.pool.query(
      `SELECT start_date, end_date, context
       FROM app.exemptions
       WHERE school_id = $1
         AND student_id = $2
         AND status = 'APPROVED'
         AND ((start_date <= $4::date AND end_date >= $3::date)
           OR (start_date <= $6::date AND end_date >= $5::date))`,
      [schoolId, studentId, monthStart, monthEnd, ctxStart, ctxEnd]
    );
    const exemptions = exRes.rows.map((r: any) => ({
      start: toIsoDate(r.start_date),
      end: toIsoDate(r.end_date),
      context: String(r.context),
    }));

    // 8. Puerta (solo si gateEnabled)
    type GateInfo = {
      shiftId: string;
      state: string;
      qualityStatus: string;
      punctuality: 'ON_TIME' | 'LATE' | 'UNDETERMINED' | null;
      observedAt: string | null;
      hasEntry: boolean;
    };
    const gateByDateShift = new Map<string, GateInfo>();
    const gateEntryByDate = new Map<string, GateInfo>();
    const shiftIds = [...new Set(enrollments.map((e) => e.shiftId))];

    const historyGateDays: string[] = [];
    if (school.gateEnabled && (!history || historyYearId)) {
      // Gate days have no year column. Prefer the student's saved roster, then
      // a single-year day roster. Older entries without snapshots require an
      // unambiguous calendar date within the selected year.
      const gateRes = await this.pool.query(
        `SELECT gd.id, gd.school_day, gd.shift_id, gd.state, gd.quality_status,
                ge.id AS entry_id, ge.punctuality, COALESCE(ge.observed_at, ge.recorded_at) AS entry_time
         FROM app.gate_days gd
         LEFT JOIN LATERAL (
           SELECT id, punctuality, observed_at, recorded_at
           FROM app.gate_entries
           WHERE gate_day_id = gd.id AND school_id = $1 AND student_id = $2 AND status = 'ACTIVE'
           ORDER BY COALESCE(observed_at, recorded_at) ASC
           LIMIT 1
         ) ge ON TRUE
         LEFT JOIN LATERAL (
           SELECT COUNT(*) AS total,
                  COUNT(*) FILTER (WHERE sec.academic_year_id = $8 AND exp.school_id = $1 AND sec.school_id = $1) AS in_year,
                  BOOL_OR(exp.student_id = $2) AS has_student,
                  BOOL_OR(exp.student_id = $2 AND sec.academic_year_id = $8
                    AND exp.school_id = $1 AND sec.school_id = $1) AS student_in_year
           FROM app.gate_expected exp
           JOIN app.sections sec ON sec.id = exp.section_id
           WHERE $8::uuid IS NOT NULL AND exp.gate_day_id = gd.id
         ) expected ON TRUE
         WHERE gd.school_id = $1
           AND ((gd.school_day >= $3::date AND gd.school_day <= $4::date)
             OR (gd.school_day >= $5::date AND gd.school_day <= $6::date))
           AND (ge.id IS NOT NULL OR gd.shift_id = ANY($7::uuid[]))
           AND ($8::uuid IS NULL OR expected.student_in_year OR (
             ge.id IS NOT NULL AND (
               (NOT expected.has_student AND expected.total > 0 AND expected.total = expected.in_year)
               OR (expected.total = 0 AND NOT EXISTS (
                 SELECT 1 FROM app.academic_years other
                 WHERE other.school_id = $1 AND other.id <> $8
                   AND gd.school_day BETWEEN other.start_date AND other.end_date
               ))
             )
           ))`,
        [schoolId, studentId, monthStart, monthEnd, ctxStart, ctxEnd, shiftIds, historyYearId]
      );
      for (const r of gateRes.rows) {
        if (historyYearId) historyGateDays.push(String(r.id));
        const dStr = toIsoDate(r.school_day);
        const info: GateInfo = {
          shiftId: String(r.shift_id),
          state: String(r.state),
          qualityStatus: String(r.quality_status || 'NORMAL'),
          punctuality: (r.punctuality ?? null) as 'ON_TIME' | 'LATE' | 'UNDETERMINED' | null,
          observedAt: r.entry_time ? new Date(r.entry_time).toISOString() : null,
          hasEntry: Boolean(r.entry_id),
        };
        gateByDateShift.set(`${dStr}|${info.shiftId}`, info);
        if (info.hasEntry && !gateEntryByDate.has(dStr)) {
          gateEntryByDate.set(dStr, info);
        }
      }
    }

    // 9. Aula (solo si classEnabled)
    type ClassInfo = {
      sectionId: string;
      sectionLabel: string;
      sessionState: string;
      qualityStatus: string;
      presence: string | null;
      punctuality: 'ON_TIME' | 'LATE' | 'UNDETERMINED' | null;
      justification: 'NONE' | 'PENDING' | 'JUSTIFIED' | 'REJECTED';
      method: string | null;
      recordedAt: string | null;
      hasResult: boolean;
    };
    const classByDateSection = new Map<string, ClassInfo>();
    const classResultByDate = new Map<string, ClassInfo>();
    const sectionIds = [...new Set(enrollments.map((e) => e.sectionId))];

    const historyClassSessions: string[] = [];
    if (school.classEnabled && (!history || historyYearId)) {
      const classRes = await this.pool.query(
        `SELECT cs.id AS session_id, cs.school_day, cs.section_id, cs.state AS session_state, cs.quality_status,
                gr.name || ' ' || sec.name || ' · ' || lv.name AS section_label,
                cr.id AS result_id, cr.presence, cr.punctuality, cr.justification, cr.method, cr.recorded_at
         FROM app.class_sessions cs
         JOIN app.sections sec ON sec.id = cs.section_id AND sec.school_id = $1
         JOIN app.grades gr ON gr.id = sec.grade_id AND gr.school_id = $1
         JOIN app.levels lv ON lv.id = gr.level_id AND lv.school_id = $1
         LEFT JOIN app.class_results cr
           ON cr.session_id = cs.id
          AND cr.school_id = $1
          AND cr.student_id = $2
          AND cr.status = 'ACTIVE'
         WHERE cs.school_id = $1
           AND ($8::uuid IS NULL OR sec.academic_year_id = $8)
           AND ((cs.school_day >= $3::date AND cs.school_day <= $4::date)
             OR (cs.school_day >= $5::date AND cs.school_day <= $6::date))
           AND (cr.id IS NOT NULL OR cs.section_id = ANY($7::uuid[]))
         ORDER BY cs.created_at DESC`,
        [schoolId, studentId, monthStart, monthEnd, ctxStart, ctxEnd, sectionIds, historyYearId]
      );
      for (const r of classRes.rows) {
        if (historyYearId) historyClassSessions.push(String(r.session_id));
        const dStr = toIsoDate(r.school_day);
        const info: ClassInfo = {
          sectionId: String(r.section_id),
          sectionLabel: String(r.section_label),
          sessionState: String(r.session_state),
          qualityStatus: String(r.quality_status || 'NORMAL'),
          presence: r.presence ? String(r.presence) : null,
          punctuality: (r.punctuality ?? null) as 'ON_TIME' | 'LATE' | 'UNDETERMINED' | null,
          justification: (r.justification || 'NONE') as 'NONE' | 'PENDING' | 'JUSTIFIED' | 'REJECTED',
          method: r.method ? String(r.method) : null,
          recordedAt: r.recorded_at ? new Date(r.recorded_at).toISOString() : null,
          hasResult: Boolean(r.result_id),
        };
        const key = `${dStr}|${info.sectionId}`;
        if (!classByDateSection.has(key)) classByDateSection.set(key, info);
        if (info.hasResult && !classResultByDate.has(dStr)) {
          classResultByDate.set(dStr, info);
        }
      }
    }

    // 10. Correcciones / justificaciones APROBADAS (solo resúmenes públicos saneados)
    const allowedContexts: string[] = [];
    if (school.gateEnabled) allowedContexts.push('GATE');
    if (school.classEnabled) allowedContexts.push('CLASS');
    const noticesByDate = new Map<string, PortalPublicNotice[]>();

    if (allowedContexts.length > 0 && (!history || historyYearId)) {
      const corRes = await this.pool.query(
        `SELECT school_day, context, type, decided_at
         FROM app.corrections correction
         WHERE school_id = $1
           AND student_id = $2
           AND status = 'APPROVED'
           AND context = ANY($3::varchar[])
           AND ((school_day >= $4::date AND school_day <= $5::date)
             OR (school_day >= $6::date AND school_day <= $7::date))
           AND ($8::uuid IS NULL
             OR (context = 'GATE' AND target_id = ANY($9::uuid[]))
             OR (context = 'CLASS' AND target_id = ANY($10::uuid[]))
             OR (target_id IS NULL AND NOT EXISTS (
               SELECT 1 FROM app.academic_years other
               WHERE other.school_id = $1 AND other.id <> $8
                 AND correction.school_day BETWEEN other.start_date AND other.end_date
             )))
         ORDER BY decided_at DESC NULLS LAST, created_at DESC`,
        [schoolId, studentId, allowedContexts, monthStart, monthEnd, ctxStart, ctxEnd, historyYearId, historyGateDays, historyClassSessions]
      );
      for (const r of corRes.rows) {
        const dStr = toIsoDate(r.school_day);
        const ctx = (r.context === 'GATE' ? 'GATE' : 'CLASS') as 'GATE' | 'CLASS';
        const isJustif = r.type === 'JUSTIFICATION';
        const title = isJustif
          ? 'Justificación aprobada por el colegio'
          : ctx === 'GATE'
            ? 'Corrección registrada en Puerta por el colegio'
            : 'Corrección registrada en Aula por el colegio';
        const list = noticesByDate.get(dStr) ?? [];
        list.push({
          context: ctx,
          kind: isJustif ? 'JUSTIFICATION' : 'CORRECTION',
          title,
          appliedAt: r.decided_at ? new Date(r.decided_at).toISOString() : null,
        });
        noticesByDate.set(dStr, list);
      }
    }

    // 11. Constructor determinista de PortalDayDetail
    const buildDay = (dateStr: string): PortalDayDetail => {
      const dt = new Date(`${dateStr}T00:00:00Z`);
      const jsDay = dt.getUTCDay();
      const dayOfWeek = jsDay === 0 ? 7 : jsDay;
      const isFuture = dateStr > today;

      const inYear = !historyYear || (historyYear.ayStart <= dateStr && dateStr <= historyYear.ayEnd);
      const enrMatch = inYear
        ? enrollments.find((e) => dateStr >= e.validFrom && (!e.validTo || dateStr <= e.validTo)) ?? null
        : null;
      const directClass = inYear ? classResultByDate.get(dateStr) ?? null : null;
      const dateSectionId = directClass?.sectionId ?? enrMatch?.sectionId ?? currentEnrollment?.sectionId ?? null;
      const sectionLabel =
        directClass?.sectionLabel ?? enrMatch?.sectionLabel ?? currentEnrollment?.sectionLabel ?? 'Sin sección';
      const isHistoricalSection = Boolean(
        currentEnrollment && dateSectionId && dateSectionId !== currentEnrollment.sectionId
      );
      const isEnrolled = Boolean(enrMatch || directClass);

      let isSchoolDay = dayOfWeek >= 1 && dayOfWeek <= 5;
      let dayType: PortalDayDetail['dayType'] = dayOfWeek >= 6 ? 'WEEKEND' : 'REGULAR';
      let dayTypeLabel = dayOfWeek >= 6 ? 'Fin de semana' : 'Día lectivo';
      let holidayName: string | null = null;

      const dateAyId = enrMatch?.academicYearId ?? currentEnrollment?.academicYearId ?? academicYearId;
      const dateLevelId = enrMatch?.levelId ?? currentEnrollment?.levelId ?? null;
      const dateShiftId = enrMatch?.shiftId ?? currentEnrollment?.shiftId ?? null;
      const matchingOverride = isEnrolled
        ? scopedOverrides.find((ov) => {
            if (dateStr < ov.startDate || dateStr > ov.endDate) return false;
            if (dateAyId && ov.academicYearId !== dateAyId) return false;
            if (ov.scopeType === 'SCHOOL') return true;
            if (ov.scopeType === 'LEVEL') return Boolean(dateLevelId && ov.scopeId === dateLevelId);
            if (ov.scopeType === 'SHIFT') return Boolean(dateShiftId && ov.scopeId === dateShiftId);
            if (ov.scopeType === 'SECTION') return Boolean(dateSectionId && ov.scopeId === dateSectionId);
            return false;
          }) ?? null
        : null;

      if (!isEnrolled) {
        isSchoolDay = false;
        dayType = 'NOT_ENROLLED';
        dayTypeLabel = 'Antes de matrícula escolar';
      } else if (matchingOverride) {
        isSchoolDay = matchingOverride.isSchoolDay;
        if (matchingOverride.kind === 'MAKEUP_DAY' || matchingOverride.isSchoolDay) {
          dayType = 'REGULAR';
        } else if (matchingOverride.kind === 'SUSPENSION') {
          dayType = 'SUSPENSION';
        } else if (matchingOverride.kind === 'HOLIDAY') {
          dayType = 'HOLIDAY';
        } else {
          dayType = 'RECESS';
        }
        dayTypeLabel = matchingOverride.reason;
        if (!matchingOverride.isSchoolDay) holidayName = matchingOverride.reason;
      } else if (calDaysMap.has(dateStr)) {
        const cd = calDaysMap.get(dateStr)!;
        isSchoolDay = cd.isSchoolDay;
        const normalizedType = ['REGULAR', 'WEEKEND', 'HOLIDAY', 'RECESS', 'SUSPENSION'].includes(cd.dayType)
          ? (cd.dayType as PortalDayDetail['dayType'])
          : (cd.isSchoolDay ? 'REGULAR' : 'HOLIDAY');
        dayType = normalizedType;
        dayTypeLabel = cd.description || (cd.isSchoolDay ? 'Día lectivo' : 'Día sin clases');
        if (!cd.isSchoolDay && normalizedType !== 'WEEKEND') {
          holidayName = cd.description || (normalizedType === 'HOLIDAY' ? 'Feriado institucional' : 'Día sin clases');
        }
      }

      const dayEx = exemptions.filter((ex) => dateStr >= ex.start && dateStr <= ex.end);
      const hasGateEx = dayEx.some((ex) => ex.context === 'GATE' || ex.context === 'ALL');
      const hasClassEx = dayEx.some((ex) => ex.context === 'CLASS' || ex.context === 'ALL');

      // Puerta
      let gate: PortalDayDetail['gate'];
      if (!school.gateEnabled) {
        gate = { state: 'DISABLED', label: 'Control desactivado', punctuality: null, recordedAt: null, localTime: null };
      } else if (!isEnrolled) {
        gate = { state: 'NOT_APPLICABLE', label: 'Sin matrícula vigente', punctuality: null, recordedAt: null, localTime: null };
      } else if (isFuture) {
        gate = { state: 'FUTURE', label: 'Sin datos', punctuality: null, recordedAt: null, localTime: null };
      } else if (!isSchoolDay) {
        gate = { state: 'NOT_APPLICABLE', label: 'Día sin clases', punctuality: null, recordedAt: null, localTime: null };
      } else if (hasGateEx) {
        gate = { state: 'EXEMPT', label: 'Exonerado de ingreso', punctuality: null, recordedAt: null, localTime: null };
      } else {
        const shiftId = enrMatch?.shiftId ?? currentEnrollment?.shiftId ?? '';
        const gd = gateEntryByDate.get(dateStr) ?? (shiftId ? gateByDateShift.get(`${dateStr}|${shiftId}`) : undefined);
        if (gd && gd.hasEntry) {
          const punct = gd.punctuality ?? 'UNDETERMINED';
          const label = punct === 'LATE' ? 'Ingreso con tardanza' : 'Ingreso registrado';
          gate = {
            state: 'ENTRY',
            label,
            punctuality: punct,
            recordedAt: gd.observedAt,
            localTime: formatSchoolLocalTime(gd.observedAt, school.timezone),
          };
        } else if (gd && gd.qualityStatus === 'REQUIRES_REVIEW') {
          gate = { state: 'REQUIRES_REVIEW', label: 'En revisión', punctuality: null, recordedAt: null, localTime: null };
        } else if (gd && gd.state === 'CLOSED') {
          gate = { state: 'NO_ENTRY', label: 'No registrado', punctuality: null, recordedAt: null, localTime: null };
        } else {
          gate = { state: 'PENDING', label: 'Jornada en curso', punctuality: null, recordedAt: null, localTime: null };
        }
      }

      // Aula
      let classroom: PortalDayDetail['classroom'];
      if (!school.classEnabled) {
        classroom = { state: 'DISABLED', label: 'Control desactivado', punctuality: null, justification: 'NONE', recordedAt: null, localTime: null };
      } else if (!isEnrolled) {
        classroom = { state: 'NOT_APPLICABLE', label: 'Sin matrícula vigente', punctuality: null, justification: 'NONE', recordedAt: null, localTime: null };
      } else if (isFuture) {
        classroom = { state: 'FUTURE', label: 'Sin datos', punctuality: null, justification: 'NONE', recordedAt: null, localTime: null };
      } else if (!isSchoolDay) {
        classroom = { state: 'NOT_APPLICABLE', label: 'Día sin clases', punctuality: null, justification: 'NONE', recordedAt: null, localTime: null };
      } else if (hasClassEx) {
        classroom = { state: 'EXEMPT', label: 'Exonerado de aula', punctuality: null, justification: 'NONE', recordedAt: null, localTime: null };
      } else {
        const cs = directClass ?? (dateSectionId ? classByDateSection.get(`${dateStr}|${dateSectionId}`) : undefined);
        if (cs) {
          if (cs.sessionState === 'CLOSED') {
            if (cs.qualityStatus === 'REQUIRES_REVIEW') {
              classroom = { state: 'REQUIRES_REVIEW', label: 'En revisión', punctuality: null, justification: 'NONE', recordedAt: null, localTime: null };
            } else if (cs.presence === 'PRESENT') {
              const punct = cs.punctuality ?? 'UNDETERMINED';
              classroom = {
                state: 'PRESENT',
                label: punct === 'LATE' ? 'Presente (tardanza)' : 'Presente',
                punctuality: punct,
                justification: cs.justification,
                recordedAt: cs.recordedAt,
                localTime: formatSchoolLocalTime(cs.recordedAt, school.timezone),
              };
            } else if (cs.presence === 'EXEMPT') {
              classroom = { state: 'EXEMPT', label: 'Exonerado de aula', punctuality: null, justification: 'NONE', recordedAt: null, localTime: null };
            } else {
              const just = cs.justification ?? 'NONE';
              classroom = {
                state: 'ABSENT',
                label: just === 'JUSTIFIED' ? 'Falta justificada' : 'No registrado',
                punctuality: null,
                justification: just,
                recordedAt: cs.recordedAt,
                localTime: null,
              };
            }
          } else if (cs.qualityStatus === 'REQUIRES_REVIEW') {
            classroom = { state: 'REQUIRES_REVIEW', label: 'En revisión', punctuality: null, justification: 'NONE', recordedAt: null, localTime: null };
          } else {
            // Invariante: sesión abierta/planificada nunca muestra ausencia
            classroom = { state: 'PENDING', label: 'Lista en curso', punctuality: null, justification: 'NONE', recordedAt: null, localTime: null };
          }
        } else {
          // Invariante: sesión no iniciada permanece pendiente
          classroom = { state: 'PENDING', label: 'Lista pendiente', punctuality: null, justification: 'NONE', recordedAt: null, localTime: null };
        }
      }

      const publicNotices: PortalPublicNotice[] = inYear ? [...(noticesByDate.get(dateStr) ?? [])] : [];
      if (
        school.classEnabled &&
        classroom.state === 'ABSENT' &&
        classroom.justification === 'JUSTIFIED' &&
        !publicNotices.some((n) => n.kind === 'JUSTIFICATION')
      ) {
        publicNotices.push({
          context: 'CLASS',
          kind: 'JUSTIFICATION',
          title: 'Justificación aprobada por el colegio',
          appliedAt: null,
        });
      }

      return {
        date: dateStr,
        dayOfWeek,
        isSchoolDay,
        dayType,
        dayTypeLabel,
        holidayName,
        isFuture,
        sectionLabel,
        isHistoricalSection,
        gate,
        classroom,
        publicNotices,
      };
    };

    // 12. Construir calendario del mes, semana actual y últimos registros
    const calendarDays: PortalDayDetail[] = [];
    let cur = monthStart;
    while (cur <= monthEnd) {
      calendarDays.push(buildDay(cur));
      cur = addUtcDays(cur, 1);
    }

    const weekStrip: PortalDayDetail[] = [];
    for (let i = 0; i < 7; i++) {
      weekStrip.push(buildDay(addUtcDays(weekStart, i)));
    }

    const todayRecord = weekStrip.find((d) => d.date === today) ?? buildDay(today);

    const recentRecords: PortalDayDetail[] = [];
    for (let i = 0; i <= 20 && recentRecords.length < 6; i++) {
      const dStr = addUtcDays(today, -i);
      const day = buildDay(dStr);
      if (day.isSchoolDay && day.dayType === 'REGULAR') {
        recentRecords.push(day);
      }
    }

    // 13. Totales dinámicos del mes (solo días lectivos ya transcurridos <= hoy)
    let schoolDaysElapsed = 0;
    let holidaysCount = 0;
    let noticesCount = 0;
    let pendingCount = 0;

    const gateTotals = school.gateEnabled
      ? { entries: 0, onTime: 0, late: 0, noEntry: 0, pending: 0, exempt: 0 }
      : null;
    const classTotals = school.classEnabled
      ? { present: 0, onTime: 0, late: 0, absent: 0, absentJustified: 0, absentUnjustified: 0, pending: 0, exempt: 0 }
      : null;

    for (const day of calendarDays) {
      if (day.holidayName) holidaysCount++;
      if (day.publicNotices.length > 0) noticesCount++;
      if (day.isFuture || !day.isSchoolDay || day.dayType === 'NOT_ENROLLED') continue;
      schoolDaysElapsed++;

      if (gateTotals) {
        if (day.gate.state === 'ENTRY') {
          gateTotals.entries++;
          if (day.gate.punctuality === 'LATE') gateTotals.late++;
          else if (day.gate.punctuality === 'ON_TIME') gateTotals.onTime++;
        } else if (day.gate.state === 'NO_ENTRY') {
          gateTotals.noEntry++;
        } else if (day.gate.state === 'EXEMPT') {
          gateTotals.exempt++;
        } else if (day.gate.state === 'PENDING' || day.gate.state === 'REQUIRES_REVIEW') {
          gateTotals.pending++;
        }
      }

      if (classTotals) {
        if (day.classroom.state === 'PRESENT') {
          classTotals.present++;
          if (day.classroom.punctuality === 'LATE') classTotals.late++;
          else if (day.classroom.punctuality === 'ON_TIME') classTotals.onTime++;
        } else if (day.classroom.state === 'ABSENT') {
          classTotals.absent++;
          if (day.classroom.justification === 'JUSTIFIED') classTotals.absentJustified++;
          else classTotals.absentUnjustified++;
        } else if (day.classroom.state === 'EXEMPT') {
          classTotals.exempt++;
        } else if (day.classroom.state === 'PENDING' || day.classroom.state === 'REQUIRES_REVIEW') {
          classTotals.pending++;
          pendingCount++;
        }
      }
    }

    // 14. Hitos reales (cambios de sección, justificaciones/correcciones, pendientes, feriados)
    const milestones: PortalMilestone[] = [];
    const seenMilestone = new Set<string>();
    const pushMilestone = (m: PortalMilestone) => {
      const k = `${m.date}|${m.kind}`;
      if (seenMilestone.has(k) || milestones.length >= 6) return;
      seenMilestone.add(k);
      milestones.push(m);
    };

    const sameYearEnrollments = enrollments.filter((e) => !academicYearId || e.academicYearId === academicYearId);
    for (let i = 1; i < sameYearEnrollments.length; i++) {
      const prev = sameYearEnrollments[i - 1];
      const next = sameYearEnrollments[i];
      if (prev.sectionId !== next.sectionId) {
        const changeDate = prev.validTo || next.validFrom;
        const dm = parseInt(changeDate.slice(5, 7), 10);
        const dd = parseInt(changeDate.slice(8, 10), 10);
        pushMilestone({
          date: changeDate,
          kind: 'SECTION_CHANGE',
          label: `${dd} ${PORTAL_MONTH_SHORT[dm - 1].toLowerCase()} · Cambio de sección (${prev.sectionLabel.split(' · ')[0]} → ${next.sectionLabel.split(' · ')[0]})`,
        });
      }
    }

    for (const day of [...calendarDays].reverse()) {
      if (day.publicNotices.length > 0) {
        const notice = day.publicNotices[0];
        const dm = parseInt(day.date.slice(5, 7), 10);
        const dd = parseInt(day.date.slice(8, 10), 10);
        pushMilestone({
          date: day.date,
          kind: notice.kind === 'JUSTIFICATION' ? 'JUSTIFICATION' : 'CORRECTION',
          label: `${dd} ${PORTAL_MONTH_SHORT[dm - 1].toLowerCase()} · ${notice.title}`,
        });
      }
    }

    if (school.classEnabled) {
      for (const day of [...calendarDays].reverse()) {
        if (!day.isFuture && day.isSchoolDay && day.classroom.state === 'PENDING') {
          const dm = parseInt(day.date.slice(5, 7), 10);
          const dd = parseInt(day.date.slice(8, 10), 10);
          pushMilestone({
            date: day.date,
            kind: 'PENDING',
            label: `${dd} ${PORTAL_MONTH_SHORT[dm - 1].toLowerCase()} · ${day.classroom.label}`,
          });
          if (milestones.length >= 5) break;
        }
      }
    }

    for (const day of calendarDays) {
      if (day.holidayName) {
        const dm = parseInt(day.date.slice(5, 7), 10);
        const dd = parseInt(day.date.slice(8, 10), 10);
        pushMilestone({
          date: day.date,
          kind: 'HOLIDAY',
          label: `${dd} ${PORTAL_MONTH_SHORT[dm - 1].toLowerCase()} · ${day.holidayName}`,
        });
      }
    }

    return PortalOverviewSchema.parse({
      school: {
        id: school.id,
        name: school.name,
        timezone: school.timezone,
        today,
        gateEnabled: school.gateEnabled,
        classEnabled: school.classEnabled,
      },
      student: {
        id: String(st.id),
        code: String(st.code),
        givenNames: String(st.given_names),
        familyNames: String(st.family_names),
        fullName: studentFullName,
        sectionLabel: currentEnrollment?.sectionLabel ?? 'Sin matrícula vigente',
        shiftName: currentEnrollment?.shiftName ?? null,
        academicYearName,
      },
      month,
      availableMonths,
      ...(history && { history: { selectedYearId: historyYearId,
        years: historyYears.map(year => ({ id: year.academicYearId, name: year.ayName })) } }),
      todayRecord,
      weekStrip,
      recentRecords,
      calendarDays,
      monthSummary: {
        schoolDaysElapsed,
        holidaysCount,
        noticesCount,
        pendingCount,
        gate: gateTotals,
        classroom: classTotals,
      },
      milestones,
      computedAt: this.clock.now().toISOString(),
    });
  }
}

