import { describe, it, expect, beforeEach, vi } from 'vitest';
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

describe('T-COR-03: Exenciones y justificaciones (RF-COR-03, TC-COR-03-P/N)', () => {
  let clock: ControlledTestClock;
  let authService: AuthService;
  let correctionService: CorrectionService;

  const schoolId = '00000000-0000-4000-8000-000000000083';
  const adminEmail = 'admin.cor03@colegio-test.edu.pe';
  const tutorEmail = 'tutor.cor03@colegio-test.edu.pe';
  const otherTutorEmail = 'otro.tutor.cor03@colegio-test.edu.pe';
  const guardianEmail = 'apoderado.cor03@colegio-test.edu.pe';

  let adminAccountId: string;
  let tutorAccountId: string;
  let otherTutorAccountId: string;
  let guardianAccountId: string;

  let academicYearId: string;
  let levelId: string;
  let shiftId: string;
  let section1Id: string;
  let section2Id: string;
  let student1Id: string;
  let student2Id: string;
  let session1Id: string;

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
       VALUES ($1, 'Colegio Exenciones Test', 'America/Lima', 'ACTIVE', 'soporte@cor03.edu.pe', 1)
       ON CONFLICT (id) DO NOTHING`,
      [schoolId]
    );

    // 2. Limpieza
    await cleanSchoolData(pool, schoolId);
    await pool.query(`DELETE FROM app.exemptions WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.idempotency_records WHERE actor_id IN (SELECT id FROM app.accounts WHERE email LIKE '%cor03%')`).catch(() => {});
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
    const adminAcc = await createAccount(adminEmail, 'AdminPassCor03!', 'ADMIN', 'Admin', 'Exenciones');
    adminAccountId = adminAcc.id;

    const tutorAcc = await createAccount(tutorEmail, 'TutorPassCor03!', 'TEACHER', 'Tutor', 'SeccionUno');
    tutorAccountId = tutorAcc.id;

    const otherTutorAcc = await createAccount(otherTutorEmail, 'OtroTutorCor03!', 'TEACHER', 'Tutor', 'SeccionDos');
    otherTutorAccountId = otherTutorAcc.id;

    const guardianAcc = await createAccount(guardianEmail, 'ApodPassCor03!', 'GUARDIAN', 'Apoderado', 'Familia');
    guardianAccountId = guardianAcc.id;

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
       VALUES ($1, 'Primaria', 'PRI-03', 1)
       RETURNING id`,
      [schoolId]
    );
    levelId = levRes.rows[0].id;

    const shiftRes = await pool.query(
      `INSERT INTO app.shifts (school_id, level_id, name, code, version)
       VALUES ($1, $2, 'Turno Manana', 'TM-03', 1)
       RETURNING id`,
      [schoolId, levelId]
    );
    shiftId = shiftRes.rows[0].id;

    const gradeRes = await pool.query(
      `INSERT INTO app.grades (school_id, level_id, name, code, version)
       VALUES ($1, $2, 'Quinto de Primaria', '5P-03', 1)
       RETURNING id`,
      [schoolId, levelId]
    );
    const gradeId = gradeRes.rows[0].id;

    const secRes1 = await pool.query(
      `INSERT INTO app.sections (school_id, academic_year_id, grade_id, shift_id, name, code, version)
       VALUES ($1, $2, $3, $4, 'Quinto A', '5A-03', 1)
       RETURNING id`,
      [schoolId, academicYearId, gradeId, shiftId]
    );
    section1Id = secRes1.rows[0].id;

    const secRes2 = await pool.query(
      `INSERT INTO app.sections (school_id, academic_year_id, grade_id, shift_id, name, code, version)
       VALUES ($1, $2, $3, $4, 'Quinto B', '5B-03', 1)
       RETURNING id`,
      [schoolId, academicYearId, gradeId, shiftId]
    );
    section2Id = secRes2.rows[0].id;

    // Asignación de Tutor: tutorAccountId es TUTOR de section1Id
    await pool.query(
      `INSERT INTO app.section_staff_assignments (
         school_id, section_id, account_id, role_type, valid_from, assigned_by, status, version
       ) VALUES ($1, $2, $3, 'TUTOR', '2026-01-01', $4, 'ACTIVE', 1)`,
      [schoolId, section1Id, tutorAccountId, adminAccountId]
    );

    // Asignación de Otro Tutor: otherTutorAccountId es TUTOR de section2Id
    await pool.query(
      `INSERT INTO app.section_staff_assignments (
         school_id, section_id, account_id, role_type, valid_from, assigned_by, status, version
       ) VALUES ($1, $2, $3, 'TUTOR', '2026-01-01', $4, 'ACTIVE', 1)`,
      [schoolId, section2Id, otherTutorAccountId, adminAccountId]
    );

    // Estudiantes: student1 en Sección 1; student2 en Sección 2
    const s1Res = await pool.query(
      `INSERT INTO app.students (school_id, code, given_names, family_names, status, version)
       VALUES ($1, 'ALU-COR03-1', 'Daniel', 'Rojas', 'ACTIVE', 1)
       RETURNING id`,
      [schoolId]
    );
    student1Id = s1Res.rows[0].id;

    const s2Res = await pool.query(
      `INSERT INTO app.students (school_id, code, given_names, family_names, status, version)
       VALUES ($1, 'ALU-COR03-2', 'Elena', 'Vera', 'ACTIVE', 1)
       RETURNING id`,
      [schoolId]
    );
    student2Id = s2Res.rows[0].id;

    await pool.query(
      `INSERT INTO app.enrollments (school_id, academic_year_id, student_id, section_id, valid_from, status, version)
       VALUES ($1, $2, $3, $4, '2026-03-01', 'ACTIVE', 1)`,
      [schoolId, academicYearId, student1Id, section1Id]
    );

    await pool.query(
      `INSERT INTO app.enrollments (school_id, academic_year_id, student_id, section_id, valid_from, status, version)
       VALUES ($1, $2, $3, $4, '2026-03-01', 'ACTIVE', 1)`,
      [schoolId, academicYearId, student2Id, section2Id]
    );

    // Vínculo familiar: guardianAccountId vinculado a student1Id
    const g1Res = await pool.query(
      `INSERT INTO app.guardians (school_id, account_id, given_names, family_names, document_type, document_number, phone, email, status, version)
       VALUES ($1, $2, 'Apoderado', 'Familia', 'DNI', '44112277', '999111777', 'apod.cor03@test.edu.pe', 'ACTIVE', 1)
       RETURNING id`,
      [schoolId, guardianAccountId]
    );
    const guardian1Id = g1Res.rows[0].id;

    await pool.query(
      `INSERT INTO app.guardian_student_links (school_id, guardian_id, student_id, relationship, is_primary_contact, valid_from, status, version)
       VALUES ($1, $2, $3, 'LEGAL_GUARDIAN', TRUE, '2026-03-01', 'ACTIVE', 1)`,
      [schoolId, guardian1Id, student1Id]
    );

    // Sesión de aula cerrada en fecha 2026-03-02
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
      [schoolId, section1Id, tutorAccountId]
    );
    session1Id = sessRes.rows[0].id;
  });

  describe('TC-COR-03-P: Escenarios Positivos — Exenciones y Desglose de Justificaciones', () => {
    it('debe permitir a ADMIN y a Tutor registrar exenciones previas y listarlas según ámbito de autorización', async () => {
      // 1. ADMIN registra exención en GATE para student1
      const exGate = await correctionService.createExemption(adminAccountId, schoolId, {
        studentId: student1Id,
        context: 'GATE',
        from: '2026-03-05',
        to: '2026-03-10',
        reason: 'Permiso médico de rehabilitación ambulatoria otorgado por dirección',
      });
      expect(exGate.ok).toBe(true);
      expect(exGate.id).toBeDefined();

      // 2. Tutor de sección 1 registra exención en CLASS para student1
      const exClass = await correctionService.createExemption(tutorAccountId, schoolId, {
        studentId: student1Id,
        context: 'CLASS',
        from: '2026-03-05',
        to: '2026-03-06',
        reason: 'Representación deportiva escolar en torneo regional intercolegios',
      });
      expect(exClass.ok).toBe(true);
      expect(exClass.id).toBeDefined();

      // 3. Listado por parte de ADMIN: ve ambas exenciones
      const adminList = await correctionService.listExemptions(adminAccountId, schoolId, {
        studentId: student1Id,
      });
      expect(adminList.items.length).toBe(2);

      // 4. Listado por parte de Tutor: ve las exenciones de los alumnos de su sección
      const tutorList = await correctionService.listExemptions(tutorAccountId, schoolId);
      expect(tutorList.items.some((e) => e.id === exClass.id)).toBe(true);

      // 5. Listado por parte de Apoderado: ve solo las exenciones de su hijo
      const guardianList = await correctionService.listExemptions(guardianAccountId, schoolId);
      expect(guardianList.items.every((e) => e.studentId === student1Id)).toBe(true);
    });

    it('debe permitir revocar una exención mediante revokeExemption con control de concurrencia y auditoría', async () => {
      const ex = await correctionService.createExemption(adminAccountId, schoolId, {
        studentId: student1Id,
        context: 'CLASS',
        from: '2026-03-15',
        to: '2026-03-16',
        reason: 'Exención previa para trámite consular programado',
      });

      const revokeResult = await correctionService.revokeExemption(tutorAccountId, schoolId, ex.id, {
        expectedVersion: 1,
        reason: 'Cita consular reprogramada; el alumno asistirá a clases con normalidad',
      });

      expect(revokeResult.ok).toBe(true);

      // Verificar en base de datos
      const res = await pool.query(`SELECT status, version FROM app.exemptions WHERE id = $1`, [ex.id]);
      expect(res.rows[0].status).toBe('REVOKED');
      expect(res.rows[0].version).toBe(2);

      // Verificar evento de auditoría
      const auditRes = await pool.query(
        `SELECT * FROM app.audit_events WHERE object_type = 'EXEMPTION' AND object_id = $1`,
        [ex.id]
      );
      expect(auditRes.rows.some((a) => a.action === 'EXEMPTION_REVOKED')).toBe(true);
    });

    it('REGLA CRÍTICA: ausencia justificada SIGUE en total de ausencias con desglose explícito', async () => {
      // Simular historial de asistencia de Daniel Rojas (student1) en una semana:
      // Día 1 (2026-03-02): Presente puntual
      // Día 2 (2026-03-03): Presente tarde
      // Día 3 (2026-03-04): Ausente SIN justificar (justification: NONE)
      // Día 4 (2026-03-05): Ausente JUSTIFICADO (justification: JUSTIFIED)
      // Día 5 (2026-03-06): Exento por permiso previo (presence: EXEMPT)

      const sessionIds: string[] = [session1Id];
      const otherDays = ['2026-03-03', '2026-03-04', '2026-03-05', '2026-03-06'];
      for (const d of otherDays) {
        const sRes = await pool.query(
          `INSERT INTO app.class_sessions (
             school_id, section_id, school_day, state, quality_status, owner_id, opened_by, closed_by, ownership_version, closure_cycle, opened_at, closed_at, version
           ) VALUES ($1, $2, $3, 'CLOSED', 'NORMAL', $4, $4, $4, 1, 1, $5, $6, 1) RETURNING id`,
          [schoolId, section1Id, d, tutorAccountId, `${d}T13:00:00Z`, `${d}T15:30:00Z`]
        );
        sessionIds.push(sRes.rows[0].id);
      }

      await pool.query(
        `INSERT INTO app.class_results (school_id, session_id, student_id, school_day, presence, punctuality, justification, method, status)
         VALUES 
           ($1, $2, $3, '2026-03-02', 'PRESENT', 'ON_TIME', 'NONE', 'QR', 'ACTIVE'),
           ($1, $4, $3, '2026-03-03', 'PRESENT', 'LATE', 'NONE', 'MANUAL', 'ACTIVE'),
           ($1, $5, $3, '2026-03-04', 'ABSENT', 'UNDETERMINED', 'NONE', 'SYSTEM_CLOSURE', 'ACTIVE'),
           ($1, $6, $3, '2026-03-05', 'ABSENT', 'UNDETERMINED', 'JUSTIFIED', 'SYSTEM_CLOSURE', 'ACTIVE'),
           ($1, $7, $3, '2026-03-06', 'EXEMPT', 'UNDETERMINED', 'NONE', 'SYSTEM_CLOSURE', 'ACTIVE')`,
        [schoolId, sessionIds[0], student1Id, sessionIds[1], sessionIds[2], sessionIds[3], sessionIds[4]]
      );

      const summary = await correctionService.getAttendanceSummary(tutorAccountId, schoolId, {
        studentId: student1Id,
        context: 'CLASS',
        from: '2026-03-02',
        to: '2026-03-06',
      });

      // 1. Verificación del desglose:
      expect(summary.presentOrEntry).toBe(2); // 1 puntual + 1 tarde
      expect(summary.onTime).toBe(1);
      expect(summary.late).toBe(1);
      expect(summary.exempt).toBe(1);

      // 2. ACEPTACIÓN POSITIVA NORMATIVA:
      // "Ausencia justificada sigue en total de ausencias con desglose."
      // Total de ausencias (absentOrNoEntry) debe ser 2 (1 injustificada + 1 justificada)
      expect(summary.absentOrNoEntry).toBe(2);
      // Desglose de ausencias justificadas debe ser 1
      expect(summary.justifiedAbsences).toBe(1);

      // Total esperado para ratio = presentes (2) + ausentes totales (2) = 4 (el exento no reduce el ratio)
      expect(summary.rate).toBe(0.5); // 2/4 = 50%
    });
  });

  describe('TC-COR-03-N: Escenarios Negativos y Reglas Obligatorias', () => {
    it('DEC-18: no cuenta dos veces una lista si cambia un resultado durante la consulta', async () => {
      const session = await pool.query(
        `INSERT INTO app.class_sessions (school_id, section_id, school_day, state, quality_status, owner_id, version)
         VALUES ($1, $2, '2026-03-12', 'OPEN', 'NORMAL', $3, 1) RETURNING id`,
        [schoolId, section1Id, tutorAccountId]
      );
      await pool.query(
        `INSERT INTO app.class_roster (school_id, session_id, student_id, enrollment_snapshot, exempt)
         VALUES ($1, $2, $3, '{}'::jsonb, FALSE)`,
        [schoolId, session.rows[0].id, student1Id]
      );
      await pool.query(
        `INSERT INTO app.class_results (school_id, session_id, student_id, school_day, presence, punctuality, time_source, method)
         VALUES ($1, $2, $3, '2026-03-12', 'PRESENT', 'UNDETERMINED', 'NONE', 'MANUAL')`,
        [schoolId, session.rows[0].id, student1Id]
      );
      const query = pool.query.bind(pool) as (...args: any[]) => Promise<any>;
      let interleaved = false;
      const spy = vi.spyOn(pool, 'query').mockImplementation((async (...args: any[]) => {
        const result = await query(...args);
        if (!interleaved && typeof args[0] === 'string' && args[0].includes('FROM app.class_results r')) {
          interleaved = true;
          await query(`UPDATE app.class_results SET status = 'INVALIDATED', presence = 'INVALIDATED' WHERE session_id = $1 AND student_id = $2`, [session.rows[0].id, student1Id]);
        }
        return result;
      }) as any);
      try {
        const summary = await correctionService.getAttendanceSummary(tutorAccountId, schoolId, {
          studentId: student1Id, context: 'CLASS', from: '2026-03-12', to: '2026-03-12',
        });
        expect(interleaved).toBe(true);
        expect(summary.presentOrEntry).toBe(1);
        expect(summary.pendingOrReview).toBe(0);
      } finally {
        spy.mockRestore();
      }
    });

    it('DEC-18: distingue no registrado en lista cerrada de una lista pendiente', async () => {
      for (const [day, state] of [['2026-03-10', 'CLOSED'], ['2026-03-11', 'OPEN']] as const) {
        const session = await pool.query(
          `INSERT INTO app.class_sessions (school_id, section_id, school_day, state, quality_status, owner_id, version)
           VALUES ($1, $2, $3, $4, 'NORMAL', $5, 1) RETURNING id`,
          [schoolId, section1Id, day, state, tutorAccountId]
        );
        await pool.query(
          `INSERT INTO app.class_roster (school_id, session_id, student_id, enrollment_snapshot, exempt)
           VALUES ($1, $2, $3, '{}'::jsonb, FALSE)`,
          [schoolId, session.rows[0].id, student1Id]
        );
      }
      const summary = await correctionService.getAttendanceSummary(tutorAccountId, schoolId, {
        studentId: student1Id, context: 'CLASS', from: '2026-03-10', to: '2026-03-11',
      });
      expect(summary.notRegistered).toBe(1);
      expect(summary.pendingOrReview).toBe(1);
      expect(summary.absentOrNoEntry).toBe(0);
      expect(summary.late).toBe(0);
      expect(summary.rate).toBeNull();
    });

    it('REGLA OBLIGATORIA: justificar una ausencia NO la transforma en presencia (presentOrEntry inalterado)', async () => {
      // Sesión para día 2026-03-09
      const s09 = await pool.query(
        `INSERT INTO app.class_sessions (
           school_id, section_id, school_day, state, quality_status, owner_id, opened_by, closed_by, ownership_version, closure_cycle, opened_at, closed_at, version
         ) VALUES ($1, $2, '2026-03-09', 'CLOSED', 'NORMAL', $3, $3, $3, 1, 1, '2026-03-09T13:00:00Z', '2026-03-09T15:30:00Z', 1) RETURNING id`,
        [schoolId, section1Id, tutorAccountId]
      );
      const session09Id = s09.rows[0].id;

      // Alumno con 1 falta no justificada
      await pool.query(
        `INSERT INTO app.class_results (school_id, session_id, student_id, school_day, presence, punctuality, justification, method, status)
         VALUES ($1, $2, $3, '2026-03-09', 'ABSENT', 'UNDETERMINED', 'NONE', 'SYSTEM_CLOSURE', 'ACTIVE')`,
        [schoolId, session09Id, student1Id]
      );

      const initialSummary = await correctionService.getAttendanceSummary(tutorAccountId, schoolId, {
        studentId: student1Id,
        context: 'CLASS',
        from: '2026-03-09',
        to: '2026-03-09',
      });
      expect(initialSummary.presentOrEntry).toBe(0);
      expect(initialSummary.absentOrNoEntry).toBe(1);
      expect(initialSummary.justifiedAbsences).toBe(0);

      // Ahora se justifica la ausencia
      await pool.query(
        `UPDATE app.class_results
         SET justification = 'JUSTIFIED'
         WHERE session_id = $1 AND student_id = $2 AND school_day = '2026-03-09'`,
        [session09Id, student1Id]
      );

      const postSummary = await correctionService.getAttendanceSummary(tutorAccountId, schoolId, {
        studentId: student1Id,
        context: 'CLASS',
        from: '2026-03-09',
        to: '2026-03-09',
      });

      // INVARIANTE: La presencia NO aumentó; sigue en 0
      expect(postSummary.presentOrEntry).toBe(0);
      // INVARIANTE: Sigue contando en el total de ausencias
      expect(postSummary.absentOrNoEntry).toBe(1);
      // Se desglosa como justificada
      expect(postSummary.justifiedAbsences).toBe(1);
    });

    it('REGLA OBLIGATORIA: tutor NO puede otorgar exenciones que incluyan el contexto de puerta (GATE o BOTH)', async () => {
      // Tutor intenta crear exención en GATE
      await expect(
        correctionService.createExemption(tutorAccountId, schoolId, {
          studentId: student1Id,
          context: 'GATE',
          from: '2026-03-10',
          to: '2026-03-12',
          reason: 'Tutor intentando exonerar ingreso en puerta principal',
        })
      ).rejects.toThrow(ForbiddenError);

      // Tutor intenta crear exención en BOTH
      await expect(
        correctionService.createExemption(tutorAccountId, schoolId, {
          studentId: student1Id,
          context: 'BOTH',
          from: '2026-03-10',
          to: '2026-03-12',
          reason: 'Tutor intentando exonerar tanto puerta como aula',
        })
      ).rejects.toThrow(ForbiddenError);
    });

    it('REGLA OBLIGATORIA: tutor de sección ajena NO puede otorgar exenciones para estudiantes de otro grupo', async () => {
      // otherTutorAccountId es tutor de sección 2; student1Id pertenece a sección 1
      await expect(
        correctionService.createExemption(otherTutorAccountId, schoolId, {
          studentId: student1Id,
          context: 'CLASS',
          from: '2026-03-10',
          to: '2026-03-12',
          reason: 'Tutor de 5to B intentando exonerar a un alumno de 5to A',
        })
      ).rejects.toThrow(ForbiddenError);
    });

    it('debe rechazar con ValidationError si la fecha inicial (from) es posterior a la final (to)', async () => {
      await expect(
        correctionService.createExemption(adminAccountId, schoolId, {
          studentId: student1Id,
          context: 'CLASS',
          from: '2026-03-20',
          to: '2026-03-10', // Fecha invertida
          reason: 'Exención con rango de fechas inválido para prueba de validación',
        })
      ).rejects.toThrow(ValidationError);
    });

    it('debe rechazar con ConflictError si se intenta revocar una exención con expectedVersion desfasada', async () => {
      const ex = await correctionService.createExemption(adminAccountId, schoolId, {
        studentId: student1Id,
        context: 'CLASS',
        from: '2026-03-25',
        to: '2026-03-26',
        reason: 'Exención para prueba de concurrencia optimista en revocación',
      });

      await expect(
        correctionService.revokeExemption(adminAccountId, schoolId, ex.id, {
          expectedVersion: 99, // Desfasada
          reason: 'Intento con expectedVersion errónea para validar 409',
        })
      ).rejects.toThrow(ConflictError);
    });

    it('debe rechazar con ConflictError si se intenta revocar una exención que ya fue revocada', async () => {
      const ex = await correctionService.createExemption(adminAccountId, schoolId, {
        studentId: student1Id,
        context: 'CLASS',
        from: '2026-03-25',
        to: '2026-03-26',
        reason: 'Exención para prueba de revocación duplicada',
      });

      // 1. Revocar por primera vez
      await correctionService.revokeExemption(adminAccountId, schoolId, ex.id, {
        expectedVersion: 1,
        reason: 'Primera revocación legítima por coordinación',
      });

      // 2. Intentar revocar nuevamente
      await expect(
        correctionService.revokeExemption(adminAccountId, schoolId, ex.id, {
          expectedVersion: 2,
          reason: 'Segundo intento de revocación sobre exención ya revocada',
        })
      ).rejects.toThrow(ConflictError);
    });

    it('debe rechazar con ForbiddenError si un apoderado intenta otorgar una exención', async () => {
      await expect(
        correctionService.createExemption(guardianAccountId, schoolId, {
          studentId: student1Id,
          context: 'CLASS',
          from: '2026-03-20',
          to: '2026-03-21',
          reason: 'Apoderado intentando crearse una exención de manera no autorizada',
        })
      ).rejects.toThrow(ForbiddenError);
    });
  });
});
