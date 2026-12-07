import { describe, it, expect, beforeEach } from 'vitest';
import { randomUUID } from 'node:crypto';
import { getAppPool } from '../../src/server/db/pool.js';
import { ControlledTestClock } from '../../src/server/utils/clock.js';
import { AuthService } from '../../src/server/auth/auth_service.js';
import { DeploymentService } from '../../src/server/operations/deployment_service.js';
import { BackupService } from '../../src/server/operations/backup_service.js';
import {
  ForbiddenError,
  ValidationError,
  ConflictError,
} from '../../src/server/contracts/errors.js';

const pool = getAppPool();

describe('T-OPS-10: Despliegue reproducible y guardias de entorno (RF-OPS-10, TC-OPS-10-P/N)', () => {
  let clock: ControlledTestClock;
  let authService: AuthService;
  let backupService: BackupService;
  let deploymentService: DeploymentService;

  let schoolId: string;
  let adminAccountId: string;
  let cachedPasswordHash: string | null = null;

  async function createAccount(
    email: string,
    role: string,
    gNames: string,
    fNames: string
  ): Promise<string> {
    if (!cachedPasswordHash) {
      cachedPasswordHash = authService.hashPassword('Pass1234!');
    }
    const passwordHash = cachedPasswordHash;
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
    clock = new ControlledTestClock(new Date('2026-10-15T08:00:00.000Z'));
    authService = new AuthService(pool, clock);
    backupService = new BackupService(pool, clock);
    deploymentService = new DeploymentService(pool, clock);

    // Escuela base
    const schoolRes = await pool.query(
      `INSERT INTO app.schools (name, timezone, status)
       VALUES ('Colegio República del Perú - Deploy Test', 'America/Lima', 'ACTIVE')
       RETURNING id`
    );
    schoolId = schoolRes.rows[0].id;

    adminAccountId = await createAccount(
      `admin-ops10-${randomUUID().substring(0, 8)}@colegio.edu.pe`,
      'ADMIN',
      'Administrador',
      'Infraestructura'
    );
  });

  describe('Escenario positivo TC-OPS-10-P: Preparación de entorno sintético documentado', () => {
    it('TC-OPS-10-P-01: Desde repositorio limpio se prepara entorno sintético documentado completo', async () => {
      const manifest = await deploymentService.bootstrapSyntheticEnvironment(adminAccountId, {
        environment: 'SANDBOX',
        schoolName: `Colegio Piloto Sintético - ${randomUUID().substring(0, 6)}`,
        seedStudentsCount: 15,
      });

      expect(manifest).toBeDefined();
      expect(manifest.schoolId).toBeDefined();
      expect(manifest.syntheticDataConfirmed).toBe(true);
      expect(manifest.levelsCount).toBeGreaterThanOrEqual(2); // Primaria y Secundaria
      expect(manifest.shiftsCount).toBeGreaterThanOrEqual(2); // Mañana y Tarde
      expect(manifest.gradesCount).toBeGreaterThanOrEqual(2);
      expect(manifest.sectionsCount).toBeGreaterThanOrEqual(2);
      expect(manifest.studentsCount).toBe(15);
      expect(manifest.accountsCount).toBeGreaterThanOrEqual(3); // Admin, Teacher, Guardian
      expect(manifest.gatePointsCount).toBeGreaterThanOrEqual(2);

      // Verificación inmutable en base de datos
      const studentsRes = await pool.query(
        `SELECT code, given_names FROM app.students WHERE school_id = $1`,
        [manifest.schoolId]
      );
      expect(studentsRes.rows.length).toBe(15);
      for (const st of studentsRes.rows) {
        expect(st.code).toContain('ALU-SYN-');
      }
    });

    it('TC-OPS-10-P-02: Garantiza que los fixtures sintéticos no contienen datos de menores reales', async () => {
      const manifest = await deploymentService.bootstrapSyntheticEnvironment(adminAccountId, {
        environment: 'DEVELOPMENT',
        seedStudentsCount: 10,
      });

      const students = await pool.query(
        `SELECT given_names, family_names, code FROM app.students WHERE school_id = $1`,
        [manifest.schoolId]
      );

      for (const s of students.rows) {
        expect(s.given_names).toMatch(/^Estudiante Sintético/);
        expect(s.code).toMatch(/^ALU-SYN-\d+/);
      }
    });

    it('TC-OPS-10-P-03: verifyEnvironmentConfiguration valida variables requeridas y aislamiento de base de datos', async () => {
      const check = deploymentService.verifyEnvironmentConfiguration({
        NODE_ENV: 'test',
        DATABASE_URL: 'postgresql://asistencia_app:app_pass_local_dev@127.0.0.1:5432/asistencia_escolar_v3',
        DATABASE_MIGRATION_URL: 'postgresql://asistencia_migrator:migrator_pass_local_dev@127.0.0.1:5432/asistencia_escolar_v3',
        SESSION_SECRET: 'dev_session_secret_change_in_production_min_32_chars',
        COOKIE_SECRET: 'dev_cookie_secret_change_in_production_min_32_chars',
      });

      expect(check.isValid).toBe(true);
      expect(check.missingRequiredVariables).toHaveLength(0);
      expect(check.isolatedDbConfirmed).toBe(true);
    });

    it('TC-OPS-10-P-04: Migración no destructiva con archivo .down.sql es autorizada para despliegue', async () => {
      const plan = await deploymentService.validateMigrationDeployment(schoolId, {
        targetVersion: '042_add_synthetic_demo_column',
        migrationSql: 'ALTER TABLE app.schools ADD COLUMN IF NOT EXISTS synthetic_demo_flag BOOLEAN DEFAULT false;',
        downSqlExists: true,
        reconciliationPlanApproved: false,
      });

      expect(plan.isDestructive).toBe(false);
      expect(plan.hasDownMigration).toBe(true);
      expect(plan.deploymentAllowed).toBe(true);
      expect(plan.rejectionReason).toBeNull();
    });

    it('TC-OPS-10-P-05: verifyRollbackCompatibility confirma scripts de rollback compatibles', async () => {
      const rollback = deploymentService.verifyRollbackCompatibility('041_restore_rehearsals_schema');

      expect(rollback.hasDownSql).toBe(true);
      expect(rollback.isCompatible).toBe(true);
      expect(rollback.verified).toBe(true);
    });
  });

  describe('Escenario negativo y fallos obligatorios TC-OPS-10-N', () => {
    it('TC-OPS-10-N-01: Migración destructiva sin respaldo verificado reciente (<24h) es rechazada (Invariante Negativo obligatorio)', async () => {
      // Intentar desplegar migración con DROP TABLE sin haber creado respaldo previo
      const plan = await deploymentService.validateMigrationDeployment(schoolId, {
        targetVersion: '099_destructive_drop_table',
        migrationSql: 'DROP TABLE app.gate_entries CASCADE;',
        downSqlExists: true,
        reconciliationPlanApproved: false,
      });

      expect(plan.isDestructive).toBe(true);
      expect(plan.destructivePatternsDetected).toContain('DROP TABLE');
      expect(plan.deploymentAllowed).toBe(false);
      expect(plan.rejectionReason).toContain('sin respaldo completo verificado reciente');

      // Ejecutar la aserción estricta que lanza excepción
      await expect(
        deploymentService.assertSafeMigrationDeployment(schoolId, {
          targetVersion: '099_destructive_drop_table',
          migrationSql: 'DROP TABLE app.gate_entries CASCADE;',
          downSqlExists: true,
          reconciliationPlanApproved: false,
        })
      ).rejects.toThrow(ValidationError);
    });

    it('TC-OPS-10-N-02: Migración destructiva con respaldo pero sin plan de reconciliación aprobado es rechazada', async () => {
      // 1. Crear respaldo válido
      await backupService.createFullBackup(adminAccountId, schoolId, {
        backupType: 'FULL',
        includeStorageObjects: true,
      });

      // 2. Evaluar migración destructiva sin plan de reconciliación aprobado
      const plan = await deploymentService.validateMigrationDeployment(schoolId, {
        targetVersion: '099_destructive_drop_column',
        migrationSql: 'ALTER TABLE app.students DROP COLUMN family_names;',
        downSqlExists: true,
        reconciliationPlanApproved: false, // NO aprobado
      });

      expect(plan.isDestructive).toBe(true);
      expect(plan.recentBackupFound).toBe(true);
      expect(plan.reconciliationPlanApproved).toBe(false);
      expect(plan.deploymentAllowed).toBe(false);
      expect(plan.rejectionReason).toContain('plan de reconciliación');

      await expect(
        deploymentService.assertSafeMigrationDeployment(schoolId, {
          targetVersion: '099_destructive_drop_column',
          migrationSql: 'ALTER TABLE app.students DROP COLUMN family_names;',
          downSqlExists: true,
          reconciliationPlanApproved: false,
        })
      ).rejects.toThrow(ValidationError);
    });

    it('TC-OPS-10-N-03: Intentar habilitar facturación o billing automático en Fase 1 es rechazado (Invariante Negativo obligatorio)', async () => {
      // Rechazar activación de gastos
      expect(() => {
        deploymentService.validateBillingConfig({
          enableBilling: true,
          plan: 'PAID_PRO',
          autoRecharge: true,
          paymentProvider: 'STRIPE',
        });
      }).toThrow(ValidationError);

      // Aserción asíncrona
      await expect(
        deploymentService.assertNoBillingEnabled({
          enableBilling: true,
          plan: 'PAID_PRO',
        })
      ).rejects.toThrow(ValidationError);
    });

    it('TC-OPS-10-N-04: Migración sin archivo .down.sql correspondiente es bloqueada', async () => {
      const plan = await deploymentService.validateMigrationDeployment(schoolId, {
        targetVersion: '043_migration_without_rollback',
        migrationSql: 'ALTER TABLE app.schools ADD COLUMN notes TEXT;',
        downSqlExists: false, // falta script down
        reconciliationPlanApproved: false,
      });

      expect(plan.hasDownMigration).toBe(false);
      expect(plan.deploymentAllowed).toBe(false);
      expect(plan.rejectionReason).toContain('archivo de reversión (.down.sql)');
    });

    it('TC-OPS-10-N-05: verifyEnvironmentConfiguration detecta secretos débiles (<32 chars) y variables faltantes', async () => {
      const check = deploymentService.verifyEnvironmentConfiguration({
        NODE_ENV: 'production',
        // Faltan DATABASE_URL y DATABASE_MIGRATION_URL
        SESSION_SECRET: 'short_secret', // secreto débil (< 32 caracteres)
        COOKIE_SECRET: 'dev_cookie_secret_change_in_production_min_32_chars',
      });

      expect(check.isValid).toBe(false);
      expect(check.missingRequiredVariables).toContain('DATABASE_URL');
      expect(check.missingRequiredVariables).toContain('DATABASE_MIGRATION_URL');
      expect(check.warnings.some((w) => w.includes('SESSION_SECRET'))).toBe(true);
    });
  });
});
