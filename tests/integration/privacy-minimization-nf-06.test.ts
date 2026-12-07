import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { randomUUID } from 'node:crypto';
import { getAppPool } from '../../src/server/db/pool.js';
import { ControlledTestClock } from '../../src/server/utils/clock.js';
import { PrivacyMinimizationService } from '../../src/server/operations/privacy_minimization_service.js';
import {
  ForbiddenError,
  ValidationError,
  NotFoundError,
} from '../../src/server/contracts/errors.js';

const pool = getAppPool();

describe('T-NF-06: Privacidad y minimización (RNF-06, TC-RNF-06-P/N)', () => {
  let clock: ControlledTestClock;
  let service: PrivacyMinimizationService;

  let school1Id: string;
  let school2Id: string;
  let guardianAccountId: string;
  let otherGuardianAccountId: string;
  let guardian1Id: string;
  let student1Id: string;
  let foreignStudentId: string;

  beforeEach(async () => {
    clock = new ControlledTestClock(new Date('2026-10-16T12:00:00.000Z'));
    service = new PrivacyMinimizationService(pool, clock);

    // 1. Escuelas (dos colegios independientes para prueba cross-tenant)
    const s1Res = await pool.query(
      `INSERT INTO app.schools (name, timezone, status)
       VALUES ('Colegio República - Minimización', 'America/Lima', 'ACTIVE')
       RETURNING id`
    );
    school1Id = s1Res.rows[0].id;

    const s2Res = await pool.query(
      `INSERT INTO app.schools (name, timezone, status)
       VALUES ('Colegio Externo - Aislamiento', 'America/Lima', 'ACTIVE')
       RETURNING id`
    );
    school2Id = s2Res.rows[0].id;

    // 2. Cuentas de apoderados
    const acc1Res = await pool.query(
      `INSERT INTO app.accounts (
         auth_provider, auth_subject, email, given_names, family_names, active, session_epoch
       ) VALUES ('LOCAL', $1, $1, 'Rosa', 'Vargas', TRUE, 1)
       RETURNING id`,
      [`apoderada-1-${randomUUID().substring(0, 8)}@familias.pe`]
    );
    guardianAccountId = acc1Res.rows[0].id;

    const acc2Res = await pool.query(
      `INSERT INTO app.accounts (
         auth_provider, auth_subject, email, given_names, family_names, active, session_epoch
       ) VALUES ('LOCAL', $1, $1, 'Pedro', 'Mendoza', TRUE, 1)
       RETURNING id`,
      [`apoderado-2-${randomUUID().substring(0, 8)}@familias.pe`]
    );
    otherGuardianAccountId = acc2Res.rows[0].id;

    // 3. Estudiantes
    const stu1Res = await pool.query(
      `INSERT INTO app.students (school_id, code, given_names, family_names, status)
       VALUES ($1, 'ALU-MIN-01', 'Lucia', 'Vargas', 'ACTIVE')
       RETURNING id`,
      [school1Id]
    );
    student1Id = stu1Res.rows[0].id;

    const stu2Res = await pool.query(
      `INSERT INTO app.students (school_id, code, given_names, family_names, status)
       VALUES ($1, 'ALU-MIN-02', 'Mateo', 'Mendoza', 'ACTIVE')
       RETURNING id`,
      [school2Id]
    );
    foreignStudentId = stu2Res.rows[0].id;

    // 4. Registro de apoderado y vínculo legítimo para Estudiante 1 en Escuela 1
    const gRes = await pool.query(
      `INSERT INTO app.guardians (school_id, account_id, given_names, family_names, status)
       VALUES ($1, $2, 'Rosa', 'Vargas', 'ACTIVE')
       RETURNING id`,
      [school1Id, guardianAccountId]
    );
    guardian1Id = gRes.rows[0].id;

    await pool.query(
      `INSERT INTO app.guardian_student_links (school_id, guardian_id, student_id, valid_from, status)
       VALUES ($1, $2, $3, '2026-01-01', 'ACTIVE')`,
      [school1Id, guardian1Id, student1Id]
    );
  });

  afterEach(async () => {
    // Limpieza en orden estricto de claves foráneas
    await pool.query(`DELETE FROM app.guardian_student_links WHERE school_id IN ($1, $2)`, [school1Id, school2Id]);
    await pool.query(`DELETE FROM app.guardians WHERE school_id IN ($1, $2)`, [school1Id, school2Id]);
    await pool.query(`DELETE FROM app.students WHERE school_id IN ($1, $2)`, [school1Id, school2Id]);
    await pool.query(`DELETE FROM app.accounts WHERE id IN ($1, $2)`, [guardianAccountId, otherGuardianAccountId]);
    await pool.query(`DELETE FROM app.schools WHERE id IN ($1, $2)`, [school1Id, school2Id]);
  });

  describe('Escenarios Positivos (TC-RNF-06-P)', () => {
    it('TC-RNF-06-P-01: Redacción completa de PII de menores y secretos en logs y eventos', () => {
      const rawPayload = {
        action: 'STUDENT_ENROLLED',
        given_names: 'Lucia Valentina',
        family_names: 'Vargas Perez',
        document_number: '74839201',
        student_name: 'Lucia Vargas',
        school_id: school1Id,
        password: 'SuperSecretPassword123!',
        jwt_token: 'Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...',
        raw_bytes: Buffer.from('RAW_PICTURE_BYTES'),
        nestedDetails: {
          auth_token: 'secret-auth-999',
          dni: '74839201',
          cleanMetadata: '4to Primaria A',
        },
      };

      const redacted = service.redactPiiAndSecrets(rawPayload) as any;

      expect(redacted.given_names).toBe('[REDACTED_PII]');
      expect(redacted.family_names).toBe('[REDACTED_PII]');
      expect(redacted.document_number).toBe('[REDACTED_PII]');
      expect(redacted.student_name).toBe('[REDACTED_PII]');
      expect(redacted.password).toBe('[REDACTED_SECRET]');
      expect(redacted.jwt_token).toBe('[REDACTED_SECRET]');
      expect(redacted.raw_bytes).toBe('[REDACTED_BINARY]');
      expect(redacted.nestedDetails.auth_token).toBe('[REDACTED_SECRET]');
      expect(redacted.nestedDetails.dni).toBe('[REDACTED_PII]');
      expect(redacted.nestedDetails.cleanMetadata).toBe('4to Primaria A');
      expect(redacted.school_id).toBe(school1Id);

      const check = service.assertPayloadSanitized(redacted);
      expect(check.isClean).toBe(true);
      expect(check.violations).toHaveLength(0);
    });

    it('TC-RNF-06-P-02: Generación de URL firmada privada de corta duración para medios', () => {
      const mediaUrl = service.generateSecureMediaUrl({
        schoolId: school1Id,
        studentId: student1Id,
        mediaType: 'STUDENT_PHOTO',
        ttlSeconds: 180, // 3 minutos
        isPublic: false,
      });

      expect(mediaUrl.isPrivate).toBe(true);
      expect(mediaUrl.ttlSeconds).toBe(180);
      expect(mediaUrl.url).toContain('https://api.asistencia.edu.pe/media/secure/');
      expect(mediaUrl.url).toContain(`expires=`);
      expect(mediaUrl.url).toContain(`sig=`);
      expect(mediaUrl.signature).toHaveLength(64); // SHA-256 HMAC
    });

    it('TC-RNF-06-P-03: Transmisión conforme de tokens QR exclusivamente por POST HTTPS en el cuerpo', () => {
      const check = service.validateQrSubmission(
        'POST',
        'https://api.asistencia.edu.pe/api/v3/gate/scans/confirm',
        {
          qrToken: 'cipher-token-xyz-987654321',
          deviceId: 'device-gate-01',
        }
      );

      expect(check.isCompliant).toBe(true);
      expect(check.httpMethod).toBe('POST');
      expect(check.hasTokenInUrl).toBe(false);
      expect(check.hasTokenInBody).toBe(true);
    });

    it('TC-RNF-06-P-04: Acceso legítimo de apoderado a su hijo y reporte consolidado RNF-06', async () => {
      // El apoderado vinculado accede exitosamente sin error
      await expect(
        service.assertGuardianStudentAccess(guardianAccountId, student1Id, school1Id)
      ).resolves.not.toThrow();

      const report = service.buildPrivacyMinimizationReport(school1Id);
      expect(report.meetsRnf06).toBe(true);
      expect(report.logsSanitized).toBe(true);
      expect(report.qrTransmissionCompliant).toBe(true);
      expect(report.mediaAccessCompliant).toBe(true);
      expect(report.crossTenantIsolationVerified).toBe(true);
    });
  });

  describe('Escenarios Negativos e Invariantes Obligatorios (TC-RNF-06-N)', () => {
    it('TC-RNF-06-N-01: Invariante Obligatorio: Rechaza generar o servir fotos públicas de menores', () => {
      // Intento de generar una URL pública para la foto del menor
      expect(() =>
        service.generateSecureMediaUrl({
          schoolId: school1Id,
          studentId: student1Id,
          mediaType: 'STUDENT_PHOTO',
          isPublic: true, // ¡Prohibido por RNF-06!
        })
      ).toThrow(ValidationError);

      expect(() =>
        service.generateSecureMediaUrl({
          schoolId: school1Id,
          studentId: student1Id,
          mediaType: 'STUDENT_PHOTO',
          isPublic: true,
        })
      ).toThrow(/Las fotografías y credenciales de menores no pueden ser públicas/i);
    });

    it('TC-RNF-06-N-02: Invariante Obligatorio: Rechaza token QR en GET o expuesto en URL/query params', () => {
      // Intento de enviar el token por GET
      expect(() =>
        service.validateQrSubmission(
          'GET',
          'https://api.asistencia.edu.pe/api/v3/gate/scans',
          { qrToken: 'token-abc' }
        )
      ).toThrow(ValidationError);

      // Intento de exponer el token en el query string de la URL
      expect(() =>
        service.validateQrSubmission(
          'POST',
          'https://api.asistencia.edu.pe/api/v3/gate/scans?token=secret-qr-token-123',
          { qrToken: 'token-abc' }
        )
      ).toThrow(/El token QR no puede exponerse en la URL o query params/i);
    });

    it('TC-RNF-06-N-03: Invariante Obligatorio: Rechaza acceso cross-tenant a reportes de otra escuela', () => {
      // Intento de consultar reportes de School 2 desde School 1
      expect(() =>
        service.assertCrossTenantReportAccess(school1Id, school2Id)
      ).toThrow(ForbiddenError);

      expect(() =>
        service.assertCrossTenantReportAccess(school1Id, school2Id)
      ).toThrow(/intento de acceso no autorizado a reportes de otra institución escolar/i);
    });

    it('TC-RNF-06-N-04: Invariante Obligatorio: Rechaza a apoderado que intenta acceder a menor ajeno (IDOR)', async () => {
      // Apoderado 2 intenta consultar expediente de Estudiante 1 (hijo de Apoderada 1)
      await expect(
        service.assertGuardianStudentAccess(otherGuardianAccountId, student1Id, school1Id)
      ).rejects.toThrow(ForbiddenError);

      await expect(
        service.assertGuardianStudentAccess(otherGuardianAccountId, student1Id, school1Id)
      ).rejects.toThrow(/el apoderado no tiene un vínculo activo verificado con el estudiante/i);
    });
  });
});
