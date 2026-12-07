import { Pool, type PoolClient } from 'pg';
import { randomUUID, createHash, createHmac } from 'node:crypto';
import { Clock } from '../utils/clock.js';
import { AuthService } from '../auth/auth_service.js';
import {
  Student,
  StudentInput,
  StudentInputSchema,
  StudentUpdateInput,
  StudentUpdateInputSchema,
  StudentDeactivateInput,
  StudentDeactivateInputSchema,
  StudentPage,
  StudentStatus,
  StudentPhotoMetadata,
  SignedPhotoUrl,
  Enrollment,
  EnrollmentInput,
  EnrollmentInputSchema,
  EnrollmentChangeInput,
  EnrollmentChangeInputSchema,
  EnrollmentChangeResult,
  EnrollmentStatus,
  RosterEntry,
  type RosterIncorporation,
  type RosterTransfer,
  RosterPage,
  RosterQuery,
  RosterQuerySchema,
} from '../contracts/dtos/student.js';
import {
  ForbiddenError,
  NotFoundError,
  ConflictError,
  ValidationError,
} from '../contracts/errors.js';
import { sanitizeAndStripExif } from './image_sanitizer.js';
import { StudentTransactions, type StudentMutationContext } from './student_transactions.js';

export class StudentService {
  private pool: Pool;
  private clock: Clock;
  private authService: AuthService;
  private photoSigningSecret: string;

  constructor(
    pool: Pool,
    clock: Clock,
    authService: AuthService,
    photoSigningSecret: string = 'default-photo-signing-secret-for-test-purposes-32-chars'
  ) {
    this.pool = pool;
    this.clock = clock;
    this.authService = authService;
    this.photoSigningSecret = photoSigningSecret;
  }

  /**
   * Verifica que el actor tenga rol ADMIN vigente en la escuela.
   */
  private async assertAdmin(actorId: string, schoolId: string): Promise<void> {
    const today = this.clock.todaySchoolDay();
    const res = await this.pool.query(
      `SELECT 1 FROM app.account_roles
       WHERE account_id = $1
         AND school_id = $2
         AND role = 'ADMIN'
         AND valid_from <= $3
         AND (valid_to IS NULL OR valid_to >= $3)`,
      [actorId, schoolId, today]
    );

    if (res.rows.length === 0) {
      throw new ForbiddenError('Acción restringida: solo un administrador vigente puede gestionar el padrón de estudiantes');
    }
  }

  /**
   * Verifica que el actor tenga acceso vigente a la escuela (ADMIN, TEACHER, STAFF, GUARDIAN).
   */
  private async assertSchoolAccess(actorId: string, schoolId: string): Promise<void> {
    const today = this.clock.todaySchoolDay();
    const res = await this.pool.query(
      `SELECT 1 FROM app.account_roles
       WHERE account_id = $1
         AND school_id = $2
         AND valid_from <= $3
         AND (valid_to IS NULL OR valid_to >= $3)`,
      [actorId, schoolId, today]
    );

    if (res.rows.length === 0) {
      throw new ForbiddenError('Acción restringida: actor sin acceso activo a la escuela especificada');
    }
  }

  /**
   * Autorización por objeto para lecturas de historial/asignación de un estudiante (RF-STU-03, DEC-19).
   * Personal escolar activo (ADMIN, TEACHER, STAFF) tiene acceso dentro de su colegio;
   * un apoderado (GUARDIAN) solo puede consultar estudiantes con vínculo activo verificado.
   */
  private async assertStudentReadAccess(actorId: string, schoolId: string, studentId: string): Promise<void> {
    const today = this.clock.todaySchoolDay();
    const roleRes = await this.pool.query(
      `SELECT role FROM app.account_roles
       WHERE account_id = $1
         AND school_id = $2
         AND valid_from <= $3
         AND (valid_to IS NULL OR valid_to >= $3)`,
      [actorId, schoolId, today]
    );

    if (roleRes.rows.length === 0) {
      throw new ForbiddenError('Acción restringida: actor sin acceso activo a la escuela especificada');
    }

    const roles = new Set(roleRes.rows.map((r) => String(r.role)));
    if (roles.has('ADMIN') || roles.has('TEACHER') || roles.has('STAFF')) {
      return;
    }

    if (roles.has('GUARDIAN')) {
      const linkRes = await this.pool.query(
        `SELECT 1
         FROM app.guardian_student_links gsl
         JOIN app.guardians g ON g.id = gsl.guardian_id AND g.school_id = gsl.school_id
         WHERE gsl.school_id = $1
           AND gsl.student_id = $2
           AND g.account_id = $3
           AND g.status = 'ACTIVE'
           AND gsl.status = 'ACTIVE'
           AND gsl.valid_from <= $4::date
           AND (gsl.valid_to IS NULL OR gsl.valid_to >= $4::date)
         LIMIT 1`,
        [schoolId, studentId, actorId, today]
      );
      if (linkRes.rows.length > 0) {
        return;
      }
    }

    throw new ForbiddenError('Acción restringida: no cuenta con autorización sobre el estudiante solicitado');
  }

  private formatSqlDate(val: unknown): string | null {
    if (!val) return null;
    if (typeof val === 'string') return val.substring(0, 10);
    const d = val instanceof Date ? val : new Date(val as string | number);
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }

  /**
   * Mapea fila de app.students al DTO Student.
   */
  private mapRowToStudent(row: any): Student {
    return {
      id: row.id,
      schoolId: row.school_id,
      code: row.code,
      givenNames: row.given_names,
      familyNames: row.family_names,
      documentType: row.document_type || null,
      documentNumber: row.document_number || null,
      status: row.status as StudentStatus,
      version: Number(row.version),
      ...(row.photo_available !== undefined ? { photoAvailable: row.photo_available } : {}),
      createdAt: row.created_at ? new Date(row.created_at).toISOString() : undefined,
      updatedAt: row.updated_at ? new Date(row.updated_at).toISOString() : undefined,
    };
  }

  /**
   * Registra un nuevo estudiante en la institución (RF-STU-01, T-STU-01).
   */
  async createStudent(
    actorId: string,
    schoolId: string,
    rawInput: StudentInput,
    correlationId?: string,
    context?: StudentMutationContext
  ): Promise<Student> {
    const parseResult = StudentInputSchema.safeParse(rawInput);
    if (!parseResult.success) {
      throw new ValidationError(`Datos de estudiante inválidos: ${parseResult.error.issues.map((i) => i.message).join(', ')}`);
    }
    const input = parseResult.data;

    return new StudentTransactions(this.pool, this.clock, this.authService).run(actorId, schoolId,
      client => this.insertStudent(client, actorId, schoolId, input, correlationId), context);
  }

  private async insertStudent(
    client: PoolClient, actorId: string, schoolId: string, rawInput: StudentInput, correlationId?: string,
  ): Promise<Student> {
    const input = StudentInputSchema.parse(rawInput);
    // Verificar unicidad de código de estudiante en la escuela
    const existing = await client.query(
      `SELECT 1 FROM app.students WHERE school_id = $1 AND code = $2`,
      [schoolId, input.code]
    );
    if (existing.rows.length > 0) {
      throw new ConflictError(`Ya existe un estudiante con el código '${input.code}' en esta institución`);
    }

    const insertRes = await client.query(
      `INSERT INTO app.students (
         school_id, code, given_names, family_names, document_type, document_number, status, version
       ) VALUES ($1, $2, $3, $4, $5, $6, 'ACTIVE', 1)
       RETURNING id, school_id, code, given_names, family_names, document_type, document_number, status, version, created_at, updated_at`,
      [
        schoolId,
        input.code,
        input.givenNames,
        input.familyNames,
        input.documentType || 'DNI',
        input.documentNumber || null,
      ]
    );

    const createdRow = insertRes.rows[0];

    // Auditoría append-only
    await client.query(
      `INSERT INTO app.audit_events (
         school_id, actor_id, action, object_type, object_id, correlation_id, reason, details
       ) VALUES ($1, $2, 'STUDENT_CREATED', 'STUDENT', $3, $4, 'Registro inicial de estudiante en padrón escolar', $5)`,
      [
        schoolId,
        actorId,
        createdRow.id,
        correlationId || randomUUID(),
        JSON.stringify({
          code: createdRow.code,
          givenNames: createdRow.given_names,
          familyNames: createdRow.family_names,
          documentNumber: createdRow.document_number,
        }),
      ]
    );

    return this.mapRowToStudent(createdRow);
  }

