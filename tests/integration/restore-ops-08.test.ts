import { describe, it, expect, beforeEach } from 'vitest';
import { randomUUID, createHash } from 'node:crypto';
import { getAppPool } from '../../src/server/db/pool.js';
import { ControlledTestClock } from '../../src/server/utils/clock.js';
import { AuthService } from '../../src/server/auth/auth_service.js';
import { BackupService } from '../../src/server/operations/backup_service.js';
import { RestoreService } from '../../src/server/operations/restore_service.js';
import { NotificationDispatcher } from '../../src/server/operations/notification_dispatcher.js';
import {
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from '../../src/server/contracts/errors.js';

const pool = getAppPool();

describe('T-OPS-08: Restauración y reconciliación (RF-OPS-08, TC-OPS-08-P/N)', () => {
  let clock: ControlledTestClock;
  let authService: AuthService;
  let backupService: BackupService;
  let restoreService: RestoreService;

  let schoolId: string;
  let adminAccountId: string;
  let teacherAccountId: string;
  let guardianAccountId: string;
  let studentId: string;
  let guardianId: string;
  let credentialId: string;
  let fullBackupId: string;
  let fullBackupPkg: any;
  let oldInvitationEmail: string;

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
    restoreService = new RestoreService(pool, clock);

    // 1. Escuela base
    const schoolRes = await pool.query(
      `INSERT INTO app.schools (name, timezone, status)
       VALUES ('Colegio República del Perú - Rehearsal', 'America/Lima', 'ACTIVE')
       RETURNING id`
    );
    schoolId = schoolRes.rows[0].id;

    // 2. Cuentas con roles
    adminAccountId = await createAccount(
      `admin-${randomUUID().substring(0, 8)}@colegio.edu.pe`,
      'ADMIN',
      'Directora',
      'Nacional'
    );

    teacherAccountId = await createAccount(
      `docente-${randomUUID().substring(0, 8)}@colegio.edu.pe`,
      'TEACHER',
      'Profesor',
      'Física'
    );

    guardianAccountId = await createAccount(
      `apoderado-${randomUUID().substring(0, 8)}@familias.pe`,
      'GUARDIAN',
      'Manuel',
      'Quispe'
    );

    // 3. Estudiante
    const sRes = await pool.query(
      `INSERT INTO app.students (school_id, code, given_names, family_names, status)
       VALUES ($1, 'ALU-${randomUUID().substring(0, 6)}', 'Andrea', 'Quispe', 'ACTIVE')
       RETURNING id`,
      [schoolId]
    );
    studentId = sRes.rows[0].id;

    // 4. Vínculo familiar
    const gRes = await pool.query(
      `INSERT INTO app.guardians (school_id, account_id, given_names, family_names, status)
       VALUES ($1, $2, 'Manuel', 'Quispe', 'ACTIVE')
       RETURNING id`,
      [schoolId, guardianAccountId]
    );
    guardianId = gRes.rows[0].id;

    await pool.query(
      `INSERT INTO app.guardian_student_links (school_id, guardian_id, student_id, valid_from, status)
       VALUES ($1, $2, $3, '2026-01-01', 'ACTIVE')`,
      [schoolId, guardianId, studentId]
    );

    // 5. Artefacto: Foto de estudiante
    const fakePhotoBuffer = Buffer.from('FAKE_JPG_CONTENT_FOR_RESTORATION');
    const photoHash = createHash('sha256').update(fakePhotoBuffer).digest('hex');
    await pool.query(
      `INSERT INTO app.student_photos (school_id, student_id, file_hash, mime_type, byte_size, image_data, status)
       VALUES ($1, $2, $3, 'image/jpeg', $4, $5, 'ACTIVE')`,
      [schoolId, studentId, photoHash, fakePhotoBuffer.length, fakePhotoBuffer]
    );

    // 6. Artefacto: Credencial QR / Carnet
    const credRes = await pool.query(
      `INSERT INTO app.student_qr_credentials (school_id, student_id, token_hash, status, version)
       VALUES ($1, $2, $3, 'ACTIVE', 1)
       RETURNING id`,
      [schoolId, studentId, `hash-qr-${randomUUID()}`]
    );
    credentialId = credRes.rows[0].id;

    // 7. Asistencia de Puerta (Control 1)
    const levelRes = await pool.query(
      `INSERT INTO app.levels (school_id, name, code)
       VALUES ($1, 'Secundaria', 'SEC')
       RETURNING id`,
      [schoolId]
    );
    const levelId = levelRes.rows[0].id;

    const shiftRes = await pool.query(
      `INSERT INTO app.shifts (school_id, level_id, code, name)
       VALUES ($1, $2, 'TAR', 'Tarde')
       RETURNING id`,
      [schoolId, levelId]
    );
    const shiftId = shiftRes.rows[0].id;

    const gpRes = await pool.query(
      `INSERT INTO app.gate_points (school_id, name, code, active)
       VALUES ($1, 'Puerta Principal', 'PTA-PRIN', TRUE)
       RETURNING id`,
      [schoolId]
    );
    const gatePointId = gpRes.rows[0].id;

    const gdRes = await pool.query(
      `INSERT INTO app.gate_days (school_id, school_day, shift_id, state)
       VALUES ($1, '2026-10-15', $2, 'OPEN')
       RETURNING id`,
      [schoolId, shiftId]
    );
    const gateDayId = gdRes.rows[0].id;

    await pool.query(
      `INSERT INTO app.gate_entries (
         id, school_id, gate_day_id, gate_point_id, student_id, credential_id,
         observed_at, effective_arrival_at, time_source, punctuality, justification,
         method, actor_id, status, version, created_at, updated_at
       ) VALUES (
         $1, $2, $3, $4, $5, $6,
         '2026-10-15T08:05:00.000Z', '2026-10-15T08:05:00.000Z', 'SERVER_OBSERVED', 'ON_TIME', 'NONE',
         'QR', $7, 'ACTIVE', 1, NOW(), NOW()
       )`,
      [randomUUID(), schoolId, gateDayId, gatePointId, studentId, credentialId, teacherAccountId]
    );

    // 8. Sesión y Asistencia de Aula (Control 2)
    const yearRes = await pool.query(
      `INSERT INTO app.academic_years (school_id, name, start_date, end_date, status)
       VALUES ($1, '2026', '2026-03-01', '2026-12-20', 'ACTIVE')
       RETURNING id`,
      [schoolId]
    );
    const academicYearId = yearRes.rows[0].id;

    const gradeRes = await pool.query(
      `INSERT INTO app.grades (school_id, level_id, code, name)
       VALUES ($1, $2, '1G', '1° Grado')
       RETURNING id`,
      [schoolId, levelId]
    );
    const gradeId = gradeRes.rows[0].id;

    const secRes = await pool.query(
      `INSERT INTO app.sections (school_id, grade_id, academic_year_id, shift_id, name)
       VALUES ($1, $2, $3, $4, 'A')
       RETURNING id`,
      [schoolId, gradeId, academicYearId, shiftId]
    );
    const sectionId = secRes.rows[0].id;

    const sessRes = await pool.query(
      `INSERT INTO app.class_sessions (
         id, school_id, section_id, school_day, state, quality_status, version, owner_id,
         opened_by, opened_at, created_at, updated_at
       ) VALUES (
         $1, $2, $3, '2026-10-15', 'CLOSED', 'NORMAL', 1, $4,
         $4, '2026-10-15T07:45:00Z', NOW(), NOW()
       ) RETURNING id`,
      [randomUUID(), schoolId, sectionId, teacherAccountId]
    );
    const sessionId = sessRes.rows[0].id;

    await pool.query(
      `INSERT INTO app.class_results (school_id, session_id, student_id, school_day, presence, status)
       VALUES ($1, $2, $3, '2026-10-15', 'PRESENT', 'ACTIVE')`,
      [schoolId, sessionId, studentId]
    );

    // 9. Invitación antigua preexistente (para probar invalidación / rechazo de replay)
    oldInvitationEmail = `viejo-${randomUUID().substring(0, 8)}@familias.pe`;
    await pool.query(
      `INSERT INTO app.invitations (
         school_id, email, roles, token_hash, invited_by, expires_at, created_at
       ) VALUES ($1, $2, ARRAY['GUARDIAN'], $3, $4, '2026-10-20T00:00:00.000Z', $5)`,
      [schoolId, oldInvitationEmail, `inv-hash-${randomUUID()}`, adminAccountId, clock.now()]
    );

    // 10. Crear un respaldo completo cifrado verificado
    fullBackupPkg = await backupService.createFullBackup(adminAccountId, schoolId, {
      backupType: 'FULL',
      includeStorageObjects: true,
      encryptionKeyId: 'kms-key-school-prod-01',
    });
    fullBackupId = fullBackupPkg.manifest.backupId;
    await backupService.verifyBackup(adminAccountId, schoolId, fullBackupId, fullBackupPkg);
  });

  describe('Escenario positivo TC-OPS-08-P: Ensayo recupera ambos controles, vínculos y artefactos', () => {
    it('ejecuta exitosamente el ensayo de restauración aislada verificando puerta, aula, vínculos y artefactos', async () => {
      clock.advance(3600 * 1000); // 1 hora después del backup

      const result = await restoreService.executeRestoreRehearsal(adminAccountId, schoolId, {
        backupId: fullBackupId,
        targetEnvironment: 'ISOLATED_SANDBOX',
        externalDeliveriesDisabled: true,
        encryptionKeyId: 'kms-key-school-prod-01',
      });

      expect(result).toBeDefined();
      expect(result.status).toBe('COMPLETED');
      expect(result.externalDeliveriesDisabled).toBe(true);
      expect(result.targetEnvironment).toBe('ISOLATED_SANDBOX');

      // Verificación de ambos controles: puerta y aula (TC-OPS-08-P)
      expect(result.checks.bothAttendancesVerified).toBe(true);
      expect(result.counts.gateEntries).toBeGreaterThanOrEqual(1);
      expect(result.counts.classResults).toBeGreaterThanOrEqual(1);

      // Verificación de vínculos y artefactos (TC-OPS-08-P)
      expect(result.checks.linksVerified).toBe(true);
      expect(result.counts.guardianLinks).toBeGreaterThanOrEqual(1);
      expect(result.checks.artifactsVerified).toBe(true);
      expect(result.counts.photos).toBeGreaterThanOrEqual(1);
      expect(result.counts.credentials).toBeGreaterThanOrEqual(1);

      // Integridad criptográfica y sesiones
      expect(result.checks.manifestChecksumValid).toBe(true);
      expect(result.checks.databaseIntegrity).toBe(true);
      expect(result.checks.storageIntegrity).toBe(true);
      expect(result.checks.sessionsAndClosuresVerified).toBe(true);

      // Verificación de punto recuperado y persistencia en DB
      expect(result.recoveryPointAt).toBe(fullBackupPkg.manifest.createdAt);
      expect(new Date(result.restoredAt).getTime()).toBeGreaterThanOrEqual(
        new Date(result.recoveryPointAt).getTime()
      );

      const dbRow = await pool.query(
        `SELECT * FROM app.restore_rehearsals WHERE id = $1`,
        [result.rehearsalId]
      );
      expect(dbRow.rows.length).toBe(1);
      expect(dbRow.rows[0].status).toBe('COMPLETED');
      expect(dbRow.rows[0].external_deliveries_disabled).toBe(true);
      expect(dbRow.rows[0].both_attendances_verified).toBe(true);
      expect(dbRow.rows[0].artifacts_verified).toBe(true);

      // Registro en auditoría inmutable
      const auditRes = await pool.query(
        `SELECT * FROM app.audit_events WHERE action = 'RESTORE_REHEARSAL_COMPLETED' AND object_id = $1`,
        [result.rehearsalId]
      );
      expect(auditRes.rows.length).toBe(1);
    });
  });

  describe('Escenario negativo y fallos obligatorios TC-OPS-08-N', () => {
    it('falla con ValidationError si se intenta restaurar con envíos externos habilitados', async () => {
      await expect(
        restoreService.executeRestoreRehearsal(adminAccountId, schoolId, {
          backupId: fullBackupId,
          targetEnvironment: 'ISOLATED_SANDBOX',
          externalDeliveriesDisabled: false,
        })
      ).rejects.toThrow(ValidationError);
    });

    it('falla con ValidationError si se intenta restaurar directamente en PRODUCTION sin entorno aislado', async () => {
      await expect(
        restoreService.executeRestoreRehearsal(adminAccountId, schoolId, {
          backupId: fullBackupId,
          targetEnvironment: 'PRODUCTION',
          externalDeliveriesDisabled: true,
        })
      ).rejects.toThrow(ValidationError);
    });

    it('rechaza con ForbiddenError si un docente o apoderado intenta ejecutar el ensayo de restauración', async () => {
      await expect(
        restoreService.executeRestoreRehearsal(teacherAccountId, schoolId, {
          backupId: fullBackupId,
          targetEnvironment: 'ISOLATED_SANDBOX',
          externalDeliveriesDisabled: true,
        })
      ).rejects.toThrow(ForbiddenError);

      await expect(
        restoreService.executeRestoreRehearsal(guardianAccountId, schoolId, {
          backupId: fullBackupId,
          targetEnvironment: 'ISOLATED_SANDBOX',
          externalDeliveriesDisabled: true,
        })
      ).rejects.toThrow(ForbiddenError);
    });

    it('invalida invitaciones antiguas preexistentes para prevenir replay tras restore (TC-OPS-08-N)', async () => {
      const result = await restoreService.executeRestoreRehearsal(adminAccountId, schoolId, {
        backupId: fullBackupId,
        targetEnvironment: 'ISOLATED_SANDBOX',
        externalDeliveriesDisabled: true,
      });

      expect(result.counts.invitationsDeactivated).toBeGreaterThanOrEqual(1);

      // Comprobar que la invitación antigua ya no está activa ni puede ser consumida
      const invRes = await pool.query(
        `SELECT expires_at, consumed_at FROM app.invitations WHERE email = $1`,
        [oldInvitationEmail]
      );
      expect(invRes.rows.length).toBe(1);
      expect(invRes.rows[0].consumed_at).not.toBeNull();
    });

    it('garantiza que replay tras restore no despacha asistencia a red externa (0 llamadas, DISABLED o REJECTED)', async () => {
      const rehearsalResult = await restoreService.executeRestoreRehearsal(adminAccountId, schoolId, {
        backupId: fullBackupId,
        targetEnvironment: 'ISOLATED_SANDBOX',
        externalDeliveriesDisabled: true,
      });

      const dispatcher = new NotificationDispatcher({ phase: 1 }, [], clock);

      // Intento de replay de evento histórico de asistencia con fecha anterior al punto restaurado
      const sendResult = await restoreService.preventReplayAfterRestore(
        dispatcher,
        rehearsalResult.recoveryPointAt,
        {
          eventId: randomUUID(),
          eventType: 'GateEntryConfirmed.v1',
          schoolId,
          occurredAt: rehearsalResult.recoveryPointAt,
          aggregateType: 'GATE_ENTRY',
          aggregateId: randomUUID(),
        },
        {
          recipientId: guardianAccountId,
          role: 'GUARDIAN',
        },
        'SMS',
        'idempotency-key-replay-01'
      );

      // Cero llamadas a red externa
      expect(dispatcher.getNetworkCallCount()).toBe(0);
      expect(['DISABLED_IN_PHASE1', 'REJECTED']).toContain(sendResult.status);
    });

    it('falla con ValidationError si el respaldo tiene manifest o clave de descifrado incorrecta', async () => {
      await expect(
        restoreService.executeRestoreRehearsal(adminAccountId, schoolId, {
          backupId: fullBackupId,
          targetEnvironment: 'ISOLATED_SANDBOX',
          externalDeliveriesDisabled: true,
          encryptionKeyId: 'wrong-encryption-key-id',
        })
      ).rejects.toThrow(ValidationError);
    });
  });
});
