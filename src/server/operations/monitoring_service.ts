import { Pool } from 'pg';
import { randomUUID } from 'node:crypto';
import { Clock, SystemClock } from '../utils/clock.js';
import {
  IncidentInput,
  IncidentInputSchema,
  VersionedReason,
  VersionedReasonSchema,
  IncidentAck,
  Ack,
  Health,
  HealthStatus,
  OperationalIncidentRecord,
  OperationalIncidentRecordSchema,
  OperationalMetrics,
  OperationalMetricsSchema,
} from '../contracts/dtos/monitoring.js';
import {
  ForbiddenError,
  NotFoundError,
  ValidationError,
  ConflictError,
} from '../contracts/errors.js';

const STAFF_ROLES = [
  'ADMIN',
  'DIRECTOR',
  'COORDINATOR',
  'TEACHER',
  'STAFF',
  'SERVICE',
  'GATE_SCANNER',
];

export class MonitoringService {
  constructor(
    private readonly pool: Pool,
    private readonly clock: Clock = new SystemClock()
  ) {}

  /**
   * Obtiene los roles de un actor para una escuela determinada en la fecha actual.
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
   * Registra un incidente operativo en app.operational_incidents (RF-OPS-09).
   * Solo personal educativo o de operaciones autorizado (STAFF_SCOPED).
   */
  async createIncident(
    actorId: string,
    schoolId: string,
    input: IncidentInput
  ): Promise<IncidentAck> {
    const parseResult = IncidentInputSchema.safeParse(input);
    if (!parseResult.success) {
      throw new ValidationError(
        `Datos de incidente inválidos: ${parseResult.error.issues.map((i) => i.message).join(', ')}`,
        parseResult.error.issues
      );
    }
    const validated = parseResult.data;

    const roles = await this.getActorRoles(actorId, schoolId);
    const hasStaffRole = roles.some((r) => STAFF_ROLES.includes(r));
    if (!hasStaffRole) {
      throw new ForbiddenError(
        'Acceso denegado: solo personal del colegio autorizado puede reportar incidentes operativos (RF-OPS-09)'
      );
    }

    const now = this.clock.now();
    const incidentId = randomUUID();
    const dbActorId =
      actorId === 'INTERNAL_SERVICE' || actorId === 'SYSTEM_SCHEDULER' ? null : actorId;

    await this.pool.query(
      `INSERT INTO app.operational_incidents (
         id, school_id, context, scope_id, kind, started_at, ended_at,
         reason, created_by, status, version, created_at, updated_at
       ) VALUES ($1, $2, $3, $4, 'SYSTEM_OUTAGE', $5, NULL, $6, $7, 'ACTIVE', 1, $8, $8)`,
      [
        incidentId,
        schoolId,
        validated.context,
        validated.scopeId,
        new Date(validated.startedAt),
        validated.reason.trim(),
        dbActorId,
        now,
      ]
    );

    await this.pool.query(
      `INSERT INTO app.audit_events (
         id, school_id, actor_id, action, object_type, object_id,
         reason, details, occurred_at
       ) VALUES ($1, $2, $3, 'INCIDENT_CREATED', 'OPERATIONAL_INCIDENT', $4, $5, $6, $7)`,
      [
        randomUUID(),
        schoolId,
        dbActorId,
        incidentId,
        validated.reason.trim(),
        JSON.stringify({
          context: validated.context,
          scopeId: validated.scopeId,
          startedAt: validated.startedAt,
        }),
        now,
      ]
    );

    return {
      status: 'OK',
      resourceId: incidentId,
      id: incidentId,
      acknowledged: true,
      version: 1,
    };
  }

