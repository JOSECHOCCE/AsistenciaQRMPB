import { Pool, type PoolClient } from 'pg';
import { randomUUID, createHash } from 'node:crypto';
import { Clock } from '../utils/clock.js';
import { AuthService } from '../auth/auth_service.js';
import { GateService } from '../gate/gate_service.js';
import {
  CorrectionInputSchema,
  CorrectionInput,
  DecisionInputSchema,
  DecisionInput,
  CorrectionView,
  UploadTicketInputSchema,
  UploadTicketInput,
  UploadTicket,
  CorrectionPage,
  VersionedReasonSchema,
  VersionedReason,
  ExemptionInputSchema,
  ExemptionInput,
  Exemption,
  ExemptionPage,
  AttendanceSummary,
  RosterAmendmentInputSchema,
  RosterAmendmentInput,
  RosterAmendmentPreview,
  RosterAmendmentCommitSchema,
  RosterAmendmentCommit,
  ClassSessionView,
  StudentMini,
} from '../contracts/dtos/index.js';
import {
  ForbiddenError,
  NotFoundError,
  ValidationError,
  ConflictError,
} from '../contracts/errors.js';

function hasUnsupportedClassCorrection(type: string, change: CorrectionInput['requestedChange']): boolean {
  return type === 'LATE_ARRIVAL' || type === 'TIME_CORRECTION' ||
    change.presence === 'ABSENT' || change.presence === 'EXEMPT' ||
    (change.punctuality !== undefined && change.punctuality !== 'UNDETERMINED') ||
    change.effectiveArrivalAt != null;
}

export class CorrectionService {
  constructor(
    private readonly pool: Pool,
    private readonly clock: Clock,
    private readonly authService: AuthService,
    private readonly gateService?: GateService
  ) {}

  /**
   * Verifica si el actor tiene rol ADMIN vigente en la escuela.
   */
  private async assertAdmin(actorId: string, schoolId: string): Promise<void> {
    const today = this.clock.todaySchoolDay();
    const res = await this.pool.query(
      `SELECT 1 FROM app.account_roles
       WHERE account_id = $1
         AND school_id = $2
         AND role = 'ADMIN'
         AND valid_from <= $3
         AND (valid_to IS NULL OR valid_to >= $3)`,
      [actorId, schoolId, today]
    );

    if (res.rows.length === 0) {
      throw new ForbiddenError('Acción restringida: solo un administrador vigente puede realizar esta acción');
    }
  }

  /**
   * Genera un ticket temporal para carga de evidencia privada o importación (RF-STU-04, RF-COR-01).
   */
  async createUploadTicket(
    actorId: string,
    schoolId: string,
    input: UploadTicketInput
  ): Promise<UploadTicket> {
    const validated = UploadTicketInputSchema.parse(input);

    if (validated.purpose === 'IMPORT') {
      await this.assertAdmin(actorId, schoolId);
    } else if (validated.purpose === 'JUSTIFICATION') {
      // Permiso AUTHORIZED_PURPOSE: ADMIN, TEACHER o GUARDIAN vinculado a la escuela
      const today = this.clock.todaySchoolDay();
      const roleRes = await this.pool.query(
        `SELECT role FROM app.account_roles
         WHERE account_id = $1
           AND school_id = $2
           AND role IN ('ADMIN', 'TEACHER', 'CONTROL_STAFF')
           AND valid_from <= $3
           AND (valid_to IS NULL OR valid_to >= $3)`,
        [actorId, schoolId, today]
      );

      let isAuthorized = roleRes.rows.length > 0;

      if (!isAuthorized) {
        // Verificar si es apoderado con estudiantes activos en la escuela
        const guardRes = await this.pool.query(
          `SELECT 1 FROM app.guardians g
           JOIN app.guardian_student_links gsl ON gsl.guardian_id = g.id
           JOIN app.students s ON s.id = gsl.student_id
           WHERE g.account_id = $1
             AND s.school_id = $2
             AND gsl.status = 'ACTIVE'
             AND s.status = 'ACTIVE'`,
          [actorId, schoolId]
        );
        if (guardRes.rows.length > 0) {
          isAuthorized = true;
        }
      }

      if (!isAuthorized) {
        throw new ForbiddenError(
          'Acción restringida: solo personal autorizado o apoderados con estudiantes activos pueden generar tickets de sustento'
        );
      }
    }

    const ticketId = randomUUID();
    const safeName = validated.fileName.replace(/[^a-zA-Z0-9._-]/g, '_');
    const objectKey = `evidence/${schoolId}/${ticketId}_${safeName}`;
    const expiresAt = new Date(this.clock.now().getTime() + 15 * 60 * 1000).toISOString();

    return {
      objectKey,
      uploadUrl: `/api/uploads/evidence?ticket=${ticketId}`,
      expiresAt,
    };
  }

  /**
   * Verifica los permisos del solicitante de una corrección.
   * - Apoderado: solo JUSTIFICATION sobre estudiante vinculado; requestedChange sin presencia/puntualidad/sustitución.
   * - Docente: en CLASS restringido a secciones a su cargo o que enseña; en GATE requiere permisos de puerta.
   * - Personal de puerta: solo GATE.
   * - ADMIN: ambos contextos.
   */
  private async assertRequester(
    actorId: string,
    schoolId: string,
    context: 'GATE' | 'CLASS',
    studentId: string,
    type: string,
    requestedChange: any
  ): Promise<void> {
    const today = this.clock.todaySchoolDay();

    // 1. Roles del personal
    const staffRes = await this.pool.query(
      `SELECT role FROM app.account_roles
       WHERE account_id = $1
         AND school_id = $2
         AND role IN ('ADMIN', 'CONTROL_STAFF', 'TEACHER')
         AND valid_from <= $3
         AND (valid_to IS NULL OR valid_to >= $3)`,
      [actorId, schoolId, today]
    );

    const staffRoles = staffRes.rows.map((r) => r.role);
    const isAdmin = staffRoles.includes('ADMIN');
    const isControlStaff = staffRoles.includes('CONTROL_STAFF');
    const isTeacher = staffRoles.includes('TEACHER');

    // 2. Verificar vinculación de apoderado con el estudiante
    const guardRes = await this.pool.query(
      `SELECT gsl.relationship
       FROM app.guardian_student_links gsl
       JOIN app.guardians g ON g.id = gsl.guardian_id
       WHERE g.account_id = $1
         AND gsl.student_id = $2
         AND gsl.status = 'ACTIVE'`,
      [actorId, studentId]
    );
    const isGuardian = guardRes.rows.length > 0;

    // Si no tiene rol de personal ni es apoderado del alumno:
    if (staffRoles.length === 0 && !isGuardian) {
      throw new ForbiddenError(
        'Acción restringida: el usuario no tiene permisos para solicitar correcciones sobre este estudiante'
      );
    }

    // 3. Reglas específicas para apoderado (o usuario actuando como apoderado)
    if (!isAdmin && !isControlStaff && isGuardian && !isTeacher) {
      if (type !== 'JUSTIFICATION') {
        throw new ForbiddenError(
          'Acción restringida: el apoderado solo puede solicitar justificaciones (JUSTIFICATION) para sus estudiantes vinculados'
        );
      }
      if (
        requestedChange.presence !== undefined ||
        requestedChange.punctuality !== undefined ||
        requestedChange.replacementStudentId !== undefined
      ) {
        throw new ValidationError(
          'El apoderado no puede solicitar cambios de presencia, puntualidad ni sustitución de estudiante'
        );
      }
      return;
    }

    // 4. Reglas específicas para docente (TEACHER sin ADMIN)
    if (isTeacher && !isAdmin) {
      if (context === 'GATE') {
        if (isGuardian && type === 'JUSTIFICATION') {
          if (
            requestedChange.presence !== undefined ||
            requestedChange.punctuality !== undefined ||
            requestedChange.replacementStudentId !== undefined
          ) {
            throw new ValidationError(
              'El apoderado no puede solicitar cambios de presencia, puntualidad ni sustitución de estudiante'
            );
          }
          return;
        }
        if (!isControlStaff) {
          throw new ForbiddenError(
            'Acción restringida: un docente no tiene permisos para solicitar correcciones en el contexto de puerta'
          );
        }
      } else if (context === 'CLASS') {
        // Verificar que el estudiante pertenezca a una sección asignada al docente
        const assignRes = await this.pool.query(
          `SELECT 1 FROM app.enrollments e
           JOIN app.section_staff_assignments ssa ON ssa.section_id = e.section_id
           WHERE e.student_id = $1
             AND ssa.account_id = $2
             AND ssa.status = 'ACTIVE'
             AND ssa.valid_from <= $3
             AND (ssa.valid_to IS NULL OR ssa.valid_to >= $3)
           UNION
           SELECT 1 FROM app.class_sessions cs
           JOIN app.enrollments e ON e.section_id = cs.section_id
           WHERE e.student_id = $1
             AND (cs.owner_id = $2 OR cs.opened_by = $2 OR cs.closed_by = $2)`,
          [studentId, actorId, today]
        );

        if (assignRes.rows.length === 0) {
          throw new ForbiddenError(
            'Acción restringida: el docente solo puede solicitar correcciones de aula para secciones asignadas o a su cargo'
          );
        }
        return;
      }
    }

    // 5. Personal de puerta en aula (sin rol de docente/admin)
    if (isControlStaff && !isAdmin && !isTeacher && context === 'CLASS') {
      if (isGuardian && type === 'JUSTIFICATION') {
        return;
      }
      throw new ForbiddenError(
        'Acción restringida: el personal de puerta no puede solicitar correcciones en el contexto de aula'
      );
    }
  }

  /**
   * Mapea una fila de base de datos a CorrectionView.
   */
  private mapCorrectionRow(r: any): CorrectionView {
    const schoolDayStr = r.school_day.toISOString
      ? r.school_day.toISOString().split('T')[0]
      : String(r.school_day).slice(0, 10);

    return {
      id: r.id,
      schoolId: r.school_id,
      context: r.context,
      targetId: r.target_id || null,
      studentId: r.student_id,
      schoolDay: schoolDayStr,
      type: r.type,
      status: r.status,
      requestedChange: typeof r.requested_change === 'string'
        ? JSON.parse(r.requested_change)
        : r.requested_change || {},
      reason: r.reason,
      evidenceKey: r.evidence_key || null,
      requestedBy: r.requested_by,
      requestedAt: new Date(r.requested_at).toISOString(),
      decidedBy: r.decided_by || null,
      decidedAt: r.decided_at ? new Date(r.decided_at).toISOString() : null,
      decisionReason: r.decision_reason || null,
      version: r.version,
    };
  }

