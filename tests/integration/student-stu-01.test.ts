import { describe, it, expect, beforeEach } from 'vitest';
import { getAppPool } from '../../src/server/db/pool.js';
import { ControlledTestClock } from '../../src/server/utils/clock.js';
import { AuthService } from '../../src/server/auth/auth_service.js';
import { StudentService } from '../../src/server/students/student_service.js';
import {
  ForbiddenError,
  ValidationError,
  ConflictError,
  NotFoundError,
} from '../../src/server/contracts/errors.js';

describe('T-STU-01: Gestión de estudiantes y padrón (RF-STU-01, TC-STU-01-P/N)', () => {
  const pool = getAppPool();
  let clock: ControlledTestClock;
  let authService: AuthService;
  let studentService: StudentService;

  const schoolId = '00000000-0000-4000-8000-000000000007';
  const otherSchoolId = '00000000-0000-4000-8000-000000000008';

  const adminEmail = 'admin.stu01@colegio.edu.pe';
  const adminPassword = 'AdminPasswordStu01!';
  let adminAccountId: string;

  const teacherEmail = 'docente.stu01@colegio.edu.pe';
  let teacherAccountId: string;

  beforeEach(async () => {
    clock = new ControlledTestClock('2026-03-01T08:00:00.000Z');
    authService = new AuthService(pool, clock, 'test-secret-key-for-session-tokens-min-32-chars');
    studentService = new StudentService(pool, clock, authService);

    // 1. Preparar escuelas de prueba
    await pool.query(
      `INSERT INTO app.schools (id, name, timezone, status, support_contact, version)
       VALUES ($1, 'Colegio Estudiantes Test', 'America/Lima', 'ACTIVE', 'soporte@colegio.edu.pe', 1)
       ON CONFLICT (id) DO NOTHING`,
      [schoolId]
    );

    await pool.query(
      `INSERT INTO app.schools (id, name, timezone, status, support_contact, version)
       VALUES ($1, 'Otro Colegio Test', 'America/Lima', 'ACTIVE', 'soporte@otro.edu.pe', 1)
       ON CONFLICT (id) DO NOTHING`,
      [otherSchoolId]
    );

    // 2. Limpiar datos de estudiantes en estas escuelas
    await pool.query(`DELETE FROM app.students WHERE school_id IN ($1, $2)`, [schoolId, otherSchoolId]);

    // 3. Crear cuentas de prueba
    const emails = [adminEmail, teacherEmail];
    await pool.query(
      `DELETE FROM app.account_roles WHERE account_id IN (
        SELECT id FROM app.accounts WHERE email = ANY($1)
      )`,
      [emails]
    );
    await pool.query(`DELETE FROM app.accounts WHERE email = ANY($1)`, [emails]);

    // Admin
    const adminHashed = authService.hashPassword(adminPassword);
    const adminRes = await pool.query(
      `INSERT INTO app.accounts (
        auth_provider, auth_subject, email, given_names, family_names, active, session_epoch, password_hash
      ) VALUES ('LOCAL', $1, $1, 'Admin', 'Stu01', TRUE, 1, $2)
      RETURNING id`,
      [adminEmail, adminHashed]
    );
    adminAccountId = adminRes.rows[0].id;
    await pool.query(
      `INSERT INTO app.account_roles (account_id, school_id, role, valid_from)
       VALUES ($1, $2, 'ADMIN', '2026-01-01')`,
      [adminAccountId, schoolId]
    );

    // Teacher
    const teacherHashed = authService.hashPassword(adminPassword);
    const teacherRes = await pool.query(
      `INSERT INTO app.accounts (
        auth_provider, auth_subject, email, given_names, family_names, active, session_epoch, password_hash
      ) VALUES ('LOCAL', $1, $1, 'Docente', 'Stu01', TRUE, 1, $2)
      RETURNING id`,
      [teacherEmail, teacherHashed]
    );
    teacherAccountId = teacherRes.rows[0].id;
    await pool.query(
      `INSERT INTO app.account_roles (account_id, school_id, role, valid_from)
       VALUES ($1, $2, 'TEACHER', '2026-01-01')`,
      [teacherAccountId, schoolId]
    );
  });

  describe('TC-STU-01-P: Escenario Positivo — Registro, actualización, desactivación y consulta histórica', () => {
    it('debe registrar estudiante con código único, actualizarlo con control de versión y desactivarlo preservando consulta histórica', async () => {
      // 1. Registro de estudiante
      const created = await studentService.createStudent(adminAccountId, schoolId, {
        code: 'EST-2026-001',
        givenNames: 'Carlos Alberto',
        familyNames: 'Mendoza Rojas',
        documentType: 'DNI',
        documentNumber: '72345678',
      });

      expect(created.id).toBeDefined();
      expect(created.schoolId).toBe(schoolId);
      expect(created.code).toBe('EST-2026-001');
      expect(created.givenNames).toBe('Carlos Alberto');
      expect(created.familyNames).toBe('Mendoza Rojas');
      expect(created.documentType).toBe('DNI');
      expect(created.documentNumber).toBe('72345678');
      expect(created.status).toBe('ACTIVE');
      expect(created.version).toBe(1);

      // 2. Consulta individual por ID
      const retrieved = await studentService.getStudent(adminAccountId, schoolId, created.id);
      expect(retrieved).toEqual(created);

      // 3. Listado de estudiantes
      const listRes1 = await studentService.listStudents(adminAccountId, schoolId, {
        status: 'ACTIVE',
        limit: 10,
      });
      expect(listRes1.items.length).toBe(1);
      expect(listRes1.items[0].id).toBe(created.id);

      // 4. Actualización con control de versión optimista (expectedVersion = 1)
      const updated = await studentService.updateStudent(adminAccountId, schoolId, created.id, {
        givenNames: 'Carlos Daniel',
        familyNames: 'Mendoza Rojas',
        documentType: 'DNI',
        documentNumber: '72345679',
        expectedVersion: 1,
        reason: 'Rectificación de segundo nombre y DNI según partida registral',
      });

      expect(updated.id).toBe(created.id);
      expect(updated.givenNames).toBe('Carlos Daniel');
      expect(updated.documentNumber).toBe('72345679');
      expect(updated.version).toBe(2);

      // 5. Desactivación lógica (expectedVersion = 2)
      const deactivated = await studentService.deactivateStudent(adminAccountId, schoolId, created.id, {
        expectedVersion: 2,
        reason: 'Traslado institucional formalizado a otra sede regional',
      });

      expect(deactivated.id).toBe(created.id);
      expect(deactivated.status).toBe('INACTIVE');
      expect(deactivated.version).toBe(3);

      // 6. Consulta histórica preservada: el registro desactivado sigue existiendo y puede consultarse
      const historicalGet = await studentService.getStudent(adminAccountId, schoolId, created.id);
      expect(historicalGet.status).toBe('INACTIVE');
      expect(historicalGet.version).toBe(3);

      // 7. Filtro en listStudents: no aparece en filtro ACTIVE, pero sí en INACTIVE y en listado general
      const activeList = await studentService.listStudents(adminAccountId, schoolId, {
        status: 'ACTIVE',
      });
      expect(activeList.items.length).toBe(0);

      const inactiveList = await studentService.listStudents(adminAccountId, schoolId, {
        status: 'INACTIVE',
      });
      expect(inactiveList.items.length).toBe(1);
      expect(inactiveList.items[0].id).toBe(created.id);

      const allList = await studentService.listStudents(adminAccountId, schoolId, {});
      expect(allList.items.length).toBe(1);
      expect(allList.items[0].id).toBe(created.id);

      // 8. Verificar eventos de auditoría append-only
      const auditRes = await pool.query(
        `SELECT action, reason FROM app.audit_events
         WHERE school_id = $1 AND object_id = $2
         ORDER BY occurred_at ASC`,
        [schoolId, created.id]
      );
      expect(auditRes.rows.length).toBe(3);
      expect(auditRes.rows[0].action).toBe('STUDENT_CREATED');
      expect(auditRes.rows[1].action).toBe('STUDENT_UPDATED');
      expect(auditRes.rows[2].action).toBe('STUDENT_DEACTIVATED');
    });

    it('debe admitir el mismo código de estudiante en colegios distintos sin colisión', async () => {
      // Creación en colegio 1
      const stu1 = await studentService.createStudent(adminAccountId, schoolId, {
        code: 'EST-SHARED-01',
        givenNames: 'Alumno',
        familyNames: 'Colegio Uno',
      });
      expect(stu1.id).toBeDefined();

      // Preparar admin en colegio 2
      await pool.query(
        `INSERT INTO app.account_roles (account_id, school_id, role, valid_from)
         VALUES ($1, $2, 'ADMIN', '2026-01-01')`,
        [adminAccountId, otherSchoolId]
      );

      // Creación en colegio 2 con el mismo código
      const stu2 = await studentService.createStudent(adminAccountId, otherSchoolId, {
        code: 'EST-SHARED-01',
        givenNames: 'Alumno',
        familyNames: 'Colegio Dos',
      });
      expect(stu2.id).toBeDefined();
      expect(stu2.id).not.toBe(stu1.id);
    });

    it('debe filtrar estudiantes por término de búsqueda (search) en código, nombres o documento', async () => {
      await studentService.createStudent(adminAccountId, schoolId, {
        code: 'EST-2026-101',
        givenNames: 'Lucía',
        familyNames: 'Benítez Alva',
        documentNumber: '11223344',
      });
      await studentService.createStudent(adminAccountId, schoolId, {
        code: 'EST-2026-102',
        givenNames: 'Mateo',
        familyNames: 'Navarro Soto',
        documentNumber: '55667788',
      });

      const searchByCode = await studentService.listStudents(adminAccountId, schoolId, { search: '101' });
      expect(searchByCode.items.length).toBe(1);
      expect(searchByCode.items[0].code).toBe('EST-2026-101');

      const searchByName = await studentService.listStudents(adminAccountId, schoolId, { search: 'lucía' });
      expect(searchByName.items.length).toBe(1);
      expect(searchByName.items[0].givenNames).toBe('Lucía');

      const searchByDoc = await studentService.listStudents(adminAccountId, schoolId, { search: '55667788' });
      expect(searchByDoc.items.length).toBe(1);
      expect(searchByDoc.items[0].givenNames).toBe('Mateo');
    });
  });

  describe('TC-STU-01-N: Escenario Negativo — Restricciones, unicidad, versiones y seguridad', () => {
    it('debe rechazar código duplicado en el mismo colegio con ConflictError', async () => {
      await studentService.createStudent(adminAccountId, schoolId, {
        code: 'EST-DUP-01',
        givenNames: 'Primer',
        familyNames: 'Estudiante',
      });

      await expect(
        studentService.createStudent(adminAccountId, schoolId, {
          code: 'EST-DUP-01',
          givenNames: 'Segundo',
          familyNames: 'Estudiante',
        })
      ).rejects.toThrow(ConflictError);
    });

    it('debe rechazar updateStudent si hay desfasaje de expectedVersion con ConflictError', async () => {
      const student = await studentService.createStudent(adminAccountId, schoolId, {
        code: 'EST-VER-01',
        givenNames: 'Version',
        familyNames: 'Test',
      });

      await expect(
        studentService.updateStudent(adminAccountId, schoolId, student.id, {
          givenNames: 'Nuevo Nombre',
          expectedVersion: 99, // Versión incorrecta
          reason: 'Intento de edición con versión desactualizada',
        })
      ).rejects.toThrow(ConflictError);
    });

    it('debe rechazar deactivateStudent si hay desfasaje de expectedVersion con ConflictError', async () => {
      const student = await studentService.createStudent(adminAccountId, schoolId, {
        code: 'EST-VER-02',
        givenNames: 'Version',
        familyNames: 'Test',
      });

      await expect(
        studentService.deactivateStudent(adminAccountId, schoolId, student.id, {
          expectedVersion: 99, // Versión incorrecta
          reason: 'Intento de desactivación con versión desactualizada',
        })
      ).rejects.toThrow(ConflictError);
    });

    it('debe rechazar código de estudiante con caracteres prohibidos o longitud inválida con ValidationError', async () => {
      await expect(
        studentService.createStudent(adminAccountId, schoolId, {
          code: 'AB', // Demasiado corto (<3)
          givenNames: 'Nombre',
          familyNames: 'Apellido',
        })
      ).rejects.toThrow(ValidationError);

      await expect(
        studentService.createStudent(adminAccountId, schoolId, {
          code: 'EST 2026 001', // Espacios prohibidos
          givenNames: 'Nombre',
          familyNames: 'Apellido',
        })
      ).rejects.toThrow(ValidationError);
    });

    it('debe rechazar edición o desactivación con motivo menor a 10 caracteres con ValidationError', async () => {
      const student = await studentService.createStudent(adminAccountId, schoolId, {
        code: 'EST-RSN-01',
        givenNames: 'Motivo',
        familyNames: 'Corto',
      });

      await expect(
        studentService.updateStudent(adminAccountId, schoolId, student.id, {
          givenNames: 'Nuevo Nombre',
          expectedVersion: 1,
          reason: 'Corto', // < 10 chars
        })
      ).rejects.toThrow(ValidationError);

      await expect(
        studentService.deactivateStudent(adminAccountId, schoolId, student.id, {
          expectedVersion: 1,
          reason: 'Corto', // < 10 chars
        })
      ).rejects.toThrow(ValidationError);
    });

    it('debe rechazar getStudent, updateStudent o deactivateStudent de estudiante inexistente con NotFoundError', async () => {
      const nonExistentId = '00000000-0000-4000-8000-000000000999';

      await expect(
        studentService.getStudent(adminAccountId, schoolId, nonExistentId)
      ).rejects.toThrow(NotFoundError);

      await expect(
        studentService.updateStudent(adminAccountId, schoolId, nonExistentId, {
          givenNames: 'Nuevo',
          expectedVersion: 1,
          reason: 'Actualizar estudiante inexistente en el sistema',
        })
      ).rejects.toThrow(NotFoundError);

      await expect(
        studentService.deactivateStudent(adminAccountId, schoolId, nonExistentId, {
          expectedVersion: 1,
          reason: 'Desactivar estudiante inexistente en el sistema',
        })
      ).rejects.toThrow(NotFoundError);
    });

    it('debe rechazar operaciones de mutación a usuarios que no tengan rol ADMIN con ForbiddenError', async () => {
      // Teacher intenta crear estudiante
      await expect(
        studentService.createStudent(teacherAccountId, schoolId, {
          code: 'EST-FORB-01',
          givenNames: 'Docente',
          familyNames: 'Intruso',
        })
      ).rejects.toThrow(ForbiddenError);

      // Crear primero con admin
      const student = await studentService.createStudent(adminAccountId, schoolId, {
        code: 'EST-FORB-02',
        givenNames: 'Docente',
        familyNames: 'Intruso Dos',
      });

      // Teacher intenta actualizar
      await expect(
        studentService.updateStudent(teacherAccountId, schoolId, student.id, {
          givenNames: 'Modificado',
          expectedVersion: 1,
          reason: 'Docente intentando mutar padrón sin autorización',
        })
      ).rejects.toThrow(ForbiddenError);

      // Teacher intenta desactivar
      await expect(
        studentService.deactivateStudent(teacherAccountId, schoolId, student.id, {
          expectedVersion: 1,
          reason: 'Docente intentando desactivar padrón sin autorización',
        })
      ).rejects.toThrow(ForbiddenError);
    });
  });
});