  /**
   * Obtiene la ficha de un estudiante por su identificador único (RF-STU-01).
   */
  async getStudent(actorId: string, schoolId: string, studentId: string): Promise<Student> {
    await this.assertSchoolAccess(actorId, schoolId);

    const res = await this.pool.query(
      `SELECT s.id, s.school_id, s.code, s.given_names, s.family_names, s.document_type, s.document_number,
              s.status, s.version, s.created_at, s.updated_at,
              EXISTS(SELECT 1 FROM app.student_photos p
                     WHERE p.school_id=s.school_id AND p.student_id=s.id AND p.status='ACTIVE') AS photo_available
       FROM app.students s
       WHERE s.school_id = $1 AND s.id = $2`,
      [schoolId, studentId]
    );

    if (res.rows.length === 0) {
      throw new NotFoundError('Estudiante no encontrado en la institución');
    }

    return this.mapRowToStudent(res.rows[0]);
  }

  /**
   * Lista estudiantes con paginación y filtros opcionales (RF-STU-01).
   */
  async listStudents(
    actorId: string,
    schoolId: string,
    query: {
      status?: StudentStatus;
      search?: string;
      limit?: number;
      cursor?: string;
      dni?: string;
      shift?: 'morning' | 'afternoon';
      sectionId?: string;
    }
  ): Promise<StudentPage> {
    await this.assertSchoolAccess(actorId, schoolId);

    const limit = Math.min(Math.max(query.limit || 50, 1), 200);
    const params: any[] = [schoolId];
    let sql = `
      SELECT id, school_id, code, given_names, family_names, document_type, document_number, status, version, created_at, updated_at
      , EXISTS(SELECT 1 FROM app.student_photos p WHERE p.school_id=s.school_id AND p.student_id=s.id AND p.status='ACTIVE') AS photo_available
      FROM app.students s
      WHERE school_id = $1
    `;

    if (query.status) {
      params.push(query.status);
      sql += ` AND status = $${params.length}`;
    }

    if (query.search && query.search.trim().length > 0) {
      params.push(`%${query.search.trim()}%`);
      const searchIdx = params.length;
      sql += ` AND (code ILIKE $${searchIdx}
        OR (given_names || ' ' || family_names) ILIKE $${searchIdx}
        OR (family_names || ' ' || given_names) ILIKE $${searchIdx}
        OR document_number ILIKE $${searchIdx})`;
    }

    if (query.dni) {
      params.push(query.dni);
      sql += ` AND document_type = 'DNI' AND document_number = $${params.length}`;
    }
    if (query.shift || query.sectionId) {
      const school = (await this.pool.query('SELECT timezone FROM app.schools WHERE id=$1', [schoolId])).rows[0];
      params.push(this.clock.todaySchoolDay(school?.timezone || 'America/Lima'));
      const day = `$${params.length}`;
      sql += ` AND EXISTS(SELECT 1 FROM app.enrollments e
        JOIN app.sections sec ON sec.id=e.section_id AND sec.school_id=e.school_id
        JOIN app.academic_years ay ON ay.id=e.academic_year_id AND ay.id=sec.academic_year_id AND ay.school_id=e.school_id
        JOIN app.shifts sh ON sh.id=sec.shift_id AND sh.school_id=sec.school_id
        JOIN app.levels lev ON lev.id=sh.level_id AND lev.school_id=sh.school_id
        WHERE e.student_id=s.id AND e.school_id=s.school_id AND e.status IN ('ACTIVE','TRANSFERRED')
          AND e.valid_from <= ${day}::date AND (e.valid_to IS NULL OR e.valid_to >= ${day}::date)
          AND ay.start_date <= ${day}::date AND ay.end_date >= ${day}::date`;
      if (query.shift) {
        // Canonical institutional codes, also enforced by the calendar configuration boundary.
        params.push(query.shift === 'morning' ? 'MANANA' : 'TARDE', query.shift === 'morning' ? 'PRIMARIA' : 'SECUNDARIA');
        sql += ` AND sh.code=$${params.length-1} AND lev.code=$${params.length}`;
      }
      if (query.sectionId) { params.push(query.sectionId); sql += ` AND sec.id=$${params.length}`; }
      sql += ')';
    }

    if (query.cursor) {
      params.push(query.cursor);
      sql += ` AND code > $${params.length}`;
    }

    sql += ` ORDER BY code ASC LIMIT $${params.length + 1}`;
    params.push(limit + 1);

    const res = await this.pool.query(sql, params);
    const hasMore = res.rows.length > limit;
    const items = hasMore ? res.rows.slice(0, limit) : res.rows;
    const nextCursor = hasMore ? items[items.length - 1].code : null;

    return {
      items: items.map((r) => this.mapRowToStudent(r)),
      nextCursor,
    };
  }

  /**
   * Actualiza datos maestros de un estudiante con control de concurrencia optimista (RF-STU-01).
   */
  async updateStudent(
    actorId: string,
    schoolId: string,
    studentId: string,
    rawInput: StudentUpdateInput,
    correlationId?: string,
    context?: StudentMutationContext
  ): Promise<Student> {
    const parseResult = StudentUpdateInputSchema.safeParse(rawInput);
    if (!parseResult.success) {
      throw new ValidationError(`Datos de actualización inválidos: ${parseResult.error.issues.map((i) => i.message).join(', ')}`);
    }
    const input = parseResult.data;

    return new StudentTransactions(this.pool, this.clock, this.authService).run(actorId, schoolId, async client => {
      const currentRes = await client.query(
        `SELECT id, school_id, code, given_names, family_names, document_type, document_number, status, version
         FROM app.students
         WHERE school_id = $1 AND id = $2
         FOR UPDATE`,
        [schoolId, studentId]
      );

      if (currentRes.rows.length === 0) {
        throw new NotFoundError('Estudiante no encontrado');
      }

      const current = currentRes.rows[0];

      if (Number(current.version) !== input.expectedVersion) {
        throw new ConflictError(
          `Conflicto de concurrencia: la versión esperada (${input.expectedVersion}) no coincide con la versión actual en base de datos (${current.version})`
        );
      }

      const newGivenNames = input.givenNames ?? current.given_names;
      const newFamilyNames = input.familyNames ?? current.family_names;
      const newDocType = input.documentType ?? current.document_type;
      const newDocNumber = input.documentNumber !== undefined ? input.documentNumber : current.document_number;

      const updateRes = await client.query(
        `UPDATE app.students
         SET given_names = $1,
             family_names = $2,
             document_type = $3,
             document_number = $4,
             version = version + 1,
             updated_at = NOW()
         WHERE school_id = $5 AND id = $6
         RETURNING id, school_id, code, given_names, family_names, document_type, document_number, status, version, created_at, updated_at`,
        [newGivenNames, newFamilyNames, newDocType, newDocNumber, schoolId, studentId]
      );

      const updatedRow = updateRes.rows[0];

      await client.query(
        `INSERT INTO app.audit_events (
           school_id, actor_id, action, object_type, object_id, correlation_id, reason, details
         ) VALUES ($1, $2, 'STUDENT_UPDATED', 'STUDENT', $3, $4, $5, $6)`,
        [
          schoolId,
          actorId,
          studentId,
          correlationId || randomUUID(),
          input.reason,
          JSON.stringify({
            previous: {
              givenNames: current.given_names,
              familyNames: current.family_names,
              documentType: current.document_type,
              documentNumber: current.document_number,
              version: current.version,
            },
            updated: {
              givenNames: updatedRow.given_names,
              familyNames: updatedRow.family_names,
              documentType: updatedRow.document_type,
              documentNumber: updatedRow.document_number,
              version: updatedRow.version,
            },
          }),
        ]
      );

      return this.mapRowToStudent(updatedRow);
    }, context);
  }