  /**
   * Registra una intención de cambio, justificación o llegada extemporánea (RF-GAT-07, RF-COR-01).
   * La solicitud queda en estado SUBMITTED y NO altera registros de asistencia antes de su decisión.
   */
  async requestCorrection(
    actorId: string,
    schoolId: string,
    input: CorrectionInput,
    options?: { idempotencyKey?: string }
  ): Promise<CorrectionView> {
    const validated = CorrectionInputSchema.parse(input);

    // 1. Idempotencia previa si se suministró clave
    if (options?.idempotencyKey) {
      const existingIdem = await this.pool.query(
        `SELECT resource_id, response_body FROM app.idempotency_records
         WHERE actor_id = $1 AND operation_name = 'requestCorrection' AND idempotency_key = $2 AND state = 'COMPLETED'`,
        [actorId, options.idempotencyKey]
      );
      if (existingIdem.rows.length > 0) {
        if (existingIdem.rows[0].resource_id) {
          return this.getCorrection(actorId, schoolId, existingIdem.rows[0].resource_id);
        }
        if (existingIdem.rows[0].response_body) {
          const body = existingIdem.rows[0].response_body;
          return typeof body === 'string' ? JSON.parse(body) : body;
        }
      }
    }

    await this.assertRequester(
      actorId,
      schoolId,
      validated.context,
      validated.studentId,
      validated.type,
      validated.requestedChange
    );

    if (validated.context === 'CLASS') {
      if (hasUnsupportedClassCorrection(validated.type, validated.requestedChange)) {
        throw new ValidationError('En aula no se solicitan faltas, exenciones ni puntualidad; para una presencia omitida use MISSING_RECORD');
      }
    }

    // Validar que el estudiante exista y esté activo en la institución
    const stuRes = await this.pool.query(
      `SELECT id, status FROM app.students WHERE id = $1 AND school_id = $2`,
      [validated.studentId, schoolId]
    );
    if (stuRes.rows.length === 0) {
      throw new NotFoundError('Estudiante no encontrado en la institución');
    }
    if (stuRes.rows[0].status !== 'ACTIVE') {
      throw new ConflictError('El estudiante no se encuentra en estado activo');
    }

    // Si el contexto es GATE y se especificó targetId, validar jornada
    if (validated.context === 'GATE' && validated.targetId) {
      const gdRes = await this.pool.query(
        `SELECT id, state, school_day FROM app.gate_days WHERE id = $1 AND school_id = $2`,
        [validated.targetId, schoolId]
      );
      if (gdRes.rows.length === 0) {
        throw new NotFoundError('Jornada de puerta no encontrada');
      }
    }

    // Si el contexto es CLASS y se especificó targetId, validar sesión de clase
    if (validated.context === 'CLASS' && validated.targetId) {
      const csRes = await this.pool.query(
        `SELECT id, state, section_id, school_day FROM app.class_sessions WHERE id = $1 AND school_id = $2`,
        [validated.targetId, schoolId]
      );
      if (csRes.rows.length === 0) {
        throw new NotFoundError('Sesión de clase no encontrada');
      }
    }

    const now = this.clock.now();
    const correctionId = randomUUID();

    await this.pool.query(
      `INSERT INTO app.corrections (
         id, school_id, context, target_id, student_id, school_day,
         type, status, requested_change, reason, evidence_key,
         requested_by, requested_at, version, created_at, updated_at
       ) VALUES (
         $1, $2, $3, $4, $5, $6,
         $7, 'SUBMITTED', $8, $9, $10,
         $11, $12, 1, $12, $12
       )`,
      [
        correctionId,
        schoolId,
        validated.context,
        validated.targetId || null,
        validated.studentId,
        validated.schoolDay,
        validated.type,
        JSON.stringify(validated.requestedChange),
        validated.reason.trim(),
        validated.evidenceKey || null,
        actorId,
        now,
      ]
    );

    // Auditar creación de solicitud
    await this.pool.query(
      `INSERT INTO app.audit_events (
         school_id, actor_id, action, object_type, object_id, correlation_id, reason, details, occurred_at
       ) VALUES ($1, $2, 'CORRECTION_REQUESTED', 'CORRECTION', $3, gen_random_uuid(), $4, $5, $6)`,
      [
        schoolId,
        actorId,
        correctionId,
        validated.reason.trim(),
        JSON.stringify({
          context: validated.context,
          type: validated.type,
          studentId: validated.studentId,
          schoolDay: validated.schoolDay,
        }),
        now,
      ]
    );

    const result: CorrectionView = {
      id: correctionId,
      schoolId,
      context: validated.context,
      targetId: validated.targetId || null,
      studentId: validated.studentId,
      schoolDay: validated.schoolDay,
      type: validated.type,
      status: 'SUBMITTED',
      requestedChange: validated.requestedChange,
      reason: validated.reason.trim(),
      evidenceKey: validated.evidenceKey || null,
      requestedBy: actorId,
      requestedAt: now.toISOString(),
      decidedBy: null,
      decidedAt: null,
      decisionReason: null,
      version: 1,
    };

    // Guardar en app.idempotency_records si se suministró clave
    if (options?.idempotencyKey) {
      const requestHash = createHash('sha256').update(JSON.stringify(validated)).digest('hex');
      await this.pool.query(
        `INSERT INTO app.idempotency_records (
           actor_id, operation_name, idempotency_key, request_hash, state, http_status, resource_id, response_body, expires_at
         ) VALUES ($1, 'requestCorrection', $2, $3, 'COMPLETED', 201, $4, $5, NOW() + INTERVAL '7 days')
         ON CONFLICT (actor_id, operation_name, idempotency_key) DO UPDATE
         SET resource_id = EXCLUDED.resource_id, response_body = EXCLUDED.response_body`,
        [actorId, options.idempotencyKey, requestHash, correctionId, JSON.stringify(result)]
      );
    }

    return result;
  }


