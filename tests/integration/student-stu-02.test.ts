import { describe, it, expect, beforeEach } from 'vitest';
import sharp from 'sharp';
import { getAppPool } from '../../src/server/db/pool.js';
import { ControlledTestClock } from '../../src/server/utils/clock.js';
import { AuthService } from '../../src/server/auth/auth_service.js';
import { StudentService } from '../../src/server/students/student_service.js';
import {
  ForbiddenError,
  ValidationError,
  NotFoundError,
} from '../../src/server/contracts/errors.js';

/**
 * Genera un buffer JPEG sintético válido con segmento EXIF APP1 para pruebas de sanitización
 */
async function createSyntheticJpegWithExif(): Promise<Buffer> {
  return sharp({ create: { width: 640, height: 480, channels: 3, background: '#506478' } })
    .jpeg().withExif({ IFD0: { Artist: 'CameraModel123456' } }).toBuffer();
}

describe('T-STU-02: Fotografía privada (RF-STU-02, TC-STU-02-P/N)', () => {
  const pool = getAppPool();
  let clock: ControlledTestClock;
  let authService: AuthService;
  let studentService: StudentService;

  const schoolId = '00000000-0000-4000-8000-000000000009';
  const otherSchoolId = '00000000-0000-4000-8000-000000000010';

  const adminEmail = 'admin.stu02@colegio.edu.pe';
  const adminPassword = 'AdminPasswordStu02!';
  let adminAccountId: string;

  const teacherEmail = 'docente.stu02@colegio.edu.pe';
  let teacherAccountId: string;

  let studentId: string;

  beforeEach(async () => {
    clock = new ControlledTestClock('2026-03-01T08:00:00.000Z');
    authService = new AuthService(pool, clock, 'test-secret-key-for-session-tokens-min-32-chars');
    studentService = new StudentService(pool, clock, authService, 'test-photo-hmac-signing-key-32-chars');

    // 1. Preparar escuelas de prueba
    await pool.query(
      `INSERT INTO app.schools (id, name, timezone, status, support_contact, version)
       VALUES ($1, 'Colegio Fotos Test', 'America/Lima', 'ACTIVE', 'soporte@fotos.edu.pe', 1)
       ON CONFLICT (id) DO NOTHING`,
      [schoolId]
    );

    await pool.query(
      `INSERT INTO app.schools (id, name, timezone, status, support_contact, version)
       VALUES ($1, 'Otro Colegio Fotos', 'America/Lima', 'ACTIVE', 'soporte@otrofotos.edu.pe', 1)
       ON CONFLICT (id) DO NOTHING`,
      [otherSchoolId]
    );

    // 2. Limpiar datos de fotos y alumnos en estas escuelas
    await pool.query(`DELETE FROM app.student_photos WHERE school_id IN ($1, $2)`, [schoolId, otherSchoolId]);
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
      ) VALUES ('LOCAL', $1, $1, 'Admin', 'Stu02', TRUE, 1, $2)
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
      ) VALUES ('LOCAL', $1, $1, 'Docente', 'Stu02', TRUE, 1, $2)
      RETURNING id`,
      [teacherEmail, teacherHashed]
    );
    teacherAccountId = teacherRes.rows[0].id;
    await pool.query(
      `INSERT INTO app.account_roles (account_id, school_id, role, valid_from)
       VALUES ($1, $2, 'TEACHER', '2026-01-01')`,
      [teacherAccountId, schoolId]
    );

    // 4. Crear estudiante activo
    const student = await studentService.createStudent(adminAccountId, schoolId, {
      code: 'EST-FOTO-001',
      givenNames: 'Mateo',
      familyNames: 'Quiroz Vargas',
    });
    studentId = student.id;
  });

  describe('TC-STU-02-P: Escenario Positivo — Subida, sanitización EXIF, URL firmada y acceso autorizado', () => {
    it('debe subir foto válida, purgar metadatos EXIF, generar URL firmada temporal y entregar la imagen', async () => {
      const rawJpegWithExif = await createSyntheticJpegWithExif();
      expect(rawJpegWithExif.toString('binary')).toContain('Exif');
      expect(rawJpegWithExif.toString('binary')).toContain('CameraModel123456');

      // 1. Subida de fotografía por ADMIN
      const uploaded = await studentService.uploadPhoto(adminAccountId, schoolId, studentId, rawJpegWithExif, 'image/jpeg');

      expect(uploaded.id).toBeDefined();
      expect(uploaded.studentId).toBe(studentId);
      expect(uploaded.schoolId).toBe(schoolId);
      expect(uploaded.status).toBe('ACTIVE');
      expect(uploaded.version).toBe(1);
      expect(uploaded.mimeType).toBe('image/jpeg');
      expect(uploaded.byteSize).toBeLessThan(rawJpegWithExif.length); // Más liviana al remover EXIF

      // 2. Comprobar que los metadatos EXIF han sido eliminados de la base de datos
      const photoRow = await pool.query(
        `SELECT image_data FROM app.student_photos WHERE id = $1`,
        [uploaded.id]
      );
      const storedBuffer = photoRow.rows[0].image_data;
      expect(storedBuffer.toString('binary')).not.toContain('Exif');
      expect(storedBuffer.toString('binary')).not.toContain('CameraModel123456');

      // 3. Generar URL de visualización firmada de corta duración (TTL 5 min)
      const signed = await studentService.getSignedPhotoUrl(adminAccountId, schoolId, studentId, { ttlSeconds: 300 });

      expect(signed.photoId).toBe(uploaded.id);
      expect(signed.url).toContain(`/api/students/${studentId}/photo?token=`);
      expect(signed.token).toBeDefined();
      expect(new Date(signed.expiresAt).getTime()).toBeGreaterThan(clock.now().getTime());

      // 4. Obtener fotografía usando el token firmado
      const retrieved = await studentService.getPhotoByToken(signed.token);
      expect(retrieved.mimeType).toBe('image/jpeg');
      expect(retrieved.buffer.length).toBe(uploaded.byteSize);

      // 5. Docente con asignación en la escuela también puede solicitar la URL firmada para control de aula
      const teacherSigned = await studentService.getSignedPhotoUrl(teacherAccountId, schoolId, studentId);
      expect(teacherSigned.token).toBeDefined();
      const teacherRetrieved = await studentService.getPhotoByToken(teacherSigned.token);
      expect(teacherRetrieved.mimeType).toBe('image/jpeg');

      // 6. Subir una nueva fotografía reemplaza a la anterior marcándola SUPERSEDED e incrementando versión
      const uploadedV2 = await studentService.uploadPhoto(adminAccountId, schoolId, studentId, rawJpegWithExif, 'image/jpeg');
      expect(uploadedV2.version).toBe(2);
      expect(uploadedV2.status).toBe('ACTIVE');

      const prevPhotoRow = await pool.query(
        `SELECT status FROM app.student_photos WHERE id = $1`,
        [uploaded.id]
      );
      expect(prevPhotoRow.rows[0].status).toBe('SUPERSEDED');
    });
  });

  describe('TC-STU-02-N: Escenario Negativo — Rechazo de malware, fotos ajenas, tokens vencidos y permisos', () => {
    it('debe rechazar archivo con script embebido o payload malicioso con ValidationError', async () => {
      const maliciousPayload = Buffer.from(
        '\xff\xd8\xff\xe0\x00\x10JFIF\x00\x01\x01\x00\x00\x01\x00\x01\x00\x00<script>alert("hack")</script>\xff\xd9'
      );

      await expect(
        studentService.uploadPhoto(adminAccountId, schoolId, studentId, maliciousPayload, 'image/jpeg')
      ).rejects.toThrow(ValidationError);
    });

    it('debe rechazar archivo no correspondiente a imagen o con magic bytes inválidos con ValidationError', async () => {
      const textBuffer = Buffer.from('ESTO_NO_ES_UNA_IMAGEN_SINO_UN_TEXTO_PLANO_DE_PRUEBA');

      await expect(
        studentService.uploadPhoto(adminAccountId, schoolId, studentId, textBuffer, 'image/jpeg')
      ).rejects.toThrow(ValidationError);
    });

    it('debe rechazar archivo que supere el límite máximo de 2 MB con ValidationError', async () => {
      // 2.5 MB de datos
      const oversizedBuffer = Buffer.alloc(2.5 * 1024 * 1024, 0xff);
      oversizedBuffer[0] = 0xff;
      oversizedBuffer[1] = 0xd8;

      await expect(
        studentService.uploadPhoto(adminAccountId, schoolId, studentId, oversizedBuffer, 'image/jpeg')
      ).rejects.toThrow(ValidationError);
    });

    it('debe rechazar entrega de foto si el enlace firmado ya expiró con ForbiddenError', async () => {
      const validJpeg = await createSyntheticJpegWithExif();
      await studentService.uploadPhoto(adminAccountId, schoolId, studentId, validJpeg);

      // Generar URL con TTL de 60 segundos
      const signed = await studentService.getSignedPhotoUrl(adminAccountId, schoolId, studentId, { ttlSeconds: 60 });

      // Avanzar reloj 120 segundos hacia el futuro (superando el TTL de 60s)
      clock.advance(120 * 1000);

      await expect(
        studentService.getPhotoByToken(signed.token)
      ).rejects.toThrow(ForbiddenError);
    });

    it('debe rechazar entrega de foto con token firmado alterado o firma inválida con ForbiddenError', async () => {
      const validJpeg = await createSyntheticJpegWithExif();
      await studentService.uploadPhoto(adminAccountId, schoolId, studentId, validJpeg);

      const signed = await studentService.getSignedPhotoUrl(adminAccountId, schoolId, studentId);
      const tamperedToken = signed.token + 'alteracion';

      await expect(
        studentService.getPhotoByToken(tamperedToken)
      ).rejects.toThrow(ForbiddenError);
    });

    it('debe rechazar uploadPhoto si el usuario no tiene rol ADMIN con ForbiddenError', async () => {
      const validJpeg = await createSyntheticJpegWithExif();

      await expect(
        studentService.uploadPhoto(teacherAccountId, schoolId, studentId, validJpeg)
      ).rejects.toThrow(ForbiddenError);
    });

    it('debe rechazar uploadPhoto o getSignedPhotoUrl para estudiante inexistente o de otro colegio', async () => {
      const validJpeg = await createSyntheticJpegWithExif();
      const nonExistentId = '00000000-0000-4000-8000-000000000999';

      await expect(
        studentService.uploadPhoto(adminAccountId, schoolId, nonExistentId, validJpeg)
      ).rejects.toThrow(NotFoundError);

      await expect(
        studentService.getSignedPhotoUrl(adminAccountId, schoolId, nonExistentId)
      ).rejects.toThrow(NotFoundError);
    });
  });
});