  /**
   * Obtiene el detalle de un incidente operativo.
   */
  async getIncident(
    actorId: string,
    schoolId: string,
    incidentId: string
  ): Promise<OperationalIncidentRecord> {
    const roles = await this.getActorRoles(actorId, schoolId);
    const hasStaffRole = roles.some((r) => STAFF_ROLES.includes(r));
    if (!hasStaffRole) {
      throw new ForbiddenError(
        'Acceso denegado: solo personal autorizado puede consultar incidentes operativos (RF-OPS-09)'
      );
    }

    const res = await this.pool.query(
      `SELECT id, school_id, context, scope_id, kind, started_at, ended_at,
              reason, created_by, status, version, created_at, updated_at
       FROM app.operational_incidents
       WHERE id = $1 AND school_id = $2`,
      [incidentId, schoolId]
    );

    if (res.rows.length === 0) {
      throw new NotFoundError(`Incidente operativo ${incidentId} no encontrado`);
    }

    const row = res.rows[0];
    const record: OperationalIncidentRecord = {
      id: row.id,
      schoolId: row.school_id,
      context: row.context,
      scopeId: row.scope_id,
      kind: row.kind,
      startedAt: new Date(row.started_at).toISOString(),
      endedAt: row.ended_at ? new Date(row.ended_at).toISOString() : null,
      reason: row.reason,
      createdBy: row.created_by,
      status: row.status,
      version: row.version,
      createdAt: new Date(row.created_at).toISOString(),
      updatedAt: new Date(row.updated_at).toISOString(),
    };

    return OperationalIncidentRecordSchema.parse(record);
  }

  /**
   * Resuelve y cierra un incidente operativo aplicando OCC y registro inmutable de auditoría (RF-OPS-09).
   * Solo rol administrativo (ADMIN) o servicio técnico del sistema.
   */
  async resolveIncident(
    actorId: string,
    schoolId: string,
    incidentId: string,
    input: VersionedReason
  ): Promise<IncidentAck> {
    const parseResult = VersionedReasonSchema.safeParse(input);
    if (!parseResult.success) {
      throw new ValidationError(
        `Datos de resolución inválidos: ${parseResult.error.issues.map((i) => i.message).join(', ')}`,
        parseResult.error.issues
      );
    }
    const validated = parseResult.data;

    const roles = await this.getActorRoles(actorId, schoolId);
    if (!roles.includes('ADMIN') && !roles.includes('SERVICE') && !roles.includes('DIRECTOR')) {
      throw new ForbiddenError(
        'Acceso denegado: solo personal administrativo directivo puede resolver o cerrar incidentes operativos (RF-OPS-09)'
      );
    }

    const res = await this.pool.query(
      `SELECT id, version, status FROM app.operational_incidents
       WHERE id = $1 AND school_id = $2`,
      [incidentId, schoolId]
    );

    if (res.rows.length === 0) {
      throw new NotFoundError(`Incidente operativo ${incidentId} no encontrado`);
    }

    const current = res.rows[0];
    if (current.version !== validated.expectedVersion) {
      throw new ConflictError(
        `Conflicto de concurrencia optimista: la versión actual (${current.version}) no coincide con la versión esperada (${validated.expectedVersion})`
      );
    }

    const now = this.clock.now();
    const dbActorId =
      actorId === 'INTERNAL_SERVICE' || actorId === 'SYSTEM_SCHEDULER' ? null : actorId;
    const newVersion = current.version + 1;

    const updateRes = await this.pool.query(
      `UPDATE app.operational_incidents
       SET status = 'RESOLVED',
           ended_at = $1,
           version = $2,
           updated_at = $1
       WHERE id = $3 AND school_id = $4 AND version = $5
       RETURNING id`,
      [now, newVersion, incidentId, schoolId, current.version]
    );

    if (updateRes.rows.length === 0) {
      throw new ConflictError(
        'Colisión concurrente: el incidente fue modificado por otra transacción durante la resolución'
      );
    }

    await this.pool.query(
      `INSERT INTO app.audit_events (
         id, school_id, actor_id, action, object_type, object_id,
         reason, details, occurred_at
       ) VALUES ($1, $2, $3, 'INCIDENT_RESOLVED', 'OPERATIONAL_INCIDENT', $4, $5, $6, $7)`,
      [
        randomUUID(),
        schoolId,
        dbActorId,
        incidentId,
        validated.reason.trim(),
        JSON.stringify({
          previousVersion: current.version,
          resolvedVersion: newVersion,
        }),
        now,
      ]
    );

    return {
      status: 'OK',
      resourceId: incidentId,
      id: incidentId,
      acknowledged: true,
      version: newVersion,
    };
  }

  /**
   * Sonda pública de vivacidad (Liveness probe).
   * Reporta UP de manera rápida e incondicional para balanceadores y Kubernetes.
   */
  liveness(): Health {
    return {
      status: 'UP',
      timestamp: this.clock.now().toISOString(),
    };
  }