  /**
   * Resuelve una solicitud de corrección (RF-GAT-07, RF-COR-02).
   * - Restricción de auto-aprobación: el solicitante no puede aprobar su propia solicitud.
   * - Restricción de contexto puerta: solo ADMIN puede decidir correcciones en GATE (docente/tutor y portero rechazados).
   * - En aprobación de GATE: persiste ingreso en app.gate_entries con method EXCEPTIONAL,
   *   conservando la hora declarada y la fecha de aprobación, sin alterar aula.
   */
  async decideCorrection(
    actorId: string,
    schoolId: string,
    correctionId: string,
    input: DecisionInput,
    options?: { transaction: PoolClient; schoolDay: string },
  ): Promise<CorrectionView> {
    const validated = DecisionInputSchema.parse(input);

    const client = options?.transaction ?? await this.pool.connect();
    try {
      if (!options) await client.query('BEGIN');

      // 1. Obtener y bloquear la corrección
      const corrRes = await client.query(
        `SELECT * FROM app.corrections WHERE id = $1 AND school_id = $2 FOR UPDATE`,
        [correctionId, schoolId]
      );

      if (corrRes.rows.length === 0) {
        throw new NotFoundError('Solicitud de corrección no encontrada');
      }

      const correction = corrRes.rows[0];

      // 2. Validar estado de la solicitud
      if (correction.status !== 'SUBMITTED') {
        throw new ConflictError('La solicitud de corrección ya fue resuelta previamente');
      }

      // 3. Concurrencia optimista (expectedVersion)
      if (correction.version !== validated.expectedVersion) {
        throw new ConflictError(
          `Conflicto de concurrencia al resolver la corrección: versión actual (${correction.version}) difiere de la esperada (${validated.expectedVersion})`
        );
      }

      // 4. Verificación de permisos según el contexto (antes de reglas de dominio particulares)
      const today = options?.schoolDay ?? this.clock.todaySchoolDay();
      const adminRes = await client.query(
        `SELECT role FROM app.account_roles
         WHERE account_id = $1
           AND school_id = $2
           AND role = 'ADMIN'
           AND valid_from <= $3
           AND (valid_to IS NULL OR valid_to >= $3)`,
        [actorId, schoolId, today]
      );
      const isAdmin = adminRes.rows.length > 0;

      if (correction.context === 'GATE') {
        // En contexto GATE, solo ADMIN puede decidir
        if (!isAdmin) {
          throw new ForbiddenError(
            'Acción restringida: solo un administrador vigente de la institución puede decidir correcciones en el contexto de puerta'
          );
        }
      } else if (correction.context === 'CLASS') {
        // En contexto CLASS, puede decidir ADMIN o el tutor vigente de la sección del estudiante
        if (!isAdmin) {
          let sectionId: string | null = null;
          if (correction.target_id) {
            const sessRes = await client.query(
              `SELECT section_id FROM app.class_sessions WHERE id = $1 AND school_id = $2`,
              [correction.target_id, schoolId]
            );
            if (sessRes.rows.length > 0) {
              sectionId = sessRes.rows[0].section_id;
            }
          }

          if (!sectionId) {
            const enrRes = await client.query(
              `SELECT section_id FROM app.enrollments
               WHERE student_id = $1 AND school_id = $2 AND status = 'ACTIVE'
                 AND valid_from <= $3 AND (valid_to IS NULL OR valid_to >= $3)
               ORDER BY valid_from DESC LIMIT 1`,
              [correction.student_id, schoolId, correction.school_day]
            );
            if (enrRes.rows.length > 0) {
              sectionId = enrRes.rows[0].section_id;
            }
          }

          if (!sectionId) {
            throw new ConflictError(
              'No se encontró la sección correspondiente al estudiante para validar al tutor'
            );
          }

          const tutorRes = await client.query(
            `SELECT 1 FROM app.section_staff_assignments
             WHERE section_id = $1
               AND account_id = $2
               AND role_type = 'TUTOR'
               AND status = 'ACTIVE'
               AND valid_from <= $3
               AND (valid_to IS NULL OR valid_to >= $3)`,
            [sectionId, actorId, correction.school_day]
          );

          if (tutorRes.rows.length === 0) {
            throw new ForbiddenError(
              'Acción restringida: solo el tutor vigente de la sección o un administrador puede decidir correcciones de aula'
            );
          }
        }
      }

      // 5. Prohibición estricta de auto-aprobación (DT conservadora)
      if (correction.requested_by === actorId) {
        throw new ConflictError(
          'No se permite auto-aprobación: el usuario que solicita no puede resolver su propia solicitud'
        );
      }

      const now = this.clock.now();
      const newVersion = correction.version + 1;

      // 6. Si es aprobada y el contexto es GATE, aplicar el efecto en app.gate_entries
      if (validated.decision === 'APPROVED' && correction.context === 'GATE') {
        const requestedChange = typeof correction.requested_change === 'string'
          ? JSON.parse(correction.requested_change)
          : correction.requested_change || {};

        // Resolver gate_day_id
        let gateDayId = correction.target_id;
        if (!gateDayId) {
          const gdRes = await client.query(
            `SELECT gd.id 
             FROM app.gate_days gd
             JOIN app.gate_expected ge ON ge.gate_day_id = gd.id
             WHERE gd.school_id = $1 AND gd.school_day = $2 AND ge.student_id = $3
             LIMIT 1`,
            [schoolId, correction.school_day, correction.student_id]
          );
          if (gdRes.rows.length === 0) {
            throw new ConflictError(
              'No se encontró jornada de puerta correspondiente para registrar el ingreso excepcional'
            );
          }
          gateDayId = gdRes.rows[0].id;
        }

        // Obtener un punto físico de ingreso de la institución
        let gatePointId: string | null = null;
        const gpRes = await client.query(
          `SELECT id FROM app.gate_points WHERE school_id = $1 AND active = TRUE LIMIT 1`,
          [schoolId]
        );
        if (gpRes.rows.length > 0) {
          gatePointId = gpRes.rows[0].id;
        } else {
          const anyGp = await client.query(
            `SELECT id FROM app.gate_points WHERE school_id = $1 LIMIT 1`,
            [schoolId]
          );
          if (anyGp.rows.length > 0) {
            gatePointId = anyGp.rows[0].id;
          }
        }

        if (!gatePointId) {
          throw new ConflictError('No existe ningún punto de ingreso configurado en la institución');
        }

        // Hora declarada de llegada
        const effectiveArrival = requestedChange.effectiveArrivalAt
          ? new Date(requestedChange.effectiveArrivalAt)
          : now;

        // Determinar puntualidad sugerida según horario o especificación
        let punctuality = requestedChange.punctuality || 'UNDETERMINED';
        if (punctuality === 'UNDETERMINED') {
          const schRes = await client.query(
            `SELECT s.late_from
             FROM app.gate_days gd
             JOIN app.schedules s ON s.id = gd.schedule_version_id
             WHERE gd.id = $1`,
            [gateDayId]
          );
          if (schRes.rows.length > 0 && schRes.rows[0].late_from) {
            const lateFrom = String(schRes.rows[0].late_from);
            const localTimeStr = new Intl.DateTimeFormat('en-GB', {
              timeZone: 'America/Lima',
              hour: '2-digit',
              minute: '2-digit',
              second: '2-digit',
              hour12: false,
            }).format(effectiveArrival);

            punctuality = localTimeStr < lateFrom ? 'ON_TIME' : 'LATE';
          }
        }

        const candidateEntryId = randomUUID();

        // Insertar o actualizar ingreso de puerta excepcional conservando el ID persistido real
        const upsertGateRes = await client.query(
          `INSERT INTO app.gate_entries (
             id, school_id, gate_day_id, gate_point_id, student_id, scan_context_id,
             credential_id, observed_at, method, time_source, status,
             punctuality, effective_arrival_at, recorded_at, actor_id, version, created_at, updated_at
           ) VALUES (
             $1, $2, $3, $4, $5, NULL,
             NULL, $6, 'EXCEPTIONAL', 'DECLARED', 'ACTIVE',
             $7, $6, $8, $9, 1, $8, $8
           )
           ON CONFLICT (gate_day_id, student_id) WHERE status = 'ACTIVE'
           DO UPDATE SET
             effective_arrival_at = $6,
             punctuality = $7,
             method = 'EXCEPTIONAL',
             time_source = 'DECLARED_CORRECTION',
             actor_id = $9,
             version = app.gate_entries.version + 1,
             updated_at = $8
           RETURNING id, version`,
          [
            candidateEntryId,
            schoolId,
            gateDayId,
            gatePointId,
            correction.student_id,
            effectiveArrival,
            punctuality,
            now,
            actorId,
          ]
        );
        const entryId = String(upsertGateRes.rows[0].id);
        const entryVersion = Number(upsertGateRes.rows[0].version || 1);

        const schoolDayStr = correction.school_day instanceof Date
          ? correction.school_day.toISOString().split('T')[0]
          : String(correction.school_day).slice(0, 10);

        // Emitir evento outbox normativo GateEntryCorrected.v1
        const eventId = randomUUID();
        const correlationId = randomUUID();
        await client.query(
          `INSERT INTO app.outbox_events (
             event_id, event_type, schema_version, school_id, aggregate_type, aggregate_id, aggregate_version, correlation_id, payload, occurred_at
           ) VALUES ($1, 'GateEntryCorrected.v1', 1, $2, 'GATE_ENTRY', $3, $4, $5, $6, $7)`,
          [
            eventId,
            schoolId,
            entryId,
            entryVersion,
            correlationId,
            JSON.stringify({
              studentId: correction.student_id,
              schoolDay: schoolDayStr,
              context: 'GATE',
              entryId,
              effectiveArrivalAt: effectiveArrival.toISOString(),
              recordedAt: now.toISOString(),
              method: 'EXCEPTIONAL',
              timeSource: 'DECLARED',
              decidedBy: actorId,
              correctionId,
            }),
            now,
          ]
        );

        // Auditar en app.audit_events
        await client.query(
          `INSERT INTO app.audit_events (
             school_id, actor_id, action, object_type, object_id, correlation_id, reason, details, occurred_at
           ) VALUES ($1, $2, 'GATE_ENTRY_EXCEPTIONAL_APPROVED', 'GATE_ENTRY', $3, gen_random_uuid(), $4, $5, $6)`,
          [
            schoolId,
            actorId,
            entryId,
            validated.reason.trim(),
            JSON.stringify({
              correctionId,
              studentId: correction.student_id,
              declaredArrival: effectiveArrival.toISOString(),
              approvedAt: now.toISOString(),
            }),
            now,
          ]
        );
      }

      // 6b. Si es aprobada y el contexto es CLASS, aplicar el efecto en app.class_results
      if (validated.decision === 'APPROVED' && correction.context === 'CLASS') {
        const requestedChange = typeof correction.requested_change === 'string'
          ? JSON.parse(correction.requested_change)
          : correction.requested_change || {};
        if (hasUnsupportedClassCorrection(correction.type, requestedChange)) {
          throw new ConflictError('La solicitud de aula usa una regla anterior; solicite una corrección de presencia sin puntualidad.', 'CLASS_CORRECTION_UNSUPPORTED');
        }

        const schoolDayStr = correction.school_day instanceof Date
          ? correction.school_day.toISOString().split('T')[0]
          : String(correction.school_day).slice(0, 10);

        // Resolver sesión de clase
        let sessionId = correction.target_id;
        if (!sessionId) {
          const sessRes = await client.query(
            `SELECT cs.id FROM app.class_sessions cs
             JOIN app.enrollments e ON e.section_id = cs.section_id AND e.school_id = cs.school_id
             WHERE cs.school_id = $1 AND cs.school_day = $2 AND e.student_id = $3
             ORDER BY cs.created_at DESC, cs.id DESC LIMIT 1`,
            [schoolId, correction.school_day, correction.student_id]
          );
          if (sessRes.rows.length > 0) {
            sessionId = sessRes.rows[0].id;
          }
        }

        if (!sessionId) {
          throw new ConflictError(
            'No se encontró una sesión de clase correspondiente para aplicar la corrección de aula'
          );
        }

        let targetResultId: string | null = null;

        if (correction.type === 'MISSING_RECORD') {
          if (requestedChange.presence !== 'PRESENT') {
            throw new ValidationError('La corrección de un registro omitido debe confirmar presencia');
          }
          const rosterEntry = await client.query(
            `SELECT cs.id FROM app.class_sessions cs
             JOIN app.class_roster cr ON cr.session_id = cs.id AND cr.school_id = cs.school_id
             WHERE cs.id = $1 AND cs.school_id = $2 AND cs.school_day = $3
               AND cs.state = 'CLOSED' AND cr.student_id = $4
             FOR UPDATE OF cs`,
            [sessionId, schoolId, correction.school_day, correction.student_id]
          );
          if (rosterEntry.rows.length === 0) {
            throw new ConflictError('El estudiante no pertenece al padrón de la lista cerrada indicada');
          }
          const existing = await client.query(
            `SELECT id FROM app.class_results
             WHERE session_id = $1 AND school_id = $2 AND student_id = $3 AND status = 'ACTIVE'
             FOR UPDATE`,
            [sessionId, schoolId, correction.student_id]
          );
          if (existing.rows.length > 0) {
            throw new ConflictError('El estudiante ya tiene un resultado activo; revíselo antes de corregir');
          }
          targetResultId = randomUUID();
          await client.query(
            `INSERT INTO app.class_results (
               id, school_id, session_id, student_id, school_day,
               presence, punctuality, justification, recorded_at,
               effective_arrival_at, time_source, method, actor_id,
               status, version, created_at, updated_at
             ) VALUES (
               $1, $2, $3, $4, $5, 'PRESENT', 'UNDETERMINED', 'NONE', $6,
               NULL, 'NONE', 'EXCEPTIONAL', $7, 'ACTIVE', 1, $6, $6
             )`,
            [targetResultId, schoolId, sessionId, correction.student_id, correction.school_day, now, actorId]
          );
        } else if (correction.type === 'JUSTIFICATION') {
          const existing = await client.query(
            `SELECT id FROM app.class_results
             WHERE session_id = $1 AND school_id = $2 AND student_id = $3 AND status = 'ACTIVE'
             FOR UPDATE`,
            [sessionId, schoolId, correction.student_id]
          );
          if (existing.rows.length > 0) {
            targetResultId = existing.rows[0].id;
            await client.query(
              `UPDATE app.class_results SET justification = 'JUSTIFIED', actor_id = $1,
                 version = version + 1, updated_at = $2 WHERE id = $3`,
              [actorId, now, targetResultId]
            );
          }
          // Una justificación sin resultado se conserva en la solicitud, sin fabricar una falta.
        } else if (correction.type === 'WRONG_STUDENT') {
          const invalidated = await client.query(
            `UPDATE app.class_results
             SET status = 'INVALIDATED', presence = 'INVALIDATED',
                 observation = COALESCE(observation, '') || ' [Corregido por alumno equivocado: corrección ' || $1::text || ']',
                 actor_id = $2, version = version + 1, updated_at = $3
             WHERE session_id = $4 AND student_id = $5 AND school_id = $6 AND status = 'ACTIVE'
             RETURNING id`,
            [correctionId, actorId, now, sessionId, correction.student_id, schoolId]
          );
          if (invalidated.rows.length === 0) {
            throw new ConflictError('No existe un resultado activo para rectificar');
          }
          targetResultId = invalidated.rows[0].id;

          const replacementStudentId = requestedChange.replacementStudentId;
          if (replacementStudentId) {
            const roster = await client.query(
              `SELECT 1 FROM app.class_roster WHERE session_id = $1 AND school_id = $2 AND student_id = $3`,
              [sessionId, schoolId, replacementStudentId]
            );
            if (roster.rows.length === 0) {
              throw new ConflictError('El estudiante de reemplazo no pertenece al padrón de esta lista');
            }
            const existing = await client.query(
              `SELECT id, presence FROM app.class_results
               WHERE session_id = $1 AND school_id = $2 AND student_id = $3 AND status = 'ACTIVE'`,
              [sessionId, schoolId, replacementStudentId]
            );
            if (existing.rows.length > 0) {
              if (existing.rows[0].presence !== 'PRESENT') {
                throw new ConflictError('El estudiante de reemplazo tiene un resultado que requiere revisión');
              }
              targetResultId = existing.rows[0].id;
            } else {
              targetResultId = randomUUID();
              await client.query(
                `INSERT INTO app.class_results (
                   id, school_id, session_id, student_id, school_day,
                   presence, punctuality, justification, recorded_at, effective_arrival_at,
                   time_source, method, actor_id, status, version, created_at, updated_at
                 ) VALUES (
                   $1, $2, $3, $4, $5, 'PRESENT', 'UNDETERMINED', 'NONE', $6, NULL,
                   'NONE', 'EXCEPTIONAL', $7, 'ACTIVE', 1, $6, $6
                 )`,
                [targetResultId, schoolId, sessionId, replacementStudentId, correction.school_day, now, actorId]
              );
            }
          }
        } else {
          throw new ConflictError('Este tipo de corrección no se aplica a la asistencia de aula');
        }
        if (targetResultId) {
          // Emitir evento outbox normativo ClassroomAttendanceCorrected.v1
          const eventId = randomUUID();
          const correlationId = randomUUID();
          await client.query(
            `INSERT INTO app.outbox_events (
               event_id, event_type, schema_version, school_id, aggregate_type, aggregate_id, aggregate_version, correlation_id, payload, occurred_at
             ) VALUES ($1, 'ClassroomAttendanceCorrected.v1', 1, $2, 'CLASS_RESULT', $3, 1, $4, $5, $6)`,
            [
              eventId,
              schoolId,
              targetResultId,
              correlationId,
              JSON.stringify({
                studentId: correction.student_id,
                schoolDay: schoolDayStr,
                context: 'CLASS',
                sessionId,
                decidedBy: actorId,
                correctionId,
                type: correction.type,
              }),
              now,
            ]
          );

          // Auditar en app.audit_events
          await client.query(
            `INSERT INTO app.audit_events (
               school_id, actor_id, action, object_type, object_id, correlation_id, reason, details, occurred_at
             ) VALUES ($1, $2, 'CLASSROOM_ATTENDANCE_CORRECTED', 'CLASS_RESULT', $3, gen_random_uuid(), $4, $5, $6)`,
            [
              schoolId,
              actorId,
              targetResultId,
              validated.reason.trim(),
              JSON.stringify({
                correctionId,
                studentId: correction.student_id,
                sessionId,
                type: correction.type,
              }),
              now,
            ]
          );
        }
      }

      // 7. Actualizar la corrección a APPROVED o REJECTED
      await client.query(
        `UPDATE app.corrections
         SET status = $1,
             decided_by = $2,
             decided_at = $3,
             decision_reason = $4,
             version = $5,
             updated_at = $3
         WHERE id = $6`,
        [
          validated.decision,
          actorId,
          now,
          validated.reason.trim(),
          newVersion,
          correctionId,
        ]
      );

      // Auditar decisión de la corrección
      await client.query(
        `INSERT INTO app.audit_events (
           school_id, actor_id, action, object_type, object_id, correlation_id, reason, details, occurred_at
         ) VALUES ($1, $2, $3, 'CORRECTION', $4, gen_random_uuid(), $5, $6, $7)`,
        [
          schoolId,
          actorId,
          validated.decision === 'APPROVED' ? 'CORRECTION_APPROVED' : 'CORRECTION_REJECTED',
          correctionId,
          validated.reason.trim(),
          JSON.stringify({
            context: correction.context,
            decision: validated.decision,
            expectedVersion: validated.expectedVersion,
          }),
          now,
        ]
      );

      if (!options) await client.query('COMMIT');

      return {
        ...this.mapCorrectionRow(correction),
        status: validated.decision,
        decidedBy: actorId,
        decidedAt: now.toISOString(),
        decisionReason: validated.reason.trim(),
        version: newVersion,
      };
    } catch (err) {
      if (!options) await client.query('ROLLBACK');
      throw err;
    } finally {
      if (!options) client.release();
    }
  }

