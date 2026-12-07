import { resolveCalendar, resolveOpenAcademicYear } from '../structure/calendar_resolver.js';
import { Pool, type PoolClient } from 'pg';
import { randomUUID, createHash } from 'node:crypto';
import { Clock } from '../utils/clock.js';
import { AuthService } from '../auth/auth_service.js';
import { StructureService } from '../structure/structure_service.js';
import { StudentService } from '../students/student_service.js';
import { sanitizeAndStripExif } from '../students/image_sanitizer.js';
import { CredentialService } from '../credentials/credential_service.js';
import { ClosedGateArrivalInputSchema, type ClosedGateArrivalInput } from '../contracts/dtos/gate.js';
import {
  QrPreviewInputSchema,
  QrPreviewInput,
  ManualPreviewInputSchema,
  ManualPreviewInput,
  GateConfirmInputSchema,
  GateConfirmInput,
  ScanPreview,
  AttendanceRecord,
  AttendanceRecordPage,
  GateRosterStatusItem,
  GateDayClosureSummary,
  IncidentInputSchema,
  IncidentInput,
  Job,
  Ack,
} from '../contracts/dtos/index.js';
import {
  ForbiddenError,
  NotFoundError,
  ValidationError,
  ConflictError,
  OptimisticLockError,
  PreviewExpiredError,
  IdempotencyMismatchError,
} from '../contracts/errors.js';
import { validateDomainEvent, DomainEvent } from '../contracts/events.js';

export interface AttendanceChannelSettings {
  gateEnabled: boolean;
  classEnabled: boolean;
  version: number;
}

export interface GateConsoleShiftView {
  id: string;
  code: string;
  name: string;
  levelName: string;
  levelCode: string;
  isSchoolDay: boolean;
  dayType: string;
  dayReason: string | null;
  schedule: {
    id: string;
    openTime: string;
    lateFrom: string;
    closeTime: string;
    punctualityMode: 'AT_ARRIVAL' | 'ROLL_CALL';
  } | null;
  gateDay: {
    id: string;
    state: 'OPEN' | 'CLOSING' | 'CLOSED' | 'CANCELLED';
    qualityStatus: 'NORMAL' | 'REQUIRES_REVIEW' | 'CONTINGENCY';
    totalExpected: number;
    totalExempt: number;
    entriesCount: number;
    onTimeCount: number;
    lateCount: number;
    noEntryCount: number;
    openedAt: string;
    closedAt: string | null;
    version: number;
  } | null;
}

export interface GateConsoleState {
  schoolDay: string;
  serverNow: string;
  isAdmin: boolean;
  channels: AttendanceChannelSettings;
  gatePoints: GatePointSummary[];
  shifts: GateConsoleShiftView[];
  activeContext: ScanContextSummary | null;
  activePreview: (ScanPreview & { photoAvailable: boolean }) | null;
}

export interface CreateGatePointInput {
  code: string;
  name: string;
}

export interface GatePointSummary {
  id: string;
  schoolId: string;
  code: string;
  name: string;
  active: boolean;
  version: number;
  createdAt: string;
}

export interface CreateExemptionInput {
  studentId: string;
  context: 'GATE' | 'CLASS' | 'ALL';
  startDate: string;
  endDate: string;
  reason: string;
}

export interface ExemptionSummary {
  id: string;
  schoolId: string;
  studentId: string;
  context: 'GATE' | 'CLASS' | 'ALL';
  startDate: string;
  endDate: string;
  reason: string;
  status: 'APPROVED' | 'REVOKED';
  version: number;
  createdAt: string;
}

export interface CreateGateDayInput {
  shiftId: string;
  schoolDay: string;
}

export interface GateDaySummary {
  id: string;
  schoolId: string;
  schoolDay: string;
  shiftId: string;
  scheduleVersionId: string | null;
  state: 'OPEN' | 'CLOSING' | 'CLOSED' | 'CANCELLED';
  qualityStatus: 'NORMAL' | 'REQUIRES_REVIEW' | 'CONTINGENCY';
  totalExpected: number;
  totalExempt: number;
  openedAt: string;
  closedAt: string | null;
  version: number;
}

export interface GateExpectedStudent {
  id: string;
  gateDayId: string;
  studentId: string;
  sectionId: string;
  exempt: boolean;
  exemptionReason: string | null;
  enrollmentSnapshot: any;
  createdAt: string;
}

export interface CreateScanContextInput {
  gatePointId: string;
  gateDayId: string;
  cameraGranted: boolean;
  deviceInfo?: Record<string, any>;
}

export interface ScanContextSummary {
  id: string;
  schoolId: string;
  actorId: string;
  context: 'GATE' | 'CLASS';
  gatePointId: string;
  gatePointName: string;
  gateDayId: string;
  shiftName: string;
  schoolDay: string;
  deviceInfo: Record<string, any>;
  active: boolean;
  startedAt: string;
  endedAt: string | null;
}

const gateCutoffSql = "(gd.school_day + sched.close_time) AT TIME ZONE 'America/Lima'";
const pinnedGateScheduleSql = `JOIN app.schedules sched
  ON sched.id = gd.schedule_version_id AND sched.school_id = gd.school_id
  AND sched.context = 'GATE' AND sched.scope_type = 'SHIFT' AND sched.scope_id = gd.shift_id`;
const gateDayReferenceSql = {
  day: '$2',
  context: '(SELECT gate_day_id FROM app.scan_contexts WHERE school_id = $1 AND id = $2 AND context = \'GATE\')',
  preview: '(SELECT target_id FROM app.scan_previews WHERE school_id = $1 AND id = $2 AND context = \'GATE\')',
};

interface LockedGateDay {
  id: string;
  school_id: string;
  school_day: string;
  shift_id: string;
  schedule_version_id: string | null;
  state: 'OPEN' | 'CLOSING' | 'CLOSED' | 'CANCELLED';
  quality_status: 'NORMAL' | 'REQUIRES_REVIEW' | 'CONTINGENCY';
  closed_at: Date | null;
  closed_by: string | null;
  version: number;
  cutoff_at: Date | null;
}

type GateClosureOrigin =
  | { kind: 'MANUAL'; actorId: string }
  | { kind: 'SCHEDULED'; runId: string; requestedBy?: string };

export class GateService {
  private pool: Pool;
  private clock: Clock;
  private authService: AuthService;
  private structureService: StructureService;
  private studentService: StudentService;
  private credentialService: CredentialService;

  constructor(
    pool: Pool,
    clock: Clock,
    authService: AuthService,
    structureService: StructureService,
    studentService?: StudentService,
    credentialService?: CredentialService
  ) {
    this.pool = pool;
    this.clock = clock;
    this.authService = authService;
    this.structureService = structureService;
    this.studentService = studentService || new StudentService(pool, clock, authService);
    this.credentialService = credentialService || new CredentialService(pool, clock, authService);
  }

  private async lockGateDay(
    client: PoolClient,
    schoolId: string,
    id: string,
    reference: keyof typeof gateDayReferenceSql = 'day',
    lock: 'read' | 'close' | 'scheduled' = 'read'
  ): Promise<LockedGateDay | null> {
    const locking = { read: 'SHARE OF gd', close: 'UPDATE OF gd', scheduled: 'UPDATE OF gd SKIP LOCKED' };
    const { rows } = await client.query<LockedGateDay>(
      `SELECT gd.id, gd.school_id, gd.school_day::text, gd.shift_id, gd.schedule_version_id,
              gd.state, gd.quality_status, gd.closed_at, gd.closed_by, gd.version, (${gateCutoffSql}) AS cutoff_at
       FROM app.gate_days gd
       LEFT ${pinnedGateScheduleSql}
       WHERE gd.school_id = $1 AND gd.id = ${gateDayReferenceSql[reference]}
       FOR ${locking[lock]}`,
      [schoolId, id]
    );
    return rows[0] ?? null;
  }

  private async gateRosterMatchesYear(db: Pool | PoolClient, schoolId: string, gateDayId: string, yearId: string | null) {
    if (!yearId) return false;
    const { rows } = await db.query<{ matches: boolean }>(
      `SELECT count(*) > 0 AND bool_and(sec.academic_year_id = $3) AS matches
       FROM app.gate_expected ge
       JOIN app.sections sec ON sec.id = ge.section_id AND sec.school_id = ge.school_id
       WHERE ge.school_id = $1 AND ge.gate_day_id = $2`,
      [schoolId, gateDayId, yearId]
    );
    return rows[0]?.matches === true;
  }

  private async assertGateRosterYear(client: PoolClient, gateDay: LockedGateDay) {
    const year = await resolveOpenAcademicYear(client, gateDay.school_id, gateDay.school_day);
    if (!(await this.gateRosterMatchesYear(client, gateDay.school_id, gateDay.id, year?.id ?? null))) {
      throw new ConflictError('La jornada guardada pertenece a otro año lectivo. Revisa Administrar años.', 'ATTENDANCE_YEAR_MISMATCH');
    }
  }

  private async assertGateDayAcceptsNewReads(client: PoolClient, gateDay: LockedGateDay) {
    if (gateDay.state !== 'OPEN' || (gateDay.cutoff_at && this.clock.now() >= gateDay.cutoff_at)) {
      throw new ConflictError('La jornada escolar no está abierta para nuevos ingresos', 'SESSION_CLOSED');
    }
    await this.assertGateRosterYear(client, gateDay);
  }

  private async lockGateScanContext(client: PoolClient, schoolId: string, contextId: string) {
    const gateDay = await this.lockGateDay(client, schoolId, contextId, 'context');
    if (!gateDay) throw new NotFoundError('Contexto de escaneo no encontrado');
    const { rows } = await client.query(
      `SELECT * FROM app.scan_contexts WHERE id = $1 AND school_id = $2 AND gate_day_id = $3 FOR UPDATE`,
      [contextId, schoolId, gateDay.id]
    );
    if (!rows[0]) throw new NotFoundError('Contexto de escaneo no encontrado');
    return { gateDay, scanContext: rows[0] };
  }

  /**
   * Verifica que el actor tenga cuenta activa y rol ADMIN vigente en la escuela.
   */
  private async assertAdmin(
    actorId: string,
    schoolId: string,
    client?: Pool | PoolClient
  ): Promise<void> {
    const db = client || this.pool;
    const today = this.clock.todaySchoolDay();
    const res = await db.query(
      `SELECT 1 FROM app.account_roles r
       JOIN app.accounts a ON a.id = r.account_id AND a.active = TRUE
       WHERE r.account_id = $1
         AND r.school_id = $2
         AND r.role = 'ADMIN'
         AND r.valid_from <= $3
         AND (r.valid_to IS NULL OR r.valid_to >= $3)`,
      [actorId, schoolId, today]
    );

    if (res.rows.length === 0) {
      throw new ForbiddenError('Acción restringida: solo un administrador vigente puede gestionar puerta');
    }
  }

  /**
   * Verificación pública de rol ADMIN vigente (permite validar antes de reservar idempotencia HTTP).
   */
  async assertAdminAccess(actorId: string, schoolId: string): Promise<void> {
    await this.assertAdmin(actorId, schoolId);
  }

  /**
   * Resuelve el alcance efectivo autorizado de puerta para el actor dentro de una única escuela.
   * - ADMIN vigente: acceso escolar completo.
   * - Grants acotados a schoolId: si existen grants GATE_POINT o SHIFT/GATE_SHIFT (sin SCHOOL),
   *   restringen explícitamente los puntos y turnos operables.
   * - CONTROL_STAFF sin grants restrictivos: acceso escolar completo para compatibilidad operativa.
   */
  private async resolveGateScope(
    actorId: string,
    schoolId: string,
    client?: Pool | PoolClient
  ): Promise<{
    isAdmin: boolean;
    isControlStaff: boolean;
    allowedPointIds: Set<string> | null;
    allowedShiftIds: Set<string> | null;
  }> {
    const db = client || this.pool;
    const today = this.clock.todaySchoolDay();

    const roleRes = await db.query(
      `SELECT r.role FROM app.account_roles r
       JOIN app.accounts a ON a.id = r.account_id AND a.active = TRUE
       WHERE r.account_id = $1
         AND r.school_id = $2
         AND r.role IN ('ADMIN', 'CONTROL_STAFF')
         AND r.valid_from <= $3
         AND (r.valid_to IS NULL OR r.valid_to >= $3)`,
      [actorId, schoolId, today]
    );

    const roles = roleRes.rows.map((r) => String(r.role));
    const isControlStaff = roles.includes('CONTROL_STAFF');
    if (roles.includes('ADMIN')) {
      return { isAdmin: true, isControlStaff, allowedPointIds: null, allowedShiftIds: null };
    }

    const grantRes = await db.query(
      `SELECT sg.scope_type, sg.scope_id FROM app.scope_grants sg
       JOIN app.accounts a ON a.id = sg.account_id AND a.active = TRUE
       WHERE sg.account_id = $1
         AND sg.permission = 'gate.scan'
         AND sg.valid_from <= $3
         AND (sg.valid_to IS NULL OR sg.valid_to >= $3)
         AND sg.revoked_at IS NULL
         AND (
           (sg.scope_type = 'SCHOOL' AND sg.scope_id = $2)
           OR (sg.scope_type IN ('GATE_SHIFT', 'SHIFT') AND EXISTS (
             SELECT 1 FROM app.shifts sh WHERE sh.id = sg.scope_id AND sh.school_id = $2
           ))
           OR (sg.scope_type = 'GATE_POINT' AND EXISTS (
             SELECT 1 FROM app.gate_points gp WHERE gp.id = sg.scope_id AND gp.school_id = $2
           ))
         )`,
      [actorId, schoolId, today]
    );

    if (!isControlStaff && grantRes.rows.length === 0) {
      throw new ForbiddenError(
        'Acción restringida: el usuario no tiene permisos de operador de control de ingreso en esta institución'
      );
    }

    if (grantRes.rows.length === 0) {
      // CONTROL_STAFF sin grants restrictivos específicos conserva alcance escolar
      return { isAdmin: false, isControlStaff, allowedPointIds: null, allowedShiftIds: null };
    }

    const hasSchoolGrant = grantRes.rows.some(
      (g) => g.scope_type === 'SCHOOL' && g.scope_id === schoolId
    );
    if (hasSchoolGrant) {
      return { isAdmin: false, isControlStaff, allowedPointIds: null, allowedShiftIds: null };
    }

    const ptIds = grantRes.rows
      .filter((g) => g.scope_type === 'GATE_POINT' && g.scope_id)
      .map((g) => String(g.scope_id));
    const shIds = grantRes.rows
      .filter((g) => (g.scope_type === 'GATE_SHIFT' || g.scope_type === 'SHIFT') && g.scope_id)
      .map((g) => String(g.scope_id));

    return {
      isAdmin: false,
      isControlStaff,
      allowedPointIds: ptIds.length > 0 ? new Set(ptIds) : null,
      allowedShiftIds: shIds.length > 0 ? new Set(shIds) : null,
    };
  }