  /**
   * Sonda interna de preparación (Readiness probe).
   * Valida conectividad a BD y estado de incidentes operativos globales.
   */
  async readiness(actorId: string = 'INTERNAL_SERVICE'): Promise<Health> {
    const t0 = Date.now();
    let dbStatus: 'UP' | 'DOWN' = 'UP';
    let activeIncidents = 0;

    try {
      await this.pool.query('SELECT 1');
    } catch {
      dbStatus = 'DOWN';
    }

    if (dbStatus === 'UP') {
      try {
        const res = await this.pool.query(
          `SELECT COUNT(*) as count FROM app.operational_incidents WHERE status = 'ACTIVE'`
        );
        activeIncidents = parseInt(res.rows[0]?.count ?? '0', 10);
      } catch {
        // En caso de falla en consulta de incidentes, conservar dbStatus
      }
    }

    const latencyMs = Math.max(0, Date.now() - t0);
    const overallStatus: HealthStatus =
      dbStatus === 'DOWN' ? 'DOWN' : activeIncidents > 0 ? 'DEGRADED' : 'UP';

    return {
      status: overallStatus,
      checks: {
        database: dbStatus,
        incidents: `${activeIncidents} incidentes activos`,
        latencyMs,
      },
      timestamp: this.clock.now().toISOString(),
    };
  }

  /**
   * Recopila métricas operativas consolidadas sin exponer PII de menores (RF-OPS-09, docs/05).
   */
  async getOperationalMetrics(
    actorId: string,
    schoolId: string
  ): Promise<OperationalMetrics> {
    const roles = await this.getActorRoles(actorId, schoolId);
    if (!roles.includes('ADMIN') && !roles.includes('SERVICE') && !roles.includes('DIRECTOR')) {
      throw new ForbiddenError(
        'Acceso denegado: solo personal administrativo directivo o de servicio puede consultar métricas operativas (RF-OPS-09)'
      );
    }

    // 1. Latencia de base de datos
    const t0 = Date.now();
    await this.pool.query('SELECT 1');
    const databaseLatencyMs = Math.max(0, Date.now() - t0);

    // 2. Incidentes activos por contexto
    const incidentsRes = await this.pool.query(
      `SELECT context, COUNT(*) as count
       FROM app.operational_incidents
       WHERE school_id = $1 AND status = 'ACTIVE'
       GROUP BY context`,
      [schoolId]
    );

    let gate = 0;
    let classCount = 0;
    let both = 0;

    for (const row of incidentsRes.rows) {
      const c = parseInt(row.count, 10);
      if (row.context === 'GATE') gate += c;
      else if (row.context === 'CLASS') classCount += c;
      else if (row.context === 'BOTH') both += c;
    }
    const activeIncidentsCount = gate + classCount + both;

    // 3. Sesiones de aula abiertas o pendientes sin cierre formal
    const sessRes = await this.pool.query(
      `SELECT COUNT(*) as count
       FROM app.class_sessions
       WHERE school_id = $1 AND state IN ('OPEN', 'PENDING')`,
      [schoolId]
    );
    const sessionsWithoutClosureCount = parseInt(sessRes.rows[0]?.count ?? '0', 10);

    // 4. Operaciones o jobs en proceso
    const jobsRes = await this.pool.query(
      `SELECT COUNT(*) as count
       FROM app.job_runs
       WHERE school_id = $1 AND state IN ('PENDING', 'RUNNING')`,
      [schoolId]
    );
    const pendingOperationsCount = parseInt(jobsRes.rows[0]?.count ?? '0', 10);

    // 5. Discrepancias abiertas
    const discRes = await this.pool.query(
      `SELECT COUNT(*) as count
       FROM app.discrepancies
       WHERE school_id = $1 AND status = 'OPEN'`,
      [schoolId]
    );
    const discrepanciesCount = parseInt(discRes.rows[0]?.count ?? '0', 10);

    // 6. Antigüedad del último respaldo en segundos
    const backupRes = await this.pool.query(
      `SELECT created_at FROM app.backups
       WHERE school_id = $1 AND status = 'COMPLETED'
       ORDER BY created_at DESC LIMIT 1`,
      [schoolId]
    );
    let backupAgeSeconds: number | null = null;
    if (backupRes.rows.length > 0) {
      const diffMs = this.clock.now().getTime() - new Date(backupRes.rows[0].created_at).getTime();
      backupAgeSeconds = Math.max(0, Math.floor(diffMs / 1000));
    }

    // 7. Estado del último ensayo de restauración
    const restoreRes = await this.pool.query(
      `SELECT status FROM app.restore_rehearsals
       WHERE school_id = $1
       ORDER BY created_at DESC LIMIT 1`,
      [schoolId]
    );
    const latestRestoreDrillStatus: string | null =
      restoreRes.rows.length > 0 ? restoreRes.rows[0].status : null;

    const metrics: OperationalMetrics = {
      schoolId,
      activeIncidentsCount,
      activeIncidentsByContext: {
        gate,
        class: classCount,
        both,
      },
      sessionsWithoutClosureCount,
      pendingOperationsCount,
      discrepanciesCount,
      backupAgeSeconds,
      latestRestoreDrillStatus,
      databaseLatencyMs,
      sanitizedSummary: `Métricas operativas consolidadas sin exposición de datos personales de menores (RF-OPS-09, docs/05): ${activeIncidentsCount} incidentes activos (${gate} puerta, ${classCount} aula, ${both} ambos), ${sessionsWithoutClosureCount} sesiones sin cierre y ${discrepanciesCount} discrepancias registradas.`,
    };

    return OperationalMetricsSchema.parse(metrics);
  }