  /**
   * Desactiva lógicamente a un estudiante preservando el historial completo (RF-STU-01).
   * No realiza borrado físico destructivo bajo ninguna circunstancia.
   */
  async deactivateStudent(
    actorId: string,
    schoolId: string,
    studentId: string,
    rawInput: StudentDeactivateInput,
    correlationId?: string,
    context?: StudentMutationContext
  ): Promise<Student> {
    const parseResult = StudentDeactivateInputSchema.safeParse(rawInput);
    if (!parseResult.success) {
      throw new ValidationError(`Datos de desactivación inválidos: ${parseResult.error.issues.map((i) => i.message).join(', ')}`);
    }
    const input = parseResult.data;

    return new StudentTransactions(this.pool, this.clock, this.authService).run(actorId, schoolId, async client => {
      const currentRes = await client.query(
        `SELECT id, school_id, code, given_names, family_names, document_type, document_number, status, version
         FROM app.students
         WHERE school_id = $1 AND id = $2
         FOR UPDATE`,
        [schoolId, studentId]
      );

      if (currentRes.rows.length === 0) {
        throw new NotFoundError('Estudiante no encontrado');
      }

      const current = currentRes.rows[0];

      if (Number(current.version) !== input.expectedVersion) {
        throw new ConflictError(
          `Conflicto de concurrencia: la versión esperada (${input.expectedVersion}) no coincide con la versión actual en base de datos (${current.version})`
        );
      }

      const updateRes = await client.query(
        `UPDATE app.students
         SET status = 'INACTIVE',
             version = version + 1,
             updated_at = NOW()
         WHERE school_id = $1 AND id = $2
         RETURNING id, school_id, code, given_names, family_names, document_type, document_number, status, version, created_at, updated_at`,
        [schoolId, studentId]
      );

      const updatedRow = updateRes.rows[0];

      // Preserve credential history while making every pending or active card unusable.
      await client.query(`UPDATE app.student_qr_credentials SET status='REVOKED',revoked_at=$1,revoked_by=$2,
        revocation_reason=$3,version=version+1,updated_at=$1 WHERE school_id=$4 AND student_id=$5 AND status IN ('PENDING','ACTIVE')`,
        [this.clock.now(),actorId,input.reason,schoolId,studentId]);

      await client.query(
        `INSERT INTO app.audit_events (
           school_id, actor_id, action, object_type, object_id, correlation_id, reason, details
         ) VALUES ($1, $2, 'STUDENT_DEACTIVATED', 'STUDENT', $3, $4, $5, $6)`,
        [
          schoolId,
          actorId,
          studentId,
          correlationId || randomUUID(),
          input.reason,
          JSON.stringify({
            previousStatus: current.status,
            newStatus: 'INACTIVE',
            version: updatedRow.version,
          }),
        ]
      );

      return this.mapRowToStudent(updatedRow);
    }, context);
  }

  /**
   * Sube una fotografía para un estudiante, purga metadatos EXIF, genera miniatura
   * y la almacena de forma privada y versionada (RF-STU-02, T-STU-02).
   */
  async uploadPhoto(
    actorId: string,
    schoolId: string,
    studentId: string,
    fileBuffer: Buffer,
    declaredMimeType?: string,
    correlationId?: string,
    context?: StudentMutationContext
  ): Promise<StudentPhotoMetadata> {

    // Sanitización, validación de magic bytes y eliminación de EXIF
    const sanitized = await sanitizeAndStripExif(fileBuffer, declaredMimeType);
    const fileHash = createHash('sha256').update(sanitized.sanitizedBuffer).digest('hex');

    return new StudentTransactions(this.pool, this.clock, this.authService).run(actorId, schoolId, async client => {
      const student = (await client.query(`SELECT id,status FROM app.students WHERE school_id=$1 AND id=$2 FOR UPDATE`, [schoolId,studentId])).rows[0];
      if (!student) throw new NotFoundError('Estudiante no encontrado en la institución');
      if (student.status !== 'ACTIVE') throw new ConflictError('El estudiante está desactivado.', 'STUDENT_INACTIVE');

      // 1. Marcar cualquier fotografía previa como SUPERSEDED
      await client.query(
        `UPDATE app.student_photos
         SET status = 'SUPERSEDED'
         WHERE school_id = $1 AND student_id = $2 AND status = 'ACTIVE'`,
        [schoolId, studentId]
      );

      // 2. Determinar siguiente número de versión para el estudiante
      const verRes = await client.query(
        `SELECT COALESCE(MAX(version), 0) + 1 AS next_version
         FROM app.student_photos
         WHERE school_id = $1 AND student_id = $2`,
        [schoolId, studentId]
      );
      const nextVersion = Number(verRes.rows[0].next_version);

      // 3. Insertar nueva fotografía activa
      const insertRes = await client.query(
        `INSERT INTO app.student_photos (
           school_id, student_id, file_hash, mime_type, byte_size,
           image_data, thumbnail_data, status, version, created_by
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, 'ACTIVE', $8, $9)
         RETURNING id, school_id, student_id, file_hash, mime_type, byte_size, status, version, created_at`,
        [
          schoolId,
          studentId,
          fileHash,
          sanitized.mimeType,
          sanitized.byteSize,
          sanitized.sanitizedBuffer,
          sanitized.thumbnailBuffer,
          nextVersion,
          actorId,
        ]
      );

      const row = insertRes.rows[0];

      // 4. Auditoría append-only
      await client.query(
        `INSERT INTO app.audit_events (
           school_id, actor_id, action, object_type, object_id, correlation_id, reason, details
         ) VALUES ($1, $2, 'STUDENT_PHOTO_UPLOADED', 'STUDENT_PHOTO', $3, $4, 'Actualización de fotografía oficial', $5)`,
        [
          schoolId,
          actorId,
          row.id,
          correlationId || randomUUID(),
          JSON.stringify({
            studentId,
            fileHash: row.file_hash,
            byteSize: row.byte_size,
            version: row.version,
          }),
        ]
      );


      return {
        id: row.id,
        schoolId: row.school_id,
        studentId: row.student_id,
        fileHash: row.file_hash,
        mimeType: row.mime_type,
        byteSize: Number(row.byte_size),
        status: row.status,
        version: Number(row.version),
        createdAt: new Date(row.created_at).toISOString(),
      };
    }, context);
  }

