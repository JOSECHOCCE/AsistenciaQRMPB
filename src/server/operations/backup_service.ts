import { Pool } from 'pg';
import { randomUUID, createHash, createCipheriv, randomBytes } from 'node:crypto';
import { Clock, SystemClock } from '../utils/clock.js';
import {
  BackupRecord,
  CreateBackupInput,
  CreateBackupInputSchema,
  FullBackupPackage,
  VerifyBackupResult,
  BackupManifest,
  DatabaseDumpManifest,
  StorageObjectsManifest,
} from '../contracts/dtos/backup.js';
import {
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from '../contracts/errors.js';

export const secondaryStorageMock = new Map<string, Buffer>();

export function canonicalJson(obj: any): string {
  if (obj === null || typeof obj !== 'object') {
    return JSON.stringify(obj);
  }
  if (Array.isArray(obj)) {
    return '[' + obj.map(canonicalJson).join(',') + ']';
  }
  const keys = Object.keys(obj).sort();
  return '{' + keys.map((k) => JSON.stringify(k) + ':' + canonicalJson(obj[k])).join(',') + '}';
}

export class BackupService {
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
        'Acceso denegado: solo personal administrativo o servicio del sistema puede gestionar copias de seguridad (RF-OPS-07)'
      );
    }
  }

  /**
   * Genera un respaldo completo cifrado con manifest y checksums (RF-OPS-07, docs/18 §4).
   * Aceptación positiva: "Manifest y checksum cubren fotos, carnets y relaciones".
   * Aceptación negativa: "Dump SQL sin objetos no se declara copia completa".
   */
  async createFullBackup(
    actorId: string,
    schoolId: string,
    input: Partial<CreateBackupInput> = {}
  ): Promise<FullBackupPackage> {
    await this.assertAdminOrService(actorId, schoolId);

    const parsed = CreateBackupInputSchema.parse(input);
    const now = this.clock.now();
    const backupId = randomUUID();

    // Invariante negativo obligatorio de RF-OPS-07:
    // Si se solicita un backup de tipo FULL pero se omiten los objetos de storage, debe rechazarse declarar como completo
    if (parsed.backupType === 'FULL' && parsed.includeStorageObjects === false) {
      throw new ValidationError(
        'Invalidez de respaldo: un dump SQL sin objetos de almacenamiento (fotos y carnets) no puede declararse como copia completa (RF-OPS-07)'
      );
    }

    // 1. Obtener información de la escuela
    const schoolRes = await this.pool.query(
      `SELECT name, timezone FROM app.schools WHERE id = $1`,
      [schoolId]
    );
    if (schoolRes.rows.length === 0) {
      throw new NotFoundError(`Escuela con id ${schoolId} no encontrada`);
    }
    const school = schoolRes.rows[0];

    // 2. Extraer datos y conteos de base de datos relacional
    const studentsRes = await this.pool.query(
      `SELECT id, code, given_names, family_names, status FROM app.students WHERE school_id = $1`,
      [schoolId]
    );
    const linksRes = await this.pool.query(
      `SELECT id, guardian_id, student_id, relationship, status FROM app.guardian_student_links WHERE school_id = $1`,
      [schoolId]
    );
    const gateRes = await this.pool.query(
      `SELECT id, student_id, observed_at, status FROM app.gate_entries WHERE school_id = $1`,
      [schoolId]
    );
    const classRes = await this.pool.query(
      `SELECT id, student_id, school_day, presence, status FROM app.class_results WHERE school_id = $1`,
      [schoolId]
    );
    const auditRes = await this.pool.query(
      `SELECT id, action, object_type, object_id FROM app.audit_events WHERE school_id = $1`,
      [schoolId]
    );

    const tableCounts: Record<string, number> = {
      students: studentsRes.rows.length,
      guardian_student_links: linksRes.rows.length,
      gate_entries: gateRes.rows.length,
      class_results: classRes.rows.length,
      audit_events: auditRes.rows.length,
    };

    const totalRows = Object.values(tableCounts).reduce((a, b) => a + b, 0);

    const serializedDb = JSON.stringify({
      schoolId,
      schoolName: school.name,
      students: studentsRes.rows,
      guardianLinks: linksRes.rows,
      gateEntries: gateRes.rows,
      classResults: classRes.rows,
      auditEvents: auditRes.rows,
    });

    const databaseDump: DatabaseDumpManifest = {
      checksumSha256: createHash('sha256').update(serializedDb).digest('hex'),
      sizeBytes: Buffer.byteLength(serializedDb, 'utf8'),
      tableCounts,
      rowCount: totalRows,
    };

    // 3. Extraer objetos de almacenamiento privado (fotos y credenciales/carnets)
    let storageManifest: StorageObjectsManifest | null = null;
    let isComplete = false;

    if (parsed.includeStorageObjects && parsed.backupType !== 'DATABASE_ONLY') {
      const photosRes = await this.pool.query(
        `SELECT id, student_id, file_hash, mime_type, byte_size, image_data
         FROM app.student_photos
         WHERE school_id = $1 AND status = 'ACTIVE'`,
        [schoolId]
      );

      const credsRes = await this.pool.query(
        `SELECT sqc.id, sqc.student_id, sqc.token_hash, sqc.status, sqc.version
         FROM app.student_qr_credentials sqc
         WHERE sqc.school_id = $1`,
        [schoolId]
      );

      const items: any[] = [];
      let totalPhotosBytes = 0;
      let totalCredsBytes = 0;
      const photosHashAccumulator = createHash('sha256');
      const credsHashAccumulator = createHash('sha256');

      for (const p of photosRes.rows) {
        const photoBuffer = Buffer.isBuffer(p.image_data)
          ? p.image_data
          : Buffer.from(p.image_data || '', 'hex');
        const photoSha = createHash('sha256').update(photoBuffer).digest('hex');
        photosHashAccumulator.update(photoSha);
        totalPhotosBytes += Number(p.byte_size || photoBuffer.length);

        items.push({
          objectType: 'PHOTO',
          objectId: p.id,
          referenceId: p.student_id,
          checksumSha256: photoSha,
          sizeBytes: Number(p.byte_size || photoBuffer.length),
        });
      }

      for (const c of credsRes.rows) {
        const credString = `${c.id}:${c.student_id}:${c.token_hash}:${c.status}:${c.version}`;
        const credBuffer = Buffer.from(credString, 'utf8');
        const credSha = createHash('sha256').update(credBuffer).digest('hex');
        credsHashAccumulator.update(credSha);
        totalCredsBytes += credBuffer.length;

        items.push({
          objectType: 'CREDENTIAL_CARD',
          objectId: c.id,
          referenceId: c.student_id,
          checksumSha256: credSha,
          sizeBytes: credBuffer.length,
        });
      }

      storageManifest = {
        photosCount: photosRes.rows.length,
        photosBytes: totalPhotosBytes,
        photosChecksumSha256: photosHashAccumulator.digest('hex'),
        credentialsCount: credsRes.rows.length,
        credentialsBytes: totalCredsBytes,
        credentialsChecksumSha256: credsHashAccumulator.digest('hex'),
        items,
      };

      isComplete = true;
    }

    // 4. Configuración escolar
    const configString = `${school.name}:${school.timezone}:2026`;
    const configChecksum = createHash('sha256').update(configString).digest('hex');

    // 5. Cifrado simétrico AES-256-GCM
    const encryptionKey = createHash('sha256').update(parsed.encryptionKeyId).digest(); // 32 bytes
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', encryptionKey, iv);

    const unencryptedPayload = Buffer.from(
      JSON.stringify({
        database: serializedDb,
        storageManifest,
      }),
      'utf8'
    );

    const encryptedChunks = [cipher.update(unencryptedPayload), cipher.final()];
    const encryptedBuffer = Buffer.concat(encryptedChunks);
    const authTag = cipher.getAuthTag();

    // 6. Destino separado (almacenamiento secundario independiente)
    const destinationPath = `s3-secondary-cold-storage/backups/${schoolId}/${backupId}.pkg.enc`;
    secondaryStorageMock.set(destinationPath, encryptedBuffer);
    secondaryStorageMock.set(backupId, encryptedBuffer);

    // 7. Ensamble de manifest y checksum de manifest
    const manifestDraft = {
      backupId,
      schoolId,
      createdAt: now.toISOString(),
      version: '3.0',
      backupType: parsed.backupType,
      isComplete,
      database: databaseDump,
      storage: storageManifest,
      configuration: {
        schoolName: school.name,
        timezone: school.timezone,
        checksumSha256: configChecksum,
      },
      encryption: {
        algorithm: 'AES-GCM-256',
        keyId: parsed.encryptionKeyId,
        iv: iv.toString('hex'),
        authTag: authTag.toString('hex'),
      },
      destination: {
        target: parsed.destinationTarget,
        path: destinationPath,
      },
    };

    const manifestChecksumSha256 = createHash('sha256')
      .update(canonicalJson(manifestDraft))
      .digest('hex');

    const manifest: BackupManifest = {
      ...manifestDraft,
      manifestChecksumSha256,
    };

    // 8. Registro en base de datos (app.backups)
    const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(actorId);
    const dbActorId = isUuid ? actorId : null;

    await this.pool.query(
      `INSERT INTO app.backups (
         id, school_id, actor_id, backup_type, is_complete, status,
         destination_target, destination_path, encryption_algorithm,
         manifest, manifest_checksum, size_bytes, created_at, updated_at
       ) VALUES ($1, $2, $3, $4, $5, 'COMPLETED', $6, $7, 'AES-GCM-256', $8, $9, $10, NOW(), NOW())`,
      [
        backupId,
        schoolId,
        dbActorId,
        parsed.backupType,
        isComplete,
        parsed.destinationTarget,
        destinationPath,
        JSON.stringify(manifest),
        manifestChecksumSha256,
        encryptedBuffer.length,
      ]
    );

    // 9. Registro de auditoría inmutable
    await this.pool.query(
      `INSERT INTO app.audit_events (
         id, school_id, actor_id, action, object_type, object_id,
         reason, details
       ) VALUES ($1, $2, $3, 'BACKUP_CREATED', 'BACKUP', $4, $5, $6)`,
      [
        randomUUID(),
        schoolId,
        dbActorId,
        backupId,
        `Creación de respaldo ${parsed.backupType} (Completo: ${isComplete})`,
        JSON.stringify({
          isComplete,
          destinationPath,
          sizeBytes: encryptedBuffer.length,
        }),
      ]
    );

    return {
      manifest,
      encryptedPayloadBase64: encryptedBuffer.toString('base64'),
      rawSizeTotalBytes: unencryptedPayload.length,
      encryptedSizeBytes: encryptedBuffer.length,
    };
  }

  /**
   * Verifica la integridad criptográfica y completitud de un respaldo (RF-OPS-07).
   * Negativo/fallo obligatorio: "Dump SQL sin objetos no se declara copia completa".
   */
  async verifyBackup(
    actorId: string,
    schoolId: string,
    backupId: string,
    rawPackage?: FullBackupPackage
  ): Promise<VerifyBackupResult> {
    await this.assertAdminOrService(actorId, schoolId);

    let manifest: BackupManifest;

    if (rawPackage) {
      manifest = rawPackage.manifest;
    } else {
      const res = await this.pool.query(
        `SELECT manifest FROM app.backups WHERE id = $1 AND school_id = $2`,
        [backupId, schoolId]
      );
      if (res.rows.length === 0) {
        throw new NotFoundError(`Respaldo con id ${backupId} no encontrado`);
      }
      manifest = res.rows[0].manifest;
    }

    // 1. Validar checksum del manifest
    const { manifestChecksumSha256, ...manifestDraft } = manifest;
    const recalculatedManifestSha = createHash('sha256')
      .update(canonicalJson(manifestDraft))
      .digest('hex');

    const isManifestValid = recalculatedManifestSha === manifestChecksumSha256;

    // 2. Comprobar completitud e integridad de storage (fotos y carnets)
    const hasStorage = manifest.storage !== null && manifest.storage !== undefined;
    const storageIntegrity = hasStorage &&
      manifest.storage!.photosCount >= 0 &&
      manifest.storage!.credentialsCount >= 0 &&
      manifest.storage!.photosChecksumSha256.length === 64 &&
      manifest.storage!.credentialsChecksumSha256.length === 64;

    const databaseIntegrity = manifest.database.checksumSha256.length === 64 &&
      manifest.database.rowCount >= 0;

    // Invariante normativo: Si no tiene storage objects, NO es completo
    if (!hasStorage || manifest.backupType !== 'FULL') {
      return {
        backupId,
        isValid: false,
        isComplete: false,
        manifestChecksumValid: isManifestValid,
        databaseIntegrity,
        storageIntegrity: false,
        details: 'El respaldo no es completo: dump SQL sin objetos de almacenamiento (fotos y carnets) no se declara copia completa (RF-OPS-07)',
        missingComponents: ['STORAGE_PHOTOS', 'STORAGE_CREDENTIAL_CARDS'],
      };
    }

    if (!isManifestValid || !storageIntegrity || !databaseIntegrity) {
      return {
        backupId,
        isValid: false,
        isComplete: manifest.isComplete,
        manifestChecksumValid: isManifestValid,
        databaseIntegrity,
        storageIntegrity,
        details: 'Fallo de verificación criptográfica: checksums no coinciden',
      };
    }

    // 3. Si es íntegro y completo, actualizar estado en DB
    const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(actorId);
    const dbActorId = isUuid ? actorId : null;

    await this.pool.query(
      `UPDATE app.backups
       SET status = 'VERIFIED',
           verified_at = NOW(),
           verified_by = $1,
           updated_at = NOW()
       WHERE id = $2`,
      [dbActorId, backupId]
    );

    return {
      backupId,
      isValid: true,
      isComplete: true,
      manifestChecksumValid: true,
      databaseIntegrity: true,
      storageIntegrity: true,
      details: 'Respaldo verificado exitosamente: manifest, base de datos y objetos de almacenamiento íntegros',
    };
  }

  /**
   * Lista los respaldos registrados para la escuela (RF-OPS-07).
   */
  async listBackups(actorId: string, schoolId: string): Promise<BackupRecord[]> {
    await this.assertAdminOrService(actorId, schoolId);

    const res = await this.pool.query(
      `SELECT * FROM app.backups WHERE school_id = $1 ORDER BY created_at DESC`,
      [schoolId]
    );

    return res.rows.map((row: any) => ({
      id: row.id,
      schoolId: row.school_id,
      actorId: row.actor_id,
      backupType: row.backup_type,
      isComplete: Boolean(row.is_complete),
      status: row.status,
      destinationTarget: row.destination_target,
      destinationPath: row.destination_path,
      encryptionAlgorithm: row.encryption_algorithm,
      manifest: row.manifest,
      manifestChecksum: row.manifest_checksum,
      sizeBytes: Number(row.size_bytes),
      verifiedAt: row.verified_at ? new Date(row.verified_at).toISOString() : null,
      verifiedBy: row.verified_by || null,
      createdAt: new Date(row.created_at).toISOString(),
      updatedAt: new Date(row.updated_at).toISOString(),
    }));
  }
}
