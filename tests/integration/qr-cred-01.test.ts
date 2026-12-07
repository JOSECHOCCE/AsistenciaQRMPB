import { describe, it, expect, beforeEach } from 'vitest';
import { getAppPool } from '../../src/server/db/pool.js';
import { ControlledTestClock } from '../../src/server/utils/clock.js';
import { AuthService } from '../../src/server/auth/auth_service.js';
import { StudentService } from '../../src/server/students/student_service.js';
import {
  CredentialService,
  PdfCardGenerator,
} from '../../src/server/credentials/credential_service.js';
import {
  ForbiddenError,
  ValidationError,
  NotFoundError,
  ConflictError,
} from '../../src/server/contracts/errors.js';
import { createHash } from 'node:crypto';

describe('T-QR-01: Emisión y activación segura de credenciales QR (RF-QR-01, TC-QR-01-P/N)', () => {
  const pool = getAppPool();
  let clock: ControlledTestClock;
  let authService: AuthService;
  let studentService: StudentService;
  let credentialService: CredentialService;

  const schoolId = '00000000-0000-4000-8000-000000000023';
  const otherSchoolId = '00000000-0000-4000-8000-000000000024';

  const adminEmail = 'admin.qr01@colegio.edu.pe';
  const adminPassword = 'AdminPasswordQr01!';
  let adminAccountId: string;

  const teacherEmail = 'docente.qr01@colegio.edu.pe';
  let teacherAccountId: string;

  let studentId: string;
  let otherSchoolStudentId: string;

  // Mock de generador de PDF configurable para pruebas de éxito y fallo
  let pdfGeneratorFail: boolean = false;
  const mockPdfGenerator: PdfCardGenerator = {
    async generateCardPdf(params) {
      if (pdfGeneratorFail) {
        throw new Error('Error simulado al renderizar/almacenar archivo PDF del carnet');
      }
      const fakePdfContent = `PDF_CARD_CONTENT_FOR_${params.studentId}_TOKEN_${params.token}`;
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
    pdfGeneratorFail = false;
    credentialService = new CredentialService(pool, clock, authService, mockPdfGenerator);

    // 1. Escuelas de prueba
    await pool.query(
      `INSERT INTO app.schools (id, name, timezone, status, support_contact, version)
       VALUES ($1, 'Colegio QR Test', 'America/Lima', 'ACTIVE', 'soporte@qr.edu.pe', 1)
       ON CONFLICT (id) DO NOTHING`,
      [schoolId]
    );

    await pool.query(
      `INSERT INTO app.schools (id, name, timezone, status, support_contact, version)
       VALUES ($1, 'Otro Colegio QR Test', 'America/Lima', 'ACTIVE', 'soporte@otroqr.edu.pe', 1)
       ON CONFLICT (id) DO NOTHING`,
      [otherSchoolId]
    );

    // 2. Limpieza de tablas dependientes
    await pool.query(`DELETE FROM app.student_qr_credentials WHERE school_id IN ($1, $2)`, [schoolId, otherSchoolId]);
    await pool.query(`DELETE FROM app.students WHERE school_id IN ($1, $2)`, [schoolId, otherSchoolId]);

    // 3. Crear cuentas de prueba
    const adminAccount = await createAccount(adminEmail, adminPassword, 'ADMIN', 'Admin', 'Credencial');
    adminAccountId = adminAccount.id;

    const teacherAccount = await createAccount(teacherEmail, 'TeacherPasswordQr01!', 'TEACHER', 'Docente', 'Credencial');
    teacherAccountId = teacherAccount.id;

    const otherAdminAccount = await createAccount('admin.otro.qr@colegio.edu.pe', 'OtherAdminPass123!', 'ADMIN', 'Admin', 'Otro', otherSchoolId);

    // 4. Crear estudiantes
    const student = await studentService.createStudent(adminAccountId, schoolId, {
      code: 'EST-QR-001',
      givenNames: 'Mateo',
      familyNames: 'Quispe Alva',
    });
    studentId = student.id;

    const otherStudent = await studentService.createStudent(otherAdminAccount.id, otherSchoolId, {
      code: 'EST-QR-999',
      givenNames: 'Lucas',
      familyNames: 'Foraneo Soto',
    });
    otherSchoolStudentId = otherStudent.id;
  });

  describe('TC-QR-01-P: Escenario Positivo — Emisión segura y activación con PDF comprobado', () => {
    it('debe emitir credencial en PENDING, producir PDF fuera de transacción y activar atómicamente', async () => {
      // 1. Emitir credencial
      const res = await credentialService.issueCredential(adminAccountId, schoolId, {
        studentId,
      });

      expect(res.credentialId).toBeDefined();
      expect(res.studentId).toBe(studentId);
      expect(res.status).toBe('ACTIVE');
      expect(res.token).toBeDefined();
      expect(res.token.length).toBeGreaterThanOrEqual(32);
      expect(res.pdfArtifactPath).toContain(res.credentialId);
      expect(res.pdfChecksum).toBeDefined();

      // 2. Verificar en BD: el token crudo NO se almacena en texto plano (solo token_hash)
      const dbRow = await pool.query(
        `SELECT * FROM app.student_qr_credentials WHERE id = $1`,
        [res.credentialId]
      );
      expect(dbRow.rows).toHaveLength(1);
      const row = dbRow.rows[0];
      expect(row.status).toBe('ACTIVE');
      expect(row.token_hash).toBe(createHash('sha256').update(res.token).digest('hex'));
      // No existe ninguna columna con el token plano
      expect((row as any).token).toBeUndefined();

      // 3. Lookup de la credencial activa usando el token escaneado
      const lookup = await credentialService.lookupCredentialByToken(schoolId, res.token);
      expect(lookup).toBeDefined();
      expect(lookup.studentId).toBe(studentId);
      expect(lookup.credentialId).toBe(res.credentialId);
      expect(lookup.status).toBe('ACTIVE');

      // 4. Emisión de reposición: Debe revocar la anterior y activar la nueva
      const res2 = await credentialService.issueCredential(adminAccountId, schoolId, {
        studentId,
      });

      expect(res2.credentialId).not.toBe(res.credentialId);
      expect(res2.status).toBe('ACTIVE');

      // Comprobar que la anterior pasó a REVOKED
      const prevRow = await pool.query(
        `SELECT * FROM app.student_qr_credentials WHERE id = $1`,
        [res.credentialId]
      );
      expect(prevRow.rows[0].status).toBe('REVOKED');
      expect(prevRow.rows[0].revocation_reason).toBe('Rotación por nueva emisión');

      // Regla estricta: Solo una credencial ACTIVE simultánea por alumno en el colegio
      const activeRows = await pool.query(
        `SELECT id FROM app.student_qr_credentials 
         WHERE school_id = $1 AND student_id = $2 AND status = 'ACTIVE'`,
        [schoolId, studentId]
      );
      expect(activeRows.rows).toHaveLength(1);
      expect(activeRows.rows[0].id).toBe(res2.credentialId);

      // El token anterior ya no debe resolver
      await expect(
        credentialService.lookupCredentialByToken(schoolId, res.token)
      ).rejects.toThrow(NotFoundError);

      // El nuevo token sí resuelve
      const lookup2 = await credentialService.lookupCredentialByToken(schoolId, res2.token);
      expect(lookup2.credentialId).toBe(res2.credentialId);

      // 5. Verificar auditoría append-only
      const auditRes = await pool.query(
        `SELECT action FROM app.audit_events WHERE school_id = $1 ORDER BY occurred_at ASC`,
        [schoolId]
      );
      const actions = auditRes.rows.map((r: { action: string }) => r.action);
      expect(actions).toContain('QR_CREDENTIAL_ISSUED');
    });
  });

  describe('TC-QR-01-N: Escenario Negativo — Fallo de PDF, Aislamiento y Roles', () => {
    it('fallo al generar PDF no debe dejar al alumno sin su anterior carnet válido por accidente', async () => {
      // 1. Emitir credencial inicial exitosa
      const initialCred = await credentialService.issueCredential(adminAccountId, schoolId, {
        studentId,
      });
      expect(initialCred.status).toBe('ACTIVE');

      // 2. Simular fallo en la generación del PDF para la siguiente emisión
      pdfGeneratorFail = true;

      // La emisión debe fallar limpiamente
      await expect(
        credentialService.issueCredential(adminAccountId, schoolId, {
          studentId,
        })
      ).rejects.toThrow('Error simulado al renderizar/almacenar archivo PDF del carnet');

      // 3. Regla crítica de oro: La credencial anterior DEBE permanecer ACTIVE y utilizable
      const currentActive = await credentialService.getActiveCredential(schoolId, studentId);
      expect(currentActive).toBeDefined();
      expect(currentActive.id).toBe(initialCred.credentialId);
      expect(currentActive.status).toBe('ACTIVE');

      // El token anterior sigue funcionando perfectamente en lookup
      const lookup = await credentialService.lookupCredentialByToken(schoolId, initialCred.token);
      expect(lookup.credentialId).toBe(initialCred.credentialId);
    });

    it('debe rechazar emisión para estudiante de otra escuela (aislamiento multitenant)', async () => {
      await expect(
        credentialService.issueCredential(adminAccountId, schoolId, {
          studentId: otherSchoolStudentId,
        })
      ).rejects.toThrow(NotFoundError);
    });

    it('debe rechazar emisión si el usuario no tiene rol ADMIN vigente', async () => {
      await expect(
        credentialService.issueCredential(teacherAccountId, schoolId, {
          studentId,
        })
      ).rejects.toThrow(ForbiddenError);
    });

    it('debe rechazar lookup con token alterado o inexistente', async () => {
      await expect(
        credentialService.lookupCredentialByToken(schoolId, 'token_falso_inexistente_12345')
      ).rejects.toThrow(NotFoundError);
    });
  });
  it('does not reactivate a credential when deactivation commits during PDF generation', async () => {
    const generator: PdfCardGenerator = {
      async generateCardPdf(params) {
        await studentService.deactivateStudent(adminAccountId, schoolId, studentId, {
          expectedVersion: 1, reason: 'Synthetic concurrent deactivation',
        });
        return { artifactPath: `/private/synthetic/${params.credentialId}.pdf`, checksum: 'f'.repeat(64) };
      },
    };
    const issuing = new CredentialService(pool, clock, authService, generator);
    await expect(issuing.issueCredential(adminAccountId, schoolId, { studentId })).rejects.toThrow(ValidationError);
    const rows = (await pool.query('SELECT status FROM app.student_qr_credentials WHERE student_id=$1', [studentId])).rows;
    expect(rows).toEqual([{ status: 'REVOKED' }]);
    expect((await pool.query("SELECT id FROM app.audit_events WHERE school_id=$1 AND action='QR_CREDENTIAL_ISSUED' AND details->>'studentId'=$2", [schoolId,studentId])).rowCount).toBe(0);
  });

});
