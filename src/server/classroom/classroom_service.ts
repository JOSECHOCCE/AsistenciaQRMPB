import { resolveCalendar, dateString, resolveOpenAcademicYear } from '../structure/calendar_resolver.js';
import { classroomWindowsForDay } from './classroom_windows.js';
import { teacherBoardTiming } from './teacher_timing.js';
import { Pool, PoolClient } from 'pg';
import { randomUUID, createHash } from 'node:crypto';
import { Clock } from '../utils/clock.js';
import { AuthService } from '../auth/auth_service.js';
import { StructureService } from '../structure/structure_service.js';
import { StudentService } from '../students/student_service.js';
import { sanitizeAndStripExif } from '../students/image_sanitizer.js';
import {
  ClassSessionView,
  ClassSessionPage,
  ClassRosterStudentItem,
  ClassRosterPage,
  SessionStartInput,
  SessionStartInputSchema,
  ReleaseEmptySessionInput,
  ReleaseEmptySessionInputSchema,
  ClassroomBoardSectionItem,
  ClassroomBoardView,
  ClassroomSessionDetailView,
  ClassroomStaffOption,
  CreateClassScanContextInput,
  CreateClassScanContextInputSchema,
  ScanContextView,
  QrPreviewInput,
  QrPreviewInputSchema,
  ManualPreviewInput,
  ManualPreviewInputSchema,
  ScanPreview,
  ConfirmInput,
  ConfirmInputSchema,
  DeclarePunctualityInput,
  DeclarePunctualityInputSchema,
  AttendanceRecord,
  AttendanceRecordPage,
  Ack,
  VersionedReason,
  VersionedReasonSchema,
  CloseCounts,
  ClosePreview,
  StudentMini,
  CloseInput,
  CloseInputSchema,
  TransferInput,
  TransferInputSchema,
  TransferView,
  Job,
  ReopenPreviewInput,
  ReopenPreviewInputSchema,
  ReopenPreview,
  ReopenInput,
  ReopenInputSchema,
  RosterAmendmentInput,
  RosterAmendmentPreview,
  RosterAmendmentCommit,
} from '../contracts/dtos/index.js';
import { CorrectionService } from '../corrections/correction_service.js';
import {
  AppError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
  ConflictError,
  PreviewExpiredError,
  IdempotencyMismatchError,
  OperationInProgressError,
} from '../contracts/errors.js';
import { DomainEvent } from '../contracts/events.js';
import { OperationService, canonicalStringify } from '../operations/operation_service.js';
import { OutboxService } from '../operations/outbox_service.js';

export class ClassroomService {
  private readonly operationService: OperationService;
  private readonly outboxService: OutboxService;

  constructor(
    private readonly pool: Pool,
    private readonly clock: Clock,
    private readonly authService: AuthService,
    private readonly structureService?: StructureService,
    private readonly studentService?: StudentService,
    operationService?: OperationService,
    outboxService?: OutboxService
  ) {
    this.operationService = operationService ?? new OperationService(pool, clock, authService);
    this.outboxService = outboxService ?? new OutboxService(pool);
  }

  private async lockRosterMaterialization(client: PoolClient, schoolId: string, schoolDay: string, yearId: string) {
    await client.query(`SELECT pg_advisory_xact_lock_shared(hashtextextended($1,0))`, [`structure:${schoolId}`]);
    const currentYear = await resolveOpenAcademicYear(client, schoolId, schoolDay);
    if (currentYear?.id !== yearId) {
      throw new ConflictError('Cambió el año escolar de la jornada. Actualiza la pantalla antes de continuar.', 'ACADEMIC_YEAR_CHANGED');
    }
  }

  private async validateClassPunctualityOrReplay(
    input: { declaredPunctuality?: 'ON_TIME' | 'LATE' | 'UNDETERMINED'; declaredArrivalAt?: string },
    actorId: string,
    operationName: string,
    idempotencyKey: string | undefined,
    requestHash: string
  ): Promise<{ replayed: false } | { replayed: true; response: AttendanceRecord }> {
    const disallowed = (input.declaredPunctuality && input.declaredPunctuality !== 'UNDETERMINED') || input.declaredArrivalAt;
    if (!disallowed) return { replayed: false };

    // Consultar sin reservar: una solicitud histórica ya aceptada conserva su respuesta.
    if (idempotencyKey) {
      const result = await this.pool.query(
        `SELECT request_hash, state, response_body FROM app.idempotency_records
         WHERE actor_id = $1 AND operation_name = $2 AND idempotency_key = $3`,
        [actorId, operationName, idempotencyKey]
      );
      if (result.rows.length > 0) {
        const existing = result.rows[0];
        if (existing.request_hash !== requestHash) throw new IdempotencyMismatchError();
        if (existing.state === 'PENDING') throw new OperationInProgressError();
        const response = typeof existing.response_body === 'string'
          ? JSON.parse(existing.response_body)
          : existing.response_body;
        return { replayed: true, response: response as AttendanceRecord };
      }
    }

    throw new ValidationError('En aula no se registra puntualidad ni hora de llegada declarada');
  }


  /**
   * Verifica que el usuario tenga rol de personal autorizado en la escuela (ADMIN o TEACHER) con cuenta e institución activas.
   */
  private async assertClassStaff(
    actorId: string,
    schoolId: string,
    db: Pool | PoolClient = this.pool
  ): Promise<boolean> {
    const today = this.clock.todaySchoolDay();
    const roleRes = await db.query(
      `SELECT r.role
       FROM app.account_roles r
       JOIN app.accounts a ON a.id = r.account_id AND a.active = TRUE
       JOIN app.schools s ON s.id = r.school_id AND s.status = 'ACTIVE'
       WHERE r.account_id = $1
         AND r.school_id = $2
         AND r.role IN ('ADMIN', 'TEACHER')
         AND r.valid_from <= $3
         AND (r.valid_to IS NULL OR r.valid_to >= $3)`,
      [actorId, schoolId, today]
    );

    if (roleRes.rows.length === 0) {
      throw new ForbiddenError(
        'Acción restringida: el usuario no tiene permisos de aula en esta institución'
      );
    }

    return roleRes.rows.some((r) => r.role === 'ADMIN');
  }

  /**
   * Expone validación de rol de personal de aula para la capa HTTP.
   */
  async assertClassStaffAccess(actorId: string, schoolId: string): Promise<boolean> {
    return this.assertClassStaff(actorId, schoolId);
  }

  /**
   * Verifica que el usuario tenga rol ADMIN vigente en la institución o a nivel global.
   */
  private async assertAdmin(
    actorId: string,
    schoolId?: string,
    db: Pool | PoolClient = this.pool
  ): Promise<boolean> {
    const today = this.clock.todaySchoolDay();
    const query = schoolId
      ? `SELECT 1
         FROM app.account_roles r
         JOIN app.accounts a ON a.id = r.account_id AND a.active = TRUE
         JOIN app.schools s ON s.id = r.school_id AND s.status = 'ACTIVE'
         WHERE r.account_id = $1 AND r.role = 'ADMIN' AND r.school_id = $2
           AND r.valid_from <= $3 AND (r.valid_to IS NULL OR r.valid_to >= $3)`
      : `SELECT 1
         FROM app.account_roles r
         JOIN app.accounts a ON a.id = r.account_id AND a.active = TRUE
         WHERE r.account_id = $1 AND r.role = 'ADMIN'
           AND r.valid_from <= $2 AND (r.valid_to IS NULL OR r.valid_to >= $2)`;
    const params = schoolId ? [actorId, schoolId, today] : [actorId, today];
    const res = await db.query(query, params);
    if (res.rows.length === 0) {
      throw new ForbiddenError(
        'Acción restringida: solo un administrador vigente puede ejecutar esta operación'
      );
    }
    return true;
  }

  /**
   * Expone validación estricta de ADMIN para la capa HTTP antes de reservar idempotencia.
   */
  async assertAdminAccess(actorId: string, schoolId: string): Promise<void> {
    await this.assertAdmin(actorId, schoolId);
  }

  /**
   * DEC-20: verifica que el módulo independiente de Asistencia en aula esté habilitado en la institución.
   * Cuando se ejecuta dentro de una transacción, bloquea la fila de `app.schools` con FOR SHARE contra TOCTOU.
   */
  private async assertClassChannelEnabled(
    schoolId: string,
    db: Pool | PoolClient = this.pool,
    forShare = false
  ): Promise<void> {
    const res = await db.query(
      `SELECT class_enabled, status FROM app.schools WHERE id = $1${forShare ? ' FOR SHARE' : ''}`,
      [schoolId]
    );
    if (res.rows.length === 0 || res.rows[0].status !== 'ACTIVE') {
      throw new NotFoundError('Institución no encontrada o inactiva');
    }
    if (res.rows[0].class_enabled === false) {
      throw new ConflictError(
        'El módulo de asistencia en aula está deshabilitado para esta institución.',
        'CLASS_CHANNEL_DISABLED'
      );
    }
  }

  /**
   * Limpia reservas PENDING en app.idempotency_records cuando una operación falla antes de completar.
   */
  private async clearPendingIdempotency(
    actorId: string,
    operationName: string,
    idempotencyKey?: string
  ): Promise<void> {
    if (!idempotencyKey) return;
    await this.pool
      .query(
        `DELETE FROM app.idempotency_records
         WHERE actor_id = $1 AND operation_name = $2 AND idempotency_key = $3 AND state = 'PENDING'`,
        [actorId, operationName, idempotencyKey]
      )
      .catch(() => {});
  }

  /**
   * Obtiene los IDs de secciones autorizadas para el actor.
   * Si es ADMIN, tiene acceso a todas las secciones del colegio.
   * Si es TEACHER, tiene acceso a las secciones donde está asignado como CLASS_TUTOR o TEACHER.
   */
  private async getAuthorizedSectionIds(
    actorId: string,
    schoolId: string,
    isAdmin: boolean
  ): Promise<string[]> {
    if (isAdmin) {
      const allSections = await this.pool.query(
        `SELECT id FROM app.sections WHERE school_id = $1`,
        [schoolId]
      );
      return allSections.rows.map((r) => r.id);
    }

    const today = this.clock.todaySchoolDay();
    const assigned = await this.pool.query(
      `SELECT section_id
       FROM app.section_staff_assignments
       WHERE school_id = $1
         AND account_id = $2
         AND status = 'ACTIVE'
         AND valid_from <= $3
         AND (valid_to IS NULL OR valid_to >= $3)`,
      [schoolId, actorId, today]
    );

    const sectionIds = new Set<string>(assigned.rows.map((r) => r.section_id));

    // Verificar también permisos en scope_grants
    const grants = await this.pool.query(
      `SELECT scope_id
       FROM app.scope_grants
       WHERE account_id = $1
         AND permission IN ('class.take', 'class.view')
         AND scope_type = 'SECTION'
         AND valid_from <= $2
         AND (valid_to IS NULL OR valid_to >= $2)
         AND revoked_at IS NULL`,
      [actorId, today]
    );

    for (const g of grants.rows) {
      sectionIds.add(g.scope_id);
    }

    // Verificar si el docente es titular actual de alguna sesión en la institución
    const ownedSessions = await this.pool.query(
      `SELECT section_id FROM app.class_sessions WHERE school_id = $1 AND owner_id = $2`,
      [schoolId, actorId]
    );
    for (const os of ownedSessions.rows) {
      sectionIds.add(os.section_id);
    }

    return Array.from(sectionIds);
  }

  /**
   * Mapea una fila de base de datos a ClassSessionView.
   */
  private mapSessionRow(r: any): ClassSessionView {
    const schoolDayStr = r.school_day.toISOString
      ? r.school_day.toISOString().split('T')[0]
      : String(r.school_day).slice(0, 10);

    return {
      id: r.id,
      schoolId: r.school_id,
      sectionId: r.section_id,
      sectionName: r.section_name || undefined,
      gradeName: r.grade_name || undefined,
      shiftName: r.shift_name || undefined,
      schoolDay: schoolDayStr,
      state: r.state,
      attendanceEndsAt: r.attendance_ends_at ? new Date(r.attendance_ends_at).toISOString() : null,
      windowExpired: r.state !== 'CLOSED' && this.isAulaWindowExpired(r.attendance_ends_at),
      qualityStatus: r.quality_status,
      ownerId: r.owner_id || null,
      ownerName: r.owner_given_names
        ? `${r.owner_family_names}, ${r.owner_given_names}`
        : null,
      ownershipVersion: r.ownership_version,
      openedAt: r.opened_at ? new Date(r.opened_at).toISOString() : null,
      closedAt: r.closed_at ? new Date(r.closed_at).toISOString() : null,
      scheduleVersionId: r.schedule_version_id || null,
      rosterVersion: r.roster_version,
      closureCycle: r.closure_cycle ? Number(r.closure_cycle) : undefined,
      closureHistory: r.closure_history || [],
      version: r.version,
    };
  }

  /**
   * Lista o materializa bajo demanda las sesiones diarias esperadas de aula (RF-CLA-01).
   * - Cada sección tiene una única sesión por fecha lectiva.
   * - Las sesiones no iniciadas se materializan en estado PLANNED con padrón esperado inmutable.
   * - NUNCA genera ausencias de aula automáticas (las sesiones no iniciadas son PENDING).
   */
  async listClassSessions(
    actorId: string,
    schoolId: string,
    query?: { schoolDay?: string; sectionId?: string; state?: string; limit?: number }
  ): Promise<ClassSessionPage> {
    const isAdmin = await this.assertClassStaff(actorId, schoolId);
    const authorizedSections = await this.getAuthorizedSectionIds(actorId, schoolId, isAdmin);

    if (query?.sectionId && !authorizedSections.includes(query.sectionId)) {
      throw new ForbiddenError(
        'Acción restringida: el docente no tiene asignación ni autorización para operar esta sección'
      );
    }

    const schoolDay = query?.schoolDay || this.clock.todaySchoolDay();
    const year = await resolveOpenAcademicYear(this.pool, schoolId, schoolDay);
    if (!year) return { items: [], nextCursor: null, total: 0 };

    const { rows: sections } = await this.pool.query<{ id: string }>(
      `SELECT id FROM app.sections
       WHERE school_id = $1 AND academic_year_id = $2 AND id = ANY($3::uuid[])`,
      [schoolId, year.id, query?.sectionId ? [query.sectionId] : authorizedSections]
    );
    const targetSectionIds = sections.map(({ id }) => id);

    if (targetSectionIds.length === 0) {
      return { items: [], nextCursor: null, total: 0 };
    }

    // 1. Materializar sesiones en PLANNED para las secciones objetivo si no existen aún
    for (const secId of targetSectionIds) {
      const existing = await this.pool.query(
        `SELECT id FROM app.class_sessions WHERE school_id = $1 AND section_id = $2 AND school_day = $3
           AND NOT (state='PLANNED' AND roster_version=0)`,
        [schoolId, secId, schoolDay]
      );

      if (existing.rows.length === 0) {
        // Obtener datos de la sección para el padrón de la jornada.
        const secRes = await this.pool.query(
          `SELECT sec.id, sec.shift_id, g.id as grade_id, sec.academic_year_id
           FROM app.sections sec
           JOIN app.grades g ON g.id = sec.grade_id
           WHERE sec.id = $1 AND sec.school_id = $2`,
          [secId, schoolId]
        );

        if (secRes.rows.length > 0) {
          const sectionInfo = secRes.rows[0];

          let sessionId = randomUUID();

          const client = await this.pool.connect();
          try {
            await client.query('BEGIN');
            await this.lockRosterMaterialization(client, schoolId, schoolDay, year.id);

            const created = await client.query(
              `INSERT INTO app.class_sessions (
                 id, school_id, section_id, school_day, state, quality_status,
                 owner_id, ownership_version, schedule_version_id, roster_version, version
               ) VALUES ($1, $2, $3, $4, 'PLANNED', 'NORMAL', NULL, 0, NULL, 1, 1)
               ON CONFLICT (school_id, section_id, school_day) DO UPDATE
                 SET roster_version=1,version=app.class_sessions.version+1
                 WHERE app.class_sessions.state='PLANNED' AND app.class_sessions.roster_version=0
                   AND app.class_sessions.owner_id IS NULL
               RETURNING id`,
              [sessionId, schoolId, secId, schoolDay]
            );
            if (!created.rows.length) {
              await client.query('COMMIT');
              continue;
            }
            sessionId = created.rows[0].id;

            // Materializar snapshot del padrón esperado (class_roster)
            const enrolled = await client.query(
              `SELECT e.student_id, stu.code, stu.given_names, stu.family_names
               FROM app.enrollments e
               JOIN app.students stu ON stu.id = e.student_id AND stu.school_id = e.school_id
               WHERE e.school_id = $1
                 AND e.section_id = $2
                 AND e.academic_year_id = $4
                 AND e.status IN ('ACTIVE', 'TRANSFERRED')
                 AND stu.status = 'ACTIVE'
                 AND e.valid_from <= $3
                 AND (e.valid_to IS NULL OR e.valid_to >= $3)
               ORDER BY stu.family_names ASC, stu.given_names ASC`,
              [schoolId, secId, schoolDay, year.id]
            );

            for (const stu of enrolled.rows) {
              // Comprobar exenciones vigentes de aula
              const exRes = await client.query(
                `SELECT reason FROM app.exemptions
                 WHERE school_id = $1
                   AND student_id = $2
                   AND context IN ('CLASS', 'ALL')
                   AND start_date <= $3
                   AND end_date >= $3
                   AND status = 'APPROVED'
                 LIMIT 1`,
                [schoolId, stu.student_id, schoolDay]
              );

              const exempt = exRes.rows.length > 0;
              const exemptionReason = exRes.rows[0]?.reason || null;

              const snapshot = {
                sectionId: secId,
                gradeId: sectionInfo.grade_id,
                academicYearId: sectionInfo.academic_year_id,
                code: stu.code,
                givenNames: stu.given_names,
                familyNames: stu.family_names,
              };

              await client.query(
                `INSERT INTO app.class_roster (
                   session_id, school_id, student_id, enrollment_snapshot, exempt, exemption_reason, version
                 ) VALUES ($1, $2, $3, $4, $5, $6, 1)
                 ON CONFLICT (session_id, student_id) DO NOTHING`,
                [sessionId, schoolId, stu.student_id, JSON.stringify(snapshot), exempt, exemptionReason]
              );
            }

            await client.query('COMMIT');
          } catch (err) {
            await client.query('ROLLBACK');
            throw err;
          } finally {
            client.release();
          }
        }
      }
    }

    // 2. Consultar sesiones materializadas
    const conditions: string[] = ['cs.school_id = $1', 'cs.school_day = $2'];
    const params: any[] = [schoolId, schoolDay];

    params.push(targetSectionIds);
    conditions.push(`cs.section_id = ANY($${params.length})`);

    if (query?.state) {
      params.push(query.state);
      conditions.push(`cs.state = $${params.length}`);
    }

    const limit = Math.min(Math.max(query?.limit || 50, 1), 100);
    params.push(limit);

    const res = await this.pool.query(
      `SELECT cs.*,
              sec.name as section_name,
              g.name as grade_name,
              sh.name as shift_name,
              acc.given_names as owner_given_names,
              acc.family_names as owner_family_names
       FROM app.class_sessions cs
       JOIN app.sections sec ON sec.id = cs.section_id
       JOIN app.grades g ON g.id = sec.grade_id
       JOIN app.shifts sh ON sh.id = sec.shift_id
       LEFT JOIN app.accounts acc ON acc.id = cs.owner_id
       WHERE ${conditions.join(' AND ')}
       ORDER BY g.name ASC, sec.name ASC
       LIMIT $${params.length}`,
      params
    );

    const items = res.rows.map((r) => this.mapSessionRow(r));
    return {
      items,
      nextCursor: null,
      total: items.length,
    };
  }

  private async assertSessionAcademicYear(
    client: PoolClient,
    schoolId: string,
    session: { section_id: string; school_day: Date | string }
  ) {
    const schoolDay = dateString(session.school_day);
    const year = await resolveOpenAcademicYear(client, schoolId, schoolDay);
    const { rows: sections } = await client.query<{ academic_year_id: string }>(
      `SELECT academic_year_id FROM app.sections WHERE school_id = $1 AND id = $2`,
      [schoolId, session.section_id]
    );
    if (!sections[0]) throw new NotFoundError('Sección no encontrada.');
    if (!year || year.id !== sections[0].academic_year_id) {
      throw new ConflictError('La lista pertenece a otro año lectivo. Actualiza las secciones del día.', 'ATTENDANCE_YEAR_MISMATCH');
    }
    return { academicYearId: year.id, schoolDay };
  }

  private isAulaWindowExpired(endsAt: Date | string | null | undefined, now = this.clock.now()): boolean {
    return Boolean(endsAt && new Date(endsAt) <= now);
  }

  private assertAulaWindowNotExpired(endsAt: Date | string | null | undefined): void {
    if (this.isAulaWindowExpired(endsAt)) {
      throw new ConflictError('Terminó el horario de Aula. Los registros confirmados se conservaron.', 'AULA_WINDOW_ENDED');
    }
  }

  /**
   * Obtiene una sesión de aula por su ID (RF-CLA-01).
   */
  async getClassSession(
    actorId: string,
    schoolId: string,
    sessionId: string
  ): Promise<ClassSessionView> {
    const isAdmin = await this.assertClassStaff(actorId, schoolId);

    const res = await this.pool.query(
      `SELECT cs.*,
              sec.name as section_name,
              g.name as grade_name,
              sh.name as shift_name,
              acc.given_names as owner_given_names,
              acc.family_names as owner_family_names
       FROM app.class_sessions cs
       JOIN app.sections sec ON sec.id = cs.section_id
       JOIN app.grades g ON g.id = sec.grade_id
       JOIN app.shifts sh ON sh.id = sec.shift_id
       LEFT JOIN app.accounts acc ON acc.id = cs.owner_id
       WHERE cs.id = $1 AND cs.school_id = $2`,
      [sessionId, schoolId]
    );

    if (res.rows.length === 0) {
      throw new NotFoundError('Sesión de aula no encontrada');
    }

    const session = res.rows[0];

    if (!isAdmin) {
      const authorizedSections = await this.getAuthorizedSectionIds(actorId, schoolId, false);
      if (!authorizedSections.includes(session.section_id)) {
        throw new ForbiddenError(
          'Acción restringida: el docente no tiene autorización para acceder a esta sesión de aula'
        );
      }
    }

    return this.mapSessionRow(session);
  }