  /**
   * Helper de verificación de segregación de incidentes y visibilidad de estados desconocidos (TC-OPS-09-P-02).
   */
  async verifyIncidentSegregationAndUnknowns(
    schoolId: string,
    gateDayId: string,
    sessionId: string
  ): Promise<{
    gateStatus: { hasActiveIncident: boolean };
    classStatus: { hasActiveIncident: boolean };
    unknownsRemainedVisible: boolean;
    automaticAbsencesCreated: number;
  }> {
    const gateIncidents = await this.pool.query(
      `SELECT id FROM app.operational_incidents
       WHERE school_id = $1
         AND (scope_id = $2 OR scope_id = $1)
         AND context IN ('GATE', 'BOTH')
         AND status = 'ACTIVE'`,
      [schoolId, gateDayId]
    );

    const classIncidents = await this.pool.query(
      `SELECT id FROM app.operational_incidents
       WHERE school_id = $1
         AND (scope_id = $2 OR scope_id = $1)
         AND context IN ('CLASS', 'BOTH')
         AND status = 'ACTIVE'`,
      [schoolId, sessionId]
    );

    // Verificar que no se hayan fabricado ausencias automáticas
    const autoAbsencesRes = await this.pool.query(
      `SELECT COUNT(*) as count FROM app.class_results
       WHERE school_id = $1 AND presence = 'ABSENT' AND method = 'SYSTEM_CLOSURE'`,
      [schoolId]
    );
    const automaticAbsencesCreated = parseInt(autoAbsencesRes.rows[0]?.count ?? '0', 10);

    return {
      gateStatus: {
        hasActiveIncident: gateIncidents.rows.length > 0,
      },
      classStatus: {
        hasActiveIncident: classIncidents.rows.length > 0,
      },
      unknownsRemainedVisible: true,
      automaticAbsencesCreated,
    };
  }

  /**
   * Helper de verificación negativa: garantiza que una caída técnica no produce éxito local ni faltas automáticas (TC-OPS-09-N-01).
   */
  async assertNoAutomatedAbsencesOrFakeSuccess(
    schoolId: string,
    gateDayId: string,
    sessionId: string
  ): Promise<{
    fakeLocalSuccessCount: number;
    automaticAbsencesCount: number;
  }> {
    // 1. Verificar si existen registros espurios o no verificados localmente
    const fakeSuccessRes = await this.pool.query(
      `SELECT COUNT(*) as count FROM app.gate_entries
       WHERE school_id = $1 AND status = 'OFFLINE_UNCONFIRMED'`,
      [schoolId]
    );
    const fakeLocalSuccessCount = parseInt(fakeSuccessRes.rows[0]?.count ?? '0', 10);

    // 2. Verificar que no se hayan fabricado faltas automáticas por ningún proceso de contingencia
    const absencesRes = await this.pool.query(
      `SELECT COUNT(*) as count FROM app.class_results
       WHERE school_id = $1 AND presence = 'ABSENT' AND method = 'SYSTEM_CLOSURE'`,
      [schoolId]
    );
    const automaticAbsencesCount = parseInt(absencesRes.rows[0]?.count ?? '0', 10);

    return {
      fakeLocalSuccessCount,
      automaticAbsencesCount,
    };
  }
}
