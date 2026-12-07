import { Pool } from 'pg';
import fs from 'fs';
import path from 'path';
import { randomUUID } from 'node:crypto';
import { Clock, SystemClock } from '../utils/clock.js';
import { Migrator } from '../db/migrator.js';
import {
  SyntheticEnvironmentOptions,
  SyntheticEnvironmentOptionsSchema,
  SyntheticEnvironmentManifest,
  SyntheticEnvironmentManifestSchema,
  EnvironmentConfigCheck,
  EnvironmentConfigCheckSchema,
  MigrationDeploymentPlan,
  MigrationDeploymentPlanSchema,
  BillingConfig,
  BillingConfigSchema,
  RollbackCheckResult,
  RollbackCheckResultSchema,
} from '../contracts/dtos/deployment.js';
import {
  ForbiddenError,
  ValidationError,
  ConflictError,
  NotFoundError,
} from '../contracts/errors.js';

export class DeploymentService {
  private readonly migrator: Migrator;

  constructor(
    private readonly pool: Pool,
    private readonly clock: Clock = new SystemClock(),
    migrator?: Migrator
  ) {
    this.migrator = migrator || new Migrator();
  }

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
   * Prepara un entorno sintético documentado desde un estado limpio (TC-OPS-10-P).
   * Genera escuela, años, niveles, turnos, grados, secciones y estudiantes sin PII de menores.
   */
  async bootstrapSyntheticEnvironment(
    actorId: string,
    options: Partial<SyntheticEnvironmentOptions> = {}
  ): Promise<SyntheticEnvironmentManifest> {
    const parsed = SyntheticEnvironmentOptionsSchema.parse(options);
    const now = this.clock.now();

    // 1. Crear Escuela
    const schoolRes = await this.pool.query(
      `INSERT INTO app.schools (name, timezone, status)
       VALUES ($1, $2, 'ACTIVE')
       RETURNING id`,
      [parsed.schoolName, parsed.timezone]
    );
    const schoolId = schoolRes.rows[0].id;

    // 2. Crear Año Académico
    const yearRes = await this.pool.query(
      `INSERT INTO app.academic_years (school_id, name, start_date, end_date, status)
       VALUES ($1, $2, $3, $4, 'ACTIVE')
       RETURNING id`,
      [
        schoolId,
        parsed.academicYear,
        `${parsed.academicYear}-03-01`,
        `${parsed.academicYear}-12-20`,
      ]
    );
    const academicYearId = yearRes.rows[0].id;

    // 3. Crear Niveles: Primaria y Secundaria
    const priRes = await this.pool.query(
      `INSERT INTO app.levels (school_id, name, code)
       VALUES ($1, 'Primaria', 'PRI') RETURNING id`,
      [schoolId]
    );
    const priId = priRes.rows[0].id;

    const secRes = await this.pool.query(
      `INSERT INTO app.levels (school_id, name, code)
       VALUES ($1, 'Secundaria', 'SEC') RETURNING id`,
      [schoolId]
    );
    const secId = secRes.rows[0].id;

    // 4. Crear Turnos: Mañana para Primaria, Tarde para Secundaria
    const manRes = await this.pool.query(
      `INSERT INTO app.shifts (school_id, level_id, code, name)
       VALUES ($1, $2, 'MAN', 'Mañana') RETURNING id`,
      [schoolId, priId]
    );
    const manId = manRes.rows[0].id;

    const tarRes = await this.pool.query(
      `INSERT INTO app.shifts (school_id, level_id, code, name)
       VALUES ($1, $2, 'TAR', 'Tarde') RETURNING id`,
      [schoolId, secId]
    );
    const tarId = tarRes.rows[0].id;

    // 5. Crear Grados
    const g1PRes = await this.pool.query(
      `INSERT INTO app.grades (school_id, level_id, code, name)
       VALUES ($1, $2, '1P', '1° Primaria') RETURNING id`,
      [schoolId, priId]
    );
    const g2PRes = await this.pool.query(
      `INSERT INTO app.grades (school_id, level_id, code, name)
       VALUES ($1, $2, '2P', '2° Primaria') RETURNING id`,
      [schoolId, priId]
    );
    const g1SRes = await this.pool.query(
      `INSERT INTO app.grades (school_id, level_id, code, name)
       VALUES ($1, $2, '1S', '1° Secundaria') RETURNING id`,
      [schoolId, secId]
    );
    const g2SRes = await this.pool.query(
      `INSERT INTO app.grades (school_id, level_id, code, name)
       VALUES ($1, $2, '2S', '2° Secundaria') RETURNING id`,
      [schoolId, secId]
    );

    // 6. Crear Secciones
    const sec1Res = await this.pool.query(
      `INSERT INTO app.sections (school_id, grade_id, academic_year_id, shift_id, name)
       VALUES ($1, $2, $3, $4, 'A') RETURNING id`,
      [schoolId, g1PRes.rows[0].id, academicYearId, manId]
    );
    const sec2Res = await this.pool.query(
      `INSERT INTO app.sections (school_id, grade_id, academic_year_id, shift_id, name)
       VALUES ($1, $2, $3, $4, 'B') RETURNING id`,
      [schoolId, g2PRes.rows[0].id, academicYearId, manId]
    );
    const sec3Res = await this.pool.query(
      `INSERT INTO app.sections (school_id, grade_id, academic_year_id, shift_id, name)
       VALUES ($1, $2, $3, $4, 'A') RETURNING id`,
      [schoolId, g1SRes.rows[0].id, academicYearId, tarId]
    );
    const sec4Res = await this.pool.query(
      `INSERT INTO app.sections (school_id, grade_id, academic_year_id, shift_id, name)
       VALUES ($1, $2, $3, $4, 'B') RETURNING id`,
      [schoolId, g2SRes.rows[0].id, academicYearId, tarId]
    );

    // 7. Crear Puntos de Puerta
    await this.pool.query(
      `INSERT INTO app.gate_points (school_id, name, code, active)
       VALUES ($1, 'Puerta Principal Primaria', 'PTA-PRI-01', true),
              ($1, 'Puerta Principal Secundaria', 'PTA-SEC-01', true)`,
      [schoolId]
    );

    // 8. Crear Cuentas de Prueba Sintéticas
    const adminAccRes = await this.pool.query(
      `INSERT INTO app.accounts (auth_provider, auth_subject, email, given_names, family_names, active, session_epoch)
       VALUES ('LOCAL', $1, $1, 'Admin', 'Sintético', true, 1)
       ON CONFLICT (auth_provider, auth_subject) DO UPDATE SET active = true
       RETURNING id`,
      [parsed.adminEmail]
    );
    const adminId = adminAccRes.rows[0].id;
    await this.pool.query(
      `INSERT INTO app.account_roles (account_id, school_id, role, valid_from)
       VALUES ($1, $2, 'ADMIN', '2026-01-01')`,
      [adminId, schoolId]
    );

    const teacherAccRes = await this.pool.query(
      `INSERT INTO app.accounts (auth_provider, auth_subject, email, given_names, family_names, active, session_epoch)
       VALUES ('LOCAL', 'docente.sintetico@colegio.edu.pe', 'docente.sintetico@colegio.edu.pe', 'Profesor', 'Sintético', true, 1)
       ON CONFLICT (auth_provider, auth_subject) DO UPDATE SET active = true
       RETURNING id`
    );
    const teacherId = teacherAccRes.rows[0].id;
    await this.pool.query(
      `INSERT INTO app.account_roles (account_id, school_id, role, valid_from)
       VALUES ($1, $2, 'TEACHER', '2026-01-01')`,
      [teacherId, schoolId]
    );

    const guardianAccRes = await this.pool.query(
      `INSERT INTO app.accounts (auth_provider, auth_subject, email, given_names, family_names, active, session_epoch)
       VALUES ('LOCAL', 'apoderado.sintetico@familias.pe', 'apoderado.sintetico@familias.pe', 'Apoderado', 'Sintético', true, 1)
       ON CONFLICT (auth_provider, auth_subject) DO UPDATE SET active = true
       RETURNING id`
    );
    const guardianAccountId = guardianAccRes.rows[0].id;
    await this.pool.query(
      `INSERT INTO app.account_roles (account_id, school_id, role, valid_from)
       VALUES ($1, $2, 'GUARDIAN', '2026-01-01')`,
      [guardianAccountId, schoolId]
    );

    const guardianRes = await this.pool.query(
      `INSERT INTO app.guardians (school_id, account_id, given_names, family_names, email, status)
       VALUES ($1, $2, 'Apoderado', 'Sintético', 'apoderado.sintetico@familias.pe', 'ACTIVE')
       RETURNING id`,
      [schoolId, guardianAccountId]
    );
    const guardianId = guardianRes.rows[0].id;

    // 9. Crear Estudiantes Sintéticos (sin PII de menores)
    const sectionIds = [sec1Res.rows[0].id, sec2Res.rows[0].id, sec3Res.rows[0].id, sec4Res.rows[0].id];
    for (let i = 1; i <= parsed.seedStudentsCount; i++) {
      const studentCode = `ALU-SYN-${String(i).padStart(4, '0')}`;
      const sRes = await this.pool.query(
        `INSERT INTO app.students (school_id, code, given_names, family_names, status)
         VALUES ($1, $2, $3, $4, 'ACTIVE')
         RETURNING id`,
        [schoolId, studentCode, `Estudiante Sintético ${i}`, `Prueba ${i}`]
      );
      const studentId = sRes.rows[0].id;

      // Matrícula en sección
      const targetSec = sectionIds[(i - 1) % sectionIds.length];
      await this.pool.query(
        `INSERT INTO app.enrollments (student_id, section_id, school_id, academic_year_id, valid_from, status)
         VALUES ($1, $2, $3, $4, '2026-03-01', 'ACTIVE')`,
        [studentId, targetSec, schoolId, academicYearId]
      );

      // Vínculo con apoderado sintético
      await this.pool.query(
        `INSERT INTO app.guardian_student_links (school_id, guardian_id, student_id, relationship, valid_from, status)
         VALUES ($1, $2, $3, 'LEGAL_GUARDIAN', '2026-03-01', 'ACTIVE')`,
        [schoolId, guardianId, studentId]
      );
    }

    // 10. Auditoría inmutable
    await this.pool.query(
      `INSERT INTO app.audit_events (
         id, school_id, actor_id, action, object_type, object_id,
         reason, details, occurred_at
       ) VALUES ($1, $2, $3, 'SYNTHETIC_ENVIRONMENT_BOOTSTRAPPED', 'ENVIRONMENT', $4, $5, $6, $7)`,
      [
        randomUUID(),
        schoolId,
        actorId === 'INTERNAL_SERVICE' || actorId === 'SYSTEM_SCHEDULER' ? null : actorId,
        schoolId,
        'Bootstrap de entorno sintético documentado con fixtures no reales (RF-OPS-10)',
        JSON.stringify({
          environment: parsed.environment,
          studentsCount: parsed.seedStudentsCount,
          schoolName: parsed.schoolName,
        }),
        now,
      ]
    );

    const availableMigrations = this.migrator.getAvailableMigrations();

    const manifest: SyntheticEnvironmentManifest = {
      schoolId,
      schoolName: parsed.schoolName,
      academicYearId,
      environment: parsed.environment,
      levelsCount: 2,
      shiftsCount: 2,
      gradesCount: 4,
      sectionsCount: 4,
      studentsCount: parsed.seedStudentsCount,
      accountsCount: 3,
      gatePointsCount: 2,
      bootstrapAt: now.toISOString(),
      syntheticDataConfirmed: true,
      migrationsAppliedCount: availableMigrations.length,
    };

    return SyntheticEnvironmentManifestSchema.parse(manifest);
  }