  /**
   * Operación POST /class/sessions/{id}/start (RF-CLA-02).
   * Inicia atómicamente la sesión de aula pasando de PLANNED a OPEN.
   * Reglas:
   * 1. Primer responsable autorizado (docente asignado o ADMIN) asume la titularidad (owner_id) y ownership_version = 1.
   * 2. Concurrencia estricta: si ya fue iniciada por otro, arroja ConflictError (no crea sesiones ni dueños duplicados).
   * 3. Idempotencia: si el mismo propietario reintenta, devuelve la sesión OPEN sin error.
   * 4. Bloquea si la sesión ya está CLOSED (ConflictError).
   * 5. Bloquea si hay desfasaje de expectedVersion (ConflictError).
   * 6. Bloquea si no existe padrón de estudiantes matriculados activos (ConflictError) - no abre listas vacías.
   * 7. Bloquea si la fecha lectiva está suspendida o no es lectiva en el calendario escolar (ConflictError).
   * 8. Emite evento de auditoría en app.audit_events y asegura snapshot de padrón inmutable y horario.
   */
  async startClassSession(
    actorId: string,
    schoolId: string,
    sessionId: string,
    rawInput: SessionStartInput,
    idempotencyKey?: string
  ): Promise<ClassSessionView> {
    const input = SessionStartInputSchema.parse(rawInput);

    // 1. Verificar idempotencia previa si se suministró clave (con validación canónica de hash)
    const startRequestHash = idempotencyKey
      ? createHash('sha256').update(canonicalStringify({ sessionId, input })).digest('hex')
      : null;
    if (idempotencyKey && startRequestHash) {
      const existingIdem = await this.pool.query(
        `SELECT request_hash, resource_id FROM app.idempotency_records
         WHERE actor_id = $1 AND operation_name = 'startClassSession' AND idempotency_key = $2 AND state = 'COMPLETED'`,
        [actorId, idempotencyKey]
      );
      if (existingIdem.rows.length > 0 && existingIdem.rows[0].resource_id) {
        if (existingIdem.rows[0].request_hash !== startRequestHash) {
          throw new ConflictError('La clave de idempotencia fue utilizada con otra solicitud.', 'IDEMPOTENCY_CONFLICT');
        }
        return this.getClassSession(actorId, schoolId, existingIdem.rows[0].resource_id);
      }
    }

    // 2. Verificar rol base del actor
    await this.assertClassStaff(actorId, schoolId);

    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(`SELECT pg_advisory_xact_lock(hashtextextended($1,0))`, [`structure:${schoolId}`]);
      const isAdmin = await this.assertClassStaff(actorId, schoolId, client);
      await this.assertClassChannelEnabled(schoolId, client, true);
      if (!isAdmin) {
        await client.query(`SELECT pg_advisory_xact_lock(hashtextextended($1,0))`, [
          `class-owner:${schoolId}:${actorId}`,
        ]);
      }

      // 3. Bloquear fila de sesión con FOR UPDATE
      const sessionRes = await client.query(
        `SELECT id, school_id, section_id, school_day, state, quality_status,
                owner_id, ownership_version, opened_by, opened_at, closed_by, closed_at,
                schedule_version_id, roster_version, version,
                (SELECT timezone FROM app.schools WHERE id = $2) AS school_timezone
         FROM app.class_sessions
         WHERE id = $1 AND school_id = $2
         FOR UPDATE`,
        [sessionId, schoolId]
      );

      if (sessionRes.rows.length === 0) {
        throw new NotFoundError('Sesión de aula no encontrada');
      }

      const session = sessionRes.rows[0];

      // 4. DEC-21: cualquier docente vigente de la misma institución puede reclamar una sección PLANNED
      //    con límite estricto de 1 lista OPEN simultánea por docente.

      // 5. Verificar calendario escolar (días no lectivos / suspendidos)
      const { academicYearId, schoolDay } = await this.assertSessionAcademicYear(client, schoolId, session);
      const calendar = await resolveCalendar(client,schoolId,{ academicYearId,startDate:schoolDay,endDate:schoolDay,scopeType:'SECTION',scopeId:session.section_id });
      if (!calendar.days[0]?.isSchoolDay) throw new ConflictError('No se puede iniciar sesión en un día no lectivo o suspendido.');

      // 6. Verificar estado de la sesión
      if (session.state === 'CLOSED') {
        throw new ConflictError('La sesión de aula ya se encuentra cerrada');
      }
      if (session.state === 'CLOSING') {
        throw new ConflictError('La sesión de aula está en proceso de finalización');
      }
      if (session.state === 'OPEN') {
        // Idempotencia: si es el mismo dueño, retornar la sesión abierta actual
        if (session.owner_id === actorId) {
          await client.query('COMMIT');
          return this.getClassSession(actorId, schoolId, sessionId);
        }
        // Concurrencia: otro usuario ya inició la sesión
        throw new ConflictError(
          'Conflicto de inicio: la sesión ya fue abierta por otro responsable',
          'SESSION_ALREADY_OPEN',
          {
            ownerId: session.owner_id,
            ownershipVersion: session.ownership_version,
          }
        );
      }

      if (dateString(session.school_day) !== this.clock.todaySchoolDay(session.school_timezone)) {
        throw new ConflictError('La lista de aula solo se puede iniciar en su fecha escolar.', 'CLASS_SESSION_DATE_MISMATCH');
      }

      const { rows: [section] } = await client.query<{ shift_id: string }>(
        `SELECT shift_id FROM app.sections WHERE school_id=$1 AND id=$2`, [schoolId, session.section_id]
      );
      const [window] = await classroomWindowsForDay(client, schoolId, schoolDay, session.school_timezone, section.shift_id);
      const startTime = this.clock.now();
      if (!window) {
        throw new ConflictError('Falta el horario de Aula de este turno. Solicita su configuración a Dirección.', 'AULA_WINDOW_NOT_CONFIGURED');
      }
      if (startTime < window.starts_at || startTime >= window.ends_at) {
        throw new ConflictError('La lista se puede iniciar dentro del horario de Aula del turno.', 'AULA_OUTSIDE_WINDOW');
      }

      // 6b. DEC-21: 1 docente = máximo 1 lista abierta simultánea en la institución para la fecha escolar
      if (!isAdmin) {
        const otherOpenRes = await client.query(
          `SELECT id, section_id
           FROM app.class_sessions
           WHERE school_id = $1
             AND school_day = $2
             AND owner_id = $3
             AND state = 'OPEN'
             AND id <> $4
             AND (attendance_ends_at IS NULL OR attendance_ends_at > $5)
           LIMIT 1`,
          [schoolId, session.school_day, actorId, sessionId, startTime]
        );
        if (otherOpenRes.rows.length > 0) {
          throw new ConflictError(
            'Ya tienes una lista de aula abierta. Cierra o cancela tu sesión actual antes de iniciar otra sección.',
            'TEACHER_ALREADY_HAS_OPEN_SESSION',
            {
              openSessionId: otherOpenRes.rows[0].id,
              openSectionId: otherOpenRes.rows[0].section_id,
            }
          );
        }
      }

      // 7. En estado PLANNED, validar expectedVersion
      if (session.version !== input.expectedVersion) {
        throw new ConflictError(
          `Desfasaje de versión de sesión: se esperaba versión ${input.expectedVersion}, pero la versión actual es ${session.version}`
        );
      }

      // 8. Verificar padrón de estudiantes matriculados activos (no abrir lista vacía)
      const rosterCountRes = await client.query(
        `SELECT COUNT(*) AS count FROM app.class_roster WHERE session_id = $1`,
        [sessionId]
      );
      const rosterCount = parseInt(rosterCountRes.rows[0].count, 10);

      if (rosterCount === 0) {
        // Si aún no se materializó en class_roster, verificar en app.enrollments
        const enrolledRes = await client.query(
          `SELECT e.student_id, stu.code, stu.given_names, stu.family_names
           FROM app.enrollments e
           JOIN app.students stu ON stu.id = e.student_id AND stu.school_id = e.school_id
           WHERE e.school_id = $1
             AND e.section_id = $2
             AND e.academic_year_id = $4
             AND e.status IN ('ACTIVE', 'TRANSFERRED')
             AND stu.status = 'ACTIVE'
             AND e.valid_from <= $3
             AND (e.valid_to IS NULL OR e.valid_to >= $3)`,
          [schoolId, session.section_id, schoolDay, academicYearId]
        );

        if (enrolledRes.rows.length === 0) {
          throw new ConflictError(
            'No existe padrón válido de estudiantes matriculados activos para esta sección. No se puede iniciar una lista vacía'
          );
        }

        // Materializar snapshot
        const exemptionsRes = await client.query(
          `SELECT student_id, reason FROM app.exemptions
           WHERE school_id = $1
             AND context IN ('CLASS', 'ALL')
             AND status = 'APPROVED'
             AND start_date <= $2
             AND (end_date IS NULL OR end_date >= $2)`,
          [schoolId, session.school_day]
        );
        const exemptionsMap = new Map<string, string>();
        for (const row of exemptionsRes.rows) {
          exemptionsMap.set(row.student_id, row.reason || 'Exención aprobada');
        }

        for (const stu of enrolledRes.rows) {
          const isExempt = exemptionsMap.has(stu.student_id);
          const exemptionReason = exemptionsMap.get(stu.student_id) || null;

          await client.query(
            `INSERT INTO app.class_roster (
               session_id, school_id, student_id, enrollment_snapshot, exempt, exemption_reason, version
             ) VALUES ($1, $2, $3, $4, $5, $6, 1)
             ON CONFLICT (session_id, student_id) DO NOTHING`,
            [
              sessionId,
              schoolId,
              stu.student_id,
              JSON.stringify({
                code: stu.code,
                givenNames: stu.given_names,
                familyNames: stu.family_names,
                status: 'ACTIVE',
              }),
              isExempt,
              exemptionReason,
            ]
          );
        }
      }

      // Conservar una referencia histórica existente sin asignar un horario nuevo de aula.
      const scheduleVersionId = session.schedule_version_id;

      // 10. Actualizar sesión a OPEN
      const now = this.clock.now();
      this.assertAulaWindowNotExpired(window.ends_at);
      const updatedVersion = session.version + 1;
      const ownershipVersion = 1;

      await client.query(
        `UPDATE app.class_sessions
         SET state = 'OPEN',
             owner_id = $1,
             ownership_version = $2,
             opened_by = $1,
             opened_at = $3,
             schedule_version_id = $4,
             version = $5,
             updated_at = $3,
             attendance_ends_at = $7
         WHERE id = $6`,
        [actorId, ownershipVersion, now, scheduleVersionId, updatedVersion, sessionId, window.ends_at]
      );

      // 11. Registrar evento de auditoría
      await client.query(
        `INSERT INTO app.audit_events (
           school_id, actor_id, action, object_type, object_id, correlation_id, reason, details, occurred_at
         ) VALUES ($1, $2, 'CLASS_SESSION_STARTED', 'CLASS_SESSION', $3, gen_random_uuid(), 'Inicio exclusivo de sesión de aula', $4, $5)`,
        [
          schoolId,
          actorId,
          sessionId,
          JSON.stringify({
            sectionId: session.section_id,
            schoolDay: session.school_day,
            ownerId: actorId,
            ownershipVersion,
            scheduleVersionId,
            version: updatedVersion,
          }),
          now,
        ]
      );

      // 12. Registrar registro de idempotencia si se proveyó
      if (idempotencyKey && startRequestHash) {
        await client.query(
          `INSERT INTO app.idempotency_records (
             actor_id, operation_name, idempotency_key, request_hash, state, http_status, resource_id
           ) VALUES ($1, 'startClassSession', $2, $3, 'COMPLETED', 200, $4)
           ON CONFLICT DO NOTHING`,
          [actorId, idempotencyKey, startRequestHash, sessionId]
        );
      }

      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }

