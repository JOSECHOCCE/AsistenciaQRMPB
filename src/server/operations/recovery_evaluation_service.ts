import { Pool } from 'pg';
import { Clock, SystemClock } from '../utils/clock.js';
import {
  RpoRtoMeasurement,
  RpoRtoMeasurementSchema,
  UncertainOperationReconciliation,
  UncertainOperationReconciliationSchema,
  RecoveryCertificationInput,
  RecoveryCertificationInputSchema,
  RecoveryCertificationResult,
  RecoveryCertificationResultSchema,
} from '../contracts/dtos/recovery.js';
import {
  NotFoundError,
  ValidationError,
  ConflictError,
} from '../contracts/errors.js';
import { canonicalStringify } from './operation_service.js';

export class RecoveryEvaluationService {
  constructor(
    private readonly pool: Pool,
    private readonly clock: Clock = new SystemClock()
  ) {}

  /**
   * Mide el RPO y el RTO observados frente a los objetivos normativos del piloto escolar (24h RPO, 4h RTO).
   */
  async measureRpoRto(
    schoolId: string,
    backupId: string,
    rehearsalId?: string,
    targets?: { targetRpoHours?: number; targetRtoHours?: number }
  ): Promise<RpoRtoMeasurement> {
    const targetRpoHours = targets?.targetRpoHours ?? 24;
    const targetRtoHours = targets?.targetRtoHours ?? 4;
    const targetRpoMinutes = targetRpoHours * 60;
    const targetRtoMinutes = targetRtoHours * 60;

    const evalTime = this.clock.now();

    // 1. Consultar respaldo para RPO
    const backupRes = await this.pool.query(
      `SELECT id, created_at, status FROM app.backups WHERE id = $1 AND school_id = $2`,
      [backupId, schoolId]
    );

    if (backupRes.rows.length === 0) {
      throw new NotFoundError(`Respaldo no encontrado: ${backupId}`);
    }

    const backupRow = backupRes.rows[0];
    const lastBackupTimestamp = new Date(backupRow.created_at).toISOString();
    const actualRpoMinutes = Math.max(
      0,
      Math.round((evalTime.getTime() - new Date(backupRow.created_at).getTime()) / (1000 * 60))
    );
    const meetsRpo = actualRpoMinutes <= targetRpoMinutes && backupRow.status === 'COMPLETED';

    // 2. Consultar ensayo para RTO si existe
    let restoreStartedAt: string | null = null;
    let restoreCompletedAt: string | null = null;
    let actualRtoMinutes = 0;
    let meetsRto = false;

    if (rehearsalId) {
      const rehearsalRes = await this.pool.query(
        `SELECT id, created_at, restored_at, status, database_integrity, both_attendances_verified
         FROM app.restore_rehearsals
         WHERE id = $1 AND school_id = $2`,
        [rehearsalId, schoolId]
      );

      if (rehearsalRes.rows.length === 0) {
        throw new NotFoundError(`Ensayo de restauración no encontrado: ${rehearsalId}`);
      }

      const rehRow = rehearsalRes.rows[0];
      restoreStartedAt = new Date(rehRow.created_at).toISOString();
      restoreCompletedAt = new Date(rehRow.restored_at).toISOString();
      actualRtoMinutes = Math.max(
        0,
        Math.round((new Date(rehRow.restored_at).getTime() - new Date(rehRow.created_at).getTime()) / (1000 * 60))
      );
      meetsRto =
        actualRtoMinutes <= targetRtoMinutes &&
        (rehRow.status === 'COMPLETED' || rehRow.status === 'VERIFIED') &&
        Boolean(rehRow.database_integrity) &&
        Boolean(rehRow.both_attendances_verified);
    }

    const measurement: RpoRtoMeasurement = {
      evaluationTimestamp: evalTime.toISOString(),
      lastBackupTimestamp,
      actualRpoMinutes,
      targetRpoMinutes,
      meetsRpo,
      restoreStartedAt,
      restoreCompletedAt,
      actualRtoMinutes,
      targetRtoMinutes,
      meetsRto,
    };

    return RpoRtoMeasurementSchema.parse(measurement);
  }