  /**
   * Genera una URL de visualización firmada de corta duración (TTL breve)
   * accesible exclusivamente para actores autorizados en la escuela (RF-STU-02, T-STU-02).
   */
  async getSignedPhotoUrl(
    actorId: string,
    schoolId: string,
    studentId: string,
    options?: { isThumbnail?: boolean; ttlSeconds?: number }
  ): Promise<SignedPhotoUrl> {
    await this.assertSchoolAccess(actorId, schoolId);

    // Verificar que el estudiante pertenece a la escuela
    const studentRes = await this.pool.query(
      `SELECT id FROM app.students WHERE school_id = $1 AND id = $2`,
      [schoolId, studentId]
    );
    if (studentRes.rows.length === 0) {
      throw new NotFoundError('Estudiante no encontrado en la institución');
    }

    // Obtener fotografía activa
    const photoRes = await this.pool.query(
      `SELECT id FROM app.student_photos
       WHERE school_id = $1 AND student_id = $2 AND status = 'ACTIVE'`,
      [schoolId, studentId]
    );
    if (photoRes.rows.length === 0) {
      throw new NotFoundError('El estudiante no tiene una fotografía activa registrada');
    }

    const photoId = photoRes.rows[0].id;
    const ttl = Math.min(Math.max(options?.ttlSeconds || 300, 30), 3600); // Entre 30 seg y 1 hora (defecto 5 min)
    const expiresAtMs = this.clock.now().getTime() + ttl * 1000;

    // Firmar token principal
    const payload = {
      photoId,
      schoolId,
      studentId,
      isThumbnail: options?.isThumbnail ?? false,
      expiresAt: expiresAtMs,
    };
    const payloadB64 = Buffer.from(JSON.stringify(payload)).toString('base64url');
    const signature = createHmac('sha256', this.photoSigningSecret)
      .update(payloadB64)
      .digest('base64url');
    const token = `${payloadB64}.${signature}`;

    // Firmar token de miniatura
    const thumbPayload = { ...payload, isThumbnail: true };
    const thumbPayloadB64 = Buffer.from(JSON.stringify(thumbPayload)).toString('base64url');
    const thumbSig = createHmac('sha256', this.photoSigningSecret)
      .update(thumbPayloadB64)
      .digest('base64url');
    const thumbToken = `${thumbPayloadB64}.${thumbSig}`;

    return {
      photoId,
      studentId,
      url: `/api/students/${studentId}/photo?token=${token}`,
      token,
      expiresAt: new Date(expiresAtMs).toISOString(),
      thumbnailUrl: `/api/students/${studentId}/photo?token=${thumbToken}`,
    };
  }

  /**
   * Resuelve y valida el token firmado para entregar el buffer binario seguro de la fotografía
   * (RF-STU-02, T-STU-02).
   */
  async getPhotoByToken(
    token: string
  ): Promise<{ buffer: Buffer; mimeType: string; isThumbnail: boolean }> {
    if (!token || typeof token !== 'string') {
      throw new ForbiddenError('Token de acceso a fotografía no proporcionado');
    }

    const parts = token.split('.');
    if (parts.length !== 2) {
      throw new ForbiddenError('Formato de token de fotografía inválido');
    }

    const [payloadB64, signature] = parts;
    const expectedSig = createHmac('sha256', this.photoSigningSecret)
      .update(payloadB64)
      .digest('base64url');

    if (signature !== expectedSig) {
      throw new ForbiddenError('Firma del token de fotografía alterada o inválida');
    }

    let payload: { photoId: string; schoolId: string; studentId: string; isThumbnail: boolean; expiresAt: number };
    try {
      payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
    } catch {
      throw new ForbiddenError('Cuerpo de token de fotografía corrupto');
    }

    if (this.clock.now().getTime() > payload.expiresAt) {
      throw new ForbiddenError('El enlace firmado de la fotografía ha expirado');
    }

    const res = await this.pool.query(
      `SELECT mime_type, image_data, thumbnail_data
       FROM app.student_photos
       WHERE id = $1 AND school_id = $2 AND student_id = $3`,
      [payload.photoId, payload.schoolId, payload.studentId]
    );

    if (res.rows.length === 0) {
      throw new NotFoundError('Fotografía no encontrada o eliminada');
    }

    const row = res.rows[0];
    const buffer =
      payload.isThumbnail && row.thumbnail_data
        ? (row.thumbnail_data as Buffer)
        : (row.image_data as Buffer);

    return {
      buffer,
      mimeType: row.mime_type,
      isThumbnail: payload.isThumbnail,
    };
  }

  /**
   * Consulta los metadatos de la fotografía activa de un estudiante sin exponer los bytes (RF-STU-02).
   */
  async getPhotoMetadata(
    actorId: string,
    schoolId: string,
    studentId: string
  ): Promise<StudentPhotoMetadata | null> {
    await this.assertSchoolAccess(actorId, schoolId);

    const res = await this.pool.query(
      `SELECT id, school_id, student_id, file_hash, mime_type, byte_size, status, version, created_at
       FROM app.student_photos
       WHERE school_id = $1 AND student_id = $2 AND status = 'ACTIVE'`,
      [schoolId, studentId]
    );

    if (res.rows.length === 0) {
      return null;
    }

    const row = res.rows[0];
    return {
      id: row.id,
      schoolId: row.school_id,
      studentId: row.student_id,
      fileHash: row.file_hash,
      mimeType: row.mime_type,
      byteSize: Number(row.byte_size),
      status: row.status,
      version: Number(row.version),
      createdAt: new Date(row.created_at).toISOString(),
    };
  }

  async getPrivatePhoto(actorId: string, schoolId: string, studentId: string, photoId: string): Promise<{ buffer: Buffer; mimeType: string }> {
    await this.assertAdmin(actorId, schoolId);
    const row = (await this.pool.query(`SELECT p.image_data,p.mime_type FROM app.student_photos p
      JOIN app.students s ON s.id=p.student_id AND s.school_id=p.school_id
      WHERE p.school_id=$1 AND p.student_id=$2 AND p.id=$3 AND p.status='ACTIVE'`, [schoolId,studentId,photoId])).rows[0];
    if (!row) throw new NotFoundError('Fotografía no encontrada.');
    // Recode old stored photographs too: historical uploads may predate safe decoding.
    const safe = await sanitizeAndStripExif(row.image_data, row.mime_type);
    return { buffer: safe.sanitizedBuffer, mimeType: safe.mimeType };
  }

  /**
   * Mapea fila de app.enrollments al DTO Enrollment.
   */
  private mapRowToEnrollment(row: any): Enrollment {
    return {
      id: row.id,
      schoolId: row.school_id,
      academicYearId: row.academic_year_id,
      studentId: row.student_id,
      sectionId: row.section_id,
      validFrom: this.formatSqlDate(row.valid_from)!,
      validTo: this.formatSqlDate(row.valid_to),
      status: row.status as EnrollmentStatus,
      reason: row.reason || null,
      version: Number(row.version),
      createdAt: row.created_at ? new Date(row.created_at).toISOString() : undefined,
      updatedAt: row.updated_at ? new Date(row.updated_at).toISOString() : undefined,
    };
  }

  /**
   * Registra una asignación del estudiante a su sección anual del padrón de asistencia (RF-STU-03, DEC-19, T-STU-03).
   */
  async createEnrollment(
    actorId: string,
    schoolId: string,
    rawInput: EnrollmentInput,
    correlationId?: string
  ): Promise<Enrollment> {
    const parseResult = EnrollmentInputSchema.safeParse(rawInput);
    if (!parseResult.success) {
      throw new ValidationError(`Datos de matrícula inválidos: ${parseResult.error.issues.map((i) => i.message).join(', ')}`);
    }
    const input = parseResult.data;

    if (input.validTo && input.validFrom > input.validTo) {
      throw new ValidationError('La fecha de inicio (validFrom) no puede ser posterior a la fecha de término (validTo)');
    }

    return new StudentTransactions(this.pool, this.clock, this.authService).run(actorId, schoolId,
      client => this.insertEnrollment(client, actorId, schoolId, input, correlationId));
  }