    return this.getClassSession(actorId, schoolId, sessionId);
  }

  /**
   * Obtiene la nómina de estudiantes esperados en el padrón inmutable de la sesión de aula (RF-CLA-01).
   * En sesión PLANNED, los estudiantes son esperados o exentos; NUNCA aparecen ausentes.
   */
  async getClassRoster(
    actorId: string,
    schoolId: string,
    sessionId: string
  ): Promise<ClassRosterPage> {
    const isAdmin = await this.assertClassStaff(actorId, schoolId);

    const sRes = await this.pool.query(
      `SELECT section_id FROM app.class_sessions WHERE id = $1 AND school_id = $2`,
      [sessionId, schoolId]
    );

    if (sRes.rows.length === 0) {
      throw new NotFoundError('Sesión de aula no encontrada');
    }

    const sectionId = sRes.rows[0].section_id;

    if (!isAdmin) {
      const authorizedSections = await this.getAuthorizedSectionIds(actorId, schoolId, false);
      if (!authorizedSections.includes(sectionId)) {
        throw new ForbiddenError(
          'Acción restringida: el docente no tiene autorización para consultar el padrón de esta sección'
        );
      }
    }

    const res = await this.pool.query(
      `SELECT cr.student_id, cr.exempt, cr.exemption_reason,
              stu.code, stu.given_names, stu.family_names, stu.status,
              CASE
                WHEN result.presence = 'PRESENT' THEN 'PRESENT'
                WHEN result.presence = 'PENDING_REVIEW' THEN 'REQUIRES_REVIEW'
                WHEN result.presence IN ('ABSENT', 'EXEMPT') THEN 'HISTORICAL'
                WHEN cr.exempt THEN 'EXEMPT'
                WHEN cs.state = 'CLOSED' THEN 'NOT_REGISTERED'
                ELSE 'PENDING'
              END AS attendance_state
       FROM app.class_roster cr
       JOIN app.students stu ON stu.id = cr.student_id
       JOIN app.class_sessions cs ON cs.id = cr.session_id AND cs.school_id = cr.school_id
       LEFT JOIN app.class_results result ON result.session_id = cr.session_id
         AND result.school_id = cr.school_id AND result.student_id = cr.student_id AND result.status = 'ACTIVE'
       WHERE cr.session_id = $1 AND cr.school_id = $2
       ORDER BY stu.family_names ASC, stu.given_names ASC`,
      [sessionId, schoolId]
    );

    const items: ClassRosterStudentItem[] = res.rows.map((r) => ({
      studentId: r.student_id,
      code: r.code,
      givenNames: r.given_names,
      familyNames: r.family_names,
      displayName: `${r.family_names}, ${r.given_names}`,
      exempt: Boolean(r.exempt),
      exemptionReason: r.exemption_reason || null,
      status: r.status,
      attendanceState: r.attendance_state,
    }));

    return {
      items,
      nextCursor: null,
      total: items.length,
    };
  }

  /**
   * Abre un contexto de escaneo autenticado para una sesión de aula (RF-CLA-03).
   * Cierra automáticamente cualquier contexto activo previo de este operador en contexto CLASS.
   * Valida que la sesión esté en estado OPEN y que el operador sea el propietario vigente (owner_id).
   */
  async createScanContext(
    actorId: string,
    schoolId: string,
    input: CreateClassScanContextInput
  ): Promise<ScanContextView> {
    const validated = CreateClassScanContextInputSchema.parse(input);
    const now = this.clock.now();
    const scanContextId = randomUUID();
    const deviceInfo = validated.deviceInfo || {};

    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(`SELECT pg_advisory_xact_lock_shared(hashtextextended($1,0))`, [`structure:${schoolId}`]);
      // Orden canónico: validar staff + canal FOR SHARE + bloquear class_sessions FOR UPDATE dentro de tx
      const isAdmin = await this.assertClassStaff(actorId, schoolId, client);
      await this.assertClassChannelEnabled(schoolId, client, true);

      const sessionRes = await client.query(
        `SELECT id, school_id, section_id, school_day, state, owner_id, ownership_version, version, attendance_ends_at
         FROM app.class_sessions
         WHERE id = $1 AND school_id = $2
         FOR UPDATE`,
        [validated.classSessionId, schoolId]
      );

      if (sessionRes.rows.length === 0) {
        throw new NotFoundError('Sesión de aula no encontrada');
      }

      const session = sessionRes.rows[0];

      if (session.state !== 'OPEN') {
        throw new ConflictError(
          'La sesión de aula no se encuentra abierta para nuevos registros de escaneo',
          'SESSION_CLOSED'
        );
      }

      if (session.owner_id !== actorId && !isAdmin) {
        throw new ForbiddenError(
          'Acción rechazada: solo el docente propietario de la sesión abierta puede abrir un contexto de escaneo'
        );
      }
      await this.assertSessionAcademicYear(client, schoolId, session);
      this.assertAulaWindowNotExpired(session.attendance_ends_at);

      // Cerrar cualquier contexto activo previo de este operador en la escuela para contexto CLASS
      await client.query(
        `UPDATE app.scan_contexts
         SET active = FALSE,
             ended_at = $1,
             updated_at = $1
         WHERE school_id = $2 AND actor_id = $3 AND context = 'CLASS' AND active = TRUE`,
        [now, schoolId, actorId]
      );

      // Crear nuevo contexto activo
      await client.query(
        `INSERT INTO app.scan_contexts (
           id, school_id, actor_id, context, class_session_id, device_info, active, started_at, last_activity_at, created_at, updated_at
         ) VALUES ($1, $2, $3, 'CLASS', $4, $5, TRUE, $6, $6, $6, $6)`,
        [
          scanContextId,
          schoolId,
          actorId,
          validated.classSessionId,
          JSON.stringify(deviceInfo),
          now,
        ]
      );

      await client.query('COMMIT');

      return {
        id: scanContextId,
        context: 'CLASS',
        targetId: session.id,
        gatePointId: null,
        version: 1,
      };
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      client.release();
    }
  }

  /**
   * Genera una vista previa temporal de escaneo de aula (ScanPreview) a partir de un token QR (RF-CLA-03).
   * Congela la ficha mínima del estudiante durante 30s sin registrar aún presencia en BD.
   * Valida token QR activo, pertenencia del estudiante a la nómina de la sección y propietario vigente de la sesión.
   * Independencia estricta de puerta y aula: no exige registro previo de puerta.
   */
  async previewQr(
    actorId: string,
    schoolId: string,
    input: QrPreviewInput
  ): Promise<ScanPreview> {
    const validated = QrPreviewInputSchema.parse(input);
    const now = this.clock.now();
    const tokenHash = createHash('sha256').update(validated.token).digest('hex');

    const client = await this.pool.connect();
    let previewId = '';
    let targetSessionId = '';
    let studentRow: any;
    let expiresAt!: Date;
    try {
      await client.query('BEGIN');
      await client.query(`SELECT pg_advisory_xact_lock_shared(hashtextextended($1,0))`, [`structure:${schoolId}`]);
      const isAdmin = await this.assertClassStaff(actorId, schoolId, client);
      await this.assertClassChannelEnabled(schoolId, client, true);

      // Orden canónico: bloquear sesión (FOR SHARE) y luego contexto (FOR UPDATE) para serializar escaneos concurrentes
      const ctxTarget = await client.query(
        `SELECT class_session_id FROM app.scan_contexts WHERE id = $1 AND school_id = $2 AND context = 'CLASS'`,
        [validated.scanContextId, schoolId]
      );
      if (ctxTarget.rows.length === 0) {
        throw new NotFoundError('Contexto de escaneo de aula no encontrado');
      }
      await client.query(
        `SELECT id FROM app.class_sessions WHERE id = $1 AND school_id = $2 FOR SHARE`,
        [ctxTarget.rows[0].class_session_id, schoolId]
      );

      const ctxRes = await client.query(
        `SELECT sc.*, cs.state as session_state, cs.owner_id, cs.ownership_version,
                cs.schedule_version_id, cs.section_id, cs.school_day, cs.attendance_ends_at
         FROM app.scan_contexts sc
         JOIN app.class_sessions cs ON cs.id = sc.class_session_id
         WHERE sc.id = $1 AND sc.school_id = $2 AND sc.context = 'CLASS'
         FOR UPDATE OF sc`,
        [validated.scanContextId, schoolId]
      );
      if (ctxRes.rows.length === 0) {
        throw new NotFoundError('Contexto de escaneo de aula no encontrado');
      }
      const scanContext = ctxRes.rows[0];
      targetSessionId = scanContext.class_session_id;

      if (scanContext.actor_id !== actorId && !isAdmin) {
        throw new ForbiddenError('El contexto de escaneo pertenece a otro operador');
      }
      if (!scanContext.active) {
        throw new ValidationError('El contexto de escaneo ya no se encuentra activo');
      }
      if (scanContext.session_state !== 'OPEN') {
        throw new ConflictError(
          'La sesión escolar no se encuentra abierta para nuevos registros',
          'SESSION_CLOSED'
        );
      }
      if (scanContext.owner_id !== actorId && !isAdmin) {
        throw new ForbiddenError('El operador ya no es el propietario actual de la sesión de aula');
      }
      await this.assertSessionAcademicYear(client, schoolId, scanContext);
      this.assertAulaWindowNotExpired(scanContext.attendance_ends_at);

      // Limpieza de fichas caducadas (TTL 30s)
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
        `SELECT id FROM app.scan_previews
         WHERE scan_context_id = $1 AND state = 'PENDING'`,
        [validated.scanContextId]
      );
      if (pendingRes.rows.length > 0) {
        throw new ConflictError(
          'Existe una ficha de vista previa pendiente de confirmación en este contexto',
          'PENDING_SCAN_PREVIEW'
        );
      }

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
          'La credencial QR ha sido revocada y no es válida para el aula',
          'QR_REVOKED'
        );
      }
      if (cred.status !== 'ACTIVE') {
        throw new ConflictError('La credencial QR no se encuentra activa', 'QR_INVALID');
      }

      const rosterRes = await client.query(
        `SELECT cr.student_id, cr.exempt, cr.exemption_reason,
                stu.code as student_code, stu.given_names, stu.family_names,
                sec.name as section_name, g.name as grade_name
         FROM app.class_roster cr
         JOIN app.students stu ON stu.id = cr.student_id
         JOIN app.class_sessions cs ON cs.id = cr.session_id
         JOIN app.sections sec ON sec.id = cs.section_id
         JOIN app.grades g ON g.id = sec.grade_id
         WHERE cr.session_id = $1 AND cr.student_id = $2`,
        [scanContext.class_session_id, cred.student_id]
      );
      if (rosterRes.rows.length === 0) {
        throw new ConflictError(
          'El estudiante no pertenece a la sección de esta sesión de aula',
          'WRONG_SECTION'
        );
      }
      studentRow = rosterRes.rows[0];

      const alreadyRes = await client.query(
        `SELECT id FROM app.class_results
         WHERE session_id = $1 AND student_id = $2 AND status = 'ACTIVE'
         LIMIT 1`,
        [scanContext.class_session_id, studentRow.student_id]
      );
      if (alreadyRes.rows.length > 0) {
        throw new ConflictError(
          'Este estudiante ya cuenta con asistencia confirmada en esta sesión de aula.',
          'ALREADY_REGISTERED'
        );
      }

      previewId = randomUUID();
      expiresAt = new Date(now.getTime() + 30 * 1000);
      await client.query(
        `INSERT INTO app.scan_previews (
           id, school_id, scan_context_id, context, target_id,
           student_id, credential_id, credential_version, method,
           observed_at, expires_at, punctuality_mode, suggested_punctuality,
           state, ownership_version, version, created_at, updated_at
         ) VALUES (
           $1, $2, $3, 'CLASS', $4,
           $5, $6, $7, 'QR',
           $8, $9, 'ROLL_CALL', 'UNDETERMINED',
           'PENDING', $10, 1, $8, $8
         )`,
        [
          previewId,
          schoolId,
          validated.scanContextId,
          scanContext.class_session_id,
          studentRow.student_id,
          cred.id,
          cred.version,
          now,
          expiresAt,
          Number(scanContext.ownership_version),
        ]
      );
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      client.release();
    }

    let photoUrl: string | null = null;
    if (this.studentService) {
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
    }

    return {
      id: previewId,
      context: 'CLASS',
      targetId: targetSessionId,
      student: {
        id: studentRow.student_id,
        code: studentRow.student_code,
        displayName: `${studentRow.family_names}, ${studentRow.given_names}`,
        sectionLabel: `${studentRow.grade_name} "${studentRow.section_name}"`,
        photoUrl,
      },
      observedAt: now.toISOString(),
      expiresAt: expiresAt.toISOString(),
      punctualityMode: 'ROLL_CALL',
      suggestedPunctuality: 'UNDETERMINED',
      version: 1,
    };
  }

  /**
   * Cancela una vista previa de escaneo activa en aula (RF-CLA-03).
   * Libera el contexto de escaneo para permitir nuevas lecturas.
   */
  async cancelPreview(
    actorId: string,
    schoolId: string,
    previewId: string
  ): Promise<Ack> {
    const isAdmin = await this.assertClassStaff(actorId, schoolId);

    const prevRes = await this.pool.query(
      `SELECT sp.*, sc.actor_id as context_actor_id
       FROM app.scan_previews sp
       JOIN app.scan_contexts sc ON sc.id = sp.scan_context_id
       WHERE sp.id = $1 AND sp.school_id = $2 AND sp.context = 'CLASS'`,
      [previewId, schoolId]
    );

    if (prevRes.rows.length === 0) {
      throw new NotFoundError('Vista previa de escaneo de aula no encontrada');
    }

    const preview = prevRes.rows[0];

    if (preview.context_actor_id !== actorId && !isAdmin) {
      throw new ForbiddenError('No tiene autorización para cancelar esta vista previa');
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
       WHERE id = $2 AND state = 'PENDING'
       RETURNING version`,
      [now, previewId]
    );

    const newVersion = updateRes.rows.length > 0 ? updateRes.rows[0].version : Number(preview.version);

    return {
      status: 'OK',
      resourceId: preview.id,
      version: Number(newVersion),
    };
  }

  /**
   * Genera una vista previa temporal de registro manual en aula sin carnet (RF-CLA-06).
   * Identifica alumno del padrón esperado, valida verificación de identidad y motivo obligatorio.
   * Congela la ficha mínima del estudiante durante 30s sin alterar la nómina ni pertenencia del alumno.
   * Regla crítica: Nombre libre fuera de padrón no crea alumno ni asistencia (TC-CLA-06-N).
   */
  async previewManual(
    actorId: string,
    schoolId: string,
    input: ManualPreviewInput
  ): Promise<ScanPreview> {
    const parseResult = ManualPreviewInputSchema.safeParse(input);
    if (!parseResult.success) {
      throw new ValidationError(
        `Datos de vista previa manual inválidos: ${parseResult.error.issues.map((i) => i.message).join(', ')}`
      );
    }
    const validated = parseResult.data;
    const now = this.clock.now();

    const client = await this.pool.connect();
    let previewId = '';
    let targetSessionId = '';
    let studentRow: any;
    let expiresAt!: Date;
    try {
      await client.query('BEGIN');
      await client.query(`SELECT pg_advisory_xact_lock_shared(hashtextextended($1,0))`, [`structure:${schoolId}`]);
      const isAdmin = await this.assertClassStaff(actorId, schoolId, client);
      await this.assertClassChannelEnabled(schoolId, client, true);

      // Orden canónico: bloquear sesión (FOR SHARE) y luego contexto (FOR UPDATE) para evitar TOCTOU y doble preview PENDING
      const ctxTarget = await client.query(
        `SELECT class_session_id FROM app.scan_contexts WHERE id = $1 AND school_id = $2 AND context = 'CLASS'`,
        [validated.scanContextId, schoolId]
      );
      if (ctxTarget.rows.length === 0) {
        throw new NotFoundError('Contexto de escaneo de aula no encontrado');
      }
      await client.query(
        `SELECT id FROM app.class_sessions WHERE id = $1 AND school_id = $2 FOR SHARE`,
        [ctxTarget.rows[0].class_session_id, schoolId]
      );

      const ctxRes = await client.query(
        `SELECT sc.*, cs.state as session_state, cs.owner_id, cs.ownership_version,
                cs.schedule_version_id, cs.section_id, cs.school_day, cs.attendance_ends_at
         FROM app.scan_contexts sc
         JOIN app.class_sessions cs ON cs.id = sc.class_session_id
         WHERE sc.id = $1 AND sc.school_id = $2 AND sc.context = 'CLASS'
         FOR UPDATE OF sc`,
        [validated.scanContextId, schoolId]
      );
      if (ctxRes.rows.length === 0) {
        throw new NotFoundError('Contexto de escaneo de aula no encontrado');
      }

      const scanContext = ctxRes.rows[0];
      targetSessionId = scanContext.class_session_id;

      if (scanContext.actor_id !== actorId && !isAdmin) {
        throw new ForbiddenError('El contexto de escaneo pertenece a otro operador');
      }
      if (!scanContext.active) {
        throw new ValidationError('El contexto de escaneo ya no se encuentra activo');
      }
      if (scanContext.session_state !== 'OPEN') {
        throw new ConflictError(
          'La sesión escolar no se encuentra abierta para nuevos registros',
          'SESSION_CLOSED'
        );
      }
      if (scanContext.owner_id !== actorId && !isAdmin) {
        throw new ForbiddenError('El operador ya no es el propietario actual de la sesión de aula');
      }
      await this.assertSessionAcademicYear(client, schoolId, scanContext);
      this.assertAulaWindowNotExpired(scanContext.attendance_ends_at);

      // 2. Limpieza de fichas caducadas (TTL 30s)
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
        `SELECT id FROM app.scan_previews
         WHERE scan_context_id = $1 AND state = 'PENDING'`,
        [validated.scanContextId]
      );
      if (pendingRes.rows.length > 0) {
        throw new ConflictError(
          'Existe una ficha de vista previa pendiente de confirmación en este contexto',
          'PENDING_SCAN_PREVIEW'
        );
      }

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

      const rosterRes = await client.query(
        `SELECT cr.student_id, cr.exempt, cr.exemption_reason,
                stu.code as student_code, stu.given_names, stu.family_names,
                sec.name as section_name, g.name as grade_name
         FROM app.class_roster cr
         JOIN app.students stu ON stu.id = cr.student_id
         JOIN app.class_sessions cs ON cs.id = cr.session_id
         JOIN app.sections sec ON sec.id = cs.section_id
         JOIN app.grades g ON g.id = sec.grade_id
         WHERE cr.session_id = $1 AND cr.student_id = $2`,
        [scanContext.class_session_id, validated.studentId]
      );
      if (rosterRes.rows.length === 0) {
        throw new ConflictError(
          'El estudiante no pertenece al padrón de la sección de esta sesión de aula',
          'WRONG_SECTION'
        );
      }
      studentRow = rosterRes.rows[0];

      const dupRes = await client.query(
        `SELECT id FROM app.class_results
         WHERE session_id = $1 AND student_id = $2 AND status = 'ACTIVE'`,
        [scanContext.class_session_id, validated.studentId]
      );
      if (dupRes.rows.length > 0) {
        throw new ConflictError(
          'El estudiante ya cuenta con un registro de asistencia en esta sesión',
          'ALREADY_REGISTERED'
        );
      }

      const dupDayRes = await client.query(
        `SELECT id FROM app.class_results
         WHERE school_id = $1 AND student_id = $2 AND school_day = $3 AND status = 'ACTIVE'`,
        [schoolId, validated.studentId, scanContext.school_day]
      );
      if (dupDayRes.rows.length > 0) {
        throw new ConflictError(
          'El estudiante ya cuenta con un registro de asistencia en esta jornada escolar',
          'ALREADY_REGISTERED'
        );
      }

      previewId = randomUUID();
      expiresAt = new Date(now.getTime() + 30 * 1000);
      await client.query(
        `INSERT INTO app.scan_previews (
           id, school_id, scan_context_id, context, target_id,
           student_id, credential_id, credential_version, method, manual_reason,
           observed_at, expires_at, punctuality_mode, suggested_punctuality,
           state, version, created_at, updated_at
         ) VALUES (
           $1, $2, $3, 'CLASS', $4,
           $5, NULL, NULL, 'MANUAL', $6,
           $7, $8, 'ROLL_CALL', 'UNDETERMINED',
           'PENDING', 1, $7, $7
         )`,
        [
          previewId,
          schoolId,
          validated.scanContextId,
          scanContext.class_session_id,
          studentRow.student_id,
          validated.reason.trim(),
          now,
          expiresAt,
        ]
      );

      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      client.release();
    }

    let photoUrl: string | null = null;
    if (this.studentService) {
      try {
        const photo = await this.studentService.getSignedPhotoUrl(
          actorId,
          schoolId,
          studentRow.student_id,
          { ttlSeconds: 60, isThumbnail: true }
        );
        photoUrl = photo.thumbnailUrl || photo.url;
      } catch {
        photoUrl = null;
      }
    }

    return {
      id: previewId,
      context: 'CLASS',
      targetId: targetSessionId,
      student: {
        id: studentRow.student_id,
        code: studentRow.student_code,
        displayName: `${studentRow.family_names}, ${studentRow.given_names}`,
        sectionLabel: `${studentRow.grade_name} "${studentRow.section_name}"`,
        photoUrl,
      },
      observedAt: now.toISOString(),
      expiresAt: expiresAt.toISOString(),
      punctualityMode: 'ROLL_CALL',
      suggestedPunctuality: 'UNDETERMINED',
      version: 1,
    };
  }

  /**
   * Operación combinada para registrar manualmente presencia en aula (RF-CLA-06).
   * Genera vista previa manual y confirma atómicamente la asistencia.
   */
  async registerManualClassPresence(
    actorId: string,
    schoolId: string,
    input: ManualPreviewInput & {
      declaredPunctuality?: 'ON_TIME' | 'LATE' | 'UNDETERMINED';
      observation?: string;
      declaredArrivalAt?: string;
    },
    options?: { idempotencyKey?: string; correlationId?: string }
  ): Promise<AttendanceRecord> {
    const requestHash = createHash('sha256')
      .update(
        canonicalStringify({
          schoolId,
          scanContextId: input.scanContextId,
          studentId: input.studentId,
          identityVerified: input.identityVerified,
          reason: input.reason,
          declaredPunctuality: input.declaredPunctuality,
          observation: input.observation,
          declaredArrivalAt: input.declaredArrivalAt,
        })
      )
      .digest('hex');
    const validation = await this.validateClassPunctualityOrReplay(
      input, actorId, 'registerManualClassPresence', options?.idempotencyKey, requestHash
    );
    if (validation.replayed) return validation.response;

    if (options?.idempotencyKey) {
      const reservation = await this.operationService.reserveOperation(
        this.pool,
        {
          actorId,
          operationName: 'registerManualClassPresence',
          idempotencyKey: options.idempotencyKey,
          requestHash,
        }
      );

      if (reservation.status === 'REPLAY') {
        return reservation.responseBody as AttendanceRecord;
      }
    }

    const preview = await this.previewManual(actorId, schoolId, {
      scanContextId: input.scanContextId,
      studentId: input.studentId,
      identityVerified: input.identityVerified,
      reason: input.reason,
    });

    const record = await this.confirmClass(
      actorId,
      schoolId,
      {
        previewId: preview.id,
        declaredPunctuality: input.declaredPunctuality,
        observation: input.observation || input.reason,
        declaredArrivalAt: input.declaredArrivalAt,
      },
      { correlationId: options?.correlationId }
    );

    if (options?.idempotencyKey) {
      await this.operationService.completeOperation(this.pool, {
        actorId,
        operationName: 'registerManualClassPresence',
        idempotencyKey: options.idempotencyKey,
        httpStatus: 201,
        resourceId: record.id,
        responseBody: record,
      });
    }

    return record;
  }

  /**
   * Mapea una fila de app.class_results a un DTO AttendanceRecord conforme a contracts/openapi.yaml.
   */
  private mapClassResultRow(row: any): AttendanceRecord {
    const schoolDayStr =
      typeof row.school_day === 'string'
        ? row.school_day.slice(0, 10)
        : new Date(row.school_day).toISOString().slice(0, 10);

    return {
      id: row.id,
      context: 'CLASS',
      studentId: row.student_id,
      schoolDay: schoolDayStr,
      state: row.presence,
      punctuality: row.punctuality ?? null,
      justification: row.justification ?? 'NONE',
      recordedAt: row.recorded_at ? new Date(row.recorded_at).toISOString() : null,
      effectiveArrivalAt: row.effective_arrival_at
        ? new Date(row.effective_arrival_at).toISOString()
        : null,
      timeSource: row.time_source ?? 'NONE',
      version: Number(row.version ?? 1),
    };
  }

  /**
   * Confirma atómicamente la presencia de un estudiante en aula (RF-CLA-04, T-CLA-04).
   * Valida sesión OPEN, pertenencia a sección (snapshot roster), propietario actual,
   * consume el preview, emite evento outbox e implementa idempotencia total.
   * Regla crítica: Total independencia de puerta (no exige ni altera ingreso de puerta).
   */
  async confirmClass(
    actorId: string,
    schoolId: string,
    input: ConfirmInput,
    options?: { idempotencyKey?: string; correlationId?: string }
  ): Promise<AttendanceRecord> {
    const validated = ConfirmInputSchema.parse(input);
    const isAdmin = await this.assertClassStaff(actorId, schoolId);

    // 1. Idempotencia previa si se envía Idempotency-Key
    const requestHash = createHash('sha256')
      .update(
        canonicalStringify({
          previewId: validated.previewId,
          declaredPunctuality: validated.declaredPunctuality,
          observation: validated.observation,
          declaredArrivalAt: validated.declaredArrivalAt,
        })
      )
      .digest('hex');
    const validation = await this.validateClassPunctualityOrReplay(
      validated, actorId, 'confirmClass', options?.idempotencyKey, requestHash
    );
    if (validation.replayed) return validation.response;

    if (options?.idempotencyKey) {
      const reservation = await this.operationService.reserveOperation(
        this.pool,
        {
          actorId,
          operationName: 'confirmClass',
          idempotencyKey: options.idempotencyKey,
          requestHash,
        }
      );

      if (reservation.status === 'REPLAY' && reservation.httpStatus >= 200 && reservation.httpStatus < 300) {
        return reservation.responseBody as AttendanceRecord;
      }
      if (reservation.status === 'REPLAY') {
        await this.pool
          .query(
            `DELETE FROM app.idempotency_records
             WHERE actor_id = $1 AND operation_name = 'confirmClass' AND idempotency_key = $2 AND state = 'FAILED'`,
            [actorId, options.idempotencyKey]
          )
          .catch(() => {});
        const retryReserve = await this.operationService.reserveOperation(this.pool, {
          actorId,
          operationName: 'confirmClass',
          idempotencyKey: options.idempotencyKey,
          requestHash,
        });
        if (retryReserve.status === 'REPLAY' && retryReserve.httpStatus >= 200 && retryReserve.httpStatus < 300) {
          return retryReserve.responseBody as AttendanceRecord;
        }
      }
    }

    // 2. Transacción y bloqueos en orden canónico: schools FOR SHARE -> class_sessions FOR UPDATE -> scan_previews FOR UPDATE
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(`SELECT pg_advisory_xact_lock_shared(hashtextextended($1,0))`, [`structure:${schoolId}`]);
      await this.assertClassChannelEnabled(schoolId, client, true);

      const previewTargetRes = await client.query(
        `SELECT target_id FROM app.scan_previews WHERE id = $1 AND school_id = $2`,
        [validated.previewId, schoolId]
      );
      if (previewTargetRes.rows.length === 0) {
        throw new NotFoundError('Vista previa de escaneo de aula no encontrada');
      }
      const targetSessionId = previewTargetRes.rows[0].target_id;
      await client.query(
        `SELECT id FROM app.class_sessions WHERE id = $1 AND school_id = $2 FOR UPDATE`,
        [targetSessionId, schoolId]
      );

      // Bloquear y releer scan_preview después de class_sessions (evita deadlock AB-BA)
      const prevRes = await client.query(
        `SELECT sp.*, sc.actor_id as context_actor_id, sc.active as context_active,
                cs.state as session_state, cs.owner_id as session_owner_id,
                cs.ownership_version as session_ownership_version,
                cs.section_id, cs.school_day, cs.schedule_version_id, cs.attendance_ends_at
         FROM app.scan_previews sp
         JOIN app.scan_contexts sc ON sc.id = sp.scan_context_id
         JOIN app.class_sessions cs ON cs.id = sp.target_id
         WHERE sp.id = $1 AND sp.school_id = $2
         FOR UPDATE OF sp`,
        [validated.previewId, schoolId]
      );

      if (prevRes.rows.length === 0) {
        throw new NotFoundError('Vista previa de escaneo de aula no encontrada');
      }

      const preview = prevRes.rows[0];

      if (preview.context !== 'CLASS') {
        throw new ValidationError('La confirmación de aula no acepta vistas previas de puerta');
      }

      if (preview.context_actor_id !== actorId && !isAdmin) {
        throw new ForbiddenError('El contexto de escaneo pertenece a otro operador');
      }

      if (!preview.context_active) {
        throw new ValidationError('El contexto de escaneo ya no se encuentra activo');
      }

      if (preview.session_state !== 'OPEN') {
        throw new ConflictError(
          'La sesión escolar no se encuentra abierta para confirmaciones',
          'SESSION_CLOSED'
        );
      }

      if (preview.session_owner_id !== actorId && !isAdmin) {
        throw new ForbiddenError('El operador no es el propietario actual de la sesión de aula');
      }
      await this.assertSessionAcademicYear(client, schoolId, preview);
      this.assertAulaWindowNotExpired(preview.attendance_ends_at);

      if (preview.state === 'CANCELLED') {
        throw new ConflictError(
          'La vista previa fue cancelada y no puede ser confirmada',
          'CONFLICT'
        );
      }

      if (preview.state === 'CONSUMED') {
        const existingRes = await client.query(
          `SELECT * FROM app.class_results WHERE scan_preview_id = $1 OR id = $2`,
          [preview.id, preview.result_id]
        );
        if (existingRes.rows.length > 0) {
          const rec = this.mapClassResultRow(existingRes.rows[0]);
          await client.query('COMMIT');
          return rec;
        }
        throw new ConflictError('La vista previa ya ha sido confirmada y consumida', 'CONFLICT');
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

      // Validar pertenencia del estudiante a la nómina snapshot de la sesión (app.class_roster)
      const rosterRes = await client.query(
        `SELECT student_id, exempt FROM app.class_roster WHERE session_id = $1 AND student_id = $2`,
        [preview.target_id, preview.student_id]
      );
      if (rosterRes.rows.length === 0) {
        throw new ConflictError(
          'El estudiante no pertenece al padrón snapshot de esta sesión de aula',
          'WRONG_SECTION'
        );
      }

      // Revalidar vigencia de credencial QR activa si aplica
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

      // Revalidar unicidad (máximo un resultado activo por estudiante en la sesión y en la jornada)
      const dupRes = await client.query(
        `SELECT id FROM app.class_results 
         WHERE session_id = $1 AND student_id = $2 AND status = 'ACTIVE'`,
        [preview.target_id, preview.student_id]
      );
      if (dupRes.rows.length > 0) {
        throw new ConflictError(
          'El estudiante ya cuenta con un registro de asistencia confirmado en esta sesión',
          'ALREADY_REGISTERED'
        );
      }

      const dupDayRes = await client.query(
        `SELECT id FROM app.class_results 
         WHERE school_id = $1 AND student_id = $2 AND school_day = $3 AND status = 'ACTIVE'`,
        [schoolId, preview.student_id, preview.school_day]
      );
      if (dupDayRes.rows.length > 0) {
        throw new ConflictError(
          'El estudiante ya cuenta con un registro de asistencia en esta jornada escolar',
          'ALREADY_REGISTERED'
        );
      }

      // La lectura confirma presencia; no demuestra la hora de llegada ni puntualidad de aula.
      const punctuality = 'UNDETERMINED';
      const timeSource = 'NONE';
      const effectiveArrivalAt = null;

      const resultId = randomUUID();

      // 4. Insertar en app.class_results
      this.assertAulaWindowNotExpired(preview.attendance_ends_at);
      await client.query(
        `INSERT INTO app.class_results (
           id, school_id, session_id, scan_context_id, scan_preview_id,
           student_id, school_day, presence, punctuality, justification,
           recorded_at, effective_arrival_at, time_source, method,
           actor_id, observation, status, version, created_at, updated_at
         ) VALUES (
           $1, $2, $3, $4, $5,
           $6, $7, 'PRESENT', $8, 'NONE',
           $9, $10, $11, $12,
           $13, $14, 'ACTIVE', 1, $9, $9
         )`,
        [
          resultId,
          schoolId,
          preview.target_id,
          preview.scan_context_id,
          preview.id,
          preview.student_id,
          preview.school_day,
          punctuality,
          now,
          effectiveArrivalAt,
          timeSource,
          preview.method || 'QR',
          actorId,
          validated.observation || preview.manual_reason || null,
        ]
      );

      // 5. Marcar preview como CONSUMED
      await client.query(
        `UPDATE app.scan_previews
         SET state = 'CONSUMED',
             result_id = $1,
             version = version + 1,
             updated_at = $2
         WHERE id = $3`,
        [resultId, now, preview.id]
      );

      // 6. Emitir evento outbox ClassroomAttendanceRecorded.v1
      const schoolDayStr =
        typeof preview.school_day === 'string'
          ? preview.school_day.slice(0, 10)
          : new Date(preview.school_day).toISOString().slice(0, 10);
      const correlationId = options?.correlationId || randomUUID();
      const eventId = randomUUID();

      const domainEvent: DomainEvent = {
        eventId,
        eventType: 'ClassroomAttendanceRecorded.v1',
        schemaVersion: 1,
        occurredAt: now.toISOString(),
        schoolId,
        aggregateType: 'CLASS_RESULT',
        aggregateId: resultId,
        aggregateVersion: 1,
        correlationId,
        payload: {
          studentId: preview.student_id,
          schoolDay: schoolDayStr,
          context: 'CLASS',
        },
      };

      await this.outboxService.publishEvent(client, domainEvent);

      // 7. Auditoría inmutable append-only
      await client.query(
        `INSERT INTO app.audit_events (
           school_id, actor_id, action, object_type, object_id, correlation_id, reason, details, occurred_at
         ) VALUES ($1, $2, 'CLASSROOM_ATTENDANCE_CONFIRMED', 'CLASS_RESULT', $3, $4, 'Confirmación ordinaria de presencia en aula', $5, $6)`,
        [
          schoolId,
          actorId,
          resultId,
          correlationId,
          JSON.stringify({
            previewId: preview.id,
            sessionId: preview.target_id,
            studentId: preview.student_id,
            punctuality,
            observedAt: preview.observed_at,
          }),
          now,
        ]
      );

      const record: AttendanceRecord = {
        id: resultId,
        context: 'CLASS',
        studentId: preview.student_id,
        schoolDay: schoolDayStr,
        state: 'PRESENT',
        punctuality,
        justification: 'NONE',
        recordedAt: now.toISOString(),
        effectiveArrivalAt,
        timeSource,
        version: 1,
      };

      // 8. Guardar idempotencia si se proporcionó Idempotency-Key
      if (options?.idempotencyKey) {
        await this.operationService.completeOperation(client, {
          actorId,
          operationName: 'confirmClass',
          idempotencyKey: options.idempotencyKey,
          httpStatus: 201,
          resourceId: resultId,
          responseBody: record,
        });
      }

      await client.query('COMMIT');
      return record;
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      if (err instanceof PreviewExpiredError) {
        await this.pool
          .query(
            `UPDATE app.scan_previews SET state = 'EXPIRED', updated_at = $1 WHERE id = $2`,
            [this.clock.now(), validated.previewId]
          )
          .catch(() => {});
      }
      if (options?.idempotencyKey) {
        await this.clearPendingIdempotency(actorId, 'confirmClass', options.idempotencyKey);
      }
      throw err;
    } finally {
      client.release();
    }
  }

  /**
   * Alias de conveniencia para confirmClass (RF-CLA-04).
   */
  async confirmClassPresence(
    actorId: string,
    schoolId: string,
    input: ConfirmInput,
    options?: { idempotencyKey?: string; correlationId?: string }
  ): Promise<AttendanceRecord> {
    return this.confirmClass(actorId, schoolId, input, options);
  }

  /**
   * Obtiene los resultados de asistencia de una sesión de aula (RF-CLA-04, contracts/openapi.yaml).
   */
  async getClassResults(
    actorId: string,
    schoolId: string,
    sessionId: string,
    options?: { limit?: number; cursor?: string }
  ): Promise<AttendanceRecordPage> {
    const isAdmin = await this.assertClassStaff(actorId, schoolId);

    const sessionRes = await this.pool.query(
      `SELECT id, section_id FROM app.class_sessions WHERE id = $1 AND school_id = $2`,
      [sessionId, schoolId]
    );

    if (sessionRes.rows.length === 0) {
      throw new NotFoundError('Sesión de aula no encontrada');
    }

    const session = sessionRes.rows[0];

    if (!isAdmin) {
      const authorizedSections = await this.getAuthorizedSectionIds(actorId, schoolId, false);
      if (!authorizedSections.includes(session.section_id)) {
        throw new ForbiddenError(
          'No tiene autorización para consultar los resultados de esta sección'
        );
      }
    }

    const limit = Math.min(Math.max(options?.limit ?? 50, 1), 100);

    const resultsRes = await this.pool.query(
      `SELECT * FROM app.class_results
       WHERE session_id = $1 AND school_id = $2 AND status = 'ACTIVE'
       ORDER BY recorded_at ASC, id ASC
       LIMIT $3`,
      [sessionId, schoolId, limit]
    );

    const items = resultsRes.rows.map((r) => this.mapClassResultRow(r));

    return {
      items,
      total: items.length,
      nextCursor: undefined,
    };
  }

  /**
   * Obtiene un registro individual de asistencia de aula por su ID (RF-CLA-04).
   */
  async getClassResult(
    actorId: string,
    schoolId: string,
    resultId: string
  ): Promise<AttendanceRecord> {
    const isAdmin = await this.assertClassStaff(actorId, schoolId);

    const res = await this.pool.query(
      `SELECT cr.*, cs.section_id 
       FROM app.class_results cr
       JOIN app.class_sessions cs ON cs.id = cr.session_id
       WHERE cr.id = $1 AND cr.school_id = $2`,
      [resultId, schoolId]
    );

    if (res.rows.length === 0) {
      throw new NotFoundError('Resultado de asistencia en aula no encontrado');
    }

    const row = res.rows[0];

    if (!isAdmin) {
      const authorizedSections = await this.getAuthorizedSectionIds(actorId, schoolId, false);
      if (!authorizedSections.includes(row.section_id)) {
        throw new ForbiddenError(
          'No tiene autorización para consultar este resultado de asistencia'
        );
      }
    }

    return this.mapClassResultRow(row);
  }

  /** Conserva la operación anterior para rechazar nuevas declaraciones de puntualidad de aula. */
  async declarePunctuality(
    actorId: string,
    schoolId: string,
    resultId: string,
    input: DeclarePunctualityInput,
    options?: { correlationId?: string }
  ): Promise<AttendanceRecord> {
    DeclarePunctualityInputSchema.parse(input);

    const isAdmin = await this.assertClassStaff(actorId, schoolId);

    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await this.assertClassChannelEnabled(schoolId, client, true);

      const resResult = await client.query(
        `SELECT cr.*, cs.state AS session_state, cs.owner_id AS session_owner_id, cs.section_id
         FROM app.class_results cr
         JOIN app.class_sessions cs ON cs.id = cr.session_id
         WHERE cr.id = $1 AND cr.school_id = $2 AND cr.status = 'ACTIVE'
         FOR UPDATE OF cr`,
        [resultId, schoolId]
      );

      if (resResult.rows.length === 0) {
        throw new NotFoundError('Resultado de asistencia en aula no encontrado');
      }

      const row = resResult.rows[0];

      if (row.session_state !== 'OPEN') {
        throw new ConflictError(
          'No se puede modificar la puntualidad en una sesión que no se encuentra abierta'
        );
      }

      if (!isAdmin) {
        if (row.session_owner_id !== actorId) {
          throw new ForbiddenError(
            'Solo el docente responsable de la sesión puede declarar o modificar la puntualidad'
          );
        }
      }

      throw new ConflictError('En aula no se registra puntualidad', 'CLASS_PUNCTUALITY_DISABLED');
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      client.release();
    }
  }

  /**
   * Invalida un registro de asistencia en aula en una sesión abierta (RF-CLA-07, TC-CLA-07-P/N).
   * - Permite corregir o retirar un registro erróneo mientras la sesión permanece en estado OPEN.
   * - Requiere concordancia optimista de versión (expectedVersion === row.version); de lo contrario lanza ConflictError.
   * - Requiere sesión en estado OPEN; si la sesión está CLOSED lanza ConflictError.
   * - Exige motivo obligatorio (min 10 caracteres por VersionedReasonSchema).
   * - Solo el propietario actual de la sesión o ADMIN pueden invalidar (ForbiddenError en caso contrario).
   * - Si el registro ya fue invalidado previamente, lanza ConflictError.
   * - Marca status = 'INVALIDATED', presence = 'INVALIDATED', observation = reason, version = version + 1.
   * - Al quedar status = 'INVALIDATED', libera el índice único parcial (status = 'ACTIVE'), regresando al alumno a PENDING.
   * - Registra evento de auditoría append-only CLASSROOM_RESULT_INVALIDATED.
   * - Emite evento de dominio outbox ClassroomAttendanceCorrected.v1.
   * - Soporta idempotencia vía Idempotency-Key.
   */
  async invalidateOpenResult(
    actorId: string,
    schoolId: string,
    resultId: string,
    rawInput: VersionedReason,
    options?: { idempotencyKey?: string; correlationId?: string }
  ): Promise<Ack> {
    const parsed = VersionedReasonSchema.safeParse(rawInput);
    if (!parsed.success) {
      throw new ValidationError(
        parsed.error.errors[0]?.message || 'Datos de rectificación inválidos'
      );
    }
    const input = parsed.data;

    const isAdmin = await this.assertClassStaff(actorId, schoolId);

    if (options?.idempotencyKey) {
      const requestHash = createHash('sha256')
        .update(canonicalStringify({ resultId, input }))
        .digest('hex');

      const reservation = await this.operationService.reserveOperation(
        this.pool,
        {
          actorId,
          operationName: 'invalidateOpenResult',
          idempotencyKey: options.idempotencyKey,
          requestHash,
        }
      );

      if (reservation.status === 'REPLAY') {
        return reservation.responseBody as Ack;
      }
    }

    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await this.assertClassChannelEnabled(schoolId, client, true);

      // Orden canónico: bloquear sesión antes de resultado (evita carrera con closeClassSession)
      const resTarget = await client.query(
        `SELECT session_id FROM app.class_results WHERE id = $1 AND school_id = $2`,
        [resultId, schoolId]
      );
      if (resTarget.rows.length === 0) {
        throw new NotFoundError('Resultado de asistencia en aula no encontrado');
      }
      await client.query(
        `SELECT id FROM app.class_sessions WHERE id = $1 AND school_id = $2 FOR UPDATE`,
        [resTarget.rows[0].session_id, schoolId]
      );

      const resResult = await client.query(
        `SELECT cr.*, cs.state AS session_state, cs.owner_id AS session_owner_id, 
                cs.section_id, cs.school_day AS session_school_day, cs.attendance_ends_at
         FROM app.class_results cr
         JOIN app.class_sessions cs ON cs.id = cr.session_id
         WHERE cr.id = $1 AND cr.school_id = $2
         FOR UPDATE OF cr`,
        [resultId, schoolId]
      );

      if (resResult.rows.length === 0) {
        throw new NotFoundError('Resultado de asistencia en aula no encontrado');
      }

      const row = resResult.rows[0];

      if (row.session_state !== 'OPEN') {
        throw new ConflictError(
          'No se puede rectificar un registro en una sesión que se encuentra cerrada'
        );
      }

      if (!isAdmin) {
        if (row.session_owner_id !== actorId) {
          throw new ForbiddenError(
            'Solo el docente responsable de la sesión puede invalidar un registro'
          );
        }
      }

      this.assertAulaWindowNotExpired(row.attendance_ends_at);
      if (row.status === 'INVALIDATED') {
        throw new ConflictError('El registro de asistencia ya fue invalidado previamente');
      }

      if (row.version !== input.expectedVersion) {
        throw new ConflictError(
          `Conflicto de concurrencia: la versión del registro es ${row.version}, se esperaba ${input.expectedVersion}`
        );
      }

      const now = this.clock.now();
      const nextVersion = row.version + 1;

      await client.query(
        `UPDATE app.class_results
         SET status = 'INVALIDATED',
             presence = 'INVALIDATED',
             observation = $1,
             version = $2,
             updated_at = $3
         WHERE id = $4 AND school_id = $5`,
        [input.reason, nextVersion, now, resultId, schoolId]
      );

      const correlationId = options?.correlationId || randomUUID();

      await client.query(
        `INSERT INTO app.audit_events (
           school_id, actor_id, action, object_type, object_id, correlation_id, reason, details, occurred_at
         ) VALUES ($1, $2, 'CLASSROOM_RESULT_INVALIDATED', 'CLASS_RESULT', $3, $4, $5, $6, $7)`,
        [
          schoolId,
          actorId,
          resultId,
          correlationId,
          input.reason,
          JSON.stringify({
            previousStatus: row.status,
            previousPresence: row.presence,
            previousPunctuality: row.punctuality,
            sessionId: row.session_id,
            studentId: row.student_id,
            reason: input.reason,
            previousVersion: row.version,
            newVersion: nextVersion,
          }),
          now,
        ]
      );

      const schoolDayStr =
        typeof row.school_day === 'string'
          ? row.school_day.slice(0, 10)
          : new Date(row.school_day).toISOString().slice(0, 10);

      const domainEvent: DomainEvent = {
        eventId: randomUUID(),
        eventType: 'ClassroomAttendanceCorrected.v1',
        schemaVersion: 1,
        occurredAt: now.toISOString(),
        schoolId,
        aggregateType: 'CLASS_RESULT',
        aggregateId: resultId,
        aggregateVersion: nextVersion,
        correlationId,
        payload: {
          studentId: row.student_id,
          schoolDay: schoolDayStr,
          context: 'CLASS',
        },
      };

      await this.outboxService.publishEvent(client, domainEvent);

      const ack: Ack = {
        status: 'OK',
        resourceId: resultId,
        version: nextVersion,
      };

      if (options?.idempotencyKey) {
        await this.operationService.completeOperation(client, {
          actorId,
          operationName: 'invalidateOpenResult',
          idempotencyKey: options.idempotencyKey,
          httpStatus: 200,
          resourceId: resultId,
          responseBody: ack,
        });
      }

      await client.query('COMMIT');
      return ack;
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      await this.clearPendingIdempotency(actorId, 'invalidateOpenResult', options?.idempotencyKey);
      throw err;
    } finally {
      client.release();
    }
  }

  /**
   * Alias de rectificación de asistencia de aula antes de cierre (RF-CLA-07).
   */
  async rectifyClassPresence(
    actorId: string,
    schoolId: string,
    resultId: string,
    rawInput: VersionedReason,
    options?: { idempotencyKey?: string; correlationId?: string }
  ): Promise<Ack> {
    return this.invalidateOpenResult(actorId, schoolId, resultId, rawInput, options);
  }

  /**
   * Genera el resumen transaccional previo al cierre de una sesión diaria de aula (RF-CLA-08, TC-CLA-08-P/N).
   * - Solo el docente titular/responsable de la sesión o ADMIN pueden solicitar el resumen.
   * - Valida que la sesión se encuentre en estado OPEN (ConflictError con SESSION_NOT_OPEN si no).
   * - Valida concordancia de versión optimista de la sesión (input.expectedVersion === session.version).
   * - Deshabilita el cierre si existe algún preview QR o manual PENDING para esta sesión (ConflictError con PENDING_SCAN_PREVIEW).
   * - Deshabilita el cierre si existe alguna incidencia operativa activa en aula (ConflictError con REVIEW_REQUIRED).
   * - Calcula los conteos consolidados: present, absent, pending, exempt.
   * - Identifica a los estudiantes sin registro para que el responsable los revise.
   * - Persiste un registro en app.close_previews con TTL de 60 segundos (expiresAt = now + 60s).
   * - Soporta Idempotency-Key.
   */
  async previewClassClose(
    actorId: string,
    schoolId: string,
    sessionId: string,
    rawInput: SessionStartInput,
    options?: { idempotencyKey?: string; correlationId?: string }
  ): Promise<ClosePreview> {
    const input = SessionStartInputSchema.parse(rawInput);
    const isAdmin = await this.assertClassStaff(actorId, schoolId);
    await this.assertClassChannelEnabled(schoolId);

    if (options?.idempotencyKey) {
      const requestHash = createHash('sha256')
        .update(canonicalStringify({ sessionId, input }))
        .digest('hex');

      const reservation = await this.operationService.reserveOperation(
        this.pool,
        {
          actorId,
          operationName: 'previewClassClose',
          idempotencyKey: options.idempotencyKey,
          requestHash,
        }
      );

      if (reservation.status === 'REPLAY') {
        return reservation.responseBody as ClosePreview;
      }
    }

    try {
    const sessionRes = await this.pool.query(
      `SELECT cs.*, sec.name AS section_name, gr.name AS grade_name
       FROM app.class_sessions cs
       JOIN app.sections sec ON sec.id = cs.section_id
       JOIN app.grades gr ON gr.id = sec.grade_id
       WHERE cs.id = $1 AND cs.school_id = $2`,
      [sessionId, schoolId]
    );

    if (sessionRes.rows.length === 0) {
      throw new NotFoundError('Sesión de aula no encontrada');
    }

    const session = sessionRes.rows[0];

    if (session.state !== 'OPEN') {
      throw new ConflictError(
        'No se puede generar resumen de cierre para una sesión que no se encuentra abierta',
        'SESSION_NOT_OPEN'
      );
    }

    if (!isAdmin) {
      if (session.owner_id !== actorId) {
        throw new ForbiddenError(
          'Solo el docente responsable de la sesión puede solicitar el resumen de cierre'
        );
      }
    }
    this.assertAulaWindowNotExpired(session.attendance_ends_at);

    if (session.version !== input.expectedVersion) {
      throw new ConflictError(
        `Conflicto de concurrencia: la versión de la sesión es ${session.version}, se esperaba ${input.expectedVersion}`,
        'VERSION_CONFLICT'
      );
    }

    const now = this.clock.now();

    // 1. Deshabilitar cierre si hay preview QR o manual pendiente de confirmación
    const pendingScanRes = await this.pool.query(
      `SELECT id FROM app.scan_previews
       WHERE target_id = $1 AND school_id = $2 AND context = 'CLASS'
         AND state = 'PENDING' AND expires_at > $3
       LIMIT 1`,
      [sessionId, schoolId, now]
    );

    if (pendingScanRes.rows.length > 0) {
      throw new ConflictError(
        'No se puede preparar el cierre mientras exista un escaneo o registro pendiente de confirmación',
        'PENDING_SCAN_PREVIEW'
      );
    }

    // 2. Deshabilitar cierre si hay incidencia operativa activa en aula
    const activeIncidentRes = await this.pool.query(
      `SELECT id FROM app.operational_incidents
       WHERE school_id = $1 AND context IN ('CLASS', 'BOTH')
         AND scope_id = $2 AND status = 'ACTIVE'
       LIMIT 1`,
      [schoolId, sessionId]
    );

    if (activeIncidentRes.rows.length > 0) {
      throw new ConflictError(
        'Existe una incidencia operativa activa que bloquea la preparación del cierre',
        'REVIEW_REQUIRED'
      );
    }

    // 3. Padrón esperado inmutable de la sesión
    const rosterRes = await this.pool.query(
      `SELECT cr.student_id, cr.exempt, cr.exemption_reason,
              stu.id, stu.code, stu.given_names, stu.family_names
       FROM app.class_roster cr
       JOIN app.students stu ON stu.id = cr.student_id
       WHERE cr.session_id = $1 AND cr.school_id = $2
       ORDER BY stu.family_names ASC, stu.given_names ASC`,
      [sessionId, schoolId]
    );

    // 4. Resultados de asistencia activos
    const resultsRes = await this.pool.query(
      `SELECT student_id, presence, punctuality, status
       FROM app.class_results
       WHERE session_id = $1 AND school_id = $2 AND status = 'ACTIVE'`,
      [sessionId, schoolId]
    );

    const resultsByStudent = new Map<string, any>(
      resultsRes.rows.map((r) => [r.student_id, r])
    );

    let presentCount = 0;
    let absentCount = 0;
    let pendingCount = 0;
    let exemptCount = 0;

    const notRegistered: StudentMini[] = [];
    const unregisteredStudentIds: string[] = [];

    for (const rStudent of rosterRes.rows) {
      const studentId = rStudent.student_id;
      const result = resultsByStudent.get(studentId);

      if (rStudent.exempt) {
        exemptCount++;
      } else if (result) {
        if (result.presence === 'PRESENT') {
          presentCount++;
        } else if (result.presence === 'EXEMPT') {
          exemptCount++;
        } else if (result.presence === 'ABSENT') {
          absentCount++;
        } else {
          pendingCount++;
          unregisteredStudentIds.push(studentId);
          notRegistered.push({
            id: studentId,
            code: rStudent.code,
            displayName: `${rStudent.family_names}, ${rStudent.given_names}`,
            sectionLabel: `${session.grade_name} "${session.section_name}"`,
            photoUrl: null,
          });
        }
      } else {
        pendingCount++;
        unregisteredStudentIds.push(studentId);
        notRegistered.push({
          id: studentId,
          code: rStudent.code,
          displayName: `${rStudent.family_names}, ${rStudent.given_names}`,
          sectionLabel: `${session.grade_name} "${session.section_name}"`,
          photoUrl: null,
        });
      }
    }

    if (this.studentService) {
      for (const item of notRegistered) {
        try {
          const photo = await this.studentService.getSignedPhotoUrl(actorId, schoolId, item.id, {
            ttlSeconds: 60,
            isThumbnail: true,
          });
          item.photoUrl = photo.thumbnailUrl || photo.url;
        } catch {
          item.photoUrl = null;
        }
      }
    }

    unregisteredStudentIds.sort();
    const unregisteredIdsHash = createHash('sha256')
      .update(JSON.stringify(unregisteredStudentIds))
      .digest('hex');

    const previewId = randomUUID();
    const expiresAt = new Date(now.getTime() + 60 * 1000);

    const counts: CloseCounts = {
      present: presentCount,
      absent: absentCount,
      pending: pendingCount,
      exempt: exemptCount,
    };

    await this.pool.query(
      `INSERT INTO app.close_previews (
         id, school_id, session_id, session_version, roster_version,
         counts, absent_student_ids, absent_ids_hash, created_by,
         created_at, expires_at, state, version
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, 'PENDING', 1)`,
      [
        previewId,
        schoolId,
        sessionId,
        session.version,
        session.roster_version,
        JSON.stringify({ ...counts, closurePolicy: 'NO_CLASS_ABSENCE_V1' }),
        JSON.stringify(unregisteredStudentIds),
        unregisteredIdsHash,
        actorId,
        now,
        expiresAt,
      ]
    );

    const closePreview: ClosePreview = {
      id: previewId,
      sessionId,
      sessionVersion: session.version,
      rosterVersion: session.roster_version,
      counts,
      notRegistered,
      expiresAt: expiresAt.toISOString(),
    };

    if (options?.idempotencyKey) {
      await this.operationService.completeOperation(this.pool, {
        actorId,
        operationName: 'previewClassClose',
        idempotencyKey: options.idempotencyKey,
        httpStatus: 201,
        resourceId: previewId,
        responseBody: closePreview,
      });
    }

    return closePreview;
    } catch (err) {
      await this.clearPendingIdempotency(actorId, 'previewClassClose', options?.idempotencyKey);
      throw err;
    }
  }

  /**
   * Alias de resumen de cierre de aula (RF-CLA-08).
   */
  async previewClassClosure(
    actorId: string,
    schoolId: string,
    sessionId: string,
    rawInput: SessionStartInput,
    options?: { idempotencyKey?: string; correlationId?: string }
  ): Promise<ClosePreview> {
    return this.previewClassClose(actorId, schoolId, sessionId, rawInput, options);
  }

  /**
   * Cierra atómicamente la sesión diaria de asistencia en aula (RF-CLA-09, TC-CLA-09-P/N).
   * - Requiere closePreviewId válido y expectedVersion correspondiente al snapshot revisado.
   * - Serializa cierre mediante SELECT FOR UPDATE de la fila de sesión.
   * - Rechaza si la sesión no está en estado OPEN (SESSION_NOT_OPEN).
   * - Rechaza si el resumen de cierre ha caducado (PREVIEW_EXPIRED) o ya fue consumido (CLOSE_PREVIEW_STALE).
   * - Rechaza si la sesión o el padrón cambiaron de versión tras emitir el resumen (CLOSE_PREVIEW_STALE).
   * - Mantiene sin registro a los estudiantes pendientes; no genera faltas de aula.
   * - Preserva intactos los resultados previamente comprometidos.
   * - Transiciona el estado de la sesión a CLOSED, registrando closed_by y closed_at.
   * - Marca el close_preview como CONSUMED.
   * - Emite evento outbox ClassroomSessionClosed.v1.
   * - Registra evento de auditoría append-only CLASSROOM_SESSION_CLOSED.
   * - Soporta Idempotency-Key.
   */
  async closeClassSession(
    actorId: string,
    schoolId: string,
    sessionId: string,
    rawInput: CloseInput,
    options?: { idempotencyKey?: string; correlationId?: string }
  ): Promise<ClassSessionView> {
    const input = CloseInputSchema.parse(rawInput);
    const isAdmin = await this.assertClassStaff(actorId, schoolId);

    if (options?.idempotencyKey) {
      const requestHash = createHash('sha256')
        .update(canonicalStringify({ sessionId, input }))
        .digest('hex');

      const reservation = await this.operationService.reserveOperation(
        this.pool,
        {
          actorId,
          operationName: 'closeClassSession',
          idempotencyKey: options.idempotencyKey,
          requestHash,
        }
      );

      if (reservation.status === 'REPLAY') {
        return reservation.responseBody as ClassSessionView;
      }
    }

    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await this.assertClassChannelEnabled(schoolId, client, true);

      // 1. Bloqueo de fila de sesión para serializar el cierre
      const sessionRes = await client.query(
        `SELECT * FROM app.class_sessions
         WHERE id = $1 AND school_id = $2
         FOR UPDATE`,
        [sessionId, schoolId]
      );

      if (sessionRes.rows.length === 0) {
        throw new NotFoundError('Sesión de aula no encontrada');
      }

      const session = sessionRes.rows[0];

      if (session.state !== 'OPEN') {
        throw new ConflictError(
          'No se puede cerrar una sesión que no se encuentra abierta',
          'SESSION_NOT_OPEN'
        );
      }

      if (!isAdmin) {
        if (session.owner_id !== actorId) {
          throw new ForbiddenError(
            'Solo el docente responsable de la sesión puede realizar el cierre'
          );
        }
      }
      this.assertAulaWindowNotExpired(session.attendance_ends_at);

      if (session.version !== input.expectedVersion) {
        throw new ConflictError(
          `Conflicto de concurrencia: la versión actual de la sesión es ${session.version}, se esperaba ${input.expectedVersion}`,
          'CLOSE_PREVIEW_STALE'
        );
      }

      const now = this.clock.now();

      // 2. Recuperar y validar el resumen de cierre
      const previewRes = await client.query(
        `SELECT * FROM app.close_previews
         WHERE id = $1 AND session_id = $2 AND school_id = $3
         FOR UPDATE`,
        [input.closePreviewId, sessionId, schoolId]
      );

      if (previewRes.rows.length === 0) {
        throw new NotFoundError('Resumen de cierre no encontrado');
      }

      const preview = previewRes.rows[0];

      if (preview.state !== 'PENDING') {
        throw new ConflictError(
          'El resumen de cierre ya fue consumido o no se encuentra vigente',
          'CLOSE_PREVIEW_STALE'
        );
      }

      if (new Date(preview.expires_at) < now) {
        throw new PreviewExpiredError(
          'El resumen de cierre ha caducado. Genere un nuevo resumen antes de confirmar.'
        );
      }

      if (preview.session_version !== session.version) {
        throw new ConflictError(
          'La versión de la sesión ha cambiado desde que se emitió el resumen de cierre',
          'CLOSE_PREVIEW_STALE'
        );
      }

      if (preview.roster_version !== session.roster_version) {
        throw new ConflictError(
          'El padrón de la sesión ha cambiado desde que se emitió el resumen de cierre',
          'CLOSE_PREVIEW_STALE'
        );
      }

      const previewCounts = typeof preview.counts === 'string' ? JSON.parse(preview.counts) : preview.counts;
      if (previewCounts?.closurePolicy !== 'NO_CLASS_ABSENCE_V1') {
        throw new ConflictError(
          'El resumen utiliza una regla anterior. Genere un nuevo resumen antes de cerrar.',
          'CLOSE_PREVIEW_STALE'
        );
      }

      const pendingScan = await client.query(
        `SELECT id FROM app.scan_previews
         WHERE target_id = $1 AND school_id = $2 AND context = 'CLASS'
           AND state = 'PENDING' AND expires_at > $3 LIMIT 1`,
        [sessionId, schoolId, now]
      );
      if (pendingScan.rows.length > 0) {
        throw new ConflictError(
          'Hay un registro pendiente de confirmación. Revíselo antes de cerrar.',
          'PENDING_SCAN_PREVIEW'
        );
      }

      const activeIncident = await client.query(
        `SELECT id FROM app.operational_incidents
         WHERE school_id = $1 AND context IN ('CLASS', 'BOTH')
           AND scope_id = $2 AND status = 'ACTIVE' LIMIT 1`,
        [schoolId, sessionId]
      );
      if (activeIncident.rows.length > 0) {
        throw new ConflictError('Hay una incidencia de aula que requiere revisión antes del cierre.', 'REVIEW_REQUIRED');
      }

      // 3. Obtener el padrón esperado y los resultados activos
      const rosterRes = await client.query(
        `SELECT cr.student_id, cr.exempt
         FROM app.class_roster cr
         WHERE cr.session_id = $1 AND cr.school_id = $2`,
        [sessionId, schoolId]
      );

      const resultsRes = await client.query(
        `SELECT student_id, presence, status
         FROM app.class_results
         WHERE session_id = $1 AND school_id = $2 AND status = 'ACTIVE'`,
        [sessionId, schoolId]
      );

      const resultsByStudent = new Map<string, any>(
        resultsRes.rows.map((r) => [r.student_id, r])
      );

      const correlationId = options?.correlationId || randomUUID();
      const schoolDayStr =
        typeof session.school_day === 'string'
          ? session.school_day.slice(0, 10)
          : new Date(session.school_day).toISOString().slice(0, 10);

      // El resumen debe seguir describiendo el mismo padrón y los mismos resultados.
      const currentCounts: CloseCounts = { present: 0, absent: 0, pending: 0, exempt: 0 };
      const unregisteredIds: string[] = [];
      for (const student of rosterRes.rows) {
        const result = resultsByStudent.get(student.student_id);
        if (student.exempt || result?.presence === 'EXEMPT') {
          currentCounts.exempt++;
        } else if (result?.presence === 'PRESENT') {
          currentCounts.present++;
        } else if (result?.presence === 'ABSENT') {
          currentCounts.absent++;
        } else {
          currentCounts.pending++;
          unregisteredIds.push(student.student_id);
        }
      }
      unregisteredIds.sort();
      const currentHash = createHash('sha256').update(JSON.stringify(unregisteredIds)).digest('hex');
      const countsChanged = (Object.keys(currentCounts) as Array<keyof CloseCounts>)
        .some((key) => currentCounts[key] !== previewCounts[key]);
      if (currentHash !== preview.absent_ids_hash || countsChanged) {
        throw new ConflictError(
          'La lista cambió después del resumen. Revísela nuevamente antes de cerrar.',
          'CLOSE_PREVIEW_STALE'
        );
      }
      // Sin resultado de presencia significa «No registrado»; no se inserta una falta.
      // 5. Finalizar contextos de escaneo abiertos y cancelar previews pendientes
      this.assertAulaWindowNotExpired(session.attendance_ends_at);
      await client.query(
        `UPDATE app.scan_contexts
         SET active = FALSE, ended_at = $1, updated_at = $1
         WHERE class_session_id = $2 AND school_id = $3 AND (active = TRUE OR ended_at IS NULL)`,
        [now, sessionId, schoolId]
      );

      await client.query(
        `UPDATE app.scan_previews
         SET state = 'CANCELLED', updated_at = $1
         WHERE target_id = $2 AND school_id = $3 AND state = 'PENDING'`,
        [now, sessionId, schoolId]
      );

      // 6. Marcar close_preview como CONSUMED
      await client.query(
        `UPDATE app.close_previews
         SET state = 'CONSUMED', consumed_at = $1, version = version + 1
         WHERE id = $2 AND school_id = $3`,
        [now, input.closePreviewId, schoolId]
      );

      // 7. Transicionar la sesión de aula a CLOSED
      const newSessionVersion = session.version + 1;
      const closureCycle = Number(session.closure_cycle ?? 1);
      const closureEntry = {
        cycle: closureCycle,
        closedBy: actorId,
        closedAt: now.toISOString(),
      };
      await client.query(
        `UPDATE app.class_sessions
         SET state = 'CLOSED',
             closed_by = $1,
             closed_at = $2,
             closure_history = COALESCE(closure_history, '[]'::jsonb) || $3::jsonb,
             version = $4,
             updated_at = $2
         WHERE id = $5 AND school_id = $6`,
        [actorId, now, JSON.stringify([closureEntry]), newSessionVersion, sessionId, schoolId]
      );

      // 8. Emitir evento outbox ClassroomSessionClosed.v1
      const sessionClosedEvent: DomainEvent = {
        eventId: randomUUID(),
        eventType: 'ClassroomSessionClosed.v1',
        schemaVersion: 1,
        occurredAt: now.toISOString(),
        schoolId,
        aggregateType: 'CLASS_SESSION',
        aggregateId: sessionId,
        aggregateVersion: newSessionVersion,
        correlationId,
        payload: {
          sessionId,
          schoolDay: schoolDayStr,
          closureCycle: Number(session.closure_cycle ?? 1),
        },
      };

      await this.outboxService.publishEvent(client, sessionClosedEvent);

      // 9. Auditoría inmutable append-only del cierre
      await client.query(
        `INSERT INTO app.audit_events (
           school_id, actor_id, action, object_type, object_id, correlation_id, reason, details, occurred_at
         ) VALUES ($1, $2, 'CLASSROOM_SESSION_CLOSED', 'CLASS_SESSION', $3, $4, 'Cierre definitivo de sesión diaria de aula', $5, $6)`,
        [
          schoolId,
          actorId,
          sessionId,
          correlationId,
          JSON.stringify({
            closePreviewId: input.closePreviewId,
            previousVersion: session.version,
            newVersion: newSessionVersion,
            closedAt: now.toISOString(),
          }),
          now,
        ]
      );

      const closedRow = (
        await client.query(
          `SELECT cs.*, sec.name AS section_name, gr.name AS grade_name, sh.name AS shift_name,
                  acc.given_names AS owner_given_names, acc.family_names AS owner_family_names
           FROM app.class_sessions cs
           JOIN app.sections sec ON sec.id = cs.section_id
           JOIN app.grades gr ON gr.id = sec.grade_id
           JOIN app.shifts sh ON sh.id = sec.shift_id
           LEFT JOIN app.accounts acc ON acc.id = cs.owner_id
           WHERE cs.id = $1 AND cs.school_id = $2`,
          [sessionId, schoolId]
        )
      ).rows[0];
      const closedView = this.mapSessionRow(closedRow);

      if (options?.idempotencyKey) {
        await this.operationService.completeOperation(client, {
          actorId,
          operationName: 'closeClassSession',
          idempotencyKey: options.idempotencyKey,
          httpStatus: 200,
          resourceId: sessionId,
          responseBody: closedView,
        });
      }

      await client.query('COMMIT');

      return closedView;
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      await this.clearPendingIdempotency(actorId, 'closeClassSession', options?.idempotencyKey);
      throw err;
    } finally {
      client.release();
    }
  }

  /**
   * Propone una transferencia de titularidad de la sesión de aula a otro docente o administrador (RF-CLA-10).
   * - Requiere sesión en estado OPEN.
   * - Solo el propietario actual o un usuario ADMIN pueden solicitar la transferencia.
   * - Concurrencia optimista: session.version === input.expectedVersion.
   * - Valida que el receptor sea un usuario activo con rol TEACHER o ADMIN en la misma escuela.
   * - Rechaza transferencia al propietario actual.
   * - Rechaza si ya existe una transferencia pendiente para esta sesión.
   * - Registra la solicitud en app.session_transfers con estado PENDING.
   * - Soporta Idempotency-Key.
   */
  async requestTransfer(
    actorId: string,
    schoolId: string,
    sessionId: string,
    rawInput: TransferInput,
    options?: { idempotencyKey?: string; correlationId?: string }
  ): Promise<TransferView> {
    const input = TransferInputSchema.parse(rawInput);
    const isAdmin = await this.assertClassStaff(actorId, schoolId);

    if (options?.idempotencyKey) {
      const requestHash = createHash('sha256')
        .update(canonicalStringify({ sessionId, input }))
        .digest('hex');

      const reservation = await this.operationService.reserveOperation(
        this.pool,
        {
          actorId,
          operationName: 'requestTransfer',
          idempotencyKey: options.idempotencyKey,
          requestHash,
        }
      );

      if (reservation.status === 'REPLAY') {
        return reservation.responseBody as TransferView;
      }
    }

    const today = this.clock.todaySchoolDay();

    // Validar receptor elegible (TEACHER o ADMIN con cuenta activa en la escuela)
    const recipientRes = await this.pool.query(
      `SELECT r.role
       FROM app.account_roles r
       JOIN app.accounts a ON a.id = r.account_id AND a.active = TRUE
       WHERE r.account_id = $1
         AND r.school_id = $2
         AND r.role IN ('ADMIN', 'TEACHER')
         AND r.valid_from <= $3
         AND (r.valid_to IS NULL OR r.valid_to >= $3)`,
      [input.toAccountId, schoolId, today]
    );

    if (recipientRes.rows.length === 0) {
      throw new ValidationError(
        'El usuario receptor no es elegible: debe ser un docente o administrador activo en esta institución'
      );
    }

    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await this.assertClassChannelEnabled(schoolId, client, true);

      const sessionRes = await client.query(
        `SELECT * FROM app.class_sessions
         WHERE id = $1 AND school_id = $2
         FOR UPDATE`,
        [sessionId, schoolId]
      );

      if (sessionRes.rows.length === 0) {
        throw new NotFoundError('Sesión de aula no encontrada');
      }

      const session = sessionRes.rows[0];

      if (session.state !== 'OPEN') {
        throw new ConflictError(
          'No se puede solicitar transferencia de una sesión que no se encuentra abierta',
          'SESSION_NOT_OPEN'
        );
      }

      if (!isAdmin && session.owner_id !== actorId) {
        throw new ForbiddenError(
          'Solo el docente titular actual o un administrador pueden proponer la transferencia de la sesión'
        );
      }

      this.assertAulaWindowNotExpired(session.attendance_ends_at);
      if (session.version !== input.expectedVersion) {
        throw new ConflictError(
          `Conflicto de concurrencia: la versión de la sesión es ${session.version}, se esperaba ${input.expectedVersion}`,
          'VERSION_CONFLICT'
        );
      }

      if (session.owner_id === input.toAccountId) {
        throw new ValidationError(
          'No se puede transferir la sesión al docente que ya es su titular'
        );
      }

      // Validar si ya existe una transferencia PENDING para esta sesión
      const pendingRes = await client.query(
        `SELECT id FROM app.session_transfers
         WHERE session_id = $1 AND state = 'PENDING'`,
        [sessionId]
      );

      if (pendingRes.rows.length > 0) {
        throw new ConflictError(
          'Ya existe una propuesta de transferencia pendiente para esta sesión de aula',
          'TRANSFER_ALREADY_PENDING'
        );
      }

      const transferId = randomUUID();
      const now = this.clock.now();
      const correlationId = options?.correlationId ?? randomUUID();

      await client.query(
        `INSERT INTO app.session_transfers (
           id, school_id, session_id, from_account_id, to_account_id,
           state, reason, created_by, version, created_at, updated_at
         ) VALUES (
           $1, $2, $3, $4, $5,
           'PENDING', $6, $7, 1, $8, $8
         )`,
        [
          transferId,
          schoolId,
          sessionId,
          session.owner_id,
          input.toAccountId,
          input.reason,
          actorId,
          now,
        ]
      );

      // Auditoría append-only
      await client.query(
        `INSERT INTO app.audit_events (
           school_id, actor_id, action, object_type, object_id, correlation_id, reason, details, occurred_at
         ) VALUES ($1, $2, 'CLASSROOM_TRANSFER_REQUESTED', 'SESSION_TRANSFER', $3, $4, $5, $6, $7)`,
        [
          schoolId,
          actorId,
          transferId,
          correlationId,
          input.reason,
          JSON.stringify({
            sessionId,
            fromAccountId: session.owner_id,
            toAccountId: input.toAccountId,
          }),
          now,
        ]
      );

      await client.query('COMMIT');

      const transferView: TransferView = {
        id: transferId,
        sessionId,
        fromAccountId: session.owner_id,
        toAccountId: input.toAccountId,
        state: 'PENDING',
        reason: input.reason,
        version: 1,
      };

      if (options?.idempotencyKey) {
        await this.operationService.completeOperation(this.pool, {
          actorId,
          operationName: 'requestTransfer',
          idempotencyKey: options.idempotencyKey,
          httpStatus: 201,
          resourceId: transferId,
          responseBody: transferView,
        });
      }

      return transferView;
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      client.release();
    }
  }

  /**
   * Acepta una transferencia de titularidad de la sesión de aula (RF-CLA-10).
   * - Solo el receptor asignado (to_account_id) o un usuario ADMIN pueden aceptar la transferencia.
   * - Valida que la sesión siga en estado OPEN.
   * - Concurrencia optimista sobre la sesión o la transferencia.
   * - Actualiza de forma atómica:
   *   - owner_id = to_account_id
   *   - ownership_version = ownership_version + 1
   *   - version = version + 1
   *   - transfer.state = 'ACCEPTED', accepted_at = now
   * - Invalida y cancela inmediatamente todos los previews QR y de cierre pendientes de la sesión (state = 'CANCELLED').
   * - Cierra todos los contextos de escaneo activos del propietario anterior.
   * - Emite evento outbox ClassroomSessionOwnershipTransferred.v1.
   * - Registra evento de auditoría append-only CLASSROOM_SESSION_TRANSFERRED.
   * - Soporta Idempotency-Key.
   */
  async acceptTransfer(
    actorId: string,
    schoolId: string,
    transferId: string,
    rawInput: SessionStartInput,
    options?: { idempotencyKey?: string; correlationId?: string }
  ): Promise<ClassSessionView> {
    const input = SessionStartInputSchema.parse(rawInput);
    const isAdmin = await this.assertClassStaff(actorId, schoolId);
    await this.assertClassChannelEnabled(schoolId);

    if (options?.idempotencyKey) {
      const requestHash = createHash('sha256')
        .update(canonicalStringify({ transferId, input }))
        .digest('hex');

      const reservation = await this.operationService.reserveOperation(
        this.pool,
        {
          actorId,
          operationName: 'acceptTransfer',
          idempotencyKey: options.idempotencyKey,
          requestHash,
        }
      );

      if (reservation.status === 'REPLAY') {
        return reservation.responseBody as ClassSessionView;
      }
    }

    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await this.assertClassChannelEnabled(schoolId, client, true);

      // Orden canónico: resolver receptor y adquirir class-owner ANTES de bloquear class_sessions (evita deadlock AB-BA)
      const transferTargetRes = await client.query(
        `SELECT session_id, to_account_id FROM app.session_transfers WHERE id = $1 AND school_id = $2`,
        [transferId, schoolId]
      );
      if (transferTargetRes.rows.length === 0) {
        throw new NotFoundError('Propuesta de transferencia no encontrada');
      }
      const targetRecipientId = transferTargetRes.rows[0].to_account_id;
      const recipientRolesRes = await client.query(
        `SELECT r.role
         FROM app.account_roles r
         JOIN app.accounts a ON a.id = r.account_id AND a.active = TRUE
         WHERE r.account_id = $1 AND r.school_id = $2
           AND r.valid_from <= $3 AND (r.valid_to IS NULL OR r.valid_to >= $3)`,
        [targetRecipientId, schoolId, this.clock.todaySchoolDay()]
      );
      const recipientIsAdmin = recipientRolesRes.rows.some((r) => r.role === 'ADMIN');
      if (!recipientIsAdmin) {
        await client.query(`SELECT pg_advisory_xact_lock(hashtextextended($1,0))`, [
          `class-owner:${schoolId}:${targetRecipientId}`,
        ]);
      }

      const sessionRes = await client.query(
        `SELECT * FROM app.class_sessions
         WHERE id = $1 AND school_id = $2
         FOR UPDATE`,
        [transferTargetRes.rows[0].session_id, schoolId]
      );
      if (sessionRes.rows.length === 0) {
        throw new NotFoundError('Sesión de aula no encontrada');
      }

      const transferRes = await client.query(
        `SELECT * FROM app.session_transfers
         WHERE id = $1 AND school_id = $2
         FOR UPDATE`,
        [transferId, schoolId]
      );

      if (transferRes.rows.length === 0) {
        throw new NotFoundError('Propuesta de transferencia no encontrada');
      }

      const transfer = transferRes.rows[0];

      if (transfer.state !== 'PENDING') {
        throw new ConflictError(
          'La transferencia no se encuentra en estado pendiente de aceptación',
          'TRANSFER_NOT_PENDING'
        );
      }

      if (!isAdmin && transfer.to_account_id !== actorId) {
        throw new ForbiddenError(
          'Solo el docente receptor asignado o un administrador pueden aceptar la transferencia'
        );
      }

      const session = sessionRes.rows[0];

      if (session.state !== 'OPEN') {
        throw new ConflictError(
          'No se puede aceptar la transferencia de una sesión que ya no está abierta',
          'SESSION_NOT_OPEN'
        );
      }

      this.assertAulaWindowNotExpired(session.attendance_ends_at);
      if (session.version !== input.expectedVersion) {
        throw new ConflictError(
          `Conflicto de concurrencia: la versión de la sesión es ${session.version}, se esperaba ${input.expectedVersion}`,
          'VERSION_CONFLICT'
        );
      }

      // DEC-21: si el receptor no es ADMIN, no puede acumular más de 1 lista OPEN simultánea
      if (!recipientIsAdmin) {
        const otherOpenRes = await client.query(
          `SELECT id FROM app.class_sessions
           WHERE school_id = $1 AND school_day = $2 AND owner_id = $3 AND state = 'OPEN' AND id <> $4
             AND (attendance_ends_at IS NULL OR attendance_ends_at > $5)
           LIMIT 1`,
          [schoolId, session.school_day, transfer.to_account_id, session.id, this.clock.now()]
        );
        if (otherOpenRes.rows.length > 0) {
          throw new ConflictError(
            'El docente receptor ya tiene otra lista de aula abierta en este momento.',
            'TEACHER_ALREADY_HAS_OPEN_SESSION'
          );
        }
      }

      const now = this.clock.now();
      const correlationId = options?.correlationId ?? randomUUID();
      const newOwnershipVersion = session.ownership_version + 1;
      const newSessionVersion = session.version + 1;

      // Actualizar sesión con nuevo dueño e incremento de ownership_version
      await client.query(
        `UPDATE app.class_sessions
         SET owner_id = $1,
             ownership_version = $2,
             version = $3,
             updated_at = $4
         WHERE id = $5`,
        [transfer.to_account_id, newOwnershipVersion, newSessionVersion, now, session.id]
      );

      // Actualizar transferencia como ACCEPTED
      await client.query(
        `UPDATE app.session_transfers
         SET state = 'ACCEPTED',
             accepted_at = $1,
             version = version + 1,
             updated_at = $1
         WHERE id = $2`,
        [now, transferId]
      );

      // Cancelar todos los scan_previews e invalidar close_previews previos de la sesión
      await client.query(
        `UPDATE app.scan_previews
         SET state = 'CANCELLED',
             updated_at = $1
         WHERE target_id = $2 AND context = 'CLASS' AND state = 'PENDING'`,
        [now, session.id]
      );

      await client.query(
        `UPDATE app.close_previews
         SET state = 'CANCELLED'
         WHERE session_id = $1 AND state = 'PENDING'`,
        [session.id]
      );

      // Desactivar contextos de escaneo del propietario anterior
      await client.query(
        `UPDATE app.scan_contexts
         SET active = false,
             ended_at = $1
         WHERE class_session_id = $2 AND active = true`,
        [now, session.id]
      );


      // Auditoría append-only
      await client.query(
        `INSERT INTO app.audit_events (
           school_id, actor_id, action, object_type, object_id, correlation_id, reason, details, occurred_at
         ) VALUES ($1, $2, 'CLASSROOM_SESSION_TRANSFERRED', 'CLASS_SESSION', $3, $4, $5, $6, $7)`,
        [
          schoolId,
          actorId,
          session.id,
          correlationId,
          transfer.reason,
          JSON.stringify({
            transferId,
            previousOwnerId: transfer.from_account_id,
            newOwnerId: transfer.to_account_id,
            newOwnershipVersion,
          }),
          now,
        ]
      );

      await client.query('COMMIT');

      const updatedSession = await this.getClassSession(actorId, schoolId, session.id);

      if (options?.idempotencyKey) {
        await this.operationService.completeOperation(this.pool, {
          actorId,
          operationName: 'acceptTransfer',
          idempotencyKey: options.idempotencyKey,
          httpStatus: 200,
          resourceId: session.id,
          responseBody: updatedSession,
        });
      }

      return updatedSession;
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      client.release();
    }
  }

  /**
   * Toma de control administrativa directa de una sesión de aula abierta (RF-CLA-10).
   * - Exclusivo para usuarios con rol ADMIN (ADMIN_MFA).
   * - Requiere motivo obligatorio (input.reason).
   * - Concurrencia optimista: session.version === input.expectedVersion.
   * - Valida que la sesión esté en estado OPEN.
   * - Valida que toAccountId sea un docente o administrador válido en la escuela.
   * - Transfiere la titularidad inmediatamente sin requerir aceptación previa.
   * - Cancela cualquier transferencia PENDING previa.
   * - Invalida y cancela previews QR/cierre pendientes y cierra contextos de escaneo activos del dueño previo.
   * - Registra registro en app.session_transfers con estado ACCEPTED.
   * - Emite evento outbox ClassroomSessionTakeoverCompleted.v1.
   * - Registra evento de auditoría append-only CLASSROOM_SESSION_TAKEOVER.
   * - Soporta Idempotency-Key.
   */
  async takeOverSession(
    actorId: string,
    schoolId: string,
    sessionId: string,
    rawInput: TransferInput,
    options?: { idempotencyKey?: string; correlationId?: string }
  ): Promise<ClassSessionView> {
    const input = TransferInputSchema.parse(rawInput);
    const isAdmin = await this.assertClassStaff(actorId, schoolId);

    if (!isAdmin) {
      throw new ForbiddenError(
        'Acción exclusiva para administradores: la toma de control de aula requiere perfil ADMIN'
      );
    }

    if (options?.idempotencyKey) {
      const requestHash = createHash('sha256')
        .update(canonicalStringify({ sessionId, input }))
        .digest('hex');

      const reservation = await this.operationService.reserveOperation(
        this.pool,
        {
          actorId,
          operationName: 'takeOverSession',
          idempotencyKey: options.idempotencyKey,
          requestHash,
        }
      );

      if (reservation.status === 'REPLAY') {
        return reservation.responseBody as ClassSessionView;
      }
    }

    const today = this.clock.todaySchoolDay();

    // Validar receptor elegible (TEACHER o ADMIN con cuenta activa en la escuela)
    const recipientRes = await this.pool.query(
      `SELECT r.role
       FROM app.account_roles r
       JOIN app.accounts a ON a.id = r.account_id AND a.active = TRUE
       WHERE r.account_id = $1
         AND r.school_id = $2
         AND r.role IN ('ADMIN', 'TEACHER')
         AND r.valid_from <= $3
         AND (r.valid_to IS NULL OR r.valid_to >= $3)`,
      [input.toAccountId, schoolId, today]
    );

    if (recipientRes.rows.length === 0) {
      throw new ValidationError(
        'El usuario receptor no es elegible: debe ser un docente o administrador activo en esta institución'
      );
    }

    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await this.assertClassChannelEnabled(schoolId, client, true);

      // Orden canónico: adquirir class-owner ANTES de bloquear class_sessions (evita deadlock AB-BA)
      const recipientIsAdmin = recipientRes.rows.some((r) => r.role === 'ADMIN');
      if (!recipientIsAdmin) {
        await client.query(`SELECT pg_advisory_xact_lock(hashtextextended($1,0))`, [
          `class-owner:${schoolId}:${input.toAccountId}`,
        ]);
      }

      const sessionRes = await client.query(
        `SELECT * FROM app.class_sessions
         WHERE id = $1 AND school_id = $2
         FOR UPDATE`,
        [sessionId, schoolId]
      );

      if (sessionRes.rows.length === 0) {
        throw new NotFoundError('Sesión de aula no encontrada');
      }

      const session = sessionRes.rows[0];

      if (session.state !== 'OPEN') {
        throw new ConflictError(
          'No se puede tomar control de una sesión que no se encuentra abierta',
          'SESSION_NOT_OPEN'
        );
      }

      this.assertAulaWindowNotExpired(session.attendance_ends_at);
      if (session.version !== input.expectedVersion) {
        throw new ConflictError(
          `Conflicto de concurrencia: la versión de la sesión es ${session.version}, se esperaba ${input.expectedVersion}`,
          'VERSION_CONFLICT'
        );
      }

      // DEC-21: si el receptor no es ADMIN, no puede acumular más de 1 lista OPEN simultánea
      if (!recipientIsAdmin) {
        const otherOpenRes = await client.query(
          `SELECT id FROM app.class_sessions
           WHERE school_id = $1 AND school_day = $2 AND owner_id = $3 AND state = 'OPEN' AND id <> $4
             AND (attendance_ends_at IS NULL OR attendance_ends_at > $5)
           LIMIT 1`,
          [schoolId, session.school_day, input.toAccountId, session.id, this.clock.now()]
        );
        if (otherOpenRes.rows.length > 0) {
          throw new ConflictError(
            'El docente receptor ya tiene otra lista de aula abierta en este momento.',
            'TEACHER_ALREADY_HAS_OPEN_SESSION'
          );
        }
      }

      const now = this.clock.now();
      const correlationId = options?.correlationId ?? randomUUID();
      const newOwnershipVersion = session.ownership_version + 1;
      const newSessionVersion = session.version + 1;
      const previousOwnerId = session.owner_id;

      // Actualizar sesión con nuevo dueño e incremento de ownership_version
      await client.query(
        `UPDATE app.class_sessions
         SET owner_id = $1,
             ownership_version = $2,
             version = $3,
             updated_at = $4
         WHERE id = $5`,
        [input.toAccountId, newOwnershipVersion, newSessionVersion, now, session.id]
      );

      // Cancelar transferencias PENDING previas
      await client.query(
        `UPDATE app.session_transfers
         SET state = 'CANCELLED',
             cancellation_reason = 'Cancelada por toma de control administrativa',
             cancelled_at = $1,
             updated_at = $1
         WHERE session_id = $2 AND state = 'PENDING'`,
        [now, session.id]
      );

      // Registrar la transferencia ejecutada
      const transferId = randomUUID();
      await client.query(
        `INSERT INTO app.session_transfers (
           id, school_id, session_id, from_account_id, to_account_id,
           state, reason, created_by, accepted_at, version, created_at, updated_at
         ) VALUES (
           $1, $2, $3, $4, $5,
           'ACCEPTED', $6, $7, $8, 1, $8, $8
         )`,
        [
          transferId,
          schoolId,
          sessionId,
          previousOwnerId ?? actorId,
          input.toAccountId,
          input.reason,
          actorId,
          now,
        ]
      );

      // Invalida previews y contextos activos
      await client.query(
        `UPDATE app.scan_previews
         SET state = 'CANCELLED',
             updated_at = $1
         WHERE target_id = $2 AND context = 'CLASS' AND state = 'PENDING'`,
        [now, session.id]
      );

      await client.query(
        `UPDATE app.close_previews
         SET state = 'CANCELLED'
         WHERE session_id = $1 AND state = 'PENDING'`,
        [session.id]
      );

      await client.query(
        `UPDATE app.scan_contexts
         SET active = false,
             ended_at = $1
         WHERE class_session_id = $2 AND active = true`,
        [now, session.id]
      );


      // Auditoría append-only
      await client.query(
        `INSERT INTO app.audit_events (
           school_id, actor_id, action, object_type, object_id, correlation_id, reason, details, occurred_at
         ) VALUES ($1, $2, 'CLASSROOM_SESSION_TAKEOVER', 'CLASS_SESSION', $3, $4, $5, $6, $7)`,
        [
          schoolId,
          actorId,
          session.id,
          correlationId,
          input.reason,
          JSON.stringify({
            previousOwnerId,
            newOwnerId: input.toAccountId,
            newOwnershipVersion,
          }),
          now,
        ]
      );

      await client.query('COMMIT');

      const updatedSession = await this.getClassSession(actorId, schoolId, session.id);

      if (options?.idempotencyKey) {
        await this.operationService.completeOperation(this.pool, {
          actorId,
          operationName: 'takeOverSession',
          idempotencyKey: options.idempotencyKey,
          httpStatus: 200,
          resourceId: session.id,
          responseBody: updatedSession,
        });
      }

      return updatedSession;
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      client.release();
    }
  }

  /**
   * Cancela una propuesta de transferencia de sesión de aula pendiente (RF-CLA-10).
   * - Permitido para el solicitante original (from_account_id), el receptor (to_account_id) o un ADMIN.
   * - Requiere motivo de cancelación (VersionedReason).
   * - Concurrencia optimista: transfer.version === input.expectedVersion.
   * - Marca transfer.state = 'CANCELLED' con cancellation_reason y cancelled_at.
   * - Registra auditoría append-only CLASSROOM_TRANSFER_CANCELLED.
   * - Soporta Idempotency-Key.
   */
  async cancelTransfer(
    actorId: string,
    schoolId: string,
    transferId: string,
    rawInput: VersionedReason,
    options?: { idempotencyKey?: string; correlationId?: string }
  ): Promise<{ ok: boolean }> {
    const input = VersionedReasonSchema.parse(rawInput);
    const isAdmin = await this.assertClassStaff(actorId, schoolId);

    if (options?.idempotencyKey) {
      const requestHash = createHash('sha256')
        .update(canonicalStringify({ transferId, input }))
        .digest('hex');

      const reservation = await this.operationService.reserveOperation(
        this.pool,
        {
          actorId,
          operationName: 'cancelTransfer',
          idempotencyKey: options.idempotencyKey,
          requestHash,
        }
      );

      if (reservation.status === 'REPLAY') {
        return reservation.responseBody as { ok: boolean };
      }
    }

    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await this.assertClassChannelEnabled(schoolId, client, true);

      const transferRes = await client.query(
        `SELECT * FROM app.session_transfers
         WHERE id = $1 AND school_id = $2
         FOR UPDATE`,
        [transferId, schoolId]
      );

      if (transferRes.rows.length === 0) {
        throw new NotFoundError('Propuesta de transferencia no encontrada');
      }

      const transfer = transferRes.rows[0];

      if (transfer.state !== 'PENDING') {
        throw new ConflictError(
          'La transferencia no está pendiente y no puede ser cancelada',
          'CONFLICT'
        );
      }

      if (transfer.version !== input.expectedVersion) {
        throw new ConflictError(
          `Conflicto de concurrencia: la versión de la transferencia es ${transfer.version}, se esperaba ${input.expectedVersion}`,
          'VERSION_CONFLICT'
        );
      }

      const isAuthorized =
        isAdmin || transfer.from_account_id === actorId || transfer.to_account_id === actorId;

      if (!isAuthorized) {
        throw new ForbiddenError(
          'No está autorizado para cancelar esta propuesta de transferencia'
        );
      }

      const now = this.clock.now();
      const correlationId = options?.correlationId ?? randomUUID();

      await client.query(
        `UPDATE app.session_transfers
         SET state = 'CANCELLED',
             cancellation_reason = $1,
             cancelled_at = $2,
             version = version + 1,
             updated_at = $2
         WHERE id = $3`,
        [input.reason, now, transferId]
      );

      // Auditoría append-only
      await client.query(
        `INSERT INTO app.audit_events (
           school_id, actor_id, action, object_type, object_id, correlation_id, reason, details, occurred_at
         ) VALUES ($1, $2, 'CLASSROOM_TRANSFER_CANCELLED', 'SESSION_TRANSFER', $3, $4, $5, $6, $7)`,
        [
          schoolId,
          actorId,
          transferId,
          correlationId,
          input.reason,
          JSON.stringify({
            sessionId: transfer.session_id,
            fromAccountId: transfer.from_account_id,
            toAccountId: transfer.to_account_id,
          }),
          now,
        ]
      );

      await client.query('COMMIT');

      const ack = { ok: true };

      if (options?.idempotencyKey) {
        await this.operationService.completeOperation(this.pool, {
          actorId,
          operationName: 'cancelTransfer',
          idempotencyKey: options.idempotencyKey,
          httpStatus: 200,
          resourceId: transferId,
          responseBody: ack,
        });
      }

      return ack;
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      client.release();
    }
  }

  /**
   * Inspecciona y señala sesiones incompletas o no iniciadas de fechas escolares pasadas (RF-CLA-11).
   * - Solo administradores o identidades de servicio pueden invocar la auditoría.
   * - Detecta sesiones donde school_day < todaySchoolDay() con state IN ('PLANNED', 'OPEN').
   * - Invariante crítico (TC-CLA-11-N): NO cierra las sesiones automáticamente (conserva state PLANNED u OPEN).
   * - Invariante crítico (TC-CLA-11-N): NO fabrica ni inserta ausencias automáticas (ABSENT) en class_results.
   * - Actualiza quality_status = 'REQUIRES_REVIEW' e incrementa versión.
   * - Registra auditoría inmutable CLASSROOM_SESSION_FLAGGED_INCOMPLETE.
   */
  async auditIncompleteSessions(
    actorId: string,
    options?: { schoolId?: string }
  ): Promise<{ flaggedCount: number; sessionIds: string[] }> {
    await this.assertAdmin(actorId, options?.schoolId);

    const today = this.clock.todaySchoolDay();
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');

      const query = options?.schoolId
        ? `SELECT id, school_id, section_id, school_day, state, quality_status, version
           FROM app.class_sessions
           WHERE school_id = $1 AND school_day < $2 AND state IN ('PLANNED', 'OPEN')
           FOR UPDATE`
        : `SELECT id, school_id, section_id, school_day, state, quality_status, version
           FROM app.class_sessions
           WHERE school_day < $1 AND state IN ('PLANNED', 'OPEN')
           FOR UPDATE`;
      const params = options?.schoolId ? [options.schoolId, today] : [today];
      const res = await client.query(query, params);

      const now = this.clock.now();
      const flaggedSessionIds: string[] = [];

      for (const row of res.rows) {
        if (row.quality_status !== 'REQUIRES_REVIEW') {
          const nextVersion = row.version + 1;
          await client.query(
            `UPDATE app.class_sessions
             SET quality_status = 'REQUIRES_REVIEW',
                 version = $1,
                 updated_at = $2
             WHERE id = $3`,
            [nextVersion, now, row.id]
          );

          await client.query(
            `INSERT INTO app.audit_events (
               school_id, actor_id, action, object_type, object_id, correlation_id, reason, details, occurred_at
             ) VALUES ($1, $2, 'CLASSROOM_SESSION_FLAGGED_INCOMPLETE', 'CLASS_SESSION', $3, $4, $5, $6, $7)`,
            [
              row.school_id,
              actorId,
              row.id,
              randomUUID(),
              'Sesión histórica no cerrada o no iniciada señalada para revisión y supervisión',
              JSON.stringify({
                sessionId: row.id,
                sectionId: row.section_id,
                schoolDay: row.school_day,
                state: row.state,
                previousQualityStatus: row.quality_status,
                newQualityStatus: 'REQUIRES_REVIEW',
              }),
              now,
            ]
          );
        }
        flaggedSessionIds.push(row.id);
      }

      await client.query('COMMIT');
      return {
        flaggedCount: flaggedSessionIds.length,
        sessionIds: flaggedSessionIds,
      };
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      client.release();
    }
  }

  /**
   * Ejecuta un trabajo interno por lotes en el ámbito de aula (RF-OPS-05, RF-CLA-11).
   * - Permite allowlist: ['class-pending-check', 'gate-closure', 'sync-outbox'].
   * - Inicia y actualiza la ejecución en app.job_runs.
   * - Para 'class-pending-check', delega en auditIncompleteSessions.
   */
  async runInternalJob(
    actorId: string,
    jobName: string,
    options?: { schoolId?: string }
  ): Promise<Job> {
    await this.assertAdmin(actorId, options?.schoolId);

    const ALLOWED_INTERNAL_JOBS = ['class-pending-check', 'gate-closure', 'sync-outbox'];
    if (!ALLOWED_INTERNAL_JOBS.includes(jobName)) {
      throw new NotFoundError(`Trabajo interno '${jobName}' no reconocido en el allowlist del sistema`);
    }

    const now = this.clock.now();
    const jobId = randomUUID();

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

    if (jobName === 'class-pending-check') {
      const result = await this.auditIncompleteSessions(actorId, options);
      processed = result.flaggedCount;
      total = result.flaggedCount;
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
   * Previsualiza el impacto de una reapertura administrativa de aula (RF-CLA-12, TC-CLA-12-P/N).
   * - Exclusivo para administradores vigentes (ADMIN_MFA).
   * - Valida que la sesión se encuentre en estado CLOSED (ConflictError: SESSION_NOT_CLOSED si no).
   * - Valida concordancia de versión optimista de la sesión (VERSION_CONFLICT).
   * - Valida que newOwnerId sea un TEACHER o ADMIN elegible en la institución (ValidationError si no).
   * - Identifica registros automáticos generados por el cierre (method = 'SYSTEM_CLOSURE') que volverán a PENDING (returnToPending: StudentMini[]).
   * - Preserva los registros confirmados ordinarios (method <> 'SYSTEM_CLOSURE', como QR o MANUAL), preservando sus IDs (preservedRecordIds: string[]).
   * - Persiste un registro en app.reopen_previews con TTL de 60 segundos.
   * - Soporta Idempotency-Key.
   */
  async previewClassReopen(
    actorId: string,
    schoolId: string,
    sessionId: string,
    rawInput: ReopenPreviewInput,
    options?: { idempotencyKey?: string; correlationId?: string }
  ): Promise<ReopenPreview> {
    const input = ReopenPreviewInputSchema.parse(rawInput);
    await this.assertAdmin(actorId, schoolId);
    await this.assertClassChannelEnabled(schoolId);

    if (options?.idempotencyKey) {
      const requestHash = createHash('sha256')
        .update(canonicalStringify({ sessionId, input }))
        .digest('hex');

      const reservation = await this.operationService.reserveOperation(
        this.pool,
        {
          actorId,
          operationName: 'previewClassReopen',
          idempotencyKey: options.idempotencyKey,
          requestHash,
        }
      );

      if (reservation.status === 'REPLAY') {
        return reservation.responseBody as ReopenPreview;
      }
    }

    try {
      const today = this.clock.todaySchoolDay();

      // Validar receptor elegible (TEACHER o ADMIN con cuenta activa en la escuela)
      const recipientRes = await this.pool.query(
        `SELECT r.role
         FROM app.account_roles r
         JOIN app.accounts a ON a.id = r.account_id AND a.active = TRUE
         WHERE r.account_id = $1
           AND r.school_id = $2
           AND r.role IN ('ADMIN', 'TEACHER')
           AND r.valid_from <= $3
           AND (r.valid_to IS NULL OR r.valid_to >= $3)`,
        [input.newOwnerId, schoolId, today]
      );

      if (recipientRes.rows.length === 0) {
        throw new ValidationError(
          'El usuario asignado como nuevo responsable no es un docente o administrador activo en la institución'
        );
      }

      const sessionRes = await this.pool.query(
        `SELECT * FROM app.class_sessions WHERE id = $1 AND school_id = $2`,
        [sessionId, schoolId]
      );

      if (sessionRes.rows.length === 0) {
        throw new NotFoundError('Sesión de aula no encontrada');
      }

      const session = sessionRes.rows[0];

      if (session.state !== 'CLOSED') {
        throw new ConflictError(
          'No se puede solicitar reapertura: la sesión no se encuentra cerrada',
          'SESSION_NOT_CLOSED'
        );
      }

      this.assertAulaWindowNotExpired(session.attendance_ends_at);
      if (session.version !== input.expectedVersion) {
        throw new ConflictError(
          `Conflicto de concurrencia: la versión de la sesión es ${session.version}, se esperaba ${input.expectedVersion}`,
          'VERSION_CONFLICT'
        );
      }

      // Consultar todos los resultados activos de la sesión
      const resultsRes = await this.pool.query(
        `SELECT cr.id, cr.student_id, cr.presence, cr.method,
                s.code, s.given_names, s.family_names
         FROM app.class_results cr
         JOIN app.students s ON s.id = cr.student_id
         WHERE cr.session_id = $1 AND cr.school_id = $2 AND cr.status = 'ACTIVE'
         ORDER BY s.family_names, s.given_names`,
        [sessionId, schoolId]
      );

      const returnToPending: StudentMini[] = [];
      const preservedRecordIds: string[] = [];
      const seenStudentIds = new Set<string>();

      for (const r of resultsRes.rows) {
        seenStudentIds.add(r.student_id);
        if (r.method === 'SYSTEM_CLOSURE') {
          returnToPending.push({
            id: r.student_id,
            code: r.code,
            displayName: `${r.family_names}, ${r.given_names}`,
            sectionLabel: '',
            photoUrl: null,
          });
        } else {
          preservedRecordIds.push(r.id);
        }
      }

      // DEC-18: los estudiantes no exentos sin resultado («No registrado») vuelven a PENDING al reabrir
      const unrecordedRosterRes = await this.pool.query(
        `SELECT r.student_id, s.code, s.given_names, s.family_names
         FROM app.class_roster r
         JOIN app.students s ON s.id = r.student_id
         WHERE r.session_id = $1 AND r.school_id = $2 AND r.exempt = FALSE
         ORDER BY s.family_names, s.given_names`,
        [sessionId, schoolId]
      );
      for (const st of unrecordedRosterRes.rows) {
        if (!seenStudentIds.has(st.student_id)) {
          returnToPending.push({
            id: st.student_id,
            code: st.code,
            displayName: `${st.family_names}, ${st.given_names}`,
            sectionLabel: '',
            photoUrl: null,
          });
        }
      }

      const now = this.clock.now();
      const expiresAt = new Date(now.getTime() + 60 * 1000); // TTL 60s
      const previewId = randomUUID();

      await this.pool.query(
        `INSERT INTO app.reopen_previews (
           id, school_id, session_id, session_version, new_owner_id, reason,
           return_to_pending, preserved_record_ids, created_by,
           created_at, expires_at, state, version
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, 'PENDING', 1)`,
        [
          previewId,
          schoolId,
          sessionId,
          session.version,
          input.newOwnerId,
          input.reason,
          JSON.stringify(returnToPending),
          JSON.stringify(preservedRecordIds),
          actorId,
          now,
          expiresAt,
        ]
      );

      const preview: ReopenPreview = {
        id: previewId,
        sessionId,
        sessionVersion: session.version,
        newOwnerId: input.newOwnerId,
        returnToPending,
        preservedRecordIds,
        expiresAt: expiresAt.toISOString(),
      };

      if (options?.idempotencyKey) {
        await this.operationService.completeOperation(this.pool, {
          actorId,
          operationName: 'previewClassReopen',
          idempotencyKey: options.idempotencyKey,
          httpStatus: 201,
          resourceId: previewId,
          responseBody: preview,
        });
      }

      return preview;
    } catch (err) {
      await this.clearPendingIdempotency(actorId, 'previewClassReopen', options?.idempotencyKey);
      throw err;
    }
  }

  /**
   * Ejecuta la reapertura administrativa excepcional de una sesión de aula cerrada (RF-CLA-12, TC-CLA-12-P/N).
   * - Exclusivo para administradores vigentes (ADMIN_MFA).
   * - Valida concordancia de versión optimista de la sesión.
   * - Valida que la vista previa (reopenPreviewId) esté en estado PENDING y vigente (TTL <= 60s).
   * - Reabre ausencias automáticas ('SYSTEM_CLOSURE') a PENDING mediante invalidación auditada de class_results.
   * - Preserva intactos los registros ordinarios confirmados (PRESENT, EXEMPT) y correcciones aprobadas.
   * - Invalida close_previews pendientes de la sesión.
   * - Incrementa closure_cycle = closure_cycle + 1 y registra histórico en closure_history.
   * - Asigna newOwnerId e incrementa ownership_version.
   * - Transiciona estado de la sesión de CLOSED a OPEN, con quality_status = 'REQUIRES_REVIEW'.
   * - Emite evento normativo ClassroomSessionReopened.v1 en el outbox transaccional.
   * - Registra evento de auditoría append-only CLASSROOM_SESSION_REOPENED.
   * - Soporta Idempotency-Key.
   */
  async reopenClassSession(
    actorId: string,
    schoolId: string,
    sessionId: string,
    rawInput: ReopenInput,
    options?: { idempotencyKey?: string; correlationId?: string }
  ): Promise<ClassSessionView> {
    const input = ReopenInputSchema.parse(rawInput);
    await this.assertAdmin(actorId, schoolId);

    if (options?.idempotencyKey) {
      const requestHash = createHash('sha256')
        .update(canonicalStringify({ sessionId, input }))
        .digest('hex');

      const reservation = await this.operationService.reserveOperation(
        this.pool,
        {
          actorId,
          operationName: 'reopenClassSession',
          idempotencyKey: options.idempotencyKey,
          requestHash,
        }
      );

      if (reservation.status === 'REPLAY') {
        return reservation.responseBody as ClassSessionView;
      }
    }

    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await this.assertClassChannelEnabled(schoolId, client, true);

      // Orden canónico: resolver new_owner_id y adquirir class-owner ANTES de bloquear class_sessions (DEC-21 + sin deadlock AB-BA)
      const rpTargetRes = await client.query(
        `SELECT session_id, new_owner_id FROM app.reopen_previews WHERE id = $1 AND school_id = $2`,
        [input.reopenPreviewId, schoolId]
      );
      if (rpTargetRes.rows.length === 0) {
        throw new NotFoundError('Vista previa de reapertura de aula no encontrada');
      }
      const targetNewOwnerId = rpTargetRes.rows[0].new_owner_id;
      const recipientRolesRes = await client.query(
        `SELECT r.role
         FROM app.account_roles r
         JOIN app.accounts a ON a.id = r.account_id AND a.active = TRUE
         WHERE r.account_id = $1 AND r.school_id = $2
           AND r.role IN ('ADMIN', 'TEACHER')
           AND r.valid_from <= $3 AND (r.valid_to IS NULL OR r.valid_to >= $3)`,
        [targetNewOwnerId, schoolId, this.clock.todaySchoolDay()]
      );
      if (recipientRolesRes.rows.length === 0) {
        throw new ValidationError(
          'El usuario asignado como nuevo responsable no es un docente o administrador activo en la institución'
        );
      }
      const recipientIsAdmin = recipientRolesRes.rows.some((r) => r.role === 'ADMIN');
      if (!recipientIsAdmin) {
        await client.query(`SELECT pg_advisory_xact_lock(hashtextextended($1,0))`, [
          `class-owner:${schoolId}:${targetNewOwnerId}`,
        ]);
      }

      await client.query(
        `SELECT id FROM app.class_sessions WHERE id = $1 AND school_id = $2 FOR UPDATE`,
        [rpTargetRes.rows[0].session_id, schoolId]
      );

      const prevRes = await client.query(
        `SELECT rp.*, cs.state as session_state, cs.version as session_version,
                cs.closure_cycle, cs.closed_by, cs.closed_at, cs.school_day,
                cs.owner_id as previous_owner_id, cs.ownership_version,
                cs.closure_history, cs.attendance_ends_at
         FROM app.reopen_previews rp
         JOIN app.class_sessions cs ON cs.id = rp.session_id
         WHERE rp.id = $1 AND rp.school_id = $2
         FOR UPDATE OF rp`,
        [input.reopenPreviewId, schoolId]
      );

      if (prevRes.rows.length === 0) {
        throw new NotFoundError('Vista previa de reapertura de aula no encontrada');
      }

      const preview = prevRes.rows[0];

      if (preview.session_id !== sessionId) {
        throw new ValidationError('La vista previa no corresponde a la sesión indicada');
      }

      if (preview.state === 'CANCELLED') {
        throw new ConflictError('La vista previa de reapertura fue cancelada');
      }

      if (preview.state === 'CONSUMED') {
        throw new ConflictError('La vista previa de reapertura ya ha sido consumida previamente');
      }

      const now = this.clock.now();
      const expiresAt = new Date(preview.expires_at);

      if (now.getTime() >= expiresAt.getTime() || preview.state === 'EXPIRED') {
        await client.query(
          `UPDATE app.reopen_previews SET state = 'EXPIRED', version = version + 1 WHERE id = $1`,
          [preview.id]
        );
        throw new PreviewExpiredError();
      }

      if (preview.session_state !== 'CLOSED') {
        throw new ConflictError(
          'No se puede reabrir una sesión que no se encuentra cerrada',
          'SESSION_NOT_CLOSED'
        );
      }

      this.assertAulaWindowNotExpired(preview.attendance_ends_at);
      if (preview.session_version !== input.expectedVersion) {
        throw new ConflictError(
          `Conflicto de concurrencia: la versión de la sesión es ${preview.session_version}, se esperaba ${input.expectedVersion}`,
          'VERSION_CONFLICT'
        );
      }

      // DEC-21: un docente no puede quedar con más de 1 lista OPEN simultánea tras reapertura.
      if (!recipientIsAdmin) {
        const otherOpenRes = await client.query(
          `SELECT id FROM app.class_sessions
           WHERE school_id = $1 AND school_day = $2 AND owner_id = $3 AND state = 'OPEN' AND id <> $4
           LIMIT 1`,
          [schoolId, preview.school_day, preview.new_owner_id, sessionId]
        );
        if (otherOpenRes.rows.length > 0) {
          throw new ConflictError(
            'El docente asignado ya tiene otra lista de aula abierta en este momento.',
            'TEACHER_ALREADY_HAS_OPEN_SESSION'
          );
        }
      }

      // 1. Marcar reopen_preview como CONSUMED
      await client.query(
        `UPDATE app.reopen_previews
         SET state = 'CONSUMED', consumed_at = $1, version = version + 1
         WHERE id = $2`,
        [now, preview.id]
      );

      // 2. Reabrir ausencias automáticas a PENDING (marcar status = 'INVALIDATED' en class_results)
      await client.query(
        `UPDATE app.class_results
         SET status = 'INVALIDATED',
             presence = 'INVALIDATED',
             observation = 'Reapertura administrativa: ausencia automática revertida a pendiente',
             version = version + 1,
             updated_at = $1
         WHERE session_id = $2 AND method = 'SYSTEM_CLOSURE' AND status = 'ACTIVE'`,
        [now, sessionId]
      );

      // 3. Cancelar close_previews pendientes que hayan quedado
      await client.query(
        `UPDATE app.close_previews
         SET state = 'CANCELLED'
         WHERE session_id = $1 AND state = 'PENDING'`,
        [sessionId]
      );

      // 4. Actualizar sesión de aula: OPEN, quality_status REQUIRES_REVIEW, nuevo dueño y closure_cycle
      const newClosureCycle = Number(preview.closure_cycle ?? 1) + 1;
      const newOwnershipVersion = preview.ownership_version + 1;
      const newSessionVersion = preview.session_version + 1;

      const closureEntry = {
        cycle: Number(preview.closure_cycle ?? 1),
        closedBy: preview.closed_by,
        closedAt: preview.closed_at,
        reopenedBy: actorId,
        reopenedAt: now.toISOString(),
        reason: preview.reason,
        reopenPreviewId: preview.id,
      };

      const existingHistory = Array.isArray(preview.closure_history) ? preview.closure_history : [];
      const updatedHistory = [...existingHistory, closureEntry];

      await client.query(
        `UPDATE app.class_sessions
         SET state = 'OPEN',
             quality_status = 'REQUIRES_REVIEW',
             owner_id = $1,
             ownership_version = $2,
             closure_cycle = $3,
             closed_by = NULL,
             closed_at = NULL,
             closure_history = $4::jsonb,
             version = $5,
             updated_at = $6
         WHERE id = $7`,
        [
          preview.new_owner_id,
          newOwnershipVersion,
          newClosureCycle,
          JSON.stringify(updatedHistory),
          newSessionVersion,
          now,
          sessionId,
        ]
      );

      // 5. Emitir evento outbox ClassroomSessionReopened.v1
      const schoolDayStr =
        typeof preview.school_day === 'string'
          ? preview.school_day.slice(0, 10)
          : new Date(preview.school_day).toISOString().slice(0, 10);
      const correlationId = options?.correlationId || randomUUID();

      const reopenEvent: DomainEvent = {
        eventId: randomUUID(),
        eventType: 'ClassroomSessionReopened.v1',
        schemaVersion: 1,
        occurredAt: now.toISOString(),
        schoolId,
        aggregateType: 'CLASS_SESSION',
        aggregateId: sessionId,
        aggregateVersion: newSessionVersion,
        correlationId,
        payload: {
          sessionId,
          schoolDay: schoolDayStr,
          closureCycle: newClosureCycle,
        },
      };

      await this.outboxService.publishEvent(client, reopenEvent);

      // 6. Auditoría inmutable append-only
      await client.query(
        `INSERT INTO app.audit_events (
           school_id, actor_id, action, object_type, object_id, correlation_id, reason, details, occurred_at
         ) VALUES ($1, $2, 'CLASSROOM_SESSION_REOPENED', 'CLASS_SESSION', $3, $4, $5, $6, $7)`,
        [
          schoolId,
          actorId,
          sessionId,
          correlationId,
          preview.reason,
          JSON.stringify({
            reopenPreviewId: preview.id,
            previousOwnerId: preview.previous_owner_id,
            newOwnerId: preview.new_owner_id,
            closureCycle: newClosureCycle,
            previousVersion: preview.session_version,
            newVersion: newSessionVersion,
          }),
          now,
        ]
      );

      if (options?.idempotencyKey) {
        const reopenedRow = (
          await client.query(
            `SELECT cs.*, sec.name AS section_name, gr.name AS grade_name, sh.name AS shift_name,
                    acc.given_names AS owner_given_names, acc.family_names AS owner_family_names
             FROM app.class_sessions cs
             JOIN app.sections sec ON sec.id = cs.section_id
             JOIN app.grades gr ON gr.id = sec.grade_id
             JOIN app.shifts sh ON sh.id = sec.shift_id
             LEFT JOIN app.accounts acc ON acc.id = cs.owner_id
             WHERE cs.id = $1 AND cs.school_id = $2`,
            [sessionId, schoolId]
          )
        ).rows[0];
        await this.operationService.completeOperation(client, {
          actorId,
          operationName: 'reopenClassSession',
          idempotencyKey: options.idempotencyKey,
          httpStatus: 200,
          resourceId: sessionId,
          responseBody: this.mapSessionRow(reopenedRow),
        });
      }

      await client.query('COMMIT');

      return this.getClassSession(actorId, schoolId, sessionId);
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      await this.clearPendingIdempotency(actorId, 'reopenClassSession', options?.idempotencyKey);
      if (err instanceof PreviewExpiredError) {
        await this.pool
          .query(
            `UPDATE app.reopen_previews SET state = 'EXPIRED', version = version + 1 WHERE id = $1`,
            [input.reopenPreviewId]
          )
          .catch(() => {});
      }
      throw err;
    } finally {
      client.release();
    }
  }

  /**
   * Previsualiza el impacto de una enmienda de padrón en una sesión de aula (RF-COR-04).
   */
  async previewRosterAmendment(
    actorId: string,
    schoolId: string,
    sessionId: string,
    rawInput: RosterAmendmentInput,
    options?: { idempotencyKey?: string }
  ): Promise<RosterAmendmentPreview> {
    const correctionService = new CorrectionService(this.pool, this.clock, this.authService);
    return correctionService.previewRosterAmendment(actorId, schoolId, sessionId, rawInput, options);
  }

  /**
   * Confirma la enmienda de padrón y reconcilia resultados sin infringir unicidad diaria (RF-COR-04).
   */
  async commitRosterAmendment(
    actorId: string,
    schoolId: string,
    sessionId: string,
    rawInput: RosterAmendmentCommit,
    options?: { idempotencyKey?: string }
  ): Promise<ClassSessionView> {
    const correctionService = new CorrectionService(this.pool, this.clock, this.authService);
    return correctionService.commitRosterAmendment(actorId, schoolId, sessionId, rawInput, options);
  }

  /**
   * DEC-21: Libera inmediatamente una sesión de aula OPEN con 0 registros activos confirmados,
   * devolviéndola de forma atómica a estado PLANNED sin responsable y auditando el evento.
   * Si ya existe al menos 1 estudiante confirmado, rechaza con SESSION_HAS_CONFIRMED_RECORDS.
   */
  async releaseEmptySession(
    actorId: string,
    schoolId: string,
    sessionId: string,
    rawInput: ReleaseEmptySessionInput,
    options?: { idempotencyKey?: string; correlationId?: string }
  ): Promise<ClassSessionView> {
    const parsed = ReleaseEmptySessionInputSchema.safeParse(rawInput);
    if (!parsed.success) {
      throw new ValidationError(
        parsed.error.issues[0]?.message || 'Datos inválidos para cancelar apertura de sesión'
      );
    }
    const input = parsed.data;
    const isAdmin = await this.assertClassStaff(actorId, schoolId);

    if (options?.idempotencyKey) {
      const requestHash = createHash('sha256')
        .update(canonicalStringify({ sessionId, input }))
        .digest('hex');

      const reservation = await this.operationService.reserveOperation(this.pool, {
        actorId,
        operationName: 'releaseEmptySession',
        idempotencyKey: options.idempotencyKey,
        requestHash,
      });

      if (reservation.status === 'REPLAY') {
        return reservation.responseBody as ClassSessionView;
      }
    }

    const client = await this.pool.connect();
    let updatedView: ClassSessionView;
    try {
      await client.query('BEGIN');
      await client.query(`SELECT pg_advisory_xact_lock(hashtextextended($1,0))`, [`structure:${schoolId}`]);
      await this.assertClassStaff(actorId, schoolId, client);
      await this.assertClassChannelEnabled(schoolId, client, true);

      const sessionRes = await client.query(
        `SELECT cs.*, sec.name AS section_name, gr.name AS grade_name, sh.name AS shift_name
         FROM app.class_sessions cs
         JOIN app.sections sec ON sec.id = cs.section_id
         JOIN app.grades gr ON gr.id = sec.grade_id
         JOIN app.shifts sh ON sh.id = sec.shift_id
         WHERE cs.id = $1 AND cs.school_id = $2
         FOR UPDATE OF cs`,
        [sessionId, schoolId]
      );

      if (sessionRes.rows.length === 0) {
        throw new NotFoundError('Sesión de aula no encontrada');
      }

      const session = sessionRes.rows[0];
      if (session.state !== 'OPEN') {
        throw new ConflictError(
          'Solo se puede cancelar la apertura de una sesión que se encuentra abierta',
          'SESSION_NOT_OPEN'
        );
      }

      const isOwner = session.owner_id === actorId;
      if (!isOwner && !isAdmin) {
        throw new ForbiddenError(
          'Solo el docente responsable o un administrador pueden liberar esta sesión'
        );
      }

      this.assertAulaWindowNotExpired(session.attendance_ends_at);
      if (isAdmin && !isOwner) {
        const cleanReason = (input.reason || '').trim();
        if (cleanReason.length < 10) {
          throw new ValidationError(
            'El motivo administrativo para liberar la sesión de otro docente debe tener al menos 10 caracteres.'
          );
        }
      }

      if (Number(session.version) !== input.expectedVersion) {
        throw new ConflictError(
          `Conflicto de concurrencia: la versión actual de la sesión es ${session.version}, se esperaba ${input.expectedVersion}`,
          'VERSION_CONFLICT'
        );
      }

      const activeCountRes = await client.query(
        `SELECT COUNT(*)::int AS cnt
         FROM app.class_results
         WHERE session_id = $1 AND school_id = $2 AND status = 'ACTIVE'`,
        [sessionId, schoolId]
      );
      if (Number(activeCountRes.rows[0].cnt) > 0) {
        throw new ConflictError(
          'No se puede cancelar la apertura porque ya existen estudiantes registrados en esta lista. Solicita destrabe administrativo o cierra la sesión.',
          'SESSION_HAS_CONFIRMED_RECORDS'
        );
      }

      const now = this.clock.now();
      const nextVersion = Number(session.version) + 1;
      const nextOwnershipVersion = Number(session.ownership_version) + 1;
      const previousOwnerId = session.owner_id;

      await client.query(
        `UPDATE app.scan_previews
         SET state = 'CANCELLED', updated_at = $1
         WHERE target_id = $2 AND school_id = $3 AND context = 'CLASS' AND state = 'PENDING'`,
        [now, sessionId, schoolId]
      );

      await client.query(
        `UPDATE app.scan_contexts
         SET active = FALSE, ended_at = $1, updated_at = $1
         WHERE class_session_id = $2 AND school_id = $3 AND context = 'CLASS' AND (active = TRUE OR ended_at IS NULL)`,
        [now, sessionId, schoolId]
      );

      await client.query(
        `UPDATE app.close_previews
         SET state = 'CANCELLED', version = version + 1
         WHERE session_id = $1 AND school_id = $2 AND state = 'PENDING'`,
        [sessionId, schoolId]
      );

      await client.query(
        `UPDATE app.session_transfers
         SET state = 'CANCELLED',
             cancellation_reason = 'Sesión liberada sin registros confirmados',
             cancelled_at = $1,
             updated_at = $1,
             version = version + 1
         WHERE session_id = $2 AND school_id = $3 AND state = 'PENDING'`,
        [now, sessionId, schoolId]
      );

      await client.query(
        `UPDATE app.class_sessions
         SET state = 'PLANNED',
             owner_id = NULL,
             opened_by = NULL,
             opened_at = NULL,
             attendance_ends_at = NULL,
             ownership_version = $1,
             version = $2,
             updated_at = $3
         WHERE id = $4`,
        [nextOwnershipVersion, nextVersion, now, sessionId]
      );

      const reasonText =
        (input.reason || '').trim() ||
        'Cancelación inmediata de apertura sin registros confirmados (DEC-21)';

      await client.query(
        `INSERT INTO app.audit_events (
           school_id, actor_id, action, object_type, object_id, correlation_id, reason, details, occurred_at
         ) VALUES ($1, $2, 'CLASS_SESSION_RELEASED_EMPTY', 'CLASS_SESSION', $3, $4, $5, $6, $7)`,
        [
          schoolId,
          actorId,
          sessionId,
          options?.correlationId || randomUUID(),
          reasonText,
          JSON.stringify({
            sectionId: session.section_id,
            schoolDay: dateString(session.school_day),
            previousOwnerId,
            releasedBy: actorId,
            isAdminAction: isAdmin && !isOwner,
            version: nextVersion,
          }),
          now,
        ]
      );

      updatedView = this.mapSessionRow({
        ...session,
        state: 'PLANNED',
        owner_id: null,
        owner_given_names: null,
        owner_family_names: null,
        opened_at: null,
        ownership_version: nextOwnershipVersion,
        version: nextVersion,
      });

      if (options?.idempotencyKey) {
        await this.operationService.completeOperation(client, {
          actorId,
          operationName: 'releaseEmptySession',
          idempotencyKey: options.idempotencyKey,
          httpStatus: 200,
          resourceId: sessionId,
          responseBody: updatedView,
        });
      }

      await client.query('COMMIT');
      return updatedView;
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      await this.clearPendingIdempotency(actorId, 'releaseEmptySession', options?.idempotencyKey);
      throw err;
    } finally {
      client.release();
    }
  }

  /**
   * Cierra de forma idempotente un contexto de escaneo CLASS perteneciente al operador o por ADMIN.
   */
  async endScanContextOwned(
    actorId: string,
    schoolId: string,
    scanContextId: string
  ): Promise<{ id: string; active: false; endedAt: string }> {
    const isAdmin = await this.assertClassStaff(actorId, schoolId);
    const res = await this.pool.query(
      `SELECT id, actor_id, active, ended_at
       FROM app.scan_contexts
       WHERE id = $1 AND school_id = $2 AND context = 'CLASS'`,
      [scanContextId, schoolId]
    );
    if (res.rows.length === 0) {
      throw new NotFoundError('Contexto de escaneo de aula no encontrado');
    }
    const row = res.rows[0];
    if (row.actor_id !== actorId && !isAdmin) {
      throw new ForbiddenError('El contexto de escaneo pertenece a otro operador');
    }
    if (!row.active && row.ended_at) {
      return {
        id: row.id,
        active: false,
        endedAt: new Date(row.ended_at).toISOString(),
      };
    }
    const now = this.clock.now();
    await this.pool.query(
      `UPDATE app.scan_previews
       SET state = 'CANCELLED', updated_at = $1
       WHERE scan_context_id = $2 AND school_id = $3 AND state = 'PENDING'`,
      [now, scanContextId, schoolId]
    );
    await this.pool.query(
      `UPDATE app.scan_contexts
       SET active = FALSE, ended_at = $1, updated_at = $1
       WHERE id = $2 AND school_id = $3`,
      [now, scanContextId, schoolId]
    );
    return {
      id: row.id,
      active: false,
      endedAt: now.toISOString(),
    };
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
   * Devuelve los bytes saneados (sin EXIF) de la fotografía oficial únicamente cuando existe
   * una vista previa PENDING no vencida en contexto CLASS perteneciente al operador (o ADMIN).
   */
  async getActivePreviewPrivatePhoto(
    actorId: string,
    schoolId: string,
    previewId: string
  ): Promise<{ buffer: Buffer; mimeType: string }> {
    const isAdmin = await this.assertClassStaff(actorId, schoolId);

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
      throw new NotFoundError('Vista previa de escaneo de aula no encontrada');
    }

    const row = res.rows[0];
    if (row.context !== 'CLASS') {
      throw new NotFoundError('Vista previa no corresponde a asistencia en aula');
    }
    if (row.context_actor_id !== actorId && !isAdmin) {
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
   * DEC-21: Pizarra gradual del día para TEACHER y Torre de control en tiempo real para ADMIN.
   * - Nunca expone PII de estudiantes de otras secciones en el tablero.
   * - Materializa bajo demanda sesiones PLANNED para las secciones activas en días lectivos.
   */
  async getClassroomBoard(
    actorId: string,
    schoolId: string,
    query?: { schoolDay?: string; mode?: 'teacher' | 'admin' }
  ): Promise<ClassroomBoardView> {
    const isAdmin = await this.assertClassStaff(actorId, schoolId);
    const requestedMode = query?.mode;
    if (requestedMode === 'admin' && !isAdmin) {
      throw new ForbiddenError('El Monitor en Tiempo Real de Aulas es exclusivo del perfil Administrador.');
    }
    const effectiveRole: 'ADMIN' | 'TEACHER' =
      requestedMode === 'teacher' ? 'TEACHER' : isAdmin ? 'ADMIN' : 'TEACHER';

    const schoolRes = await this.pool.query(
      `SELECT id, timezone, status, gate_enabled, class_enabled, version
       FROM app.schools
       WHERE id = $1`,
      [schoolId]
    );
    if (schoolRes.rows.length === 0 || schoolRes.rows[0].status !== 'ACTIVE') {
      throw new NotFoundError('Institución no encontrada o inactiva');
    }
    const school = schoolRes.rows[0];
    const now = this.clock.now();
    const today = this.clock.todaySchoolDay(school.timezone);
    const schoolDay = query?.schoolDay || today;
    const gateEnabled = school.gate_enabled !== false;
    const classEnabled = school.class_enabled !== false;

    const academicYearId = (await resolveOpenAcademicYear(this.pool, schoolId, schoolDay))?.id ?? null;

    let calendarInfo = {
      schoolDay,
      isSchoolDay: academicYearId !== null,
      dayType: academicYearId ? 'REGULAR' : 'NO_ACADEMIC_YEAR',
      reason: academicYearId ? null : 'No hay un año escolar abierto para esta fecha.',
    };

    if (academicYearId) {
      const cal = await resolveCalendar(this.pool, schoolId, {
        academicYearId,
        startDate: schoolDay,
        endDate: schoolDay,
        scopeType: 'SCHOOL',
      });
      const dayInfo = cal.days[0];
      if (dayInfo) {
        calendarInfo = {
          schoolDay,
          isSchoolDay: Boolean(dayInfo.isSchoolDay),
          dayType: dayInfo.dayType || 'REGULAR',
          reason: dayInfo.reason || null,
        };
      }

      // Materializar sesiones PLANNED bajo demanda solo si el canal de aula está habilitado y el día es lectivo
      if (classEnabled && calendarInfo.isSchoolDay) {
        const allSectionsRes = await this.pool.query(
          `SELECT id FROM app.sections
           WHERE school_id = $1 AND academic_year_id = $2 AND active = TRUE`,
          [schoolId, academicYearId]
        );
        if (allSectionsRes.rows.length > 0) {
          const allSectionIds = allSectionsRes.rows.map((r) => r.id);
          const existingSessionsRes = await this.pool.query(
            `SELECT section_id FROM app.class_sessions
             WHERE school_id = $1 AND school_day = $2 AND section_id = ANY($3::uuid[])
               AND NOT (state='PLANNED' AND roster_version=0)`,
            [schoolId, schoolDay, allSectionIds]
          );
          const existingSet = new Set(existingSessionsRes.rows.map((r) => r.section_id));
          const missingIds = allSectionIds.filter((id) => !existingSet.has(id));

          if (missingIds.length > 0) {
            const client = await this.pool.connect();
            try {
              await client.query('BEGIN');
              await this.lockRosterMaterialization(client, schoolId, schoolDay, academicYearId);
              const exemptionsRes = await client.query(
                `SELECT student_id, reason FROM app.exemptions
                 WHERE school_id = $1 AND context IN ('CLASS', 'ALL') AND status = 'APPROVED'
                   AND start_date <= $2 AND (end_date IS NULL OR end_date >= $2)`,
                [schoolId, schoolDay]
              );
              const exemptionsMap = new Map<string, string>();
              for (const row of exemptionsRes.rows) {
                exemptionsMap.set(row.student_id, row.reason || 'Exención aprobada');
              }

              for (const secId of missingIds) {
                const insertSessionRes = await client.query(
                  `INSERT INTO app.class_sessions (
                     school_id, section_id, school_day, state, quality_status,
                     ownership_version, schedule_version_id, roster_version, version
                   ) VALUES ($1, $2, $3, 'PLANNED', 'NORMAL', 0, NULL, 1, 1)
                   ON CONFLICT (school_id, section_id, school_day) DO UPDATE
                     SET roster_version=1,version=app.class_sessions.version+1
                     WHERE app.class_sessions.state='PLANNED' AND app.class_sessions.roster_version=0
                       AND app.class_sessions.owner_id IS NULL
                   RETURNING id`,
                  [schoolId, secId, schoolDay]
                );
                if (insertSessionRes.rows.length > 0) {
                  const newSessionId = insertSessionRes.rows[0].id;
                  const enrolledRes = await client.query(
                    `SELECT e.student_id, stu.code, stu.given_names, stu.family_names
                     FROM app.enrollments e
                     JOIN app.students stu ON stu.id = e.student_id AND stu.school_id = e.school_id
                     WHERE e.school_id = $1 AND e.section_id = $2
                       AND e.academic_year_id = $4
                       AND e.status IN ('ACTIVE', 'TRANSFERRED') AND stu.status = 'ACTIVE'
                       AND e.valid_from <= $3 AND (e.valid_to IS NULL OR e.valid_to >= $3)`,
                    [schoolId, secId, schoolDay, academicYearId]
                  );
                  for (const stu of enrolledRes.rows) {
                    const isExempt = exemptionsMap.has(stu.student_id);
                    await client.query(
                      `INSERT INTO app.class_roster (
                         session_id, school_id, student_id, enrollment_snapshot, exempt, exemption_reason, version
                       ) VALUES ($1, $2, $3, $4, $5, $6, 1)
                       ON CONFLICT (session_id, student_id) DO NOTHING`,
                      [
                        newSessionId,
                        schoolId,
                        stu.student_id,
                        JSON.stringify({
                          code: stu.code,
                          givenNames: stu.given_names,
                          familyNames: stu.family_names,
                          status: 'ACTIVE',
                        }),
                        isExempt,
                        exemptionsMap.get(stu.student_id) || null,
                      ]
                    );
                  }
                }
              }
              await client.query('COMMIT');
            } catch (err) {
              await client.query('ROLLBACK');
              throw err;
            } finally {
              client.release();
            }
          }
        }
      }
    }

    // Tutorías activas del actor para destacarlas primero en la pizarra gradual
    const tutorRes = await this.pool.query(
      `SELECT section_id FROM app.section_staff_assignments
       WHERE school_id = $1 AND account_id = $2 AND role_type = 'TUTOR'
         AND status = 'ACTIVE' AND revoked_at IS NULL
         AND valid_from <= $3 AND (valid_to IS NULL OR valid_to >= $3)`,
      [schoolId, actorId, schoolDay]
    );
    const tutorSet = new Set<string>(tutorRes.rows.map((r) => r.section_id));
    const windows = classEnabled && academicYearId
      ? await classroomWindowsForDay(this.pool, schoolId, schoolDay, school.timezone) : [];
    const windowByShift = new Map(windows.map(window => [window.shift_id, window]));

    const sessionsRes = await this.pool.query(
      `SELECT cs.id AS session_id, cs.section_id, cs.school_day, cs.state, cs.quality_status,
              cs.owner_id, cs.opened_at, cs.closed_at, cs.version, cs.closure_cycle, cs.attendance_ends_at, sec.shift_id,
              sec.name AS section_name, gr.name AS grade_name, lv.name AS level_name, sh.name AS shift_name,
              acc.given_names AS owner_given_names, acc.family_names AS owner_family_names,
              (SELECT pr.name
               FROM app.room_assignments ra
               JOIN app.physical_rooms pr ON pr.id = ra.room_id AND pr.school_id = ra.school_id
               WHERE ra.school_id = cs.school_id AND ra.section_id = cs.section_id
                 AND ra.ended_at IS NULL
                 AND ra.valid_from <= cs.school_day AND (ra.valid_to IS NULL OR ra.valid_to >= cs.school_day)
               ORDER BY ra.valid_from DESC LIMIT 1) AS room_label,
              (SELECT COUNT(*)::int FROM app.class_roster cr WHERE cr.session_id = cs.id) AS expected_count,
              (SELECT COUNT(*)::int FROM app.class_roster cr WHERE cr.session_id = cs.id AND cr.exempt = TRUE) AS exempt_count,
              (SELECT COUNT(*)::int FROM app.class_results r WHERE r.session_id = cs.id AND r.status = 'ACTIVE' AND r.presence = 'PRESENT') AS present_count
       FROM app.class_sessions cs
       JOIN app.sections sec ON sec.id = cs.section_id AND sec.active = TRUE
       JOIN app.grades gr ON gr.id = sec.grade_id
       JOIN app.levels lv ON lv.id = gr.level_id
       JOIN app.shifts sh ON sh.id = sec.shift_id
       LEFT JOIN app.accounts acc ON acc.id = cs.owner_id
       WHERE cs.school_id = $1 AND cs.school_day = $2 AND sec.academic_year_id = $3
       ORDER BY lv.name ASC, gr.name ASC, sec.name ASC`,
      [schoolId, schoolDay, academicYearId]
    );

    const rawItems = sessionsRes.rows.map((r) => {
      const expectedCount = Number(r.expected_count || 0);
      const presentCount = Number(r.present_count || 0);
      const exemptCount = Number(r.exempt_count || 0);
      const openedAtIso = r.opened_at ? new Date(r.opened_at).toISOString() : null;
      const closedAtIso = r.closed_at ? new Date(r.closed_at).toISOString() : null;
      const elapsedMinutes =
        r.state === 'OPEN' && r.opened_at
          ? Math.max(0, Math.floor((now.getTime() - new Date(r.opened_at).getTime()) / 60000))
          : 0;
      const isStale = r.state === 'OPEN' && elapsedMinutes >= 45;
      const isMine = r.owner_id === actorId;
      const window = r.state === 'PLANNED' ? windowByShift.get(r.shift_id) : undefined;
      const endsAt = r.attendance_ends_at ?? window?.ends_at;
      const windowStatus = r.state === 'CLOSED' ? null
        : r.state === 'PLANNED' && !window ? 'UNCONFIGURED'
        : this.isAulaWindowExpired(endsAt, now) ? 'EXPIRED'
        : window && now < window.starts_at ? 'BEFORE' : endsAt ? 'ACTIVE' : null;
      const notRegisteredCount = r.state === 'CLOSED' || windowStatus === 'EXPIRED'
        ? Math.max(0, expectedCount - presentCount - exemptCount) : 0;

      return {
        sessionId: r.session_id,
        windowStatus,
        windowStartsAt: window?.starts_at.toISOString() ?? null,
        windowEndsAt: endsAt ? new Date(endsAt).toISOString() : null,
        sectionId: r.section_id,
        sectionName: r.section_name,
        gradeName: r.grade_name,
        levelName: r.level_name,
        shiftName: r.shift_name,
        roomLabel: r.room_label || null,
        schoolDay: dateString(r.school_day),
        state: r.state as ClassroomBoardSectionItem['state'],
        qualityStatus: r.quality_status as ClassroomBoardSectionItem['qualityStatus'],
        ownerId: r.owner_id || null,
        ownerName: r.owner_given_names ? `${r.owner_family_names}, ${r.owner_given_names}` : null,
        openedAt: openedAtIso,
        closedAt: closedAtIso,
        elapsedMinutes,
        isStale,
        expectedCount,
        presentCount,
        exemptCount,
        notRegisteredCount,
        isTutor: tutorSet.has(r.section_id),
        isMine,
        canStart: false,
        canReleaseEmpty: false,
        version: Number(r.version),
        closureCycle: Number(r.closure_cycle || 1),
      } satisfies ClassroomBoardSectionItem;
    });

    const liveTeacherBoard = effectiveRole === 'TEACHER' && schoolDay === today;
    const timing = liveTeacherBoard && classEnabled
      ? await teacherBoardTiming(this.pool, schoolId, schoolDay, school.timezone, now, academicYearId, windows) : null;
    const operativeItems = liveTeacherBoard ? rawItems.filter(item => classEnabled && (
      (item.state === 'OPEN' && item.isMine && item.windowStatus === 'ACTIVE') ||
      (timing?.activeSectionIds.has(item.sectionId) && item.windowStatus !== 'EXPIRED')
    )) : rawItems;
    const myOpenSession = operativeItems.find((i) => i.state === 'OPEN' && i.isMine && i.windowStatus !== 'EXPIRED') || null;
    const hasOwnOpen = Boolean(myOpenSession);

    const items = operativeItems.map((item) => ({
      ...item,
      canStart:
        classEnabled &&
        calendarInfo.isSchoolDay &&
        schoolDay === today &&
        item.state === 'PLANNED' &&
        item.windowStatus === 'ACTIVE' &&
        item.expectedCount > 0 &&
        (effectiveRole === 'ADMIN' || !hasOwnOpen),
      canReleaseEmpty:
        classEnabled &&
        item.state === 'OPEN' &&
        item.windowStatus !== 'EXPIRED' &&
        item.presentCount === 0 &&
        (effectiveRole === 'ADMIN' || item.isMine),
    }));

    const availableSections = items
      .filter((i) => i.state === 'PLANNED' && i.windowStatus !== 'EXPIRED')
      .sort((a, b) => Number(b.isTutor) - Number(a.isTutor));

    const lockedSections = items.filter(
      (i) => i.windowStatus === 'EXPIRED' || (i.state === 'OPEN' && !i.isMine) || i.state === 'CLOSED' || i.state === 'CLOSING'
    );

    const kpis = {
      total: items.length,
      open: items.filter((i) => i.state === 'OPEN' && i.windowStatus !== 'EXPIRED').length,
      planned: items.filter((i) => i.state === 'PLANNED').length,
      closed: items.filter((i) => i.state === 'CLOSED').length,
      staleCount: items.filter((i) => i.isStale).length,
    };

    let staffOptions: ClassroomStaffOption[] = [];
    if (effectiveRole === 'ADMIN') {
      const staffRes = await this.pool.query(
        `SELECT DISTINCT ON (a.id) a.id AS account_id,
                trim(a.family_names || ', ' || a.given_names) AS display_name,
                r.role
         FROM app.account_roles r
         JOIN app.accounts a ON a.id = r.account_id AND a.active = TRUE
         WHERE r.school_id = $1
           AND r.role IN ('TEACHER', 'ADMIN')
           AND r.valid_from <= $2
           AND (r.valid_to IS NULL OR r.valid_to >= $2)
         ORDER BY a.id, CASE WHEN r.role = 'TEACHER' THEN 0 ELSE 1 END`,
        [schoolId, schoolDay]
      );
      staffOptions = staffRes.rows
        .map((r) => ({
          accountId: r.account_id,
          displayName: r.display_name,
          role: r.role as 'ADMIN' | 'TEACHER',
        }))
        .sort((a, b) => a.displayName.localeCompare(b.displayName, 'es'));
    }

    return {
      role: effectiveRole,
      schoolDay,
      serverNow: now.toISOString(),
      nextOpeningAt: timing?.nextOpeningAt ?? null,
      nextRefreshAt: timing ? [timing.nextRefreshAt, ...items.map(item => item.windowEndsAt)]
        .filter((instant): instant is string => Boolean(instant && Date.parse(instant) > now.getTime()))
        .sort((a, b) => Date.parse(a) - Date.parse(b))[0] ?? null : null,
      gateEnabled,
      classEnabled,
      channelsVersion: Number(school.version || 1),
      calendarInfo,
      myOpenSession: myOpenSession
        ? items.find((i) => i.sessionId === myOpenSession.sessionId) || myOpenSession
        : null,
      availableSections,
      lockedSections,
      sessions: effectiveRole === 'ADMIN' ? items : [],
      kpis,
      staffOptions,
    };
  }

  /**
   * Detalle en vivo de una sesión de aula para su docente responsable o inspección de ADMIN.
   */
  async getSessionDetail(
    actorId: string,
    schoolId: string,
    sessionId: string
  ): Promise<ClassroomSessionDetailView> {
    const isAdmin = await this.assertClassStaff(actorId, schoolId);
    const session = await this.getClassSession(actorId, schoolId, sessionId);
    const isOwner = session.ownerId === actorId;
    if (!isAdmin && !isOwner) {
      throw new ForbiddenError(
        'Solo el docente responsable activo o un administrador pueden consultar el detalle y padrón de esta sesión.'
      );
    }
    const rosterPage = await this.getClassRoster(actorId, schoolId, sessionId);
    const resultsRes = await this.pool.query(
      `SELECT id, student_id, presence, method, recorded_at, observation, version
       FROM app.class_results
       WHERE session_id = $1 AND school_id = $2 AND status = 'ACTIVE'
       ORDER BY recorded_at DESC`,
      [sessionId, schoolId]
    );

    const metaRes = await this.pool.query(
      `SELECT s.class_enabled, lv.name AS level_name,
              (SELECT pr.name
               FROM app.room_assignments ra
               JOIN app.physical_rooms pr ON pr.id = ra.room_id AND pr.school_id = ra.school_id
               WHERE ra.school_id = cs.school_id AND ra.section_id = cs.section_id
                 AND ra.ended_at IS NULL
                 AND ra.valid_from <= cs.school_day AND (ra.valid_to IS NULL OR ra.valid_to >= cs.school_day)
               ORDER BY ra.valid_from DESC LIMIT 1) AS room_label
       FROM app.class_sessions cs
       JOIN app.schools s ON s.id = cs.school_id
       JOIN app.sections sec ON sec.id = cs.section_id
       JOIN app.grades gr ON gr.id = sec.grade_id
       JOIN app.levels lv ON lv.id = gr.level_id
       WHERE cs.id = $1 AND cs.school_id = $2`,
      [sessionId, schoolId]
    );
    const classEnabled = metaRes.rows[0]?.class_enabled !== false;
    const roomLabel = metaRes.rows[0]?.room_label || null;
    const levelName = metaRes.rows[0]?.level_name || null;

    const now = this.clock.now();
    // Contexto activo del actor actual para esta sesión
    const ctxRes = classEnabled && isOwner && session.state === 'OPEN' && !session.windowExpired ? await this.pool.query(
      `SELECT id, class_session_id
       FROM app.scan_contexts
       WHERE school_id = $1 AND actor_id = $2 AND context = 'CLASS'
         AND class_session_id = $3 AND active = TRUE
       ORDER BY started_at DESC LIMIT 1`,
      [schoolId, actorId, sessionId]
    ) : null;

    let activeScanContext: ScanContextView | null = null;
    let activePreview: ClassroomSessionDetailView['activePreview'] = null;

    if (ctxRes && ctxRes.rows.length > 0) {
      const ctxRow = ctxRes.rows[0];
      activeScanContext = {
        id: ctxRow.id,
        context: 'CLASS',
        targetId: sessionId,
        gatePointId: null,
        version: 1,
      };

      await this.pool.query(
        `UPDATE app.scan_previews
         SET state = 'EXPIRED', updated_at = $1
         WHERE scan_context_id = $2 AND state = 'PENDING' AND expires_at <= $1`,
        [now, ctxRow.id]
      );

      const prevRes = await this.pool.query(
        `SELECT sp.id, sp.target_id, sp.student_id, sp.observed_at, sp.expires_at,
                sp.punctuality_mode, sp.suggested_punctuality, sp.version,
                stu.code AS student_code, stu.given_names, stu.family_names
         FROM app.scan_previews sp
         JOIN app.students stu ON stu.id = sp.student_id
         WHERE sp.scan_context_id = $1 AND sp.state = 'PENDING' AND sp.expires_at > $2
         ORDER BY sp.created_at DESC LIMIT 1`,
        [ctxRow.id, now]
      );

      if (prevRes.rows.length > 0) {
        const pr = prevRes.rows[0];
        const photoAvailable = await this.hasActiveStudentPhoto(schoolId, pr.student_id);
        activePreview = {
          id: pr.id,
          context: 'CLASS',
          targetId: pr.target_id,
          student: {
            id: pr.student_id,
            code: pr.student_code,
            displayName: `${pr.family_names}, ${pr.given_names}`,
            sectionLabel: `${session.gradeName || ''} "${session.sectionName || ''}"`.trim(),
            photoUrl: photoAvailable
              ? `/api/v1/classroom/previews/${pr.id}/photo?schoolId=${schoolId}`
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

    const activeResultsCount = resultsRes.rows.length;

    return {
      session,
      roomLabel,
      levelName,
      classEnabled,
      roster: rosterPage.items,
      results: resultsRes.rows.map((r) => ({
        id: r.id,
        studentId: r.student_id,
        presence: r.presence,
        method: r.method,
        recordedAt: new Date(r.recorded_at).toISOString(),
        observation: r.observation || null,
        version: Number(r.version),
      })),
      activeScanContext,
      activePreview,
      canReleaseEmpty:
        classEnabled && session.state === 'OPEN' && !session.windowExpired && activeResultsCount === 0 && (isOwner || isAdmin),
      isReadOnly: !classEnabled || !isOwner || Boolean(session.windowExpired),
    };
  }
}



