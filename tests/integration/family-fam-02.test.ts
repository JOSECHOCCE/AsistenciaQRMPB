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

describe('T-FAM-02: Contactos y recuperación familiar (RF-FAM-02, TC-FAM-02-P/N)', () => {
  const pool = getAppPool();
  let clock: ControlledTestClock;
  let authService: AuthService;
  let studentService: StudentService;
  let familyService: FamilyService;

  const schoolId = '00000000-0000-4000-8000-000000000021';
  const otherSchoolId = '00000000-0000-4000-8000-000000000022';

  const adminEmail = 'admin.fam02@colegio.edu.pe';
  const adminPassword = 'AdminPasswordFam02!';
  let adminAccountId: string;

  const teacherEmail = 'docente.fam02@colegio.edu.pe';
  let teacherAccountId: string;

  const guardianEmail = 'apoderado.fam02@hogar.pe';
  const guardianPassword = 'GuardianPasswordFam02!';
  let guardianAccountId: string;
  let guardianId: string;

  let studentId: string;
  let linkId: string;

  async function createAccount(email: string, pass: string, role: string, gNames: string, fNames: string) {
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
    clock = new ControlledTestClock('2026-03-01T08:00:00.000Z');
    authService = new AuthService(pool, clock, 'test-secret-key-for-session-tokens-min-32-chars');
    studentService = new StudentService(pool, clock, authService);
    familyService = new FamilyService(pool, clock, authService);

    // 1. Escuelas de prueba
    await pool.query(
      `INSERT INTO app.schools (id, name, timezone, status, support_contact, version)
       VALUES ($1, 'Colegio Contactos Test', 'America/Lima', 'ACTIVE', 'soporte@contactos.edu.pe', 1)
       ON CONFLICT (id) DO NOTHING`,
      [schoolId]
    );

    await pool.query(
      `INSERT INTO app.schools (id, name, timezone, status, support_contact, version)
       VALUES ($1, 'Otro Colegio Contactos Test', 'America/Lima', 'ACTIVE', 'soporte@otrocontactos.edu.pe', 1)
       ON CONFLICT (id) DO NOTHING`,
      [otherSchoolId]
    );

    // 2. Limpieza de tablas dependientes
    await pool.query(`DELETE FROM app.guardian_contact_verifications WHERE school_id IN ($1, $2)`, [schoolId, otherSchoolId]);
    await pool.query(`DELETE FROM app.guardian_student_links WHERE school_id IN ($1, $2)`, [schoolId, otherSchoolId]);
    await pool.query(`DELETE FROM app.guardians WHERE school_id IN ($1, $2)`, [schoolId, otherSchoolId]);
    await pool.query(`DELETE FROM app.students WHERE school_id IN ($1, $2)`, [schoolId, otherSchoolId]);

    // 3. Crear cuentas de prueba
    const adminAccount = await createAccount(adminEmail, adminPassword, 'ADMIN', 'Admin', 'Contacto');
    adminAccountId = adminAccount.id;

    const teacherAccount = await createAccount(teacherEmail, 'TeacherPasswordFam02!', 'TEACHER', 'Docente', 'Contacto');
    teacherAccountId = teacherAccount.id;

    const guardianAccount = await createAccount(guardianEmail, guardianPassword, 'GUARDIAN', 'Carlos', 'Apoderado');
    guardianAccountId = guardianAccount.id;

    // 4. Crear estudiante
    const student = await studentService.createStudent(adminAccountId, schoolId, {
      code: 'EST-FAM-02',
      givenNames: 'Ana',
      familyNames: 'Apoderado Vega',
    });
    studentId = student.id;

    // 5. Crear apoderado
    const guardian = await familyService.createGuardian(adminAccountId, schoolId, {
      givenNames: 'Carlos',
      familyNames: 'Apoderado Vega',
      documentType: 'DNI',
      documentNumber: '11223344',
      phone: '999111222',
      email: guardianEmail,
    });
    guardianId = guardian.id;

    // Asociar account_id del apoderado a app.guardians
    await pool.query(
      `UPDATE app.guardians SET account_id = $1 WHERE id = $2`,
      [guardianAccountId, guardianId]
    );

    // 6. Crear vínculo estudiante-apoderado
    const link = await familyService.createGuardianLink(adminAccountId, schoolId, {
      guardianId,
      studentId,
      relationship: 'FATHER',
      isPrimaryContact: true,
      validFrom: '2026-03-01',
    });
    linkId = link.id;
  });

  describe('TC-FAM-02-P: Escenario Positivo — Solicitud, Verificación y Activación de Contacto', () => {
    it('el nuevo contacto solo debe activarse tras verificación formal exitosa (autoservicio y asistido)', async () => {
      // 1. Apoderado solicita cambio de teléfono
      const reqPhone = await familyService.changeFamilyContact(guardianAccountId, schoolId, {
        guardianId,
        contactType: 'PHONE',
        newValue: '987654321',
      });

      expect(reqPhone.status).toBe('PENDING');
      expect(reqPhone.verificationCode).toBeDefined();
      expect(reqPhone.verificationToken).toBeDefined();

      // Verificar que en app.guardians el teléfono aún es el anterior (no se usa hasta verificar)
      const currentGuardianBefore = await familyService.getGuardian(adminAccountId, schoolId, guardianId);
      expect(currentGuardianBefore.phone).toBe('999111222');

      // 2. Apoderado verifica con su código
      const verifiedPhone = await familyService.verifyFamilyContact(guardianAccountId, schoolId, {
        verificationId: reqPhone.verificationId,
        verificationCode: reqPhone.verificationCode,
      });

      expect(verifiedPhone.status).toBe('VERIFIED');
      expect(verifiedPhone.verifiedValue).toBe('987654321');

      // Ahora el teléfono sí está actualizado en app.guardians
      const currentGuardianAfter = await familyService.getGuardian(adminAccountId, schoolId, guardianId);
      expect(currentGuardianAfter.phone).toBe('987654321');
      expect(currentGuardianAfter.version).toBe(2);

      // 3. Asistencia institucional: ADMIN asiste cambio de email con motivo formal
      const reqEmail = await familyService.changeFamilyContact(adminAccountId, schoolId, {
        guardianId,
        contactType: 'EMAIL',
        newValue: 'carlos.nuevo@hogar.pe',
        assistanceReason: 'Apoderado solicita en secretaría por pérdida de acceso al correo previo',
      });

      expect(reqEmail.status).toBe('PENDING');

      // ADMIN verifica asistidamente
      const verifiedEmail = await familyService.verifyFamilyContact(adminAccountId, schoolId, {
        verificationId: reqEmail.verificationId,
        assistanceReason: 'Identidad validada con DNI físico en secretaría institucional',
      });

      expect(verifiedEmail.status).toBe('VERIFIED');
      expect(verifiedEmail.verifiedValue).toBe('carlos.nuevo@hogar.pe');

      // Correo actualizado en app.guardians
      const finalGuardian = await familyService.getGuardian(adminAccountId, schoolId, guardianId);
      expect(finalGuardian.email).toBe('carlos.nuevo@hogar.pe');
      expect(finalGuardian.version).toBe(3);

      // 4. Verificación obligatoria: Los vínculos con estudiantes NO fueron modificados
      const links = await familyService.listGuardianLinks(adminAccountId, schoolId, {
        guardianId,
      });
      expect(links).toHaveLength(1);
      expect(links[0].id).toBe(linkId);
      expect(links[0].studentId).toBe(studentId);
      expect(links[0].relationship).toBe('FATHER');
      expect(links[0].status).toBe('ACTIVE');

      // Verificación de auditoría en app.audit_events
      const auditRes = await pool.query(
        `SELECT action FROM app.audit_events WHERE school_id = $1 ORDER BY occurred_at ASC`,
        [schoolId]
      );
      const events = auditRes.rows.map((r: { action: string }) => r.action);
      expect(events).toContain('FAMILY_CONTACT_CHANGE_REQUESTED');
      expect(events).toContain('FAMILY_CONTACT_VERIFIED');
    });
  });

  describe('TC-FAM-02-N: Escenario Negativo — Restricciones, Integridad de Vínculos y Seguridad', () => {
    it('cambiar de contacto no debe alterar vínculos, roles ni permisos de otros usuarios o alumnos', async () => {
      // 1. Modificar contacto exitosamente
      const req = await familyService.changeFamilyContact(guardianAccountId, schoolId, {
        guardianId,
        contactType: 'PHONE',
        newValue: '912345678',
      });

      await familyService.verifyFamilyContact(guardianAccountId, schoolId, {
        verificationId: req.verificationId,
        verificationCode: req.verificationCode,
      });

      // 2. Verificar que los vínculos del estudiante permanecen exactamente iguales
      const studentLinks = await familyService.listGuardianLinks(adminAccountId, schoolId, {
        studentId,
      });
      expect(studentLinks).toHaveLength(1);
      expect(studentLinks[0].id).toBe(linkId);
      expect(studentLinks[0].guardianId).toBe(guardianId);
      expect(studentLinks[0].isPrimaryContact).toBe(true);

      // 3. Verificar que los roles de cuenta no fueron alterados ni escalados
      const rolesRes = await pool.query(
        `SELECT role FROM app.account_roles WHERE account_id = $1`,
        [guardianAccountId]
      );
      expect(rolesRes.rows.map((r: { role: string }) => r.role)).toEqual(['GUARDIAN']);
    });

    it('debe rechazar verificación con código erróneo y no actualizar el contacto', async () => {
      const req = await familyService.changeFamilyContact(guardianAccountId, schoolId, {
        guardianId,
        contactType: 'PHONE',
        newValue: '955443322',
      });

      await expect(
        familyService.verifyFamilyContact(guardianAccountId, schoolId, {
          verificationId: req.verificationId,
          verificationCode: '999999', // Código incorrecto
        })
      ).rejects.toThrow(ValidationError);

      // El teléfono del apoderado no debió cambiar
      const guardian = await familyService.getGuardian(adminAccountId, schoolId, guardianId);
      expect(guardian.phone).toBe('999111222');
    });

    it('debe rechazar verificación con token o código expirado', async () => {
      const req = await familyService.changeFamilyContact(guardianAccountId, schoolId, {
        guardianId,
        contactType: 'PHONE',
        newValue: '955443322',
      });

      // Avanzar reloj 30 minutos (la expiración es de 15 minutos)
      clock.advance(30 * 60 * 1000);

      await expect(
        familyService.verifyFamilyContact(guardianAccountId, schoolId, {
          verificationId: req.verificationId,
          verificationCode: req.verificationCode,
        })
      ).rejects.toThrow(ValidationError);
    });

    it('debe rechazar reuso de una verificación ya completada con ConflictError', async () => {
      const req = await familyService.changeFamilyContact(guardianAccountId, schoolId, {
        guardianId,
        contactType: 'PHONE',
        newValue: '977889900',
      });

      await familyService.verifyFamilyContact(guardianAccountId, schoolId, {
        verificationId: req.verificationId,
        verificationCode: req.verificationCode,
      });

      // Intentar reutilizar la misma verificación
      await expect(
        familyService.verifyFamilyContact(guardianAccountId, schoolId, {
          verificationId: req.verificationId,
          verificationCode: req.verificationCode,
        })
      ).rejects.toThrow(ConflictError);
    });

    it('debe rechazar solicitud de un usuario no autorizado (e.g. TEACHER o apoderado ajeno)', async () => {
      // TEACHER no tiene autorización para cambiar contacto familiar
      await expect(
        familyService.changeFamilyContact(teacherAccountId, schoolId, {
          guardianId,
          contactType: 'PHONE',
          newValue: '944332211',
        })
      ).rejects.toThrow(ForbiddenError);

      // Apoderado ajeno
      const otherAccount = await createAccount('otro.apoderado@hogar.pe', 'OtherPassword123!', 'GUARDIAN', 'Pedro', 'Ajeno');

      await expect(
        familyService.changeFamilyContact(otherAccount.id, schoolId, {
          guardianId,
          contactType: 'PHONE',
          newValue: '944332211',
        })
      ).rejects.toThrow(ForbiddenError);
    });

    it('debe rechazar asistencia institucional sin motivo formal o menor a 10 caracteres', async () => {
      await expect(
        familyService.changeFamilyContact(adminAccountId, schoolId, {
          guardianId,
          contactType: 'EMAIL',
          newValue: 'motivo.invalido@hogar.pe',
          assistanceReason: 'corto', // Menor a 10 caracteres
        })
      ).rejects.toThrow(ValidationError);
    });

    it('debe rechazar operaciones cruzadas entre colegios (aislamiento multitenant)', async () => {
      const req = await familyService.changeFamilyContact(guardianAccountId, schoolId, {
        guardianId,
        contactType: 'PHONE',
        newValue: '911223344',
      });

      // Intentar verificar en otra escuela
      await expect(
        familyService.verifyFamilyContact(guardianAccountId, otherSchoolId, {
          verificationId: req.verificationId,
          verificationCode: req.verificationCode,
        })
      ).rejects.toThrow(NotFoundError);
    });
  });
});