  private async insertEnrollment(
    client: PoolClient, actorId: string, schoolId: string, input: EnrollmentInput, correlationId?: string,
  ): Promise<Enrollment> {
    // Bloqueo transaccional ordenado por (colegio, estudiante, año) para serializar inserciones concurrentes
    await client.query(
      `SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`,
      [`enrollment:${schoolId}:${input.studentId}:${input.academicYearId}`]
    );

    // 1. Verificar estudiante activo en la institución
    const stuRes = await client.query(
      `SELECT id, status FROM app.students WHERE school_id = $1 AND id = $2 FOR SHARE`,
      [schoolId, input.studentId]
    );
    if (stuRes.rows.length === 0) {
      throw new NotFoundError('Estudiante no encontrado en la institución');
    }
    if (stuRes.rows[0].status !== 'ACTIVE') {
      throw new ConflictError('No se puede asignar al padrón a un estudiante en estado inactivo');
    }

    // 2. Verificar año académico en la institución y vigencia dentro del año
    const yearRes = await client.query(
      `SELECT id, status, start_date, end_date FROM app.academic_years WHERE school_id = $1 AND id = $2 FOR SHARE`,
      [schoolId, input.academicYearId]
    );
    if (yearRes.rows.length === 0) {
      throw new NotFoundError('Año lectivo no encontrado en la institución');
    }
    if (yearRes.rows[0].status === 'CLOSED') {
      throw new ConflictError('El año lectivo indicado ya se encuentra cerrado');
    }
    const yearStart = this.formatSqlDate(yearRes.rows[0].start_date)!;
    const yearEnd = this.formatSqlDate(yearRes.rows[0].end_date)!;
    if (input.validFrom < yearStart || input.validFrom > yearEnd) {
      throw new ValidationError(
        `La fecha de inicio (${input.validFrom}) debe estar dentro del rango del año lectivo (${yearStart} a ${yearEnd})`
      );
    }
    if (input.validTo && input.validTo > yearEnd) {
      throw new ValidationError(
        `La fecha de término (${input.validTo}) no puede exceder el cierre del año lectivo (${yearEnd})`
      );
    }

    // 3. Verificar sección en la institución y año
    const secRes = await client.query(
      `SELECT id, academic_year_id FROM app.sections WHERE school_id = $1 AND id = $2 FOR SHARE`,
      [schoolId, input.sectionId]
    );
    if (secRes.rows.length === 0) {
      throw new NotFoundError('Sección no encontrada en la institución');
    }
    if (secRes.rows[0].academic_year_id !== input.academicYearId) {
      throw new ValidationError('La sección indicada no pertenece al año lectivo especificado');
    }

    // 4. Exclusión de solapamiento transaccional estricta (reforzada además por trigger/índice en PostgreSQL)
    const overlapRes = await client.query(
      `SELECT id FROM app.enrollments
       WHERE school_id = $1
         AND student_id = $2
         AND academic_year_id = $3
         AND status IN ('ACTIVE', 'TRANSFERRED')
         AND (valid_to IS NULL OR valid_to >= $4::date)
         AND ($5::date IS NULL OR valid_from <= $5::date)
       FOR UPDATE`,
      [schoolId, input.studentId, input.academicYearId, input.validFrom, input.validTo || null]
    );

    if (overlapRes.rows.length > 0) {
      throw new ConflictError('El estudiante ya cuenta con una asignación activa o transferida en el rango de fechas especificado');
    }

    // 5. Proteger padrones ya fijados en puerta o aula contra contradicciones silenciosas
    const fixedConflict = await this.findFixedRosterConflict(
      client,
      schoolId,
      input.studentId,
      input.validFrom,
      input.validTo || yearEnd,
      input.sectionId
    );
    if (fixedConflict) {
      throw new ConflictError(
        `Ya existe un padrón de asistencia fijado el ${fixedConflict} en otra sección; no se puede sobrescribir silenciosamente`,
        'FIXED_ROSTER_CONFLICT'
      );
    }

    // 6. Inserción de la nueva asignación
    const insertRes = await client.query(
      `INSERT INTO app.enrollments (
         school_id, academic_year_id, student_id, section_id, valid_from, valid_to, status, reason, version, created_by
       ) VALUES ($1, $2, $3, $4, $5, $6, 'ACTIVE', $7, 1, $8)
       RETURNING id, school_id, academic_year_id, student_id, section_id, valid_from, valid_to, status, reason, version, created_at, updated_at`,
      [
        schoolId,
        input.academicYearId,
        input.studentId,
        input.sectionId,
        input.validFrom,
        input.validTo || null,
        input.reason,
        actorId,
      ]
    );

    const createdRow = insertRes.rows[0];

    // 7. Auditoría append-only
    await client.query(
      `INSERT INTO app.audit_events (
         school_id, actor_id, action, object_type, object_id, correlation_id, reason, details
       ) VALUES ($1, $2, 'STUDENT_ENROLLED', 'ENROLLMENT', $3, $4, $5, $6)`,
      [
        schoolId,
        actorId,
        createdRow.id,
        correlationId || randomUUID(),
        input.reason,
        JSON.stringify({
          academicYearId: input.academicYearId,
          studentId: input.studentId,
          sectionId: input.sectionId,
          validFrom: input.validFrom,
          validTo: input.validTo || null,
        }),
      ]
    );

    return this.mapRowToEnrollment(createdRow);
  }

  private async assertImportedRoster(client: PoolClient, schoolId: string, academicYearId: string) {
    const imported = await client.query(
      `SELECT 1 FROM app.import_jobs AS j
       WHERE j.school_id = $1 AND j.academic_year_id = $2 AND j.kind = 'ROSTER' AND j.status = 'COMMITTED'
       AND EXISTS (
         SELECT 1 FROM jsonb_array_elements(COALESCE(j.commit_summary->'rows', '[]'::jsonb)) AS item
         WHERE item->>'status' = 'COMMITTED' AND item->>'enrollmentId' IS NOT NULL
       ) LIMIT 1`,
      [schoolId, academicYearId],
    );
    if (!imported.rows.length) {
      throw new ConflictError('Primero importa y confirma el padrón de este año lectivo.', 'ROSTER_IMPORT_REQUIRED');
    }
  }