  private assertScopeAllows(
    scope: { allowedPointIds: Set<string> | null; allowedShiftIds: Set<string> | null },
    target: { gatePointId?: string | null; shiftId?: string | null }
  ): void {
    if (target.gatePointId && scope.allowedPointIds && !scope.allowedPointIds.has(target.gatePointId)) {
      throw new ForbiddenError('No cuenta con autorización para operar este punto de ingreso');
    }
    if (target.shiftId && scope.allowedShiftIds && !scope.allowedShiftIds.has(target.shiftId)) {
      throw new ForbiddenError('No cuenta con autorización para operar este turno de puerta');
    }
  }

  /**
   * Verifica que el actor tenga cuenta activa y rol ADMIN o CONTROL_STAFF vigente en la escuela
   * (o concesión explícita gate.scan acotada a la escuela).
   */
  private async assertGateScanner(
    actorId: string,
    schoolId: string,
    client?: Pool | PoolClient
  ): Promise<void> {
    await this.resolveGateScope(actorId, schoolId, client);
  }

  /**
   * Verifica que el control de puerta esté habilitado para la institución (DEC-20 / ADR-17).
   * Cuando corre dentro de una transacción adquiere bloqueo FOR SHARE sobre app.schools
   * para serializar frente a updateAttendanceChannels (FOR UPDATE).
   */
  private async assertGateChannelEnabled(
    schoolId: string,
    client?: Pool | PoolClient
  ): Promise<void> {
    const db = client || this.pool;
    const sql = client
      ? `SELECT gate_enabled FROM app.schools WHERE id = $1 FOR SHARE`
      : `SELECT gate_enabled FROM app.schools WHERE id = $1`;
    const res = await db.query(sql, [schoolId]);
    if (res.rows.length > 0 && res.rows[0].gate_enabled === false) {
      throw new ConflictError(
        'El control de ingreso en puerta se encuentra desactivado en la configuración institucional',
        'GATE_CHANNEL_DISABLED'
      );
    }
  }

  /**
   * Verificación pública de canal Puerta habilitado (usado por HTTP antes de registrar excepciones).
   */
  async assertGateOperational(schoolId: string): Promise<void> {
    await this.assertGateChannelEnabled(schoolId);
  }

  /**
   * Registra un punto físico de ingreso en la escuela (RF-GAT-02).
   */
  async createGatePoint(
    actorId: string,
    schoolId: string,
    input: CreateGatePointInput
  ): Promise<GatePointSummary> {
    await this.assertAdmin(actorId, schoolId);

    if (!input.code || input.code.trim().length === 0) {
      throw new ValidationError('El código del punto de ingreso es obligatorio');
    }
    if (!input.name || input.name.trim().length === 0) {
      throw new ValidationError('El nombre del punto de ingreso es obligatorio');
    }

    const code = input.code.trim().toUpperCase();
    const name = input.name.trim();

    try {
      const res = await this.pool.query(
        `INSERT INTO app.gate_points (school_id, code, name, active, version)
         VALUES ($1, $2, $3, TRUE, 1)
         RETURNING *`,
        [schoolId, code, name]
      );
      const row = res.rows[0];
      return {
        id: row.id,
        schoolId: row.school_id,
        code: row.code,
        name: row.name,
        active: row.active,
        version: row.version,
        createdAt: new Date(row.created_at).toISOString(),
      };
    } catch (err: any) {
      if (err.code === '23505') {
        throw new ConflictError('Ya existe un punto de ingreso con este código en la institución');
      }
      throw err;
    }
  }

  /**
   * Lista los puntos físicos de ingreso disponibles en la escuela.
   */
  async listGatePoints(actorId: string, schoolId: string): Promise<GatePointSummary[]> {
    await this.assertAdmin(actorId, schoolId);

    const res = await this.pool.query(
      `SELECT * FROM app.gate_points WHERE school_id = $1 AND active = TRUE ORDER BY code ASC`,
      [schoolId]
    );

    return res.rows.map(r => ({
      id: r.id,
      schoolId: r.school_id,
      code: r.code,
      name: r.name,
      active: r.active,
      version: r.version,
      createdAt: new Date(r.created_at).toISOString(),
    }));
  }

  /**
   * Registra una exención escolar para un estudiante en un rango de fechas (RF-GAT-01).
   */
  async createExemption(
    actorId: string,
    schoolId: string,
    input: CreateExemptionInput
  ): Promise<ExemptionSummary> {
    await this.assertAdmin(actorId, schoolId);

    if (!input.reason || input.reason.trim().length === 0) {
      throw new ValidationError('El motivo de la exención es obligatorio');
    }
    if (input.startDate > input.endDate) {
      throw new ValidationError('La fecha inicial no puede ser posterior a la fecha final');
    }

    const stuRes = await this.pool.query(
      `SELECT id FROM app.students WHERE id = $1 AND school_id = $2`,
      [input.studentId, schoolId]
    );
    if (stuRes.rows.length === 0) {
      throw new NotFoundError('Estudiante no encontrado en la institución');
    }

    const res = await this.pool.query(
      `INSERT INTO app.exemptions (
         school_id, student_id, context, start_date, end_date, reason, status, approved_by, version
       ) VALUES ($1, $2, $3, $4, $5, $6, 'APPROVED', $7, 1)
       RETURNING *`,
      [
        schoolId,
        input.studentId,
        input.context,
        input.startDate,
        input.endDate,
        input.reason.trim(),
        actorId,
      ]
    );

    const r = res.rows[0];
    return {
      id: r.id,
      schoolId: r.school_id,
      studentId: r.student_id,
      context: r.context,
      startDate: r.start_date.toISOString ? r.start_date.toISOString().split('T')[0] : r.start_date,
      endDate: r.end_date.toISOString ? r.end_date.toISOString().split('T')[0] : r.end_date,
      reason: r.reason,
      status: r.status,
      version: r.version,
      createdAt: new Date(r.created_at).toISOString(),
    };
  }

