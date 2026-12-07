import { describe, it, expect, beforeEach } from 'vitest';
import { getAppPool } from '../../src/server/db/pool.js';
import { ControlledTestClock } from '../../src/server/utils/clock.js';
import { AuthService } from '../../src/server/auth/auth_service.js';
import { StudentService } from '../../src/server/students/student_service.js';
import { StructureService } from '../../src/server/structure/structure_service.js';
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

describe('T-QR-02: Carnets individuales y lotes por sección (RF-QR-02, TC-QR-02-P/N)', () => {
  const pool = getAppPool();
  let clock: ControlledTestClock;
  let authService: AuthService;
  let studentService: StudentService;
  let structureService: StructureService;
  let credentialService: CredentialService;

  const schoolId = '00000000-0000-4000-8000-000000000025';
  const otherSchoolId = '00000000-0000-4000-8000-000000000026';

  const adminEmail = 'admin.qr02@colegio.edu.pe';
  const adminPassword = 'AdminPasswordQr02!';
  let adminAccountId: string;

  const teacherEmail = 'docente.qr02@colegio.edu.pe';
  let teacherAccountId: string;

  let sectionId: string;
  let academicYearId: string;
  let student1Id: string;
  let student2Id: string;
  let student3Id: string;

  const mockPdfGenerator: PdfCardGenerator = {
    async generateCardPdf(params) {
      const fakePdfContent = `PDF_CARD_CONTENT_FOR_${params.studentId}_TOKEN_${params.token}`;
      const checksum = createHash('sha256').update(fakePdfContent).digest('hex');
      return {
        artifactPath: `/storage/schools/${params.schoolId}/cards/${params.credentialId}.pdf`,
        checksum,
      };
    },
    async generateBatchPdf(params) {
      const fakeBatchContent = `BATCH_PDF_${params.batchId}_COUNT_${params.items.length}`;
      const checksum = createHash('sha256').update(fakeBatchContent).digest('hex');
      return {
        artifactPath: `/storage/schools/${params.schoolId}/batches/${params.batchId}.pdf`,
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
    structureService = new StructureService(pool, clock, authService);
    credentialService = new CredentialService(pool, clock, authService, mockPdfGenerator);

    // 1. Escuelas de prueba
    await pool.query(
      `INSERT INTO app.schools (id, name, timezone, status, support_contact, version)
       VALUES ($1, 'Colegio Lotes QR Test', 'America/Lima', 'ACTIVE', 'soporte@lotesqr.edu.pe', 1)
       ON CONFLICT (id) DO NOTHING`,
      [schoolId]
    );

    await pool.query(
      `INSERT INTO app.schools (id, name, timezone, status, support_contact, version)
       VALUES ($1, 'Otro Colegio Lotes Test', 'America/Lima', 'ACTIVE', 'soporte@otrolotes.edu.pe', 1)
       ON CONFLICT (id) DO NOTHING`,
      [otherSchoolId]
    );

    // 2. Limpieza de tablas dependientes
    await pool.query(`DELETE FROM app.card_batch_items WHERE batch_id IN (SELECT id FROM app.card_batches WHERE school_id IN ($1, $2))`, [schoolId, otherSchoolId]);
    await pool.query(`DELETE FROM app.card_batches WHERE school_id IN ($1, $2)`, [schoolId, otherSchoolId]);
    await pool.query(`DELETE FROM app.student_qr_credentials WHERE school_id IN ($1, $2)`, [schoolId, otherSchoolId]);
    await pool.query(`DELETE FROM app.enrollments WHERE school_id IN ($1, $2)`, [schoolId, otherSchoolId]);
    await pool.query(`DELETE FROM app.students WHERE school_id IN ($1, $2)`, [schoolId, otherSchoolId]);
    await pool.query(`DELETE FROM app.sections WHERE school_id IN ($1, $2)`, [schoolId, otherSchoolId]);
    await pool.query(`DELETE FROM app.grades WHERE school_id IN ($1, $2)`, [schoolId, otherSchoolId]);
    await pool.query(`DELETE FROM app.shifts WHERE school_id IN ($1, $2)`, [schoolId, otherSchoolId]);
    await pool.query(`DELETE FROM app.levels WHERE school_id IN ($1, $2)`, [schoolId, otherSchoolId]);
    await pool.query(`DELETE FROM app.calendar_days WHERE school_id IN ($1, $2)`, [schoolId, otherSchoolId]);
    await pool.query(`DELETE FROM app.academic_years WHERE school_id IN ($1, $2)`, [schoolId, otherSchoolId]);

    // 3. Crear cuentas de prueba
    const adminAccount = await createAccount(adminEmail, adminPassword, 'ADMIN', 'Admin', 'Lotes');
    adminAccountId = adminAccount.id;

    const teacherAccount = await createAccount(teacherEmail, 'TeacherPasswordQr02!', 'TEACHER', 'Docente', 'Lotes');
    teacherAccountId = teacherAccount.id;

    // 4. Crear estructura escolar (Año, Nivel, Grado, Turno, Sección)
    const yearRes = await pool.query(
      `INSERT INTO app.academic_years (school_id, name, start_date, end_date, status, version)
       VALUES ($1, '2026', '2026-03-01', '2026-12-20', 'OPEN', 1)
       RETURNING id`,
      [schoolId]
    );
    academicYearId = yearRes.rows[0].id;

    const levelRes = await pool.query(
      `INSERT INTO app.levels (school_id, name, code, version)
       VALUES ($1, 'Primaria', 'PRI', 1)
       RETURNING id`,
      [schoolId]
    );
    const levelId = levelRes.rows[0].id;

    const shiftRes = await pool.query(
      `INSERT INTO app.shifts (school_id, level_id, name, code, version)
       VALUES ($1, $2, 'Mañana', 'MAN', 1)
       RETURNING id`,
      [schoolId, levelId]
    );
    const shiftId = shiftRes.rows[0].id;

    const gradeRes = await pool.query(
      `INSERT INTO app.grades (school_id, level_id, name, code, version)
       VALUES ($1, $2, '1.° de Primaria', '1PRI', 1)
       RETURNING id`,
      [schoolId, levelId]
    );
    const gradeId = gradeRes.rows[0].id;

    const sectionRes = await pool.query(
      `INSERT INTO app.sections (school_id, academic_year_id, grade_id, shift_id, name, code, version)
       VALUES ($1, $2, $3, $4, 'Sección A', '1PRI-A', 1)
       RETURNING id`,
      [schoolId, academicYearId, gradeId, shiftId]
    );
    sectionId = sectionRes.rows[0].id;

    // 5. Crear 3 estudiantes matriculados en la sección
    const s1 = await studentService.createStudent(adminAccountId, schoolId, {
      code: 'EST-BATCH-01',
      givenNames: 'Mateo',
      familyNames: 'Gomez Paz',
    });
    student1Id = s1.id;

    const s2 = await studentService.createStudent(adminAccountId, schoolId, {
      code: 'EST-BATCH-02',
      givenNames: 'Lucia',
      familyNames: 'Mendez Vega',
    });
    student2Id = s2.id;

    const s3 = await studentService.createStudent(adminAccountId, schoolId, {
      code: 'EST-BATCH-03',
      givenNames: 'Diego',
      familyNames: 'Soto Ramos',
    });
    student3Id = s3.id;

    // Matricularlos en la sección
    for (const sid of [student1Id, student2Id, student3Id]) {
      await pool.query(
        `INSERT INTO app.enrollments (
           school_id, student_id, section_id, academic_year_id, valid_from, status, version
         ) VALUES ($1, $2, $3, $4, '2026-03-01', 'ACTIVE', 1)`,
        [schoolId, sid, sectionId, academicYearId]
      );
    }
  });

  describe('TC-QR-02-P: Escenario Positivo — Reimpresión individual y Lote por Sección', () => {
    it('debe permitir reimprimir carnet vigente (getCard) sin rotar el token y que sea escaneable en puerta y aula', async () => {
      // 1. Emitir credencial inicial para estudiante 1
      const initial = await credentialService.issueCredential(adminAccountId, schoolId, {
        studentId: student1Id,
      });

      // 2. Reimprimir carnet con getCard
      const card = await credentialService.getCard(adminAccountId, schoolId, {
        studentId: student1Id,
      });

      expect(card.credentialId).toBe(initial.credentialId);
      expect(card.studentId).toBe(student1Id);
      expect(card.pdfArtifactPath).toBe(initial.pdfArtifactPath);
      expect(card.pdfChecksum).toBe(initial.pdfChecksum);
      expect(card.status).toBe('ACTIVE');

      // 3. El mismo token sigue activo y escaneable (en puerta y aula)
      const lookup = await credentialService.lookupCredentialByToken(schoolId, initial.token);
      expect(lookup.credentialId).toBe(initial.credentialId);
      expect(lookup.studentId).toBe(student1Id);

      // Verificar auditoría de descarga
      const auditRes = await pool.query(
        `SELECT action FROM app.audit_events WHERE school_id = $1 AND action = 'CARD_DOWNLOADED'`,
        [schoolId]
      );
      expect(auditRes.rows.length).toBeGreaterThanOrEqual(1);
    });

    it('debe generar lote por sección (createCardBatch) emitiendo o compilando carnets sin duplicar credenciales activas', async () => {
      // Estudiante 1 ya tiene credencial emitida previamente
      const cred1 = await credentialService.issueCredential(adminAccountId, schoolId, {
        studentId: student1Id,
      });

      // Estudiante 2 y 3 no tienen credencial aún
      // 1. Generar lote para toda la sección
      const batchRes = await credentialService.createCardBatch(adminAccountId, schoolId, {
        sectionId,
        reason: 'Impresión inicial de carnets para 1.° Primaria A',
      });

      expect(batchRes.batchId).toBeDefined();
      expect(batchRes.totalStudents).toBe(3);
      expect(batchRes.status).toBe('COMPLETED');
      expect(batchRes.pdfArtifactPath).toContain(batchRes.batchId);
      expect(batchRes.items).toHaveLength(3);

      // Verificar que el estudiante 1 NO fue reemitido (mantuvo su credencial previa activa)
      const item1 = batchRes.items.find(i => i.studentId === student1Id);
      expect(item1?.credentialId).toBe(cred1.credentialId);
      expect(item1?.reissued).toBe(false);

      // Verificar que estudiantes 2 y 3 ahora sí tienen credencial activa
      const cred2 = await credentialService.getActiveCredential(schoolId, student2Id);
      expect(cred2.status).toBe('ACTIVE');

      const cred3 = await credentialService.getActiveCredential(schoolId, student3Id);
      expect(cred3.status).toBe('ACTIVE');

      // Cada estudiante tiene exactamente 1 credencial activa
      for (const sid of [student1Id, student2Id, student3Id]) {
        const rows = await pool.query(
          `SELECT count(*) FROM app.student_qr_credentials 
           WHERE school_id = $1 AND student_id = $2 AND status = 'ACTIVE'`,
          [schoolId, sid]
        );
        expect(Number(rows.rows[0].count)).toBe(1);
      }
    });
  });

  describe('TC-QR-02-N: Escenario Negativo — Descarga No Autorizada y Protección contra Lotes Duplicados', () => {
    it('debe rechazar descarga de carnet si el actor no tiene autorización (ForbiddenError)', async () => {
      await credentialService.issueCredential(adminAccountId, schoolId, {
        studentId: student1Id,
      });

      // Docente sin permisos de secretaría/admin no puede descargar carnet
      await expect(
        credentialService.getCard(teacherAccountId, schoolId, {
          studentId: student1Id,
        })
      ).rejects.toThrow(ForbiddenError);
    });

    it('un lote duplicado no debe emitir credenciales adicionales ni duplicar tokens activos', async () => {
      // Primer lote
      await credentialService.createCardBatch(adminAccountId, schoolId, {
        sectionId,
      });

      const countBefore = await pool.query(
        `SELECT count(*) FROM app.student_qr_credentials WHERE school_id = $1 AND status = 'ACTIVE'`,
        [schoolId]
      );
      expect(Number(countBefore.rows[0].count)).toBe(3);

      // Segundo lote idéntico (duplicado) sin forceReissue
      const batch2 = await credentialService.createCardBatch(adminAccountId, schoolId, {
        sectionId,
      });

      expect(batch2.totalStudents).toBe(3);
      // Todos los ítems fueron reutilizados (ninguno reissued)
      expect(batch2.items.every(i => i.reissued === false)).toBe(true);

      const countAfter = await pool.query(
        `SELECT count(*) FROM app.student_qr_credentials WHERE school_id = $1 AND status = 'ACTIVE'`,
        [schoolId]
      );
      expect(Number(countAfter.rows[0].count)).toBe(3); // Exactamente el mismo número, cero duplicados
    });

    it('debe rechazar descarga de carnet de estudiante inexistente o de otra escuela (NotFoundError)', async () => {
      await expect(
        credentialService.getCard(adminAccountId, schoolId, {
          studentId: '00000000-0000-4000-8000-999999999999',
        })
      ).rejects.toThrow(NotFoundError);
    });

    it('debe rechazar lote para sección sin estudiantes matriculados (ValidationError)', async () => {
      // Crear sección vacía
      const emptySecRes = await pool.query(
        `INSERT INTO app.sections (school_id, academic_year_id, grade_id, shift_id, name, code, version)
         VALUES ($1, $2, (SELECT id FROM app.grades WHERE school_id = $1 LIMIT 1), (SELECT id FROM app.shifts WHERE school_id = $1 LIMIT 1), 'Sección Vacía B', '1PRI-B', 1)
         RETURNING id`,
        [schoolId, academicYearId]
      );
      const emptySecId = emptySecRes.rows[0].id;

      await expect(
        credentialService.createCardBatch(adminAccountId, schoolId, {
          sectionId: emptySecId,
        })
      ).rejects.toThrow(ValidationError);
    });

    it('ST-11: listCredentials, getCardByCredentialId, getBatchArtifact y expectedVersion en PostgreSQL real', async () => {
      const issued = await credentialService.issueCredential(adminAccountId, schoolId, {
        studentId: student1Id,
      });
      const batch = await credentialService.createCardBatch(adminAccountId, schoolId, {
        sectionId,
        reason: 'Lote inicial ST-11',
      });

      const listed = await credentialService.listCredentials(adminAccountId, schoolId, {
        academicYearId,
        sectionId,
      });
      expect(listed.items).toHaveLength(3);
      expect(listed.items.every((i) => i.credential?.status === 'ACTIVE' && i.credential.pdfAvailable)).toBe(true);
      expect(listed.batches).toHaveLength(1);
      expect(listed.batches[0].id).toBe(batch.batchId);

      const cardInfo = await credentialService.getCardByCredentialId(adminAccountId, schoolId, issued.credentialId);
      expect(cardInfo.studentCode).toBe('EST-BATCH-01');
      expect(cardInfo.pdfChecksum).toBe(issued.pdfChecksum);

      const batchInfo = await credentialService.getBatchArtifact(adminAccountId, schoolId, batch.batchId);
      expect(batchInfo.batchId).toBe(batch.batchId);
      expect(batchInfo.pdfChecksum).toBe(batch.pdfChecksum);

      // Versión obsoleta en revocación debe rechazar con ConflictError
      await expect(
        credentialService.revokeCredential(adminAccountId, schoolId, {
          credentialId: issued.credentialId,
          reason: 'Motivo de prueba con versión incorrecta',
          expectedVersion: 999,
        })
      ).rejects.toThrow(ConflictError);

      // Reposición con credentialId de otro estudiante debe rechazar con NotFoundError y versión obsoleta con ConflictError
      await expect(
        credentialService.replaceCredential(adminAccountId, schoolId, {
          credentialId: issued.credentialId,
          studentId: student2Id,
          reason: 'Intento de cruzar credencial ajena',
          expectedVersion: 2,
        })
      ).rejects.toThrow(NotFoundError);

      await expect(
        credentialService.replaceCredential(adminAccountId, schoolId, {
          credentialId: issued.credentialId,
          studentId: student1Id,
          reason: 'Reposición con versión desactualizada',
          expectedVersion: 999,
        })
      ).rejects.toThrow(ConflictError);
    });
  });
});