  private async lockRosterChanges(client: PoolClient, schoolId: string) {
    // Match the lock used when import and attendance flows fix the school roster.
    await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`structure:${schoolId}`]);
  }

  async incorporateStudent(
    actorId: string, schoolId: string, input: RosterIncorporation,
    correlationId: string, context?: StudentMutationContext,
  ): Promise<{ student: Student; enrollment: Enrollment }> {
    return new StudentTransactions(this.pool, this.clock, this.authService).run(actorId, schoolId, async client => {
      await this.lockRosterChanges(client, schoolId);
      await this.assertImportedRoster(client, schoolId, input.academicYearId);
      const student = 'student' in input
        ? await this.insertStudent(client, actorId, schoolId, input.student, correlationId)
        : null;
      const studentId = 'studentId' in input ? input.studentId : student!.id;
      const enrollment = await this.insertEnrollment(client, actorId, schoolId, {
        studentId, academicYearId: input.academicYearId, sectionId: input.sectionId, validFrom: input.validFrom,
        reason: 'Incorporación individual al padrón anual',
      }, correlationId);
      if (student) return { student, enrollment };
      const { rows } = await client.query('SELECT * FROM app.students WHERE school_id = $1 AND id = $2', [schoolId, studentId]);
      return { student: this.mapRowToStudent(rows[0]), enrollment };
    }, context);
  }

  /**
   * Detecta si el estudiante ya figura en un padrón de puerta o aula fijado dentro del rango dado.
   * Si excludeSectionId se proporciona, solo reporta conflictos con secciones distintas.
   */
  private async findFixedRosterConflict(
    client: { query: (sql: string, params: unknown[]) => Promise<{ rows: any[] }> },
    schoolId: string,
    studentId: string,
    fromDate: string,
    toDate: string,
    excludeSectionId?: string
  ): Promise<string | null> {
    const gateParams: unknown[] = [schoolId, studentId, fromDate, toDate];
    let gateSql = `
      SELECT gd.school_day
      FROM app.gate_expected ge
      JOIN app.gate_days gd ON gd.id = ge.gate_day_id AND gd.school_id = ge.school_id
      WHERE ge.school_id = $1
        AND ge.student_id = $2
        AND gd.school_day >= $3::date
        AND gd.school_day <= $4::date`;
    if (excludeSectionId) {
      gateParams.push(excludeSectionId);
      gateSql += ` AND ge.section_id <> $5`;
    }
    gateSql += ` ORDER BY gd.school_day DESC LIMIT 1`;

    const gateRes = await client.query(gateSql, gateParams);
    if (gateRes.rows.length > 0) {
      return this.formatSqlDate(gateRes.rows[0].school_day);
    }

    const classParams: unknown[] = [schoolId, studentId, fromDate, toDate];
    let classSql = `
      SELECT cs.school_day
      FROM app.class_roster cr
      JOIN app.class_sessions cs ON cs.id = cr.session_id AND cs.school_id = cr.school_id
      WHERE cr.school_id = $1
        AND cr.student_id = $2
        AND cs.school_day >= $3::date
        AND cs.school_day <= $4::date`;
    if (excludeSectionId) {
      classParams.push(excludeSectionId);
      classSql += ` AND cs.section_id <> $5`;
    }
    classSql += ` ORDER BY cs.school_day DESC LIMIT 1`;

    const classRes = await client.query(classSql, classParams);
    if (classRes.rows.length > 0) {
      return this.formatSqlDate(classRes.rows[0].school_day);
    }

    return null;
  }

  /**
   * Aplica un cambio de sección confirmado con fecha efectiva explícita (RF-STU-03, DEC-19, T-STU-03/T-STU-05).
   * Cierra la vigencia anterior el día previo con estado TRANSFERRED y rechaza cualquier cambio
   * sobre fechas que ya tengan un padrón de puerta o aula fijado, preservando intacta la historia.
   */
  async changeEnrollment(
    actorId: string,
    schoolId: string,
    enrollmentId: string,
    rawInput: EnrollmentChangeInput,
    correlationId?: string
  ): Promise<EnrollmentChangeResult> {
    const parseResult = EnrollmentChangeInputSchema.safeParse(rawInput);
    if (!parseResult.success) {
      throw new ValidationError(`Datos de traslado inválidos: ${parseResult.error.issues.map((i) => i.message).join(', ')}`);
    }
    const input = parseResult.data;

    return new StudentTransactions(this.pool, this.clock, this.authService).run(actorId, schoolId,
      client => this.applyEnrollmentChange(client, actorId, schoolId, enrollmentId, input, correlationId));
  }

  async transferRosterEnrollment(
    actorId: string, schoolId: string, enrollmentId: string, input: RosterTransfer,
    correlationId: string, context?: StudentMutationContext,
  ): Promise<EnrollmentChangeResult> {
    return new StudentTransactions(this.pool, this.clock, this.authService).run(actorId, schoolId, async client => {
      await this.lockRosterChanges(client, schoolId);
      return this.applyEnrollmentChange(client, actorId, schoolId, enrollmentId, {
        ...input, reason: 'Cambio de sección desde el padrón anual',
      }, correlationId, true);
    }, context);
  }

  private async applyEnrollmentChange(
    client: PoolClient, actorId: string, schoolId: string, enrollmentId: string, input: EnrollmentChangeInput,
    correlationId?: string, rosterAction = false,
  ): Promise<EnrollmentChangeResult> {
    const lookupRes = await client.query(
      `SELECT student_id, academic_year_id FROM app.enrollments WHERE school_id = $1 AND id = $2`,
      [schoolId, enrollmentId]
    );
    if (lookupRes.rows.length === 0) {
      throw new NotFoundError('Asignación de padrón no encontrada');
    }

    if (rosterAction) await this.assertImportedRoster(client, schoolId, lookupRes.rows[0].academic_year_id);

    // Adquirir bloqueo en el mismo orden canónico antes del FOR UPDATE
    await client.query(
      `SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`,
      [`enrollment:${schoolId}:${lookupRes.rows[0].student_id}:${lookupRes.rows[0].academic_year_id}`]
    );

    // 1. Obtener asignación actual con bloqueo pesimista
    const currentRes = await client.query(
      `SELECT id, school_id, academic_year_id, student_id, section_id, valid_from, valid_to, status, version, reason, created_at, updated_at
       FROM app.enrollments
       WHERE school_id = $1 AND id = $2
       FOR UPDATE`,
      [schoolId, enrollmentId]
    );

    if (currentRes.rows.length === 0) {
      throw new NotFoundError('Asignación de padrón no encontrada');
    }

    const current = currentRes.rows[0];

    if (current.status !== 'ACTIVE') {
      throw new ConflictError('Solo una asignación en estado activo puede actualizarse con nueva vigencia');
    }

    if (Number(current.version) !== input.expectedVersion) {
      throw new ConflictError(
        `Conflicto de concurrencia: la versión esperada (${input.expectedVersion}) no coincide con la versión actual (${current.version})`
      );
    }

    // Verificar estudiante activo y año lectivo abierto
    const stuRes = await client.query(
      `SELECT status FROM app.students WHERE school_id = $1 AND id = $2 FOR SHARE`,
      [schoolId, current.student_id]
    );
    if (stuRes.rows.length === 0 || stuRes.rows[0].status !== 'ACTIVE') {
      throw new ConflictError('No se puede cambiar la sección de un estudiante desactivado');
    }

    const yearRes = await client.query(
      `SELECT status, start_date, end_date FROM app.academic_years WHERE school_id = $1 AND id = $2 FOR SHARE`,
      [schoolId, current.academic_year_id]
    );
    if (yearRes.rows.length === 0) {
      throw new NotFoundError('Año lectivo no encontrado');
    }
    if (yearRes.rows[0].status === 'CLOSED') {
      throw new ConflictError('No se puede modificar el padrón de un año lectivo cerrado');
    }
    const yearEnd = this.formatSqlDate(yearRes.rows[0].end_date)!;

    if (current.section_id === input.newSectionId) {
      throw new ValidationError('La nueva sección no puede ser idéntica a la sección actual del estudiante');
    }

    const curValidFrom = this.formatSqlDate(current.valid_from)!;
    const curValidTo = this.formatSqlDate(current.valid_to);

    const replaceFromStart = rosterAction && input.effectiveDate === curValidFrom;
    if (input.effectiveDate <= curValidFrom && !replaceFromStart) {
      throw new ValidationError(
        `La fecha efectiva del cambio de sección (${input.effectiveDate}) debe ser estrictamente posterior a la fecha de inicio de la asignación actual (${curValidFrom})`
      );
    }

    if (curValidTo && input.effectiveDate > curValidTo) {
      throw new ValidationError(
        `La fecha efectiva (${input.effectiveDate}) excede el término de la asignación actual (${curValidTo}); no se puede extender silenciosamente la vigencia anterior`
      );
    }

    if (input.effectiveDate > yearEnd) {
      throw new ValidationError(
        `La fecha efectiva (${input.effectiveDate}) no puede exceder el cierre del año lectivo (${yearEnd})`
      );
    }

    // 2. Verificar que la nueva sección pertenezca al mismo colegio y año académico
    const newSecRes = await client.query(
      `SELECT id, academic_year_id FROM app.sections WHERE school_id = $1 AND id = $2 FOR SHARE`,
      [schoolId, input.newSectionId]
    );

    if (newSecRes.rows.length === 0) {
      throw new NotFoundError('La nueva sección indicada no existe en la institución');
    }

    if (newSecRes.rows[0].academic_year_id !== current.academic_year_id) {
      throw new ValidationError('La nueva sección debe pertenecer al mismo año lectivo de la asignación actual');
    }

    if (rosterAction) {
      const sameGrade = await client.query(
        `SELECT 1 FROM app.sections old
         JOIN app.sections target ON target.school_id = old.school_id AND target.grade_id = old.grade_id
         WHERE old.school_id = $1 AND old.id = $2 AND target.id = $3 FOR SHARE OF old, target`,
        [schoolId, current.section_id, input.newSectionId],
      );
      if (!sameGrade.rows.length) throw new ValidationError('Elige una sección del mismo grado.');
    }

    // 3. Prohibir cambio silencioso sobre jornadas que ya tienen padrón fijado en puerta o aula
    const fixedConflict = await this.findFixedRosterConflict(
      client,
      schoolId,
      current.student_id,
      input.effectiveDate,
      yearEnd
    );
    if (fixedConflict) {
      throw new ConflictError(
        `No se puede cambiar la sección con vigencia desde ${input.effectiveDate} porque ya existe un padrón fijado el ${fixedConflict}; use una fecha efectiva posterior o una enmienda auditada`,
        'FIXED_ROSTER_CONFLICT'
      );
    }

    if (replaceFromStart) {
      const updated = await client.query(
        `UPDATE app.enrollments SET section_id = $1, version = version + 1, updated_at = NOW()
         WHERE school_id = $2 AND id = $3 RETURNING *`,
        [input.newSectionId, schoolId, enrollmentId],
      );
      await client.query(
        `INSERT INTO app.audit_events
         (school_id, actor_id, action, object_type, object_id, correlation_id, reason, details)
         VALUES ($1, $2, 'ENROLLMENT_TRANSFERRED', 'ENROLLMENT', $3, $4, $5, $6)`,
        [schoolId, actorId, enrollmentId, correlationId || randomUUID(), input.reason, JSON.stringify({
          previousSectionId: current.section_id, newSectionId: input.newSectionId, effectiveDate: input.effectiveDate,
        })],
      );
      return { previousEnrollment: this.mapRowToEnrollment(current), newEnrollment: this.mapRowToEnrollment(updated.rows[0]) };
    }

    // 4. Cerrar asignación anterior el día previo a la fecha efectiva con estado TRANSFERRED
    const updatePrevRes = await client.query(
      `UPDATE app.enrollments
       SET valid_to = ($1::date - INTERVAL '1 day')::date,
           status = 'TRANSFERRED',
           version = version + 1,
           updated_at = NOW()
       WHERE school_id = $2 AND id = $3
       RETURNING id, school_id, academic_year_id, student_id, section_id, valid_from, valid_to, status, reason, version, created_at, updated_at`,
      [input.effectiveDate, schoolId, enrollmentId]
    );
    const prevUpdated = updatePrevRes.rows[0];

    // 5. Crear la nueva asignación activa a partir de la fecha efectiva
    const insertNewRes = await client.query(
      `INSERT INTO app.enrollments (
         school_id, academic_year_id, student_id, section_id, valid_from, valid_to, status, reason, version, created_by
       ) VALUES ($1, $2, $3, $4, $5, $6, 'ACTIVE', $7, 1, $8)
       RETURNING id, school_id, academic_year_id, student_id, section_id, valid_from, valid_to, status, reason, version, created_at, updated_at`,
      [
        schoolId,
        current.academic_year_id,
        current.student_id,
        input.newSectionId,
        input.effectiveDate,
        rosterAction ? curValidTo : null,
        input.reason,
        actorId,
      ]
    );
    const newCreated = insertNewRes.rows[0];

    // 6. Auditoría de ambos eventos
    await client.query(
      `INSERT INTO app.audit_events (
         school_id, actor_id, action, object_type, object_id, correlation_id, reason, details
       ) VALUES ($1, $2, 'ENROLLMENT_TRANSFERRED', 'ENROLLMENT', $3, $4, $5, $6)`,
      [
        schoolId,
        actorId,
        prevUpdated.id,
        correlationId || randomUUID(),
        input.reason,
        JSON.stringify({
          newSectionId: input.newSectionId,
          effectiveDate: input.effectiveDate,
          closedValidTo: prevUpdated.valid_to,
        }),
      ]
    );

    await client.query(
      `INSERT INTO app.audit_events (
         school_id, actor_id, action, object_type, object_id, correlation_id, reason, details
       ) VALUES ($1, $2, 'STUDENT_ENROLLED', 'ENROLLMENT', $3, $4, $5, $6)`,
      [
        schoolId,
        actorId,
        newCreated.id,
        correlationId || randomUUID(),
        input.reason,
        JSON.stringify({
          previousEnrollmentId: prevUpdated.id,
          sectionId: input.newSectionId,
          validFrom: input.effectiveDate,
        }),
      ]
    );

    return {
      previousEnrollment: this.mapRowToEnrollment(prevUpdated),
      newEnrollment: this.mapRowToEnrollment(newCreated),
    };
  }

  /**
   * Consulta el padrón de estudiantes por año lectivo y contexto escolar (RF-STU-03, DEC-19, ST-06).
   * Excluye estudiantes desactivados del padrón operativo en años abiertos; conserva consulta histórica en años cerrados.
   */
  async listRoster(
    actorId: string,
    schoolId: string,
    rawQuery: RosterQuery = {}
  ): Promise<RosterPage> {
    const parsed = RosterQuerySchema.safeParse(rawQuery);
    if (!parsed.success) {
      throw new ValidationError(`Filtros de padrón inválidos: ${parsed.error.issues.map((i) => i.message).join(', ')}`);
    }
    const query = parsed.data;

    await this.assertAdmin(actorId, schoolId);

    const schoolRes = await this.pool.query(
      `SELECT timezone FROM app.schools WHERE id = $1`,
      [schoolId]
    );
    const schoolTz = schoolRes.rows[0]?.timezone || 'America/Lima';
    const today = this.clock.todaySchoolDay(schoolTz);

    let yearRow: any;
    if (query.academicYearId) {
      const yRes = await this.pool.query(
        `SELECT id, name, status, start_date, end_date
         FROM app.academic_years
         WHERE school_id = $1 AND id = $2`,
        [schoolId, query.academicYearId]
      );
      if (yRes.rows.length === 0) {
        throw new NotFoundError('Año lectivo no encontrado en la institución');
      }
      yearRow = yRes.rows[0];
    } else {
      const yRes = await this.pool.query(
        `SELECT id, name, status, start_date, end_date
         FROM app.academic_years
         WHERE school_id = $1
         ORDER BY
           CASE WHEN status IN ('OPEN', 'ACTIVE') AND start_date <= $2::date AND end_date >= $2::date THEN 0
                WHEN status IN ('OPEN', 'ACTIVE') THEN 1
                ELSE 2 END ASC,
           start_date DESC
         LIMIT 1`,
        [schoolId, today]
      );
      if (yRes.rows.length === 0) {
        throw new NotFoundError('No existe un año lectivo configurado en la institución');
      }
      yearRow = yRes.rows[0];
    }

    const yearStart = this.formatSqlDate(yearRow.start_date)!;
    const yearEnd = this.formatSqlDate(yearRow.end_date)!;
    const isClosedYear = String(yearRow.status) === 'CLOSED';

    let effectiveDate: string;
    if (query.asOfDate) {
      effectiveDate = query.asOfDate;
    } else if (isClosedYear) {
      effectiveDate = yearEnd;
    } else if (today < yearStart) {
      effectiveDate = yearStart;
    } else if (today > yearEnd) {
      effectiveDate = yearEnd;
    } else {
      effectiveDate = today;
    }

    const includeInactive = query.includeInactive ?? isClosedYear;
    const limit = Math.min(Math.max(query.limit ?? 50, 1), 200);

    const params: unknown[] = [schoolId, yearRow.id, effectiveDate];
    let whereSql = `
      WHERE e.school_id = $1
        AND e.academic_year_id = $2
        AND e.status IN ('ACTIVE', 'TRANSFERRED')
        AND e.valid_from <= $3::date
        AND (e.valid_to IS NULL OR e.valid_to >= $3::date)`;

    if (!includeInactive) {
      whereSql += ` AND stu.status = 'ACTIVE'`;
    }

    if (query.levelId) {
      params.push(query.levelId);
      whereSql += ` AND l.id = $${params.length}`;
    }

    if (query.levelCode) {
      const normalized =
        query.levelCode.toLowerCase() === 'primary'
          ? 'PRIMARIA'
          : query.levelCode.toLowerCase() === 'secondary'
            ? 'SECUNDARIA'
            : query.levelCode.toUpperCase();
      params.push(normalized);
      whereSql += ` AND UPPER(l.code) = $${params.length}`;
    }

    if (query.gradeId) {
      params.push(query.gradeId);
      whereSql += ` AND g.id = $${params.length}`;
    }

    if (query.sectionId) {
      params.push(query.sectionId);
      whereSql += ` AND sec.id = $${params.length}`;
    }

    if (query.shiftId) {
      params.push(query.shiftId);
      whereSql += ` AND sh.id = $${params.length}`;
    }

    if (query.shift) {
      params.push(query.shift === 'morning' ? 'MANANA' : 'TARDE');
      whereSql += ` AND UPPER(sh.code) = $${params.length}`;
    }

    if (query.search && query.search.trim().length > 0) {
      const search = query.search.trim();
      params.push(`%${search}%`);
      const idx = params.length;
      params.push(search);
      whereSql += ` AND (
        stu.code ILIKE $${idx}
        OR stu.given_names ILIKE $${idx}
        OR stu.family_names ILIKE $${idx}
        OR (stu.given_names || ' ' || stu.family_names) ILIKE $${idx}
        OR (stu.family_names || ' ' || stu.given_names) ILIKE $${idx}
        OR (stu.document_type = 'DNI' AND stu.document_number = $${params.length})
      )`;
    }

    const fromJoinSql = `
      FROM app.enrollments e
      JOIN app.students stu ON stu.id = e.student_id AND stu.school_id = e.school_id
      JOIN app.sections sec ON sec.id = e.section_id AND sec.school_id = e.school_id
      JOIN app.grades g ON g.id = sec.grade_id AND g.school_id = e.school_id
      JOIN app.levels l ON l.id = g.level_id AND l.school_id = e.school_id
      JOIN app.shifts sh ON sh.id = sec.shift_id AND sh.school_id = e.school_id`;

    const countRes = await this.pool.query(
      `SELECT COUNT(*)::int AS total ${fromJoinSql} ${whereSql}`,
      params
    );
    const totalCount = Number(countRes.rows[0]?.total ?? 0);

    const pageParams = [...params];
    let pageWhereSql = whereSql;
    if (query.cursor) {
      pageParams.push(query.cursor);
      pageWhereSql += ` AND stu.code > $${pageParams.length}`;
    }

    pageParams.push(limit + 1);
    const rowsRes = await this.pool.query(
      `SELECT
         e.id AS enrollment_id,
         e.student_id,
         e.school_id,
         e.academic_year_id,
         stu.code AS student_code,
         stu.given_names,
         stu.family_names,
         stu.status AS student_status,
         l.id AS level_id,
         l.code AS level_code,
         l.name AS level_name,
         g.id AS grade_id,
         g.code AS grade_code,
         g.name AS grade_name,
         sec.id AS section_id,
         sec.code AS section_code,
         sec.name AS section_name,
         sh.id AS shift_id,
         sh.code AS shift_code,
         sh.name AS shift_name,
         e.valid_from,
         e.valid_to,
         e.status AS assignment_status,
         e.version,
         EXISTS(
           SELECT 1 FROM app.student_photos p
           WHERE p.school_id = stu.school_id AND p.student_id = stu.id AND p.status = 'ACTIVE'
         ) AS photo_available
       ${fromJoinSql}
       ${pageWhereSql}
       ORDER BY stu.code ASC, e.valid_from DESC
       LIMIT $${pageParams.length}`,
      pageParams
    );

    const hasMore = rowsRes.rows.length > limit;
    const sliced = hasMore ? rowsRes.rows.slice(0, limit) : rowsRes.rows;
    const items: RosterEntry[] = sliced.map((row) => ({
      enrollmentId: row.enrollment_id,
      studentId: row.student_id,
      schoolId: row.school_id,
      academicYearId: row.academic_year_id,
      studentCode: row.student_code,
      givenNames: row.given_names,
      familyNames: row.family_names,
      studentStatus: row.student_status as StudentStatus,
      levelId: row.level_id,
      levelCode: row.level_code,
      levelName: row.level_name,
      gradeId: row.grade_id,
      gradeCode: row.grade_code,
      gradeName: row.grade_name,
      sectionId: row.section_id,
      sectionCode: row.section_code,
      sectionName: row.section_name,
      shiftId: row.shift_id,
      shiftCode: row.shift_code,
      shiftName: row.shift_name,
      validFrom: this.formatSqlDate(row.valid_from)!,
      validTo: this.formatSqlDate(row.valid_to),
      assignmentStatus: row.assignment_status as EnrollmentStatus,
      version: Number(row.version),
      photoAvailable: Boolean(row.photo_available),
    }));

    return {
      academicYear: {
        id: yearRow.id,
        name: yearRow.name,
        status: String(yearRow.status),
        startDate: yearStart,
        endDate: yearEnd,
      },
      effectiveDate,
      items,
      nextCursor: hasMore ? items[items.length - 1].studentCode : null,
      totalCount,
    };
  }

  /**
   * Resuelve a qué sección pertenecía el estudiante en una fecha escolar específica (RF-STU-03).
   * Fundamental para garantizar que la asistencia histórica del aula use la sección correcta.
   */
  async getEnrollmentAtDate(
    actorId: string,
    schoolId: string,
    studentId: string,
    targetDate: string
  ): Promise<Enrollment | null> {
    await this.assertStudentReadAccess(actorId, schoolId, studentId);

    const res = await this.pool.query(
      `SELECT e.id, e.school_id, e.academic_year_id, e.student_id, e.section_id, e.valid_from, e.valid_to, e.status, e.reason, e.version, e.created_at, e.updated_at
       FROM app.enrollments e
       JOIN app.academic_years ay ON ay.id = e.academic_year_id AND ay.school_id = e.school_id
       WHERE e.school_id = $1
         AND e.student_id = $2
         AND e.status IN ('ACTIVE', 'TRANSFERRED')
         AND ay.start_date <= $3::date
         AND ay.end_date >= $3::date
         AND e.valid_from <= $3::date
         AND (e.valid_to IS NULL OR e.valid_to >= $3::date)
       ORDER BY e.valid_from DESC
       LIMIT 1`,
      [schoolId, studentId, targetDate]
    );

    if (res.rows.length === 0) {
      return null;
    }

    return this.mapRowToEnrollment(res.rows[0]);
  }

  /**
   * Consulta el historial completo de asignaciones de un estudiante ordenado cronológicamente (RF-STU-03).
   */
  async listEnrollmentHistory(
    actorId: string,
    schoolId: string,
    studentId: string
  ): Promise<Enrollment[]> {
    await this.assertStudentReadAccess(actorId, schoolId, studentId);

    const res = await this.pool.query(
      `SELECT id, school_id, academic_year_id, student_id, section_id, valid_from, valid_to, status, reason, version, created_at, updated_at
       FROM app.enrollments
       WHERE school_id = $1 AND student_id = $2
       ORDER BY valid_from ASC, created_at ASC`,
      [schoolId, studentId]
    );

    return res.rows.map((r) => this.mapRowToEnrollment(r));
  }
}