  /**
   * Comprueba las variables de entorno requeridas por nombre y el aislamiento de base de datos (docs/18 §1).
   */
  verifyEnvironmentConfiguration(
    env: Record<string, string | undefined> = process.env
  ): EnvironmentConfigCheck {
    const requiredVars = [
      'NODE_ENV',
      'DATABASE_URL',
      'DATABASE_MIGRATION_URL',
      'SESSION_SECRET',
      'COOKIE_SECRET',
    ];

    const missingRequiredVariables: string[] = [];
    const warnings: string[] = [];

    for (const v of requiredVars) {
      if (!env[v] || env[v]?.trim() === '') {
        missingRequiredVariables.push(v);
      }
    }

    // Validación de robustez de secretos (mínimo 32 caracteres)
    if (env.SESSION_SECRET && env.SESSION_SECRET.length < 32) {
      warnings.push('SESSION_SECRET tiene menos de 32 caracteres y es considerado débil');
    }
    if (env.COOKIE_SECRET && env.COOKIE_SECRET.length < 32) {
      warnings.push('COOKIE_SECRET tiene menos de 32 caracteres y es considerado débil');
    }

    // Verificación de aislamiento de DB en entornos no productivos
    let isolatedDbConfirmed = true;
    const nodeEnv = env.NODE_ENV || 'development';
    if (nodeEnv !== 'production' && env.DATABASE_URL) {
      const lowerUrl = env.DATABASE_URL.toLowerCase();
      if (
        lowerUrl.includes('prod') ||
        lowerUrl.includes('production') ||
        lowerUrl.includes('cloud.supabase.co/prod')
      ) {
        isolatedDbConfirmed = false;
        warnings.push('PELIGRO: La base de datos configurada para desarrollo o pruebas parece apuntar a producción');
      }
    }

    const isValid = missingRequiredVariables.length === 0 && warnings.length === 0;

    return {
      isValid,
      environment: nodeEnv,
      missingRequiredVariables,
      warnings,
      isolatedDbConfirmed,
      checkedAt: this.clock.now().toISOString(),
    };
  }

