import { Pool } from 'pg';
import { randomBytes, createHash, randomUUID } from 'node:crypto';
import { Clock } from '../utils/clock.js';
import { AuthService } from '../auth/auth_service.js';
import {
  AppError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
  ConflictError,
} from '../contracts/errors.js';

function includeCredentialPhotos(): boolean {
  return process.env.CREDENTIAL_CARD_PHOTOS?.trim().toLowerCase() !== 'false';
}

export interface PdfCardGeneratorParams {
  schoolId: string;
  studentId: string;
  credentialId: string;
  token: string;
  schoolName?: string;
  academicYearName?: string;
  studentCode?: string;
  studentName?: string;
  groupLabel?: string;
  shiftLabel?: string;
  studentPhoto?: Buffer;
  version?: number;
}

export interface PdfCardArtifact {
  artifactPath: string;
  checksum: string;
}

export interface PdfBatchItemParam {
  studentId: string;
  credentialId: string;
  studentCode?: string;
  studentName?: string;
  groupLabel?: string;
  shiftLabel?: string;
  studentPhoto?: Buffer;
  version?: number;
  token?: string;
}

export interface PdfBatchGeneratorParams {
  schoolId: string;
  batchId: string;
  sectionId?: string;
  schoolName?: string;
  academicYearName?: string;
  sectionLabel?: string;
  items: PdfBatchItemParam[];
}

export interface PdfCardGenerator {
  generateCardPdf(params: PdfCardGeneratorParams): Promise<PdfCardArtifact>;
  generateBatchPdf?(params: PdfBatchGeneratorParams): Promise<PdfCardArtifact>;
}

export interface IssueCredentialInput {
  studentId: string;
  revocationReason?: string;
  expectedCredentialId?: string;
  expectedVersion?: number;
  onlyIfMissing?: boolean;
}

export interface IssuedCredentialResult {
  credentialId: string;
  studentId: string;
  token: string;
  tokenHash: string;
  status: 'ACTIVE';
  pdfArtifactPath: string;
  pdfChecksum: string;
  issuedAt: string;
}

export interface CredentialSummary {
  id: string;
  schoolId: string;
  studentId: string;
  status: 'PENDING' | 'ACTIVE' | 'REVOKED';
  tokenHash: string;
  pdfArtifactPath: string | null;
  pdfChecksum: string | null;
  issuedAt: string | null;
  revokedAt: string | null;
  revocationReason: string | null;
  version: number;
  createdAt: string;
  updatedAt: string;
}

export interface TokenLookupResult {
  credentialId: string;
  studentId: string;
  schoolId: string;
  status: 'ACTIVE';
}

export interface GetCardInput {
  studentId: string;
}

export interface CardArtifactResult {
  credentialId: string;
  studentId: string;
  status: 'ACTIVE';
  pdfArtifactPath: string;
  pdfChecksum: string;
  issuedAt: string;
}

export interface CreateCardBatchInput {
  sectionId: string;
  reason?: string;
  forceReissue?: boolean;
  missingOnly?: boolean;
}

export interface PreviewCardBatchesInput {
  academicYearId: string;
  scope: 'section' | 'shift' | 'school';
  sectionId?: string;
  shiftId?: string;
  forceReissue?: boolean;
}

export interface BatchArchiveGroup {
  batchId: string;
  sectionId: string;
  academicYearName: string;
  levelName: string;
  gradeName: string;
  sectionName: string;
}

export interface BatchItemResult {
  studentId: string;
  credentialId: string;
  reissued: boolean;
}

export interface CardBatchResult {
  batchId: string;
  schoolId: string;
  sectionId: string;
  totalStudents: number;
  omittedCount?: number;
  status: 'COMPLETED' | 'FAILED';
  pdfArtifactPath: string;
  pdfChecksum: string;
  items: BatchItemResult[];
  createdAt: string;
}

export interface RevokeCredentialInput {
  credentialId?: string;
  studentId?: string;
  reason: string;
  expectedVersion?: number;
}

export interface ReplaceCredentialInput {
  credentialId?: string;
  studentId: string;
  reason: string;
  expectedVersion?: number;
}

export interface ListCredentialsFilters {
  academicYearId?: string;
  levelId?: string;
  sectionId?: string;
  status?: 'ACTIVE' | 'PENDING' | 'REVOKED' | 'NONE';
  search?: string;
  limit?: number;
}

export interface CredentialRosterRow {
  studentId: string;
  studentCode: string;
  givenNames: string;
  familyNames: string;
  studentStatus: 'ACTIVE' | 'INACTIVE';
  photoAvailable: boolean;
  academicYearId: string | null;
  academicYearName: string | null;
  levelId: string | null;
  levelName: string | null;
  gradeName: string | null;
  sectionId: string | null;
  sectionName: string | null;
  shiftName: string | null;
  credential: {
    id: string;
    status: 'PENDING' | 'ACTIVE' | 'REVOKED';
    version: number;
    issuedAt: string | null;
    revokedAt: string | null;
    revocationReason: string | null;
    pdfAvailable: boolean;
  } | null;
}

export interface CredentialBatchSummary {
  id: string;
  sectionId: string | null;
  sectionLabel: string;
  totalStudents: number;
  status: 'PENDING' | 'PROCESSING' | 'COMPLETED' | 'FAILED';
  createdAt: string;
  pdfAvailable: boolean;
}

export interface ListCredentialsResult {
  schoolName: string;
  academicYear: { id: string; name: string; status: string } | null;
  items: CredentialRosterRow[];
  batches: CredentialBatchSummary[];
}

export interface CardArtifactDownloadInfo {
  credentialId: string;
  studentId: string;
  studentCode: string;
  pdfArtifactPath: string;
  pdfChecksum: string;
}

export interface BatchArtifactDownloadInfo {
  batchId: string;
  academicYearName?: string;
  levelName?: string;
  sectionLabel: string;
  pdfArtifactPath: string;
  pdfChecksum: string;
}

export interface BatchPrintDownloadInfo {
  batchId: string;
  schoolName: string;
  academicYearName: string;
  levelName: string;
  sectionLabel: string;
  groupLabel: string;
  shiftLabel: string;
  cards: Array<PdfCardArtifact & {
    credentialId: string;
    studentName: string;
    studentCode: string;
    studentPhoto?: Buffer;
    studentPhotoChecksum?: string;
    version: number;
  }>;
}

export function serializeBatchPrintSnapshot(batch: BatchPrintDownloadInfo): string {
  return JSON.stringify({
    ...batch,
    cards: batch.cards.map(({ studentPhoto: _studentPhoto, ...card }) => card),
  });
}

export interface ValidatedScanCredential {
  credentialId: string;
  studentId: string;
  schoolId: string;
  status: 'ACTIVE';
}

const defaultPdfGenerator: PdfCardGenerator = {
  async generateCardPdf(params) {
    const fakeContent = `PDF_CARD_CONTENT_${params.studentId}_${params.token}`;
    const checksum = createHash('sha256').update(fakeContent).digest('hex');
    return {
      artifactPath: `/storage/schools/${params.schoolId}/cards/${params.credentialId}.pdf`,
      checksum,
    };
  },
  async generateBatchPdf(params) {
    const fakeContent = `BATCH_PDF_${params.batchId}_COUNT_${params.items.length}`;
    const checksum = createHash('sha256').update(fakeContent).digest('hex');
    return {
      artifactPath: `/storage/schools/${params.schoolId}/batches/${params.batchId}.pdf`,
      checksum,
    };
  },
};

