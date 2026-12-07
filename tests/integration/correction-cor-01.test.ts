import { describe, it, expect, beforeEach } from 'vitest';
import { randomUUID } from 'node:crypto';
import { getAppPool } from '../../src/server/db/pool.js';
import { cleanSchoolData } from '../helpers/clean_school.js';
import { ControlledTestClock } from '../../src/server/utils/clock.js';
import { AuthService } from '../../src/server/auth/auth_service.js';
import { CorrectionService } from '../../src/server/corrections/correction_service.js';
import {
  ForbiddenError,
  NotFoundError,
  ValidationError,
  ConflictError,
} from '../../src/server/contracts/errors.js';

const pool = getAppPool();

describe('T-COR-01: Solicitudes posteriores al cierre (RF-COR-01, TC-COR-01-P/N)', () => {
  let clock: ControlledTestClock;
  let authService: AuthService;
  let correctionService: CorrectionService;

  const schoolId = '00000000-0000-4000-8000-000000000081';
  const adminEmail = 'admin.cor01@colegio-test.edu.pe';
  const teacherEmail = 'docente.cor01@colegio-test.edu.pe';
  const otherTeacherEmail = 'otro.docente.cor01@colegio-test.edu.pe';
  const guardianEmail = 'apoderado.cor01@colegio-test.edu.pe';
  const otherGuardianEmail = 'otro.apoderado.cor01@colegio-test.edu.pe';

  let adminAccountId: string;
  let teacherAccountId: string;
  let otherTeacherAccountId: string;
  let guardianAccountId: string;
  let otherGuardianAccountId: string;

  let academicYearId: string;
  let levelId: string;
  let shiftId: string;
  let sectionId: string;
  let otherSectionId: string;
  let student1Id: string;
  let student2Id: string;
  let closedSessionId: string;

  async function createAccount(
    email: string,
    pass: string,
    role: string,
    gNames: string,
    fNames: string
  ) {
    const passwordHash = authService.hashPassword(pass);
    const res = await pool.query(
      `INSERT INTO app.accounts (
        auth_provider, auth_subject, email, given_names, family_names, active, session_epoch, password_hash
      ) VALUES ('LOCAL', $1, $1, $2, $3, TRUE, 1, $4)
      ON CONFLICT (email) DO UPDATE SET password_hash = $4, active = TRUE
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
    return { id, email };
  }

  beforeEach(async () => {
    clock = new ControlledTestClock('2026-03-02T16:00:00.000Z');
    authService = new AuthService(pool, clock, 'test-secret-key-for-session-tokens-min-32-chars');
    correctionService = new CorrectionService(pool, clock, authService);

    // 1. Escuela
    await pool.query(
      `INSERT INTO app.schools (id, name, timezone, status, support_contact, version)
       VALUES ($1, 'Colegio Correcciones Test', 'America/Lima', 'ACTIVE', 'soporte@cor01.edu.pe', 1)
       ON CONFLICT (id) DO NOTHING`,
      [schoolId]
    );

    // 2. Limpieza en orden de claves foráneas
    await cleanSchoolData(pool, schoolId);
    await pool.query(`DELETE FROM app.corrections WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.idempotency_records WHERE actor_id IN (SELECT id FROM app.accounts WHERE email LIKE '%cor01%')`).catch(() => {});
    await pool.query(`DELETE FROM app.class_results WHERE session_id IN (SELECT id FROM app.class_sessions WHERE school_id = $1)`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.class_roster WHERE session_id IN (SELECT id FROM app.class_sessions WHERE school_id = $1)`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.class_sessions WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.guardian_student_links WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.guardians WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.section_staff_assignments WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.enrollments WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.students WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.sections WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.shifts WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.grades WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.levels WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.academic_years WHERE school_id = $1`, [schoolId]).catch(() => {});

    // 3. Cuentas
    const adminAcc = await createAccount(adminEmail, 'AdminPassCor01!', 'ADMIN', 'Admin', 'Correcciones');
    adminAccountId = adminAcc.id;

    const teacherAcc = await createAccount(teacherEmail, 'TeachPassCor01!', 'TEACHER', 'Docente', 'SeccionA');
    teacherAccountId = teacherAcc.id;

    const otherTeacherAcc = await createAccount(otherTeacherEmail, 'OtherTeachCor01!', 'TEACHER', 'Docente', 'SeccionB');
    otherTeacherAccountId = otherTeacherAcc.id;

    const guardAcc = await createAccount(guardianEmail, 'GuardPassCor01!', 'GUARDIAN', 'Apoderado', 'HijoUno');
    guardianAccountId = guardAcc.id;

    const otherGuardAcc = await createAccount(otherGuardianEmail, 'OtherGuardCor01!', 'GUARDIAN', 'Apoderado', 'HijoDos');
    otherGuardianAccountId = otherGuardAcc.id;

    // 4. Estructura escolar
    const yearRes = await pool.query(
      `INSERT INTO app.academic_years (school_id, name, start_date, end_date, status, version)
       VALUES ($1, '2026', '2026-03-01', '2026-12-20', 'OPEN', 1)
       RETURNING id`,
      [schoolId]
    );
    academicYearId = yearRes.rows[0].id;

    const levRes = await pool.query(
      `INSERT INTO app.levels (school_id, name, code, version)
       VALUES ($1, 'Primaria', 'PRI', 1)
       RETURNING id`,
      [schoolId]
    );
    levelId = levRes.rows[0].id;

    const shiftRes = await pool.query(
      `INSERT INTO app.shifts (school_id, level_id, name, code, version)
       VALUES ($1, $2, 'Mañana', 'MAN', 1)
       RETURNING id`,
      [schoolId, levelId]
    );
    shiftId = shiftRes.rows[0].id;

    const gradeRes = await pool.query(
      `INSERT INTO app.grades (school_id, level_id, name, code, version)
       VALUES ($1, $2, '3.° Primaria', '3PRI', 1)
       RETURNING id`,
      [schoolId, levelId]
    );
    const gradeId = gradeRes.rows[0].id;

    const secRes1 = await pool.query(
      `INSERT INTO app.sections (school_id, academic_year_id, grade_id, shift_id, name, code, version)
       VALUES ($1, $2, $3, $4, '3.° A', '3PRI-A', 1)
       RETURNING id`,
      [schoolId, academicYearId, gradeId, shiftId]
    );
    sectionId = secRes1.rows[0].id;

    const secRes2 = await pool.query(
      `INSERT INTO app.sections (school_id, academic_year_id, grade_id, shift_id, name, code, version)
       VALUES ($1, $2, $3, $4, '3.° B', '3PRI-B', 1)
       RETURNING id`,
      [schoolId, academicYearId, gradeId, shiftId]
    );
    otherSectionId = secRes2.rows[0].id;

    // 5. Asignación de docentes
    await pool.query(
      `INSERT INTO app.section_staff_assignments (school_id, section_id, account_id, role_type, valid_from, assigned_by, status, version)
       VALUES ($1, $2, $3, 'TUTOR', '2026-03-01', $4, 'ACTIVE', 1)`,
      [schoolId, sectionId, teacherAccountId, adminAccountId]
    );

    await pool.query(
      `INSERT INTO app.section_staff_assignments (school_id, section_id, account_id, role_type, valid_from, assigned_by, status, version)
       VALUES ($1, $2, $3, 'TUTOR', '2026-03-01', $4, 'ACTIVE', 1)`,
      [schoolId, otherSectionId, otherTeacherAccountId, adminAccountId]
    );

    // 6. Estudiantes y matrículas
    const s1Res = await pool.query(
      `INSERT INTO app.students (school_id, code, given_names, family_names, status, version)
       VALUES ($1, 'EST-COR01-01', 'Mateo', 'Quispe', 'ACTIVE', 1)
       RETURNING id`,
      [schoolId]
    );
    student1Id = s1Res.rows[0].id;

    const s2Res = await pool.query(
      `INSERT INTO app.students (school_id, code, given_names, family_names, status, version)
       VALUES ($1, 'EST-COR01-02', 'Camila', 'Flores', 'ACTIVE', 1)
       RETURNING id`,
      [schoolId]
    );
    student2Id = s2Res.rows[0].id;

    await pool.query(
      `INSERT INTO app.enrollments (school_id, academic_year_id, section_id, student_id, status, valid_from, version)
       VALUES ($1, $2, $3, $4, 'ACTIVE', '2026-03-01', 1)`,
      [schoolId, academicYearId, sectionId, student1Id]
    );

    await pool.query(
      `INSERT INTO app.enrollments (school_id, academic_year_id, section_id, student_id, status, valid_from, version)
       VALUES ($1, $2, $3, $4, 'ACTIVE', '2026-03-01', 1)`,
      [schoolId, academicYearId, otherSectionId, student2Id]
    );

    // 7. Apoderados y Vínculos
    const g1Res = await pool.query(
      `INSERT INTO app.guardians (school_id, account_id, given_names, family_names, document_type, document_number, phone, email, status, version)
       VALUES ($1, $2, 'Juan', 'Quispe', 'DNI', '44112233', '999111222', 'juan.quispe@test.edu.pe', 'ACTIVE', 1)
       RETURNING id`,
      [schoolId, guardianAccountId]
    );
    const guardian1Id = g1Res.rows[0].id;

    await pool.query(
      `INSERT INTO app.guardian_student_links (school_id, guardian_id, student_id, relationship, is_primary_contact, valid_from, status, version)
       VALUES ($1, $2, $3, 'LEGAL_GUARDIAN', TRUE, '2026-03-01', 'ACTIVE', 1)`,
      [schoolId, guardian1Id, student1Id]
    );

    const g2Res = await pool.query(
      `INSERT INTO app.guardians (school_id, account_id, given_names, family_names, document_type, document_number, phone, email, status, version)
       VALUES ($1, $2, 'Rosa', 'Flores', 'DNI', '44223344', '999333444', 'rosa.flores@test.edu.pe', 'ACTIVE', 1)
       RETURNING id`,
      [schoolId, otherGuardianAccountId]
    );
    const guardian2Id = g2Res.rows[0].id;

    await pool.query(
      `INSERT INTO app.guardian_student_links (school_id, guardian_id, student_id, relationship, is_primary_contact, valid_from, status, version)
       VALUES ($1, $2, $3, 'LEGAL_GUARDIAN', TRUE, '2026-03-01', 'ACTIVE', 1)`,
      [schoolId, guardian2Id, student2Id]
    );

    // 8. Sesión de aula cerrada para sección A
    const sessRes = await pool.query(
      `INSERT INTO app.class_sessions (
         school_id, section_id, school_day, state, quality_status,
         owner_id, opened_by, closed_by, ownership_version, closure_cycle,
         opened_at, closed_at, version
       ) VALUES (
         $1, $2, '2026-03-02', 'CLOSED', 'NORMAL',
         $3, $3, $3, 1, 1,
         '2026-03-02T13:00:00Z', '2026-03-02T15:30:00Z', 1
       ) RETURNING id`,
      [schoolId, sectionId, teacherAccountId]
    );
    closedSessionId = sessRes.rows[0].id;

    // Roster de la sesión con Mateo Quispe registrado como ausente en cierre
    await pool.query(
      `INSERT INTO app.class_roster (session_id, school_id, student_id, enrollment_snapshot, exempt, version)
       VALUES ($1, $2, $3, $4, FALSE, 1)`,
      [closedSessionId, schoolId, student1Id, JSON.stringify({ code: 'EST-COR01-01', givenNames: 'Mateo', familyNames: 'Quispe' })]
    );

    await pool.query(
      `INSERT INTO app.class_results (
         id, school_id, session_id, student_id, school_day, status, presence, punctuality, method,
         recorded_at, actor_id, version
       ) VALUES (
         gen_random_uuid(), $1, $2, $3, '2026-03-02', 'ACTIVE', 'ABSENT', 'UNDETERMINED', 'SYSTEM_CLOSURE',
         '2026-03-02T15:30:00Z', $4, 1
       )`,
      [schoolId, closedSessionId, student1Id, teacherAccountId]
    );
  });

  describe('TC-COR-01-P: Escenarios Positivos — Solicitudes de Corrección y Justificación', () => {
    it('debe permitir a docente y apoderado generar upload tickets para sustentos y presentar solicitudes conformes', async () => {
      // 1. Docente genera upload ticket para sustento privado
      const teacherTicket = await correctionService.createUploadTicket(teacherAccountId, schoolId, {
        purpose: 'JUSTIFICATION',
        fileName: 'constancia_medica_llegada.pdf',
        mime: 'application/pdf',
        sizeBytes: 1024 * 500, // 500 KB
      });

      expect(teacherTicket.objectKey).toContain(`evidence/${schoolId}/`);
      expect(teacherTicket.uploadUrl).toContain('/api/uploads/evidence?ticket=');
      expect(teacherTicket.expiresAt).toBeDefined();

      // 2. Apoderado genera upload ticket para justificación de su hijo
      const guardTicket = await correctionService.createUploadTicket(guardianAccountId, schoolId, {
        purpose: 'JUSTIFICATION',
        fileName: 'receta_descanso.pdf',
        mime: 'application/pdf',
        sizeBytes: 1024 * 200, // 200 KB
      });

      expect(guardTicket.objectKey).toContain(`evidence/${schoolId}/`);

      // 3. Docente solicita corregir una presencia omitida tras el cierre.
      const missingRecordCorrection = await correctionService.requestCorrection(teacherAccountId, schoolId, {
        context: 'CLASS',
        targetId: closedSessionId,
        studentId: student1Id,
        schoolDay: '2026-03-02',
        type: 'MISSING_RECORD',
        requestedChange: {
          presence: 'PRESENT',
        },
        reason: 'El estudiante estuvo presente y faltó registrar su presencia',
        evidenceKey: teacherTicket.objectKey,
      });

      expect(missingRecordCorrection.id).toBeDefined();
      expect(missingRecordCorrection.status).toBe('SUBMITTED');
      expect(missingRecordCorrection.version).toBe(1);
      expect(missingRecordCorrection.requestedBy).toBe(teacherAccountId);
      expect(missingRecordCorrection.type).toBe('MISSING_RECORD');
      expect(missingRecordCorrection.requestedChange.presence).toBe('PRESENT');
      expect(missingRecordCorrection.evidenceKey).toBe(teacherTicket.objectKey);

      // 4. Apoderado presenta justificación de inasistencia de su hijo vinculado
      const justCorrection = await correctionService.requestCorrection(guardianAccountId, schoolId, {
        context: 'CLASS',
        targetId: closedSessionId,
        studentId: student1Id,
        schoolDay: '2026-03-02',
        type: 'JUSTIFICATION',
        requestedChange: {},
        reason: 'Descanso médico emitido por pediatra por cuadro gripal agudo',
        evidenceKey: guardTicket.objectKey,
      });

      expect(justCorrection.id).toBeDefined();
      expect(justCorrection.status).toBe('SUBMITTED');
      expect(justCorrection.version).toBe(1);
      expect(justCorrection.requestedBy).toBe(guardianAccountId);
      expect(justCorrection.type).toBe('JUSTIFICATION');

      // 5. Verificar que se emitieron eventos de auditoría append-only
      const auditRes = await pool.query(
        `SELECT action, object_id, reason FROM app.audit_events
         WHERE object_id IN ($1, $2) AND action = 'CORRECTION_REQUESTED'`,
        [missingRecordCorrection.id, justCorrection.id]
      );
      expect(auditRes.rows.length).toBe(2);
      const auditedIds = auditRes.rows.map((r) => r.object_id);
      expect(auditedIds).toContain(missingRecordCorrection.id);
      expect(auditedIds).toContain(justCorrection.id);

      // 6. Consultar listado (listCorrections):
      // 6a. Docente ve las de su sección
      const teacherList = await correctionService.listCorrections(teacherAccountId, schoolId, {
        sectionId,
        state: 'SUBMITTED',
      });
      expect(teacherList.items.length).toBe(2);

      // 6b. Apoderado ve únicamente las de sus hijos vinculados
      const guardList = await correctionService.listCorrections(guardianAccountId, schoolId, {
        state: 'SUBMITTED',
      });
      expect(guardList.items.length).toBe(2); // Ambas fueron sobre student1Id (su hijo)

      // 6c. Otro apoderado NO ve las de student1
      const otherGuardList = await correctionService.listCorrections(otherGuardianAccountId, schoolId, {
        state: 'SUBMITTED',
      });
      expect(otherGuardList.items.length).toBe(0);

      // 7. Retiro voluntario por parte del solicitante (withdrawCorrection)
      const withdrawResult = await correctionService.withdrawCorrection(
        guardianAccountId,
        schoolId,
        justCorrection.id,
        {
          expectedVersion: 1,
          reason: 'Solicitud ingresada por error, se presentará justificación en fecha posterior',
        }
      );
      expect(withdrawResult.ok).toBe(true);

      // Verificar que el estado cambió a WITHDRAWN con version = 2
      const updatedCorr = await correctionService.getCorrection(guardianAccountId, schoolId, justCorrection.id);
      expect(updatedCorr.status).toBe('WITHDRAWN');
      expect(updatedCorr.version).toBe(2);
      expect(updatedCorr.decisionReason).toContain('Solicitud ingresada por error');

      // Verificar auditoría de retiro
      const auditWithdraw = await pool.query(
        `SELECT action, reason FROM app.audit_events
         WHERE school_id = $1 AND object_id = $2 AND action = 'CORRECTION_WITHDRAWN'`,
        [schoolId, justCorrection.id]
      );
      expect(auditWithdraw.rows.length).toBe(1);
    });

    it('debe soportar idempotencia estricta en requestCorrection con Idempotency-Key', async () => {
      const idemKey = randomUUID();

      const input = {
        context: 'CLASS' as const,
        targetId: closedSessionId,
        studentId: student1Id,
        schoolDay: '2026-03-02',
        type: 'MISSING_RECORD' as const,
        requestedChange: {
          presence: 'PRESENT' as const,
        },
        reason: 'Llegada justificada por cita médica de 1 hora de duración',
      };

      const firstCall = await correctionService.requestCorrection(teacherAccountId, schoolId, input, {
        idempotencyKey: idemKey,
      });

      const replayCall = await correctionService.requestCorrection(teacherAccountId, schoolId, input, {
        idempotencyKey: idemKey,
      });

      expect(replayCall.id).toBe(firstCall.id);
      expect(replayCall.version).toBe(firstCall.version);

      // Verificar que en base de datos existe exactamente una fila
      const countRes = await pool.query(
        `SELECT COUNT(*) FROM app.corrections WHERE school_id = $1 AND student_id = $2`,
        [schoolId, student1Id]
      );
      expect(parseInt(countRes.rows[0].count, 10)).toBe(1);
    });
  });

  describe('TC-COR-01-N: Escenarios Negativos y Reglas Obligatorias', () => {
    it('DEC-18: rechaza solicitudes nuevas de falta o puntualidad de aula sin afectar puerta', async () => {
      const base = {
        context: 'CLASS' as const,
        targetId: closedSessionId,
        studentId: student1Id,
        schoolDay: '2026-03-02',
        type: 'MISSING_RECORD' as const,
        reason: 'Corregir el registro de asistencia de aula',
      };
      for (const requestedChange of [
        { presence: 'ABSENT' as const },
        { punctuality: 'LATE' as const },
        { punctuality: 'ON_TIME' as const },
        { effectiveArrivalAt: '2026-03-02T14:45:00.000Z' },
      ]) {
        await expect(correctionService.requestCorrection(teacherAccountId, schoolId, {
          ...base, requestedChange,
        })).rejects.toThrow(ValidationError);
      }
      await expect(correctionService.requestCorrection(teacherAccountId, schoolId, {
        ...base, type: 'LATE_ARRIVAL', requestedChange: { presence: 'PRESENT' },
      })).rejects.toThrow(ValidationError);
      await expect(correctionService.requestCorrection(teacherAccountId, schoolId, {
        ...base, type: 'TIME_CORRECTION', requestedChange: {},
      })).rejects.toThrow(ValidationError);
      const before = await pool.query(`SELECT id FROM app.corrections WHERE school_id = $1`, [schoolId]);
      expect(before.rows).toHaveLength(0);

      const classRequest = await correctionService.requestCorrection(teacherAccountId, schoolId, {
        ...base, requestedChange: { presence: 'PRESENT' },
      });
      expect(classRequest.context).toBe('CLASS');
      const gateRequest = await correctionService.requestCorrection(adminAccountId, schoolId, {
        context: 'GATE', studentId: student1Id, schoolDay: '2026-03-02', type: 'LATE_ARRIVAL',
        requestedChange: { presence: 'PRESENT', punctuality: 'LATE' },
        reason: 'Corregir el registro de ingreso a puerta',
      });
      expect(gateRequest.context).toBe('GATE');
    });

    it('REGLA OBLIGATORIA: la solicitud SUBMITTED o WITHDRAWN jamás altera la asistencia antes de la decisión', async () => {
      // Tomar snapshot del resultado de asistencia antes de solicitar
      const beforeResult = await pool.query(
        `SELECT presence, punctuality, status, method FROM app.class_results
         WHERE session_id = $1 AND student_id = $2`,
        [closedSessionId, student1Id]
      );
      expect(beforeResult.rows[0].presence).toBe('ABSENT');
      expect(beforeResult.rows[0].status).toBe('ACTIVE');

      // Crear solicitud de presencia omitida.
      const corr = await correctionService.requestCorrection(teacherAccountId, schoolId, {
        context: 'CLASS',
        targetId: closedSessionId,
        studentId: student1Id,
        schoolDay: '2026-03-02',
        type: 'MISSING_RECORD',
        requestedChange: {
          presence: 'PRESENT',
        },
        reason: 'Alumno llegó tarde con constancia de cita médica certificada',
      });

      // Verificar asistencia post-creación de solicitud: SIGUE ABSENT
      const afterRequestResult = await pool.query(
        `SELECT presence, punctuality, status, method FROM app.class_results
         WHERE session_id = $1 AND student_id = $2`,
        [closedSessionId, student1Id]
      );
      expect(afterRequestResult.rows[0].presence).toBe('ABSENT');
      expect(afterRequestResult.rows[0].status).toBe('ACTIVE');

      // Retirar solicitud
      await correctionService.withdrawCorrection(teacherAccountId, schoolId, corr.id, {
        expectedVersion: 1,
        reason: 'Retiro de solicitud por error involuntario de digitación',
      });

      // Verificar asistencia post-retiro: SIGUE ABSENT
      const afterWithdrawResult = await pool.query(
        `SELECT presence, punctuality, status, method FROM app.class_results
         WHERE session_id = $1 AND student_id = $2`,
        [closedSessionId, student1Id]
      );
      expect(afterWithdrawResult.rows[0].presence).toBe('ABSENT');
      expect(afterWithdrawResult.rows[0].status).toBe('ACTIVE');
    });

    it('debe rechazar si un apoderado intenta solicitar para un estudiante no vinculado', async () => {
      // otherGuardian intenta solicitar justificación para student1Id (hijo de guardian1)
      await expect(
        correctionService.requestCorrection(otherGuardianAccountId, schoolId, {
          context: 'CLASS',
          targetId: closedSessionId,
          studentId: student1Id,
          schoolDay: '2026-03-02',
          type: 'JUSTIFICATION',
          requestedChange: {},
          reason: 'Intento de justificar alumno ajeno sin vínculo legal activo',
        })
      ).rejects.toThrow(ForbiddenError);
    });

    it('debe rechazar si un apoderado intenta solicitar cambios de presencia o tipos distintos a JUSTIFICATION', async () => {
      // 1. Apoderado intenta solicitar LATE_ARRIVAL
      await expect(
        correctionService.requestCorrection(guardianAccountId, schoolId, {
          context: 'CLASS',
          targetId: closedSessionId,
          studentId: student1Id,
          schoolDay: '2026-03-02',
          type: 'LATE_ARRIVAL',
          requestedChange: {
            presence: 'PRESENT',
          },
          reason: 'Intento de solicitar cambio de presencia directamente por apoderado',
        })
      ).rejects.toThrow(ForbiddenError);

      // 2. Apoderado envía JUSTIFICATION pero incluye presence: PRESENT en requestedChange
      await expect(
        correctionService.requestCorrection(guardianAccountId, schoolId, {
          context: 'CLASS',
          targetId: closedSessionId,
          studentId: student1Id,
          schoolDay: '2026-03-02',
          type: 'JUSTIFICATION',
          requestedChange: {
            presence: 'PRESENT',
          },
          reason: 'Justificación médica pero intentando forzar presencia directa',
        })
      ).rejects.toThrow(ValidationError);
    });

    it('debe rechazar si un docente intenta solicitar corrección para una sección ajena', async () => {
      // otherTeacher (docente de sección B) intenta solicitar LATE_ARRIVAL para student1Id (sección A)
      await expect(
        correctionService.requestCorrection(otherTeacherAccountId, schoolId, {
          context: 'CLASS',
          targetId: closedSessionId,
          studentId: student1Id,
          schoolDay: '2026-03-02',
          type: 'LATE_ARRIVAL',
          requestedChange: {
            presence: 'PRESENT',
            punctuality: 'LATE',
          },
          reason: 'Docente de otra sección intenta intervenir en aula ajena',
        })
      ).rejects.toThrow(ForbiddenError);
    });

    it('debe rechazar si un docente intenta solicitar correcciones en el contexto de puerta sin permisos', async () => {
      await expect(
        correctionService.requestCorrection(teacherAccountId, schoolId, {
          context: 'GATE',
          studentId: student1Id,
          schoolDay: '2026-03-02',
          type: 'LATE_ARRIVAL',
          requestedChange: {
            presence: 'PRESENT',
          },
          reason: 'Docente de aula no tiene autorización para solicitar ingresos de puerta',
        })
      ).rejects.toThrow(ForbiddenError);
    });

    it('debe rechazar si un usuario distinto al solicitante intenta retirar la solicitud', async () => {
      const corr = await correctionService.requestCorrection(teacherAccountId, schoolId, {
        context: 'CLASS',
        targetId: closedSessionId,
        studentId: student1Id,
        schoolDay: '2026-03-02',
        type: 'MISSING_RECORD',
        requestedChange: {
          presence: 'PRESENT',
        },
        reason: 'Llegada tardía registrada por el docente de aula',
      });

      // Admin u otro docente intenta retirarla
      await expect(
        correctionService.withdrawCorrection(adminAccountId, schoolId, corr.id, {
          expectedVersion: 1,
          reason: 'Administrador intenta retirar solicitud que no le pertenece',
        })
      ).rejects.toThrow(ForbiddenError);
    });

    it('debe rechazar retiro con ConflictError si la solicitud ya no está en SUBMITTED o expectedVersion desfasada', async () => {
      const corr = await correctionService.requestCorrection(teacherAccountId, schoolId, {
        context: 'CLASS',
        targetId: closedSessionId,
        studentId: student1Id,
        schoolDay: '2026-03-02',
        type: 'MISSING_RECORD',
        requestedChange: {
          presence: 'PRESENT',
        },
        reason: 'Llegada tardía registrada por el docente de aula',
      });

      // 1. Conflicto por expectedVersion errónea
      await expect(
        correctionService.withdrawCorrection(teacherAccountId, schoolId, corr.id, {
          expectedVersion: 99,
          reason: 'Intento de retiro con versión desfasada',
        })
      ).rejects.toThrow(ConflictError);

      // 2. Retiro exitoso
      await correctionService.withdrawCorrection(teacherAccountId, schoolId, corr.id, {
        expectedVersion: 1,
        reason: 'Retiro conforme de la solicitud',
      });

      // 3. Segundo intento de retiro cuando ya está WITHDRAWN
      await expect(
        correctionService.withdrawCorrection(teacherAccountId, schoolId, corr.id, {
          expectedVersion: 2,
          reason: 'Intento de retirar nuevamente una solicitud ya retirada',
        })
      ).rejects.toThrow(ConflictError);
    });

    it('debe rechazar creación de upload ticket si excede 10 MB o si apoderado/docente intenta propósito IMPORT', async () => {
      // 1. Archivo mayor a 10 MB (10485760 bytes)
      await expect(
        correctionService.createUploadTicket(teacherAccountId, schoolId, {
          purpose: 'JUSTIFICATION',
          fileName: 'video_demasiado_pesado.mp4',
          mime: 'video/mp4',
          sizeBytes: 10485761,
        })
      ).rejects.toThrow();

      // 2. Docente intentando purpose IMPORT
      await expect(
        correctionService.createUploadTicket(teacherAccountId, schoolId, {
          purpose: 'IMPORT',
          fileName: 'alumnos.csv',
          mime: 'text/csv',
          sizeBytes: 1024,
        })
      ).rejects.toThrow(ForbiddenError);

      // 3. Apoderado intentando purpose IMPORT
      await expect(
        correctionService.createUploadTicket(guardianAccountId, schoolId, {
          purpose: 'IMPORT',
          fileName: 'alumnos.csv',
          mime: 'text/csv',
          sizeBytes: 1024,
        })
      ).rejects.toThrow(ForbiddenError);
    });
  });
});