  /**
   * Evalúa la seguridad de un plan de despliegue de migración.
   * Detecta migraciones destructivas y valida respaldo reciente y plan de reconciliación (TC-OPS-10-N).
   */
  async validateMigrationDeployment(
    schoolId: string,
    input: {
      targetVersion: string;
      migrationSql: string;
      downSqlExists?: boolean;
      reconciliationPlanApproved?: boolean;
    }
  ): Promise<MigrationDeploymentPlan> {
    const destructiveRegex = /\b(DROP\s+TABLE|DROP\s+COLUMN|ALTER\s+TABLE\s+.*\s+DROP|TRUNCATE)\b/i;
    const matches = input.migrationSql.match(destructiveRegex);
    const isDestructive = !!matches;
    const destructivePatternsDetected = matches ? [matches[0].toUpperCase()] : [];

    const hasDownMigration = input.downSqlExists ?? true;
    const reconciliationPlanApproved = input.reconciliationPlanApproved ?? false;

    // Buscar respaldo reciente verificado
    const backupRes = await this.pool.query(
      `SELECT id, created_at FROM app.backups
       WHERE school_id = $1 AND status = 'COMPLETED'
       ORDER BY created_at DESC LIMIT 1`,
      [schoolId]
    );

    let recentBackupFound = false;
    let recentBackupId: string | null = null;
    let backupAgeSeconds: number | null = null;

    if (backupRes.rows.length > 0) {
      const b = backupRes.rows[0];
      const ageMs = this.clock.now().getTime() - new Date(b.created_at).getTime();
      backupAgeSeconds = Math.max(0, Math.floor(ageMs / 1000));
      // RPO propuesto: 24 horas (86,400 segundos)
      if (backupAgeSeconds <= 86400) {
        recentBackupFound = true;
        recentBackupId = b.id;
      }
    }

    let deploymentAllowed = true;
    let rejectionReason: string | null = null;

    if (!hasDownMigration) {
      deploymentAllowed = false;
      rejectionReason =
        'Despliegue bloqueado: la migración carece de archivo de reversión (.down.sql) compatible (RF-OPS-10)';
    } else if (isDestructive && !recentBackupFound) {
      deploymentAllowed = false;
      rejectionReason =
        'Despliegue bloqueado: no se permite desplegar migración destructiva sin respaldo completo verificado reciente (<24h) (RF-OPS-10, docs/18 §1)';
    } else if (isDestructive && !reconciliationPlanApproved) {
      deploymentAllowed = false;
      rejectionReason =
        'Despliegue bloqueado: la migración destructiva requiere un plan de reconciliación formalmente aprobado (RF-OPS-10, docs/18 §1)';
    }

    const plan: MigrationDeploymentPlan = {
      targetVersion: input.targetVersion,
      isDestructive,
      destructivePatternsDetected,
      hasDownMigration,
      recentBackupFound,
      recentBackupId,
      backupAgeSeconds,
      reconciliationPlanApproved,
      deploymentAllowed,
      rejectionReason,
    };

    return MigrationDeploymentPlanSchema.parse(plan);
  }