export class CredentialService {
  private pool: Pool;
  private clock: Clock;
  private authService: AuthService;
  private pdfGenerator: PdfCardGenerator;

  constructor(
    pool: Pool,
    clock: Clock,
    authService: AuthService,
    pdfGenerator?: PdfCardGenerator
  ) {
    this.pool = pool;
    this.clock = clock;
    this.authService = authService;
    this.pdfGenerator = pdfGenerator || defaultPdfGenerator;
  }

  /**
   * Verifica que el usuario tenga rol ADMIN vigente en la escuela.
   */
  private async assertAdminInTx(
    client: { query: (sql: string, params: unknown[]) => Promise<{ rows: any[] }> },
    actorId: string,
    schoolId: string
  ): Promise<void> {
    const today = this.clock.todaySchoolDay();
    const res = await client.query(
      `SELECT 1 FROM app.account_roles r
       JOIN app.accounts a ON a.id = r.account_id
       WHERE r.account_id = $1
         AND r.school_id = $2
         AND a.active = TRUE
         AND r.role = 'ADMIN'
         AND r.valid_from <= $3
         AND (r.valid_to IS NULL OR r.valid_to >= $3)
       FOR SHARE OF a, r`,
      [actorId, schoolId, today]
    );

    if (res.rows.length === 0) {
      throw new ForbiddenError('Acción restringida: solo un administrador vigente puede gestionar credenciales');
    }
  }

  private async assertAdmin(actorId: string, schoolId: string): Promise<void> {
    const today = this.clock.todaySchoolDay();
    const res = await this.pool.query(
      `SELECT 1 FROM app.account_roles r
       JOIN app.accounts a ON a.id = r.account_id
       WHERE r.account_id = $1
         AND r.school_id = $2
         AND a.active = TRUE
         AND r.role = 'ADMIN'
         AND r.valid_from <= $3
         AND (r.valid_to IS NULL OR r.valid_to >= $3)`,
      [actorId, schoolId, today]
    );

    if (res.rows.length === 0) {
      throw new ForbiddenError('Acción restringida: solo un administrador vigente puede gestionar credenciales');
    }
  }