  /**
   * Reconcilia un resultado incierto originado por corte de red o timeout de cliente,
   * garantizando idempotencia estricta y prevención total de duplicados en puerta o aula.
   */
  async reconcileUncertainInFlightOperation(
    schoolId: string,
    actorId: string,
    idempotencyKey: string,
    payload: {
      operationName: string;
      entityType: 'GATE_ENTRY' | 'CLASS_RESULT';
      entityId: string;
      data?: Record<string, unknown>;
    }
  ): Promise<UncertainOperationReconciliation> {
    const nowIso = this.clock.now().toISOString();

    // 1. Verificar si la operación ya fue registrada en app.idempotency_records
    const opRes = await this.pool.query(
      `SELECT id, state, resource_id, response_body, created_at
       FROM app.idempotency_records
       WHERE actor_id = $1 AND operation_name = $2 AND idempotency_key = $3`,
      [actorId, payload.operationName, idempotencyKey]
    );

    let duplicatePrevented = false;
    let recordedInDatabase = false;

    if (payload.entityType === 'GATE_ENTRY') {
      const entryRes = await this.pool.query(
        `SELECT id, status FROM app.gate_entries WHERE id = $1 AND school_id = $2`,
        [payload.entityId, schoolId]
      );
      recordedInDatabase = entryRes.rows.length > 0;
      if (recordedInDatabase) {
        duplicatePrevented = true;
      }
    } else if (payload.entityType === 'CLASS_RESULT') {
      const classRes = await this.pool.query(
        `SELECT id, status FROM app.class_results WHERE id = $1`,
        [payload.entityId]
      );
      recordedInDatabase = classRes.rows.length > 0;
      if (recordedInDatabase) {
        duplicatePrevented = true;
      }
    }

    if (opRes.rows.length === 0) {
      // Registrar la operación como completada para sellar la idempotencia
      const expiresAt = new Date(this.clock.now().getTime() + 24 * 60 * 60 * 1000);
      await this.pool.query(
        `INSERT INTO app.idempotency_records (
           actor_id, operation_name, idempotency_key, request_hash, state, http_status, resource_id, response_body, expires_at
         ) VALUES ($1, $2, $3, $4, 'COMPLETED', 200, $5, $6, $7)
         ON CONFLICT (actor_id, operation_name, idempotency_key) DO NOTHING`,
        [
          actorId,
          payload.operationName,
          idempotencyKey,
          'reconciled-hash-' + idempotencyKey,
          payload.entityId,
          canonicalStringify(payload.data ?? { entityId: payload.entityId }),
          expiresAt,
        ]
      );
    } else {
      duplicatePrevented = true;
    }

    const result: UncertainOperationReconciliation = {
      idempotencyKey,
      operationName: payload.operationName,
      status: 'RECONCILED',
      entityType: payload.entityType,
      entityId: payload.entityId,
      duplicatePrevented,
      recordedInDatabase,
      reconciledAt: nowIso,
    };

    return UncertainOperationReconciliationSchema.parse(result);
  }

  /**
   * Certifica la postura de recuperación operativa del colegio.
   * INVARIANTE OBLIGATORIO TC-RNF-05-N:
   * «No confundir copia disponible con recuperación ensayada».
   * Una copia disponible sin ensayo verificado no constituye recuperación operativa.
   */
  async certifyOperationalRecovery(
    input: RecoveryCertificationInput
  ): Promise<RecoveryCertificationResult> {
    const parsed = RecoveryCertificationInputSchema.parse(input);

    // Invariante negativo mandatorio: No confundir copia disponible con recuperación ensayada
    if (parsed.backupAvailable && !parsed.isRehearsalCertified) {
      throw new ValidationError(
        'No confundir copia disponible con recuperación ensayada: una copia en almacenamiento no certifica recuperación operativa sin ensayo verificado (RNF-05, TC-RNF-05-N)'
      );
    }

    if (!parsed.rehearsalId) {
      throw new ValidationError(
        'Se requiere un identificador de ensayo de restauración válido para certificar recuperación ensayada (RNF-05)'
      );
    }

    // Verificar el ensayo real en base de datos
    const rehearsalRes = await this.pool.query(
      `SELECT id, status, manifest_checksum_valid, database_integrity, storage_integrity,
              both_attendances_verified, links_verified, artifacts_verified, sessions_and_closures_verified
       FROM app.restore_rehearsals
       WHERE id = $1 AND school_id = $2`,
      [parsed.rehearsalId, parsed.schoolId]
    );

    if (rehearsalRes.rows.length === 0) {
      throw new NotFoundError(`Ensayo de restauración no encontrado: ${parsed.rehearsalId}`);
    }

    const reh = rehearsalRes.rows[0];
    const checksPassed =
      Boolean(reh.manifest_checksum_valid) &&
      Boolean(reh.database_integrity) &&
      Boolean(reh.storage_integrity) &&
      Boolean(reh.both_attendances_verified) &&
      Boolean(reh.links_verified) &&
      Boolean(reh.artifacts_verified) &&
      Boolean(reh.sessions_and_closures_verified);

    if (!checksPassed) {
      throw new ValidationError(
        'El ensayo de restauración no superó todas las verificaciones de integridad y controles requeridos (ambos controles, vínculos y artefactos)'
      );
    }

    // Medir métricas de RPO y RTO
    const rpoRto = await this.measureRpoRto(
      parsed.schoolId,
      parsed.backupId,
      parsed.rehearsalId,
      {
        targetRpoHours: parsed.targetRpoHours,
        targetRtoHours: parsed.targetRtoHours,
      }
    );

    if (!rpoRto.meetsRpo) {
      throw new ValidationError(
        `El RPO actual (${rpoRto.actualRpoMinutes} min) excede el objetivo institucional permitido (${rpoRto.targetRpoMinutes} min)`
      );
    }

    if (!rpoRto.meetsRto) {
      throw new ValidationError(
        `El RTO actual (${rpoRto.actualRtoMinutes} min) excede el objetivo institucional permitido (${rpoRto.targetRtoMinutes} min)`
      );
    }

    const result: RecoveryCertificationResult = {
      schoolId: parsed.schoolId,
      backupId: parsed.backupId,
      backupAvailable: parsed.backupAvailable,
      rehearsalCertified: true,
      rehearsalId: parsed.rehearsalId,
      rpoRtoMetrics: rpoRto,
      certified: true,
      certificationTimestamp: this.clock.now().toISOString(),
      notes: 'Recuperación operativa y ensayo verificado conforme a RNF-05 (RPO <= 24h, RTO <= 4h, ambos controles, vínculos y artefactos restaurados)',
    };

    return RecoveryCertificationResultSchema.parse(result);
  }
}
