import { describe, it, expect, beforeEach } from 'vitest';
import { randomUUID } from 'node:crypto';
import { getAppPool } from '../../src/server/db/pool.js';
import { ControlledTestClock } from '../../src/server/utils/clock.js';
import { AuthService } from '../../src/server/auth/auth_service.js';
import { HandoverService } from '../../src/server/operations/handover_service.js';
import {
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from '../../src/server/contracts/errors.js';
import {
  HandoverDeliveryInput,
  PilotWalkthroughCheckInput,
} from '../../src/server/contracts/dtos/handover.js';

const pool = getAppPool();

describe('T-OPS-11: Manuales, capacitación y transferencia (RF-OPS-11, TC-OPS-11-P/N)', () => {
  let clock: ControlledTestClock;
  let authService: AuthService;
  let handoverService: HandoverService;

  let schoolId: string;
  let adminAccountId: string;
  let teacherAccountId: string;
  let guardianAccountId: string;
  let gateOperatorAccountId: string;

  let educationalStageId: string;
  let gradeId: string;
  let sectionId: string;
  let academicYearId: string;
  let studentId: string;
  let guardianId: string;
  let gatePointId: string;
  let shiftId: string;
  let verifiedRehearsalId: string;

  let cachedPasswordHash: string | null = null;
  async function createAccount(
    email: string,
    role: string,
    givenNames: string,
    familyNames: string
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
      [email, givenNames, familyNames, passwordHash]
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
    handoverService = new HandoverService(pool, clock);

    // 1. Escuela base
    const schoolRes = await pool.query(
      `INSERT INTO app.schools (name, timezone, status)
       VALUES ('Colegio República del Perú - Handover', 'America/Lima', 'ACTIVE')
       RETURNING id`
    );
    schoolId = schoolRes.rows[0].id;

    // 2. Cuentas con roles nominales
    adminAccountId = await createAccount(
      `admin-ops11-${randomUUID().substring(0, 8)}@colegio.edu.pe`,
      'ADMIN',
      'Director',
      'Institucional'
    );

    teacherAccountId = await createAccount(
      `docente-ops11-${randomUUID().substring(0, 8)}@colegio.edu.pe`,
      'TEACHER',
      'Profesor',
      'Primaria'
    );

    guardianAccountId = await createAccount(
      `apoderado-ops11-${randomUUID().substring(0, 8)}@familias.pe`,
      'GUARDIAN',
      'Carlos',
      'Pérez'
    );

    gateOperatorAccountId = await createAccount(
      `operador-ops11-${randomUUID().substring(0, 8)}@colegio.edu.pe`,
      'CONTROL_STAFF',
      'Operador',
      'Puerta 1'
    );

    // 3. Estructura escolar: Nivel, Turno, Grado, Sección, Año lectivo
    const levelRes = await pool.query(
      `INSERT INTO app.levels (school_id, name, code)
       VALUES ($1, 'Primaria', 'PRI')
       RETURNING id`,
      [schoolId]
    );
    const levelId = levelRes.rows[0].id;

    const shiftRes = await pool.query(
      `INSERT INTO app.shifts (school_id, level_id, code, name)
       VALUES ($1, $2, 'MAN', 'Mañana')
       RETURNING id`,
      [schoolId, levelId]
    );
    shiftId = shiftRes.rows[0].id;

    const ayRes = await pool.query(
      `INSERT INTO app.academic_years (school_id, name, start_date, end_date, status)
       VALUES ($1, 'Año Lectivo 2026', '2026-03-01', '2026-12-20', 'ACTIVE')
       RETURNING id`,
      [schoolId]
    );
    academicYearId = ayRes.rows[0].id;

    const gradeRes = await pool.query(
      `INSERT INTO app.grades (school_id, level_id, code, name)
       VALUES ($1, $2, '1PRI', '1° Grado')
       RETURNING id`,
      [schoolId, levelId]
    );
    gradeId = gradeRes.rows[0].id;

    const sectionRes = await pool.query(
      `INSERT INTO app.sections (school_id, academic_year_id, grade_id, shift_id, name)
       VALUES ($1, $2, $3, $4, 'Sección A')
       RETURNING id`,
      [schoolId, academicYearId, gradeId, shiftId]
    );
    sectionId = sectionRes.rows[0].id;

    // 4. Punto de Puerta
    const gpRes = await pool.query(
      `INSERT INTO app.gate_points (school_id, name, code, active)
       VALUES ($1, 'Puerta Principal', 'PTA-PRIN', TRUE)
       RETURNING id`,
      [schoolId]
    );
    gatePointId = gpRes.rows[0].id;

    // 5. Estudiante y Vínculo de Apoderado
    const studentRes = await pool.query(
      `INSERT INTO app.students (school_id, code, given_names, family_names, status)
       VALUES ($1, 'ALU-${randomUUID().substring(0, 6)}', 'Lucas', 'Pérez', 'ACTIVE')
       RETURNING id`,
      [schoolId]
    );
    studentId = studentRes.rows[0].id;

    const guardianRes = await pool.query(
      `INSERT INTO app.guardians (school_id, account_id, given_names, family_names, email, status)
       VALUES ($1, $2, 'Carlos', 'Pérez', 'apoderado@familias.pe', 'ACTIVE')
       RETURNING id`,
      [schoolId, guardianAccountId]
    );
    guardianId = guardianRes.rows[0].id;

    await pool.query(
      `INSERT INTO app.guardian_student_links (school_id, guardian_id, student_id, relationship, is_primary_contact, status, valid_from)
       VALUES ($1, $2, $3, 'LEGAL_GUARDIAN', TRUE, 'ACTIVE', '2026-01-01')`,
      [schoolId, guardianId, studentId]
    );

    // 6. Ensayo de Restauración exitoso en app.restore_rehearsals
    const backupRes = await pool.query(
      `INSERT INTO app.backups (
         school_id, actor_id, backup_type, is_complete, status, destination_target,
         destination_path, encryption_algorithm, manifest, manifest_checksum, size_bytes, verified_at
       ) VALUES (
         $1, $2, 'FULL', true, 'VERIFIED', 'ISOLATED_SECONDARY_STORAGE',
         's3://secondary-isolated/backup.tar.gz', 'AES-GCM-256',
         '{"version": 1}'::jsonb,
         'sha256-dummy-rehearsal', 1024, NOW()
       ) RETURNING id`,
      [schoolId, adminAccountId]
    );
    const backupId = backupRes.rows[0].id;

    const rehearsalRes = await pool.query(
      `INSERT INTO app.restore_rehearsals (
         school_id, backup_id, actor_id, target_environment, status,
         external_deliveries_disabled, recovery_point_at, restored_at,
         manifest_checksum_valid, database_integrity, storage_integrity,
         both_attendances_verified, links_verified, artifacts_verified,
         sessions_and_closures_verified, invitations_deactivated_count,
         reconciliation_summary
       ) VALUES (
         $1, $2, $3, 'ISOLATED_SANDBOX', 'COMPLETED',
         true, NOW() - interval '1 hour', NOW(),
         true, true, true,
         true, true, true,
         true, 0,
         '{"status": "REHEARSAL_VERIFIED_SUCCESSFUL"}'::jsonb
       ) RETURNING id`,
      [schoolId, backupId, adminAccountId]
    );
    verifiedRehearsalId = rehearsalRes.rows[0].id;
  });

  describe('Catálogos de Guías por Rol y Runbooks Institucionales (RF-OPS-11, docs/18 §5–§6)', () => {
    it('proporciona guías completas para OPERADOR, DOCENTE, APODERADO y ADMIN con reglas de privacidad sin PII', () => {
      const catalog = handoverService.getRoleGuides();
      expect(catalog.guides).toHaveLength(4);

      const roles = catalog.guides.map((g) => g.role);
      expect(roles).toContain('GATE_OPERATOR');
      expect(roles).toContain('TEACHER');
      expect(roles).toContain('GUARDIAN');
      expect(roles).toContain('ADMIN');

      for (const guide of catalog.guides) {
        expect(guide.title.length).toBeGreaterThan(5);
        expect(guide.summary.length).toBeGreaterThan(10);
        expect(guide.prerequisites.length).toBeGreaterThanOrEqual(2);
        expect(guide.walkthroughSteps.length).toBeGreaterThanOrEqual(3);
        expect(guide.contingencySteps.length).toBeGreaterThanOrEqual(2);
        expect(guide.securityAndPrivacyRules.length).toBeGreaterThanOrEqual(2);
      }

      // Regla de privacidad crítica: sin PII de menores en capturas ni galerías
      const gateGuide = catalog.guides.find((g) => g.role === 'GATE_OPERATOR')!;
      expect(gateGuide.securityAndPrivacyRules.some((r) => r.includes('PII'))).toBe(true);

      // Regla de contingencia en puerta: no acumular colas locales sin confirmar
      expect(gateGuide.contingencySteps.some((c) => c.includes('No confirmado') || c.includes('colas locales'))).toBe(true);

      // Regla de contingencia en aula: no faltas automáticas por job
      const teacherGuide = catalog.guides.find((g) => g.role === 'TEACHER')!;
      expect(teacherGuide.contingencySteps.some((c) => c.includes('faltas automáticas'))).toBe(true);
    });

    it('proporciona los 8 runbooks institucionales requeridos por docs/18 §5', () => {
      const catalog = handoverService.getRunbooks();
      expect(catalog.runbooks).toHaveLength(8);

      const expectedCodes = [
        'INTERNET_OUTAGE',
        'DATABASE_UNAVAILABLE',
        'TEACHER_SESSION_ABANDONED',
        'QR_LOST',
        'ACCOUNT_COMPROMISED',
        'GATE_CLOSURE_DELAYED',
        'FAULTY_DEPLOYMENT',
        'QUOTA_EXHAUSTED',
      ];

      for (const code of expectedCodes) {
        const rb = catalog.runbooks.find((r) => r.incidentCode === code);
        expect(rb).toBeDefined();
        expect(rb!.incidentName.length).toBeGreaterThan(5);
        expect(rb!.initialResponse.length).toBeGreaterThan(10);
        expect(rb!.verifiableRecovery.length).toBeGreaterThan(10);
        expect(rb!.responsibleRole.length).toBeGreaterThan(2);
      }
    });
  });

  describe('Aceptación Positiva: Verificación de Recorridos de Piloto (TC-OPS-11-P)', () => {
    it('valida exitosamente que operadores, tutores y familias completaron sus recorridos del piloto', async () => {
      // 1. Simular recorrido de puerta: Registrar jornada de puerta e ingreso confirmado
      const gdRes = await pool.query(
        `INSERT INTO app.gate_days (school_id, school_day, shift_id, state)
         VALUES ($1, '2026-10-15', $2, 'OPEN')
         RETURNING id`,
        [schoolId, shiftId]
      );
      const gateDayId = gdRes.rows[0].id;

      await pool.query(
        `INSERT INTO app.gate_entries (
           school_id, gate_day_id, gate_point_id, student_id, observed_at,
           effective_arrival_at, time_source, punctuality, justification,
           method, actor_id, status, version
         ) VALUES (
           $1, $2, $3, $4, NOW(),
           NOW(), 'SERVER_OBSERVED', 'ON_TIME', 'NONE',
           'QR', $5, 'ACTIVE', 1
         )`,
        [schoolId, gateDayId, gatePointId, studentId, gateOperatorAccountId]
      );

      const schedRes = await pool.query(
        `INSERT INTO app.schedules (
           school_id, context, scope_type, scope_id, effective_from,
           open_time, late_from, close_time, punctuality_mode, status
         ) VALUES (
           $1, 'CLASS', 'SECTION', $2, '2026-03-01',
           '08:00', '08:15', '13:00', 'ROLL_CALL', 'ACTIVE'
         ) RETURNING id`,
        [schoolId, sectionId]
      );
      const scheduleId = schedRes.rows[0].id;

      await pool.query(
        `INSERT INTO app.class_sessions (
           school_id, section_id, school_day, state, quality_status,
           owner_id, opened_by, opened_at, schedule_version_id
         ) VALUES (
           $1, $2, '2026-10-15', 'OPEN', 'NORMAL',
           $3, $3, NOW(), $4
         )`,
        [schoolId, sectionId, teacherAccountId, scheduleId]
      );

      // 3. Ejecutar verificación de recorridos de piloto
      const input: PilotWalkthroughCheckInput = {
        schoolId,
        gateOperatorAccountId,
        teacherAccountId,
        guardianAccountId,
        studentId,
        sectionId,
        gatePointId,
        academicYearId,
      };

      const result = await handoverService.verifyPilotWalkthroughs(input, adminAccountId);

      expect(result.gateWalkthroughCompleted).toBe(true);
      expect(result.classroomWalkthroughCompleted).toBe(true);
      expect(result.guardianWalkthroughCompleted).toBe(true);
      expect(result.allRolesCompleted).toBe(true);
      expect(result.details.gate).toContain('confirmados');
      expect(result.details.classroom).toContain('sesiones diarias gestionadas');
      expect(result.details.guardian).toContain('vínculo verificado');
    });
  });

  describe('Aceptación Positiva: Asiento de Acta de Entrega y Transferencia Institucional (TC-OPS-11-P)', () => {
    it('asienta el acta formal de entrega con responsables nominales, recuperación probada y runbooks aprobados', async () => {
      // Registrar al menos un ingreso y una sesión para constatar el piloto en el acta
      const gdRes = await pool.query(
        `INSERT INTO app.gate_days (school_id, school_day, shift_id, state)
         VALUES ($1, '2026-10-15', $2, 'OPEN')
         RETURNING id`,
        [schoolId, shiftId]
      );
      const gateDayId = gdRes.rows[0].id;

      await pool.query(
        `INSERT INTO app.gate_entries (
           school_id, gate_day_id, gate_point_id, student_id, observed_at,
           effective_arrival_at, time_source, punctuality, justification,
           method, actor_id, status, version
         ) VALUES (
           $1, $2, $3, $4, NOW(),
           NOW(), 'SERVER_OBSERVED', 'ON_TIME', 'NONE',
           'QR', $5, 'ACTIVE', 1
         )`,
        [schoolId, gateDayId, gatePointId, studentId, gateOperatorAccountId]
      );

      const schedRes = await pool.query(
        `INSERT INTO app.schedules (
           school_id, context, scope_type, scope_id, effective_from,
           open_time, late_from, close_time, punctuality_mode, status
         ) VALUES (
           $1, 'CLASS', 'SECTION', $2, '2026-03-01',
           '08:00', '08:15', '13:00', 'ROLL_CALL', 'ACTIVE'
         ) RETURNING id`,
        [schoolId, sectionId]
      );
      const scheduleId = schedRes.rows[0].id;

      await pool.query(
        `INSERT INTO app.class_sessions (
           school_id, section_id, school_day, state, quality_status,
           owner_id, opened_by, opened_at, schedule_version_id
         ) VALUES (
           $1, $2, '2026-10-15', 'CLOSED', 'NORMAL',
           $3, $3, NOW(), $4
         )`,
        [schoolId, sectionId, teacherAccountId, scheduleId]
      );

      const standardRunbooks = handoverService.getRunbooks().runbooks.map((r) => r.incidentCode);

      const input: HandoverDeliveryInput = {
        schoolId,
        supportLead: {
          name: 'Ing. Walter Benavides',
          role: 'Jefe de Soporte Técnico Institucional',
          email: 'wbenavides@colegio.edu.pe',
          phone: '+51987654321',
        },
        dataProtectionOfficer: {
          name: 'Dra. María Elena Ramos',
          role: 'Oficial de Protección de Datos Personales',
          email: 'dpo@colegio.edu.pe',
          accreditation: 'Resolución Directoral RD-2026-042-MINEDU',
        },
        repositoryUrl: 'https://github.com/institucion-educativa/asistencia-escolar-v3',
        infrastructureProviders: {
          database: 'PostgreSQL Institucional Cloud',
          hosting: 'Infraestructura Cloud Institucional',
          storage: 'S3 Secondary Dedicated Storage',
        },
        noPersonalAccountDependencyConfirmed: true,
        verifiedRestoreRehearsalId: verifiedRehearsalId,
        approvedGuides: ['GATE_OPERATOR', 'TEACHER', 'GUARDIAN', 'ADMIN'],
        approvedRunbooks: standardRunbooks,
        acceptedByInstitution: true,
        handoverNotes: 'Acta de entrega conforme con piloto completado y ensayo de recuperación verificado.',
      };

      const record = await handoverService.executeHandoverDelivery(input, adminAccountId);

      expect(record.id).toBeDefined();
      expect(record.schoolId).toBe(schoolId);
      expect(record.supportLead.name).toBe('Ing. Walter Benavides');
      expect(record.dataProtectionOfficer.name).toBe('Dra. María Elena Ramos');
      expect(record.noPersonalAccountDependencyConfirmed).toBe(true);
      expect(record.pilotWalkthroughsVerified).toBe(true);
      expect(record.acceptedByInstitution).toBe(true);

      // Verificar persistencia en base de datos
      const dbRes = await pool.query(
        `SELECT * FROM app.handover_deliveries WHERE id = $1`,
        [record.id]
      );
      expect(dbRes.rowCount).toBe(1);
      expect(dbRes.rows[0].support_lead_name).toBe('Ing. Walter Benavides');
      expect(dbRes.rows[0].data_protection_officer_name).toBe('Dra. María Elena Ramos');
      expect(dbRes.rows[0].no_personal_account_dependency_confirmed).toBe(true);

      // Verificar auditoría inmutable
      const auditRes = await pool.query(
        `SELECT * FROM app.audit_events
         WHERE school_id = $1 AND action = 'HANDOVER_DELIVERY_EXECUTED'`,
        [schoolId]
      );
      expect(auditRes.rowCount).toBe(1);
      expect(auditRes.rows[0].object_type).toBe('HANDOVER_DELIVERY');
      expect(auditRes.rows[0].object_id).toBe(record.id);

      // Verificar listado
      const list = await handoverService.listHandoverDeliveries(schoolId, adminAccountId);
      expect(list).toHaveLength(1);
      expect(list[0].id).toBe(record.id);
    });
  });

  describe('Aceptación Negativa Obligatoria: Restricciones e Invariantes de Entrega (TC-OPS-11-N)', () => {
    it('rechaza declarar entrega si falta el responsable nominal de soporte institucional', async () => {
      const standardRunbooks = handoverService.getRunbooks().runbooks.map((r) => r.incidentCode);

      const invalidInput: any = {
        schoolId,
        supportLead: {
          name: '', // vacío
          role: 'Soporte',
          email: 'invalido',
          phone: '',
        },
        dataProtectionOfficer: {
          name: 'Dra. María Elena Ramos',
          role: 'DPO',
          email: 'dpo@colegio.edu.pe',
          accreditation: 'RD-001',
        },
        repositoryUrl: 'https://github.com/institucion/asistencia-v3',
        infrastructureProviders: { database: 'PG', hosting: 'Cloud', storage: 'S3' },
        noPersonalAccountDependencyConfirmed: true,
        verifiedRestoreRehearsalId: verifiedRehearsalId,
        approvedGuides: ['GATE_OPERATOR', 'TEACHER', 'GUARDIAN'],
        approvedRunbooks: standardRunbooks,
        acceptedByInstitution: true,
      };

      await expect(
        handoverService.executeHandoverDelivery(invalidInput, adminAccountId)
      ).rejects.toThrow();
    });

    it('rechaza declarar entrega si falta el responsable nominal de protección de datos (DPO)', async () => {
      const standardRunbooks = handoverService.getRunbooks().runbooks.map((r) => r.incidentCode);

      const invalidInput: any = {
        schoolId,
        supportLead: {
          name: 'Ing. Walter Benavides',
          role: 'Jefe de Soporte',
          email: 'wbenavides@colegio.edu.pe',
          phone: '+51987654321',
        },
        dataProtectionOfficer: {
          name: '   ', // espacios en blanco
          role: '',
          email: 'no-es-correo',
          accreditation: '',
        },
        repositoryUrl: 'https://github.com/institucion/asistencia-v3',
        infrastructureProviders: { database: 'PG', hosting: 'Cloud', storage: 'S3' },
        noPersonalAccountDependencyConfirmed: true,
        verifiedRestoreRehearsalId: verifiedRehearsalId,
        approvedGuides: ['GATE_OPERATOR', 'TEACHER', 'GUARDIAN'],
        approvedRunbooks: standardRunbooks,
        acceptedByInstitution: true,
      };

      await expect(
        handoverService.executeHandoverDelivery(invalidInput, adminAccountId)
      ).rejects.toThrow();
    });

    it('rechaza declarar entrega si falta o es inexistente el ensayo de recuperación probado', async () => {
      const standardRunbooks = handoverService.getRunbooks().runbooks.map((r) => r.incidentCode);

      const input: HandoverDeliveryInput = {
        schoolId,
        supportLead: {
          name: 'Ing. Walter Benavides',
          role: 'Jefe de Soporte',
          email: 'wbenavides@colegio.edu.pe',
          phone: '+51987654321',
        },
        dataProtectionOfficer: {
          name: 'Dra. María Elena Ramos',
          role: 'DPO',
          email: 'dpo@colegio.edu.pe',
          accreditation: 'RD-001',
        },
        repositoryUrl: 'https://github.com/institucion/asistencia-v3',
        infrastructureProviders: { database: 'PG', hosting: 'Cloud', storage: 'S3' },
        noPersonalAccountDependencyConfirmed: true,
        verifiedRestoreRehearsalId: randomUUID(), // ID que no existe
        approvedGuides: ['GATE_OPERATOR', 'TEACHER', 'GUARDIAN'],
        approvedRunbooks: standardRunbooks,
        acceptedByInstitution: true,
      };

      await expect(
        handoverService.executeHandoverDelivery(input, adminAccountId)
      ).rejects.toThrow(ValidationError);
      await expect(
        handoverService.executeHandoverDelivery(input, adminAccountId)
      ).rejects.toThrow('No declarar entrega si no existe un ensayo de recuperación probado');
    });

    it('rechaza declarar entrega si el ensayo de recuperación tiene estado FAILED', async () => {
      // Crear ensayo con estado FAILED
      const backupRes = await pool.query(
        `INSERT INTO app.backups (
           school_id, actor_id, backup_type, is_complete, status, destination_target,
           destination_path, encryption_algorithm, manifest, manifest_checksum, size_bytes, verified_at
         ) VALUES (
           $1, $2, 'FULL', true, 'VERIFIED', 'ISOLATED_SECONDARY_STORAGE',
           's3://secondary/backup.tar.gz', 'AES-GCM-256',
           '{"version": 1}'::jsonb, 'sha256-failed', 1024, NOW()
         ) RETURNING id`,
        [schoolId, adminAccountId]
      );
      const failedRehearsalRes = await pool.query(
        `INSERT INTO app.restore_rehearsals (
           school_id, backup_id, actor_id, target_environment, status,
           external_deliveries_disabled, recovery_point_at, restored_at,
           manifest_checksum_valid, database_integrity, storage_integrity,
           both_attendances_verified, links_verified, artifacts_verified,
           sessions_and_closures_verified
         ) VALUES (
           $1, $2, $3, 'ISOLATED_SANDBOX', 'FAILED',
           true, NOW(), NOW(),
           false, false, false,
           false, false, false,
           false
         ) RETURNING id`,
        [schoolId, backupRes.rows[0].id, adminAccountId]
      );
      const failedRehearsalId = failedRehearsalRes.rows[0].id;

      const standardRunbooks = handoverService.getRunbooks().runbooks.map((r) => r.incidentCode);

      const input: HandoverDeliveryInput = {
        schoolId,
        supportLead: {
          name: 'Ing. Walter Benavides',
          role: 'Jefe de Soporte',
          email: 'wbenavides@colegio.edu.pe',
          phone: '+51987654321',
        },
        dataProtectionOfficer: {
          name: 'Dra. María Elena Ramos',
          role: 'DPO',
          email: 'dpo@colegio.edu.pe',
          accreditation: 'RD-001',
        },
        repositoryUrl: 'https://github.com/institucion/asistencia-v3',
        infrastructureProviders: { database: 'PG', hosting: 'Cloud', storage: 'S3' },
        noPersonalAccountDependencyConfirmed: true,
        verifiedRestoreRehearsalId: failedRehearsalId,
        approvedGuides: ['GATE_OPERATOR', 'TEACHER', 'GUARDIAN'],
        approvedRunbooks: standardRunbooks,
        acceptedByInstitution: true,
      };

      await expect(
        handoverService.executeHandoverDelivery(input, adminAccountId)
      ).rejects.toThrow(ValidationError);
      await expect(
        handoverService.executeHandoverDelivery(input, adminAccountId)
      ).rejects.toThrow('No declarar entrega si la recuperación probada no está exitosa');
    });

    it('rechaza declarar entrega si el sistema depende de cuentas personales del desarrollador o terceros', async () => {
      const standardRunbooks = handoverService.getRunbooks().runbooks.map((r) => r.incidentCode);

      const invalidInput: any = {
        schoolId,
        supportLead: {
          name: 'Ing. Walter Benavides',
          role: 'Jefe de Soporte',
          email: 'wbenavides@colegio.edu.pe',
          phone: '+51987654321',
        },
        dataProtectionOfficer: {
          name: 'Dra. María Elena Ramos',
          role: 'DPO',
          email: 'dpo@colegio.edu.pe',
          accreditation: 'RD-001',
        },
        repositoryUrl: 'https://github.com/institucion/asistencia-v3',
        infrastructureProviders: { database: 'PG', hosting: 'Cloud', storage: 'S3' },
        noPersonalAccountDependencyConfirmed: false, // Dependencia de cuenta personal
        verifiedRestoreRehearsalId: verifiedRehearsalId,
        approvedGuides: ['GATE_OPERATOR', 'TEACHER', 'GUARDIAN'],
        approvedRunbooks: standardRunbooks,
        acceptedByInstitution: true,
      };

      await expect(
        handoverService.executeHandoverDelivery(invalidInput, adminAccountId)
      ).rejects.toThrow();
    });

    it('rechaza declarar entrega si faltan guías por rol requeridas (e.g. omite GUARDIAN)', async () => {
      const standardRunbooks = handoverService.getRunbooks().runbooks.map((r) => r.incidentCode);

      const input: HandoverDeliveryInput = {
        schoolId,
        supportLead: {
          name: 'Ing. Walter Benavides',
          role: 'Jefe de Soporte',
          email: 'wbenavides@colegio.edu.pe',
          phone: '+51987654321',
        },
        dataProtectionOfficer: {
          name: 'Dra. María Elena Ramos',
          role: 'DPO',
          email: 'dpo@colegio.edu.pe',
          accreditation: 'RD-001',
        },
        repositoryUrl: 'https://github.com/institucion/asistencia-v3',
        infrastructureProviders: { database: 'PG', hosting: 'Cloud', storage: 'S3' },
        noPersonalAccountDependencyConfirmed: true,
        verifiedRestoreRehearsalId: verifiedRehearsalId,
        approvedGuides: ['GATE_OPERATOR', 'TEACHER', 'ADMIN'], // 3 guías aprobadas pero omitiendo GUARDIAN
        approvedRunbooks: standardRunbooks,
        acceptedByInstitution: true,
      };

      await expect(
        handoverService.executeHandoverDelivery(input, adminAccountId)
      ).rejects.toThrow(ValidationError);
      await expect(
        handoverService.executeHandoverDelivery(input, adminAccountId)
      ).rejects.toThrow('No declarar entrega sin aprobación de las guías de rol requeridas: GUARDIAN');
    });

    it('rechaza declarar entrega si faltan runbooks institucionales requeridos', async () => {
      const input: HandoverDeliveryInput = {
        schoolId,
        supportLead: {
          name: 'Ing. Walter Benavides',
          role: 'Jefe de Soporte',
          email: 'wbenavides@colegio.edu.pe',
          phone: '+51987654321',
        },
        dataProtectionOfficer: {
          name: 'Dra. María Elena Ramos',
          role: 'DPO',
          email: 'dpo@colegio.edu.pe',
          accreditation: 'RD-001',
        },
        repositoryUrl: 'https://github.com/institucion/asistencia-v3',
        infrastructureProviders: { database: 'PG', hosting: 'Cloud', storage: 'S3' },
        noPersonalAccountDependencyConfirmed: true,
        verifiedRestoreRehearsalId: verifiedRehearsalId,
        approvedGuides: ['GATE_OPERATOR', 'TEACHER', 'GUARDIAN'],
        approvedRunbooks: ['INTERNET_OUTAGE', 'DATABASE_UNAVAILABLE', 'QR_LOST'], // Faltan 5 runbooks
        acceptedByInstitution: true,
      };

      await expect(
        handoverService.executeHandoverDelivery(input, adminAccountId)
      ).rejects.toThrow();
    });

    it('rechaza la ejecución o consulta de actas de entrega a usuarios sin rol ADMIN o SERVICE', async () => {
      const standardRunbooks = handoverService.getRunbooks().runbooks.map((r) => r.incidentCode);

      const input: HandoverDeliveryInput = {
        schoolId,
        supportLead: {
          name: 'Ing. Walter Benavides',
          role: 'Jefe de Soporte',
          email: 'wbenavides@colegio.edu.pe',
          phone: '+51987654321',
        },
        dataProtectionOfficer: {
          name: 'Dra. María Elena Ramos',
          role: 'DPO',
          email: 'dpo@colegio.edu.pe',
          accreditation: 'RD-001',
        },
        repositoryUrl: 'https://github.com/institucion/asistencia-v3',
        infrastructureProviders: { database: 'PG', hosting: 'Cloud', storage: 'S3' },
        noPersonalAccountDependencyConfirmed: true,
        verifiedRestoreRehearsalId: verifiedRehearsalId,
        approvedGuides: ['GATE_OPERATOR', 'TEACHER', 'GUARDIAN'],
        approvedRunbooks: standardRunbooks,
        acceptedByInstitution: true,
      };

      // Docente intentando ejecutar entrega
      await expect(
        handoverService.executeHandoverDelivery(input, teacherAccountId)
      ).rejects.toThrow(ForbiddenError);

      // Apoderado intentando consultar actas
      await expect(
        handoverService.listHandoverDeliveries(schoolId, guardianAccountId)
      ).rejects.toThrow(ForbiddenError);
    });
  });
});