  /**
   * Emite una nueva credencial QR opaca con activación atómica tras verificar PDF (RF-QR-01).
   */
  async issueCredential(
    actorId: string,
    schoolId: string,
    input: IssueCredentialInput
  ): Promise<IssuedCredentialResult> {
    await this.assertAdmin(actorId, schoolId);

    // 1. Validar existencia y estado del estudiante + contexto de carnet para el PDF
    const stuRes = await this.pool.query(
      `SELECT s.id, s.status, s.code, s.given_names, s.family_names,
              sc.name AS school_name,
              ay.name AS academic_year_name,
              lv.name AS level_name,
              gr.name AS grade_name,
              sec.name AS section_name,
              sh.name AS shift_name, photo.image_data AS student_photo,
              (SELECT COALESCE(MAX(version), 0) FROM app.student_qr_credentials c
               WHERE c.school_id = s.school_id AND c.student_id = s.id) AS prev_version
       FROM app.students s
       JOIN app.schools sc ON sc.id = s.school_id
       LEFT JOIN LATERAL (
         SELECT e.academic_year_id, e.section_id
         FROM app.enrollments e
         WHERE e.school_id = s.school_id AND e.student_id = s.id AND e.status = 'ACTIVE'
         ORDER BY e.valid_from DESC, e.created_at DESC
         LIMIT 1
       ) enr ON TRUE
       LEFT JOIN app.academic_years ay ON ay.id = enr.academic_year_id
       LEFT JOIN app.sections sec ON sec.id = enr.section_id
       LEFT JOIN app.grades gr ON gr.id = sec.grade_id
       LEFT JOIN app.levels lv ON lv.id = gr.level_id
       LEFT JOIN app.shifts sh ON sh.id = sec.shift_id
       LEFT JOIN app.student_photos photo
         ON $3::boolean AND photo.school_id = s.school_id AND photo.student_id = s.id AND photo.status = 'ACTIVE'
       WHERE s.id = $1 AND s.school_id = $2`,
      [input.studentId, schoolId, includeCredentialPhotos()]
    );
    if (stuRes.rows.length === 0) {
      throw new NotFoundError('Estudiante no encontrado en la institución');
    }
    const stuRow = stuRes.rows[0];
    if (stuRow.status !== 'ACTIVE') {
      throw new ValidationError('No se puede emitir credenciales para un estudiante inactivo');
    }

    // 2. Generar token opaco de 256 bits (32 bytes) y su hash SHA-256 (ADR-05)
    const rawToken = randomBytes(32).toString('hex');
    const tokenHash = createHash('sha256').update(rawToken).digest('hex');

    const now = this.clock.now();

    // 3. Registrar credencial inicial en estado PENDING
    const insertRes = await this.pool.query(
      `INSERT INTO app.student_qr_credentials (
         school_id, student_id, token_hash, status, version, created_at, updated_at, created_by
       ) VALUES ($1, $2, $3, 'PENDING', 1, $4, $4, $5)
       RETURNING id`,
      [schoolId, input.studentId, tokenHash, now, actorId]
    );
    const credentialId = insertRes.rows[0].id;

    // 4. Producir el artefacto PDF privado fuera de la transacción de base de datos
    let pdfArtifact: PdfCardArtifact;
    try {
      const groupParts = [stuRow.grade_name, stuRow.section_name].filter(Boolean);
      const shiftParts = [stuRow.level_name, stuRow.shift_name].filter(Boolean);
      pdfArtifact = await this.pdfGenerator.generateCardPdf({
        schoolId,
        studentId: input.studentId,
        credentialId,
        token: rawToken,
        schoolName: stuRow.school_name || undefined,
        academicYearName: stuRow.academic_year_name || undefined,
        studentCode: stuRow.code || undefined,
        studentName: `${stuRow.given_names || ''} ${stuRow.family_names || ''}`.trim() || undefined,
        groupLabel: groupParts.length ? groupParts.join(' · ') : undefined,
        shiftLabel: shiftParts.length ? shiftParts.join(' · ') : undefined,
        studentPhoto: stuRow.student_photo ?? undefined,
        // Activated credentials start at version 1 (PENDING) and transition to version 2 (ACTIVE)
        version: 2,
      });

      if (!pdfArtifact.artifactPath || !pdfArtifact.checksum) {
        throw new Error('El artefacto PDF devuelto es inválido');
      }
    } catch (pdfErr) {
      // Si falla la generación del PDF, limpiar el registro PENDING y no mutar nada previo
      await this.pool.query(
        `DELETE FROM app.student_qr_credentials WHERE id = $1 AND status = 'PENDING'`,
        [credentialId]
      );
      throw pdfErr;
    }

    // 5. Commit atómico: Revalidar admin vigente, verificar credencial esperada (en reposición), revocar previa y activar la nueva
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await this.assertAdminInTx(client, actorId, schoolId);

      // Match deactivation's lock order: student first, then its credentials.
      const currentStudent = (await client.query(
        `SELECT status FROM app.students WHERE school_id=$1 AND id=$2 FOR UPDATE`,
        [schoolId, input.studentId]
      )).rows[0];
      if (!currentStudent) throw new NotFoundError('Estudiante no encontrado en la institución');
      if (currentStudent.status !== 'ACTIVE') throw new ValidationError('No se puede emitir credenciales para un estudiante inactivo');

      if (input.expectedCredentialId) {
        const targetRes = await client.query(
          `SELECT id, status, version
           FROM app.student_qr_credentials
           WHERE id = $1 AND school_id = $2 AND student_id = $3
           FOR UPDATE`,
          [input.expectedCredentialId, schoolId, input.studentId]
        );
        if (targetRes.rows.length === 0) {
          throw new NotFoundError('La credencial especificada no pertenece al estudiante en esta institución.');
        }
        const targetRow = targetRes.rows[0];
        if (targetRow.status !== 'ACTIVE') {
          throw new ConflictError('La credencial a reponer ya no se encuentra activa. Actualiza la vista.');
        }
        if (input.expectedVersion !== undefined && Number(targetRow.version) !== input.expectedVersion) {
          throw new ConflictError('La credencial cambió en otro equipo. Actualiza antes de reponer.', 'VERSION_CONFLICT');
        }
      }

      const pending = await client.query(
        `SELECT id FROM app.student_qr_credentials WHERE id=$1 AND school_id=$2 AND student_id=$3 AND status='PENDING' FOR UPDATE`,
        [credentialId, schoolId, input.studentId]
      );
      if (!pending.rowCount) throw new ConflictError('La credencial pendiente ya no está disponible.');

      if (input.onlyIfMissing) {
        const active = await client.query(
          `SELECT id FROM app.student_qr_credentials WHERE school_id=$1 AND student_id=$2 AND status='ACTIVE' FOR UPDATE`,
          [schoolId, input.studentId]
        );
        if (active.rows.length) throw new ConflictError('El estudiante ya tiene un carnet vigente.', 'CREDENTIAL_ALREADY_ACTIVE');
      }

      // Revocar cualquier credencial activa previa para este estudiante
      const revReason = input.revocationReason || 'Rotación por nueva emisión';
      await client.query(
        `UPDATE app.student_qr_credentials
         SET status = 'REVOKED',
             revoked_at = $1,
             revoked_by = $2,
             revocation_reason = $5,
             version = version + 1,
             updated_at = $1
         WHERE school_id = $3 AND student_id = $4 AND status = 'ACTIVE'`,
        [now, actorId, schoolId, input.studentId, revReason]
      );

      // Activar la nueva credencial con su PDF verificado
      await client.query(
        `UPDATE app.student_qr_credentials
         SET status = 'ACTIVE',
             pdf_artifact_path = $1,
             pdf_checksum = $2,
             issued_at = $3,
             version = version + 1,
             updated_at = $3
         WHERE id = $4 AND status = 'PENDING'`,
        [pdfArtifact.artifactPath, pdfArtifact.checksum, now, credentialId]
      );

      // Registrar auditoría inmutable
      await client.query(
        `INSERT INTO app.audit_events (
           school_id, actor_id, action, object_type, object_id, correlation_id, reason, details, occurred_at
         ) VALUES ($1, $2, 'QR_CREDENTIAL_ISSUED', 'STUDENT_QR_CREDENTIAL', $3, $4, 'Emisión de nueva credencial escolar QR', $5, $6)`,
        [
          schoolId,
          actorId,
          credentialId,
          randomUUID(),
          JSON.stringify({
            studentId: input.studentId,
            tokenHash,
            pdfArtifactPath: pdfArtifact.artifactPath,
            pdfChecksum: pdfArtifact.checksum,
          }),
          now,
        ]
      );

      await client.query('COMMIT');

      return {
        credentialId,
        studentId: input.studentId,
        token: rawToken,
        tokenHash,
        status: 'ACTIVE',
        pdfArtifactPath: pdfArtifact.artifactPath,
        pdfChecksum: pdfArtifact.checksum,
        issuedAt: now.toISOString(),
      };
    } catch (txErr) {
      await client.query('ROLLBACK');
      // A failed issuance never leaves a new pending token; already revoked history survives.
      await client.query(`DELETE FROM app.student_qr_credentials WHERE id=$1 AND status='PENDING'`, [credentialId]);
      throw txErr;
    } finally {
      client.release();
    }
  }

  /**
   * Obtiene la credencial actualmente activa de un estudiante.
   */
  async getActiveCredential(schoolId: string, studentId: string): Promise<CredentialSummary> {
    const res = await this.pool.query(
      `SELECT * FROM app.student_qr_credentials 
       WHERE school_id = $1 AND student_id = $2 AND status = 'ACTIVE'`,
      [schoolId, studentId]
    );

    if (res.rows.length === 0) {
      throw new NotFoundError('No se encontró credencial activa para el estudiante');
    }

    return this.mapRow(res.rows[0]);
  }

  /**
   * Resuelve la identidad del estudiante dado el token opaco escaneado (Puerta o Aula).
   */
  async lookupCredentialByToken(schoolId: string, rawToken: string): Promise<TokenLookupResult> {
    const tokenHash = createHash('sha256').update(rawToken).digest('hex');

    const res = await this.pool.query(
      `SELECT id, student_id, school_id, status 
       FROM app.student_qr_credentials
       WHERE token_hash = $1 AND school_id = $2 AND status = 'ACTIVE'`,
      [tokenHash, schoolId]
    );

    if (res.rows.length === 0) {
      throw new NotFoundError('Credencial QR no encontrada, inactiva o revocada');
    }

    const row = res.rows[0];
    return {
      credentialId: row.id,
      studentId: row.student_id,
      schoolId: row.school_id,
      status: 'ACTIVE',
    };
  }

  /**
   * Obtiene y permite descargar/reimprimir el carnet vigente de un estudiante (RF-QR-02).
   * No rota el token ni altera el estado activo. Registra auditoría inmutable.
   */
  async getCard(
    actorId: string,
    schoolId: string,
    input: GetCardInput
  ): Promise<CardArtifactResult> {
    await this.assertAdmin(actorId, schoolId);

    // 1. Validar existencia del estudiante en la escuela
    const stuRes = await this.pool.query(
      `SELECT id, status FROM app.students WHERE id = $1 AND school_id = $2`,
      [input.studentId, schoolId]
    );
    if (stuRes.rows.length === 0) {
      throw new NotFoundError('Estudiante no encontrado en la institución');
    }

    // 2. Obtener credencial activa con su artefacto PDF
    const credRes = await this.pool.query(
      `SELECT id, student_id, pdf_artifact_path, pdf_checksum, issued_at, status
       FROM app.student_qr_credentials
       WHERE school_id = $1 AND student_id = $2 AND status = 'ACTIVE'`,
      [schoolId, input.studentId]
    );

    if (credRes.rows.length === 0) {
      throw new NotFoundError('No se encontró carnet activo para este estudiante');
    }

    const cred = credRes.rows[0];
    if (!cred.pdf_artifact_path || !cred.pdf_checksum) {
      throw new NotFoundError('El carnet activo no cuenta con archivo PDF disponible');
    }

    const now = this.clock.now();

    // 3. Auditoría inmutable de descarga / reimpresión
    await this.pool.query(
      `INSERT INTO app.audit_events (
         school_id, actor_id, action, object_type, object_id, correlation_id, reason, details, occurred_at
       ) VALUES ($1, $2, 'CARD_DOWNLOADED', 'STUDENT_QR_CREDENTIAL', $3, $4, 'Descarga/reimpresión de carnet escolar', $5, $6)`,
      [
        schoolId,
        actorId,
        cred.id,
        randomUUID(),
        JSON.stringify({ studentId: input.studentId, credentialId: cred.id }),
        now,
      ]
    );

    return {
      credentialId: cred.id,
      studentId: cred.student_id,
      status: 'ACTIVE',
      pdfArtifactPath: cred.pdf_artifact_path,
      pdfChecksum: cred.pdf_checksum,
      issuedAt: new Date(cred.issued_at).toISOString(),
    };
  }

  /**
   * Genera un lote consolidado de carnets para una sección completa (RF-QR-02).
   * Si un estudiante ya posee una credencial ACTIVE y no se fuerza reemisión (forceReissue = false),
   * se compila su carnet vigente sin rotar el token. Solo emite para estudiantes sin carnet.
   */
  async createCardBatch(
    actorId: string,
    schoolId: string,
    input: CreateCardBatchInput
  ): Promise<CardBatchResult> {
    await this.assertAdmin(actorId, schoolId);
    if (input.forceReissue && input.missingOnly) {
      throw new ValidationError('Solo faltantes no admite reemisión.');
    }

    // 1. Validar que la sección exista en la institución y obtener su contexto institucional
    const secRes = await this.pool.query(
      `SELECT sec.id, sec.academic_year_id, sec.name AS section_name,
              gr.name AS grade_name, lv.name AS level_name, sh.name AS shift_name,
              ay.name AS academic_year_name, sc.name AS school_name
       FROM app.sections sec
       JOIN app.schools sc ON sc.id = sec.school_id
       JOIN app.academic_years ay ON ay.id = sec.academic_year_id
       JOIN app.grades gr ON gr.id = sec.grade_id
       JOIN app.levels lv ON lv.id = gr.level_id
       JOIN app.shifts sh ON sh.id = sec.shift_id
       WHERE sec.id = $1 AND sec.school_id = $2`,
      [input.sectionId, schoolId]
    );
    if (secRes.rows.length === 0) {
      throw new NotFoundError('Sección no encontrada en la institución');
    }
    const secRow = secRes.rows[0];
    const sectionLabel = `${secRow.level_name} · ${secRow.grade_name} · ${secRow.section_name}`;
    const shiftLabel = `${secRow.level_name} · ${secRow.shift_name}`;

    // 2. Obtener estudiantes activamente matriculados en la sección (+ conteo de omitidos inactivos)
    const omittedRes = await this.pool.query(
      `SELECT COUNT(*)::int AS cnt
       FROM app.enrollments e
       JOIN app.students s ON s.id = e.student_id
       WHERE e.school_id = $1
         AND e.section_id = $2
         AND e.status = 'ACTIVE'
         AND s.status <> 'ACTIVE'`,
      [schoolId, input.sectionId]
    );
    let omittedCount = Number(omittedRes.rows[0]?.cnt || 0);

    const enrRes = await this.pool.query(
      `SELECT e.student_id, s.code, s.given_names, s.family_names, photo.image_data AS student_photo
       FROM app.enrollments e
       JOIN app.students s ON s.id = e.student_id
       LEFT JOIN app.student_photos photo
         ON $3::boolean AND photo.school_id = e.school_id AND photo.student_id = s.id AND photo.status = 'ACTIVE'
       WHERE e.school_id = $1 
         AND e.section_id = $2 
         AND e.status = 'ACTIVE'
         AND s.status = 'ACTIVE'
       ORDER BY s.family_names ASC, s.given_names ASC`,
      [schoolId, input.sectionId, includeCredentialPhotos()]
    );

    if (enrRes.rows.length === 0) {
      throw new ValidationError('La sección no tiene estudiantes activos matriculados para generar carnets');
    }

    const batchId = randomUUID();
    const batchItems: BatchItemResult[] = [];
    const pdfBatchItems: PdfBatchItemParam[] = [];

    // 3. Procesar cada estudiante: reutilizar credencial activa o emitir nueva
    for (const row of enrRes.rows) {
      const studentId = row.student_id;
      const studentName = `${row.given_names || ''} ${row.family_names || ''}`.trim();

      // Buscar credencial activa existente
      const activeRes = await this.pool.query(
        `SELECT id, version FROM app.student_qr_credentials 
         WHERE school_id = $1 AND student_id = $2 AND status = 'ACTIVE'`,
        [schoolId, studentId]
      );

      const hadExisting = activeRes.rows.length > 0;

      if (hadExisting && input.missingOnly) {
        omittedCount++;
        continue;
      }

      if (hadExisting && !input.forceReissue) {
        // Reutilizar credencial activa sin rotar token
        batchItems.push({
          studentId,
          credentialId: activeRes.rows[0].id,
          reissued: false,
        });
        pdfBatchItems.push({
          studentId,
          credentialId: activeRes.rows[0].id,
          studentCode: row.code,
          studentName,
          groupLabel: `${secRow.grade_name} · ${secRow.section_name}`,
          shiftLabel,
          studentPhoto: row.student_photo ?? undefined,
          version: Number(activeRes.rows[0].version || 1),
        });
      } else {
        // Emitir nueva credencial (o rotar por forceReissue)
        let issued: IssuedCredentialResult;
        try {
          issued = await this.issueCredential(actorId, schoolId, {
            studentId,
            revocationReason: input.forceReissue ? (input.reason || 'Reemisión masiva de sección') : undefined,
            onlyIfMissing: input.missingOnly,
          });
        } catch (error) {
          if (input.missingOnly && error instanceof AppError && error.code === 'CREDENTIAL_ALREADY_ACTIVE') {
            omittedCount++;
            continue;
          }
          throw error;
        }
        batchItems.push({
          studentId,
          credentialId: issued.credentialId,
          reissued: Boolean(hadExisting && input.forceReissue),
        });
        pdfBatchItems.push({
          studentId,
          credentialId: issued.credentialId,
          studentCode: row.code,
          studentName,
          groupLabel: `${secRow.grade_name} · ${secRow.section_name}`,
          shiftLabel,
          studentPhoto: row.student_photo ?? undefined,
          version: 2,
          token: issued.token,
        });
      }
    }

    if (batchItems.length === 0) {
      throw new ConflictError('La sección ya tiene todos sus carnets vigentes.', 'NO_MISSING_CREDENTIALS');
    }

    // 4. Generar el PDF consolidado del lote
    let pdfArtifact: PdfCardArtifact;
    if (this.pdfGenerator.generateBatchPdf) {
      pdfArtifact = await this.pdfGenerator.generateBatchPdf({
        schoolId,
        batchId,
        sectionId: input.sectionId,
        schoolName: secRow.school_name,
        academicYearName: secRow.academic_year_name,
        sectionLabel,
        items: pdfBatchItems,
      });
    } else {
      const fakeContent = `BATCH_PDF_${batchId}_COUNT_${batchItems.length}`;
      const checksum = createHash('sha256').update(fakeContent).digest('hex');
      pdfArtifact = {
        artifactPath: `/storage/schools/${schoolId}/batches/${batchId}.pdf`,
        checksum,
      };
    }

    const now = this.clock.now();

    // 5. Persistir lote y sus ítems dentro de una transacción
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await this.assertAdminInTx(client, actorId, schoolId);

      await client.query(
        `INSERT INTO app.card_batches (
           id, school_id, batch_type, section_id, total_students, pdf_artifact_path, pdf_checksum, status, created_at, created_by
         ) VALUES ($1, $2, 'SECTION', $3, $4, $5, $6, 'COMPLETED', $7, $8)`,
        [
          batchId,
          schoolId,
          input.sectionId,
          batchItems.length,
          pdfArtifact.artifactPath,
          pdfArtifact.checksum,
          now,
          actorId,
        ]
      );

      for (const item of batchItems) {
        await client.query(
          `INSERT INTO app.card_batch_items (
             batch_id, student_id, credential_id, reissued, created_at
           ) VALUES ($1, $2, $3, $4, $5)`,
          [batchId, item.studentId, item.credentialId, item.reissued, now]
        );
      }

      await client.query(
        `INSERT INTO app.audit_events (
           school_id, actor_id, action, object_type, object_id, correlation_id, reason, details, occurred_at
         ) VALUES ($1, $2, 'CARD_BATCH_CREATED', 'CARD_BATCH', $3, $4, $5, $6, $7)`,
        [
          schoolId,
          actorId,
          batchId,
          randomUUID(),
          input.reason || (input.forceReissue ? 'Reemisión masiva de sección' : 'Generación de lote de carnets por sección'),
          JSON.stringify({
            sectionId: input.sectionId,
            totalStudents: batchItems.length,
            omittedCount,
            missingOnly: Boolean(input.missingOnly),
            pdfArtifactPath: pdfArtifact.artifactPath,
            pdfChecksum: pdfArtifact.checksum,
          }),
          now,
        ]
      );

      await client.query('COMMIT');

      return {
        batchId,
        schoolId,
        sectionId: input.sectionId,
        totalStudents: batchItems.length,
        omittedCount,
        status: 'COMPLETED',
        pdfArtifactPath: pdfArtifact.artifactPath,
        pdfChecksum: pdfArtifact.checksum,
        items: batchItems,
        createdAt: now.toISOString(),
      };
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  /**
   * Revoca explícitamente una credencial QR con motivo justificado (RF-QR-03).
   * Invalida de inmediato el token para ambos contextos (puerta y aula).
   */
  async revokeCredential(
    actorId: string,
    schoolId: string,
    input: RevokeCredentialInput
  ): Promise<CredentialSummary> {
    await this.assertAdmin(actorId, schoolId);

    if (!input.reason || input.reason.trim().length === 0) {
      throw new ValidationError('El motivo de revocación es obligatorio');
    }
    const cleanReason = input.reason.trim();

    let targetCredentialId = input.credentialId;
    let targetStudentId = input.studentId;

    if (targetCredentialId) {
      const credRes = await this.pool.query(
        `SELECT id, school_id, student_id, status FROM app.student_qr_credentials WHERE id = $1`,
        [targetCredentialId]
      );
      if (credRes.rows.length === 0 || credRes.rows[0].school_id !== schoolId) {
        throw new NotFoundError('Credencial no encontrada en la institución');
      }
      if (credRes.rows[0].status === 'REVOKED') {
        throw new ConflictError('La credencial ya se encuentra revocada');
      }
      targetStudentId = credRes.rows[0].student_id;
    } else if (targetStudentId) {
      const credRes = await this.pool.query(
        `SELECT id, school_id, student_id, status FROM app.student_qr_credentials 
         WHERE school_id = $1 AND student_id = $2 AND status = 'ACTIVE'`,
        [schoolId, targetStudentId]
      );
      if (credRes.rows.length === 0) {
        throw new NotFoundError('No se encontró credencial activa para revocar en este estudiante');
      }
      targetCredentialId = credRes.rows[0].id;
    } else {
      throw new ValidationError('Debe proporcionar credentialId o studentId para revocar la credencial');
    }

    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await this.assertAdminInTx(client, actorId, schoolId);
      const now = this.clock.now();

      const lockedRes = await client.query(
        `SELECT id, school_id, student_id, status, version
         FROM app.student_qr_credentials
         WHERE id = $1 AND school_id = $2
         FOR UPDATE`,
        [targetCredentialId, schoolId]
      );
      if (lockedRes.rows.length === 0) {
        throw new NotFoundError('Credencial no encontrada en la institución');
      }
      const locked = lockedRes.rows[0];
      if (locked.status === 'REVOKED') {
        throw new ConflictError('La credencial ya se encuentra revocada');
      }
      if (input.expectedVersion !== undefined && Number(locked.version) !== input.expectedVersion) {
        throw new ConflictError('La credencial cambió en otro equipo. Actualiza antes de revocar.', 'VERSION_CONFLICT');
      }

      const updateRes = await client.query(
        `UPDATE app.student_qr_credentials
         SET status = 'REVOKED',
             revoked_at = $1,
             revoked_by = $2,
             revocation_reason = $3,
             version = version + 1,
             updated_at = $1
         WHERE id = $4 AND school_id = $5
         RETURNING *`,
        [now, actorId, cleanReason, targetCredentialId, schoolId]
      );

      await client.query(
        `INSERT INTO app.audit_events (
           school_id, actor_id, action, object_type, object_id, correlation_id, reason, details, occurred_at
         ) VALUES ($1, $2, 'QR_CREDENTIAL_REVOKED', 'STUDENT_QR_CREDENTIAL', $3, $4, $5, $6, $7)`,
        [
          schoolId,
          actorId,
          targetCredentialId,
          randomUUID(),
          cleanReason,
          JSON.stringify({ studentId: targetStudentId, credentialId: targetCredentialId }),
          now,
        ]
      );

      await client.query('COMMIT');
      return this.mapRow(updateRes.rows[0]);
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  /**
   * Repone una credencial escolar con un nuevo token opaco y nuevo PDF (RF-QR-03).
   * Revoca atómicamente la credencial anterior con el motivo indicado.
   */
  async replaceCredential(
    actorId: string,
    schoolId: string,
    input: ReplaceCredentialInput
  ): Promise<IssuedCredentialResult> {
    await this.assertAdmin(actorId, schoolId);

    if (!input.reason || input.reason.trim().length === 0) {
      throw new ValidationError('El motivo de reposición es obligatorio');
    }

    const stuRes = await this.pool.query(
      `SELECT id, status FROM app.students WHERE id = $1 AND school_id = $2`,
      [input.studentId, schoolId]
    );
    if (stuRes.rows.length === 0) {
      throw new NotFoundError('Estudiante no encontrado en la institución');
    }
    if (stuRes.rows[0].status !== 'ACTIVE') {
      throw new ValidationError('No se puede emitir reposición de credencial para un estudiante inactivo');
    }

    if (input.credentialId) {
      const targetRes = await this.pool.query(
        `SELECT id, status, version
         FROM app.student_qr_credentials
         WHERE id = $1 AND school_id = $2 AND student_id = $3`,
        [input.credentialId, schoolId, input.studentId]
      );
      if (targetRes.rows.length === 0) {
        throw new NotFoundError('La credencial especificada no pertenece al estudiante en esta institución.');
      }
      const targetRow = targetRes.rows[0];
      if (targetRow.status !== 'ACTIVE') {
        throw new ConflictError('La credencial a reponer ya no se encuentra activa. Actualiza la vista.');
      }
      if (input.expectedVersion !== undefined && Number(targetRow.version) !== input.expectedVersion) {
        throw new ConflictError('La credencial cambió en otro equipo. Actualiza antes de reponer.', 'VERSION_CONFLICT');
      }
    }

    return this.issueCredential(actorId, schoolId, {
      studentId: input.studentId,
      revocationReason: input.reason.trim(),
      expectedCredentialId: input.credentialId,
      expectedVersion: input.expectedVersion,
    });
  }

  /**
   * Valida un token QR durante el proceso de escaneo o confirmación de preview (RF-QR-03).
   * Garantiza que si un token es revocado entre preview y confirmación,
   * se lance un ConflictError y la operación quede abortada sin producir registro de asistencia.
   */
  async validateCredentialForScan(
    schoolId: string,
    rawToken: string,
    expectedStudentId?: string
  ): Promise<ValidatedScanCredential> {
    const tokenHash = createHash('sha256').update(rawToken).digest('hex');

    const res = await this.pool.query(
      `SELECT id, student_id, school_id, status 
       FROM app.student_qr_credentials
       WHERE token_hash = $1 AND school_id = $2`,
      [tokenHash, schoolId]
    );

    if (res.rows.length === 0) {
      throw new NotFoundError('Credencial QR no encontrada');
    }

    const row = res.rows[0];

    if (row.status !== 'ACTIVE') {
      if (expectedStudentId) {
        throw new ConflictError(
          'El token QR fue revocado antes de la confirmación; operación cancelada sin producir registro'
        );
      }
      throw new ConflictError('La credencial QR se encuentra revocada o inactiva');
    }

    if (expectedStudentId && row.student_id !== expectedStudentId) {
      throw new ConflictError('El token QR no coincide con el estudiante esperado en el preview');
    }

    return {
      credentialId: row.id,
      studentId: row.student_id,
      schoolId: row.school_id,
      status: 'ACTIVE',
    };
  }

  /**
   * Lista estudiantes del padrón anual con el estado actual de su credencial QR y lotes recientes (ST-11).
   * Nunca expone token opaco, hash de token ni ruta de archivo interno.
   */
  async listCredentials(
    actorId: string,
    schoolId: string,
    filters: ListCredentialsFilters = {}
  ): Promise<ListCredentialsResult> {
    await this.assertAdmin(actorId, schoolId);

    const schoolRes = await this.pool.query(
      `SELECT name FROM app.schools WHERE id = $1`,
      [schoolId]
    );
    const schoolName = schoolRes.rows[0]?.name || 'Institución educativa';

    let academicYear: { id: string; name: string; status: string } | null = null;
    if (filters.academicYearId) {
      const yRes = await this.pool.query(
        `SELECT id, name, status FROM app.academic_years WHERE id = $1 AND school_id = $2`,
        [filters.academicYearId, schoolId]
      );
      if (yRes.rows.length === 0) {
        throw new NotFoundError('Año lectivo no encontrado en la institución');
      }
      academicYear = yRes.rows[0];
    } else {
      const yRes = await this.pool.query(
        `SELECT id, name, status FROM app.academic_years
         WHERE school_id = $1
         ORDER BY CASE WHEN status = 'OPEN' THEN 0 ELSE 1 END, start_date DESC
         LIMIT 1`,
        [schoolId]
      );
      academicYear = yRes.rows[0] || null;
    }

    const params: unknown[] = [schoolId];
    const where: string[] = ['s.school_id = $1'];
    let joinEnrollment = `
      LEFT JOIN LATERAL (
        SELECT e.academic_year_id, e.section_id
        FROM app.enrollments e
        WHERE e.school_id = s.school_id
          AND e.student_id = s.id
          AND e.status = 'ACTIVE'
          ${academicYear ? `AND e.academic_year_id = $2` : ''}
        ORDER BY e.valid_from DESC, e.created_at DESC
        LIMIT 1
      ) enr ON TRUE`;

    if (academicYear) {
      params.push(academicYear.id);
      where.push('enr.section_id IS NOT NULL');
    }

    if (filters.levelId) {
      params.push(filters.levelId);
      where.push(`gr.level_id = $${params.length}`);
    }
    if (filters.sectionId) {
      params.push(filters.sectionId);
      where.push(`enr.section_id = $${params.length}`);
    }
    if (filters.status) {
      if (filters.status === 'NONE') {
        where.push('cred.id IS NULL');
      } else {
        params.push(filters.status);
        where.push(`cred.status = $${params.length}`);
      }
    }
    if (filters.search && filters.search.trim()) {
      const term = `%${filters.search.trim().replace(/[%_\\]/g, '\\$&')}%`;
      params.push(term);
      where.push(
        `(s.code ILIKE $${params.length} ESCAPE '\\' OR s.given_names ILIKE $${params.length} ESCAPE '\\' OR s.family_names ILIKE $${params.length} ESCAPE '\\' OR (s.given_names || ' ' || s.family_names) ILIKE $${params.length} ESCAPE '\\')`
      );
    }

    const limit = Math.min(Math.max(filters.limit ?? 100, 1), 200);
    params.push(limit);

    const rowsRes = await this.pool.query(
      `SELECT
         s.id AS student_id,
         s.code AS student_code,
         s.given_names,
         s.family_names,
         s.status AS student_status,
         EXISTS(
           SELECT 1 FROM app.student_photos p
           WHERE p.school_id = s.school_id AND p.student_id = s.id AND p.status = 'ACTIVE'
         ) AS photo_available,
         ay.id AS academic_year_id,
         ay.name AS academic_year_name,
         lv.id AS level_id,
         lv.name AS level_name,
         gr.name AS grade_name,
         sec.id AS section_id,
         sec.name AS section_name,
         sh.name AS shift_name,
         cred.id AS cred_id,
         cred.status AS cred_status,
         cred.version AS cred_version,
         cred.issued_at AS cred_issued_at,
         cred.revoked_at AS cred_revoked_at,
         cred.revocation_reason AS cred_revocation_reason,
         (cred.pdf_artifact_path IS NOT NULL AND cred.pdf_checksum IS NOT NULL) AS cred_pdf_available
       FROM app.students s
       ${joinEnrollment}
       LEFT JOIN app.academic_years ay ON ay.id = enr.academic_year_id
       LEFT JOIN app.sections sec ON sec.id = enr.section_id
       LEFT JOIN app.grades gr ON gr.id = sec.grade_id
       LEFT JOIN app.levels lv ON lv.id = gr.level_id
       LEFT JOIN app.shifts sh ON sh.id = sec.shift_id
       LEFT JOIN LATERAL (
         SELECT c.id, c.status, c.version, c.issued_at, c.revoked_at, c.revocation_reason, c.pdf_artifact_path, c.pdf_checksum
         FROM app.student_qr_credentials c
         WHERE c.school_id = s.school_id AND c.student_id = s.id
         ORDER BY CASE c.status WHEN 'ACTIVE' THEN 0 WHEN 'PENDING' THEN 1 ELSE 2 END, c.updated_at DESC, c.created_at DESC
         LIMIT 1
       ) cred ON TRUE
       WHERE ${where.join(' AND ')}
       ORDER BY s.family_names ASC, s.given_names ASC, s.code ASC
       LIMIT $${params.length}`,
      params
    );

    const batchParams: unknown[] = [schoolId];
    const batchWhere = ['cb.school_id = $1'];
    if (academicYear) {
      batchParams.push(academicYear.id);
      batchWhere.push(`(sec.academic_year_id = $${batchParams.length} OR cb.section_id IS NULL)`);
    }
    if (filters.sectionId) {
      batchParams.push(filters.sectionId);
      batchWhere.push(`cb.section_id = $${batchParams.length}`);
    }

    const batchesRes = await this.pool.query(
      `SELECT cb.id, cb.section_id, cb.total_students, cb.status, cb.created_at,
              (cb.pdf_artifact_path IS NOT NULL AND cb.pdf_checksum IS NOT NULL) AS pdf_available,
              lv.name AS level_name, gr.name AS grade_name, sec.name AS section_name
       FROM app.card_batches cb
       LEFT JOIN app.sections sec ON sec.id = cb.section_id
       LEFT JOIN app.grades gr ON gr.id = sec.grade_id
       LEFT JOIN app.levels lv ON lv.id = gr.level_id
       WHERE ${batchWhere.join(' AND ')}
       ORDER BY cb.created_at DESC
       LIMIT 20`,
      batchParams
    );

    return {
      schoolName,
      academicYear,
      items: rowsRes.rows.map((r) => ({
        studentId: r.student_id,
        studentCode: r.student_code,
        givenNames: r.given_names,
        familyNames: r.family_names,
        studentStatus: r.student_status,
        photoAvailable: Boolean(r.photo_available),
        academicYearId: r.academic_year_id || null,
        academicYearName: r.academic_year_name || null,
        levelId: r.level_id || null,
        levelName: r.level_name || null,
        gradeName: r.grade_name || null,
        sectionId: r.section_id || null,
        sectionName: r.section_name || null,
        shiftName: r.shift_name || null,
        credential: r.cred_id
          ? {
              id: r.cred_id,
              status: r.cred_status,
              version: Number(r.cred_version),
              issuedAt: r.cred_issued_at ? new Date(r.cred_issued_at).toISOString() : null,
              revokedAt: r.cred_revoked_at ? new Date(r.cred_revoked_at).toISOString() : null,
              revocationReason: r.cred_revocation_reason || null,
              pdfAvailable: Boolean(r.cred_pdf_available),
            }
          : null,
      })),
      batches: batchesRes.rows.map((b) => ({
        id: b.id,
        sectionId: b.section_id || null,
        sectionLabel:
          [b.level_name, b.grade_name, b.section_name].filter(Boolean).join(' · ') || 'Lote de sección',
        totalStudents: Number(b.total_students),
        status: b.status,
        createdAt: new Date(b.created_at).toISOString(),
        pdfAvailable: Boolean(b.pdf_available),
      })),
    };
  }

  /**
   * Resuelve el artefacto PDF de una credencial activa por ID (sin registrar auditoría todavía;
   * la auditoría se registra tras leer y verificar integridad del archivo PDF).
   */
  async getCardByCredentialId(
    actorId: string,
    schoolId: string,
    credentialId: string
  ): Promise<CardArtifactDownloadInfo> {
    await this.assertAdmin(actorId, schoolId);

    const res = await this.pool.query(
      `SELECT c.id, c.student_id, c.status, c.pdf_artifact_path, c.pdf_checksum, s.code AS student_code
       FROM app.student_qr_credentials c
       JOIN app.students s ON s.id = c.student_id AND s.school_id = c.school_id
       WHERE c.id = $1 AND c.school_id = $2`,
      [credentialId, schoolId]
    );
    if (res.rows.length === 0) {
      throw new NotFoundError('Credencial no encontrada en la institución');
    }
    const row = res.rows[0];
    if (row.status !== 'ACTIVE') {
      throw new ConflictError('Solo se puede descargar el PDF de una credencial activa.');
    }
    if (!row.pdf_artifact_path || !row.pdf_checksum) {
      throw new NotFoundError('El carnet activo no cuenta con archivo PDF disponible.');
    }

    return {
      credentialId: row.id,
      studentId: row.student_id,
      studentCode: row.student_code,
      pdfArtifactPath: row.pdf_artifact_path,
      pdfChecksum: row.pdf_checksum,
    };
  }

  async recordCardDownloadAudit(
    actorId: string,
    schoolId: string,
    credentialId: string,
    studentId: string
  ): Promise<void> {
    await this.pool.query(
      `INSERT INTO app.audit_events (
         school_id, actor_id, action, object_type, object_id, correlation_id, reason, details, occurred_at
       ) VALUES ($1, $2, 'CARD_DOWNLOADED', 'STUDENT_QR_CREDENTIAL', $3, $4, 'Descarga/reimpresión de carnet escolar', $5, $6)`,
      [
        schoolId,
        actorId,
        credentialId,
        randomUUID(),
        JSON.stringify({ studentId, credentialId }),
        this.clock.now(),
      ]
    );
  }

  async previewCardBatches(actorId: string, schoolId: string, input: PreviewCardBatchesInput) {
    await this.assertAdmin(actorId, schoolId);
    if ((input.scope === 'section' && !input.sectionId) || (input.scope === 'shift' && !input.shiftId)) {
      throw new ValidationError('Selecciona el alcance de la emisión.');
    }
    const year = await this.pool.query('SELECT id FROM app.academic_years WHERE id=$1 AND school_id=$2', [input.academicYearId, schoolId]);
    if (!year.rows.length) throw new NotFoundError('Año lectivo no encontrado en la institución');
    const { rows } = await this.pool.query(
      `SELECT sec.id AS section_id, sec.name AS section_name, gr.name AS grade_name, lv.name AS level_name,
              COUNT(DISTINCT s.id)::int AS total_students
       FROM app.sections sec
       JOIN app.grades gr ON gr.id=sec.grade_id AND gr.school_id=sec.school_id
       JOIN app.levels lv ON lv.id=gr.level_id AND lv.school_id=sec.school_id
       JOIN app.shifts sh ON sh.id=sec.shift_id AND sh.school_id=sec.school_id
       JOIN app.enrollments e ON e.section_id=sec.id AND e.school_id=sec.school_id AND e.academic_year_id=sec.academic_year_id
       JOIN app.students s ON s.id=e.student_id AND s.school_id=sec.school_id
       WHERE sec.school_id=$1 AND sec.academic_year_id=$2 AND sec.active=TRUE AND gr.active=TRUE AND sh.active=TRUE
         AND e.status='ACTIVE' AND s.status='ACTIVE'
         AND ($3::uuid IS NULL OR sec.id=$3) AND ($4::uuid IS NULL OR sec.shift_id=$4)
         AND ($5::boolean OR NOT EXISTS (SELECT 1 FROM app.student_qr_credentials c
              WHERE c.school_id=sec.school_id AND c.student_id=s.id AND c.status='ACTIVE'))
       GROUP BY sec.id, sec.name, gr.name, lv.name
       ORDER BY lv.name, gr.name, sec.name, sec.id`,
      [schoolId, input.academicYearId, input.scope === 'section' ? input.sectionId : null,
        input.scope === 'shift' ? input.shiftId : null, Boolean(input.forceReissue)]
    );
    const sections = rows.map((row) => ({ sectionId: row.section_id, sectionName: row.section_name,
      gradeName: row.grade_name, levelName: row.level_name, totalStudents: Number(row.total_students) }));
    return { sections, totalStudents: sections.reduce((sum, row) => sum + row.totalStudents, 0) };
  }

  async getBatchArchiveGroups(actorId: string, schoolId: string, batchIds: string[]): Promise<BatchArchiveGroup[]> {
    await this.assertAdmin(actorId, schoolId);
    if (!batchIds.length || batchIds.length > 80 || new Set(batchIds).size !== batchIds.length) {
      throw new ValidationError('Selecciona hasta 80 lotes distintos.');
    }
    const { rows } = await this.pool.query(
      `SELECT cb.id AS batch_id, sec.id AS section_id, sec.academic_year_id,
              ay.name AS academic_year_name, lv.name AS level_name, gr.name AS grade_name, sec.name AS section_name
       FROM app.card_batches cb
       JOIN app.sections sec ON sec.id=cb.section_id AND sec.school_id=cb.school_id
       JOIN app.academic_years ay ON ay.id=sec.academic_year_id AND ay.school_id=cb.school_id
       JOIN app.grades gr ON gr.id=sec.grade_id AND gr.school_id=cb.school_id
       JOIN app.levels lv ON lv.id=gr.level_id AND lv.school_id=cb.school_id
       WHERE cb.school_id=$1 AND cb.id=ANY($2::uuid[]) AND cb.status='COMPLETED' AND cb.batch_type='SECTION'`,
      [schoolId, batchIds]
    );
    if (rows.length !== batchIds.length) throw new NotFoundError('Uno de los lotes no está disponible en la institución.');
    if (new Set(rows.map((row) => row.section_id)).size !== rows.length || new Set(rows.map((row) => row.academic_year_id)).size !== 1) {
      throw new ValidationError('Elige un único lote por sección del mismo año lectivo.');
    }
    const byId = new Map(rows.map((row) => [row.batch_id, row]));
    return batchIds.map((id) => {
      const row = byId.get(id)!;
      return { batchId: id, sectionId: row.section_id, academicYearName: row.academic_year_name,
        levelName: row.level_name, gradeName: row.grade_name, sectionName: row.section_name };
    });
  }

  /**
   * Resuelve el artefacto PDF de un lote de sección completado (auditoría posterior a verificación PDF).
   */
  async getBatchArtifact(
    actorId: string,
    schoolId: string,
    batchId: string
  ): Promise<BatchArtifactDownloadInfo> {
    await this.assertAdmin(actorId, schoolId);

    const res = await this.pool.query(
      `SELECT cb.id, cb.status, cb.pdf_artifact_path, cb.pdf_checksum,
              ay.name AS academic_year_name, lv.name AS level_name,
              COALESCE(NULLIF(gr.code, ''), gr.name) AS grade_label, sec.name AS section_name
       FROM app.card_batches cb
       LEFT JOIN app.sections sec ON sec.id = cb.section_id
       LEFT JOIN app.grades gr ON gr.id = sec.grade_id
       LEFT JOIN app.levels lv ON lv.id = gr.level_id
       LEFT JOIN app.academic_years ay ON ay.id = sec.academic_year_id
       WHERE cb.id = $1 AND cb.school_id = $2`,
      [batchId, schoolId]
    );
    if (res.rows.length === 0) {
      throw new NotFoundError('Lote de carnets no encontrado en la institución');
    }
    const row = res.rows[0];
    if (row.status !== 'COMPLETED' || !row.pdf_artifact_path || !row.pdf_checksum) {
      throw new NotFoundError('El archivo PDF del lote no está disponible.');
    }

    return {
      batchId: row.id,
      academicYearName: row.academic_year_name || undefined,
      levelName: row.level_name || undefined,
      sectionLabel: [row.grade_label, row.section_name].filter(Boolean).join('-') || 'lote',
      pdfArtifactPath: row.pdf_artifact_path,
      pdfChecksum: row.pdf_checksum,
    };
  }

  async getBatchPrintData(
    actorId: string, schoolId: string, batchId: string, includePhotoBytes = true
  ): Promise<BatchPrintDownloadInfo> {
    await this.assertAdmin(actorId, schoolId);
    const { rows } = await this.pool.query(
      `SELECT cb.total_students, sc.name AS school_name, ay.name AS academic_year_name,
              lv.name AS level_name, gr.name AS grade_name, sec.name AS section_name,
              sh.name AS shift_name, s.status AS student_status, s.code, s.given_names, s.family_names,
              c.id AS credential_id, c.version, c.pdf_artifact_path, c.pdf_checksum,
              CASE WHEN $4::boolean THEN photo.image_data END AS student_photo,
              photo.file_hash AS student_photo_checksum
       FROM app.card_batches cb
       JOIN app.sections sec ON sec.id = cb.section_id AND sec.school_id = cb.school_id
       JOIN app.schools sc ON sc.id = cb.school_id
       JOIN app.academic_years ay ON ay.id = sec.academic_year_id
       JOIN app.grades gr ON gr.id = sec.grade_id
       JOIN app.levels lv ON lv.id = gr.level_id
       JOIN app.shifts sh ON sh.id = sec.shift_id
       JOIN app.card_batch_items bi ON bi.batch_id = cb.id
       JOIN app.students s ON s.id = bi.student_id AND s.school_id = cb.school_id
       LEFT JOIN app.student_qr_credentials c
         ON c.school_id = cb.school_id AND c.student_id = s.id AND c.status = 'ACTIVE'
       LEFT JOIN app.student_photos photo
         ON $3::boolean AND photo.school_id = s.school_id AND photo.student_id = s.id AND photo.status = 'ACTIVE'
       WHERE cb.id = $1 AND cb.school_id = $2 AND cb.status = 'COMPLETED' AND cb.batch_type = 'SECTION'
       ORDER BY s.family_names, s.given_names, s.id`,
      [batchId, schoolId, includeCredentialPhotos(), includePhotoBytes]
    );
    const section = rows[0];
    if (!section) throw new NotFoundError('No se encontró un lote de sección listo para imprimir.');

    const cards = rows.map((row) => {
      const cardPath = `/storage/schools/${schoolId}/cards/${row.credential_id}.pdf`;
      if (row.student_status !== 'ACTIVE' || !row.credential_id || row.pdf_artifact_path !== cardPath || !row.pdf_checksum) {
        throw new ConflictError('El lote tiene estudiantes sin carnet vigente listo. Revisa las credenciales de la sección.');
      }
      return {
        credentialId: row.credential_id,
        studentName: `${row.given_names} ${row.family_names}`.trim(),
        studentCode: row.code,
        studentPhoto: row.student_photo ?? undefined,
        studentPhotoChecksum: row.student_photo_checksum ?? undefined,
        version: Number(row.version),
        artifactPath: cardPath,
        checksum: row.pdf_checksum,
      };
    });
    if (cards.length !== section.total_students || new Set(cards.map((card) => card.credentialId)).size !== cards.length) {
      throw new ConflictError('El lote está incompleto. Revisa las credenciales de la sección.');
    }

    return {
      batchId,
      schoolName: section.school_name,
      academicYearName: section.academic_year_name,
      levelName: section.level_name,
      sectionLabel: section.section_name,
      groupLabel: `${section.grade_name} · ${section.section_name}`,
      shiftLabel: `${section.level_name} · ${section.shift_name}`,
      cards,
    };
  }

  async recordBatchDownloadAudit(actorId: string, schoolId: string, batchId: string, format?: 'pvc'): Promise<void> {
    await this.pool.query(
      `INSERT INTO app.audit_events (
         school_id, actor_id, action, object_type, object_id, correlation_id, reason, details, occurred_at
       ) VALUES ($1, $2, 'CARD_BATCH_DOWNLOADED', 'CARD_BATCH', $3, $4, 'Descarga de lote PDF de carnets', $5, $6)`,
      [schoolId, actorId, batchId, randomUUID(), JSON.stringify({ batchId, format }), this.clock.now()]
    );
  }

  private mapRow(r: any): CredentialSummary {
    return {
      id: r.id,
      schoolId: r.school_id,
      studentId: r.student_id,
      status: r.status,
      tokenHash: r.token_hash,
      pdfArtifactPath: r.pdf_artifact_path || null,
      pdfChecksum: r.pdf_checksum || null,
      issuedAt: r.issued_at ? new Date(r.issued_at).toISOString() : null,
      revokedAt: r.revoked_at ? new Date(r.revoked_at).toISOString() : null,
      revocationReason: r.revocation_reason || null,
      version: Number(r.version),
      createdAt: new Date(r.created_at).toISOString(),
      updatedAt: new Date(r.updated_at).toISOString(),
    };
  }
}
