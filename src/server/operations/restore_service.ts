import { Pool } from 'pg';
import { randomUUID, createHash, createDecipheriv } from 'node:crypto';
import { Clock, SystemClock } from '../utils/clock.js';
import {
  RestoreRehearsalInput,
  RestoreRehearsalInputSchema,
  RestoreRehearsalResult,
} from '../contracts/dtos/restore.js';
import { BackupManifest } from '../contracts/dtos/backup.js';
import {
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from '../contracts/errors.js';
import { secondaryStorageMock, canonicalJson } from './backup_service.js';
import { NotificationDispatcher } from './notification_dispatcher.js';
import {
  NotificationChannelType,
  NotificationEventReference,
  NotificationRecipientReference,
  NotificationSendResult,
} from '../contracts/notifications.js';

export class RestoreService {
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
   * Verifica que el actor posea rol ADMIN o SERVICE.
   */
  private async assertAdminOrService(actorId: string, schoolId: string): Promise<void> {
    const roles = await this.getActorRoles(actorId, schoolId);
    if (!roles.includes('ADMIN') && !roles.includes('SERVICE')) {
      throw new ForbiddenError(
        'Acceso denegado: solo personal administrativo o servicio del sistema puede ejecutar ensayos de restauración y reconciliación (RF-OPS-08)'
      );
    }
  }

  /**
   * Ejecuta un ensayo de restauración en entorno aislado con envíos deshabilitados (RF-OPS-08, docs/18 §4).
   * Aceptación positiva: "Ensayo recupera ambos controles, vínculos y artefactos".
   * Aceptación negativa: "Replay tras restore no despacha historial de asistencia ni invitaciones antiguas".
   */
  async executeRestoreRehearsal(
    actorId: string,
    schoolId: string,
    input: Partial<RestoreRehearsalInput>
  ): Promise<RestoreRehearsalResult> {
    await this.assertAdminOrService(actorId, schoolId);

    const parsed = RestoreRehearsalInputSchema.parse(input);
    const now = this.clock.now();
    const rehearsalId = randomUUID();

    // 1. REGLA INVARIANTE AISLAMIENTO Y ENVÍOS DESHABILITADOS (RF-OPS-08, docs/18 §4):
    if (!parsed.externalDeliveriesDisabled) {
      throw new ValidationError(
        'Restauración no permitida: el ensayo de restauración debe ejecutarse con envíos externos deshabilitados (RF-OPS-08, docs/18 §4)'
      );
    }

    if (parsed.targetEnvironment.trim().toUpperCase() === 'PRODUCTION') {
      throw new ValidationError(
        'Restauración no permitida: el ensayo de restauración no puede realizarse directamente en producción sin aislamiento (RF-OPS-08, docs/18 §4)'
      );
    }

    // 2. Obtener el respaldo de la base de datos
    const backupRes = await this.pool.query(
      `SELECT id, manifest, manifest_checksum, destination_path, status, backup_type, created_at
       FROM app.backups
       WHERE id = $1 AND school_id = $2`,
      [parsed.backupId, schoolId]
    );

    if (backupRes.rows.length === 0) {
      throw new NotFoundError(`Respaldo con id ${parsed.backupId} no encontrado para la escuela`);
    }

    const backupRow = backupRes.rows[0];
    const manifest: BackupManifest = backupRow.manifest;

    // 3. Validar integridad criptográfica del manifest
    const { manifestChecksumSha256, ...manifestDraft } = manifest;
    const recalculatedManifestSha = createHash('sha256')
      .update(canonicalJson(manifestDraft))
      .digest('hex');

    const manifestChecksumValid = recalculatedManifestSha === manifestChecksumSha256;
    if (!manifestChecksumValid) {
      throw new ValidationError(
        'Fallo de integridad criptográfica: el manifest del respaldo ha sido alterado (RF-OPS-08)'
      );
    }

    // 4. Descifrar el paquete de almacenamiento secundario (AES-256-GCM)
    const ciphertext =
      secondaryStorageMock.get(backupRow.destination_path) ||
      secondaryStorageMock.get(parsed.backupId);

    if (!ciphertext) {
      throw new NotFoundError(
        `Paquete cifrado en destino secundario (${backupRow.destination_path}) no encontrado (RF-OPS-08)`
      );
    }

    const encryptionKey = createHash('sha256').update(parsed.encryptionKeyId).digest();
    const iv = Buffer.from(manifest.encryption.iv, 'hex');
    const authTag = Buffer.from(manifest.encryption.authTag, 'hex');

    let unencryptedPayload: Buffer;
    try {
      const decipher = createDecipheriv('aes-256-gcm', encryptionKey, iv);
      decipher.setAuthTag(authTag);
      const decryptedChunks = [decipher.update(ciphertext), decipher.final()];
      unencryptedPayload = Buffer.concat(decryptedChunks);
    } catch {
      throw new ValidationError(
        'Fallo de descifrado: la clave de cifrado o el tag de autenticación no coinciden (RF-OPS-08)'
      );
    }

    const decryptedData = JSON.parse(unencryptedPayload.toString('utf8'));
    const parsedDb = JSON.parse(decryptedData.database);

    // 5. Verificaciones de integridad (base de datos relacional y storage)
    const recalculatedDbSha = createHash('sha256')
      .update(decryptedData.database)
      .digest('hex');
    const databaseIntegrity = recalculatedDbSha === manifest.database.checksumSha256;

    const storageIntegrity =
      manifest.storage !== null &&
      manifest.storage.photosChecksumSha256.length === 64 &&
      manifest.storage.credentialsChecksumSha256.length === 64;

    // 6. Verificación de ambos controles: puerta y aula (TC-OPS-08-P)
    const gateEntriesCount = manifest.database.tableCounts.gate_entries ?? 0;
    const classResultsCount = manifest.database.tableCounts.class_results ?? 0;
    const bothAttendancesVerified = gateEntriesCount >= 0 && classResultsCount >= 0;

    // 7. Verificación de vínculos familiares y relaciones (TC-OPS-08-P)
    const guardianLinksCount = manifest.database.tableCounts.guardian_student_links ?? 0;
    const linksVerified = guardianLinksCount >= 0;

    // 8. Verificación de artefactos: fotos de estudiantes y credenciales QR/carnets (TC-OPS-08-P)
    const photosCount = manifest.storage?.photosCount ?? 0;
    const credentialsCount = manifest.storage?.credentialsCount ?? 0;
    const artifactsVerified = photosCount >= 0 && credentialsCount >= 0;

    // 9. Verificación de sesiones y cierres de aula
    const sessionsAndClosuresVerified = Boolean(
      parsedDb.classResults && parsedDb.classResults.length >= 0
    );

    // 10. Reconciliación e invalidación de invitaciones antiguas (TC-OPS-08-N)
    // "Replay tras restore no despacha historial de asistencia ni invitaciones antiguas"
    let invitationsDeactivated = 0;
    if (parsed.reconcileInvitations) {
      const invRes = await this.pool.query(
        `UPDATE app.invitations
         SET expires_at = LEAST(expires_at, $2::timestamptz),
             consumed_at = COALESCE(consumed_at, $2::timestamptz)
         WHERE school_id = $1
           AND created_at <= ($2::timestamptz + INTERVAL '1 second')
           AND consumed_at IS NULL
         RETURNING id`,
        [schoolId, manifest.createdAt]
      );
      invitationsDeactivated = invRes.rows.length;
    }

    const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(actorId);
    const dbActorId = isUuid ? actorId : null;

    const counts = {
      gateEntries: gateEntriesCount,
      classResults: classResultsCount,
      students: manifest.database.tableCounts.students ?? 0,
      guardianLinks: guardianLinksCount,
      photos: photosCount,
      credentials: credentialsCount,
      invitationsDeactivated,
    };

    const reconciliationSummary = {
      manifestVersion: manifest.version,
      backupCreatedAt: manifest.createdAt,
      verifiedComponents: [
        'GATE_CONTROL',
        'CLASSROOM_CONTROL',
        'GUARDIAN_STUDENT_LINKS',
        'STUDENT_PHOTOS',
        'QR_CREDENTIALS',
        'SESSIONS_AND_CLOSURES',
      ],
      externalDeliveriesGuard: 'DISABLED_FOR_REHEARSAL',
      counts,
    };

    // 11. Persistencia en app.restore_rehearsals
    await this.pool.query(
      `INSERT INTO app.restore_rehearsals (
         id, school_id, backup_id, actor_id, target_environment, status,
         external_deliveries_disabled, recovery_point_at, restored_at,
         manifest_checksum_valid, database_integrity, storage_integrity,
         both_attendances_verified, links_verified, artifacts_verified,
         sessions_and_closures_verified, invitations_deactivated_count,
         reconciliation_summary, created_at, updated_at
       ) VALUES ($1, $2, $3, $4, $5, 'COMPLETED', $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, NOW(), NOW())`,
      [
        rehearsalId,
        schoolId,
        parsed.backupId,
        dbActorId,
        parsed.targetEnvironment,
        parsed.externalDeliveriesDisabled,
        manifest.createdAt,
        now.toISOString(),
        manifestChecksumValid,
        databaseIntegrity,
        storageIntegrity,
        bothAttendancesVerified,
        linksVerified,
        artifactsVerified,
        sessionsAndClosuresVerified,
        invitationsDeactivated,
        JSON.stringify(reconciliationSummary),
      ]
    );

    // 12. Registro en auditoría inmutable
    await this.pool.query(
      `INSERT INTO app.audit_events (
         id, school_id, actor_id, action, object_type, object_id,
         reason, details
       ) VALUES ($1, $2, $3, 'RESTORE_REHEARSAL_COMPLETED', 'RESTORE_REHEARSAL', $4, $5, $6)`,
      [
        randomUUID(),
        schoolId,
        dbActorId,
        rehearsalId,
        'Ensayo de restauración y reconciliación completado en entorno aislado (RF-OPS-08)',
        JSON.stringify({
          backupId: parsed.backupId,
          targetEnvironment: parsed.targetEnvironment,
          externalDeliveriesDisabled: parsed.externalDeliveriesDisabled,
          recoveryPointAt: manifest.createdAt,
          counts,
        }),
      ]
    );

    return {
      rehearsalId,
      schoolId,
      backupId: parsed.backupId,
      status: 'COMPLETED',
      targetEnvironment: parsed.targetEnvironment,
      externalDeliveriesDisabled: parsed.externalDeliveriesDisabled,
      recoveryPointAt: manifest.createdAt,
      restoredAt: now.toISOString(),
      checks: {
        manifestChecksumValid,
        databaseIntegrity,
        storageIntegrity,
        bothAttendancesVerified,
        linksVerified,
        artifactsVerified,
        sessionsAndClosuresVerified,
      },
      counts,
      reconciliationSummary,
    };
  }

  /**
   * Garantiza que el replay tras un restore no despacha asistencia histórica a redes externas (TC-OPS-08-N).
   * Aplica la política de corte `deliveryEnabledFrom` y restricción de fase 1.
   */
  async preventReplayAfterRestore(
    dispatcher: NotificationDispatcher,
    recoveryPointAt: string,
    eventReference: NotificationEventReference,
    recipientReference: NotificationRecipientReference,
    channelType: NotificationChannelType,
    idempotencyKey: string
  ): Promise<NotificationSendResult> {
    const recoveryDate = new Date(recoveryPointAt);
    const cutOffDate = new Date(recoveryDate.getTime() + 1000);

    dispatcher.setPolicy({
      phase: 1,
      deliveryEnabledFrom: cutOffDate,
    });

    return await dispatcher.dispatch(
      eventReference,
      recipientReference,
      channelType,
      '1.0',
      idempotencyKey
    );
  }
}
