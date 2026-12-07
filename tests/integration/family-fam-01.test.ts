import { describe, it, expect, beforeEach } from 'vitest';
import { getAppPool } from '../../src/server/db/pool.js';
import { ControlledTestClock } from '../../src/server/utils/clock.js';
import { AuthService } from '../../src/server/auth/auth_service.js';
import { StudentService } from '../../src/server/students/student_service.js';
import { FamilyService } from '../../src/server/families/family_service.js';
import {
  ForbiddenError,
  ValidationError,
  NotFoundError,
  ConflictError,
} from '../../src/server/contracts/errors.js';

describe('T-FAM-01: Vínculos verificados (RF-FAM-01, TC-FAM-01-P/N)', () => {
  const pool = getAppPool();
  let clock: ControlledTestClock;
  let authService: AuthService;
  let studentService: StudentService;
  let familyService: FamilyService;

  const schoolId = '00000000-0000-4000-8000-000000000019';
  const otherSchoolId = '00000000-0000-4000-8000-000000000020';

  const adminEmail = 'admin.fam01@colegio.edu.pe';
  const adminPassword = 'AdminPasswordFam01!';
  let adminAccountId: string;

  const teacherEmail = 'docente.fam01@colegio.edu.pe';
  let teacherAccountId: string;

  let student1Id: string;
  let student2Id: string;

  beforeEach(async () => {
    clock = new ControlledTestClock('2026-03-01T08:00:00.000Z');
    authService = new AuthService(pool, clock, 'test-secret-key-for-session-tokens-min-32-chars');
    studentService = new StudentService(pool, clock, authService);
    familyService = new FamilyService(pool, clock, authService);

    // 1. Escuelas de prueba
    await pool.query(
      `INSERT INTO app.schools (id, name, timezone, status, support_contact, version)
       VALUES ($1, 'Colegio Familias Test', 'America/Lima', 'ACTIVE', 'soporte@familias.edu.pe', 1)
       ON CONFLICT (id) DO NOTHING`,
      [schoolId]
    );

    await pool.query(
      `INSERT INTO app.schools (id, name, timezone, status, support_contact, version)
       VALUES ($1, 'Otro Colegio Familias Test', 'America/Lima', 'ACTIVE', 'soporte@otrofamilias.edu.pe', 1)
       ON CONFLICT (id) DO NOTHING`,
      [otherSchoolId]
    );

    // 2. Limpieza de tablas dependientes
    await pool.query(`DELETE FROM app.guardian_student_links WHERE school_id IN ($1, $2)`, [schoolId, otherSchoolId]);
    await pool.query(`DELETE FROM app.guardians WHERE school_id IN ($1, $2)`, [schoolId, otherSchoolId]);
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

    const adminHashed = authService.hashPassword(adminPassword);
    const adminRes = await pool.query(
      `INSERT INTO app.accounts (
        auth_provider, auth_subject, email, given_names, family_names, active, session_epoch, password_hash
      ) VALUES ('LOCAL', $1, $1, 'Admin', 'Fam01', TRUE, 1, $2)
      RETURNING id`,
      [adminEmail, adminHashed]
    );
    adminAccountId = adminRes.rows[0].id;
    await pool.query(
      `INSERT INTO app.account_roles (account_id, school_id, role, valid_from)
       VALUES ($1, $2, 'ADMIN', '2026-01-01')`,
      [adminAccountId, schoolId]
    );

    const teacherHashed = authService.hashPassword(adminPassword);
    const teacherRes = await pool.query(
      `INSERT INTO app.accounts (
        auth_provider, auth_subject, email, given_names, family_names, active, session_epoch, password_hash
      ) VALUES ('LOCAL', $1, $1, 'Docente', 'Fam01', TRUE, 1, $2)
      RETURNING id`,
      [teacherEmail, teacherHashed]
    );
    teacherAccountId = teacherRes.rows[0].id;
    await pool.query(
      `INSERT INTO app.account_roles (account_id, school_id, role, valid_from)
       VALUES ($1, $2, 'TEACHER', '2026-01-01')`,
      [teacherAccountId, schoolId]
    );

    // 4. Sembrar 2 estudiantes
    const s1 = await studentService.createStudent(adminAccountId, schoolId, {
      code: 'EST-FAM-01',
      givenNames: 'Lucas',
      familyNames: 'Ramirez Paz',
    });
    student1Id = s1.id;

    const s2 = await studentService.createStudent(adminAccountId, schoolId, {
      code: 'EST-FAM-02',
      givenNames: 'Camila',
      familyNames: 'Ramirez Paz',
    });
    student2Id = s2.id;
  });

  describe('TC-FAM-01-P: Escenario Positivo — Vínculos múltiples, edición y revocación auditada', () => {
    it('debe permitir que un apoderado consulte múltiples hijos y un alumno tenga varios vínculos válidos simultáneos', async () => {
      // 1. Crear apoderados: Papá y Mamá
      const papa = await familyService.createGuardian(adminAccountId, schoolId, {
        givenNames: 'Roberto',
        familyNames: 'Ramirez Flores',
        documentType: 'DNI',
        documentNumber: '10203040',
        phone: '+51999111222',
        email: 'papa.ramirez@example.com',
      });
      expect(papa.givenNames).toBe('Roberto');
      expect(papa.status).toBe('ACTIVE');
      expect(papa.version).toBe(1);

      const mama = await familyService.createGuardian(adminAccountId, schoolId, {
        givenNames: 'Elena',
        familyNames: 'Paz Quispe',
        documentType: 'DNI',
        documentNumber: '10203041',
        phone: '+51999111333',
        email: 'mama.paz@example.com',
      });
      expect(mama.givenNames).toBe('Elena');

      // 2. Vincular Papá a ambos hijos (Lucas y Camila) -> Un apoderado con múltiples hijos
      const linkPapaLucas = await familyService.createGuardianLink(adminAccountId, schoolId, {
        guardianId: papa.id,
        studentId: student1Id,
        relationship: 'FATHER',
        isPrimaryContact: true,
        validFrom: '2026-03-01',
      });
      expect(linkPapaLucas.status).toBe('ACTIVE');

      const linkPapaCamila = await familyService.createGuardianLink(adminAccountId, schoolId, {
        guardianId: papa.id,
        studentId: student2Id,
        relationship: 'FATHER',
        isPrimaryContact: true,
        validFrom: '2026-03-01',
      });
      expect(linkPapaCamila.status).toBe('ACTIVE');

      // 3. Vincular Mamá a Lucas -> Lucas tiene 2 apoderados válidos (Papá y Mamá)
      const linkMamaLucas = await familyService.createGuardianLink(adminAccountId, schoolId, {
        guardianId: mama.id,
        studentId: student1Id,
        relationship: 'MOTHER',
        isPrimaryContact: false,
        validFrom: '2026-03-01',
      });
      expect(linkMamaLucas.status).toBe('ACTIVE');

      // 4. Verificación de consultas cruzadas:
      // a) Vínculos del apoderado Papá: debe retornar 2 estudiantes
      const linksPapa = await familyService.listGuardianLinks(adminAccountId, schoolId, {
        guardianId: papa.id,
        status: 'ACTIVE',
      });
      expect(linksPapa.length).toBe(2);
      expect(linksPapa.map((l) => l.studentId)).toContain(student1Id);
      expect(linksPapa.map((l) => l.studentId)).toContain(student2Id);

      // b) Vínculos del estudiante Lucas: debe retornar 2 apoderados
      const linksLucas = await familyService.listGuardianLinks(adminAccountId, schoolId, {
        studentId: student1Id,
        status: 'ACTIVE',
      });
      expect(linksLucas.length).toBe(2);
      expect(linksLucas.map((l) => l.guardianId)).toContain(papa.id);
      expect(linksLucas.map((l) => l.guardianId)).toContain(mama.id);

      // 5. Edición de datos del apoderado con control de versión
      const updatedPapa = await familyService.updateGuardian(adminAccountId, schoolId, papa.id, {
        phone: '+51999888777',
        expectedVersion: 1,
        reason: 'Actualización voluntaria de número telefónico principal',
      });
      expect(updatedPapa.phone).toBe('+51999888777');
      expect(updatedPapa.version).toBe(2);

      // 6. Revocación auditada de vínculo (ej. cambio de apoderado legal)
      const revoked = await familyService.revokeGuardianLink(adminAccountId, schoolId, linkMamaLucas.id, {
        expectedVersion: 1,
        reason: 'Cese de representación acordado en juzgado de familia documentado',
      });
      expect(revoked.status).toBe('REVOKED');
      expect(revoked.revocationReason).toBe('Cese de representación acordado en juzgado de familia documentado');

      // Lucas ahora solo tiene a Papá como apoderado activo
      const linksLucasAfterRevoke = await familyService.listGuardianLinks(adminAccountId, schoolId, {
        studentId: student1Id,
        status: 'ACTIVE',
      });
      expect(linksLucasAfterRevoke.length).toBe(1);
      expect(linksLucasAfterRevoke[0].guardianId).toBe(papa.id);

      // 7. Auditoría append-only
      const auditRes = await pool.query(
        `SELECT * FROM app.audit_events 
         WHERE school_id = $1 AND object_id = $2 AND action = 'GUARDIAN_LINK_REVOKED'`,
        [schoolId, linkMamaLucas.id]
      );
      expect(auditRes.rows.length).toBe(1);
    });
  });

  describe('TC-FAM-01-N: Escenario Negativo — Restricciones, validaciones, concurrencia y permisos', () => {
    it('debe rechazar creación de vínculo si el estudiante o apoderado no existen en la escuela', async () => {
      const papa = await familyService.createGuardian(adminAccountId, schoolId, {
        givenNames: 'Roberto',
        familyNames: 'Ramirez',
      });

      await expect(
        familyService.createGuardianLink(adminAccountId, schoolId, {
          guardianId: papa.id,
          studentId: '00000000-0000-0000-0000-999999999999',
          validFrom: '2026-03-01',
        })
      ).rejects.toThrow(NotFoundError);

      await expect(
        familyService.createGuardianLink(adminAccountId, schoolId, {
          guardianId: '00000000-0000-0000-0000-999999999999',
          studentId: student1Id,
          validFrom: '2026-03-01',
        })
      ).rejects.toThrow(NotFoundError);
    });

    it('debe rechazar rango de fechas inválido (validFrom > validTo) en creación de vínculo', async () => {
      const papa = await familyService.createGuardian(adminAccountId, schoolId, {
        givenNames: 'Roberto',
        familyNames: 'Ramirez',
      });

      await expect(
        familyService.createGuardianLink(adminAccountId, schoolId, {
          guardianId: papa.id,
          studentId: student1Id,
          validFrom: '2026-12-01',
          validTo: '2026-03-01', // Invalido
        })
      ).rejects.toThrow(ValidationError);
    });

    it('debe rechazar revocación si el motivo tiene menos de 10 caracteres', async () => {
      const papa = await familyService.createGuardian(adminAccountId, schoolId, {
        givenNames: 'Roberto',
        familyNames: 'Ramirez',
      });

      const link = await familyService.createGuardianLink(adminAccountId, schoolId, {
        guardianId: papa.id,
        studentId: student1Id,
        validFrom: '2026-03-01',
      });

      await expect(
        familyService.revokeGuardianLink(adminAccountId, schoolId, link.id, {
          expectedVersion: 1,
          reason: 'Corto',
        })
      ).rejects.toThrow(ValidationError);
    });

    it('debe rechazar revocación con desfasaje de versión (ConflictError)', async () => {
      const papa = await familyService.createGuardian(adminAccountId, schoolId, {
        givenNames: 'Roberto',
        familyNames: 'Ramirez',
      });

      const link = await familyService.createGuardianLink(adminAccountId, schoolId, {
        guardianId: papa.id,
        studentId: student1Id,
        validFrom: '2026-03-01',
      });

      await expect(
        familyService.revokeGuardianLink(adminAccountId, schoolId, link.id, {
          expectedVersion: 99,
          reason: 'Motivo de prueba con longitud suficiente para superar la validación',
        })
      ).rejects.toThrow(ConflictError);
    });

    it('debe rechazar segundo intento de revocación sobre un vínculo ya revocado (ConflictError)', async () => {
      const papa = await familyService.createGuardian(adminAccountId, schoolId, {
        givenNames: 'Roberto',
        familyNames: 'Ramirez',
      });

      const link = await familyService.createGuardianLink(adminAccountId, schoolId, {
        guardianId: papa.id,
        studentId: student1Id,
        validFrom: '2026-03-01',
      });

      await familyService.revokeGuardianLink(adminAccountId, schoolId, link.id, {
        expectedVersion: 1,
        reason: 'Primer intento de revocación con motivo suficiente',
      });

      await expect(
        familyService.revokeGuardianLink(adminAccountId, schoolId, link.id, {
          expectedVersion: 2,
          reason: 'Segundo intento de revocación sobre vínculo revocado',
        })
      ).rejects.toThrow(ConflictError);
    });

    it('debe rechazar operaciones a usuarios sin rol ADMIN con ForbiddenError', async () => {
      await expect(
        familyService.createGuardian(teacherAccountId, schoolId, {
          givenNames: 'Intruso',
          familyNames: 'Test',
        })
      ).rejects.toThrow(ForbiddenError);

      await expect(
        familyService.createGuardianLink(teacherAccountId, schoolId, {
          guardianId: '00000000-0000-0000-0000-111111111111',
          studentId: student1Id,
          validFrom: '2026-03-01',
        })
      ).rejects.toThrow(ForbiddenError);
    });

    it('debe rechazar operaciones en apoderados o alumnos de otra escuela (aislamiento multitenant)', async () => {
      // Crear cuenta admin para otherSchoolId
      const otherAdminRes = await pool.query(
        `INSERT INTO app.accounts (
          auth_provider, auth_subject, email, given_names, family_names, active, session_epoch, password_hash
        ) VALUES ('LOCAL', 'admin.otherfam@colegio.edu.pe', 'admin.otherfam@colegio.edu.pe', 'Admin', 'OtherFam', TRUE, 1, 'hash')
        ON CONFLICT (email) DO UPDATE SET active = TRUE
        RETURNING id`
      );
      const otherAdminId = otherAdminRes.rows[0].id;
      await pool.query(
        `INSERT INTO app.account_roles (account_id, school_id, role, valid_from)
         VALUES ($1, $2, 'ADMIN', '2026-01-01')`,
        [otherAdminId, otherSchoolId]
      );

      const papa = await familyService.createGuardian(adminAccountId, schoolId, {
        givenNames: 'Roberto',
        familyNames: 'Ramirez',
      });

      // otherAdmin intenta acceder al apoderado de schoolId
      await expect(
        familyService.getGuardian(otherAdminId, otherSchoolId, papa.id)
      ).rejects.toThrow(NotFoundError);
    });
  });
});
