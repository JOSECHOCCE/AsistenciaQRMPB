import { Pool, PoolClient } from 'pg';
import { randomUUID } from 'node:crypto';
import { Clock, SystemClock } from '../utils/clock.js';
import {
  CreateRetentionPolicyInput,
  CreateRetentionPolicyInputSchema,
  RetentionPolicy,
  CreatePrivacyRequestInput,
  CreatePrivacyRequestInputSchema,
  PrivacyRequest,
  DecidePrivacyRequestInput,
  DecidePrivacyRequestInputSchema,
  PreviewRetentionInput,
  PreviewRetentionInputSchema,
  PreviewRetentionResult,
  ExecuteRetentionInput,
  ExecuteRetentionInputSchema,
  ExecuteRetentionResult,
} from '../contracts/dtos/privacy.js';
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from '../contracts/errors.js';

export class PrivacyService {
  constructor(
    private readonly pool: Pool,
    private readonly clock: Clock = new SystemClock()
  ) {}

  /**
   * Obtiene los roles de un actor para una escuela determinada.
   */
  private async getActorRoles(actorId: string, schoolId: string): Promise<string[]> {
    if (actorId === 'INTERNAL_SERVICE' || actorId === 'SYSTEM_SCHEDULER') {
      return ['SERVICE', 'ADMIN'];
    }

    const today = this.clock.todaySchoolDay();
    const res = await this.pool.query(
      `SELECT role FROM app.account_roles
       WHERE account_id = $1
         AND school_id = $2
         AND valid_from <= $3
         AND (valid_to IS NULL OR valid_to >= $3)`,
      [actorId, schoolId, today]
    );

    return res.rows.map((r: { role: string }) => r.role);
  }

  /**
   * Verifica que el actor posea rol ADMIN.
   */
  private async assertAdmin(actorId: string, schoolId: string): Promise<void> {
    const roles = await this.getActorRoles(actorId, schoolId);
    if (!roles.includes('ADMIN')) {
      throw new ForbiddenError(
        'Acceso denegado: se requiere rol de administrador escolar para gestionar retención y privacidad (RF-OPS-06)'
      );
    }
  }

  /**
   * Mapea una fila de base de datos a RetentionPolicy.
   */
  private mapRowToPolicy(row: any): RetentionPolicy {
    return {
      id: row.id,
      schoolId: row.school_id,
      category: row.category,
      retentionDays: Number(row.retention_days),
      action: row.action,
      legalBasis: row.legal_basis,
      createdBy: row.created_by,
      approvedBy: row.approved_by || null,
      isActive: Boolean(row.is_active),
      version: Number(row.version),
      createdAt: new Date(row.created_at).toISOString(),
      updatedAt: new Date(row.updated_at).toISOString(),
    };
  }

  /**
   * Mapea una fila de base de datos a PrivacyRequest.
   */
  private mapRowToPrivacyRequest(row: any): PrivacyRequest {
    return {
      id: row.id,
      schoolId: row.school_id,
      studentId: row.student_id,
      requesterId: row.requester_id,
      requestType: row.request_type,
      status: row.status,
      details: row.details,
      decisionReason: row.decision_reason || null,
      decidedBy: row.decided_by || null,
      decidedAt: row.decided_at ? new Date(row.decided_at).toISOString() : null,
      hasActiveControversy: Boolean(row.has_active_controversy),
      controversyNotes: row.controversy_notes || null,
      executedAt: row.executed_at ? new Date(row.executed_at).toISOString() : null,
      executedBy: row.executed_by || null,
      version: Number(row.version),
      createdAt: new Date(row.created_at).toISOString(),
      updatedAt: new Date(row.updated_at).toISOString(),
    };
  }