  /**
   * Obtiene una corrección por su ID.
   */
  async getCorrection(
    actorId: string,
    schoolId: string,
    correctionId: string
  ): Promise<CorrectionView> {
    const res = await this.pool.query(
      `SELECT * FROM app.corrections WHERE id = $1 AND school_id = $2`,
      [correctionId, schoolId]
    );

    if (res.rows.length === 0) {
      throw new NotFoundError('Solicitud de corrección no encontrada');
    }

    return this.mapCorrectionRow(res.rows[0]);
  }

  /**
   * Retira una solicitud de corrección por parte del usuario solicitante (RF-COR-01).
   * Solo el solicitante original puede retirarla mientras permanezca en estado SUBMITTED.
   */
  async withdrawCorrection(
    actorId: string,
    schoolId: string,
    correctionId: string,
    input: VersionedReason
  ): Promise<{ ok: boolean }> {
    const validated = VersionedReasonSchema.parse(input);

    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');

      const corrRes = await client.query(
        `SELECT * FROM app.corrections WHERE id = $1 AND school_id = $2 FOR UPDATE`,
        [correctionId, schoolId]
      );

      if (corrRes.rows.length === 0) {
        throw new NotFoundError('Solicitud de corrección no encontrada');
      }

      const correction = corrRes.rows[0];

      // 1. Autorización: solo el solicitante puede retirar
      if (correction.requested_by !== actorId) {
        throw new ForbiddenError('Solo el usuario solicitante puede retirar la solicitud de corrección');
      }

      // 2. Solo mientras esté SUBMITTED
      if (correction.status !== 'SUBMITTED') {
        throw new ConflictError(
          `La solicitud ya fue resuelta o retirada previamente (estado actual: ${correction.status})`
        );
      }

      // 3. Concurrencia optimista
      if (correction.version !== validated.expectedVersion) {
        throw new ConflictError(
          `Conflicto de concurrencia al retirar la corrección: versión actual (${correction.version}) difiere de la esperada (${validated.expectedVersion})`
        );
      }

      const now = this.clock.now();
      const newVersion = correction.version + 1;

      await client.query(
        `UPDATE app.corrections
         SET status = 'WITHDRAWN',
             decision_reason = $1,
             version = $2,
             updated_at = $3
         WHERE id = $4`,
        [validated.reason.trim(), newVersion, now, correctionId]
      );

      // Auditar retiro
      await client.query(
        `INSERT INTO app.audit_events (
           school_id, actor_id, action, object_type, object_id, correlation_id, reason, details, occurred_at
         ) VALUES ($1, $2, 'CORRECTION_WITHDRAWN', 'CORRECTION', $3, gen_random_uuid(), $4, $5, $6)`,
        [
          schoolId,
          actorId,
          correctionId,
          validated.reason.trim(),
          JSON.stringify({
            context: correction.context,
            previousVersion: correction.version,
            newVersion,
          }),
          now,
        ]
      );

      await client.query('COMMIT');
      return { ok: true };
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  /**
   * Lista solicitudes de corrección con autorización por ámbito y filtros (RF-COR-01).
   * Devuelve CorrectionPage ({ items, nextCursor }).
   */
  async listCorrections(
    actorId: string,
    schoolId: string,
    query?: {
      context?: string;
      studentId?: string;
      sectionId?: string;
      status?: string;
      state?: string;
      cursor?: string;
      limit?: number;
    }
  ): Promise<CorrectionPage> {
    const today = this.clock.todaySchoolDay();

    // 1. Roles del actor
    const roleRes = await this.pool.query(
      `SELECT role FROM app.account_roles
       WHERE account_id = $1
         AND school_id = $2
         AND valid_from <= $3
         AND (valid_to IS NULL OR valid_to >= $3)`,
      [actorId, schoolId, today]
    );

    const roles = roleRes.rows.map((r) => r.role);
    const isAdmin = roles.includes('ADMIN');
    const isTeacher = roles.includes('TEACHER');

    // 2. Verificar si es apoderado
    const guardRes = await this.pool.query(
      `SELECT gsl.student_id FROM app.guardians g
       JOIN app.guardian_student_links gsl ON gsl.guardian_id = g.id
       WHERE g.account_id = $1 AND gsl.status = 'ACTIVE'`,
      [actorId]
    );
    const isGuardian = guardRes.rows.length > 0;
    const guardianStudentIds = guardRes.rows.map((r) => r.student_id);

    if (!isAdmin && !isTeacher && !isGuardian) {
      throw new ForbiddenError('Acción restringida: el usuario no tiene permisos para consultar correcciones');
    }

    const conditions: string[] = ['c.school_id = $1'];
    const params: any[] = [schoolId];

    // 3. Filtro de ámbito de autorización
    if (isGuardian && !isAdmin && !isTeacher) {
      if (query?.studentId) {
        if (!guardianStudentIds.includes(query.studentId)) {
          throw new ForbiddenError('El apoderado no puede consultar correcciones de estudiantes no vinculados');
        }
        params.push(query.studentId);
        conditions.push(`c.student_id = $${params.length}`);
      } else {
        if (guardianStudentIds.length === 0) {
          params.push(actorId);
          conditions.push(`c.requested_by = $${params.length}`);
        } else {
          params.push(guardianStudentIds);
          params.push(actorId);
          conditions.push(`(c.student_id = ANY($${params.length - 1}) OR c.requested_by = $${params.length})`);
        }
      }
    } else if (isTeacher && !isAdmin) {
      if (query?.sectionId) {
        // Verificar que la sección esté asignada al docente
        const secRes = await this.pool.query(
          `SELECT 1 FROM app.section_staff_assignments
           WHERE account_id = $1 AND section_id = $2 AND status = 'ACTIVE'
             AND valid_from <= $3 AND (valid_to IS NULL OR valid_to >= $3)`,
          [actorId, query.sectionId, today]
        );
        if (secRes.rows.length === 0) {
          throw new ForbiddenError('El docente no puede consultar correcciones de una sección que no tiene asignada');
        }
      }

      if (query?.studentId) {
        params.push(query.studentId);
        conditions.push(`c.student_id = $${params.length}`);
      }
    } else {
      // ADMIN
      if (query?.studentId) {
        params.push(query.studentId);
        conditions.push(`c.student_id = $${params.length}`);
      }
    }

    if (query?.context) {
      params.push(query.context);
      conditions.push(`c.context = $${params.length}`);
    }

    const statusFilter = query?.state || query?.status;
    if (statusFilter) {
      params.push(statusFilter);
      conditions.push(`c.status = $${params.length}`);
    }

    let joinEnrollment = '';
    if (query?.sectionId) {
      joinEnrollment = `JOIN app.enrollments enr ON enr.student_id = c.student_id AND enr.status = 'ACTIVE'`;
      params.push(query.sectionId);
      conditions.push(`enr.section_id = $${params.length}`);
    }

    if (query?.cursor) {
      try {
        const cursorDate = new Date(query.cursor);
        if (!isNaN(cursorDate.getTime())) {
          params.push(cursorDate);
          conditions.push(`c.requested_at < $${params.length}`);
        }
      } catch {
        // Ignorar cursor mal formado
      }
    }

    const limit = Math.min(Math.max(query?.limit || 50, 1), 100);
    params.push(limit + 1);

    const res = await this.pool.query(
      `SELECT c.* FROM app.corrections c
       ${joinEnrollment}
       WHERE ${conditions.join(' AND ')}
       ORDER BY c.requested_at DESC, c.id DESC
       LIMIT $${params.length}`,
      params
    );

    let nextCursor: string | null = null;
    let rows = res.rows;
    if (rows.length > limit) {
      rows = rows.slice(0, limit);
      const lastRow = rows[rows.length - 1];
      nextCursor = new Date(lastRow.requested_at).toISOString();
    }

    return {
      items: rows.map((r) => this.mapCorrectionRow(r)),
      nextCursor,
    };
  }

  /**
   * Registra una exención escolar previa por contexto (RF-COR-03).
   * Contextos: GATE, CLASS o BOTH (mapeado a ALL en BD).
   * Permisos: ADMIN_OR_CLASS_TUTOR (Tutor restringido a su sección y solo contexto CLASS).
   */
  async createExemption(
    actorId: string,
    schoolId: string,
    input: ExemptionInput,
    options?: { idempotencyKey?: string }
  ): Promise<{ ok: boolean; id: string }> {
    const validated = ExemptionInputSchema.parse(input);

    // 1. Idempotencia previa
    if (options?.idempotencyKey) {
      const existingIdem = await this.pool.query(
        `SELECT resource_id, response_body FROM app.idempotency_records
         WHERE actor_id = $1 AND operation_name = 'createExemption' AND idempotency_key = $2 AND state = 'COMPLETED'`,
        [actorId, options.idempotencyKey]
      );
      if (existingIdem.rows.length > 0) {
        return { ok: true, id: existingIdem.rows[0].resource_id };
      }
    }

    if (validated.from > validated.to) {
      throw new ValidationError('La fecha inicial (from) no puede ser posterior a la fecha final (to)');
    }

    // 2. Verificar existencia del estudiante en la escuela
    const stuRes = await this.pool.query(
      `SELECT id, status FROM app.students WHERE id = $1 AND school_id = $2`,
      [validated.studentId, schoolId]
    );
    if (stuRes.rows.length === 0) {
      throw new NotFoundError('Estudiante no encontrado en la institución');
    }
    if (stuRes.rows[0].status !== 'ACTIVE') {
      throw new ConflictError('El estudiante no se encuentra en estado activo');
    }

    // 3. Autorización (ADMIN_OR_CLASS_TUTOR)
    const today = this.clock.todaySchoolDay();
    const adminRes = await this.pool.query(
      `SELECT 1 FROM app.account_roles
       WHERE account_id = $1 AND school_id = $2 AND role = 'ADMIN'
         AND valid_from <= $3 AND (valid_to IS NULL OR valid_to >= $3)`,
      [actorId, schoolId, today]
    );
    const isAdmin = adminRes.rows.length > 0;

    if (!isAdmin) {
      // Un tutor no puede otorgar exenciones que afecten puerta
      if (validated.context === 'GATE' || validated.context === 'BOTH') {
        throw new ForbiddenError(
          'Acción restringida: solo un administrador vigente puede otorgar exenciones que incluyan el contexto de puerta'
        );
      }

      // En CLASS, verificar que el docente sea tutor activo de la sección del estudiante
      const tutorRes = await this.pool.query(
        `SELECT 1 FROM app.enrollments e
         JOIN app.section_staff_assignments ssa ON ssa.section_id = e.section_id
         WHERE e.student_id = $1
           AND e.school_id = $2
           AND e.status = 'ACTIVE'
           AND ssa.account_id = $3
           AND ssa.role_type = 'TUTOR'
           AND ssa.status = 'ACTIVE'
           AND ssa.valid_from <= $4
           AND (ssa.valid_to IS NULL OR ssa.valid_to >= $4)`,
        [validated.studentId, schoolId, actorId, validated.from]
      );

      if (tutorRes.rows.length === 0) {
        throw new ForbiddenError(
          'Acción restringida: solo el tutor vigente de la sección del estudiante o un administrador pueden otorgar exenciones'
        );
      }
    }

    const dbContext = validated.context === 'BOTH' ? 'ALL' : validated.context;
    const exemptionId = randomUUID();
    const now = this.clock.now();

    await this.pool.query(
      `INSERT INTO app.exemptions (
         id, school_id, student_id, context, start_date, end_date, reason, status, approved_by, version, created_at, updated_at
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, 'APPROVED', $8, 1, $9, $9)`,
      [
        exemptionId,
        schoolId,
        validated.studentId,
        dbContext,
        validated.from,
        validated.to,
        validated.reason.trim(),
        actorId,
        now,
      ]
    );

    // Auditar creación de exención
    await this.pool.query(
      `INSERT INTO app.audit_events (
         school_id, actor_id, action, object_type, object_id, correlation_id, reason, details, occurred_at
       ) VALUES ($1, $2, 'EXEMPTION_CREATED', 'EXEMPTION', $3, gen_random_uuid(), $4, $5, $6)`,
      [
        schoolId,
        actorId,
        exemptionId,
        validated.reason.trim(),
        JSON.stringify({
          studentId: validated.studentId,
          context: validated.context,
          from: validated.from,
          to: validated.to,
        }),
        now,
      ]
    );

    // Guardar en app.idempotency_records si se suministró clave
    if (options?.idempotencyKey) {
      const requestHash = createHash('sha256').update(JSON.stringify(validated)).digest('hex');
      await this.pool.query(
        `INSERT INTO app.idempotency_records (
           actor_id, operation_name, idempotency_key, request_hash, state, http_status, resource_id, response_body, expires_at
         ) VALUES ($1, 'createExemption', $2, $3, 'COMPLETED', 201, $4, $5, NOW() + INTERVAL '7 days')
         ON CONFLICT (actor_id, operation_name, idempotency_key) DO UPDATE
         SET resource_id = EXCLUDED.resource_id, response_body = EXCLUDED.response_body`,
        [actorId, options.idempotencyKey, requestHash, exemptionId, JSON.stringify({ ok: true, id: exemptionId })]
      );
    }

    return { ok: true, id: exemptionId };
  }

  /**
   * Revoca una exención escolar previamente otorgada (RF-COR-03).
   * Permisos: ADMIN_OR_CLASS_TUTOR (Tutor restringido a su sección y solo contexto CLASS).
   */
  async revokeExemption(
    actorId: string,
    schoolId: string,
    exemptionId: string,
    input: VersionedReason
  ): Promise<{ ok: boolean }> {
    const validated = VersionedReasonSchema.parse(input);

    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');

      const exRes = await client.query(
        `SELECT * FROM app.exemptions WHERE id = $1 AND school_id = $2 FOR UPDATE`,
        [exemptionId, schoolId]
      );

      if (exRes.rows.length === 0) {
        throw new NotFoundError('Exención no encontrada');
      }

      const exemption = exRes.rows[0];

      if (exemption.status === 'REVOKED') {
        throw new ConflictError('La exención ya se encuentra revocada previamente');
      }

      if (exemption.version !== validated.expectedVersion) {
        throw new ConflictError(
          `Conflicto de concurrencia al revocar la exención: versión actual (${exemption.version}) difiere de la esperada (${validated.expectedVersion})`
        );
      }

      const today = this.clock.todaySchoolDay();
      const adminRes = await client.query(
        `SELECT 1 FROM app.account_roles
         WHERE account_id = $1 AND school_id = $2 AND role = 'ADMIN'
           AND valid_from <= $3 AND (valid_to IS NULL OR valid_to >= $3)`,
        [actorId, schoolId, today]
      );
      const isAdmin = adminRes.rows.length > 0;

      if (!isAdmin) {
        if (exemption.context === 'GATE' || exemption.context === 'ALL') {
          throw new ForbiddenError(
            'Acción restringida: solo un administrador vigente puede revocar exenciones que incluyan el contexto de puerta'
          );
        }

        const tutorRes = await client.query(
          `SELECT 1 FROM app.enrollments e
           JOIN app.section_staff_assignments ssa ON ssa.section_id = e.section_id
           WHERE e.student_id = $1
             AND e.school_id = $2
             AND e.status = 'ACTIVE'
             AND ssa.account_id = $3
             AND ssa.role_type = 'TUTOR'
             AND ssa.status = 'ACTIVE'
             AND ssa.valid_from <= $4
             AND (ssa.valid_to IS NULL OR ssa.valid_to >= $4)`,
          [exemption.student_id, schoolId, actorId, today]
        );

        if (tutorRes.rows.length === 0) {
          throw new ForbiddenError(
            'Acción restringida: solo el tutor vigente de la sección o un administrador pueden revocar la exención'
          );
        }
      }

      const now = this.clock.now();
      const newVersion = exemption.version + 1;

      await client.query(
        `UPDATE app.exemptions
         SET status = 'REVOKED',
             version = $1,
             updated_at = $2
         WHERE id = $3`,
        [newVersion, now, exemptionId]
      );

      // Auditar revocación
      await client.query(
        `INSERT INTO app.audit_events (
           school_id, actor_id, action, object_type, object_id, correlation_id, reason, details, occurred_at
         ) VALUES ($1, $2, 'EXEMPTION_REVOKED', 'EXEMPTION', $3, gen_random_uuid(), $4, $5, $6)`,
        [
          schoolId,
          actorId,
          exemptionId,
          validated.reason.trim(),
          JSON.stringify({
            studentId: exemption.student_id,
            context: exemption.context,
            previousVersion: exemption.version,
            newVersion,
          }),
          now,
        ]
      );

      await client.query('COMMIT');
      return { ok: true };
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  /**
   * Lista exenciones escolares con autorización por ámbito (RF-COR-03).
   */
  async listExemptions(
    actorId: string,
    schoolId: string,
    query?: {
      studentId?: string;
      from?: string;
      to?: string;
      cursor?: string;
      limit?: number;
      context?: string;
    }
  ): Promise<ExemptionPage> {
    const today = this.clock.todaySchoolDay();

    const roleRes = await this.pool.query(
      `SELECT role FROM app.account_roles
       WHERE account_id = $1 AND school_id = $2
         AND valid_from <= $3 AND (valid_to IS NULL OR valid_to >= $3)`,
      [actorId, schoolId, today]
    );
    const roles = roleRes.rows.map((r) => r.role);
    const isAdmin = roles.includes('ADMIN');
    const isTeacher = roles.includes('TEACHER');

    const guardRes = await this.pool.query(
      `SELECT gsl.student_id FROM app.guardians g
       JOIN app.guardian_student_links gsl ON gsl.guardian_id = g.id
       WHERE g.account_id = $1 AND gsl.status = 'ACTIVE'`,
      [actorId]
    );
    const isGuardian = guardRes.rows.length > 0;
    const guardianStudentIds = guardRes.rows.map((r) => r.student_id);

    if (!isAdmin && !isTeacher && !isGuardian) {
      throw new ForbiddenError('Acción restringida: el usuario no tiene permisos para consultar exenciones');
    }

    const conditions: string[] = ['e.school_id = $1'];
    const params: any[] = [schoolId];

    if (isGuardian && !isAdmin && !isTeacher) {
      if (query?.studentId) {
        if (!guardianStudentIds.includes(query.studentId)) {
          throw new ForbiddenError('El apoderado no puede consultar exenciones de estudiantes no vinculados');
        }
        params.push(query.studentId);
        conditions.push(`e.student_id = $${params.length}`);
      } else {
        if (guardianStudentIds.length === 0) {
          return { items: [], nextCursor: null };
        }
        params.push(guardianStudentIds);
        conditions.push(`e.student_id = ANY($${params.length})`);
      }
    } else if (isTeacher && !isAdmin) {
      if (query?.studentId) {
        params.push(query.studentId);
        conditions.push(`e.student_id = $${params.length}`);
      } else {
        // Docente ve estudiantes de secciones asignadas
        const secRes = await this.pool.query(
          `SELECT DISTINCT enr.student_id FROM app.enrollments enr
           JOIN app.section_staff_assignments ssa ON ssa.section_id = enr.section_id
           WHERE ssa.account_id = $1 AND ssa.status = 'ACTIVE' AND enr.status = 'ACTIVE'
             AND ssa.valid_from <= $2 AND (ssa.valid_to IS NULL OR ssa.valid_to >= $2)`,
          [actorId, today]
        );
        const assignedStudentIds = secRes.rows.map((r) => r.student_id);
        if (assignedStudentIds.length === 0) {
          return { items: [], nextCursor: null };
        }
        params.push(assignedStudentIds);
        conditions.push(`e.student_id = ANY($${params.length})`);
      }
    } else {
      // ADMIN
      if (query?.studentId) {
        params.push(query.studentId);
        conditions.push(`e.student_id = $${params.length}`);
      }
    }

    if (query?.from) {
      params.push(query.from);
      conditions.push(`e.end_date >= $${params.length}`);
    }
    if (query?.to) {
      params.push(query.to);
      conditions.push(`e.start_date <= $${params.length}`);
    }
    if (query?.context) {
      const dbContext = query.context === 'BOTH' ? 'ALL' : query.context;
      params.push(dbContext);
      conditions.push(`e.context = $${params.length}`);
    }

    if (query?.cursor) {
      try {
        const cursorDate = new Date(query.cursor);
        if (!isNaN(cursorDate.getTime())) {
          params.push(cursorDate);
          conditions.push(`e.created_at < $${params.length}`);
        }
      } catch {}
    }

    const limit = Math.min(Math.max(query?.limit || 50, 1), 100);
    params.push(limit + 1);

    const res = await this.pool.query(
      `SELECT e.* FROM app.exemptions e
       WHERE ${conditions.join(' AND ')}
       ORDER BY e.created_at DESC, e.id DESC
       LIMIT $${params.length}`,
      params
    );

    let nextCursor: string | null = null;
    let rows = res.rows;
    if (rows.length > limit) {
      rows = rows.slice(0, limit);
      const lastRow = rows[rows.length - 1];
      nextCursor = new Date(lastRow.created_at).toISOString();
    }

    const items: Exemption[] = rows.map((r) => {
      const fromStr = r.start_date instanceof Date ? r.start_date.toISOString().split('T')[0] : String(r.start_date).slice(0, 10);
      const toStr = r.end_date instanceof Date ? r.end_date.toISOString().split('T')[0] : String(r.end_date).slice(0, 10);
      const apiContext = r.context === 'ALL' ? 'BOTH' : r.context;
      return {
        id: r.id,
        studentId: r.student_id,
        context: apiContext,
        from: fromStr,
        to: toStr,
        active: r.status === 'APPROVED',
        version: r.version,
        reason: r.reason,
        approvedBy: r.approved_by,
      };
    });

    return { items, nextCursor };
  }

  /**
   * Obtiene el resumen de asistencia y desglose de ausencias justificadas (RF-COR-03, RF-REP-01).
   * Regla crítica de aceptación:
   * "Ausencia justificada sigue en total de ausencias con desglose."
   * "Justificar no transforma tarde en puntual ni ausencia en presencia."
   */
  async getAttendanceSummary(
    actorId: string,
    schoolId: string,
    query: {
      studentId: string;
      context: 'GATE' | 'CLASS';
      from: string;
      to: string;
    }
  ): Promise<AttendanceSummary> {
    if (query.from > query.to) {
      throw new ValidationError('La fecha inicial (from) no puede ser posterior a la fecha final (to)');
    }

    const today = this.clock.todaySchoolDay();
    const roleRes = await this.pool.query(
      `SELECT role FROM app.account_roles
       WHERE account_id = $1 AND school_id = $2
         AND valid_from <= $3 AND (valid_to IS NULL OR valid_to >= $3)`,
      [actorId, schoolId, today]
    );
    const roles = roleRes.rows.map((r) => r.role);
    const isAdmin = roles.includes('ADMIN');
    const isTeacher = roles.includes('TEACHER');

    const guardRes = await this.pool.query(
      `SELECT 1 FROM app.guardians g
       JOIN app.guardian_student_links gsl ON gsl.guardian_id = g.id
       WHERE g.account_id = $1 AND gsl.student_id = $2 AND gsl.status = 'ACTIVE'`,
      [actorId, query.studentId]
    );
    const isGuardian = guardRes.rows.length > 0;

    if (!isAdmin && !isTeacher && !isGuardian) {
      throw new ForbiddenError('Acción restringida: el usuario no tiene permisos para consultar el resumen del estudiante');
    }

    if (query.context === 'CLASS') {
      const res = await this.pool.query(
        `SELECT r.presence, r.punctuality, r.justification, cs.state AS session_state
         FROM app.class_results r
         JOIN app.class_sessions cs ON cs.id = r.session_id AND cs.school_id = r.school_id
         WHERE r.school_id = $1 AND r.student_id = $2 AND r.school_day BETWEEN $3 AND $4 AND r.status = 'ACTIVE'
         UNION ALL
         SELECT NULL AS presence, NULL AS punctuality, NULL AS justification, cs.state AS session_state
         FROM app.class_roster cr
         JOIN app.class_sessions cs ON cs.id = cr.session_id AND cs.school_id = cr.school_id
         LEFT JOIN app.class_results r ON r.session_id = cr.session_id AND r.school_id = cr.school_id
           AND r.student_id = cr.student_id AND r.status = 'ACTIVE'
         WHERE cr.school_id = $1 AND cr.student_id = $2 AND cs.school_day BETWEEN $3 AND $4
           AND cr.exempt = FALSE AND r.id IS NULL`,
        [schoolId, query.studentId, query.from, query.to]
      );

      let presentOrEntry = 0;
      let absentOrNoEntry = 0;
      let justifiedAbsences = 0;
      let late = 0;
      let onTime = 0;
      let undetermined = 0;
      let pendingOrReview = 0;
      let notRegistered = 0;
      let exempt = 0;

      for (const row of res.rows) {
        if (row.presence === null) {
          if (row.session_state === 'CLOSED') notRegistered++;
          else pendingOrReview++;
        } else if (row.presence === 'PRESENT') {
          presentOrEntry++;
          if (row.punctuality === 'ON_TIME') onTime++;
          else if (row.punctuality === 'LATE') late++;
          else undetermined++;
        } else if (row.presence === 'ABSENT') {
          absentOrNoEntry++; // La ausencia justificada SIGUE en el total de ausencias
          if (row.justification === 'JUSTIFIED') {
            justifiedAbsences++; // Desglose de justificadas
          }
        } else if (row.presence === 'EXEMPT') {
          exempt++;
        } else if (row.presence === 'PENDING' && row.session_state === 'CLOSED') {
          notRegistered++;
        } else if (row.presence === 'PENDING' || row.presence === 'PENDING_REVIEW') {
          pendingOrReview++;
        }
      }

      const totalExpected = presentOrEntry + absentOrNoEntry;
      const rate = totalExpected > 0 ? Number((presentOrEntry / totalExpected).toFixed(4)) : null;

      return {
        context: 'CLASS',
        from: query.from,
        to: query.to,
        presentOrEntry,
        absentOrNoEntry,
        justifiedAbsences,
        late,
        onTime,
        undetermined,
        pendingOrReview,
        notRegistered,
        exempt,
        rate,
      };
    } else {
      // GATE
      const expRes = await this.pool.query(
        `SELECT ge.exempt, ge.student_id, gd.school_day
         FROM app.gate_expected ge
         JOIN app.gate_days gd ON gd.id = ge.gate_day_id
         WHERE ge.school_id = $1 AND ge.student_id = $2 AND gd.school_day BETWEEN $3 AND $4`,
        [schoolId, query.studentId, query.from, query.to]
      );

      const entRes = await this.pool.query(
        `SELECT punctuality, status
         FROM app.gate_entries
         WHERE school_id = $1 AND student_id = $2 AND status = 'ACTIVE'
           AND gate_day_id IN (SELECT id FROM app.gate_days WHERE school_id = $1 AND school_day BETWEEN $3 AND $4)`,
        [schoolId, query.studentId, query.from, query.to]
      );

      let presentOrEntry = entRes.rows.length;
      let onTime = entRes.rows.filter((r) => r.punctuality === 'ON_TIME').length;
      let late = entRes.rows.filter((r) => r.punctuality === 'LATE').length;
      let undetermined = entRes.rows.filter((r) => r.punctuality === 'UNDETERMINED').length;
      let exempt = expRes.rows.filter((r) => r.exempt).length;
      let absentOrNoEntry = Math.max(0, expRes.rows.length - exempt - presentOrEntry);

      const totalExpected = presentOrEntry + absentOrNoEntry;
      const rate = totalExpected > 0 ? Number((presentOrEntry / totalExpected).toFixed(4)) : null;

      return {
        context: 'GATE',
        from: query.from,
        to: query.to,
        presentOrEntry,
        absentOrNoEntry,
        justifiedAbsences: 0,
        late,
        onTime,
        undetermined,
        pendingOrReview: 0,
        exempt,
        rate,
      };
    }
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
   * Previsualiza el impacto de una enmienda de padrón en una sesión de aula (RF-COR-04).
   * - Detecta si los alumnos agregados tienen asistencia activa en otra sección del mismo día escolar.
   * - Identifica los registros afectados por remoción de alumnos.
   * - Guarda la vista previa con TTL de 15 minutos en app.roster_amendment_previews.
   */
  async previewRosterAmendment(
    actorId: string,
    schoolId: string,
    sessionId: string,
    rawInput: RosterAmendmentInput,
    options?: { idempotencyKey?: string }
  ): Promise<RosterAmendmentPreview> {
    const input = RosterAmendmentInputSchema.parse(rawInput);
    await this.assertAdmin(actorId, schoolId);

    if (options?.idempotencyKey) {
      const existingIdem = await this.pool.query(
        `SELECT resource_id, response_body FROM app.idempotency_records
         WHERE actor_id = $1 AND operation_name = 'previewRosterAmendment' AND idempotency_key = $2 AND state = 'COMPLETED'`,
        [actorId, options.idempotencyKey]
      );
      if (existingIdem.rows.length > 0) {
        const body = existingIdem.rows[0].response_body;
        return typeof body === 'string' ? JSON.parse(body) : body;
      }
    }

    const sessionRes = await this.pool.query(
      `SELECT * FROM app.class_sessions WHERE id = $1 AND school_id = $2`,
      [sessionId, schoolId]
    );
    if (sessionRes.rows.length === 0) {
      throw new NotFoundError('Sesión de aula no encontrada');
    }
    const session = sessionRes.rows[0];

    if (session.version !== input.expectedVersion) {
      throw new ConflictError(
        `Conflicto de versión en sesión de aula: versión actual es ${session.version}, esperada ${input.expectedVersion}`,
        'VERSION_CONFLICT'
      );
    }

    const schoolDayStr = session.school_day.toISOString
      ? session.school_day.toISOString().split('T')[0]
      : String(session.school_day).slice(0, 10);

    // 1. Resolver estudiantes a agregar
    const addedStudents: StudentMini[] = [];
    if (input.addStudentIds.length > 0) {
      const addedRes = await this.pool.query(
        `SELECT id, code, given_names, family_names
         FROM app.students
         WHERE school_id = $1 AND id = ANY($2)`,
        [schoolId, input.addStudentIds]
      );
      if (addedRes.rows.length !== input.addStudentIds.length) {
        throw new NotFoundError('Uno o más estudiantes a agregar no existen en la institución');
      }
      for (const row of addedRes.rows) {
        addedStudents.push({
          id: row.id,
          code: row.code,
          displayName: `${row.family_names}, ${row.given_names}`,
          sectionLabel: '',
          photoUrl: null,
        });
      }
    }

    // 2. Resolver estudiantes a remover
    const removedStudents: StudentMini[] = [];
    if (input.removeStudentIds.length > 0) {
      const removedRes = await this.pool.query(
        `SELECT id, code, given_names, family_names
         FROM app.students
         WHERE school_id = $1 AND id = ANY($2)`,
        [schoolId, input.removeStudentIds]
      );
      if (removedRes.rows.length !== input.removeStudentIds.length) {
        throw new NotFoundError('Uno o más estudiantes a remover no existen en la institución');
      }
      for (const row of removedRes.rows) {
        removedStudents.push({
          id: row.id,
          code: row.code,
          displayName: `${row.family_names}, ${row.given_names}`,
          sectionLabel: '',
          photoUrl: null,
        });
      }
    }

    // 3. Detectar registros afectados:
    // a) Alumnos a agregar que ya posean resultados activos en otra sección el mismo día (conflicto)
    // b) Alumnos a remover que posean resultados activos en esta sesión (serán invalidados)
    const affectedRecords: string[] = [];

    if (input.addStudentIds.length > 0) {
      const conflictsRes = await this.pool.query(
        `SELECT id, student_id, session_id
         FROM app.class_results
         WHERE school_id = $1
           AND student_id = ANY($2)
           AND school_day = $3
           AND session_id != $4
           AND status = 'ACTIVE'`,
        [schoolId, input.addStudentIds, schoolDayStr, sessionId]
      );
      for (const r of conflictsRes.rows) {
        affectedRecords.push(r.id);
      }
    }

    if (input.removeStudentIds.length > 0) {
      const toRemoveRes = await this.pool.query(
        `SELECT id
         FROM app.class_results
         WHERE school_id = $1
           AND student_id = ANY($2)
           AND session_id = $3
           AND status = 'ACTIVE'`,
        [schoolId, input.removeStudentIds, sessionId]
      );
      for (const r of toRemoveRes.rows) {
        affectedRecords.push(r.id);
      }
    }

    const now = this.clock.now();
    const expiresAt = new Date(now.getTime() + 15 * 60 * 1000); // 15 minutos TTL
    const previewId = randomUUID();

    await this.pool.query(
      `INSERT INTO app.roster_amendment_previews (
         id, school_id, session_id, session_version, reason,
         add_student_ids, remove_student_ids,
         added_snapshot, removed_snapshot, affected_records,
         created_by, created_at, expires_at, state, version
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, 'PENDING', 1)`,
      [
        previewId,
        schoolId,
        sessionId,
        session.version,
        input.reason.trim(),
        input.addStudentIds,
        input.removeStudentIds,
        JSON.stringify(addedStudents),
        JSON.stringify(removedStudents),
        JSON.stringify(affectedRecords),
        actorId,
        now,
        expiresAt,
      ]
    );

    const result: RosterAmendmentPreview = {
      id: previewId,
      sessionId,
      expectedVersion: session.version,
      added: addedStudents,
      removed: removedStudents,
      affectedRecords,
      expiresAt: expiresAt.toISOString(),
    };

    if (options?.idempotencyKey) {
      const requestHash = createHash('sha256').update(JSON.stringify(input)).digest('hex');
      await this.pool.query(
        `INSERT INTO app.idempotency_records (
           actor_id, operation_name, idempotency_key, request_hash, state, http_status, resource_id, response_body, expires_at
         ) VALUES ($1, 'previewRosterAmendment', $2, $3, 'COMPLETED', 201, $4, $5, NOW() + INTERVAL '7 days')
         ON CONFLICT (actor_id, operation_name, idempotency_key) DO UPDATE
         SET resource_id = EXCLUDED.resource_id, response_body = EXCLUDED.response_body`,
        [actorId, options.idempotencyKey, requestHash, previewId, JSON.stringify(result)]
      );
    }

    return result;
  }

  /**
   * Confirma la enmienda de padrón y reconcilia resultados sin infringir unicidad diaria (RF-COR-04).
   * - Requiere ADMIN_MFA (assertAdmin).
   * - Enforce expectedVersion.
   * - Valida que preview exista, no esté consumido y no haya expirado.
   * - Rechaza si algún alumno a agregar tiene resultados activos en otra sección el mismo día (evita duplicidad).
   * - Añade alumnos omitidos a app.class_roster. Si la sesión está CLOSED, añade registro con historia de quién corrigió y por qué.
   * - Remueve alumnos de app.class_roster e invalida registros activos de la sesión.
   * - Incrementa session.version y session.roster_version.
   * - Registra evento de auditoría ROSTER_AMENDMENT_COMMITTED y outbox ClassroomRosterAmended.v1.
   * - Retorna ClassSessionView actualizado.
   */
  async commitRosterAmendment(
    actorId: string,
    schoolId: string,
    sessionId: string,
    rawInput: RosterAmendmentCommit,
    options?: { idempotencyKey?: string }
  ): Promise<ClassSessionView> {
    const input = RosterAmendmentCommitSchema.parse(rawInput);
    await this.assertAdmin(actorId, schoolId);

    if (options?.idempotencyKey) {
      const existingIdem = await this.pool.query(
        `SELECT resource_id, response_body FROM app.idempotency_records
         WHERE actor_id = $1 AND operation_name = 'commitRosterAmendment' AND idempotency_key = $2 AND state = 'COMPLETED'`,
        [actorId, options.idempotencyKey]
      );
      if (existingIdem.rows.length > 0) {
        const body = existingIdem.rows[0].response_body;
        return typeof body === 'string' ? JSON.parse(body) : body;
      }
    }

    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');

      const sessionRes = await client.query(
        `SELECT * FROM app.class_sessions WHERE id = $1 AND school_id = $2 FOR UPDATE`,
        [sessionId, schoolId]
      );
      if (sessionRes.rows.length === 0) {
        throw new NotFoundError('Sesión de aula no encontrada');
      }
      const session = sessionRes.rows[0];

      if (session.version !== input.expectedVersion) {
        throw new ConflictError(
          `Conflicto de concurrencia: la versión de la sesión es ${session.version}, se esperaba ${input.expectedVersion}`,
          'VERSION_CONFLICT'
        );
      }

      const previewRes = await client.query(
        `SELECT * FROM app.roster_amendment_previews
         WHERE id = $1 AND session_id = $2 AND school_id = $3 FOR UPDATE`,
        [input.amendmentPreviewId, sessionId, schoolId]
      );
      if (previewRes.rows.length === 0) {
        throw new NotFoundError('Vista previa de enmienda de padrón no encontrada');
      }
      const preview = previewRes.rows[0];

      if (preview.state !== 'PENDING') {
        throw new ConflictError(
          'La vista previa de enmienda ya ha sido procesada o cancelada',
          'PREVIEW_ALREADY_CONSUMED'
        );
      }

      const now = this.clock.now();
      if (new Date(preview.expires_at).getTime() < now.getTime()) {
        await client.query(
          `UPDATE app.roster_amendment_previews SET state = 'EXPIRED' WHERE id = $1`,
          [preview.id]
        );
        throw new ConflictError(
          'La vista previa de enmienda de padrón ha expirado',
          'PREVIEW_EXPIRED'
        );
      }

      if (preview.session_version !== session.version) {
        throw new ConflictError(
          `La sesión cambió (versión ${session.version}) respecto a la vista previa (versión ${preview.session_version})`,
          'VERSION_CONFLICT'
        );
      }

      const schoolDayStr = session.school_day.toISOString
        ? session.school_day.toISOString().split('T')[0]
        : String(session.school_day).slice(0, 10);

      // Comprobar si algún alumno a agregar ya posee resultados activos en otra aula en la misma fecha
      const addStudentIds: string[] = preview.add_student_ids || [];
      const removeStudentIds: string[] = preview.remove_student_ids || [];

      if (addStudentIds.length > 0) {
        const doubleAttendanceCheck = await client.query(
          `SELECT r.id, r.student_id, r.session_id, s.given_names, s.family_names
           FROM app.class_results r
           JOIN app.students s ON s.id = r.student_id
           WHERE r.school_id = $1
             AND r.student_id = ANY($2)
             AND r.school_day = $3
             AND r.session_id != $4
             AND r.status = 'ACTIVE'`,
          [schoolId, addStudentIds, schoolDayStr, sessionId]
        );

        if (doubleAttendanceCheck.rows.length > 0) {
          const conflictStudent = doubleAttendanceCheck.rows[0];
          throw new ConflictError(
            `El estudiante ${conflictStudent.family_names}, ${conflictStudent.given_names} ya posee asistencia registrada en otra aula para el día lectivo ${schoolDayStr}. Reimportación/enmienda no puede duplicar alumno en dos aulas.`,
            'DUPLICATE_CLASS_ATTENDANCE'
          );
        }
      }

      // 1. Procesar Remociones
      if (removeStudentIds.length > 0) {
        // Eliminar del padrón esperado de la sesión
        await client.query(
          `DELETE FROM app.class_roster
           WHERE session_id = $1 AND student_id = ANY($2)`,
          [sessionId, removeStudentIds]
        );

        // Invalidar registros de asistencia activos para los alumnos removidos
        await client.query(
          `UPDATE app.class_results
           SET status = 'INVALIDATED',
               presence = 'INVALIDATED',
               updated_at = $1,
               observation = COALESCE(observation, '') || ' | Invalidado por enmienda de padrón: ' || $2
           WHERE session_id = $3
             AND student_id = ANY($4)
             AND status = 'ACTIVE'`,
          [now, preview.reason, sessionId, removeStudentIds]
        );
      }

      // 2. Procesar Adiciones
      if (addStudentIds.length > 0) {
        for (const studentId of addStudentIds) {
          // Obtener datos del alumno para el snapshot
          const stRes = await client.query(
            `SELECT code, given_names, family_names FROM app.students WHERE id = $1`,
            [studentId]
          );
          const stData = stRes.rows[0] || {};
          const snapshot = {
            studentId,
            code: stData.code,
            givenNames: stData.given_names,
            familyNames: stData.family_names,
            sectionId: session.section_id,
            amended: true,
            amendedAt: now.toISOString(),
          };

          await client.query(
            `INSERT INTO app.class_roster (
               session_id, school_id, student_id, enrollment_snapshot, exempt, version, created_at
             ) VALUES ($1, $2, $3, $4, FALSE, 1, $5)
             ON CONFLICT (session_id, student_id) DO NOTHING`,
            [sessionId, schoolId, studentId, JSON.stringify(snapshot), now]
          );

          // Si la sesión ya está cerrada (CLOSED), añadir resultado con historia de quién corrigió y por qué
          // (RF-COR-04: "Alta omitida se añade con historia de quién corrigió y por qué")
          if (session.state === 'CLOSED') {
            const histObservation = `Enmienda de padrón autorizada por ${actorId}: ${preview.reason}`;
            await client.query(
              `INSERT INTO app.class_results (
                 school_id, session_id, student_id, school_day, presence, punctuality, justification,
                 recorded_at, time_source, method, actor_id, observation, status, version, created_at, updated_at
               ) VALUES ($1, $2, $3, $4, 'PRESENT', 'UNDETERMINED', 'NONE', $5, 'DECLARED_CORRECTION', 'MANUAL', $6, $7, 'ACTIVE', 1, $5, $5)
               ON CONFLICT (session_id, student_id) WHERE status = 'ACTIVE' DO UPDATE
               SET observation = app.class_results.observation || ' | ' || EXCLUDED.observation,
                   updated_at = EXCLUDED.updated_at`,
              [
                schoolId,
                sessionId,
                studentId,
                schoolDayStr,
                now,
                actorId,
                histObservation,
              ]
            );
          }
        }
      }

      // 3. Consumir vista previa
      await client.query(
        `UPDATE app.roster_amendment_previews
         SET state = 'CONSUMED', consumed_at = $1, version = version + 1
         WHERE id = $2`,
        [now, preview.id]
      );

      // 4. Actualizar sesión: incrementar version y roster_version
      const updatedSessionRes = await client.query(
        `UPDATE app.class_sessions
         SET version = version + 1,
             roster_version = roster_version + 1,
             updated_at = $1
         WHERE id = $2
         RETURNING *`,
        [now, sessionId]
      );
      const updatedSession = updatedSessionRes.rows[0];

      // 5. Auditoría
      await client.query(
        `INSERT INTO app.audit_events (
           school_id, actor_id, action, object_type, object_id, correlation_id, reason, details, occurred_at
         ) VALUES ($1, $2, 'ROSTER_AMENDMENT_COMMITTED', 'CLASS_SESSION', $3, gen_random_uuid(), $4, $5, $6)`,
        [
          schoolId,
          actorId,
          sessionId,
          preview.reason,
          JSON.stringify({
            previewId: preview.id,
            reason: preview.reason,
            added: addStudentIds,
            removed: removeStudentIds,
            previousVersion: session.version,
            newVersion: updatedSession.version,
          }),
          now,
        ]
      );

      // 6. Outbox domain event
      const eventId = randomUUID();
      const correlationId = randomUUID();
      await client.query(
        `INSERT INTO app.outbox_events (
           event_id, event_type, schema_version, school_id, aggregate_type, aggregate_id, aggregate_version, correlation_id, payload, occurred_at
         ) VALUES ($1, 'ClassroomRosterAmended.v1', 1, $2, 'CLASS_SESSION', $3, $4, $5, $6, $7)`,
        [
          eventId,
          schoolId,
          sessionId,
          updatedSession.version,
          correlationId,
          JSON.stringify({
            schoolId,
            sessionId,
            schoolDay: schoolDayStr,
            actorId,
            reason: preview.reason,
            addedStudentIds: addStudentIds,
            removedStudentIds: removeStudentIds,
            rosterVersion: updatedSession.roster_version,
            sessionVersion: updatedSession.version,
          }),
          now,
        ]
      );

      await client.query('COMMIT');

      const mapped = this.mapSessionRow(updatedSession);

      if (options?.idempotencyKey) {
        const requestHash = createHash('sha256').update(JSON.stringify(input)).digest('hex');
        await this.pool.query(
          `INSERT INTO app.idempotency_records (
             actor_id, operation_name, idempotency_key, request_hash, state, http_status, resource_id, response_body, expires_at
           ) VALUES ($1, 'commitRosterAmendment', $2, $3, 'COMPLETED', 200, $4, $5, NOW() + INTERVAL '7 days')
           ON CONFLICT (actor_id, operation_name, idempotency_key) DO UPDATE
           SET resource_id = EXCLUDED.resource_id, response_body = EXCLUDED.response_body`,
          [actorId, options.idempotencyKey, requestHash, sessionId, JSON.stringify(mapped)]
        );
      }

      return mapped;
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }
}



