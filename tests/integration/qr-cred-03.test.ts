import { describe, it, expect, beforeEach } from 'vitest';
import { getAppPool } from '../../src/server/db/pool.js';
import { ControlledTestClock } from '../../src/server/utils/clock.js';
import { createHash } from 'node:crypto';
import {
  CredentialService,
  PdfCardGenerator,
  PdfCardArtifact,
} from '../../src/server/credentials/credential_service.js';
import { AuthService } from '../../src/server/auth/auth_service.js';
import { StudentService } from '../../src/server/students/student_service.js';
import {
  ForbiddenError,
  NotFoundError,
  ValidationError,
  ConflictError,
} from '../../src/server/contracts/errors.js';

const pool = getAppPool();

describe('T-QR-03: Revocación y reposición de credenciales QR (RF-QR-03, TC-QR-03-P/N)', () => {
  let clock: ControlledTestClock;
  let authService: AuthService;
  let studentService: StudentService;
  let credentialService: CredentialService;

  const schoolId = '00000000-0000-4000-8000-000000000027';
  const otherSchoolId = '00000000-0000-4000-8000-000000000028';
  const adminEmail = 'admin.revocacion@colegio-test.edu.pe';
  const adminPassword = 'AdminPasswordQr03!';
  const teacherEmail = 'docente.revocacion@colegio-test.edu.pe';

  let adminAccountId: string;
  let teacherAccountId: string;
  let student1Id: string;
  let student2Id: string;

  const mockPdfGenerator: PdfCardGenerator = {
    async generateCardPdf(params) {
      const fakePdfContent = `PDF_CARD_FOR_${params.studentId}_TOKEN_${params.token}`;
      const checksum = createHash('sha256').update(fakePdfContent).digest('hex');
      return {
        artifactPath: `/storage/schools/${params.schoolId}/cards/${params.credentialId}.pdf`,
        checksum,
      };
    },
  };

  async function createAccount(email: string, pass: string, role: string, gNames: string, fNames: string, targetSchoolId: string = schoolId) {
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
      [id, targetSchoolId, role]
    );
    return { id, email };
  }

  beforeEach(async () => {
    clock = new ControlledTestClock('2026-03-01T08:00:00.000Z');
    authService = new AuthService(pool, clock, 'test-secret-key-for-session-tokens-min-32-chars');
    studentService = new StudentService(pool, clock, authService);
    credentialService = new CredentialService(pool, clock, authService, mockPdfGenerator);

    // 1. Escuelas de prueba
    await pool.query(
      `INSERT INTO app.schools (id, name, timezone, status, support_contact, version)
       VALUES ($1, 'Colegio Revocaciones QR Test', 'America/Lima', 'ACTIVE', 'soporte@revocacionesqr.edu.pe', 1)
       ON CONFLICT (id) DO NOTHING`,
      [schoolId]
    );

    await pool.query(
      `INSERT INTO app.schools (id, name, timezone, status, support_contact, version)
       VALUES ($1, 'Otro Colegio Revocaciones Test', 'America/Lima', 'ACTIVE', 'soporte@otrorevocaciones.edu.pe', 1)
       ON CONFLICT (id) DO NOTHING`,
      [otherSchoolId]
    );

    // 2. Limpieza de tablas dependientes
    await pool.query(`DELETE FROM app.student_qr_credentials WHERE school_id IN ($1, $2)`, [schoolId, otherSchoolId]);
    await pool.query(`DELETE FROM app.students WHERE school_id IN ($1, $2)`, [schoolId, otherSchoolId]);

    // 3. Crear cuentas de prueba
    const adminAccount = await createAccount(adminEmail, adminPassword, 'ADMIN', 'Admin', 'Revocador');
    adminAccountId = adminAccount.id;

    const teacherAccount = await createAccount(teacherEmail, 'TeacherPasswordQr03!', 'TEACHER', 'Docente', 'Revocador');
    teacherAccountId = teacherAccount.id;

    // 4. Crear estudiantes de prueba
    const s1 = await studentService.createStudent(adminAccountId, schoolId, {
      code: 'EST-REV-01',
      givenNames: 'Carlos',
      familyNames: 'Benitez Lara',
    });
    student1Id = s1.id;

    const s2 = await studentService.createStudent(adminAccountId, schoolId, {
      code: 'EST-REV-02',
      givenNames: 'Valeria',
      familyNames: 'Rios Vega',
    });
    student2Id = s2.id;
  });

  describe('TC-QR-03-P: Escenario Positivo — Revocación y Reposición de Credenciales', () => {
    it('debe revocar explícitamente una credencial activa invalidando de inmediato su uso en puerta y aula', async () => {
      // 1. Emitir credencial inicial
      const initial = await credentialService.issueCredential(adminAccountId, schoolId, {
        studentId: student1Id,
      });

      // Validar que el token es utilizable
      const lookupBefore = await credentialService.lookupCredentialByToken(schoolId, initial.token);
      expect(lookupBefore.studentId).toBe(student1Id);

      // Avanzar reloj
      clock.advance(3600); // 1 hora después

      // 2. Revocar credencial explícitamente
      const revoked = await credentialService.revokeCredential(adminAccountId, schoolId, {
        credentialId: initial.credentialId,
        reason: 'Carnet reportado como extraviado en el transporte público',
      });

      expect(revoked.id).toBe(initial.credentialId);
      expect(revoked.status).toBe('REVOKED');
      expect(revoked.revocationReason).toBe('Carnet reportado como extraviado en el transporte público');
      expect(revoked.revokedAt).toBe(clock.now().toISOString());

      // 3. El token ya NO es utilizable (falla lookup en puerta y aula)
      await expect(
        credentialService.lookupCredentialByToken(schoolId, initial.token)
      ).rejects.toThrow(NotFoundError);

      // 4. El estudiante ya no tiene credencial activa
      await expect(
        credentialService.getActiveCredential(schoolId, student1Id)
      ).rejects.toThrow(NotFoundError);

      // 5. Verificar auditoría append-only inmutable
      const auditRes = await pool.query(
        `SELECT action, reason, details FROM app.audit_events 
         WHERE school_id = $1 AND action = 'QR_CREDENTIAL_REVOKED'`,
        [schoolId]
      );
      expect(auditRes.rows.length).toBeGreaterThanOrEqual(1);
      expect(auditRes.rows[0].reason).toContain('extraviado');
    });

    it('debe reponer credencial (replaceCredential) activando nuevo token y revocando el anterior', async () => {
      // 1. Emitir primera credencial
      const original = await credentialService.issueCredential(adminAccountId, schoolId, {
        studentId: student2Id,
      });

      clock.advance(7200); // 2 horas después

      // 2. Reponer credencial por deterioro de carnet físico
      const replacement = await credentialService.replaceCredential(adminAccountId, schoolId, {
        studentId: student2Id,
        reason: 'Reposición por código QR raspado e ilegible',
      });

      expect(replacement.credentialId).not.toBe(original.credentialId);
      expect(replacement.token).not.toBe(original.token);
      expect(replacement.status).toBe('ACTIVE');

      // 3. El token anterior ya NO valida
      await expect(
        credentialService.lookupCredentialByToken(schoolId, original.token)
      ).rejects.toThrow(NotFoundError);

      // 4. El nuevo token valida inmediatamente
      const lookupNew = await credentialService.lookupCredentialByToken(schoolId, replacement.token);
      expect(lookupNew.credentialId).toBe(replacement.credentialId);
      expect(lookupNew.studentId).toBe(student2Id);

      // 5. La base de datos contiene exactamente 1 credencial activa para este estudiante
      const activeRows = await pool.query(
        `SELECT count(*) FROM app.student_qr_credentials 
         WHERE school_id = $1 AND student_id = $2 AND status = 'ACTIVE'`,
        [schoolId, student2Id]
      );
      expect(Number(activeRows.rows[0].count)).toBe(1);

      // 6. La credencial anterior quedó formalmente REVOKED con el motivo de reposición
      const oldCredRes = await pool.query(
        `SELECT status, revocation_reason FROM app.student_qr_credentials WHERE id = $1`,
        [original.credentialId]
      );
      expect(oldCredRes.rows[0].status).toBe('REVOKED');
      expect(oldCredRes.rows[0].revocation_reason).toBe('Reposición por código QR raspado e ilegible');
    });
  });

  describe('TC-QR-03-N: Escenario Negativo — Validaciones, Permisos y Protección Preview-Confirmación', () => {
    it('debe rechazar revocación si el actor no tiene rol ADMIN (ForbiddenError)', async () => {
      const cred = await credentialService.issueCredential(adminAccountId, schoolId, {
        studentId: student1Id,
      });

      await expect(
        credentialService.revokeCredential(teacherAccountId, schoolId, {
          credentialId: cred.credentialId,
          reason: 'Intento no autorizado por docente',
        })
      ).rejects.toThrow(ForbiddenError);
    });

    it('debe rechazar revocación si no se proporciona un motivo justificado (ValidationError)', async () => {
      const cred = await credentialService.issueCredential(adminAccountId, schoolId, {
        studentId: student1Id,
      });

      await expect(
        credentialService.revokeCredential(adminAccountId, schoolId, {
          credentialId: cred.credentialId,
          reason: '   ', // Motivo vacío o en blanco
        })
      ).rejects.toThrow(ValidationError);
    });

    it('debe rechazar revocación de una credencial que ya fue revocada previamente (ConflictError)', async () => {
      const cred = await credentialService.issueCredential(adminAccountId, schoolId, {
        studentId: student1Id,
      });

      // Primera revocación
      await credentialService.revokeCredential(adminAccountId, schoolId, {
        credentialId: cred.credentialId,
        reason: 'Primera revocación legítima',
      });

      // Segunda revocación de la misma credencial
      await expect(
        credentialService.revokeCredential(adminAccountId, schoolId, {
          credentialId: cred.credentialId,
          reason: 'Intento de revocar credencial ya revocada',
        })
      ).rejects.toThrow(ConflictError);
    });

    it('debe rechazar revocación de credencial inexistente o de otra institución (NotFoundError)', async () => {
      // 1. Crear admin y credencial en otherSchoolId
      const otherAdmin = await createAccount('admin.otra@colegio.edu.pe', 'OtherAdminPass123!', 'ADMIN', 'Admin2', 'Otra', otherSchoolId);
      const otherStudent = await studentService.createStudent(otherAdmin.id, otherSchoolId, {
        code: 'EST-OTRA-01',
        givenNames: 'Pedro',
        familyNames: 'Navaja',
      });
      const otherCred = await credentialService.issueCredential(otherAdmin.id, otherSchoolId, {
        studentId: otherStudent.id,
      });

      // Admin legítimo de schoolId intenta revocar la credencial de otherSchoolId pasando su propia escuela
      await expect(
        credentialService.revokeCredential(adminAccountId, schoolId, {
          credentialId: otherCred.credentialId,
          reason: 'Intento cruzado entre escuelas',
        })
      ).rejects.toThrow(NotFoundError);

      // O con un ID de credencial inexistente
      await expect(
        credentialService.revokeCredential(adminAccountId, schoolId, {
          credentialId: '00000000-0000-4000-8000-999999999999',
          reason: 'Credencial inexistente',
        })
      ).rejects.toThrow(NotFoundError);
    });

    it('TC-QR-03-N regla crítica: token revocado entre preview y confirmación no debe producir registro', async () => {
      // 1. Estudiante tiene carnet activo
      const cred = await credentialService.issueCredential(adminAccountId, schoolId, {
        studentId: student1Id,
      });

      // 2. Simulación de flujo: En escaneo se genera preview con token vigente
      const validatedAtScan = await credentialService.validateCredentialForScan(
        schoolId,
        cred.token,
        student1Id
      );
      expect(validatedAtScan.status).toBe('ACTIVE');

      // 3. Suceso concurrente: Antes de que el operador confirme el preview,
      // la administración revoca el carnet por reporte de robo/pérdida
      await credentialService.revokeCredential(adminAccountId, schoolId, {
        credentialId: cred.credentialId,
        reason: 'Reporte de pérdida recibido antes de confirmar asistencia',
      });

      // 4. Al momento del commit/confirmación del preview, la validación estricta
      // detecta que el token fue revocado y ABORTA con ConflictError impidiendo el registro
      await expect(
        credentialService.validateCredentialForScan(
          schoolId,
          cred.token,
          student1Id
        )
      ).rejects.toThrow(ConflictError);
    });

    it('debe rechazar reposición de credencial para estudiante inactivo o dado de baja (ValidationError)', async () => {
      // Desactivar estudiante
      await pool.query(
        `UPDATE app.students SET status = 'INACTIVE' WHERE id = $1`,
        [student1Id]
      );

      await expect(
        credentialService.replaceCredential(adminAccountId, schoolId, {
          studentId: student1Id,
          reason: 'Intento de reposición para estudiante inactivo',
        })
      ).rejects.toThrow(ValidationError);
    });
  });
});
