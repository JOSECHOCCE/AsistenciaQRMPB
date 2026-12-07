import { describe, it, expect, beforeEach } from 'vitest';
import { randomUUID } from 'node:crypto';
import { getAppPool } from '../../src/server/db/pool.js';
import { cleanSchoolData } from '../helpers/clean_school.js';
import { ControlledTestClock } from '../../src/server/utils/clock.js';
import { AuthService } from '../../src/server/auth/auth_service.js';
import { CorrectionService } from '../../src/server/corrections/correction_service.js';
import { ClassroomService } from '../../src/server/classroom/classroom_service.js';
import {
  ForbiddenError,
  NotFoundError,
  ValidationError,
  ConflictError,
} from '../../src/server/contracts/errors.js';

const pool = getAppPool();

describe('T-COR-04: Enmienda de padrón (RF-COR-04, TC-COR-04-P/N)', () => {
  let clock: ControlledTestClock;
  let authService: AuthService;
  let correctionService: CorrectionService;
  let classroomService: ClassroomService;

  const schoolId = '00000000-0000-4000-8000-000000000084';
  const adminEmail = 'admin.cor04@colegio-test.edu.pe';
  const teacherEmail = 'profesor.cor04@colegio-test.edu.pe';

  let adminAccountId: string;
  let teacherAccountId: string;

  let academicYearId: string;
  let levelId: string;
  let shiftId: string;
  let section1Id: string;
  let section2Id: string;

  let student1Id: string; // En sección 1, presente
  let student2Id: string; // Omitido, a agregar
  let student3Id: string; // En sección 1, a remover
  let student4Id: string; // En sección 2, con asistencia activa en sección 2

  let session1Id: string; // Sesión de sección 1
  let session2Id: string; // Sesión de sección 2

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
    clock = new ControlledTestClock('2026-05-18T14:00:00.000Z');
    authService = new AuthService(pool, clock, 'test-secret-key-for-session-tokens-min-32-chars');
    correctionService = new CorrectionService(pool, clock, authService);
    classroomService = new ClassroomService(pool, clock, authService);

    // 1. Escuela
    await pool.query(
      `INSERT INTO app.schools (id, name, timezone, status, support_contact, version)
       VALUES ($1, 'Colegio Enmiendas Test', 'America/Lima', 'ACTIVE', 'soporte@cor04.edu.pe', 1)
       ON CONFLICT (id) DO NOTHING`,
      [schoolId]
    );

    // 2. Limpieza
    await cleanSchoolData(pool, schoolId);
    await pool.query(`DELETE FROM app.audit_events WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.outbox_events WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.roster_amendment_previews WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.idempotency_records WHERE actor_id IN (SELECT id FROM app.accounts WHERE email LIKE '%cor04%')`).catch(() => {});
    await pool.query(`DELETE FROM app.class_results WHERE session_id IN (SELECT id FROM app.class_sessions WHERE school_id = $1)`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.class_roster WHERE session_id IN (SELECT id FROM app.class_sessions WHERE school_id = $1)`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.class_sessions WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.section_staff_assignments WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.enrollments WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.students WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.sections WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.shifts WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.grades WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.levels WHERE school_id = $1`, [schoolId]).catch(() => {});
    await pool.query(`DELETE FROM app.academic_years WHERE school_id = $1`, [schoolId]).catch(() => {});

    // 3. Cuentas
    const adminAcc = await createAccount(adminEmail, 'AdminPassCor04!', 'ADMIN', 'Admin', 'Enmiendas');
    adminAccountId = adminAcc.id;

    const teacherAcc = await createAccount(teacherEmail, 'TeacherPassCor04!', 'TEACHER', 'Docente', 'Aula');
    teacherAccountId = teacherAcc.id;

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
       VALUES ($1, 'Secundaria', 'SEC-04', 1)
       RETURNING id`,
      [schoolId]
    );
    levelId = levRes.rows[0].id;

    const shiftRes = await pool.query(
      `INSERT INTO app.shifts (school_id, level_id, name, code, version)
       VALUES ($1, $2, 'Turno Tarde', 'TT-04', 1)
       RETURNING id`,
      [schoolId, levelId]
    );
    shiftId = shiftRes.rows[0].id;

    const gradeRes = await pool.query(
      `INSERT INTO app.grades (school_id, level_id, name, code, version)
       VALUES ($1, $2, 'Tercero de Secundaria', '3S-04', 1)
       RETURNING id`,
      [schoolId, levelId]
    );
    const gradeId = gradeRes.rows[0].id;

    const sec1Res = await pool.query(
      `INSERT INTO app.sections (school_id, academic_year_id, grade_id, shift_id, name, code, version)
       VALUES ($1, $2, $3, $4, 'Sección 3A', '3A-04', 1)
       RETURNING id`,
      [schoolId, academicYearId, gradeId, shiftId]
    );
    section1Id = sec1Res.rows[0].id;

    const sec2Res = await pool.query(
      `INSERT INTO app.sections (school_id, academic_year_id, grade_id, shift_id, name, code, version)
       VALUES ($1, $2, $3, $4, 'Sección 3B', '3B-04', 1)
       RETURNING id`,
      [schoolId, academicYearId, gradeId, shiftId]
    );
    section2Id = sec2Res.rows[0].id;

    // 5. Estudiantes
    const st1 = await pool.query(
      `INSERT INTO app.students (school_id, code, given_names, family_names, status, version)
       VALUES ($1, 'ALU-04-01', 'Carlos', 'Benitez', 'ACTIVE', 1) RETURNING id`,
      [schoolId]
    );
    student1Id = st1.rows[0].id;

    const st2 = await pool.query(
      `INSERT INTO app.students (school_id, code, given_names, family_names, status, version)
       VALUES ($1, 'ALU-04-02', 'Diana', 'Campos', 'ACTIVE', 1) RETURNING id`,
      [schoolId]
    );
    student2Id = st2.rows[0].id;

    const st3 = await pool.query(
      `INSERT INTO app.students (school_id, code, given_names, family_names, status, version)
       VALUES ($1, 'ALU-04-03', 'Eduardo', 'Flores', 'ACTIVE', 1) RETURNING id`,
      [schoolId]
    );
    student3Id = st3.rows[0].id;

    const st4 = await pool.query(
      `INSERT INTO app.students (school_id, code, given_names, family_names, status, version)
       VALUES ($1, 'ALU-04-04', 'Fernanda', 'Gutierrez', 'ACTIVE', 1) RETURNING id`,
      [schoolId]
    );
    student4Id = st4.rows[0].id;

    // 6. Matrículas iniciales
    await pool.query(
      `INSERT INTO app.enrollments (school_id, academic_year_id, section_id, student_id, valid_from, status, version)
       VALUES ($1, $2, $3, $4, '2026-03-01', 'ACTIVE', 1),
              ($1, $2, $3, $5, '2026-03-01', 'ACTIVE', 1),
              ($1, $2, $6, $7, '2026-03-01', 'ACTIVE', 1)`,
      [schoolId, academicYearId, section1Id, student1Id, student3Id, section2Id, student4Id]
    );

    // 7. Sesiones de aula para la jornada '2026-05-18'
    const sess1Res = await pool.query(
      `INSERT INTO app.class_sessions (
         school_id, section_id, school_day, state, quality_status, owner_id, ownership_version, version
       ) VALUES ($1, $2, '2026-05-18', 'OPEN', 'NORMAL', $3, 1, 1)
       RETURNING id`,
      [schoolId, section1Id, teacherAccountId]
    );
    session1Id = sess1Res.rows[0].id;

    const sess2Res = await pool.query(
      `INSERT INTO app.class_sessions (
         school_id, section_id, school_day, state, quality_status, owner_id, ownership_version, version
       ) VALUES ($1, $2, '2026-05-18', 'OPEN', 'NORMAL', $3, 1, 1)
       RETURNING id`,
      [schoolId, section2Id, teacherAccountId]
    );
    session2Id = sess2Res.rows[0].id;

    // Padrón esperado inicial de session1 (student1 y student3)
    await pool.query(
      `INSERT INTO app.class_roster (session_id, school_id, student_id, enrollment_snapshot, exempt, version)
       VALUES ($1, $2, $3, '{"studentId":"${student1Id}","code":"ALU-04-01"}'::jsonb, FALSE, 1),
              ($1, $2, $4, '{"studentId":"${student3Id}","code":"ALU-04-03"}'::jsonb, FALSE, 1)`,
      [session1Id, schoolId, student1Id, student3Id]
    );

    // Padrón esperado inicial de session2 (student4)
    await pool.query(
      `INSERT INTO app.class_roster (session_id, school_id, student_id, enrollment_snapshot, exempt, version)
       VALUES ($1, $2, $3, '{"studentId":"${student4Id}","code":"ALU-04-04"}'::jsonb, FALSE, 1)`,
      [session2Id, schoolId, student4Id]
    );

    // Resultado activo para student1 en session1 (PRESENTE)
    await pool.query(
      `INSERT INTO app.class_results (
         school_id, session_id, student_id, school_day, presence, punctuality, justification, method, time_source, status, version
       ) VALUES ($1, $2, $3, '2026-05-18', 'PRESENT', 'ON_TIME', 'NONE', 'QR', 'SERVER_OBSERVED', 'ACTIVE', 1)`,
      [schoolId, session1Id, student1Id]
    );

    // Resultado activo para student3 en session1 (PRESENTE, que será removido)
    await pool.query(
      `INSERT INTO app.class_results (
         school_id, session_id, student_id, school_day, presence, punctuality, justification, method, time_source, status, version
       ) VALUES ($1, $2, $3, '2026-05-18', 'PRESENT', 'LATE', 'NONE', 'MANUAL', 'SERVER_OBSERVED', 'ACTIVE', 1)`,
      [schoolId, session1Id, student3Id]
    );

    // Resultado activo para student4 en session2 (PRESENTE en sección 2)
    await pool.query(
      `INSERT INTO app.class_results (
         school_id, session_id, student_id, school_day, presence, punctuality, justification, method, time_source, status, version
       ) VALUES ($1, $2, $3, '2026-05-18', 'PRESENT', 'ON_TIME', 'NONE', 'QR', 'SERVER_OBSERVED', 'ACTIVE', 1)`,
      [schoolId, session2Id, student4Id]
    );
  });

  describe('TC-COR-04-P: Escenarios positivos de enmienda de padrón', () => {
    it('genera preview identificando alumnos añadidos, removidos y registros afectados', async () => {
      const preview = await correctionService.previewRosterAmendment(
        adminAccountId,
        schoolId,
        session1Id,
        {
          expectedVersion: 1,
          addStudentIds: [student2Id],
          removeStudentIds: [student3Id],
          reason: 'Corrección de nómina: Diana Campos fue matriculada y Eduardo Flores trasladado',
        }
      );

      expect(preview.id).toBeDefined();
      expect(preview.sessionId).toBe(session1Id);
      expect(preview.expectedVersion).toBe(1);
      expect(preview.added).toHaveLength(1);
      expect(preview.added[0].id).toBe(student2Id);
      expect(preview.added[0].displayName).toBe('Campos, Diana');
      expect(preview.removed).toHaveLength(1);
      expect(preview.removed[0].id).toBe(student3Id);
      expect(preview.removed[0].displayName).toBe('Flores, Eduardo');

      // student3 tiene un resultado activo en session1, por lo que su recordId debe estar en affectedRecords
      expect(preview.affectedRecords).toHaveLength(1);
      expect(preview.expiresAt).toBeDefined();
    });

    it('aplica enmienda en sesión abierta: añade alumno a padrón, remueve estudiante e invalida su resultado', async () => {
      const preview = await correctionService.previewRosterAmendment(
        adminAccountId,
        schoolId,
        session1Id,
        {
          expectedVersion: 1,
          addStudentIds: [student2Id],
          removeStudentIds: [student3Id],
          reason: 'Ajuste de padrón por secretaría académica según memorando 104',
        }
      );

      const updatedSession = await correctionService.commitRosterAmendment(
        adminAccountId,
        schoolId,
        session1Id,
        {
          amendmentPreviewId: preview.id,
          expectedVersion: 1,
        }
      );

      expect(updatedSession.version).toBe(2);
      expect(updatedSession.rosterVersion).toBe(2);

      // Verificar que student2 está ahora en el padrón de session1
      const r2 = await pool.query(
        `SELECT * FROM app.class_roster WHERE session_id = $1 AND student_id = $2`,
        [session1Id, student2Id]
      );
      expect(r2.rows).toHaveLength(1);
      const snapshot = r2.rows[0].enrollment_snapshot;
      expect(snapshot.amended).toBe(true);

      // Verificar que student3 ya no está en el padrón de session1
      const r3 = await pool.query(
        `SELECT * FROM app.class_roster WHERE session_id = $1 AND student_id = $2`,
        [session1Id, student3Id]
      );
      expect(r3.rows).toHaveLength(0);

      // Verificar que el resultado de asistencia de student3 quedó INVALIDATED
      const res3 = await pool.query(
        `SELECT presence, status, observation FROM app.class_results WHERE session_id = $1 AND student_id = $2`,
        [session1Id, student3Id]
      );
      expect(res3.rows).toHaveLength(1);
      expect(res3.rows[0].status).toBe('INVALIDATED');
      expect(res3.rows[0].presence).toBe('INVALIDATED');
      expect(res3.rows[0].observation).toContain('Invalidado por enmienda de padrón');

      // Verificar evento de auditoría
      const audit = await pool.query(
        `SELECT * FROM app.audit_events WHERE school_id = $1 AND object_id = $2 AND action = 'ROSTER_AMENDMENT_COMMITTED'`,
        [schoolId, session1Id]
      );
      expect(audit.rows).toHaveLength(1);
      const auditDetails = typeof audit.rows[0].details === 'string' ? JSON.parse(audit.rows[0].details) : audit.rows[0].details;
      expect(auditDetails.previewId).toBe(preview.id);

      // Verificar outbox event
      const outbox = await pool.query(
        `SELECT * FROM app.outbox_events WHERE aggregate_id = $1 AND event_type = 'ClassroomRosterAmended.v1'`,
        [session1Id]
      );
      expect(outbox.rows).toHaveLength(1);
    });

    it('Aceptación positiva: Alta omitida en sesión CERRADA se añade con historia de quién corrigió y por qué', async () => {
      // 1. Cerrar session1
      await pool.query(
        `UPDATE app.class_sessions
         SET state = 'CLOSED', closed_at = NOW(), version = 5
         WHERE id = $1`,
        [session1Id]
      );

      // 2. Generar preview para añadir alumna omitida student2
      const preview = await correctionService.previewRosterAmendment(
        adminAccountId,
        schoolId,
        session1Id,
        {
          expectedVersion: 5,
          addStudentIds: [student2Id],
          removeStudentIds: [],
          reason: 'Alumna Diana Campos incorporada por regularización extemporánea de matrícula',
        }
      );

      // 3. Confirmar enmienda
      const committed = await correctionService.commitRosterAmendment(
        adminAccountId,
        schoolId,
        session1Id,
        {
          amendmentPreviewId: preview.id,
          expectedVersion: 5,
        }
      );

      expect(committed.state).toBe('CLOSED');
      expect(committed.version).toBe(6);

      // 4. Verificar que el resultado de asistencia se generó con la historia requerida
      const resultRes = await pool.query(
        `SELECT presence, time_source, actor_id, observation, status
         FROM app.class_results
         WHERE session_id = $1 AND student_id = $2`,
        [session1Id, student2Id]
      );

      expect(resultRes.rows).toHaveLength(1);
      const resRow = resultRes.rows[0];
      expect(resRow.presence).toBe('PRESENT');
      expect(resRow.time_source).toBe('DECLARED_CORRECTION');
      expect(resRow.actor_id).toBe(adminAccountId);
      expect(resRow.status).toBe('ACTIVE');
      expect(resRow.observation).toContain(`Enmienda de padrón autorizada por ${adminAccountId}`);
      expect(resRow.observation).toContain('Diana Campos incorporada por regularización extemporánea');
    });

    it('soporta replay idempotente en preview y commit con Idempotency-Key', async () => {
      const idemKeyPreview = randomUUID();
      const preview1 = await correctionService.previewRosterAmendment(
        adminAccountId,
        schoolId,
        session1Id,
        {
          expectedVersion: 1,
          addStudentIds: [student2Id],
          removeStudentIds: [],
          reason: 'Enmienda con clave de idempotencia verificable',
        },
        { idempotencyKey: idemKeyPreview }
      );

      const preview2 = await correctionService.previewRosterAmendment(
        adminAccountId,
        schoolId,
        session1Id,
        {
          expectedVersion: 1,
          addStudentIds: [student2Id],
          removeStudentIds: [],
          reason: 'Enmienda con clave de idempotencia verificable',
        },
        { idempotencyKey: idemKeyPreview }
      );

      expect(preview2.id).toBe(preview1.id);

      const idemKeyCommit = randomUUID();
      const commit1 = await correctionService.commitRosterAmendment(
        adminAccountId,
        schoolId,
        session1Id,
        {
          amendmentPreviewId: preview1.id,
          expectedVersion: 1,
        },
        { idempotencyKey: idemKeyCommit }
      );

      const commit2 = await correctionService.commitRosterAmendment(
        adminAccountId,
        schoolId,
        session1Id,
        {
          amendmentPreviewId: preview1.id,
          expectedVersion: 1,
        },
        { idempotencyKey: idemKeyCommit }
      );

      expect(commit2.version).toBe(commit1.version);
    });

    it('funciona idénticamente cuando se invoca desde ClassroomService', async () => {
      const preview = await classroomService.previewRosterAmendment(
        adminAccountId,
        schoolId,
        session1Id,
        {
          expectedVersion: 1,
          addStudentIds: [student2Id],
          removeStudentIds: [],
          reason: 'Invocación desde ClassroomService para verificar interoperabilidad',
        }
      );

      expect(preview.id).toBeDefined();

      const committed = await classroomService.commitRosterAmendment(
        adminAccountId,
        schoolId,
        session1Id,
        {
          amendmentPreviewId: preview.id,
          expectedVersion: 1,
        }
      );

      expect(committed.version).toBe(2);
    });
  });

  describe('TC-COR-04-N: Escenarios negativos y de fallo obligatorio', () => {
    it('rechaza llamada de no administrador (TEACHER) con ForbiddenError', async () => {
      await expect(
        correctionService.previewRosterAmendment(
          teacherAccountId,
          schoolId,
          session1Id,
          {
            expectedVersion: 1,
            addStudentIds: [student2Id],
            removeStudentIds: [],
            reason: 'Intento de docente no autorizado para enmendar nómina',
          }
        )
      ).rejects.toThrow(ForbiddenError);

      await expect(
        correctionService.commitRosterAmendment(
          teacherAccountId,
          schoolId,
          session1Id,
          {
            amendmentPreviewId: randomUUID(),
            expectedVersion: 1,
          }
        )
      ).rejects.toThrow(ForbiddenError);
    });

    it('rechaza preview con expectedVersion desactualizada (VERSION_CONFLICT)', async () => {
      await expect(
        correctionService.previewRosterAmendment(
          adminAccountId,
          schoolId,
          session1Id,
          {
            expectedVersion: 99,
            addStudentIds: [student2Id],
            removeStudentIds: [],
            reason: 'Versión obsoleta esperada en preview',
          }
        )
      ).rejects.toThrow(ConflictError);
    });

    it('rechaza commit con expectedVersion desactualizada (VERSION_CONFLICT)', async () => {
      const preview = await correctionService.previewRosterAmendment(
        adminAccountId,
        schoolId,
        session1Id,
        {
          expectedVersion: 1,
          addStudentIds: [student2Id],
          removeStudentIds: [],
          reason: 'Preview generado con versión 1',
        }
      );

      await expect(
        correctionService.commitRosterAmendment(
          adminAccountId,
          schoolId,
          session1Id,
          {
            amendmentPreviewId: preview.id,
            expectedVersion: 2, // Sesión está en version 1
          }
        )
      ).rejects.toThrow(ConflictError);
    });

    it('Negativo/fallo obligatorio: No sustituye ni duplica alumno con asistencia en dos aulas el mismo día', async () => {
      // student4 ya tiene asistencia ACTIVA en session2 el día '2026-05-18'
      // 1. Preview detecta a student4 como registro en conflicto en affectedRecords
      const preview = await correctionService.previewRosterAmendment(
        adminAccountId,
        schoolId,
        session1Id,
        {
          expectedVersion: 1,
          addStudentIds: [student4Id],
          removeStudentIds: [],
          reason: 'Intento indebido de trasladar estudiante con asistencia ya registrada hoy',
        }
      );

      // El resultado activo de student4 en session2 debe aparecer en affectedRecords
      expect(preview.affectedRecords.length).toBeGreaterThan(0);

      // 2. Commit DEBE RECHAZAR con ConflictError (DUPLICATE_CLASS_ATTENDANCE)
      await expect(
        correctionService.commitRosterAmendment(
          adminAccountId,
          schoolId,
          session1Id,
          {
            amendmentPreviewId: preview.id,
            expectedVersion: 1,
          }
        )
      ).rejects.toThrow(ConflictError);

      // Verificar que la asistencia de student4 en session2 sigue intacta y NO se duplicó en session1
      const resSession2 = await pool.query(
        `SELECT status FROM app.class_results WHERE session_id = $1 AND student_id = $2`,
        [session2Id, student4Id]
      );
      expect(resSession2.rows[0].status).toBe('ACTIVE');

      const resSession1 = await pool.query(
        `SELECT * FROM app.class_results WHERE session_id = $1 AND student_id = $2`,
        [session1Id, student4Id]
      );
      expect(resSession1.rows).toHaveLength(0);
    });

    it('rechaza commit de preview ya consumido (PREVIEW_ALREADY_CONSUMED)', async () => {
      const preview = await correctionService.previewRosterAmendment(
        adminAccountId,
        schoolId,
        session1Id,
        {
          expectedVersion: 1,
          addStudentIds: [student2Id],
          removeStudentIds: [],
          reason: 'Enmienda para probar reintento sin idempotencia',
        }
      );

      // Consumo exitoso
      await correctionService.commitRosterAmendment(
        adminAccountId,
        schoolId,
        session1Id,
        {
          amendmentPreviewId: preview.id,
          expectedVersion: 1,
        }
      );

      // Segundo intento sin clave de idempotencia debe fallar
      await expect(
        correctionService.commitRosterAmendment(
          adminAccountId,
          schoolId,
          session1Id,
          {
            amendmentPreviewId: preview.id,
            expectedVersion: 2,
          }
        )
      ).rejects.toThrow(ConflictError);
    });

    it('rechaza commit de preview expirado (PREVIEW_EXPIRED)', async () => {
      const preview = await correctionService.previewRosterAmendment(
        adminAccountId,
        schoolId,
        session1Id,
        {
          expectedVersion: 1,
          addStudentIds: [student2Id],
          removeStudentIds: [],
          reason: 'Enmienda cuya vigencia expira',
        }
      );

      // Avanzar reloj más de 15 minutos (por ejemplo, 20 minutos)
      clock.advance(20 * 60 * 1000);

      await expect(
        correctionService.commitRosterAmendment(
          adminAccountId,
          schoolId,
          session1Id,
          {
            amendmentPreviewId: preview.id,
            expectedVersion: 1,
          }
        )
      ).rejects.toThrow(ConflictError);
    });

    it('rechaza sesión o preview inexistente con NotFoundError', async () => {
      await expect(
        correctionService.previewRosterAmendment(
          adminAccountId,
          schoolId,
          randomUUID(),
          {
            expectedVersion: 1,
            addStudentIds: [student2Id],
            removeStudentIds: [],
            reason: 'Sesión inexistente',
          }
        )
      ).rejects.toThrow(NotFoundError);

      await expect(
        correctionService.commitRosterAmendment(
          adminAccountId,
          schoolId,
          session1Id,
          {
            amendmentPreviewId: randomUUID(),
            expectedVersion: 1,
          }
        )
      ).rejects.toThrow(NotFoundError);
    });
  });
});