  /**
   * Abre la jornada de puerta para un turno escolar en una fecha lectiva (RF-GAT-01).
   * Genera el snapshot inmutable del padrón esperado y aplica exenciones.
   */
  async createGateDay(
    actorId: string,
    schoolId: string,
    input: CreateGateDayInput
  ): Promise<GateDaySummary> {
    await this.assertAdmin(actorId, schoolId);
    await this.assertGateChannelEnabled(schoolId);

    // 1. Validar existencia del turno en la escuela
    const shiftRes = await this.pool.query(
      `SELECT id, name, code FROM app.shifts WHERE id = $1 AND school_id = $2`,
      [input.shiftId, schoolId]
    );
    if (shiftRes.rows.length === 0) {
      throw new NotFoundError('Turno escolar no encontrado en la institución');
    }

    const gateDayId = randomUUID();
    const now = this.clock.now();

    // 6. Persistir jornada y snapshot esperado en una transacción atómica
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      // Match configuration's lock order: structure, school row, attendance rows.
      await client.query(`SELECT pg_advisory_xact_lock(hashtextextended($1,0))`, [`structure:${schoolId}`]);
      await this.assertAdmin(actorId, schoolId, client);
      await this.assertGateChannelEnabled(schoolId, client);
      const year = await resolveOpenAcademicYear(client, schoolId, input.schoolDay);
      if (!year) throw new ValidationError('No existe un año escolar abierto para esta fecha');

      const calendar = await resolveCalendar(client, schoolId, {
        academicYearId: year.id, startDate: input.schoolDay, endDate: input.schoolDay,
        scopeType: 'SHIFT', scopeId: input.shiftId,
      });
      if (!calendar.days[0]?.isSchoolDay) {
        throw new ValidationError('No se puede abrir jornada de puerta en un día no lectivo según el calendario escolar');
      }

      const existing = await client.query<{ id: string }>(
        `SELECT id FROM app.gate_days WHERE school_id = $1 AND school_day = $2 AND shift_id = $3`,
        [schoolId, input.schoolDay, input.shiftId]
      );
      if (existing.rows[0]) {
        if (!(await this.gateRosterMatchesYear(client, schoolId, existing.rows[0].id, year.id))) {
          throw new ConflictError('Ya existe una jornada guardada de otro año para este turno y fecha.', 'ATTENDANCE_YEAR_MISMATCH');
        }
        throw new ConflictError('Ya existe una jornada de puerta para este turno y fecha');
      }

      const schedule = await client.query<{ id: string }>(
        `SELECT id FROM app.schedules
         WHERE school_id = $1 AND context = 'GATE' AND scope_type = 'SHIFT' AND scope_id = $2
           AND status = 'ACTIVE' AND effective_from <= $3 AND (effective_to IS NULL OR effective_to >= $3)
         ORDER BY effective_from DESC, version DESC LIMIT 1`,
        [schoolId, input.shiftId, input.schoolDay]
      );
      const scheduleVersionId = schedule.rows[0]?.id ?? null;

      const enrRes = await client.query(
        `SELECT e.id AS enrollment_id, e.student_id, e.section_id,
                sec.name AS section_name, sec.code AS section_code,
                g.name AS grade_name, g.code AS grade_code,
                l.name AS level_name, l.code AS level_code,
                stu.given_names, stu.family_names, stu.code AS student_code
         FROM app.enrollments e
         JOIN app.sections sec ON sec.id = e.section_id AND sec.school_id = e.school_id
         JOIN app.grades g ON g.id = sec.grade_id
         JOIN app.levels l ON l.id = g.level_id
         JOIN app.students stu ON stu.id = e.student_id AND stu.school_id = e.school_id
         WHERE e.school_id = $1 AND sec.shift_id = $2
           AND e.academic_year_id = $4 AND sec.academic_year_id = $4
           AND e.valid_from <= $3 AND (e.valid_to IS NULL OR e.valid_to >= $3)
           AND e.status IN ('ACTIVE', 'TRANSFERRED') AND stu.status = 'ACTIVE'
         ORDER BY stu.family_names ASC, stu.given_names ASC`,
        [schoolId, input.shiftId, input.schoolDay, year.id]
      );
      if (!enrRes.rows.length) {
        throw new ValidationError('No hay estudiantes matriculados en este turno para iniciar la jornada');
      }

      await client.query(
        `INSERT INTO app.gate_days (
           id, school_id, school_day, shift_id, schedule_version_id, state, quality_status, opened_at, opened_by, version, created_at, updated_at
         ) VALUES ($1, $2, $3, $4, $5, 'OPEN', 'NORMAL', $6, $7, 1, $6, $6)`,
        [
          gateDayId,
          schoolId,
          input.schoolDay,
          input.shiftId,
          scheduleVersionId,
          now,
          actorId,
        ]
      );

      let totalExempt = 0;

      for (const row of enrRes.rows) {
        // Verificar si el estudiante cuenta con una exención activa para esta fecha en GATE o ALL
        const exRes = await client.query(
          `SELECT reason FROM app.exemptions 
           WHERE school_id = $1 
             AND student_id = $2 
             AND context IN ('GATE', 'ALL') 
             AND start_date <= $3 
             AND end_date >= $3 
             AND status = 'APPROVED'
           LIMIT 1`,
          [schoolId, row.student_id, input.schoolDay]
        );

        const isExempt = exRes.rows.length > 0;
        const exemptionReason = isExempt ? exRes.rows[0].reason : null;
        if (isExempt) {
          totalExempt++;
        }

        const snapshot = {
          studentCode: row.student_code,
          givenNames: row.given_names,
          familyNames: row.family_names,
          sectionId: row.section_id,
          sectionName: row.section_name,
          sectionCode: row.section_code,
          gradeName: row.grade_name,
          gradeCode: row.grade_code,
          levelName: row.level_name,
          levelCode: row.level_code,
          enrollmentId: row.enrollment_id,
        };

        await client.query(
          `INSERT INTO app.gate_expected (
             gate_day_id, school_id, student_id, section_id, enrollment_snapshot, exempt, exemption_reason, created_at
           ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
          [
            gateDayId,
            schoolId,
            row.student_id,
            row.section_id,
            JSON.stringify(snapshot),
            isExempt,
            exemptionReason,
            now,
          ]
        );
      }

      // Auditoría append-only
      await client.query(
        `INSERT INTO app.audit_events (
           school_id, actor_id, action, object_type, object_id, correlation_id, reason, details, occurred_at
         ) VALUES ($1, $2, 'GATE_DAY_OPENED', 'GATE_DAY', $3, $4, 'Apertura de jornada diaria de puerta', $5, $6)`,
        [
          schoolId,
          actorId,
          gateDayId,
          randomUUID(),
          JSON.stringify({
            shiftId: input.shiftId,
            schoolDay: input.schoolDay,
            totalExpected: enrRes.rows.length,
            totalExempt,
          }),
          now,
        ]
      );

      await client.query('COMMIT');

      return {
        id: gateDayId,
        schoolId,
        schoolDay: input.schoolDay,
        shiftId: input.shiftId,
        scheduleVersionId,
        state: 'OPEN',
        qualityStatus: 'NORMAL',
        totalExpected: enrRes.rows.length,
        totalExempt,
        openedAt: now.toISOString(),
        closedAt: null,
        version: 1,
      };
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  /**
   * Obtiene una jornada de puerta con sus métricas consolidadas.
   */
  async getGateDay(
    actorId: string,
    schoolId: string,
    gateDayId: string
  ): Promise<GateDaySummary> {
    const scope = await this.resolveGateScope(actorId, schoolId);

    const res = await this.pool.query(
      `SELECT gd.*,
              (SELECT count(*) FROM app.gate_expected ge WHERE ge.gate_day_id = gd.id) as total_expected,
              (SELECT count(*) FROM app.gate_expected ge WHERE ge.gate_day_id = gd.id AND ge.exempt = TRUE) as total_exempt
       FROM app.gate_days gd
       WHERE gd.id = $1 AND gd.school_id = $2`,
      [gateDayId, schoolId]
    );

    if (res.rows.length === 0) {
      throw new NotFoundError('Jornada de puerta no encontrada');
    }

    const r = res.rows[0];
    this.assertScopeAllows(scope, { shiftId: r.shift_id });
    return {
      id: r.id,
      schoolId: r.school_id,
      schoolDay: r.school_day.toISOString ? r.school_day.toISOString().split('T')[0] : r.school_day,
      shiftId: r.shift_id,
      scheduleVersionId: r.schedule_version_id || null,
      state: r.state,
      qualityStatus: r.quality_status,
      totalExpected: Number(r.total_expected),
      totalExempt: Number(r.total_exempt),
      openedAt: new Date(r.opened_at).toISOString(),
      closedAt: r.closed_at ? new Date(r.closed_at).toISOString() : null,
      version: Number(r.version),
    };
  }

  /**
   * Lista las jornadas de puerta según filtros opcionales.
   */
  async listGateDays(
    actorId: string,
    schoolId: string,
    filter?: { schoolDay?: string; shiftId?: string }
  ): Promise<GateDaySummary[]> {
    await this.assertAdmin(actorId, schoolId);

    const params: any[] = [schoolId];
    let where = 'WHERE gd.school_id = $1';

    if (filter?.schoolDay) {
      params.push(filter.schoolDay);
      where += ` AND gd.school_day = $${params.length}`;
    }
    if (filter?.shiftId) {
      params.push(filter.shiftId);
      where += ` AND gd.shift_id = $${params.length}`;
    }

    const res = await this.pool.query(
      `SELECT gd.*,
              (SELECT count(*) FROM app.gate_expected ge WHERE ge.gate_day_id = gd.id) as total_expected,
              (SELECT count(*) FROM app.gate_expected ge WHERE ge.gate_day_id = gd.id AND ge.exempt = TRUE) as total_exempt
       FROM app.gate_days gd
       ${where}
       ORDER BY gd.school_day DESC, gd.created_at DESC`,
      params
    );

    return res.rows.map(r => ({
      id: r.id,
      schoolId: r.school_id,
      schoolDay: r.school_day.toISOString ? r.school_day.toISOString().split('T')[0] : r.school_day,
      shiftId: r.shift_id,
      scheduleVersionId: r.schedule_version_id || null,
      state: r.state,
      qualityStatus: r.quality_status,
      totalExpected: Number(r.total_expected),
      totalExempt: Number(r.total_exempt),
      openedAt: new Date(r.opened_at).toISOString(),
      closedAt: r.closed_at ? new Date(r.closed_at).toISOString() : null,
      version: Number(r.version),
    }));
  }

  /**
   * Obtiene el padrón de estudiantes esperados fijado en el snapshot inmutable.
   */
  async getGateExpectedRoster(
    actorId: string,
    schoolId: string,
    gateDayId: string
  ): Promise<GateExpectedStudent[]> {
    await this.assertAdmin(actorId, schoolId);

    const res = await this.pool.query(
      `SELECT ge.* 
       FROM app.gate_expected ge
       JOIN app.gate_days gd ON gd.id = ge.gate_day_id
       WHERE ge.gate_day_id = $1 AND ge.school_id = $2
       ORDER BY ge.created_at ASC`,
      [gateDayId, schoolId]
    );

    return res.rows.map(r => ({
      id: r.id,
      gateDayId: r.gate_day_id,
      studentId: r.student_id,
      sectionId: r.section_id,
      exempt: r.exempt,
      exemptionReason: r.exemption_reason || null,
      enrollmentSnapshot: typeof r.enrollment_snapshot === 'string' 
        ? JSON.parse(r.enrollment_snapshot) 
        : r.enrollment_snapshot,
      createdAt: new Date(r.created_at).toISOString(),
    }));
  }

  /**
   * Abre un contexto de escaneo autenticado con cámara, punto físico y turno (RF-GAT-02).
   * Cierra automáticamente cualquier contexto activo previo del mismo operador.
   */
  async createScanContext(
    actorId: string,
    schoolId: string,
    input: CreateScanContextInput
  ): Promise<ScanContextSummary> {
    const initialScope = await this.resolveGateScope(actorId, schoolId);
    await this.assertGateChannelEnabled(schoolId);

    // 1. Validar que la cámara haya sido autorizada (sin permiso no hay registro ni modo anónimo)
    if (!input.cameraGranted) {
      throw new ValidationError(
        'El permiso de acceso a la cámara es obligatorio para abrir el contexto de escaneo; no se permite modo anónimo'
      );
    }

    // 2. Validar punto físico de ingreso y alcance del operador
    const ptRes = await this.pool.query(
      `SELECT id, name, code, active FROM app.gate_points WHERE id = $1 AND school_id = $2`,
      [input.gatePointId, schoolId]
    );
    if (ptRes.rows.length === 0) {
      throw new NotFoundError('Punto de ingreso no encontrado en la institución');
    }
    if (!ptRes.rows[0].active) {
      throw new ValidationError('El punto de ingreso seleccionado se encuentra inactivo');
    }
    this.assertScopeAllows(initialScope, { gatePointId: input.gatePointId });
    const gatePoint = ptRes.rows[0];

    // 3. Validar jornada de puerta y alcance de turno
    const gdRes = await this.pool.query(
      `SELECT gd.id, gd.shift_id, gd.school_day, gd.state, sh.name as shift_name
       FROM app.gate_days gd
       JOIN app.shifts sh ON sh.id = gd.shift_id
       WHERE gd.id = $1 AND gd.school_id = $2`,
      [input.gateDayId, schoolId]
    );
    if (gdRes.rows.length === 0) {
      throw new NotFoundError('Jornada de puerta no encontrada en la institución');
    }
    const gateDay = gdRes.rows[0];
    this.assertScopeAllows(initialScope, { shiftId: gateDay.shift_id });
    if (gateDay.state === 'CLOSED' || gateDay.state === 'CANCELLED') {
      throw new ConflictError(
        'No se puede abrir contexto de escaneo para una jornada de puerta que ya se encuentra cerrada'
      );
    }

    const now = this.clock.now();
    const scanContextId = randomUUID();
    const deviceInfo = input.deviceInfo || {};

    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(`SELECT pg_advisory_xact_lock_shared(hashtextextended($1,0))`, [`structure:${schoolId}`]);
      await this.assertGateChannelEnabled(schoolId, client);
      const txScope = await this.resolveGateScope(actorId, schoolId, client);
      const lockedDay = await this.lockGateDay(client, schoolId, input.gateDayId);
      if (!lockedDay) throw new NotFoundError('Jornada de puerta no encontrada en la institución');
      this.assertScopeAllows(txScope, { gatePointId: input.gatePointId, shiftId: lockedDay.shift_id });
      await this.assertGateDayAcceptsNewReads(client, lockedDay);

      // Lock the previous contexts before expiring their previews, in the same order as closing.
      const previous = await client.query<{ id: string }>(
        `UPDATE app.scan_contexts
         SET active = FALSE,
             ended_at = $1,
             updated_at = $1
         WHERE school_id = $2 AND actor_id = $3 AND context = 'GATE' AND active = TRUE
         RETURNING id`,
        [now, schoolId, actorId]
      );
      await client.query(
        `UPDATE app.scan_previews SET state = 'EXPIRED', updated_at = $1
         WHERE school_id = $2 AND scan_context_id = ANY($3::uuid[]) AND state = 'PENDING'`,
        [now, schoolId, previous.rows.map(({ id }) => id)]
      );

      // Crear nuevo contexto activo
      await client.query(
        `INSERT INTO app.scan_contexts (
           id, school_id, actor_id, context, gate_day_id, gate_point_id, device_info, active, started_at, last_activity_at, created_at, updated_at
         ) VALUES ($1, $2, $3, 'GATE', $4, $5, $6, TRUE, $7, $7, $7, $7)`,
        [
          scanContextId,
          schoolId,
          actorId,
          input.gateDayId,
          input.gatePointId,
          JSON.stringify(deviceInfo),
          now,
        ]
      );

      await client.query('COMMIT');

      const schoolDayStr = gateDay.school_day.toISOString
        ? gateDay.school_day.toISOString().split('T')[0]
        : String(gateDay.school_day).slice(0, 10);

      return {
        id: scanContextId,
        schoolId,
        actorId,
        context: 'GATE',
        gatePointId: input.gatePointId,
        gatePointName: gatePoint.name,
        gateDayId: input.gateDayId,
        shiftName: gateDay.shift_name,
        schoolDay: schoolDayStr,
        deviceInfo,
        active: true,
        startedAt: now.toISOString(),
        endedAt: null,
      };
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  /**
   * Finaliza ordenadamente un contexto de escaneo activo (RF-GAT-02).
   * Exige ser titular del contexto o ADMIN vigente en la escuela.
   */
  async endScanContext(
    actorId: string,
    schoolId: string,
    contextId: string
  ): Promise<ScanContextSummary> {
    await this.assertGateScanner(actorId, schoolId);

    const res = await this.pool.query(
      `SELECT sc.*, gp.name as gate_point_name, sh.name as shift_name, gd.school_day
       FROM app.scan_contexts sc
       LEFT JOIN app.gate_points gp ON gp.id = sc.gate_point_id
       LEFT JOIN app.gate_days gd ON gd.id = sc.gate_day_id
       LEFT JOIN app.shifts sh ON sh.id = gd.shift_id
       WHERE sc.id = $1 AND sc.school_id = $2 AND sc.context = 'GATE'`,
      [contextId, schoolId]
    );

    if (res.rows.length === 0) {
      throw new NotFoundError('Contexto de escaneo no encontrado');
    }

    const row = res.rows[0];
    if (row.actor_id !== actorId) {
      const today = this.clock.todaySchoolDay();
      const adminRes = await this.pool.query(
        `SELECT 1 FROM app.account_roles r
         JOIN app.accounts a ON a.id = r.account_id AND a.active = TRUE
         WHERE r.account_id = $1 AND r.school_id = $2 AND r.role = 'ADMIN'
           AND r.valid_from <= $3 AND (r.valid_to IS NULL OR r.valid_to >= $3)`,
        [actorId, schoolId, today]
      );
      if (adminRes.rows.length === 0) {
        throw new ForbiddenError('El contexto de escaneo pertenece a otro operador');
      }
    }

    const schoolDayStr = row.school_day
      ? (row.school_day.toISOString ? row.school_day.toISOString().split('T')[0] : String(row.school_day).slice(0, 10))
      : '';

    // Idempotente: si el contexto ya estaba inactivo, conservar su ended_at original sin sobreescribir
    if (!row.active) {
      return {
        id: row.id,
        schoolId: row.school_id,
        actorId: row.actor_id,
        context: row.context,
        gatePointId: row.gate_point_id,
        gatePointName: row.gate_point_name || '',
        gateDayId: row.gate_day_id,
        shiftName: row.shift_name || '',
        schoolDay: schoolDayStr,
        deviceInfo: typeof row.device_info === 'string' ? JSON.parse(row.device_info) : row.device_info,
        active: false,
        startedAt: new Date(row.started_at).toISOString(),
        endedAt: row.ended_at ? new Date(row.ended_at).toISOString() : this.clock.now().toISOString(),
      };
    }

    const now = this.clock.now();

    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(
        'SELECT id FROM app.scan_contexts WHERE id = $1 AND school_id = $2 FOR UPDATE',
        [contextId, schoolId]
      );
      await client.query(
        `UPDATE app.scan_previews
         SET state = 'EXPIRED',
             updated_at = $1
         WHERE scan_context_id = $2 AND school_id = $3 AND state = 'PENDING'`,
        [now, contextId, schoolId]
      );
      await client.query(
        `UPDATE app.scan_contexts
         SET active = FALSE,
             ended_at = $1,
             updated_at = $1
         WHERE id = $2 AND school_id = $3`,
        [now, contextId, schoolId]
      );
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }

    return {
      id: row.id,
      schoolId: row.school_id,
      actorId: row.actor_id,
      context: row.context,
      gatePointId: row.gate_point_id,
      gatePointName: row.gate_point_name || '',
      gateDayId: row.gate_day_id,
      shiftName: row.shift_name || '',
      schoolDay: schoolDayStr,
      deviceInfo: typeof row.device_info === 'string' ? JSON.parse(row.device_info) : row.device_info,
      active: false,
      startedAt: new Date(row.started_at).toISOString(),
      endedAt: now.toISOString(),
    };
  }

  /**
   * Alias explícito para cierre de contexto validando titularidad u operador ADMIN.
   */
  async endScanContextOwned(
    actorId: string,
    schoolId: string,
    contextId: string
  ): Promise<ScanContextSummary> {
    return this.endScanContext(actorId, schoolId, contextId);
  }

  /**
   * Obtiene el contexto de escaneo activo para un operador en la escuela.
   */
  async getActiveScanContext(
    actorId: string,
    schoolId: string
  ): Promise<ScanContextSummary | null> {
    await this.assertGateScanner(actorId, schoolId);

    const res = await this.pool.query(
      `SELECT sc.*, gp.name as gate_point_name, sh.name as shift_name, gd.school_day
       FROM app.scan_contexts sc
       LEFT JOIN app.gate_points gp ON gp.id = sc.gate_point_id
       LEFT JOIN app.gate_days gd ON gd.id = sc.gate_day_id
       LEFT JOIN app.shifts sh ON sh.id = gd.shift_id
       WHERE sc.school_id = $1 AND sc.actor_id = $2 AND sc.context = 'GATE' AND sc.active = TRUE
       ORDER BY sc.started_at DESC
       LIMIT 1`,
      [schoolId, actorId]
    );

    if (res.rows.length === 0) {
      return null;
    }

    const row = res.rows[0];
    const schoolDayStr = row.school_day
      ? (row.school_day.toISOString ? row.school_day.toISOString().split('T')[0] : String(row.school_day).slice(0, 10))
      : '';

    return {
      id: row.id,
      schoolId: row.school_id,
      actorId: row.actor_id,
      context: row.context,
      gatePointId: row.gate_point_id,
      gatePointName: row.gate_point_name || '',
      gateDayId: row.gate_day_id,
      shiftName: row.shift_name || '',
      schoolDay: schoolDayStr,
      deviceInfo: typeof row.device_info === 'string' ? JSON.parse(row.device_info) : row.device_info,
      active: true,
      startedAt: new Date(row.started_at).toISOString(),
      endedAt: row.ended_at ? new Date(row.ended_at).toISOString() : null,
    };
  }

  /**
   * Genera una vista previa temporal de escaneo (ScanPreview) a partir de un token QR (RF-GAT-03).
   * Congela la ficha mínima del estudiante durante 30s sin registrar aún ingreso en BD.
   * Valida vigencia de carnet, matrícula, turno y previene solapamiento con fichas pendientes.
   */
  async previewQr(
    actorId: string,
    schoolId: string,
    input: QrPreviewInput
  ): Promise<ScanPreview> {
    const validated = QrPreviewInputSchema.parse(input);
    const now = this.clock.now();
    const previewId = randomUUID();
    const expiresAt = new Date(now.getTime() + 30 * 1000);
    const tokenHash = createHash('sha256').update(validated.token).digest('hex');

    let gateDayId = '';
    let studentRow: any;
    let suggestedPunctuality: 'ON_TIME' | 'LATE' | 'UNDETERMINED' = 'UNDETERMINED';
    let punctualityMode: 'AT_ARRIVAL' | 'ROLL_CALL' = 'AT_ARRIVAL';

    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      // Lock structure before the school row so a concurrent configuration change can finish.
      await client.query(`SELECT pg_advisory_xact_lock_shared(hashtextextended($1,0))`, [`structure:${schoolId}`]);
      await this.assertGateChannelEnabled(schoolId, client);
      const scope = await this.resolveGateScope(actorId, schoolId, client);

      const { scanContext, gateDay } = await this.lockGateScanContext(client, schoolId, validated.scanContextId);
      if (scanContext.context !== 'GATE') {
        throw new ValidationError('El contexto seleccionado no corresponde a control de puerta');
      }
      if (scanContext.actor_id !== actorId) {
        throw new ForbiddenError('El contexto de escaneo pertenece a otro operador');
      }
      this.assertScopeAllows(scope, {
        gatePointId: scanContext.gate_point_id,
        shiftId: gateDay.shift_id,
      });
      if (!scanContext.active) {
        throw new ValidationError('El contexto de escaneo ya no se encuentra activo');
      }
      await this.assertGateDayAcceptsNewReads(client, gateDay);

      gateDayId = scanContext.gate_day_id;

      // 2. Expiración atómica y bloqueo antisustitución de fichas PENDING (TC-GAT-03-N)
      await client.query(
        `UPDATE app.scan_previews
         SET state = 'EXPIRED',
             updated_at = $1
         WHERE scan_context_id = $2
           AND state = 'PENDING'
           AND expires_at <= $1`,
        [now, validated.scanContextId]
      );

      const pendingRes = await client.query(
        `SELECT id, student_id, expires_at
         FROM app.scan_previews
         WHERE scan_context_id = $1 AND state = 'PENDING'`,
        [validated.scanContextId]
      );

      if (pendingRes.rows.length > 0) {
        throw new ConflictError(
          'Existe una ficha de vista previa pendiente de confirmación en este contexto',
          'PENDING_SCAN_PREVIEW'
        );
      }

      // 3. Resolución y validación del token QR
      const credRes = await client.query(
        `SELECT id, student_id, school_id, status, version
         FROM app.student_qr_credentials
         WHERE token_hash = $1 AND school_id = $2`,
        [tokenHash, schoolId]
      );

      if (credRes.rows.length === 0) {
        throw new NotFoundError('Credencial QR no encontrada o desconocida');
      }

      const cred = credRes.rows[0];
      if (cred.status === 'REVOKED') {
        throw new ConflictError(
          'La credencial QR ha sido revocada y no es válida para el ingreso',
          'QR_REVOKED'
        );
      }
      if (cred.status !== 'ACTIVE') {
        throw new ConflictError('La credencial QR no se encuentra activa', 'QR_INVALID');
      }

      // 4. Validar pertenencia del estudiante al turno escolar de esta jornada (WRONG_SHIFT)
      const expRes = await client.query(
        `SELECT ge.student_id, ge.section_id, ge.exempt, ge.exemption_reason,
                stu.code as student_code, stu.given_names, stu.family_names,
                sec.name as section_name, g.name as grade_name
         FROM app.gate_expected ge
         JOIN app.students stu ON stu.id = ge.student_id
         JOIN app.sections sec ON sec.id = ge.section_id
         JOIN app.grades g ON g.id = sec.grade_id
         WHERE ge.gate_day_id = $1 AND ge.student_id = $2`,
        [gateDayId, cred.student_id]
      );

      if (expRes.rows.length === 0) {
        throw new ConflictError(
          'El estudiante no pertenece al turno o sección de esta jornada de puerta',
          'WRONG_SHIFT'
        );
      }

      studentRow = expRes.rows[0];

      // 5. Detección temprana de ingreso ya confirmado en la jornada (ALREADY_REGISTERED)
      const dupRes = await client.query(
        `SELECT id FROM app.gate_entries
         WHERE gate_day_id = $1 AND student_id = $2 AND status = 'ACTIVE'`,
        [gateDayId, studentRow.student_id]
      );
      if (dupRes.rows.length > 0) {
        throw new ConflictError(
          'El estudiante ya cuenta con un ingreso confirmado en esta jornada',
          'ALREADY_REGISTERED'
        );
      }

      // 6. Evaluación de puntualidad sugerida según horario versionado
      if (gateDay.schedule_version_id) {
        const schRes = await client.query(
          `SELECT late_from, punctuality_mode FROM app.schedules WHERE id = $1`,
          [gateDay.schedule_version_id]
        );
        if (schRes.rows.length > 0) {
          punctualityMode = schRes.rows[0].punctuality_mode;
          const lateFrom = String(schRes.rows[0].late_from);
          const localTimeStr = new Intl.DateTimeFormat('en-GB', {
            timeZone: 'America/Lima',
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit',
            hour12: false,
          }).format(now);

          suggestedPunctuality = localTimeStr < lateFrom ? 'ON_TIME' : 'LATE';
        }
      }

      // 7. Persistir preview con TTL estricto de 30 segundos dentro del bloqueo
      await client.query(
        `INSERT INTO app.scan_previews (
           id, school_id, scan_context_id, context, target_id,
           student_id, credential_id, credential_version, method,
           observed_at, expires_at, punctuality_mode, suggested_punctuality,
           state, version, created_at, updated_at
         ) VALUES (
           $1, $2, $3, 'GATE', $4,
           $5, $6, $7, 'QR',
           $8, $9, $10, $11,
           'PENDING', 1, $8, $8
         )`,
        [
          previewId,
          schoolId,
          validated.scanContextId,
          gateDayId,
          studentRow.student_id,
          cred.id,
          cred.version,
          now,
          expiresAt,
          punctualityMode,
          suggestedPunctuality,
        ]
      );

      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }

    // 8. Resolver URL firmada fuera del bloqueo (la capa HTTP la reescribe a /api/v1/gate/previews/[id]/photo)
    let photoUrl: string | null = null;
    try {
      const signedPhoto = await this.studentService.getSignedPhotoUrl(
        actorId,
        schoolId,
        studentRow.student_id,
        { ttlSeconds: 60, isThumbnail: true }
      );
      photoUrl = signedPhoto.thumbnailUrl || signedPhoto.url;
    } catch {
      photoUrl = null;
    }

    return {
      id: previewId,
      context: 'GATE',
      targetId: gateDayId,
      student: {
        id: studentRow.student_id,
        code: studentRow.student_code,
        displayName: `${studentRow.family_names}, ${studentRow.given_names}`,
        sectionLabel: `${studentRow.grade_name} "${studentRow.section_name}"`,
        photoUrl,
      },
      observedAt: now.toISOString(),
      expiresAt: expiresAt.toISOString(),
      punctualityMode,
      suggestedPunctuality,
      version: 1,
    };
  }

  /**
   * Cancela una vista previa de escaneo activa (RF-GAT-03, T-GAT-03).
   * Libera el contexto de escaneo para permitir nuevas lecturas.
   */
  async cancelPreview(
    actorId: string,
    schoolId: string,
    previewId: string
  ): Promise<Ack> {
    await this.assertGateScanner(actorId, schoolId);

    const prevRes = await this.pool.query(
      `SELECT sp.*, sc.actor_id as context_actor_id
       FROM app.scan_previews sp
       JOIN app.scan_contexts sc ON sc.id = sp.scan_context_id
       WHERE sp.id = $1 AND sp.school_id = $2`,
      [previewId, schoolId]
    );

    if (prevRes.rows.length === 0) {
      throw new NotFoundError('Vista previa de escaneo no encontrada');
    }

    const preview = prevRes.rows[0];

    // Validar autorización del operador (debe ser el operador del contexto o un ADMIN)
    if (preview.context_actor_id !== actorId) {
      const today = this.clock.todaySchoolDay();
      const adminRes = await this.pool.query(
        `SELECT 1 FROM app.account_roles r
         JOIN app.accounts a ON a.id = r.account_id AND a.active = TRUE
         WHERE r.account_id = $1 AND r.school_id = $2 AND r.role = 'ADMIN'
           AND r.valid_from <= $3 AND (r.valid_to IS NULL OR r.valid_to >= $3)`,
        [actorId, schoolId, today]
      );
      if (adminRes.rows.length === 0) {
        throw new ForbiddenError('No tiene autorización para cancelar esta vista previa');
      }
    }

    if (preview.state === 'CONSUMED') {
      throw new ConflictError(
        'La vista previa ya ha sido confirmada y no puede cancelarse',
        'CONFLICT'
      );
    }

    if (preview.state === 'CANCELLED') {
      return {
        status: 'OK',
        resourceId: preview.id,
        version: Number(preview.version),
      };
    }

    const now = this.clock.now();
    const updateRes = await this.pool.query(
      `UPDATE app.scan_previews
       SET state = 'CANCELLED',
           version = version + 1,
           updated_at = $1
       WHERE id = $2
       RETURNING version`,
      [now, previewId]
    );

    return {
      status: 'OK',
      resourceId: preview.id,
      version: Number(updateRes.rows[0].version),
    };
  }

  /**
   * Obtiene los detalles de una vista previa de escaneo.
   */
  async getScanPreview(
    actorId: string,
    schoolId: string,
    previewId: string
  ): Promise<ScanPreview> {
    await this.assertGateScanner(actorId, schoolId);

    const prevRes = await this.pool.query(
      `SELECT sp.*, stu.code as student_code, stu.given_names, stu.family_names,
              sec.name as section_name, g.name as grade_name
       FROM app.scan_previews sp
       JOIN app.students stu ON stu.id = sp.student_id
       LEFT JOIN app.gate_expected ge ON ge.gate_day_id = sp.target_id AND ge.student_id = sp.student_id
       LEFT JOIN app.sections sec ON sec.id = ge.section_id
       LEFT JOIN app.grades g ON g.id = sec.grade_id
       WHERE sp.id = $1 AND sp.school_id = $2`,
      [previewId, schoolId]
    );

    if (prevRes.rows.length === 0) {
      throw new NotFoundError('Vista previa no encontrada');
    }

    const row = prevRes.rows[0];
    let photoUrl: string | null = null;
    try {
      const signedPhoto = await this.studentService.getSignedPhotoUrl(
        actorId,
        schoolId,
        row.student_id,
        { ttlSeconds: 60, isThumbnail: true }
      );
      photoUrl = signedPhoto.thumbnailUrl || signedPhoto.url;
    } catch {
      photoUrl = null;
    }

    return {
      id: row.id,
      context: row.context,
      targetId: row.target_id,
      student: {
        id: row.student_id,
        code: row.student_code,
        displayName: `${row.family_names}, ${row.given_names}`,
        sectionLabel: `${row.grade_name || ''} "${row.section_name || ''}"`.trim(),
        photoUrl,
      },
      observedAt: new Date(row.observed_at).toISOString(),
      expiresAt: new Date(row.expires_at).toISOString(),
      punctualityMode: row.punctuality_mode,
      suggestedPunctuality: row.suggested_punctuality,
      version: Number(row.version),
    };
  }

  /**
   * Busca estudiantes dentro del padrón esperado del turno lectivo de la jornada (RF-GAT-05).
   * Valida contexto activo y pertenencia del operador, filtrando por búsqueda de texto opcional.
   */
  async searchExpectedStudents(
    actorId: string,
    schoolId: string,
    scanContextId: string,
    query?: { search?: string; limit?: number }
  ): Promise<
    Array<{
      studentId: string;
      code: string;
      displayName: string;
      sectionLabel: string;
      hasEntry: boolean;
    }>
  > {
    await this.assertGateScanner(actorId, schoolId);

    const ctxRes = await this.pool.query(
      `SELECT sc.*, gd.state as gate_day_state, gd.shift_id
       FROM app.scan_contexts sc
       JOIN app.gate_days gd ON gd.id = sc.gate_day_id
       WHERE sc.id = $1 AND sc.school_id = $2`,
      [scanContextId, schoolId]
    );

    if (ctxRes.rows.length === 0) {
      throw new NotFoundError('Contexto de escaneo no encontrado');
    }

    const scanContext = ctxRes.rows[0];
    if (scanContext.actor_id !== actorId) {
      throw new ForbiddenError('El contexto de escaneo pertenece a otro operador');
    }
    if (!scanContext.active) {
      throw new ValidationError('El contexto de escaneo ya no se encuentra activo');
    }

    const limit = Math.min(Math.max(query?.limit || 50, 1), 200);
    const params: any[] = [scanContext.gate_day_id, schoolId];
    let whereClause = '';

    if (query?.search && query.search.trim().length > 0) {
      params.push(`%${query.search.trim()}%`);
      const sIdx = params.length;
      whereClause = `AND (stu.code ILIKE $${sIdx} OR stu.given_names ILIKE $${sIdx} OR stu.family_names ILIKE $${sIdx} OR (stu.document_number IS NOT NULL AND stu.document_number ILIKE $${sIdx}))`;
    }

    params.push(limit);

    const res = await this.pool.query(
      `SELECT ge.student_id, stu.code as student_code, stu.given_names, stu.family_names,
              sec.name as section_name, g.name as grade_name,
              EXISTS (
                SELECT 1 FROM app.gate_entries e
                WHERE e.gate_day_id = ge.gate_day_id
                  AND e.student_id = ge.student_id
                  AND e.status = 'ACTIVE'
              ) as has_entry
       FROM app.gate_expected ge
       JOIN app.students stu ON stu.id = ge.student_id
       JOIN app.sections sec ON sec.id = ge.section_id
       JOIN app.grades g ON g.id = sec.grade_id
       WHERE ge.gate_day_id = $1 AND ge.school_id = $2 ${whereClause}
       ORDER BY stu.family_names ASC, stu.given_names ASC
       LIMIT $${params.length}`,
      params
    );

    return res.rows.map((r) => ({
      studentId: r.student_id,
      code: r.student_code,
      displayName: `${r.family_names}, ${r.given_names}`,
      sectionLabel: `${r.grade_name || ''} "${r.section_name || ''}"`.trim(),
      hasEntry: Boolean(r.has_entry),
    }));
  }

  /**
   * Genera una vista previa manual controlada de escaneo para un estudiante sin carnet (RF-GAT-05).
   * Requiere verificación explícita de identidad (identityVerified: true) y motivo obligatorio.
   * Valida pertenencia al turno, congelando la ficha con foto y TTL de 30s.
   */
  async previewManual(
    actorId: string,
    schoolId: string,
    input: ManualPreviewInput
  ): Promise<ScanPreview> {
    const validated = ManualPreviewInputSchema.parse(input);
    const now = this.clock.now();
    const previewId = randomUUID();
    const expiresAt = new Date(now.getTime() + 30 * 1000);

    let gateDayId = '';
    let studentRow: any;
    let suggestedPunctuality: 'ON_TIME' | 'LATE' | 'UNDETERMINED' = 'UNDETERMINED';
    let punctualityMode: 'AT_ARRIVAL' | 'ROLL_CALL' = 'AT_ARRIVAL';

    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(`SELECT pg_advisory_xact_lock_shared(hashtextextended($1,0))`, [`structure:${schoolId}`]);
      await this.assertGateChannelEnabled(schoolId, client);
      const scope = await this.resolveGateScope(actorId, schoolId, client);

      const { scanContext, gateDay } = await this.lockGateScanContext(client, schoolId, validated.scanContextId);
      if (scanContext.context !== 'GATE') {
        throw new ValidationError('El contexto seleccionado no corresponde a control de puerta');
      }
      if (scanContext.actor_id !== actorId) {
        throw new ForbiddenError('El contexto de escaneo pertenece a otro operador');
      }
      this.assertScopeAllows(scope, {
        gatePointId: scanContext.gate_point_id,
        shiftId: gateDay.shift_id,
      });
      if (!scanContext.active) {
        throw new ValidationError('El contexto de escaneo ya no se encuentra activo');
      }
      await this.assertGateDayAcceptsNewReads(client, gateDay);

      gateDayId = scanContext.gate_day_id;

      // 2. Expiración atómica y bloqueo antisustitución de fichas PENDING (TC-GAT-05-N)
      await client.query(
        `UPDATE app.scan_previews
         SET state = 'EXPIRED',
             updated_at = $1
         WHERE scan_context_id = $2
           AND state = 'PENDING'
           AND expires_at <= $1`,
        [now, validated.scanContextId]
      );

      const pendingRes = await client.query(
        `SELECT id, student_id, expires_at
         FROM app.scan_previews
         WHERE scan_context_id = $1 AND state = 'PENDING'`,
        [validated.scanContextId]
      );

      if (pendingRes.rows.length > 0) {
        throw new ConflictError(
          'Existe una ficha de vista previa pendiente de confirmación en este contexto',
          'PENDING_SCAN_PREVIEW'
        );
      }

      // 3. Validar existencia y estado del estudiante
      const stuRes = await client.query(
        `SELECT id, code, given_names, family_names, status
         FROM app.students
         WHERE id = $1 AND school_id = $2`,
        [validated.studentId, schoolId]
      );

      if (stuRes.rows.length === 0) {
        throw new NotFoundError('Estudiante no encontrado en la institución');
      }
      if (stuRes.rows[0].status !== 'ACTIVE') {
        throw new ConflictError('El estudiante no se encuentra en estado activo');
      }

      // 4. Validar pertenencia del estudiante al turno escolar de esta jornada (WRONG_SHIFT)
      const expRes = await client.query(
        `SELECT ge.student_id, ge.section_id, ge.exempt, ge.exemption_reason,
                stu.code as student_code, stu.given_names, stu.family_names,
                sec.name as section_name, g.name as grade_name
         FROM app.gate_expected ge
         JOIN app.students stu ON stu.id = ge.student_id
         JOIN app.sections sec ON sec.id = ge.section_id
         JOIN app.grades g ON g.id = sec.grade_id
         WHERE ge.gate_day_id = $1 AND ge.student_id = $2`,
        [gateDayId, validated.studentId]
      );

      if (expRes.rows.length === 0) {
        throw new ConflictError(
          'El estudiante no pertenece al turno o sección de esta jornada de puerta',
          'WRONG_SHIFT'
        );
      }

      studentRow = expRes.rows[0];

      // 5. Validar unicidad (rechazar si ya tiene un ingreso confirmado activo en la jornada)
      const dupRes = await client.query(
        `SELECT id FROM app.gate_entries
         WHERE gate_day_id = $1 AND student_id = $2 AND status = 'ACTIVE'`,
        [gateDayId, validated.studentId]
      );

      if (dupRes.rows.length > 0) {
        throw new ConflictError(
          'El estudiante ya cuenta con un ingreso confirmado en esta jornada',
          'ALREADY_REGISTERED'
        );
      }

      // 6. Evaluación de puntualidad sugerida según horario versionado
      if (gateDay.schedule_version_id) {
        const schRes = await client.query(
          `SELECT late_from, punctuality_mode FROM app.schedules WHERE id = $1`,
          [gateDay.schedule_version_id]
        );
        if (schRes.rows.length > 0) {
          punctualityMode = schRes.rows[0].punctuality_mode;
          const lateFrom = String(schRes.rows[0].late_from);
          const localTimeStr = new Intl.DateTimeFormat('en-GB', {
            timeZone: 'America/Lima',
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit',
            hour12: false,
          }).format(now);

          suggestedPunctuality = localTimeStr < lateFrom ? 'ON_TIME' : 'LATE';
        }
      }

      // 7. Persistir preview manual con TTL estricto de 30 segundos dentro del bloqueo
      await client.query(
        `INSERT INTO app.scan_previews (
           id, school_id, scan_context_id, context, target_id,
           student_id, credential_id, credential_version, method, manual_reason,
           observed_at, expires_at, punctuality_mode, suggested_punctuality,
           state, version, created_at, updated_at
         ) VALUES (
           $1, $2, $3, 'GATE', $4,
           $5, NULL, NULL, 'MANUAL', $6,
           $7, $8, $9, $10,
           'PENDING', 1, $7, $7
         )`,
        [
          previewId,
          schoolId,
          validated.scanContextId,
          gateDayId,
          studentRow.student_id,
          validated.reason.trim(),
          now,
          expiresAt,
          punctualityMode,
          suggestedPunctuality,
        ]
      );

      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }

    // 8. Resolver foto firmada fuera del bloqueo
    let photoUrl: string | null = null;
    try {
      const signedPhoto = await this.studentService.getSignedPhotoUrl(
        actorId,
        schoolId,
        studentRow.student_id,
        { ttlSeconds: 60, isThumbnail: true }
      );
      photoUrl = signedPhoto.thumbnailUrl || signedPhoto.url;
    } catch {
      photoUrl = null;
    }

    return {
      id: previewId,
      context: 'GATE',
      targetId: gateDayId,
      student: {
        id: studentRow.student_id,
        code: studentRow.student_code,
        displayName: `${studentRow.family_names}, ${studentRow.given_names}`,
        sectionLabel: `${studentRow.grade_name || ''} "${studentRow.section_name || ''}"`.trim(),
        photoUrl,
      },
      observedAt: now.toISOString(),
      expiresAt: expiresAt.toISOString(),
      punctualityMode,
      suggestedPunctuality,
      version: 1,
    };
  }

  /**
   * Mapea una fila de app.gate_entries a AttendanceRecord (docs/13).
   */
  private mapGateEntryRow(row: any, schoolDay?: any): AttendanceRecord {
    const sDay = schoolDay || row.school_day;
    const schoolDayStr = typeof sDay === 'string'
      ? sDay.slice(0, 10)
      : sDay
      ? new Date(sDay).toISOString().slice(0, 10)
      : '';

    return {
      id: row.id,
      context: 'GATE',
      studentId: row.student_id,
      schoolDay: schoolDayStr,
      state: row.status === 'INVALIDATED' ? 'INVALIDATED' : 'ENTRY',
      punctuality: row.punctuality,
      justification: row.justification || 'NONE',
      recordedAt: row.recorded_at ? new Date(row.recorded_at).toISOString() : null,
      effectiveArrivalAt: row.effective_arrival_at ? new Date(row.effective_arrival_at).toISOString() : null,
      timeSource: row.time_source || 'SERVER_OBSERVED',
      version: Number(row.version),
    };
  }

  /**
   * Confirma atómicamente un ingreso ordinario por puerta (RF-GAT-04, T-GAT-04).
   * Revalida permiso, estado de jornada, matrícula, credencial QR activa y TTL de 30s.
   * Persiste en gate_entries, consume el preview, emite evento outbox e implementa idempotencia total.
   */
  async confirmGate(
    actorId: string,
    schoolId: string,
    input: GateConfirmInput,
    options?: { idempotencyKey?: string; correlationId?: string }
  ): Promise<AttendanceRecord> {
    const validated = GateConfirmInputSchema.parse(input);
    const requestHash = createHash('sha256')
      .update(JSON.stringify({ schoolId, previewId: validated.previewId }))
      .digest('hex');

    // Lock school, idempotency key, gate day, then preview.
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(`SELECT pg_advisory_xact_lock_shared(hashtextextended($1,0))`, [`structure:${schoolId}`]);
      await this.assertGateChannelEnabled(schoolId, client);
      const scope = await this.resolveGateScope(actorId, schoolId, client);

      // 1. Idempotencia serializada dentro de la misma transacción del commit
      if (options?.idempotencyKey) {
        await client.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`, [
          `confirmGate:${actorId}:${options.idempotencyKey}`,
        ]);
        const idemRes = await client.query(
          `SELECT response_body, request_hash
           FROM app.idempotency_records
           WHERE actor_id = $1 AND operation_name = 'confirmGate' AND idempotency_key = $2
           FOR UPDATE`,
          [actorId, options.idempotencyKey]
        );
        if (idemRes.rows.length > 0) {
          if (idemRes.rows[0].request_hash !== requestHash) {
            throw new IdempotencyMismatchError();
          }
          const cached = (typeof idemRes.rows[0].response_body === 'string'
            ? JSON.parse(idemRes.rows[0].response_body)
            : idemRes.rows[0].response_body) as AttendanceRecord;
          await client.query('COMMIT');
          return cached;
        }
      }

      const gateDay = await this.lockGateDay(client, schoolId, validated.previewId, 'preview');
      if (!gateDay) throw new NotFoundError('Vista previa de escaneo no encontrada');

      const prevRes = await client.query(
        `SELECT sp.*, sc.actor_id as context_actor_id, sc.gate_point_id, sc.active as context_active
         FROM app.scan_previews sp
         JOIN app.scan_contexts sc ON sc.id = sp.scan_context_id AND sc.school_id = sp.school_id
         WHERE sp.id = $1 AND sp.school_id = $2 AND sp.target_id = $3 AND sc.gate_day_id = $3
         FOR UPDATE OF sp`,
        [validated.previewId, schoolId, gateDay.id]
      );

      if (prevRes.rows.length === 0) {
        throw new NotFoundError('Vista previa de escaneo no encontrada');
      }

      const preview = prevRes.rows[0];
      this.assertScopeAllows(scope, {
        gatePointId: preview.gate_point_id,
        shiftId: gateDay.shift_id,
      });

      // Rechazar si no es de contexto GATE
      if (preview.context !== 'GATE') {
        throw new ValidationError('La confirmación de puerta no acepta vistas previas de aula');
      }

      // Validar propiedad del contexto
      if (preview.context_actor_id !== actorId) {
        throw new ForbiddenError('El contexto de escaneo pertenece a otro operador');
      }

      // Reconcile a prior success after authenticating the same operator and scope.
      if (preview.state === 'CONSUMED') {
        const entryRes = await client.query(
          `SELECT * FROM app.gate_entries
           WHERE school_id = $1 AND gate_day_id = $2 AND (scan_preview_id = $3 OR id = $4)`,
          [schoolId, gateDay.id, preview.id, preview.result_id]
        );
        if (!entryRes.rows[0]) throw new ConflictError('No se encontró el ingreso confirmado de la ficha');
        const rec = this.mapGateEntryRow(entryRes.rows[0], gateDay.school_day);
        await client.query('COMMIT');
        return rec;
      }

      // Validar si el contexto sigue activo
      if (!preview.context_active) {
        throw new ValidationError('El contexto de escaneo ya no se encuentra activo');
      }

      const observedAt = new Date(preview.observed_at);
      if ((gateDay.state !== 'OPEN' && gateDay.state !== 'CLOSING') ||
          (gateDay.cutoff_at && observedAt >= gateDay.cutoff_at)) {
        throw new ConflictError(
          'La jornada escolar ya no acepta esta confirmación',
          'SESSION_CLOSED'
        );
      }
      await this.assertGateRosterYear(client, gateDay);

      // Si el preview ya fue cancelado
      if (preview.state === 'CANCELLED') {
        throw new ConflictError(
          'La vista previa fue cancelada y no puede ser confirmada',
          'CONFLICT'
        );
      }

      // Validar TTL estricto (30s)
      const now = this.clock.now();
      const expiresAt = new Date(preview.expires_at);

      if (now.getTime() >= expiresAt.getTime() || preview.state === 'EXPIRED') {
        await client.query(
          `UPDATE app.scan_previews SET state = 'EXPIRED', updated_at = $1 WHERE id = $2`,
          [now, preview.id]
        );
        throw new PreviewExpiredError();
      }

      // Revalidar vigencia de credencial QR activa
      if (preview.credential_id) {
        const credRes = await client.query(
          `SELECT status FROM app.student_qr_credentials WHERE id = $1`,
          [preview.credential_id]
        );
        if (credRes.rows.length === 0 || credRes.rows[0].status !== 'ACTIVE') {
          throw new ConflictError(
            'La credencial QR fue revocada o no se encuentra activa',
            'QR_REVOKED'
          );
        }
      }

      // Revalidar pertenencia al turno / padrón esperado
      const expRes = await client.query(
        `SELECT 1 FROM app.gate_expected WHERE gate_day_id = $1 AND student_id = $2`,
        [preview.target_id, preview.student_id]
      );
      if (expRes.rows.length === 0) {
        throw new ConflictError(
          'El estudiante no pertenece al turno de esta jornada',
          'WRONG_SHIFT'
        );
      }

      // Revalidar unicidad (máximo un ingreso ordinario activo por estudiante en la jornada)
      const dupRes = await client.query(
        `SELECT id FROM app.gate_entries 
         WHERE gate_day_id = $1 AND student_id = $2 AND status = 'ACTIVE'`,
        [preview.target_id, preview.student_id]
      );
      if (dupRes.rows.length > 0) {
        throw new ConflictError(
          'El estudiante ya cuenta con un ingreso confirmado en esta jornada',
          'ALREADY_REGISTERED'
        );
      }

      // 3. Insertar registro de ingreso definitivo
      const entryId = randomUUID();
      const punctuality = preview.suggested_punctuality || 'UNDETERMINED';

      await client.query(
        `INSERT INTO app.gate_entries (
           id, school_id, gate_day_id, gate_point_id, scan_context_id, scan_preview_id,
           student_id, credential_id, observed_at, recorded_at, effective_arrival_at,
           time_source, punctuality, justification, method, actor_id, status, version,
           created_at, updated_at
         ) VALUES (
           $1, $2, $3, $4, $5, $6,
           $7, $8, $9, $10, $9,
           'SERVER_OBSERVED', $11, 'NONE', $12, $13, 'ACTIVE', 1,
           $10, $10
         )`,
        [
          entryId,
          schoolId,
          preview.target_id,
          preview.gate_point_id,
          preview.scan_context_id,
          preview.id,
          preview.student_id,
          preview.credential_id,
          preview.observed_at,
          now,
          punctuality,
          preview.method || 'QR',
          actorId,
        ]
      );

      // 4. Marcar preview como CONSUMED
      await client.query(
        `UPDATE app.scan_previews
         SET state = 'CONSUMED',
             result_id = $1,
             version = version + 1,
             updated_at = $2
         WHERE id = $3`,
        [entryId, now, preview.id]
      );

      // 5. Emitir evento outbox GateEntryConfirmed.v1
      const schoolDayStr = gateDay.school_day;
      const correlationId = options?.correlationId || randomUUID();
      const eventId = randomUUID();

      const domainEvent: DomainEvent = {
        eventId,
        eventType: 'GateEntryConfirmed.v1',
        schemaVersion: 1,
        occurredAt: now.toISOString(),
        schoolId,
        aggregateType: 'GATE_ENTRY',
        aggregateId: entryId,
        aggregateVersion: 1,
        correlationId,
        payload: {
          studentId: preview.student_id,
          schoolDay: schoolDayStr,
          context: 'GATE',
        },
      };

      const validation = validateDomainEvent(domainEvent);
      if (!validation.valid) {
        throw new Error('Evento de dominio inválido: ' + JSON.stringify(validation.errors));
      }

      await client.query(
        `INSERT INTO app.outbox_events (
           event_id, event_type, schema_version, school_id, aggregate_type, aggregate_id, aggregate_version, correlation_id, payload, occurred_at
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
        [
          domainEvent.eventId,
          domainEvent.eventType,
          domainEvent.schemaVersion,
          domainEvent.schoolId,
          domainEvent.aggregateType,
          domainEvent.aggregateId,
          domainEvent.aggregateVersion,
          domainEvent.correlationId,
          JSON.stringify(domainEvent.payload),
          domainEvent.occurredAt,
        ]
      );

      // 6. Auditoría inmutable append-only
      await client.query(
        `INSERT INTO app.audit_events (
           school_id, actor_id, action, object_type, object_id, correlation_id, reason, details, occurred_at
         ) VALUES ($1, $2, 'GATE_ENTRY_CONFIRMED', 'GATE_ENTRY', $3, $4, 'Confirmación ordinaria de ingreso por puerta', $5, $6)`,
        [
          schoolId,
          actorId,
          entryId,
          correlationId,
          JSON.stringify({
            previewId: preview.id,
            studentId: preview.student_id,
            punctuality,
            observedAt: preview.observed_at,
          }),
          now,
        ]
      );

      const record: AttendanceRecord = {
        id: entryId,
        context: 'GATE',
        studentId: preview.student_id,
        schoolDay: schoolDayStr,
        state: 'ENTRY',
        punctuality: punctuality as any,
        justification: 'NONE',
        recordedAt: now.toISOString(),
        effectiveArrivalAt: new Date(preview.observed_at).toISOString(),
        timeSource: 'SERVER_OBSERVED',
        version: 1,
      };

      // 7. Guardar idempotencia si se proporcionó Idempotency-Key
      if (options?.idempotencyKey) {
        const expiresIdem = new Date(now.getTime() + 7 * 24 * 3600 * 1000); // 7 días
        try {
          await client.query(
            `INSERT INTO app.idempotency_records (
               actor_id, operation_name, idempotency_key, request_hash, state, http_status, resource_id, response_body, expires_at
             ) VALUES ($1, 'confirmGate', $2, $3, 'COMPLETED', 201, $4, $5, $6)`,
            [
              actorId,
              options.idempotencyKey,
              requestHash,
              entryId,
              JSON.stringify(record),
              expiresIdem,
            ]
          );
        } catch (idemErr: any) {
          if (idemErr && idemErr.code === '23505') {
            throw new IdempotencyMismatchError();
          }
          throw idemErr;
        }
      }

      await client.query('COMMIT');
      return record;
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  /**
   * Lista los ingresos registrados en puerta con filtros opcionales (RF-GAT-04).
   */
  async listGateEntries(
    actorId: string,
    schoolId: string,
    query?: { gateDayId?: string; studentId?: string; limit?: number }
  ): Promise<AttendanceRecord[]> {
    const scope = await this.resolveGateScope(actorId, schoolId);

    const conditions: string[] = ['ge.school_id = $1'];
    const params: any[] = [schoolId];

    if (query?.gateDayId) {
      const gdCheck = await this.pool.query(
        `SELECT shift_id FROM app.gate_days WHERE id = $1 AND school_id = $2`,
        [query.gateDayId, schoolId]
      );
      if (gdCheck.rows.length === 0) {
        throw new NotFoundError('Jornada de puerta no encontrada');
      }
      this.assertScopeAllows(scope, { shiftId: gdCheck.rows[0].shift_id });
      params.push(query.gateDayId);
      conditions.push(`ge.gate_day_id = $${params.length}`);
    }

    if (scope.allowedShiftIds) {
      params.push(Array.from(scope.allowedShiftIds));
      conditions.push(`gd.shift_id = ANY($${params.length}::uuid[])`);
    }
    if (scope.allowedPointIds) {
      params.push(Array.from(scope.allowedPointIds));
      conditions.push(`ge.gate_point_id = ANY($${params.length}::uuid[])`);
    }

    if (query?.studentId) {
      params.push(query.studentId);
      conditions.push(`ge.student_id = $${params.length}`);
    }

    const limit = Math.min(Math.max(query?.limit || 50, 1), 100);
    params.push(limit);

    const res = await this.pool.query(
      `SELECT ge.*, gd.school_day
       FROM app.gate_entries ge
       JOIN app.gate_days gd ON gd.id = ge.gate_day_id
       WHERE ${conditions.join(' AND ')}
       ORDER BY ge.effective_arrival_at DESC
       LIMIT $${params.length}`,
      params
    );

    return res.rows.map((r) => this.mapGateEntryRow(r, r.school_day));
  }

  /**
   * Obtiene un ingreso de puerta por su ID (RF-GAT-04).
   */
  async getGateEntry(
    actorId: string,
    schoolId: string,
    entryId: string
  ): Promise<AttendanceRecord> {
    const scope = await this.resolveGateScope(actorId, schoolId);

    const res = await this.pool.query(
      `SELECT ge.*, gd.school_day, gd.shift_id
       FROM app.gate_entries ge
       JOIN app.gate_days gd ON gd.id = ge.gate_day_id
       WHERE ge.id = $1 AND ge.school_id = $2`,
      [entryId, schoolId]
    );

    if (res.rows.length === 0) {
      throw new NotFoundError('Registro de ingreso no encontrado');
    }

    this.assertScopeAllows(scope, {
      gatePointId: res.rows[0].gate_point_id,
      shiftId: res.rows[0].shift_id,
    });

    return this.mapGateEntryRow(res.rows[0], res.rows[0].school_day);
  }

  /**
   * Cierra ordenadamente la jornada escolar de puerta (RF-GAT-06).
   * - Idempotente: si ya está cerrada, retorna el resumen consolidado sin alterar el estado.
   * - Desactiva contextos de escaneo activos para la jornada.
   * - Expira fichas de vista previa pendientes en esos contextos.
   * - Evalúa calidad operativa (NORMAL vs REQUIRES_REVIEW si hay 0 ingresos con esperados > 0 o incidente activo).
   * - Nunca deduce ni fabrica ausencias de aula.
   */
  async closeGateDay(
    actorId: string,
    schoolId: string,
    gateDayId: string
  ): Promise<GateDayClosureSummary> {
    const summary = await this.closeGateDayTransaction(schoolId, gateDayId, { kind: 'MANUAL', actorId });
    if (!summary) throw new ConflictError('No se pudo cerrar la jornada seleccionada');
    return summary;
  }

  private async closeGateDayTransaction(
    schoolId: string,
    gateDayId: string,
    origin: GateClosureOrigin
  ): Promise<GateDayClosureSummary | null> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const school = await client.query<{ gate_enabled: boolean }>(
        'SELECT gate_enabled FROM app.schools WHERE id = $1 FOR SHARE', [schoolId]
      );
      const actorId = origin.kind === 'MANUAL' ? origin.actorId : null;
      const scope = actorId ? await this.resolveGateScope(actorId, schoolId, client) : null;
      if (origin.kind === 'SCHEDULED' && origin.requestedBy) {
        await this.assertAdmin(origin.requestedBy, schoolId, client);
      }

      const gateDay = await this.lockGateDay(
        client, schoolId, gateDayId, 'day', origin.kind === 'SCHEDULED' ? 'scheduled' : 'close'
      );
      const now = this.clock.now();
      if (origin.kind === 'SCHEDULED' && (!gateDay?.cutoff_at || now < gateDay.cutoff_at ||
          (gateDay.state !== 'OPEN' && gateDay.state !== 'CLOSING'))) {
        await client.query('COMMIT');
        return null;
      }
      if (!gateDay) {
        throw new NotFoundError('Jornada de puerta no encontrada');
      }
      if (scope) this.assertScopeAllows(scope, { shiftId: gateDay.shift_id });
      const schoolDayStr = gateDay.school_day;

      // 2. Si ya está cerrada, retornar resumen existente de forma idempotente
      if (gateDay.state === 'CLOSED') {
        const countsRes = await client.query(
          `SELECT 
             (SELECT count(*)::int FROM app.gate_expected WHERE gate_day_id = $1) as total_expected,
             (SELECT count(*)::int FROM app.gate_expected WHERE gate_day_id = $1 AND exempt = TRUE) as total_exempt,
             (SELECT count(*)::int FROM app.gate_entries WHERE gate_day_id = $1 AND status = 'ACTIVE') as total_entries`,
          [gateDayId]
        );
        const exp = countsRes.rows[0].total_expected || 0;
        const ent = countsRes.rows[0].total_entries || 0;
        const exe = countsRes.rows[0].total_exempt || 0;
        const noEntry = Math.max(0, exp - ent - exe);

        await client.query('COMMIT');
        return {
          id: gateDay.id,
          schoolId: gateDay.school_id,
          schoolDay: schoolDayStr,
          shiftId: gateDay.shift_id,
          state: 'CLOSED',
          qualityStatus: gateDay.quality_status || 'NORMAL',
          totalExpected: exp,
          totalEntries: ent,
          totalNoEntry: noEntry,
          totalExempt: exe,
          closedAt: gateDay.closed_at ? new Date(gateDay.closed_at).toISOString() : new Date().toISOString(),
          closedBy: gateDay.closed_by || null,
          version: gateDay.version,
        };
      }

      let newVersion = gateDay.version + 1;
      if (origin.kind === 'SCHEDULED' && gateDay.state === 'OPEN') {
        await client.query(
          `UPDATE app.gate_days SET state = 'CLOSING', version = $1, updated_at = $2 WHERE id = $3`,
          [newVersion, now, gateDayId]
        );
        newVersion += 1;
      }
      if (gateDay.cutoff_at && now >= gateDay.cutoff_at) {
        const pending = await client.query(
          `SELECT 1 FROM app.scan_previews p
           JOIN app.scan_contexts sc ON sc.id = p.scan_context_id AND sc.school_id = p.school_id
           WHERE p.school_id = $1 AND p.target_id = $2 AND p.context = 'GATE' AND p.state = 'PENDING'
             AND sc.gate_day_id = $2 AND sc.context = 'GATE' AND sc.active
             AND p.observed_at < $3 AND p.expires_at > $4
           LIMIT 1`,
          [schoolId, gateDayId, gateDay.cutoff_at, now]
        );
        if (pending.rows[0]) {
          if (origin.kind === 'MANUAL') {
            throw new ConflictError('Aún quedan fichas por confirmar o vencer antes del cierre', 'PENDING_SCAN_PREVIEW');
          }
          await client.query('COMMIT');
          return null;
        }
      }

      // 3. Obtener conteos de padrón, exentos e ingresos
      const countsRes = await client.query(
        `SELECT 
           (SELECT count(*)::int FROM app.gate_expected WHERE gate_day_id = $1) as total_expected,
           (SELECT count(*)::int FROM app.gate_expected WHERE gate_day_id = $1 AND exempt = TRUE) as total_exempt,
           (SELECT count(*)::int FROM app.gate_entries WHERE gate_day_id = $1 AND status = 'ACTIVE') as total_entries`,
        [gateDayId]
      );
      const totalExpected = countsRes.rows[0].total_expected || 0;
      const totalExempt = countsRes.rows[0].total_exempt || 0;
      const totalEntries = countsRes.rows[0].total_entries || 0;
      const totalNoEntry = Math.max(0, totalExpected - totalEntries - totalExempt);

      // 4. Evaluar quality_status:
      // - Si hay incidentes activos en app.operational_incidents asociados a este scope o escuela -> REQUIRES_REVIEW
      // - Si totalExpected > 0 y totalEntries === 0 (caída general de registro sin ingresos) -> REQUIRES_REVIEW
      // - De lo contrario -> NORMAL
      let qualityStatus = gateDay.quality_status;

      const incidentsRes = await client.query(
        `SELECT id FROM app.operational_incidents
         WHERE school_id = $1
           AND context IN ('GATE', 'BOTH')
           AND (scope_id = $2 OR scope_id = $1)
           AND status = 'ACTIVE'`,
        [schoolId, gateDayId]
      );

      if (incidentsRes.rows.length > 0 || (totalExpected > 0 && totalEntries === 0) ||
          (origin.kind === 'SCHEDULED' && school.rows[0]?.gate_enabled === false)) {
        qualityStatus = 'REQUIRES_REVIEW';
      }

      // 5. Actualizar gate_days a CLOSED
      await client.query(
        `UPDATE app.gate_days
         SET state = 'CLOSED',
             quality_status = $1,
             closed_at = $2,
             closed_by = $3,
             version = $4,
             updated_at = $2
         WHERE id = $5`,
        [qualityStatus, now, actorId, newVersion, gateDayId]
      );

      // 6. Cerrar contextos de escaneo activos para esta jornada
      await client.query(
        `UPDATE app.scan_contexts
         SET active = FALSE,
             ended_at = $1,
             updated_at = $1
         WHERE gate_day_id = $2 AND school_id = $3 AND active = TRUE`,
        [now, gateDayId, schoolId]
      );

      // 7. Expirar fichas de vista previa pendientes en esos contextos
      await client.query(
        `UPDATE app.scan_previews
         SET state = 'EXPIRED',
             updated_at = $1
         WHERE scan_context_id IN (
           SELECT id FROM app.scan_contexts WHERE gate_day_id = $2 AND school_id = $3
         ) AND state = 'PENDING'`,
        [now, gateDayId, schoolId]
      );

      // 8. Auditar evento en app.audit_events
      await client.query(
        `INSERT INTO app.audit_events (
           school_id, actor_id, action, object_type, object_id, correlation_id, reason, details, occurred_at
         ) VALUES ($1, $2, 'GATE_DAY_CLOSED', 'GATE_DAY', $3, gen_random_uuid(), $4, $5, $6)`,
        [
          schoolId,
          actorId,
          gateDayId,
          origin.kind === 'SCHEDULED' ? 'Cierre automático por horario de puerta' : 'Cierre ordenado de jornada escolar de puerta',
          JSON.stringify({
            totalExpected,
            totalEntries,
            totalExempt,
            totalNoEntry,
            qualityStatus,
            origin: origin.kind,
            ...(origin.kind === 'SCHEDULED' && { cutoffAt: gateDay.cutoff_at, runId: origin.runId }),
          }),
          now,
        ]
      );

      await client.query('COMMIT');

      return {
        id: gateDayId,
        schoolId,
        schoolDay: schoolDayStr,
        shiftId: gateDay.shift_id,
        state: 'CLOSED',
        qualityStatus,
        totalExpected,
        totalEntries,
        totalNoEntry,
        totalExempt,
        closedAt: now.toISOString(),
        closedBy: actorId,
        version: newVersion,
      };
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  /**
   * Obtiene la nómina de estudiantes esperados en una jornada de puerta con su estado de ingreso consolidado (RF-GAT-06).
   * Estados calculados:
   * - ENTRY: Si el estudiante cuenta con un ingreso confirmado activo.
   * - EXEMPT: Si el estudiante tiene exención aprobada y vigente.
   * - NO_ENTRY: Si no se registró ingreso (NUNCA genera falta automática en aula).
   */
  async getGateExpectedWithStatus(
    actorId: string,
    schoolId: string,
    gateDayId: string
  ): Promise<GateRosterStatusItem[]> {
    const scope = await this.resolveGateScope(actorId, schoolId);

    const gdRes = await this.pool.query(
      `SELECT shift_id FROM app.gate_days WHERE id = $1 AND school_id = $2`,
      [gateDayId, schoolId]
    );
    if (gdRes.rows.length === 0) {
      throw new NotFoundError('Jornada de puerta no encontrada');
    }
    this.assertScopeAllows(scope, { shiftId: gdRes.rows[0].shift_id });

    const res = await this.pool.query(
      `SELECT 
         ge.student_id,
         ge.exempt,
         ge.exemption_reason,
         stu.code as student_code,
         stu.given_names,
         stu.family_names,
         sec.name as section_name,
         g.name as grade_name,
         entry.id as entry_id,
         entry.punctuality as entry_punctuality,
         entry.method as entry_method,
         entry.effective_arrival_at as entry_arrival_at
       FROM app.gate_expected ge
       JOIN app.students stu ON stu.id = ge.student_id
       JOIN app.sections sec ON sec.id = ge.section_id
       JOIN app.grades g ON g.id = sec.grade_id
       LEFT JOIN LATERAL (
         SELECT id, punctuality, method, effective_arrival_at
         FROM app.gate_entries
         WHERE gate_day_id = ge.gate_day_id 
           AND student_id = ge.student_id 
           AND status = 'ACTIVE'
         ORDER BY effective_arrival_at DESC
         LIMIT 1
       ) entry ON TRUE
       WHERE ge.gate_day_id = $1 AND ge.school_id = $2
       ORDER BY stu.family_names ASC, stu.given_names ASC`,
      [gateDayId, schoolId]
    );

    return res.rows.map((r) => {
      let status: 'ENTRY' | 'NO_ENTRY' | 'EXEMPT';
      let punctuality: 'ON_TIME' | 'LATE' | 'UNDETERMINED' | null = null;
      let method: 'QR' | 'MANUAL' | 'EXCEPTIONAL' | 'CONTINGENCY' | null = null;
      let arrivalTime: string | null = null;

      if (r.entry_id) {
        status = 'ENTRY';
        punctuality = r.entry_punctuality;
        method = r.entry_method;
        arrivalTime = r.entry_arrival_at ? new Date(r.entry_arrival_at).toISOString() : null;
      } else if (r.exempt) {
        status = 'EXEMPT';
      } else {
        status = 'NO_ENTRY';
      }

      return {
        studentId: r.student_id,
        code: r.student_code,
        displayName: `${r.family_names}, ${r.given_names}`,
        sectionLabel: `${r.grade_name || ''} "${r.section_name || ''}"`.trim(),
        status,
        punctuality,
        method,
        arrivalTime,
        exempt: Boolean(r.exempt),
        exemptionReason: r.exemption_reason || null,
      };
    });
  }

  /**
   * Registra un incidente operativo que puede afectar la calidad de asistencia (RF-GAT-06, RF-OPS-09).
   */
  async createIncident(
    actorId: string,
    schoolId: string,
    input: IncidentInput
  ): Promise<{ id: string; context: string; scopeId: string; status: string; reason: string }> {
    const validated = IncidentInputSchema.parse(input);
    await this.assertGateScanner(actorId, schoolId);

    const now = this.clock.now();
    const incidentId = randomUUID();

    await this.pool.query(
      `INSERT INTO app.operational_incidents (
         id, school_id, context, scope_id, kind, started_at, reason, created_by, status, version, created_at, updated_at
       ) VALUES ($1, $2, $3, $4, 'SYSTEM_OUTAGE', $5, $6, $7, 'ACTIVE', 1, $8, $8)`,
      [
        incidentId,
        schoolId,
        validated.context,
        validated.scopeId,
        new Date(validated.startedAt),
        validated.reason.trim(),
        actorId,
        now,
      ]
    );

    await this.pool.query(
      `INSERT INTO app.audit_events (
         school_id, actor_id, action, object_type, object_id, correlation_id, reason, details, occurred_at
       ) VALUES ($1, $2, 'OPERATIONAL_INCIDENT_CREATED', 'INCIDENT', $3, gen_random_uuid(), $4, $5, $6)`,
      [
        schoolId,
        actorId,
        incidentId,
        validated.reason.trim(),
        JSON.stringify(validated),
        now,
      ]
    );

    return {
      id: incidentId,
      context: validated.context,
      scopeId: validated.scopeId,
      status: 'ACTIVE',
      reason: validated.reason.trim(),
    };
  }

  /**
   * Runs a bounded pass from the server worker. Each day is claimed and rechecked in its own transaction.
   */
  async closeDueGateDays(options: { schoolIds?: string[]; requestedBy?: string; runId?: string } = {}) {
    const runId = options.runId ?? randomUUID();
    const { rows } = await this.pool.query<{ id: string; school_id: string }>(
      `SELECT gd.id, gd.school_id
       FROM app.gate_days gd
       ${pinnedGateScheduleSql}
       WHERE gd.state IN ('OPEN', 'CLOSING') AND (${gateCutoffSql}) <= $1
         AND ($2::uuid[] IS NULL OR gd.school_id = ANY($2::uuid[]))
       ORDER BY (${gateCutoffSql}), gd.id LIMIT 100`,
      [this.clock.now(), options.schoolIds ?? null]
    );

    let closed = 0;
    for (const day of rows) {
      const summary = await this.closeGateDayTransaction(day.school_id, day.id, {
        kind: 'SCHEDULED', runId, requestedBy: options.requestedBy,
      });
      if (summary) closed += 1;
    }
    return { total: rows.length, closed };
  }

  /**
   * Ejecuta un trabajo interno por lotes con soporte de allowlist y permisos (RF-OPS-05, RF-GAT-06).
   */
  async runInternalJob(
    actorId: string,
    jobName: string,
    options?: { schoolId?: string }
  ): Promise<Job> {
    let allowedSchoolIds: string[];
    if (options?.schoolId) {
      await this.assertAdmin(actorId, options.schoolId);
      allowedSchoolIds = [options.schoolId];
    } else {
      const today = this.clock.todaySchoolDay();
      const adminRes = await this.pool.query<{ school_id: string }>(
        `SELECT DISTINCT r.school_id FROM app.account_roles r
         JOIN app.accounts a ON a.id = r.account_id AND a.active = TRUE
         WHERE r.account_id = $1 AND r.role = 'ADMIN' AND r.valid_from <= $2 AND (r.valid_to IS NULL OR r.valid_to >= $2)`,
        [actorId, today]
      );
      if (adminRes.rows.length === 0) {
        throw new ForbiddenError(
          'Acción restringida: solo un administrador vigente puede ejecutar trabajos internos'
        );
      }
      allowedSchoolIds = adminRes.rows.map(({ school_id }) => school_id);
    }

    const ALLOWED_INTERNAL_JOBS = ['gate-closure', 'sync-outbox', 'class-pending-check'];
    if (!ALLOWED_INTERNAL_JOBS.includes(jobName)) {
      throw new NotFoundError(`Trabajo interno '${jobName}' no reconocido en el allowlist del sistema`);
    }

    const now = this.clock.now();
    const jobId = randomUUID();

    // Registrar inicio del job en app.job_runs
    await this.pool.query(
      `INSERT INTO app.job_runs (
         id, school_id, job_name, kind, state, processed, total, started_at, version, created_at, updated_at
       ) VALUES ($1, $2, $3, $4, 'RUNNING', 0, 0, $5, 1, $5, $5)`,
      [
        jobId,
        options?.schoolId || null,
        jobName,
        jobName,
        now,
      ]
    );

    let processed = 0;
    let total = 0;

    if (jobName === 'gate-closure') {
      try {
        const result = await this.closeDueGateDays({ schoolIds: allowedSchoolIds, requestedBy: actorId, runId: jobId });
        total = result.total;
        processed = result.closed;
      } catch (error) {
        await this.pool.query(
          `UPDATE app.job_runs SET state = 'FAILED', completed_at = $1, updated_at = $1, version = version + 1 WHERE id = $2`,
          [this.clock.now(), jobId]
        ).catch(() => undefined);
        throw error;
      }
    } else if (jobName === 'class-pending-check') {
      const today = this.clock.todaySchoolDay();
      const csQuery = options?.schoolId
        ? `SELECT id, school_id, section_id, school_day, state, quality_status, version
           FROM app.class_sessions
           WHERE school_id = $1 AND school_day < $2 AND state IN ('PLANNED', 'OPEN')`
        : `SELECT id, school_id, section_id, school_day, state, quality_status, version
           FROM app.class_sessions
           WHERE school_day < $1 AND state IN ('PLANNED', 'OPEN')`;
      const csParams = options?.schoolId ? [options.schoolId, today] : [today];
      const csList = await this.pool.query(csQuery, csParams);
      total = csList.rows.length;
      for (const row of csList.rows) {
        if (row.quality_status !== 'REQUIRES_REVIEW') {
          await this.pool.query(
            `UPDATE app.class_sessions
             SET quality_status = 'REQUIRES_REVIEW', version = version + 1, updated_at = $1
             WHERE id = $2`,
            [now, row.id]
          );
        }
        processed++;
      }
    }

    const completedAt = this.clock.now();
    await this.pool.query(
      `UPDATE app.job_runs
       SET state = 'SUCCEEDED',
           processed = $1,
           total = $2,
           completed_at = $3,
           updated_at = $3,
           version = version + 1
       WHERE id = $4`,
      [processed, total, completedAt, jobId]
    );

    return {
      id: jobId,
      kind: jobName,
      status: 'SUCCEEDED',
      processed,
      total,
      version: 2,
    };
  }

  /**
   * Consulta los interruptores institucionales independientes de Puerta y Aula (DEC-20 / ADR-17).
   */
  async getAttendanceChannels(
    actorId: string,
    schoolId: string
  ): Promise<AttendanceChannelSettings> {
    await this.assertGateScanner(actorId, schoolId);
    const res = await this.pool.query(
      `SELECT gate_enabled, class_enabled, version FROM app.schools WHERE id = $1`,
      [schoolId]
    );
    if (res.rows.length === 0) {
      throw new NotFoundError('Institución no encontrada');
    }
    const row = res.rows[0];
    return {
      gateEnabled: row.gate_enabled !== false,
      classEnabled: row.class_enabled !== false,
      version: Number(row.version || 1),
    };
  }

  /**
   * Actualiza de forma independiente los canales institucionales de Puerta y Aula (DEC-20 / ADR-17).
   * Restringido a ADMIN vigente; no elimina ni altera datos históricos.
   */
  async updateAttendanceChannels(
    actorId: string,
    schoolId: string,
    input: { gateEnabled?: boolean; classEnabled?: boolean; expectedVersion?: number; reason?: string }
  ): Promise<AttendanceChannelSettings> {
    await this.assertAdmin(actorId, schoolId);

    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await this.assertAdmin(actorId, schoolId, client);

      const schoolRes = await client.query(
        `SELECT id, gate_enabled, class_enabled, version
         FROM app.schools
         WHERE id = $1
         FOR UPDATE`,
        [schoolId]
      );
      if (schoolRes.rows.length === 0) {
        throw new NotFoundError('Institución no encontrada');
      }

      const current = schoolRes.rows[0];
      const currentVersion = Number(current.version || 1);
      if (input.expectedVersion !== undefined && currentVersion !== input.expectedVersion) {
        throw new OptimisticLockError();
      }

      const nextGateEnabled =
        input.gateEnabled !== undefined ? Boolean(input.gateEnabled) : current.gate_enabled !== false;
      const nextClassEnabled =
        input.classEnabled !== undefined ? Boolean(input.classEnabled) : current.class_enabled !== false;

      if (!nextGateEnabled && !nextClassEnabled) {
        throw new ValidationError(
          'Al menos uno de los módulos operativos (Puerta o Aula) debe permanecer habilitado en la institución.'
        );
      }

      const now = this.clock.now();
      const nextVersion = currentVersion + 1;

      await client.query(
        `UPDATE app.schools
         SET gate_enabled = $1,
             class_enabled = $2,
             version = $3,
             updated_at = $4
         WHERE id = $5`,
        [nextGateEnabled, nextClassEnabled, nextVersion, now, schoolId]
      );

      // Si se desactiva Puerta, cerrar contextos activos de escaneo de Puerta y expirar fichas pendientes
      if (!nextGateEnabled && current.gate_enabled !== false) {
        await client.query(
          `UPDATE app.scan_previews
           SET state = 'EXPIRED',
               updated_at = $1
           WHERE school_id = $2 AND context = 'GATE' AND state = 'PENDING'`,
          [now, schoolId]
        );
        await client.query(
          `UPDATE app.scan_contexts
           SET active = FALSE,
               ended_at = $1,
               updated_at = $1
           WHERE school_id = $2 AND context = 'GATE' AND active = TRUE`,
          [now, schoolId]
        );
      }

      // DEC-20: si se desactiva Aula, cerrar contextos activos de escaneo de Aula y expirar fichas pendientes (preservando historial)
      if (!nextClassEnabled && current.class_enabled !== false) {
        await client.query(
          `UPDATE app.scan_previews
           SET state = 'EXPIRED',
               updated_at = $1
           WHERE school_id = $2 AND context = 'CLASS' AND state = 'PENDING'`,
          [now, schoolId]
        );
        await client.query(
          `UPDATE app.scan_contexts
           SET active = FALSE,
               ended_at = $1,
               updated_at = $1
           WHERE school_id = $2 AND context = 'CLASS' AND active = TRUE`,
          [now, schoolId]
        );
      }

      await client.query(
        `INSERT INTO app.audit_events (
           school_id, actor_id, action, object_type, object_id, correlation_id, reason, details, occurred_at
         ) VALUES ($1, $2, 'ATTENDANCE_CHANNELS_UPDATED', 'SCHOOL', $3, $4, $5, $6, $7)`,
        [
          schoolId,
          actorId,
          schoolId,
          randomUUID(),
          input.reason?.trim() || 'Actualización de módulos independientes de asistencia (DEC-20)',
          JSON.stringify({
            previousGateEnabled: current.gate_enabled !== false,
            previousClassEnabled: current.class_enabled !== false,
            gateEnabled: nextGateEnabled,
            classEnabled: nextClassEnabled,
            version: nextVersion,
          }),
          now,
        ]
      );

      await client.query('COMMIT');
      return {
        gateEnabled: nextGateEnabled,
        classEnabled: nextClassEnabled,
        version: nextVersion,
      };
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  /**
   * Indica si el estudiante cuenta con una fotografía activa almacenada de forma privada.
   */
  async hasActiveStudentPhoto(schoolId: string, studentId: string): Promise<boolean> {
    const res = await this.pool.query(
      `SELECT 1 FROM app.student_photos
       WHERE school_id = $1 AND student_id = $2 AND status = 'ACTIVE'
       LIMIT 1`,
      [schoolId, studentId]
    );
    return res.rows.length > 0;
  }

  /**
   * Devuelve los bytes saneados (sin EXIF) de la fotografía oficial únicamente cuando
   * existe una vista previa PENDING no vencida perteneciente al mismo operador en un contexto activo de puerta.
   */
  async getActivePreviewPrivatePhoto(
    actorId: string,
    schoolId: string,
    previewId: string
  ): Promise<{ buffer: Buffer; mimeType: string }> {
    await this.assertGateScanner(actorId, schoolId);

    const res = await this.pool.query(
      `SELECT sp.id, sp.student_id, sp.state, sp.expires_at, sp.context,
              sc.actor_id AS context_actor_id, sc.active AS context_active,
              ph.mime_type, ph.image_data, ph.thumbnail_data
       FROM app.scan_previews sp
       JOIN app.scan_contexts sc ON sc.id = sp.scan_context_id
       LEFT JOIN app.student_photos ph
         ON ph.school_id = sp.school_id AND ph.student_id = sp.student_id AND ph.status = 'ACTIVE'
       WHERE sp.id = $1 AND sp.school_id = $2`,
      [previewId, schoolId]
    );

    if (res.rows.length === 0) {
      throw new NotFoundError('Vista previa de escaneo no encontrada');
    }

    const row = res.rows[0];
    if (row.context !== 'GATE') {
      throw new NotFoundError('Vista previa no corresponde a control de puerta');
    }
    if (row.context_actor_id !== actorId) {
      throw new ForbiddenError('La vista previa pertenece a otro operador');
    }

    const now = this.clock.now();
    if (!row.context_active || row.state !== 'PENDING' || new Date(row.expires_at).getTime() <= now.getTime()) {
      throw new NotFoundError('La vista previa ha caducado o ya no se encuentra activa');
    }

    const rawBytes: Buffer | null = row.image_data || row.thumbnail_data || null;
    if (!rawBytes || rawBytes.length === 0) {
      throw new NotFoundError('El estudiante no cuenta con fotografía activa');
    }

    const clean = await sanitizeAndStripExif(Buffer.from(rawBytes), row.mime_type || undefined);
    return {
      buffer: clean.sanitizedBuffer,
      mimeType: clean.mimeType,
    };
  }

  /**
   * Resuelve el UUID de un estudiante activo en la institución a partir de su código institucional.
   */
  async resolveStudentIdByCode(
    actorId: string,
    schoolId: string,
    code: string
  ): Promise<string> {
    await this.assertGateScanner(actorId, schoolId);

    const cleanCode = String(code || '').trim();
    if (!cleanCode) {
      throw new ValidationError('Ingresa el código institucional del estudiante.');
    }

    const res = await this.pool.query(
      `SELECT id FROM app.students
       WHERE school_id = $1 AND UPPER(code) = UPPER($2)
       LIMIT 1`,
      [schoolId, cleanCode]
    );
    if (res.rows.length === 0) {
      throw new NotFoundError('No se encontró un estudiante con ese código en la institución.');
    }
    return res.rows[0].id;
  }

  /** The caller commits the entry, audit event, and HTTP replay in one transaction. */
  async recordClosedArrival(
    actorId: string,
    schoolId: string,
    input: ClosedGateArrivalInput,
    client: PoolClient,
    correlationId: string = randomUUID(),
  ) {
    const { gateDayId, gatePointId, studentCode, declaredTime, reason } = ClosedGateArrivalInputSchema.parse(input);
    const scope = await this.resolveGateScope(actorId, schoolId, client);
    if (!scope.isAdmin && !scope.isControlStaff) {
      throw new ForbiddenError('Esta acción está reservada a Administración y al personal de Puerta.');
    }
    await this.assertGateChannelEnabled(schoolId, client);
    const day = await this.lockGateDay(client, schoolId, gateDayId);
    if (!day) throw new NotFoundError('Jornada de puerta no encontrada');
    this.assertScopeAllows(scope, { shiftId: day.shift_id, gatePointId });
    if (day.state !== 'CLOSED' || day.school_day !== this.clock.todaySchoolDay()) {
      throw new ConflictError('Esta acción corresponde al turno cerrado de hoy.', 'CLOSED_GATE_DAY_REQUIRED');
    }

    const point = await client.query(
      'SELECT id FROM app.gate_points WHERE id = $1 AND school_id = $2 AND active FOR SHARE',
      [gatePointId, schoolId],
    );
    if (!point.rows.length) throw new ConflictError('Selecciona un punto de ingreso activo.');

    const { rows: roster } = await client.query<{ id: string; exempt: boolean; status: string }>(
      `SELECT s.id, ge.exempt, s.status
       FROM app.gate_expected ge
       JOIN app.students s ON s.id = ge.student_id AND s.school_id = ge.school_id
       WHERE ge.school_id = $1 AND ge.gate_day_id = $2 AND UPPER(s.code) = UPPER($3)
       LIMIT 2 FOR SHARE OF ge, s`,
      [schoolId, gateDayId, studentCode],
    );
    if (!roster.length) throw new NotFoundError('El código no corresponde a un estudiante del padrón del turno.');
    if (roster.length > 1) throw new ConflictError('El código coincide con más de un estudiante del padrón.');
    const student = roster[0];
    if (student.exempt || student.status !== 'ACTIVE') {
      throw new ConflictError('El estudiante no está habilitado para registrar un ingreso en este turno.');
    }

    const now = this.clock.now();
    const localTime = declaredTime.length === 5 ? `${declaredTime}:00` : declaredTime;
    const arrival = new Date(`${day.school_day}T${localTime}-05:00`);
    if (arrival > now) throw new ValidationError('La hora de llegada no puede ser posterior a la hora actual.');

    const id = randomUUID();
    const inserted = await client.query(
      `INSERT INTO app.gate_entries (
         id, school_id, gate_day_id, gate_point_id, student_id, observed_at, recorded_at,
         effective_arrival_at, time_source, punctuality, method, actor_id, status, version, created_at, updated_at
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $6, 'DECLARED', 'LATE', 'EXCEPTIONAL', $8, 'ACTIVE', 1, $7, $7)
       ON CONFLICT (gate_day_id, student_id) WHERE status = 'ACTIVE' DO NOTHING RETURNING id`,
      [id, schoolId, gateDayId, gatePointId, student.id, arrival, now, actorId],
    );
    if (!inserted.rows.length) throw new ConflictError('El estudiante ya tiene un ingreso registrado en este turno.', 'ALREADY_REGISTERED');

    const effectiveArrivalAt = arrival.toISOString();
    const recordedAt = now.toISOString();
    await client.query(
      `INSERT INTO app.outbox_events (
         event_id, event_type, schema_version, school_id, aggregate_type, aggregate_id, aggregate_version, correlation_id, payload, occurred_at
       ) VALUES ($1, 'GateEntryConfirmed.v1', 1, $2, 'GATE_ENTRY', $3, 1, $4, $5, $6)`,
      [randomUUID(), schoolId, id, correlationId, JSON.stringify({ studentId: student.id, schoolDay: day.school_day, context: 'GATE' }), now],
    );
    await client.query(
      `INSERT INTO app.audit_events (school_id, actor_id, action, object_type, object_id, correlation_id, reason, details, occurred_at)
       VALUES ($1, $2, 'GATE_ENTRY_RECORDED_AFTER_CLOSE', 'GATE_ENTRY', $3, $4, $5, $6, $7)`,
      [schoolId, actorId, id, correlationId, reason, JSON.stringify({ gateDayId, gatePointId, studentId: student.id, effectiveArrivalAt, recordedAt }), now],
    );

    return { id, gateDayId, studentId: student.id, effectiveArrivalAt, recordedAt, punctuality: 'LATE' as const };
  }

  /**
   * Hidrata el estado operativo consolidado de la consola unificada de Puerta (ST-12 / DEC-20)
   * tanto para CONTROL_STAFF como para ADMIN, respetando grants acotados a schoolId.
   */
  async getGateConsoleState(actorId: string, schoolId: string): Promise<GateConsoleState> {
    const scope = await this.resolveGateScope(actorId, schoolId);

    const schoolDay = this.clock.todaySchoolDay();
    const now = this.clock.now();

    const [schoolRes, year] = await Promise.all([
      this.pool.query(
        `SELECT gate_enabled, class_enabled, version FROM app.schools WHERE id = $1`,
        [schoolId]
      ),
      resolveOpenAcademicYear(this.pool, schoolId, schoolDay),
    ]);

    if (schoolRes.rows.length === 0) {
      throw new NotFoundError('Institución no encontrada');
    }

    const { isAdmin, allowedPointIds, allowedShiftIds } = scope;

    const [pointsRes, shiftsRes] = await Promise.all([
      this.pool.query(
        `SELECT * FROM app.gate_points WHERE school_id = $1 AND active = TRUE ORDER BY code ASC`,
        [schoolId]
      ),
      this.pool.query(
        `SELECT sh.id, sh.code, sh.name, l.name AS level_name, l.code AS level_code
         FROM app.shifts sh
         JOIN app.levels l ON l.id = sh.level_id
         WHERE sh.school_id = $1
         ORDER BY sh.code ASC, sh.name ASC`,
        [schoolId]
      ),
    ]);

    const gatePoints: GatePointSummary[] = pointsRes.rows
      .filter((r) => !allowedPointIds || allowedPointIds.has(r.id))
      .map((r) => ({
        id: r.id,
        schoolId: r.school_id,
        code: r.code,
        name: r.name,
        active: Boolean(r.active),
        version: Number(r.version),
        createdAt: new Date(r.created_at).toISOString(),
      }));

    const academicYearId = year?.id ?? null;

    const shifts: GateConsoleShiftView[] = [];
    for (const sh of shiftsRes.rows) {
      if (allowedShiftIds && !allowedShiftIds.has(sh.id)) continue;

      let isSchoolDay = false;
      let dayType = 'NO_ACADEMIC_YEAR';
      let dayReason: string | null = academicYearId
        ? null
        : 'No existe un año escolar abierto para la fecha actual.';

      if (academicYearId) {
        const cal = await resolveCalendar(this.pool, schoolId, {
          academicYearId,
          startDate: schoolDay,
          endDate: schoolDay,
          scopeType: 'SHIFT',
          scopeId: sh.id,
        });
        const dayInfo = cal.days[0];
        if (dayInfo) {
          isSchoolDay = Boolean(dayInfo.isSchoolDay);
          dayType = dayInfo.dayType || (isSchoolDay ? 'REGULAR' : 'NON_SCHOOL_DAY');
          dayReason = dayInfo.reason || null;
        }
      }

      const [schedRes, gdRes] = await Promise.all([
        this.pool.query(
          `SELECT id, open_time, late_from, close_time, punctuality_mode
           FROM app.schedules
           WHERE school_id = $1 AND context = 'GATE' AND scope_type = 'SHIFT' AND scope_id = $2
             AND status = 'ACTIVE' AND effective_from <= $3
             AND (effective_to IS NULL OR effective_to >= $3)
           ORDER BY effective_from DESC, version DESC
           LIMIT 1`,
          [schoolId, sh.id, schoolDay]
        ),
        this.pool.query(
          `SELECT gd.*,
                  (SELECT count(*)::int FROM app.gate_expected ge WHERE ge.gate_day_id = gd.id) AS total_expected,
                  (SELECT count(*)::int FROM app.gate_expected ge WHERE ge.gate_day_id = gd.id AND ge.exempt = TRUE) AS total_exempt,
                  (SELECT count(*)::int FROM app.gate_entries e WHERE e.gate_day_id = gd.id AND e.status = 'ACTIVE') AS entries_count,
                  (SELECT count(*)::int FROM app.gate_entries e WHERE e.gate_day_id = gd.id AND e.status = 'ACTIVE' AND e.punctuality = 'ON_TIME') AS on_time_count,
                  (SELECT count(*)::int FROM app.gate_entries e WHERE e.gate_day_id = gd.id AND e.status = 'ACTIVE' AND e.punctuality = 'LATE') AS late_count
           FROM app.gate_days gd
           WHERE gd.school_id = $1 AND gd.shift_id = $2 AND gd.school_day = $3
           LIMIT 1`,
          [schoolId, sh.id, schoolDay]
        ),
      ]);

      const sched = schedRes.rows[0];
      const savedDay = gdRes.rows[0];
      const matchesYear = savedDay && await this.gateRosterMatchesYear(this.pool, schoolId, savedDay.id, academicYearId);
      const gd = matchesYear ? savedDay : null;
      if (savedDay && !matchesYear) dayReason = 'Hay una jornada guardada de otro año lectivo para este turno y fecha.';
      const totalExpected = gd ? Number(gd.total_expected || 0) : 0;
      const totalExempt = gd ? Number(gd.total_exempt || 0) : 0;
      const entriesCount = gd ? Number(gd.entries_count || 0) : 0;
      const noEntryCount = gd ? Math.max(0, totalExpected - entriesCount - totalExempt) : 0;

      shifts.push({
        id: sh.id,
        code: sh.code,
        name: sh.name,
        levelName: sh.level_name,
        levelCode: sh.level_code,
        isSchoolDay,
        dayType,
        dayReason,
        schedule: sched
          ? {
              id: sched.id,
              openTime: String(sched.open_time),
              lateFrom: String(sched.late_from),
              closeTime: String(sched.close_time),
              punctualityMode: sched.punctuality_mode,
            }
          : null,
        gateDay: gd
          ? {
              id: gd.id,
              state: gd.state,
              qualityStatus: gd.quality_status,
              totalExpected,
              totalExempt,
              entriesCount,
              onTimeCount: Number(gd.on_time_count || 0),
              lateCount: Number(gd.late_count || 0),
              noEntryCount,
              openedAt: new Date(gd.opened_at).toISOString(),
              closedAt: gd.closed_at ? new Date(gd.closed_at).toISOString() : null,
              version: Number(gd.version),
            }
          : null,
      });
    }

    const savedContext = await this.getActiveScanContext(actorId, schoolId);
    const activeContext = savedContext && shifts.some(({ gateDay }) => gateDay?.id === savedContext.gateDayId)
      ? savedContext : null;
    let activePreview: (ScanPreview & { photoAvailable: boolean }) | null = null;

    if (activeContext) {
      await this.pool.query(
        `UPDATE app.scan_previews
         SET state = 'EXPIRED', updated_at = $1
         WHERE scan_context_id = $2 AND state = 'PENDING' AND expires_at <= $1`,
        [now, activeContext.id]
      );

      const prevRes = await this.pool.query(
        `SELECT sp.*, stu.code AS student_code, stu.given_names, stu.family_names,
                sec.name AS section_name, g.name AS grade_name
         FROM app.scan_previews sp
         JOIN app.students stu ON stu.id = sp.student_id
         LEFT JOIN app.gate_expected ge ON ge.gate_day_id = sp.target_id AND ge.student_id = sp.student_id
         LEFT JOIN app.sections sec ON sec.id = ge.section_id
         LEFT JOIN app.grades g ON g.id = sec.grade_id
         WHERE sp.scan_context_id = $1 AND sp.school_id = $2 AND sp.state = 'PENDING' AND sp.expires_at > $3
         ORDER BY sp.observed_at DESC
         LIMIT 1`,
        [activeContext.id, schoolId, now]
      );

      if (prevRes.rows.length > 0) {
        const pr = prevRes.rows[0];
        const photoAvailable = await this.hasActiveStudentPhoto(schoolId, pr.student_id);
        activePreview = {
          id: pr.id,
          context: 'GATE',
          targetId: pr.target_id,
          student: {
            id: pr.student_id,
            code: pr.student_code,
            displayName: `${pr.family_names}, ${pr.given_names}`,
            sectionLabel: `${pr.grade_name || ''} "${pr.section_name || ''}"`.trim(),
            photoUrl: photoAvailable
              ? `/api/v1/gate/previews/${pr.id}/photo?schoolId=${schoolId}`
              : null,
          },
          observedAt: new Date(pr.observed_at).toISOString(),
          expiresAt: new Date(pr.expires_at).toISOString(),
          punctualityMode: pr.punctuality_mode,
          suggestedPunctuality: pr.suggested_punctuality,
          version: Number(pr.version),
          photoAvailable,
        };
      }
    }

    const schoolRow = schoolRes.rows[0];
    return {
      schoolDay,
      serverNow: now.toISOString(),
      isAdmin,
      channels: {
        gateEnabled: schoolRow.gate_enabled !== false,
        classEnabled: schoolRow.class_enabled !== false,
        version: Number(schoolRow.version || 1),
      },
      gatePoints,
      shifts,
      activeContext,
      activePreview,
    };
  }
}