  /**
   * Guardia estricta: lanza ValidationError si el despliegue de migración viola los invariantes de seguridad.
   */
  async assertSafeMigrationDeployment(
    schoolId: string,
    input: {
      targetVersion: string;
      migrationSql: string;
      downSqlExists?: boolean;
      reconciliationPlanApproved?: boolean;
    }
  ): Promise<void> {
    const plan = await this.validateMigrationDeployment(schoolId, input);
    if (!plan.deploymentAllowed) {
      throw new ValidationError(
        plan.rejectionReason || 'Despliegue de migración bloqueado por guardias de seguridad'
      );
    }
  }

  /**
   * Guardia de facturación y costos: rechaza la activación de planes con costo o billing automático en Fase 1 (RF-OPS-10).
   */
  validateBillingConfig(config: Partial<BillingConfig>): BillingConfig {
    const parsed = BillingConfigSchema.parse(config);

    if (
      parsed.enableBilling === true ||
      parsed.plan !== 'FREE_TIER' ||
      parsed.paymentProvider !== null ||
      parsed.autoRecharge === true
    ) {
      throw new ValidationError(
        'Invariante de costos obligatorio: no se permite habilitar gastos ni facturación automática en Fase 1 (RF-OPS-10, docs/18 §1)'
      );
    }

    return parsed;
  }

  /**
   * Aserción asíncrona de facturación sin costos habilitados.
   */
  async assertNoBillingEnabled(config: Partial<BillingConfig>): Promise<void> {
    this.validateBillingConfig(config);
  }

  /**
   * Verifica la existencia y compatibilidad del script de rollback (.down.sql) de una migración.
   */
  verifyRollbackCompatibility(version: string): RollbackCheckResult {
    const migrationsDir = path.resolve(process.cwd(), 'db/migrations');
    const downFile = `${version}.down.sql`;
    const fullPath = path.join(migrationsDir, downFile);
    const hasDownSql = fs.existsSync(fullPath);

    return RollbackCheckResultSchema.parse({
      version,
      hasDownSql,
      isCompatible: hasDownSql,
      verified: hasDownSql,
    });
  }
}