  /**
   * Crea o actualiza una política institucional de retención de datos (RF-OPS-06).
   */
  async createRetentionPolicy(
    actorId: string,
    schoolId: string,
    input: CreateRetentionPolicyInput
  ): Promise<RetentionPolicy> {
    await this.assertAdmin(actorId, schoolId);

    const parsed = CreateRetentionPolicyInputSchema.parse(input);

    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');

      const res = await client.query(
        `INSERT INTO app.retention_policies (
           school_id, category, retention_days, action, legal_basis,
           created_by, approved_by, is_active, version, updated_at
         ) VALUES ($1, $2, $3, $4, $5, $6, $6, true, 1, NOW())
         ON CONFLICT (school_id, category) DO UPDATE
           SET retention_days = EXCLUDED.retention_days,
               action = EXCLUDED.action,
               legal_basis = EXCLUDED.legal_basis,
               approved_by = EXCLUDED.approved_by,
               is_active = true,
               version = app.retention_policies.version + 1,
               updated_at = NOW()
         RETURNING *`,
        [
          schoolId,
          parsed.category,
          parsed.retentionDays,
          parsed.action,
          parsed.legalBasis,
          actorId,
        ]
      );

      const policy = this.mapRowToPolicy(res.rows[0]);

      // Auditoría
      await client.query(
        `INSERT INTO app.audit_events (
           id, school_id, actor_id, action, object_type, object_id,
           reason, details
         ) VALUES (
           $1, $2, $3, 'RETENTION_POLICY_CONFIGURED', 'RETENTION_POLICY', $4,
           $5, $6
         )`,
        [
          randomUUID(),
          schoolId,
          actorId,
          policy.id,
          `Configuración de política de retención para categoría ${policy.category}`,
          JSON.stringify({ category: policy.category, retentionDays: policy.retentionDays }),
        ]
      );

      await client.query('COMMIT');
      return policy;
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  /**
   * Lista las políticas de retención activas para la escuela (RF-OPS-06).
   */
  async listRetentionPolicies(
    actorId: string,
    schoolId: string
  ): Promise<RetentionPolicy[]> {
    await this.assertAdmin(actorId, schoolId);

    const res = await this.pool.query(
      `SELECT * FROM app.retention_policies
       WHERE school_id = $1 AND is_active = true
       ORDER BY category ASC`,
      [schoolId]
    );

    return res.rows.map((row: any) => this.mapRowToPolicy(row));
  }

  /**
   * Crea una solicitud de privacidad o ejercicio de derechos ARCO (RF-OPS-06, docs/14).
   * Si el solicitante es apoderado, valida vínculo activo verificado con el estudiante.
   */
  async createPrivacyRequest(
    actorId: string,
    schoolId: string,
    input: CreatePrivacyRequestInput
  ): Promise<PrivacyRequest> {
    const parsed = CreatePrivacyRequestInputSchema.parse(input);
    const roles = await this.getActorRoles(actorId, schoolId);
    const isAdmin = roles.includes('ADMIN');
    const isGuardian = roles.includes('GUARDIAN');

    if (!isAdmin && !isGuardian) {
      throw new ForbiddenError(
        'Solo apoderados verificados o administradores pueden crear solicitudes de privacidad'
      );
    }

    // Si es apoderado, verificar vínculo activo con el estudiante
    if (!isAdmin && isGuardian) {
      const linkCheck = await this.pool.query(
        `SELECT gsl.id 
         FROM app.guardian_student_links gsl
         JOIN app.guardians g ON g.id = gsl.guardian_id
         WHERE g.school_id = $1
           AND g.account_id = $2
           AND gsl.student_id = $3
           AND gsl.status = 'ACTIVE'
           AND (gsl.valid_to IS NULL OR gsl.valid_to >= CURRENT_DATE)`,
        [schoolId, actorId, parsed.studentId]
      );

      if (linkCheck.rows.length === 0) {
        throw new ForbiddenError(
          'El apoderado no tiene un vínculo activo verificado con el estudiante especificado (RF-OPS-06)'
        );
      }
    }

    // Verificar que el estudiante exista en la escuela
    const studentRes = await this.pool.query(
      `SELECT id FROM app.students WHERE id = $1 AND school_id = $2`,
      [parsed.studentId, schoolId]
    );
    if (studentRes.rows.length === 0) {
      throw new NotFoundError(`Estudiante con id ${parsed.studentId} no encontrado en la institución`);
    }

    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');

      const res = await client.query(
        `INSERT INTO app.privacy_requests (
           school_id, student_id, requester_id, request_type,
           status, details, has_active_controversy, version
         ) VALUES ($1, $2, $3, $4, 'PENDING_REVIEW', $5, false, 1)
         RETURNING *`,
        [
          schoolId,
          parsed.studentId,
          actorId,
          parsed.requestType,
          parsed.details,
        ]
      );

      const request = this.mapRowToPrivacyRequest(res.rows[0]);

      // Auditoría inmutable
      await client.query(
        `INSERT INTO app.audit_events (
           id, school_id, actor_id, action, object_type, object_id,
           reason, details
         ) VALUES (
           $1, $2, $3, 'PRIVACY_REQUEST_CREATED', 'PRIVACY_REQUEST', $4,
           $5, $6
         )`,
        [
          randomUUID(),
          schoolId,
          actorId,
          request.id,
          `Solicitud de privacidad creada: ${request.requestType}`,
          JSON.stringify({ studentId: request.studentId, requestType: request.requestType }),
        ]
      );

      await client.query('COMMIT');
      return request;
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  /**
   * Lista las solicitudes de privacidad según el ámbito del actor (RF-OPS-06).
   */
  async listPrivacyRequests(
    actorId: string,
    schoolId: string
  ): Promise<PrivacyRequest[]> {
    const roles = await this.getActorRoles(actorId, schoolId);
    const isAdmin = roles.includes('ADMIN');
    const isGuardian = roles.includes('GUARDIAN');

    if (isAdmin) {
      const res = await this.pool.query(
        `SELECT * FROM app.privacy_requests
         WHERE school_id = $1
         ORDER BY created_at DESC`,
        [schoolId]
      );
      return res.rows.map((row: any) => this.mapRowToPrivacyRequest(row));
    }

    if (isGuardian) {
      const res = await this.pool.query(
        `SELECT pr.* FROM app.privacy_requests pr
         JOIN app.guardian_student_links gsl ON gsl.student_id = pr.student_id
         JOIN app.guardians g ON g.id = gsl.guardian_id
         WHERE pr.school_id = $1
           AND g.account_id = $2
           AND gsl.status = 'ACTIVE'
         ORDER BY pr.created_at DESC`,
        [schoolId, actorId]
      );
      return res.rows.map((row: any) => this.mapRowToPrivacyRequest(row));
    }

    throw new ForbiddenError(
      'Acceso denegado: el rol docente no tiene acceso a las solicitudes de privacidad de la institución'
    );
  }

  /**
   * Decide una solicitud de privacidad (aprobación/rechazo con motivo y controversia, RF-OPS-06).
   */
  async decidePrivacyRequest(
    actorId: string,
    schoolId: string,
    requestId: string,
    input: DecidePrivacyRequestInput
  ): Promise<PrivacyRequest> {
    await this.assertAdmin(actorId, schoolId);

    const parsed = DecidePrivacyRequestInputSchema.parse(input);

    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');

      const existingRes = await client.query(
        `SELECT * FROM app.privacy_requests WHERE id = $1 AND school_id = $2 FOR UPDATE`,
        [requestId, schoolId]
      );

      if (existingRes.rows.length === 0) {
        throw new NotFoundError(`Solicitud de privacidad con id ${requestId} no encontrada`);
      }

      const reqRow = existingRes.rows[0];
      if (reqRow.status !== 'PENDING_REVIEW') {
        throw new ConflictError(
          `La solicitud ya fue evaluada previamente con estado ${reqRow.status}`
        );
      }

      if (reqRow.version !== parsed.expectedVersion) {
        throw new ConflictError(
          `Conflicto de concurrencia: versión actual ${reqRow.version} no coincide con versión esperada ${parsed.expectedVersion}`
        );
      }

      const updateRes = await client.query(
        `UPDATE app.privacy_requests
         SET status = $1,
             decision_reason = $2,
             decided_by = $3,
             decided_at = NOW(),
             has_active_controversy = COALESCE($4, has_active_controversy),
             controversy_notes = $5,
             version = version + 1,
             updated_at = NOW()
         WHERE id = $6
         RETURNING *`,
        [
          parsed.decision,
          parsed.reason,
          actorId,
          parsed.hasActiveControversy ?? null,
          parsed.controversyNotes ?? null,
          requestId,
        ]
      );

      const decidedRequest = this.mapRowToPrivacyRequest(updateRes.rows[0]);

      // Auditoría
      await client.query(
        `INSERT INTO app.audit_events (
           id, school_id, actor_id, action, object_type, object_id,
           reason, details
         ) VALUES (
           $1, $2, $3, 'PRIVACY_REQUEST_DECIDED', 'PRIVACY_REQUEST', $4,
           $5, $6
         )`,
        [
          randomUUID(),
          schoolId,
          actorId,
          requestId,
          parsed.reason,
          JSON.stringify({
            decision: parsed.decision,
            hasActiveControversy: decidedRequest.hasActiveControversy,
          }),
        ]
      );

      await client.query('COMMIT');
      return decidedRequest;
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  /**
   * Simulación (dry-run) de retención: informa filas y objetos afectados SIN borrarlos (RF-OPS-06).
   * Aceptación positiva: "Simulación informa filas/objetos afectados sin borrarlos".
   */
  async previewRetention(
    actorId: string,
    schoolId: string,
    input: PreviewRetentionInput = {}
  ): Promise<PreviewRetentionResult> {
    await this.assertAdmin(actorId, schoolId);

    const parsed = PreviewRetentionInputSchema.parse(input);
    const now = this.clock.now();

    // Caso 1: Simulación para una solicitud de privacidad específica
    if (parsed.requestId) {
      const reqRes = await this.pool.query(
        `SELECT * FROM app.privacy_requests WHERE id = $1 AND school_id = $2`,
        [parsed.requestId, schoolId]
      );
      if (reqRes.rows.length === 0) {
        throw new NotFoundError(`Solicitud con id ${parsed.requestId} no encontrada`);
      }
      const reqRow = reqRes.rows[0];

      if (reqRow.has_active_controversy) {
        return {
          isDryRun: true,
          category: undefined,
          cutoffDate: now.toISOString(),
          affectedCounts: {
            gateEntries: 0,
            classResults: 0,
            photos: 0,
            total: 0,
          },
          studentIds: [reqRow.student_id],
          controversyExclusionsCount: 1,
        };
      }

      // Conteo de registros vinculados al estudiante (sin borrar nada)
      const gateRes = await this.pool.query(
        `SELECT COUNT(*) FROM app.gate_entries WHERE school_id = $1 AND student_id = $2`,
        [schoolId, reqRow.student_id]
      );
      const classRes = await this.pool.query(
        `SELECT COUNT(*) FROM app.class_results WHERE school_id = $1 AND student_id = $2`,
        [schoolId, reqRow.student_id]
      );
      const photoRes = await this.pool.query(
        `SELECT COUNT(*) FROM app.student_photos WHERE student_id = $1`,
        [reqRow.student_id]
      );

      const gateEntries = Number(gateRes.rows[0].count);
      const classResults = Number(classRes.rows[0].count);
      const photos = Number(photoRes.rows[0].count);

      return {
        isDryRun: true,
        category: undefined,
        cutoffDate: now.toISOString(),
        affectedCounts: {
          gateEntries,
          classResults,
          photos,
          total: gateEntries + classResults + photos,
        },
        studentIds: [reqRow.student_id],
        controversyExclusionsCount: 0,
      };
    }

    // Caso 2: Simulación para una categoría de retención
    const category = parsed.category || 'ATTENDANCE';
    const policyRes = await this.pool.query(
      `SELECT * FROM app.retention_policies WHERE school_id = $1 AND category = $2 AND is_active = true`,
      [schoolId, category]
    );

    const retentionDays = policyRes.rows.length > 0
      ? Number(policyRes.rows[0].retention_days)
      : 365;

    const cutoffDate = new Date(now.getTime() - retentionDays * 24 * 60 * 60 * 1000);

    // Obtener estudiantes con controversia activa para excluirlos
    const controversyRes = await this.pool.query(
      `SELECT DISTINCT student_id FROM app.privacy_requests
       WHERE school_id = $1 AND has_active_controversy = true`,
      [schoolId]
    );
    const controversyStudents: string[] = controversyRes.rows.map((r: any) => r.student_id);

    // Contar registros anteriores al corte y que no estén en controversia
    const gateRes = await this.pool.query(
      `SELECT COUNT(*), array_agg(DISTINCT student_id) as students
       FROM app.gate_entries
       WHERE school_id = $1
         AND observed_at < $2
         AND ($3::uuid[] IS NULL OR NOT (student_id = ANY($3::uuid[])))`,
      [schoolId, cutoffDate.toISOString(), controversyStudents.length > 0 ? controversyStudents : null]
    );

    const classRes = await this.pool.query(
      `SELECT COUNT(*)
       FROM app.class_results
       WHERE school_id = $1
         AND created_at < $2
         AND ($3::uuid[] IS NULL OR NOT (student_id = ANY($3::uuid[])))`,
      [schoolId, cutoffDate.toISOString(), controversyStudents.length > 0 ? controversyStudents : null]
    );

    const photoRes = await this.pool.query(
      `SELECT COUNT(*)
       FROM app.student_photos sp
       JOIN app.students s ON s.id = sp.student_id
       WHERE s.school_id = $1
         AND sp.created_at < $2
         AND ($3::uuid[] IS NULL OR NOT (sp.student_id = ANY($3::uuid[])))`,
      [schoolId, cutoffDate.toISOString(), controversyStudents.length > 0 ? controversyStudents : null]
    );

    const gateEntries = Number(gateRes.rows[0].count);
    const classResults = Number(classRes.rows[0].count);
    const photos = category === 'CREDENTIALS_PHOTOS' ? Number(photoRes.rows[0].count) : 0;
    const total = gateEntries + classResults + photos;

    return {
      isDryRun: true,
      category,
      cutoffDate: cutoffDate.toISOString(),
      affectedCounts: {
        gateEntries,
        classResults,
        photos,
        total,
      },
      studentIds: (gateRes.rows[0].students || []).filter(Boolean),
      controversyExclusionsCount: controversyStudents.length,
    };
  }

  /**
   * Ejecución autorizada de retención/purga (RF-OPS-06).
   * Restringido exclusivamente a rol ADMIN.
   * Negativo/fallo obligatorio: "Apoderado no ejecuta purga directa ni elimina datos ajenos".
   */
  async executeRetention(
    actorId: string,
    schoolId: string,
    input: ExecuteRetentionInput
  ): Promise<ExecuteRetentionResult> {
    const roles = await this.getActorRoles(actorId, schoolId);
    if (!roles.includes('ADMIN')) {
      throw new ForbiddenError(
        'Acceso denegado: apoderados o usuarios no administrativos no pueden ejecutar purga de datos (RF-OPS-06)'
      );
    }

    const parsed = ExecuteRetentionInputSchema.parse(input);
    const now = this.clock.now();

    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');

      let gateDeleted = 0;
      let classDeleted = 0;
      let photosDeleted = 0;

      if (parsed.requestId) {
        const reqRes = await client.query(
          `SELECT * FROM app.privacy_requests WHERE id = $1 AND school_id = $2 FOR UPDATE`,
          [parsed.requestId, schoolId]
        );
        if (reqRes.rows.length === 0) {
          throw new NotFoundError(`Solicitud con id ${parsed.requestId} no encontrada`);
        }
        const req = reqRes.rows[0];

        if (req.has_active_controversy) {
          throw new ConflictError(
            'No se puede ejecutar la purga: existe una controversia activa registrada para esta solicitud (RF-OPS-06)'
          );
        }

        if (req.status !== 'APPROVED') {
          throw new ConflictError(
            `No se puede ejecutar una solicitud con estado ${req.status}; debe estar APPROVED`
          );
        }

        // Purgar fotos del estudiante
        const delPhotos = await client.query(
          `DELETE FROM app.student_photos WHERE student_id = $1`,
          [req.student_id]
        );
        photosDeleted = delPhotos.rowCount || 0;

        // Purgar entradas de puerta del estudiante
        const delGate = await client.query(
          `DELETE FROM app.gate_entries WHERE school_id = $1 AND student_id = $2`,
          [schoolId, req.student_id]
        );
        gateDeleted = delGate.rowCount || 0;

        // Purgar resultados de aula del estudiante
        const delClass = await client.query(
          `DELETE FROM app.class_results WHERE school_id = $1 AND student_id = $2`,
          [schoolId, req.student_id]
        );
        classDeleted = delClass.rowCount || 0;

        // Actualizar estado de la solicitud a EXECUTED
        await client.query(
          `UPDATE app.privacy_requests
           SET status = 'EXECUTED',
               executed_at = NOW(),
               executed_by = $1,
               version = version + 1,
               updated_at = NOW()
           WHERE id = $2`,
          [actorId, parsed.requestId]
        );
      } else {
        const category = parsed.category || 'ATTENDANCE';
        const policyRes = await client.query(
          `SELECT * FROM app.retention_policies WHERE school_id = $1 AND category = $2 AND is_active = true`,
          [schoolId, category]
        );
        const retentionDays = policyRes.rows.length > 0
          ? Number(policyRes.rows[0].retention_days)
          : 365;

        const cutoffDate = new Date(now.getTime() - retentionDays * 24 * 60 * 60 * 1000);

        // Estudiantes en controversia (excluidos estrictamente)
        const controversyRes = await client.query(
          `SELECT DISTINCT student_id FROM app.privacy_requests
           WHERE school_id = $1 AND has_active_controversy = true`,
          [schoolId]
        );
        const controversyStudents: string[] = controversyRes.rows.map((r: any) => r.student_id);

        const delGate = await client.query(
          `DELETE FROM app.gate_entries
           WHERE school_id = $1
             AND observed_at < $2
             AND ($3::uuid[] IS NULL OR NOT (student_id = ANY($3::uuid[])))`,
          [schoolId, cutoffDate.toISOString(), controversyStudents.length > 0 ? controversyStudents : null]
        );
        gateDeleted = delGate.rowCount || 0;

        const delClass = await client.query(
          `DELETE FROM app.class_results
           WHERE school_id = $1
             AND created_at < $2
             AND ($3::uuid[] IS NULL OR NOT (student_id = ANY($3::uuid[])))`,
          [schoolId, cutoffDate.toISOString(), controversyStudents.length > 0 ? controversyStudents : null]
        );
        classDeleted = delClass.rowCount || 0;

        if (category === 'CREDENTIALS_PHOTOS') {
          const delPhotos = await client.query(
            `DELETE FROM app.student_photos sp
             USING app.students s
             WHERE sp.student_id = s.id
               AND s.school_id = $1
               AND sp.created_at < $2
               AND ($3::uuid[] IS NULL OR NOT (sp.student_id = ANY($3::uuid[])))`,
            [schoolId, cutoffDate.toISOString(), controversyStudents.length > 0 ? controversyStudents : null]
          );
          photosDeleted = delPhotos.rowCount || 0;
        }
      }

      // Registro de auditoría inmutable de la purga
      const auditEventId = randomUUID();
      await client.query(
        `INSERT INTO app.audit_events (
           id, school_id, actor_id, action, object_type, object_id,
           reason, details
         ) VALUES (
           $1, $2, $3, 'RETENTION_PURGE_EXECUTED', 'RETENTION_POLICY', $4,
           $5, $6
         )`,
        [
          auditEventId,
          schoolId,
          actorId,
          parsed.requestId || schoolId,
          parsed.reason,
          JSON.stringify({
            purgedCounts: {
              gateEntries: gateDeleted,
              classResults: classDeleted,
              photos: photosDeleted,
              total: gateDeleted + classDeleted + photosDeleted,
            },
            requestId: parsed.requestId || null,
            category: parsed.category || null,
          }),
        ]
      );

      await client.query('COMMIT');

      return {
        executed: true,
        purgedCounts: {
          gateEntries: gateDeleted,
          classResults: classDeleted,
          photos: photosDeleted,
          total: gateDeleted + classDeleted + photosDeleted,
        },
        executionTimestamp: now.toISOString(),
        auditEventId,
      };
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }
}
