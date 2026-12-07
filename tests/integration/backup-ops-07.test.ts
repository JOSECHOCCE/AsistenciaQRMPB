import { describe, it, expect, beforeEach } from 'vitest';
import { randomUUID } from 'node:crypto';
import { getAppPool } from '../../src/server/db/pool.js';
import { ControlledTestClock } from '../../src/server/utils/clock.js';
import { AuthService } from '../../src/server/auth/auth_service.js';
import { BackupService } from '../../src/server/operations/backup_service.js';
import {
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from '../../src/server/contracts/errors.js';

const pool = getAppPool();

describe('T-OPS-07: Respaldo completo (RF-OPS-07, TC-OPS-07-P/N)', () => {
  let clock: ControlledTestClock;
  let authService: AuthService;
  let backupService: BackupService;

  let schoolId: string;
  let adminAccountId: string;
  let teacherAccountId: string;
  let guardianAccountId: string;
  let studentId: string;
  let guardianId: string;
  let credentialId: string;

  async function createAccount(
    email: string,
    role: string,
    gNames: string,
    fNames: string
  ): Promise<string> {
    const passwordHash = authService.hashPassword('Pass1234!');
    const res = await pool.query(
      `INSERT INTO app.accounts (
         auth_provider, auth_subject, email, given_names, family_names, active, session_epoch, password_hash
       ) VALUES ('LOCAL', $1, $1, $2, $3, TRUE, 1, $4)
       ON CONFLICT (auth_provider, auth_subject) DO UPDATE
         SET email = EXCLUDED.email, given_names = EXCLUDED.given_names, family_names = EXCLUDED.family_names,
             password_hash = EXCLUDED.password_hash, active = TRUE
       RETURNING id`,
      [email, gNames, fNames, passwordHash]
    );
    const id = res.rows[0].id;
    await pool.query(`DELETE FROM app.account_roles WHERE account_id = $1`, [id]);
    await pool.query(
      `INSERT INTO app.account_roles (account_id, school_id, role, valid_from)
       VALUES ($1, $2, $3, '2026-01-01')`,
      [id, schoolId, role]
    );
    return id;
  }

  beforeEach(async () => {
    clock = new ControlledTestClock(new Date('2026-10-15T12:00:00.000Z'));
    authService = new AuthService(pool, clock);
    backupService = new BackupService(pool, clock);

    // 1. Escuela base
    const schoolRes = await pool.query(
      `INSERT INTO app.schools (name, timezone, status)
       VALUES ('Colegio República del Perú', 'America/Lima', 'ACTIVE')
       RETURNING id`
    );
    schoolId = schoolRes.rows[0].id;

    // 2. Cuentas con roles
    adminAccountId = await createAccount(
      `admin-${randomUUID().substring(0, 8)}@colegio.edu.pe`,
      'ADMIN',
      'Director',
      'General'
    );

    teacherAccountId = await createAccount(
      `docente-${randomUUID().substring(0, 8)}@colegio.edu.pe`,
      'TEACHER',
      'Profesor',
      'Aula'
    );

    guardianAccountId = await createAccount(
      `apoderado-${randomUUID().substring(0, 8)}@familias.pe`,
      'GUARDIAN',
      'Carlos',
      'Mamani'
    );

    // 3. Estudiante
    const sRes = await pool.query(
      `INSERT INTO app.students (school_id, code, given_names, family_names, status)
       VALUES ($1, 'ALU-${randomUUID().substring(0, 6)}', 'Sofia', 'Mamani', 'ACTIVE')
       RETURNING id`,
      [schoolId]
    );
    studentId = sRes.rows[0].id;

    // 4. Vínculo familiar (relaciones)
    const gRes = await pool.query(
      `INSERT INTO app.guardians (school_id, account_id, given_names, family_names, status)
       VALUES ($1, $2, 'Carlos', 'Mamani', 'ACTIVE')
       RETURNING id`,
      [schoolId, guardianAccountId]
    );
    guardianId = gRes.rows[0].id;

    await pool.query(
      `INSERT INTO app.guardian_student_links (school_id, guardian_id, student_id, valid_from, status)
       VALUES ($1, $2, $3, '2026-01-01', 'ACTIVE')`,
      [schoolId, guardianId, studentId]
    );

    // 5. Fotografía privada del estudiante (Storage object)
    await pool.query(
      `INSERT INTO app.student_photos (
         school_id, student_id, file_hash, mime_type, byte_size, image_data, status, created_at
       ) VALUES ($1, $2, 'sha256-photo-sofia', 'image/jpeg', 2048, decode('616263646566', 'hex'), 'ACTIVE', NOW())`,
      [schoolId, studentId]
    );

    // 6. Credencial y carnet QR del estudiante (Storage / Carnet object)
    const credRes = await pool.query(
      `INSERT INTO app.student_qr_credentials (
         school_id, student_id, token_hash, status, version, created_at
       ) VALUES ($1, $2, $3, 'ACTIVE', 1, NOW())
       RETURNING id`,
      [schoolId, studentId, `hash-token-${randomUUID()}`]
    );
    credentialId = credRes.rows[0].id;
  });

  describe('TC-OPS-07-P: Escenarios positivos de respaldo completo (RF-OPS-07)', () => {
    it('TC-OPS-07-P-01: Administrador genera respaldo completo con manifest y checksums SHA-256 (createFullBackup)', async () => {
      const backupPkg = await backupService.createFullBackup(adminAccountId, schoolId, {
        backupType: 'FULL',
        includeStorageObjects: true,
      });

      expect(backupPkg).toBeDefined();
      expect(backupPkg.manifest).toBeDefined();
      expect(backupPkg.manifest.isComplete).toBe(true);
      expect(backupPkg.manifest.manifestChecksumSha256.length).toBe(64);
      expect(backupPkg.manifest.database.checksumSha256.length).toBe(64);
      expect(backupPkg.encryptedPayloadBase64.length).toBeGreaterThan(0);

      // Verificación en base de datos
      const backups = await backupService.listBackups(adminAccountId, schoolId);
      expect(backups.length).toBe(1);
      expect(backups[0].id).toBe(backupPkg.manifest.backupId);
      expect(backups[0].isComplete).toBe(true);
      expect(backups[0].status).toBe('COMPLETED');
    });

    it('TC-OPS-07-P-02: Manifest y checksum cubren fotos, carnets y relaciones (Criterio de Aceptación Positivo obligatorio)', async () => {
      const backupPkg = await backupService.createFullBackup(adminAccountId, schoolId, {
        backupType: 'FULL',
        includeStorageObjects: true,
      });

      const manifest = backupPkg.manifest;

      // 1. Cobertura de relaciones en DatabaseDump
      expect(manifest.database.tableCounts.guardian_student_links).toBeGreaterThanOrEqual(1);
      expect(manifest.database.tableCounts.students).toBeGreaterThanOrEqual(1);

      // 2. Cobertura de fotos en Storage
      expect(manifest.storage).not.toBeNull();
      expect(manifest.storage!.photosCount).toBeGreaterThanOrEqual(1);
      expect(manifest.storage!.photosChecksumSha256.length).toBe(64);

      const photoItem = manifest.storage!.items.find((i) => i.objectType === 'PHOTO');
      expect(photoItem).toBeDefined();
      expect(photoItem?.referenceId).toBe(studentId);
      expect(photoItem?.checksumSha256.length).toBe(64);

      // 3. Cobertura de carnets/credenciales en Storage
      expect(manifest.storage!.credentialsCount).toBeGreaterThanOrEqual(1);
      expect(manifest.storage!.credentialsChecksumSha256.length).toBe(64);

      const credItem = manifest.storage!.items.find((i) => i.objectType === 'CREDENTIAL_CARD');
      expect(credItem).toBeDefined();
      expect(credItem?.objectId).toBe(credentialId);
      expect(credItem?.checksumSha256.length).toBe(64);
    });

    it('TC-OPS-07-P-03: Verificación criptográfica confirma integridad y completitud del paquete (verifyBackup)', async () => {
      const backupPkg = await backupService.createFullBackup(adminAccountId, schoolId, {
        backupType: 'FULL',
        includeStorageObjects: true,
      });

      const verifyRes = await backupService.verifyBackup(
        adminAccountId,
        schoolId,
        backupPkg.manifest.backupId,
        backupPkg
      );

      expect(verifyRes.isValid).toBe(true);
      expect(verifyRes.isComplete).toBe(true);
      expect(verifyRes.manifestChecksumValid).toBe(true);
      expect(verifyRes.databaseIntegrity).toBe(true);
      expect(verifyRes.storageIntegrity).toBe(true);

      // Verificación en base de datos de cambio de estado a VERIFIED
      const backups = await backupService.listBackups(adminAccountId, schoolId);
      expect(backups[0].status).toBe('VERIFIED');
      expect(backups[0].verifiedAt).toBeDefined();
    });

    it('TC-OPS-07-P-04: Cifrado AES-256-GCM y separación a destino secundario independiente', async () => {
      const backupPkg = await backupService.createFullBackup(adminAccountId, schoolId, {
        backupType: 'FULL',
        encryptionKeyId: 'kms-key-hsm-prov-09',
        destinationTarget: 'ISOLATED_SECONDARY_STORAGE',
      });

      expect(backupPkg.manifest.encryption.algorithm).toBe('AES-GCM-256');
      expect(backupPkg.manifest.encryption.keyId).toBe('kms-key-hsm-prov-09');
      expect(backupPkg.manifest.encryption.iv.length).toBe(24); // 12 bytes en hex
      expect(backupPkg.manifest.encryption.authTag.length).toBe(32); // 16 bytes en hex

      expect(backupPkg.manifest.destination.target).toBe('ISOLATED_SECONDARY_STORAGE');
      expect(backupPkg.manifest.destination.path).toContain('s3-secondary-cold-storage');
      expect(backupPkg.manifest.destination.path).toContain(schoolId);
    });

    it('TC-OPS-07-P-05: Credencial de servicio de sistema invoca generación periódica de respaldo', async () => {
      const backupPkg = await backupService.createFullBackup('SYSTEM_SCHEDULER', schoolId, {
        backupType: 'FULL',
      });

      expect(backupPkg.manifest.isComplete).toBe(true);
      expect(backupPkg.manifest.backupId).toBeDefined();
    });
  });

  describe('TC-OPS-07-N: Escenarios negativos y de fallo obligatorio (RF-OPS-07)', () => {
    it('TC-OPS-07-N-01: Dump SQL sin objetos de almacenamiento no se declara copia completa (Invariante Negativo obligatorio)', async () => {
      // Un dump solo de base de datos relacional
      const dbOnlyBackup = await backupService.createFullBackup(adminAccountId, schoolId, {
        backupType: 'DATABASE_ONLY',
        includeStorageObjects: false,
      });

      // 1. Invariante obligatorio: isComplete debe ser FALSE
      expect(dbOnlyBackup.manifest.isComplete).toBe(false);
      expect(dbOnlyBackup.manifest.storage).toBeNull();

      // 2. Al verificar, se rechaza declarar copia completa
      const verifyRes = await backupService.verifyBackup(
        adminAccountId,
        schoolId,
        dbOnlyBackup.manifest.backupId,
        dbOnlyBackup
      );

      expect(verifyRes.isComplete).toBe(false);
      expect(verifyRes.isValid).toBe(false);
      expect(verifyRes.details).toContain('no se declara copia completa');
      expect(verifyRes.missingComponents).toContain('STORAGE_PHOTOS');
      expect(verifyRes.missingComponents).toContain('STORAGE_CREDENTIAL_CARDS');
    });

    it('TC-OPS-07-N-02: Intentar generar un backup de tipo FULL omitiendo explícitamente objetos de almacenamiento lanza ValidationError', async () => {
      await expect(
        backupService.createFullBackup(adminAccountId, schoolId, {
          backupType: 'FULL',
          includeStorageObjects: false, // Contradicción normativa
        })
      ).rejects.toThrow(ValidationError);
    });

    it('TC-OPS-07-N-03: Usuario docente (TEACHER) o apoderado (GUARDIAN) intentando generar o verificar respaldos es rechazado con ForbiddenError', async () => {
      await expect(
        backupService.createFullBackup(teacherAccountId, schoolId)
      ).rejects.toThrow(ForbiddenError);

      await expect(
        backupService.createFullBackup(guardianAccountId, schoolId)
      ).rejects.toThrow(ForbiddenError);

      await expect(
        backupService.listBackups(teacherAccountId, schoolId)
      ).rejects.toThrow(ForbiddenError);

      await expect(
        backupService.verifyBackup(teacherAccountId, schoolId, randomUUID())
      ).rejects.toThrow(ForbiddenError);
    });

    it('TC-OPS-07-N-04: Paquete con manifest adulterado o checksum no coincidente falla la verificación criptográfica', async () => {
      const backupPkg = await backupService.createFullBackup(adminAccountId, schoolId, {
        backupType: 'FULL',
      });

      // Adulterar maliciosamente un conteo en el manifest sin recalcular el checksum
      const tamperedManifest = {
        ...backupPkg.manifest,
        database: {
          ...backupPkg.manifest.database,
          rowCount: 999999, // Adulterado
        },
      };

      const verifyTampered = await backupService.verifyBackup(
        adminAccountId,
        schoolId,
        backupPkg.manifest.backupId,
        {
          ...backupPkg,
          manifest: tamperedManifest,
        }
      );

      expect(verifyTampered.isValid).toBe(false);
      expect(verifyTampered.manifestChecksumValid).toBe(false);
      expect(verifyTampered.details).toContain('checksums no coinciden');
    });

    it('TC-OPS-07-N-05: Consultar o verificar respaldo inexistente lanza NotFoundError', async () => {
      const nonExistentId = randomUUID();

      await expect(
        backupService.verifyBackup(adminAccountId, schoolId, nonExistentId)
      ).rejects.toThrow(NotFoundError);
    });
  });
});
