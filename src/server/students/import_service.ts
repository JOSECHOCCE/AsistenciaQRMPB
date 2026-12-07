import { Pool } from 'pg';
import { randomUUID, createHash } from 'node:crypto';
import { Clock } from '../utils/clock.js';
import { AuthService } from '../auth/auth_service.js';
import {
  ForbiddenError,
  NotFoundError,
  ValidationError,
  ConflictError,
} from '../contracts/errors.js';
import { assertAllowedImportFileName, parseSpreadsheet } from './spreadsheet_parser.js';
import {
  compactLookupToken,
  matchCatalogLevel,
  matchCatalogShift,
  parseCanonicalGrade,
  parseCanonicalLevel,
  parseCanonicalSection,
} from './roster_structure_normalizer.js';

export type ImportKind = 'ROSTER' | 'STUDENTS' | 'ENROLLMENTS' | 'GUARDIANS' | 'ASSIGNMENTS' | 'CALENDAR' | 'PHOTOS';
export type ImportRowAction = 'CREATE' | 'MATCH' | 'DIFF' | 'UPDATE' | 'REJECT';

export type RosterCanonicalField =
  | 'student_code'
  | 'given_names'
  | 'family_names'
  | 'level'
  | 'grade'
  | 'section'
  | 'document_type'
  | 'document_number'
  | 'shift'
  | 'academic_year';

export type RosterColumnMapping = Partial<Record<RosterCanonicalField, string>>;

export interface RosterSectionTotal {
  sectionId: string;
  levelName: string;
  gradeName: string;
  sectionName: string;
  shiftName: string;
  total: number;
  createCount: number;
  matchCount: number;
  diffCount: number;
  willCreate?: boolean;
}

export interface ImportRow {
  id?: string;
  rowIndex: number;
  rowKey: string;
  rawData: Record<string, any>;
  action: ImportRowAction;
  validationError?: string | null;
  details?: Record<string, any>;
}

export interface ImportJobPreview {
  id: string;
  schoolId: string;
  kind: ImportKind;
  fileName: string;
  fileFingerprint: string;
  academicYearId?: string | null;
  effectiveDate?: string | null;
  columnMapping?: RosterColumnMapping;
  totalRows: number;
  createdRows: number;
  matchedRows?: number;
  diffRows?: number;
  updatedRows: number;
  rejectedRows: number;
  sectionTotals?: RosterSectionTotal[];
  status: 'PREVIEWED' | 'COMMITTED' | 'CANCELLED';
  createdAt: string;
  committedAt?: string | null;
  rows: ImportRow[];
}

export interface UploadTicket {
  ticketId: string;
  uploadUrl: string;
  expiresAt: string;
}

export interface CommitImportInput {
  jobId: string;
  selectedRowKeys?: string[];
}

export interface CommitImportRowResult {
  rowIndex: number;
  rowKey: string;
  action: ImportRowAction | 'SKIPPED' | 'CONFLICT';
  status: 'COMMITTED' | 'REJECTED' | 'SKIPPED' | 'CONFLICT';
  studentId?: string;
  enrollmentId?: string;
  validationError?: string | null;
}

export interface CommitImportResult {
  jobId: string;
  schoolId: string;
  status: 'COMMITTED';
  committedAt: string;
  selectedRowKeys?: string[] | null;
  totalProcessed: number;
  createdCount: number;
  matchedCount: number;
  updatedCount: number;
  skippedCount: number;
  rejectedCount: number;
  createdSectionsCount?: number;
  rows: CommitImportRowResult[];
}

const MAX_IMPORT_BYTES = 10 * 1024 * 1024; // 10 MB (docs/09)
const MAX_IMPORT_ROWS = 5000;

export class ImportService {
  private pool: Pool;
  private clock: Clock;
  private authService: AuthService;

  constructor(pool: Pool, clock: Clock, authService: AuthService) {
    this.pool = pool;
    this.clock = clock;
    this.authService = authService;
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
      throw new ForbiddenError('Acción restringida: solo un administrador vigente puede gestionar importaciones masivas');
    }
  }

  /**
   * Genera un ticket de carga previa temporal (RF-STU-04, T-STU-04).
   */
  async createUploadTicket(
    actorId: string,
    schoolId: string,
    input: { kind: ImportKind; fileName: string; byteSize: number }
  ): Promise<UploadTicket> {
    await this.assertAdmin(actorId, schoolId);
    assertAllowedImportFileName(input.fileName);

    if (!Number.isFinite(input.byteSize) || input.byteSize <= 0 || input.byteSize > MAX_IMPORT_BYTES) {
      const mb = Number.isFinite(input.byteSize) ? (input.byteSize / (1024 * 1024)).toFixed(2) : 'inválido';
      throw new ValidationError(
        `El archivo (${mb} MB) está vacío o excede el tamaño máximo permitido de 10 MB`
      );
    }

    const ticketId = randomUUID();
    const expiresAt = new Date(this.clock.now().getTime() + 15 * 60 * 1000).toISOString();

    return {
      ticketId,
      uploadUrl: `/api/imports/upload?ticket=${ticketId}`,
      expiresAt,
    };
  }

  private normalizeLookup(value: string): string {
    return value
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/\s+/g, ' ')
      .trim()
      .toUpperCase();
  }

  private isValidCalendarDate(dateStr: string): boolean {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return false;
    const [y, m, d] = dateStr.split('-').map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d));
    return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
  }

  private safeRowKey(code: string, rowIndex: number): string {
    return code && code.length <= 100 ? code : `ROW-${rowIndex}`;
  }

  private formatSqlDate(val: unknown): string | null {
    if (!val) return null;
    if (typeof val === 'string') return val.substring(0, 10);
    const d = val instanceof Date ? val : new Date(val as string | number);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  /**
   * Procesa y valida el archivo de importación generando una vista previa detallada
   * por fila (altas, coincidencias, diferencias, rechazos y totales por sección) antes de cualquier mutación (RF-STU-04, DEC-19, T-STU-04).
   */
  async previewImport(
    actorId: string,
    schoolId: string,
    input: {
      kind: ImportKind;
      fileName: string;
      content: Buffer | string;
      academicYearId?: string;
      effectiveDate?: string;
      columnMapping?: RosterColumnMapping;
    },
    correlationId?: string
  ): Promise<ImportJobPreview> {
    await this.assertAdmin(actorId, schoolId);
    assertAllowedImportFileName(input.fileName);

    const rawBuffer = Buffer.isBuffer(input.content) ? input.content : Buffer.from(input.content, 'utf-8');

    if (rawBuffer.length > MAX_IMPORT_BYTES) {
      throw new ValidationError(
        `El tamaño del archivo excede el límite máximo permitido de 10 MB`
      );
    }

    const fileFingerprint = createHash('sha256').update(rawBuffer).digest('hex');

    // 1. Parseo seguro (CSV UTF-8 o XLSX) con rechazo estricto de fórmulas y macros
    const parsed = parseSpreadsheet(input.fileName, rawBuffer);
    const rows = parsed.rows;
    if (rows.length === 0) {
      throw new ValidationError('El archivo de importación está vacío o no contiene filas de datos');
    }

    if (rows.length > MAX_IMPORT_ROWS) {
      throw new ValidationError(`El archivo excede el límite operativo de ${MAX_IMPORT_ROWS} filas`);
    }

    if (input.kind === 'ROSTER') {
      return this.previewRosterImport(actorId, schoolId, {
        fileName: input.fileName,
        fileFingerprint,
        headers: parsed.headers,
        rows,
        academicYearId: input.academicYearId,
        effectiveDate: input.effectiveDate,
        columnMapping: input.columnMapping,
      }, correlationId);
    }

    // 3. Validación de encabezados obligatorios para compatibilidad STUDENTS
    const headers = parsed.headers.map((h) => h.trim().toLowerCase());
    if (input.kind === 'STUDENTS') {
      const required = ['student_code', 'given_names', 'family_names'];
      const missing = required.filter((r) => !headers.includes(r));
      if (missing.length > 0) {
        throw new ValidationError(`Encabezados incompatibles en la plantilla de importación: faltan [${missing.join(', ')}]`);
      }
    } else {
      throw new ValidationError(`Tipo de importación '${input.kind}' no soportado en esta fase`);
    }

    // 4. Validación fila por fila y contra base de datos (STUDENTS)
    const processedRows: ImportRow[] = [];
    const seenCodesInFile = new Set<string>();

    let createdCount = 0;
    let updatedCount = 0;
    let rejectedCount = 0;

    for (let i = 0; i < rows.length; i++) {
      const rawRow = rows[i];
      const rowIndex = i + 1;
      const code = (rawRow['student_code'] || '').trim();
      const givenNames = (rawRow['given_names'] || '').trim();
      const familyNames = (rawRow['family_names'] || '').trim();

      if (!code || code.length < 3 || code.length > 50 || !/^[A-Za-z0-9\-_]+$/.test(code)) {
        processedRows.push({
          rowIndex,
          rowKey: this.safeRowKey(code, rowIndex),
          rawData: rawRow,
          action: 'REJECT',
          validationError: 'Código de estudiante inválido (debe tener entre 3 y 50 caracteres alfanuméricos)',
        });
        rejectedCount++;
        continue;
      }

      if (seenCodesInFile.has(code)) {
        processedRows.push({
          rowIndex,
          rowKey: code,
          rawData: rawRow,
          action: 'REJECT',
          validationError: `Código de estudiante '${code}' duplicado dentro del mismo archivo`,
        });
        rejectedCount++;
        continue;
      }
      seenCodesInFile.add(code);

      if (!givenNames || !familyNames) {
        processedRows.push({
          rowIndex,
          rowKey: code,
          rawData: rawRow,
          action: 'REJECT',
          validationError: 'Nombres y apellidos son campos obligatorios',
        });
        rejectedCount++;
        continue;
      }

      const existingRes = await this.pool.query(
        `SELECT id, version, given_names, family_names FROM app.students WHERE school_id = $1 AND code = $2`,
        [schoolId, code]
      );

      if (existingRes.rows.length > 0) {
        const existing = existingRes.rows[0];
        processedRows.push({
          rowIndex,
          rowKey: code,
          rawData: rawRow,
          action: 'UPDATE',
          details: {
            existingStudentId: existing.id,
            existingVersion: existing.version,
          },
        });
        updatedCount++;
      } else {
        processedRows.push({
          rowIndex,
          rowKey: code,
          rawData: rawRow,
          action: 'CREATE',
        });
        createdCount++;
      }
    }

    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');

      const jobInsert = await client.query(
        `INSERT INTO app.import_jobs (
           school_id, kind, file_name, file_fingerprint, total_rows, created_rows, updated_rows, rejected_rows, status, created_by
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'PREVIEWED', $9)
         RETURNING id, school_id, kind, file_name, file_fingerprint, total_rows, created_rows, updated_rows, rejected_rows, status, created_at`,
        [
          schoolId,
          input.kind,
          input.fileName,
          fileFingerprint,
          rows.length,
          createdCount,
          updatedCount,
          rejectedCount,
          actorId,
        ]
      );
      const jobRow = jobInsert.rows[0];

      for (const pr of processedRows) {
        await client.query(
          `INSERT INTO app.import_rows (
             job_id, row_index, row_key, raw_data, action, validation_error, details
           ) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
          [
            jobRow.id,
            pr.rowIndex,
            pr.rowKey,
            JSON.stringify(pr.rawData),
            pr.action,
            pr.validationError || null,
            JSON.stringify(pr.details || {}),
          ]
        );
      }

      await client.query(
        `INSERT INTO app.audit_events (
           school_id, actor_id, action, object_type, object_id, correlation_id, reason, details
         ) VALUES ($1, $2, 'IMPORT_PREVIEWED', 'IMPORT_JOB', $3, $4, 'Generación de vista previa de importación', $5)`,
        [
          schoolId,
          actorId,
          jobRow.id,
          correlationId || randomUUID(),
          JSON.stringify({
            kind: input.kind,
            fileName: input.fileName,
            totalRows: rows.length,
            createdCount,
            updatedCount,
            rejectedCount,
          }),
        ]
      );

      await client.query('COMMIT');

      return {
        id: jobRow.id,
        schoolId: jobRow.school_id,
        kind: jobRow.kind as ImportKind,
        fileName: jobRow.file_name,
        fileFingerprint: jobRow.file_fingerprint,
        totalRows: Number(jobRow.total_rows),
        createdRows: Number(jobRow.created_rows),
        updatedRows: Number(jobRow.updated_rows),
        rejectedRows: Number(jobRow.rejected_rows),
        status: jobRow.status,
        createdAt: new Date(jobRow.created_at).toISOString(),
        rows: processedRows,
      };
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  /**
   * Vista previa integrada del padrón de asistencia por año y sección (DEC-19 / RF-STU-04 / T-STU-04).
   */
  private async previewRosterImport(
    actorId: string,
    schoolId: string,
    params: {
      fileName: string;
      fileFingerprint: string;
      headers: string[];
      rows: Record<string, string>[];
      academicYearId?: string;
      effectiveDate?: string;
      columnMapping?: RosterColumnMapping;
    },
    correlationId?: string
  ): Promise<ImportJobPreview> {
    if (!params.academicYearId) {
      throw new ValidationError('Debe seleccionar el año lectivo destino para importar el padrón');
    }

    const yearRes = await this.pool.query(
      `SELECT id, name, status, start_date, end_date
       FROM app.academic_years
       WHERE school_id = $1 AND id = $2`,
      [schoolId, params.academicYearId]
    );
    if (yearRes.rows.length === 0) {
      throw new NotFoundError('Año lectivo no encontrado en la institución');
    }
    const yearRow = yearRes.rows[0];
    if (String(yearRow.status) === 'CLOSED') {
      throw new ConflictError('No se puede importar el padrón en un año lectivo cerrado');
    }

    const yearStart = this.formatSqlDate(yearRow.start_date)!;
    const yearEnd = this.formatSqlDate(yearRow.end_date)!;
    const effectiveDate = params.effectiveDate || yearStart;
    const dateBasis = params.effectiveDate ? 'EXPLICIT' : 'YEAR_START';
    if (!this.isValidCalendarDate(effectiveDate)) {
      throw new ValidationError('La fecha de vigencia debe ser una fecha válida en formato YYYY-MM-DD');
    }
    if (effectiveDate < yearStart || effectiveDate > yearEnd) {
      throw new ValidationError(`La fecha de vigencia (${effectiveDate}) debe estar dentro del año lectivo (${yearStart} a ${yearEnd})`);
    }

    // Resolver mapa de columnas (explícito o encabezados canónicos por defecto)
    const headerByLower = new Map<string, string>();
    for (const h of params.headers) {
      headerByLower.set(h.trim().toLowerCase(), h);
    }

    const resolvedMapping: RosterColumnMapping = {};
    const allFields: RosterCanonicalField[] = [
      'student_code', 'given_names', 'family_names', 'level', 'grade', 'section',
      'document_type', 'document_number', 'shift', 'academic_year',
    ];
    for (const field of allFields) {
      const requested = params.columnMapping?.[field]?.trim();
      if (requested) {
        const match = headerByLower.get(requested.toLowerCase());
        if (!match) {
          throw new ValidationError(`La columna mapeada '${requested}' para '${field}' no existe en el archivo`);
        }
        resolvedMapping[field] = match;
      } else {
        const fallback = headerByLower.get(field);
        if (fallback) resolvedMapping[field] = fallback;
      }
    }

    const requiredFields: RosterCanonicalField[] = [
      'student_code', 'given_names', 'family_names', 'level', 'grade', 'section',
    ];
    const missingFields = requiredFields.filter((f) => !resolvedMapping[f]);
    if (missingFields.length > 0) {
      throw new ValidationError(`Encabezados incompatibles en el padrón: faltan mapear [${missingFields.join(', ')}]`);
    }

    // Precargar catálogo estructural activo del colegio (niveles, turnos, grados y secciones del año lectivo)
    const [levelsRes, shiftsRes, gradesRes, secRes] = await Promise.all([
      this.pool.query(
        `SELECT id AS level_id, code AS level_code, name AS level_name
         FROM app.levels
         WHERE school_id = $1 AND active = TRUE
         ORDER BY name ASC`,
        [schoolId]
      ),
      this.pool.query(
        `SELECT id AS shift_id, level_id, code AS shift_code, name AS shift_name
         FROM app.shifts
         WHERE school_id = $1 AND active = TRUE
         ORDER BY name ASC`,
        [schoolId]
      ),
      this.pool.query(
        `SELECT id AS grade_id, level_id, code AS grade_code, name AS grade_name, active
         FROM app.grades
         WHERE school_id = $1
         ORDER BY name ASC`,
        [schoolId]
      ),
      this.pool.query(
        `SELECT sec.id AS section_id, sec.code AS section_code, sec.name AS section_name,
                g.id AS grade_id, g.code AS grade_code, g.name AS grade_name,
                l.id AS level_id, l.code AS level_code, l.name AS level_name,
                sh.id AS shift_id, sh.code AS shift_code, sh.name AS shift_name
         FROM app.sections sec
         JOIN app.grades g ON g.id = sec.grade_id AND g.school_id = sec.school_id AND g.active = TRUE
         JOIN app.levels l ON l.id = g.level_id AND l.school_id = sec.school_id AND l.active = TRUE
         JOIN app.shifts sh ON sh.id = sec.shift_id AND sh.school_id = sec.school_id AND sh.active = TRUE
         WHERE sec.school_id = $1 AND sec.academic_year_id = $2 AND sec.active = TRUE
         ORDER BY l.name ASC, g.name ASC, sec.name ASC, sh.name ASC`,
        [schoolId, params.academicYearId]
      ),
    ]);

    const catalogLevels = levelsRes.rows.map((r) => ({
      levelId: String(r.level_id),
      levelCode: String(r.level_code),
      levelName: String(r.level_name),
    }));

    const catalogShifts = shiftsRes.rows.map((r) => ({
      shiftId: String(r.shift_id),
      levelId: String(r.level_id),
      shiftCode: String(r.shift_code),
      shiftName: String(r.shift_name),
    }));

    const catalogGrades = gradesRes.rows.map((r) => ({
      gradeId: String(r.grade_id),
      levelId: String(r.level_id),
      gradeCode: String(r.grade_code),
      gradeName: String(r.grade_name),
      active: Boolean(r.active),
    }));

    // Rastrea secciones nuevas planeadas por (nivel + grado + nombre de sección) para impedir choques de turno en el mismo archivo
    const plannedShiftBySectionName = new Map<string, { shiftId: string; shiftName: string }>();

    type PendingStructureSpec = {
      levelId: string;
      gradeId: string | null;
      gradeCode: string;
      gradeName: string;
      shiftId: string;
      sectionCode: string;
      sectionName: string;
    };

    type ResolvedSectionEntry = {
      sectionId: string;
      sectionCode: string;
      sectionName: string;
      gradeId: string;
      gradeCode: string;
      gradeName: string;
      levelId: string;
      levelCode: string;
      levelName: string;
      shiftId: string;
      shiftCode: string;
      shiftName: string;
      willCreate?: boolean;
      pendingStructure?: PendingStructureSpec;
    };

    const sections: ResolvedSectionEntry[] = secRes.rows.map((r) => ({
      sectionId: String(r.section_id),
      sectionCode: String(r.section_code ?? ''),
      sectionName: String(r.section_name),
      gradeId: String(r.grade_id),
      gradeCode: String(r.grade_code),
      gradeName: String(r.grade_name),
      levelId: String(r.level_id),
      levelCode: String(r.level_code),
      levelName: String(r.level_name),
      shiftId: String(r.shift_id),
      shiftCode: String(r.shift_code),
      shiftName: String(r.shift_name),
      willCreate: false,
    }));

    const matchesShift = (sec: { shiftCode: string; shiftName: string }, shiftVal: string): boolean => {
      return matchCatalogShift(shiftVal, [sec]) !== null;
    };

    const resolveSection = (levelVal: string, gradeVal: string, sectionVal: string, shiftVal: string) => {
      const nl = this.normalizeLookup(levelVal);
      const ng = this.normalizeLookup(gradeVal);
      const ns = this.normalizeLookup(sectionVal);

      // 1. Coincidencia directa o canónica contra secciones ya existentes en el año lectivo
      const matchedLevel = matchCatalogLevel(levelVal, catalogLevels);
      const levelSpec = matchedLevel
        ? parseCanonicalLevel(matchedLevel.levelName) || parseCanonicalLevel(matchedLevel.levelCode)
        : parseCanonicalLevel(levelVal);
      const maxGrade = levelSpec?.maxGrade ?? 6;
      const parsedGrade = parseCanonicalGrade(gradeVal, maxGrade);
      const parsedSection = parsedGrade ? parseCanonicalSection(sectionVal, parsedGrade.gradeNumber) : null;

      const candidates = sections.filter((s) => {
        const levelOk =
          this.normalizeLookup(s.levelCode) === nl ||
          this.normalizeLookup(s.levelName) === nl ||
          (matchedLevel !== null && s.levelId === matchedLevel.levelId);

        if (!levelOk) return false;

        const gradeDirectOk = this.normalizeLookup(s.gradeCode) === ng || this.normalizeLookup(s.gradeName) === ng;
        const existingGradeParsed =
          parseCanonicalGrade(s.gradeCode, maxGrade) || parseCanonicalGrade(s.gradeName, maxGrade);
        const gradeCanonicalOk =
          parsedGrade !== null && existingGradeParsed !== null && existingGradeParsed.gradeNumber === parsedGrade.gradeNumber;

        if (!gradeDirectOk && !gradeCanonicalOk) return false;

        const secDirectOk = this.normalizeLookup(s.sectionCode) === ns || this.normalizeLookup(s.sectionName) === ns;
        const gradeNumForSec = parsedGrade?.gradeNumber ?? existingGradeParsed?.gradeNumber ?? 0;
        const existingSecParsed =
          gradeNumForSec > 0
            ? parseCanonicalSection(s.sectionCode, gradeNumForSec) || parseCanonicalSection(s.sectionName, gradeNumForSec)
            : null;
        const secCanonicalOk =
          parsedSection !== null && existingSecParsed !== null && existingSecParsed.letter === parsedSection.letter;

        return secDirectOk || secCanonicalOk;
      });

      if (candidates.length > 0) {
        if (shiftVal) {
          const byShift = candidates.filter((c) => matchesShift(c, shiftVal));
          if (byShift.length === 0) {
            return { kind: 'SHIFT_MISMATCH' as const, candidate: candidates[0] };
          }
          if (byShift.length > 1) {
            return { kind: 'AMBIGUOUS' as const };
          }
          return { kind: 'FOUND' as const, section: byShift[0] };
        }
        if (candidates.length > 1) {
          return { kind: 'AMBIGUOUS' as const };
        }
        return { kind: 'FOUND' as const, section: candidates[0] };
      }

      // 2. Si no existe aún la sección, validar normalización estricta peruana para creación segura al confirmar
      if (!matchedLevel) {
        return { kind: 'LEVEL_NOT_FOUND' as const };
      }
      if (!parsedGrade) {
        return {
          kind: 'INVALID_GRADE' as const,
          levelName: matchedLevel.levelName,
          maxGrade,
        };
      }
      if (!parsedSection) {
        return {
          kind: 'INVALID_SECTION' as const,
          gradeName: parsedGrade.gradeName,
        };
      }

      const levelShifts = catalogShifts.filter((sh) => sh.levelId === matchedLevel.levelId);
      if (levelShifts.length === 0) {
        return { kind: 'NO_SHIFT_FOR_LEVEL' as const, levelName: matchedLevel.levelName };
      }

      let resolvedShift: typeof levelShifts[number] | null = null;
      if (shiftVal) {
        resolvedShift = matchCatalogShift(shiftVal, levelShifts);
        if (!resolvedShift) {
          return {
            kind: 'SHIFT_NOT_FOUND' as const,
            levelName: matchedLevel.levelName,
            availableShifts: levelShifts.map((s) => s.shiftName).join(', '),
          };
        }
      } else if (levelShifts.length === 1) {
        resolvedShift = levelShifts[0];
      } else {
        return { kind: 'AMBIGUOUS' as const };
      }

      const existingGrade = catalogGrades.find((g) => {
        if (g.levelId !== matchedLevel.levelId) return false;
        if (compactLookupToken(g.gradeCode) === parsedGrade.gradeCode) return true;
        const gp = parseCanonicalGrade(g.gradeCode, maxGrade) || parseCanonicalGrade(g.gradeName, maxGrade);
        return gp?.gradeNumber === parsedGrade.gradeNumber;
      });
      if (existingGrade && !existingGrade.active) {
        return {
          kind: 'GRADE_INACTIVE' as const,
          gradeName: existingGrade.gradeName,
          levelName: matchedLevel.levelName,
        };
      }

      const finalGradeCode = existingGrade?.gradeCode ?? parsedGrade.gradeCode;
      const finalGradeName = existingGrade?.gradeName ?? parsedGrade.gradeName;

      // Impedir planificar la misma sección (nivel + grado + letra) en dos turnos distintos en el mismo archivo
      const nameCollisionKey = `${matchedLevel.levelId}:${finalGradeCode}:${parsedSection.sectionName}`;
      const priorPlannedShift = plannedShiftBySectionName.get(nameCollisionKey);
      if (priorPlannedShift && priorPlannedShift.shiftId !== resolvedShift.shiftId) {
        return {
          kind: 'PLANNED_SHIFT_CONFLICT' as const,
          sectionName: parsedSection.sectionName,
          priorShiftName: priorPlannedShift.shiftName,
          requestedShiftName: resolvedShift.shiftName,
        };
      }
      plannedShiftBySectionName.set(nameCollisionKey, {
        shiftId: resolvedShift.shiftId,
        shiftName: resolvedShift.shiftName,
      });

      const syntheticSectionId = `NEW:${matchedLevel.levelId}:${finalGradeCode}:${parsedSection.letter}:${resolvedShift.shiftId}`;

      const plannedSection: ResolvedSectionEntry = {
        sectionId: syntheticSectionId,
        sectionCode: parsedSection.sectionCode,
        sectionName: parsedSection.sectionName,
        gradeId: existingGrade?.gradeId ?? `NEW_GRADE:${matchedLevel.levelId}:${finalGradeCode}`,
        gradeCode: finalGradeCode,
        gradeName: finalGradeName,
        levelId: matchedLevel.levelId,
        levelCode: matchedLevel.levelCode,
        levelName: matchedLevel.levelName,
        shiftId: resolvedShift.shiftId,
        shiftCode: resolvedShift.shiftCode,
        shiftName: resolvedShift.shiftName,
        willCreate: true,
        pendingStructure: {
          levelId: matchedLevel.levelId,
          gradeId: existingGrade?.gradeId ?? null,
          gradeCode: finalGradeCode,
          gradeName: finalGradeName,
          shiftId: resolvedShift.shiftId,
          sectionCode: parsedSection.sectionCode,
          sectionName: parsedSection.sectionName,
        },
      };

      return { kind: 'FOUND' as const, section: plannedSection };
    };

    const readCell = (rawRow: Record<string, string>, field: RosterCanonicalField): string => {
      const col = resolvedMapping[field];
      return col ? (rawRow[col] || '').trim() : '';
    };

    const processedRows: ImportRow[] = [];
    const seenCodes = new Set<string>();
    const seenDocs = new Set<string>();
    const totalsBySection = new Map<string, RosterSectionTotal>();

    let createdCount = 0;
    let matchedCount = 0;
    let diffCount = 0;
    let rejectedCount = 0;

    const addSectionTotal = (sec: ResolvedSectionEntry, action: 'CREATE' | 'MATCH' | 'DIFF') => {
      let bucket = totalsBySection.get(sec.sectionId);
      if (!bucket) {
        bucket = {
          sectionId: sec.sectionId,
          levelName: sec.levelName,
          gradeName: sec.gradeName,
          sectionName: sec.sectionName,
          shiftName: sec.shiftName,
          total: 0,
          createCount: 0,
          matchCount: 0,
          diffCount: 0,
          ...(sec.willCreate ? { willCreate: true } : {}),
        };
        totalsBySection.set(sec.sectionId, bucket);
      }
      bucket.total++;
      if (action === 'CREATE') bucket.createCount++;
      else if (action === 'MATCH') bucket.matchCount++;
      else bucket.diffCount++;
    };

    for (let i = 0; i < params.rows.length; i++) {
      const rawRow = params.rows[i];
      const rowIndex = i + 1;
      const code = readCell(rawRow, 'student_code');
      const givenNames = readCell(rawRow, 'given_names');
      const familyNames = readCell(rawRow, 'family_names');
      const levelVal = readCell(rawRow, 'level');
      const gradeVal = readCell(rawRow, 'grade');
      const sectionVal = readCell(rawRow, 'section');
      const rawDocType = readCell(rawRow, 'document_type');
      const docType = rawDocType || 'DNI';
      const docNumber = readCell(rawRow, 'document_number') || null;
      const shiftVal = readCell(rawRow, 'shift');
      const yearVal = readCell(rawRow, 'academic_year');

      const canonicalData = {
        student_code: code,
        given_names: givenNames,
        family_names: familyNames,
        level: levelVal,
        grade: gradeVal,
        section: sectionVal,
        document_type: rawDocType || null,
        document_number: docNumber,
        shift: shiftVal || null,
        academic_year: yearVal || null,
      };

      const reject = (message: string, extra?: Record<string, any>) => {
        processedRows.push({
          rowIndex,
          rowKey: this.safeRowKey(code, rowIndex),
          rawData: canonicalData,
          action: 'REJECT',
          validationError: message,
          details: extra || {},
        });
        rejectedCount++;
      };

      if (!code || code.length < 3 || code.length > 50 || !/^[A-Za-z0-9\-_]+$/.test(code)) {
        reject('Código de estudiante inválido (debe tener entre 3 y 50 caracteres alfanuméricos, guiones o guiones bajos)');
        continue;
      }

      if (seenCodes.has(code)) {
        reject(`Código de estudiante '${code}' repetido dentro del mismo archivo`);
        continue;
      }
      seenCodes.add(code);

      if (!givenNames || !familyNames || givenNames.length > 100 || familyNames.length > 100) {
        reject('Nombres y apellidos son obligatorios y no deben exceder 100 caracteres');
        continue;
      }

      if (docType.length > 20 || !/^[A-Za-z0-9\-_. ]+$/.test(docType)) {
        reject('El tipo de documento es inválido o excede 20 caracteres');
        continue;
      }

      if (docNumber) {
        if (docNumber.length > 30) {
          reject('El número de documento no puede exceder 30 caracteres');
          continue;
        }
        const docKey = `${docType.toUpperCase()}:${docNumber.toUpperCase()}`;
        if (seenDocs.has(docKey)) {
          reject(`Documento ${docType} '${docNumber}' repetido dentro del mismo archivo`);
          continue;
        }
        seenDocs.add(docKey);
      }

      if (yearVal) {
        const normYearVal = this.normalizeLookup(yearVal);
        const normYearName = this.normalizeLookup(String(yearRow.name));
        const exactYearToken = /^\d{4}$/.test(yearVal) && new RegExp(`\\b${yearVal}\\b`).test(String(yearRow.name));
        if (normYearVal !== normYearName && !exactYearToken) {
          reject(`El año declarado en la fila ('${yearVal}') no coincide con el año lectivo seleccionado ('${yearRow.name}')`);
          continue;
        }
      }

      if (!levelVal || !gradeVal || !sectionVal) {
        reject('Nivel, grado y sección son obligatorios para ubicar al estudiante en el padrón');
        continue;
      }

      const secMatch = resolveSection(levelVal, gradeVal, sectionVal, shiftVal);
      if (secMatch.kind === 'LEVEL_NOT_FOUND') {
        reject(`El nivel educativo '${levelVal}' no está configurado en el colegio.`);
        continue;
      }
      if (secMatch.kind === 'INVALID_GRADE') {
        reject(`Grado no reconocido para ${secMatch.levelName} ('${gradeVal}'). Usa un grado válido del 1.° al ${secMatch.maxGrade}.°`);
        continue;
      }
      if (secMatch.kind === 'INVALID_SECTION') {
        reject(`Sección inválida para ${secMatch.gradeName} ('${sectionVal}'). Usa una letra única (A–Z) o código coherente con el grado`);
        continue;
      }
      if (secMatch.kind === 'NO_SHIFT_FOR_LEVEL') {
        reject(`El nivel ${secMatch.levelName} no tiene turnos activos en el colegio`);
        continue;
      }
      if (secMatch.kind === 'SHIFT_NOT_FOUND') {
        reject(`El turno '${shiftVal}' no existe para ${secMatch.levelName} (turnos configurados: ${secMatch.availableShifts})`);
        continue;
      }
      if (secMatch.kind === 'GRADE_INACTIVE') {
        reject(`El grado ${secMatch.gradeName} de ${secMatch.levelName} está desactivado`);
        continue;
      }
      if (secMatch.kind === 'PLANNED_SHIFT_CONFLICT') {
        reject(`Conflicto de turno en el archivo: la sección nueva ${secMatch.sectionName} ya fue asignada al turno ${secMatch.priorShiftName} y no puede duplicarse en ${secMatch.requestedShiftName}`);
        continue;
      }
      if (secMatch.kind === 'AMBIGUOUS') {
        reject(`Sección ambigua en '${yearRow.name}': ${levelVal} / ${gradeVal} / ${sectionVal}; indique el turno para desambiguar`);
        continue;
      }
      if (secMatch.kind === 'SHIFT_MISMATCH') {
        reject(`El turno indicado ('${shiftVal}') no coincide con el turno configurado para ${secMatch.candidate.sectionName} (${secMatch.candidate.shiftName})`);
        continue;
      }
      const resolvedSec = secMatch.section;
      const newSectionDetails = resolvedSec.willCreate
        ? { willCreateSection: true, pendingStructure: resolvedSec.pendingStructure }
        : {};

      if (docNumber) {
        const docConflict = await this.pool.query(
          `SELECT code FROM app.students
           WHERE school_id = $1 AND UPPER(document_type) = UPPER($2) AND UPPER(document_number) = UPPER($3) AND code <> $4
           LIMIT 1`,
          [schoolId, docType, docNumber, code]
        );
        if (docConflict.rows.length > 0) {
          reject(`El documento ${docType} '${docNumber}' ya está asignado a otro estudiante ('${docConflict.rows[0].code}')`);
          continue;
        }
      }

      const existingStuRes = await this.pool.query(
        `SELECT id, given_names, family_names, document_type, document_number, status, version
         FROM app.students
         WHERE school_id = $1 AND code = $2`,
        [schoolId, code]
      );

      if (existingStuRes.rows.length === 0) {
        processedRows.push({
          rowIndex,
          rowKey: code,
          rawData: canonicalData,
          action: 'CREATE',
          details: {
            studentAction: 'CREATE',
            enrollmentAction: 'CREATE',
            sectionId: resolvedSec.sectionId,
            sectionName: resolvedSec.sectionName,
            gradeName: resolvedSec.gradeName,
            levelName: resolvedSec.levelName,
            shiftName: resolvedSec.shiftName,
            effectiveDate,
            dateBasis,
            yearStartAtPreview: yearStart,
            ...newSectionDetails,
          },
        });
        createdCount++;
        addSectionTotal(resolvedSec, 'CREATE');
        continue;
      }

      const existingStu = existingStuRes.rows[0];
      if (existingStu.status !== 'ACTIVE') {
        reject(`El estudiante '${code}' está desactivado localmente; gestione su estado desde su ficha en Estudiantes`, {
          existingStudentId: existingStu.id,
          studentStatus: existingStu.status,
        });
        continue;
      }

      const identityChanged =
        existingStu.given_names !== givenNames ||
        existingStu.family_names !== familyNames ||
        (Boolean(rawDocType) && existingStu.document_type !== docType) ||
        (docNumber !== null && existingStu.document_number !== docNumber);

      const enrRes = await this.pool.query(
        `SELECT e.id, e.section_id, e.valid_from, e.valid_to, e.status, e.version, sec.name AS section_name
         FROM app.enrollments e
         JOIN app.sections sec ON sec.id = e.section_id AND sec.school_id = e.school_id
         WHERE e.school_id = $1
           AND e.student_id = $2
           AND e.academic_year_id = $3
           AND e.status = 'ACTIVE'
         ORDER BY e.valid_from DESC
         LIMIT 1`,
        [schoolId, existingStu.id, params.academicYearId]
      );

      if (enrRes.rows.length === 0) {
        processedRows.push({
          rowIndex,
          rowKey: code,
          rawData: canonicalData,
          action: 'CREATE',
          details: {
            studentAction: identityChanged ? 'UPDATE' : 'MATCH',
            enrollmentAction: 'CREATE',
            existingStudentId: existingStu.id,
            existingVersion: Number(existingStu.version),
            sectionId: resolvedSec.sectionId,
            sectionName: resolvedSec.sectionName,
            gradeName: resolvedSec.gradeName,
            levelName: resolvedSec.levelName,
            shiftName: resolvedSec.shiftName,
            effectiveDate,
            dateBasis,
            yearStartAtPreview: yearStart,
            ...newSectionDetails,
          },
        });
        createdCount++;
        addSectionTotal(resolvedSec, 'CREATE');
        continue;
      }

      const existingEnr = enrRes.rows[0];
      if (existingEnr.section_id === resolvedSec.sectionId) {
        if (!identityChanged) {
          processedRows.push({
            rowIndex,
            rowKey: code,
            rawData: canonicalData,
            action: 'MATCH',
            details: {
              studentAction: 'MATCH',
              enrollmentAction: 'MATCH',
              existingStudentId: existingStu.id,
              existingVersion: Number(existingStu.version),
              existingEnrollmentId: existingEnr.id,
              existingEnrollmentVersion: Number(existingEnr.version),
              sectionId: resolvedSec.sectionId,
              sectionName: resolvedSec.sectionName,
              gradeName: resolvedSec.gradeName,
              levelName: resolvedSec.levelName,
              shiftName: resolvedSec.shiftName,
            },
          });
          matchedCount++;
          addSectionTotal(resolvedSec, 'MATCH');
        } else {
          processedRows.push({
            rowIndex,
            rowKey: code,
            rawData: canonicalData,
            action: 'DIFF',
            details: {
              changeKind: 'IDENTITY_UPDATE',
              studentAction: 'UPDATE',
              enrollmentAction: 'MATCH',
              existingStudentId: existingStu.id,
              existingVersion: Number(existingStu.version),
              existingEnrollmentId: existingEnr.id,
              existingEnrollmentVersion: Number(existingEnr.version),
              sectionId: resolvedSec.sectionId,
              sectionName: resolvedSec.sectionName,
              gradeName: resolvedSec.gradeName,
              levelName: resolvedSec.levelName,
              shiftName: resolvedSec.shiftName,
            },
          });
          diffCount++;
          addSectionTotal(resolvedSec, 'DIFF');
        }
        continue;
      }

      // Diferencia de sección detectada: validar vigencia y protección de padrones fijados
      const existingValidFrom = this.formatSqlDate(existingEnr.valid_from)!;
      if (effectiveDate <= existingValidFrom) {
        reject(
          `Diferencia de sección (${existingEnr.section_name} → ${resolvedSec.sectionName}) requiere una fecha de vigencia posterior al ${existingValidFrom}`,
          {
            previousSectionId: existingEnr.section_id,
            previousSectionName: existingEnr.section_name,
            sectionId: resolvedSec.sectionId,
            sectionName: resolvedSec.sectionName,
          }
        );
        continue;
      }

      const fixedRes = await this.pool.query(
        `SELECT MAX(day_hit) AS latest_day FROM (
           SELECT gd.school_day AS day_hit
           FROM app.gate_expected ge
           JOIN app.gate_days gd ON gd.id = ge.gate_day_id AND gd.school_id = ge.school_id
           WHERE ge.school_id = $1 AND ge.student_id = $2 AND gd.school_day >= $3::date AND gd.school_day <= $4::date
           UNION ALL
           SELECT cs.school_day AS day_hit
           FROM app.class_roster cr
           JOIN app.class_sessions cs ON cs.id = cr.session_id AND cs.school_id = cr.school_id
           WHERE cr.school_id = $1 AND cr.student_id = $2 AND cs.school_day >= $3::date AND cs.school_day <= $4::date
         ) hits`,
        [schoolId, existingStu.id, effectiveDate, yearEnd]
      );

      if (fixedRes.rows[0]?.latest_day) {
        const hitDay = this.formatSqlDate(fixedRes.rows[0].latest_day);
        reject(
          `Ya existe un padrón fijado el ${hitDay} para '${code}'; seleccione una fecha de vigencia posterior o tramite una enmienda auditada`,
          {
            previousSectionId: existingEnr.section_id,
            previousSectionName: existingEnr.section_name,
            sectionId: resolvedSec.sectionId,
            sectionName: resolvedSec.sectionName,
          }
        );
        continue;
      }

      processedRows.push({
        rowIndex,
        rowKey: code,
        rawData: canonicalData,
        action: 'DIFF',
        details: {
          changeKind: identityChanged ? 'BOTH' : 'SECTION_DIFF',
          studentAction: identityChanged ? 'UPDATE' : 'MATCH',
          enrollmentAction: 'CHANGE',
          existingStudentId: existingStu.id,
          existingVersion: Number(existingStu.version),
          existingEnrollmentId: existingEnr.id,
          existingEnrollmentVersion: Number(existingEnr.version),
          previousSectionId: existingEnr.section_id,
          previousSectionName: existingEnr.section_name,
          sectionId: resolvedSec.sectionId,
          sectionName: resolvedSec.sectionName,
          gradeName: resolvedSec.gradeName,
          levelName: resolvedSec.levelName,
          shiftName: resolvedSec.shiftName,
          effectiveDate,
          ...newSectionDetails,
        },
      });
      diffCount++;
      addSectionTotal(resolvedSec, 'DIFF');
    }

    const sectionTotals = [...totalsBySection.values()].sort((a, b) =>
      `${a.levelName}|${a.gradeName}|${a.sectionName}`.localeCompare(`${b.levelName}|${b.gradeName}|${b.sectionName}`, 'es')
    );

    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');

      const jobInsert = await client.query(
        `INSERT INTO app.import_jobs (
           school_id, kind, file_name, file_fingerprint, academic_year_id, effective_date, column_mapping,
           total_rows, created_rows, matched_rows, diff_rows, updated_rows, rejected_rows, section_totals, status, created_by
         ) VALUES ($1, 'ROSTER', $2, $3, $4, $5, $6, $7, $8, $9, $10, $10, $11, $12, 'PREVIEWED', $13)
         RETURNING id, school_id, kind, file_name, file_fingerprint, academic_year_id, effective_date, column_mapping,
                   total_rows, created_rows, matched_rows, diff_rows, updated_rows, rejected_rows, section_totals, status, created_at`,
        [
          schoolId,
          params.fileName,
          params.fileFingerprint,
          params.academicYearId,
          effectiveDate,
          JSON.stringify(resolvedMapping),
          params.rows.length,
          createdCount,
          matchedCount,
          diffCount,
          rejectedCount,
          JSON.stringify(sectionTotals),
          actorId,
        ]
      );
      const jobRow = jobInsert.rows[0];

      for (const pr of processedRows) {
        await client.query(
          `INSERT INTO app.import_rows (
             job_id, row_index, row_key, raw_data, action, validation_error, details
           ) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
          [
            jobRow.id,
            pr.rowIndex,
            pr.rowKey,
            JSON.stringify(pr.rawData),
            pr.action,
            pr.validationError || null,
            JSON.stringify(pr.details || {}),
          ]
        );
      }

      await client.query(
        `INSERT INTO app.audit_events (
           school_id, actor_id, action, object_type, object_id, correlation_id, reason, details
         ) VALUES ($1, $2, 'IMPORT_PREVIEWED', 'IMPORT_JOB', $3, $4, 'Vista previa de padrón de asistencia (DEC-19)', $5)`,
        [
          schoolId,
          actorId,
          jobRow.id,
          correlationId || randomUUID(),
          JSON.stringify({
            kind: 'ROSTER',
            academicYearId: params.academicYearId,
            effectiveDate,
            fileName: params.fileName,
            totalRows: params.rows.length,
            createdCount,
            matchedCount,
            diffCount,
            rejectedCount,
          }),
        ]
      );

      await client.query('COMMIT');

      return {
        id: jobRow.id,
        schoolId: jobRow.school_id,
        kind: 'ROSTER',
        fileName: jobRow.file_name,
        fileFingerprint: jobRow.file_fingerprint,
        academicYearId: jobRow.academic_year_id,
        effectiveDate: this.formatSqlDate(jobRow.effective_date),
        columnMapping: jobRow.column_mapping || {},
        totalRows: Number(jobRow.total_rows),
        createdRows: Number(jobRow.created_rows),
        matchedRows: Number(jobRow.matched_rows),
        diffRows: Number(jobRow.diff_rows),
        updatedRows: Number(jobRow.updated_rows),
        rejectedRows: Number(jobRow.rejected_rows),
        sectionTotals,
        status: jobRow.status,
        createdAt: new Date(jobRow.created_at).toISOString(),
        rows: processedRows,
      };
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  /**
   * Obtiene el reporte y estado de una importación por su ID (RF-STU-04, T-STU-04).
   */
  async getImport(actorId: string, schoolId: string, jobId: string): Promise<ImportJobPreview> {
    await this.assertAdmin(actorId, schoolId);

    const jobRes = await this.pool.query(
      `SELECT id, school_id, kind, file_name, file_fingerprint, academic_year_id, effective_date, column_mapping,
              total_rows, created_rows, matched_rows, diff_rows, updated_rows, rejected_rows, section_totals,
              status, created_at, committed_at
       FROM app.import_jobs
       WHERE school_id = $1 AND id = $2`,
      [schoolId, jobId]
    );

    if (jobRes.rows.length === 0) {
      throw new NotFoundError('Trabajo de importación no encontrado en la institución');
    }

    const jobRow = jobRes.rows[0];

    const rowsRes = await this.pool.query(
      `SELECT id, row_index, row_key, raw_data, action, validation_error, details
       FROM app.import_rows
       WHERE job_id = $1
       ORDER BY row_index ASC`,
      [jobId]
    );

    const rows: ImportRow[] = rowsRes.rows.map((r) => ({
      id: r.id,
      rowIndex: Number(r.row_index),
      rowKey: r.row_key,
      rawData: r.raw_data,
      action: r.action as ImportRowAction,
      validationError: r.validation_error,
      details: r.details,
    }));

    return {
      id: jobRow.id,
      schoolId: jobRow.school_id,
      kind: jobRow.kind as ImportKind,
      fileName: jobRow.file_name,
      fileFingerprint: jobRow.file_fingerprint,
      academicYearId: jobRow.academic_year_id || null,
      effectiveDate: this.formatSqlDate(jobRow.effective_date),
      columnMapping: jobRow.column_mapping || {},
      totalRows: Number(jobRow.total_rows),
      createdRows: Number(jobRow.created_rows),
      matchedRows: Number(jobRow.matched_rows ?? 0),
      diffRows: Number(jobRow.diff_rows ?? 0),
      updatedRows: Number(jobRow.updated_rows),
      rejectedRows: Number(jobRow.rejected_rows),
      sectionTotals: Array.isArray(jobRow.section_totals) ? jobRow.section_totals : [],
      status: jobRow.status,
      createdAt: new Date(jobRow.created_at).toISOString(),
      committedAt: jobRow.committed_at ? new Date(jobRow.committed_at).toISOString() : null,
      rows,
    };
  }

  /**
   * Confirma y aplica de forma atómica e idempotente la importación masiva (RF-STU-05, DEC-19, T-STU-05).
   */
  async commitImport(
    actorId: string,
    schoolId: string,
    input: CommitImportInput,
    correlationId?: string
  ): Promise<CommitImportResult> {
    await this.assertAdmin(actorId, schoolId);

    if (Array.isArray(input.selectedRowKeys) && input.selectedRowKeys.length === 0) {
      throw new ValidationError('Seleccione al menos una fila válida para confirmar la importación');
    }

    const selectedSet = input.selectedRowKeys && input.selectedRowKeys.length > 0
      ? new Set(input.selectedRowKeys)
      : null;

    const previousDay = (dateStr: string): string => {
      const [y, m, d] = dateStr.split('-').map(Number);
      const dt = new Date(Date.UTC(y, m - 1, d - 1));
      return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`;
    };

    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');

      // Revalidar rol ADMIN vigente dentro de la transacción
      const today = this.clock.todaySchoolDay();
      const authRes = await client.query(
        `SELECT 1 FROM app.account_roles
         WHERE account_id = $1 AND school_id = $2 AND role = 'ADMIN'
           AND valid_from <= $3::date AND (valid_to IS NULL OR valid_to >= $3::date)
         LIMIT 1`,
        [actorId, schoolId, today]
      );
      if (authRes.rows.length === 0) {
        throw new ForbiddenError('Operación de importación reservada exclusivamente al rol ADMIN vigente');
      }

      // Roster commits take the school lock before any job, row or student locks.
      const kind = await client.query(`SELECT kind FROM app.import_jobs WHERE id=$1 AND school_id=$2`, [input.jobId, schoolId]);
      if (kind.rows[0]?.kind === 'ROSTER') {
        await client.query(`SELECT pg_advisory_xact_lock(hashtextextended($1,0))`, [`structure:${schoolId}`]);
      }

      // 1. Bloquear el job (FOR UPDATE) para garantizar idempotencia estricta ante concurrencia
      const jobRes = await client.query(
        `SELECT id, school_id, kind, file_name, file_fingerprint, academic_year_id, effective_date,
                total_rows, created_rows, matched_rows, diff_rows, updated_rows, rejected_rows,
                status, created_at, committed_at, commit_summary
         FROM app.import_jobs
         WHERE school_id = $1 AND id = $2
         FOR UPDATE`,
        [schoolId, input.jobId]
      );

      if (jobRes.rows.length === 0) {
        throw new NotFoundError('Trabajo de importación no encontrado en la institución');
      }

      const job = jobRes.rows[0];

      if (job.status === 'CANCELLED') {
        throw new ValidationError('El trabajo de importación fue cancelado y no puede ser confirmado');
      }

      // 2. IDEMPOTENCIA: Si ya está COMMITTED, verificar compatibilidad de selección y devolver el resumen guardado
      if (job.status === 'COMMITTED') {
        if (job.commit_summary && Object.keys(job.commit_summary).length > 0) {
          const stored = job.commit_summary as CommitImportResult;
          const requestedKeys = selectedSet ? [...selectedSet].sort() : null;
          const storedKeys = Array.isArray(stored.selectedRowKeys) ? [...stored.selectedRowKeys].sort() : null;
          if (JSON.stringify(requestedKeys) !== JSON.stringify(storedKeys)) {
            throw new ConflictError(
              'El lote de importación ya fue confirmado previamente con una selección de filas distinta'
            );
          }
          await client.query('COMMIT');
          return stored;
        }
        throw new ConflictError('El trabajo de importación ya fue confirmado previamente');
      }

      if (job.kind !== 'STUDENTS' && job.kind !== 'ROSTER') {
        throw new ValidationError(`Tipo de importación '${job.kind}' no soportado para confirmación`);
      }

      // 3. Obtener y bloquear filas del job ordenadas por índice
      const rowsRes = await client.query(
        `SELECT id, row_index, row_key, raw_data, action, validation_error, details
         FROM app.import_rows
         WHERE job_id = $1
         ORDER BY row_index ASC
         FOR UPDATE`,
        [input.jobId]
      );

      const rows = rowsRes.rows;
      const validRowKeys = new Set(rows.filter((r) => r.action !== 'REJECT').map((r) => String(r.row_key)));
      if (validRowKeys.size === 0) {
        throw new ValidationError('No existen filas válidas para confirmar en este lote de importación');
      }
      if (selectedSet) {
        for (const key of selectedSet) {
          if (!validRowKeys.has(key)) {
            throw new ValidationError(
              `La selección explícita incluye una fila desconocida o rechazada ('${key}') que no puede confirmarse`
            );
          }
        }
      }

      // Bloqueo preventivo en orden determinista por código de estudiante (previene deadlocks)
      const lockCodes = [...new Set(
        rows
          .filter((r) => r.action !== 'REJECT' && (!selectedSet || selectedSet.has(r.row_key)))
          .map((r) => String((r.raw_data?.student_code || r.row_key || '')).trim())
          .filter(Boolean)
      )].sort();

      for (const lockCode of lockCodes) {
        await client.query(`SELECT pg_advisory_xact_lock(hashtextextended($1 || ':' || $2, 0))`, [schoolId, lockCode]);
      }

      let rosterYearEnd: string | null = null;
      let rosterDefaultEffectiveDate: string | null = null;
      const validSectionIds = new Set<string>();
      const plannedSectionResolution = new Map<string, string>();
      let createdSectionsCount = 0;

      if (job.kind === 'ROSTER') {
        if (!job.academic_year_id) {
          throw new ValidationError('El trabajo de importación de padrón carece de año lectivo asociado');
        }
        const yearRes = await client.query(
          `SELECT id, start_date, end_date, status
           FROM app.academic_years
           WHERE school_id = $1 AND id = $2
           FOR SHARE`,
          [schoolId, job.academic_year_id]
        );
        if (yearRes.rows.length === 0) {
          throw new NotFoundError('Año lectivo asociado a la importación no encontrado');
        }
        if (String(yearRes.rows[0].status) === 'CLOSED') {
          throw new ConflictError('No se puede confirmar la importación porque el año lectivo fue cerrado desde la vista previa');
        }
        const currentStart = this.formatSqlDate(yearRes.rows[0].start_date)!;
        if (rows.some(row => row.action !== 'REJECT' && (!selectedSet || selectedSet.has(row.row_key)) &&
            row.details?.dateBasis === 'YEAR_START' && row.details?.yearStartAtPreview !== currentStart)) {
          throw new ConflictError(
            'Cambió el inicio del año escolar. Genera una nueva vista previa del padrón antes de confirmar.',
            'ROSTER_YEAR_CHANGED',
          );
        }
        rosterYearEnd = this.formatSqlDate(yearRes.rows[0].end_date)!;
        rosterDefaultEffectiveDate = this.formatSqlDate(job.effective_date) || this.formatSqlDate(yearRes.rows[0].start_date)!;

        const secsRes = await client.query(
          `SELECT id FROM app.sections WHERE school_id = $1 AND academic_year_id = $2`,
          [schoolId, job.academic_year_id]
        );
        for (const s of secsRes.rows) {
          validSectionIds.add(String(s.id));
        }
      }

      const ensurePlannedSection = async (
        syntheticKey: string,
        pending: {
          levelId: string;
          gradeId?: string | null;
          gradeCode: string;
          gradeName: string;
          shiftId: string;
          sectionCode: string;
          sectionName: string;
        }
      ): Promise<string> => {
        const cached = plannedSectionResolution.get(syntheticKey);
        if (cached) return cached;

        // Revalidar nivel y turno activos dentro de la institución (defensa contra desactivación o mutación entre preview y commit)
        const shiftCheck = await client.query(
          `SELECT sh.id, l.id AS level_id
           FROM app.shifts sh
           JOIN app.levels l ON l.id = sh.level_id AND l.school_id = sh.school_id
           WHERE sh.school_id = $1 AND sh.id = $2 AND l.id = $3 AND sh.active = TRUE AND l.active = TRUE
           FOR SHARE`,
          [schoolId, pending.shiftId, pending.levelId]
        );
        if (shiftCheck.rows.length === 0) {
          throw new ConflictError(
            'El nivel o turno asociado a una sección nueva está desactivado o cambió desde la vista previa; genere una nueva vista previa'
          );
        }

        // 1. Resolver o crear el grado de forma idempotente (verificando active = TRUE)
        let gradeId: string | null = null;
        if (pending.gradeId) {
          const gCheck = await client.query(
            `SELECT id, active FROM app.grades WHERE school_id = $1 AND id = $2 AND level_id = $3`,
            [schoolId, pending.gradeId, pending.levelId]
          );
          if (gCheck.rows.length > 0) {
            if (!gCheck.rows[0].active) {
              throw new ConflictError(
                `El grado '${pending.gradeName}' fue desactivado desde la vista previa; genere una nueva vista previa`
              );
            }
            gradeId = String(gCheck.rows[0].id);
          }
        }
        if (!gradeId) {
          const existingGrades = await client.query(
            `SELECT id, code, name, active FROM app.grades WHERE school_id = $1 AND level_id = $2`,
            [schoolId, pending.levelId]
          );
          const targetGradeNum = parseCanonicalGrade(pending.gradeCode, 6)?.gradeNumber ?? null;
          const foundGrade = existingGrades.rows.find((g) => {
            if (compactLookupToken(String(g.code)) === compactLookupToken(pending.gradeCode)) return true;
            if (compactLookupToken(String(g.name)) === compactLookupToken(pending.gradeName)) return true;
            if (targetGradeNum !== null) {
              const gp = parseCanonicalGrade(String(g.code), 6) || parseCanonicalGrade(String(g.name), 6);
              if (gp?.gradeNumber === targetGradeNum) return true;
            }
            return false;
          });
          if (foundGrade) {
            if (!foundGrade.active) {
              throw new ConflictError(
                `El grado '${pending.gradeName}' está desactivado`
              );
            }
            gradeId = String(foundGrade.id);
          } else {
            const insGrade = await client.query(
              `INSERT INTO app.grades (school_id, level_id, code, name, version)
               VALUES ($1, $2, $3, $4, 1)
               ON CONFLICT (level_id, code) DO NOTHING
               RETURNING id`,
              [schoolId, pending.levelId, pending.gradeCode, pending.gradeName]
            );
            if (insGrade.rows.length > 0) {
              gradeId = String(insGrade.rows[0].id);
            } else {
              const reselectGrade = await client.query(
                `SELECT id, active FROM app.grades WHERE school_id = $1 AND level_id = $2 AND code = $3`,
                [schoolId, pending.levelId, pending.gradeCode]
              );
              if (!reselectGrade.rows[0]?.active) {
                throw new ConflictError(
                  `El grado '${pending.gradeName}' está desactivado`
                );
              }
              gradeId = String(reselectGrade.rows[0].id);
            }
          }
        }

        // 2. Resolver o crear la sección anual de forma idempotente (verificando shift_id y active = TRUE)
        const existingSecs = await client.query(
          `SELECT id, name, code, shift_id, active FROM app.sections
           WHERE school_id = $1 AND academic_year_id = $2 AND grade_id = $3`,
          [schoolId, job.academic_year_id, gradeId]
        );
        const foundSec = existingSecs.rows.find(
          (s) =>
            compactLookupToken(String(s.name)) === compactLookupToken(pending.sectionName) ||
            (s.code && compactLookupToken(String(s.code)) === compactLookupToken(pending.sectionCode))
        );
        let sectionId: string;
        if (foundSec) {
          if (!foundSec.active) {
            throw new ConflictError(
              `La sección '${pending.sectionName}' está desactivada en el año lectivo; genere una nueva vista previa`
            );
          }
          if (String(foundSec.shift_id) !== pending.shiftId) {
            throw new ConflictError(
              `Conflicto de turno: la sección '${pending.sectionName}' ya existe asignada a otro turno en este año lectivo`
            );
          }
          sectionId = String(foundSec.id);
        } else {
          const insSec = await client.query(
            `INSERT INTO app.sections (school_id, academic_year_id, grade_id, shift_id, name, code, active, version)
             VALUES ($1, $2, $3, $4, $5, $6, TRUE, 1)
             ON CONFLICT (academic_year_id, grade_id, name) DO NOTHING
             RETURNING id`,
            [schoolId, job.academic_year_id, gradeId, pending.shiftId, pending.sectionName, pending.sectionCode]
          );
          if (insSec.rows.length > 0) {
            sectionId = String(insSec.rows[0].id);
            createdSectionsCount++;
          } else {
            const reselectSec = await client.query(
              `SELECT id, shift_id, active FROM app.sections
               WHERE school_id = $1 AND academic_year_id = $2 AND grade_id = $3 AND name = $4`,
              [schoolId, job.academic_year_id, gradeId, pending.sectionName]
            );
            const rSec = reselectSec.rows[0];
            if (!rSec || !rSec.active) {
              throw new ConflictError(
                `La sección '${pending.sectionName}' está desactivada o no disponible`
              );
            }
            if (String(rSec.shift_id) !== pending.shiftId) {
              throw new ConflictError(
                `Conflicto de turno: la sección '${pending.sectionName}' ya fue creada en otro turno`
              );
            }
            sectionId = String(rSec.id);
          }
        }

        plannedSectionResolution.set(syntheticKey, sectionId);
        validSectionIds.add(sectionId);
        return sectionId;
      };

      const assertUniqueDoc = async (docType: string, docNumber: string | null, code: string) => {
        if (!docNumber) return;
        const docConflict = await client.query(
          `SELECT code FROM app.students
           WHERE school_id = $1 AND UPPER(document_type) = UPPER($2) AND UPPER(document_number) = UPPER($3) AND code <> $4
           LIMIT 1`,
          [schoolId, docType, docNumber, code]
        );
        if (docConflict.rows.length > 0) {
          throw new ConflictError(
            `Conflicto de documento: ${docType} '${docNumber}' ya está asignado al estudiante '${docConflict.rows[0].code}'`
          );
        }
      };

      const processedRows: CommitImportRowResult[] = [];
      let createdCount = 0;
      let matchedCount = 0;
      let updatedCount = 0;
      let skippedCount = 0;
      let rejectedCount = 0;

      for (const row of rows) {
        const rowIndex = Number(row.row_index);
        const rowKey = row.row_key;
        const action = row.action as ImportRowAction;
        const rawData = row.raw_data || {};
        const details = row.details || {};

        // Si la fila fue rechazada en el preview, permanece rechazada y no se aplica
        if (action === 'REJECT') {
          processedRows.push({
            rowIndex,
            rowKey,
            action: 'REJECT',
            status: 'REJECTED',
            validationError: row.validation_error,
          });
          rejectedCount++;
          await client.query(
            `UPDATE app.import_rows SET commit_status = 'REJECTED' WHERE id = $1`,
            [row.id]
          );
          continue;
        }

        // Si se especificó selección explícita y esta fila no fue seleccionada, marcar SKIPPED
        if (selectedSet && !selectedSet.has(rowKey)) {
          processedRows.push({
            rowIndex,
            rowKey,
            action: 'SKIPPED',
            status: 'SKIPPED',
            validationError: null,
          });
          skippedCount++;
          await client.query(
            `UPDATE app.import_rows SET commit_status = 'SKIPPED' WHERE id = $1`,
            [row.id]
          );
          continue;
        }

        if (job.kind === 'STUDENTS') {
          const code = String(rawData.student_code || rowKey).trim();
          const givenNames = String(rawData.given_names || '').trim();
          const familyNames = String(rawData.family_names || '').trim();
          const rawDocType = String(rawData.document_type ?? '').trim() || null;
          const docNumber = String(rawData.document_number ?? '').trim() || null;

          const currentRes = await client.query(
            `SELECT id, version, status, document_type, document_number FROM app.students WHERE school_id = $1 AND code = $2 FOR UPDATE`,
            [schoolId, code]
          );

          if (action === 'CREATE') {
            if (currentRes.rows.length > 0) {
              throw new ConflictError(
                `Conflicto de importación: el estudiante con código '${code}' fue creado concurrentemente desde la vista previa`
              );
            }

            const nextDocType = rawDocType ?? 'DNI';
            await assertUniqueDoc(nextDocType, docNumber, code);

            const insertRes = await client.query(
              `INSERT INTO app.students (
                 school_id, code, given_names, family_names, document_type, document_number, status, version
               ) VALUES ($1, $2, $3, $4, $5, $6, 'ACTIVE', 1)
               RETURNING id`,
              [schoolId, code, givenNames, familyNames, nextDocType, docNumber]
            );

            const newStudentId = insertRes.rows[0].id;
            createdCount++;

            processedRows.push({
              rowIndex,
              rowKey,
              action: 'CREATE',
              status: 'COMMITTED',
              studentId: newStudentId,
            });

            await client.query(
              `UPDATE app.import_rows SET commit_status = 'COMMITTED' WHERE id = $1`,
              [row.id]
            );
          } else if (action === 'UPDATE') {
            if (currentRes.rows.length === 0) {
              throw new ConflictError(
                `Conflicto de importación: el estudiante con código '${code}' ya no existe en el padrón`
              );
            }

            const current = currentRes.rows[0];
            const previewVersion = Number(details.existingVersion);

            if (Number(current.version) !== previewVersion) {
              throw new ConflictError(
                `Conflicto de concurrencia: el estudiante '${code}' fue modificado concurrentemente desde la vista previa (versión actual: ${current.version}, esperada: ${previewVersion})`
              );
            }

            const nextDocType = rawDocType ?? current.document_type ?? 'DNI';
            const nextDocNum = docNumber ?? current.document_number;
            await assertUniqueDoc(nextDocType, nextDocNum, code);

            const updateRes = await client.query(
              `UPDATE app.students
               SET given_names = $1, family_names = $2, document_type = $3, document_number = $4, version = version + 1
               WHERE school_id = $5 AND code = $6
               RETURNING id`,
              [givenNames, familyNames, nextDocType, nextDocNum, schoolId, code]
            );

            const updatedStudentId = updateRes.rows[0].id;
            updatedCount++;

            processedRows.push({
              rowIndex,
              rowKey,
              action: 'UPDATE',
              status: 'COMMITTED',
              studentId: updatedStudentId,
            });

            await client.query(
              `UPDATE app.import_rows SET commit_status = 'COMMITTED' WHERE id = $1`,
              [row.id]
            );
          }
          continue;
        }

        // Flujo DEC-19: ROSTER (identidad + asignación anual en una misma transacción)
        const code = String(rawData.student_code || rowKey).trim();
        const givenNames = String(rawData.given_names || '').trim();
        const familyNames = String(rawData.family_names || '').trim();
        const rawDocType = String(rawData.document_type ?? '').trim() || null;
        const docNumber = String(rawData.document_number ?? '').trim() || null;
        let targetSectionId = String(details.sectionId || '');
        const rowEffectiveDate = String(details.effectiveDate || rosterDefaultEffectiveDate);

        if (details.willCreateSection && details.pendingStructure) {
          targetSectionId = await ensurePlannedSection(targetSectionId, details.pendingStructure);
        }

        if (!targetSectionId || !validSectionIds.has(targetSectionId)) {
          throw new ConflictError(
            `La sección configurada para '${code}' ya no existe en el año lectivo; genere una nueva vista previa`
          );
        }

        const currentStuRes = await client.query(
          `SELECT id, version, status, document_type, document_number
           FROM app.students
           WHERE school_id = $1 AND code = $2
           FOR UPDATE`,
          [schoolId, code]
        );

        if (action === 'CREATE') {
          let studentId: string;

          if (details.studentAction === 'CREATE') {
            if (currentStuRes.rows.length > 0) {
              throw new ConflictError(
                `Conflicto de importación: el estudiante '${code}' fue creado concurrentemente desde la vista previa`
              );
            }
            const nextDocType = rawDocType ?? 'DNI';
            await assertUniqueDoc(nextDocType, docNumber, code);
            const insStu = await client.query(
              `INSERT INTO app.students (
                 school_id, code, given_names, family_names, document_type, document_number, status, version
               ) VALUES ($1, $2, $3, $4, $5, $6, 'ACTIVE', 1)
               RETURNING id`,
              [schoolId, code, givenNames, familyNames, nextDocType, docNumber]
            );
            studentId = insStu.rows[0].id;
          } else {
            if (currentStuRes.rows.length === 0) {
              throw new ConflictError(`Conflicto de importación: el estudiante '${code}' ya no existe en la institución`);
            }
            const stu = currentStuRes.rows[0];
            if (stu.status !== 'ACTIVE') {
              throw new ConflictError(`Conflicto de importación: el estudiante '${code}' fue desactivado desde la vista previa`);
            }
            if (Number(stu.version) !== Number(details.existingVersion)) {
              throw new ConflictError(
                `Conflicto de concurrencia: el estudiante '${code}' fue modificado desde la vista previa`
              );
            }
            studentId = stu.id;
            if (details.studentAction === 'UPDATE') {
              const nextDocType = rawDocType ?? stu.document_type ?? 'DNI';
              const nextDocNum = docNumber ?? stu.document_number;
              await assertUniqueDoc(nextDocType, nextDocNum, code);
              await client.query(
                `UPDATE app.students
                 SET given_names = $1, family_names = $2, document_type = $3, document_number = $4, version = version + 1
                 WHERE id = $5 AND school_id = $6`,
                [givenNames, familyNames, nextDocType, nextDocNum, studentId, schoolId]
              );
            }
          }

          // Revalidar que no exista asignación activa concurrente en el año lectivo
          const activeEnrRes = await client.query(
            `SELECT id FROM app.enrollments
             WHERE school_id = $1 AND student_id = $2 AND academic_year_id = $3 AND status = 'ACTIVE'
             FOR UPDATE`,
            [schoolId, studentId, job.academic_year_id]
          );
          if (activeEnrRes.rows.length > 0) {
            throw new ConflictError(
              `Conflicto de concurrencia: el estudiante '${code}' ya tiene una asignación activa creada desde la vista previa`
            );
          }

          const insEnr = await client.query(
            `INSERT INTO app.enrollments (
               school_id, student_id, academic_year_id, section_id, valid_from, valid_to, status, version
             ) VALUES ($1, $2, $3, $4, $5::date, NULL, 'ACTIVE', 1)
             RETURNING id`,
            [schoolId, studentId, job.academic_year_id, targetSectionId, rowEffectiveDate]
          );

          createdCount++;
          processedRows.push({
            rowIndex,
            rowKey,
            action: 'CREATE',
            status: 'COMMITTED',
            studentId,
            enrollmentId: insEnr.rows[0].id,
          });
          await client.query(`UPDATE app.import_rows SET commit_status = 'COMMITTED' WHERE id = $1`, [row.id]);
        } else if (action === 'MATCH') {
          if (currentStuRes.rows.length === 0) {
            throw new ConflictError(`Conflicto de importación: el estudiante '${code}' ya no existe en la institución`);
          }
          const stu = currentStuRes.rows[0];
          if (stu.status !== 'ACTIVE' || Number(stu.version) !== Number(details.existingVersion)) {
            throw new ConflictError(
              `Conflicto de concurrencia: el estudiante '${code}' cambió de estado o versión desde la vista previa`
            );
          }
          const enrRes = await client.query(
            `SELECT id, section_id, status, version
             FROM app.enrollments
             WHERE school_id = $1 AND id = $2 AND student_id = $3 AND academic_year_id = $4
             FOR UPDATE`,
            [schoolId, details.existingEnrollmentId, stu.id, job.academic_year_id]
          );
          if (
            enrRes.rows.length === 0 ||
            enrRes.rows[0].status !== 'ACTIVE' ||
            Number(enrRes.rows[0].version) !== Number(details.existingEnrollmentVersion) ||
            String(enrRes.rows[0].section_id) !== targetSectionId
          ) {
            throw new ConflictError(
              `Conflicto de concurrencia: la asignación actual de '${code}' cambió desde la vista previa`
            );
          }

          matchedCount++;
          processedRows.push({
            rowIndex,
            rowKey,
            action: 'MATCH',
            status: 'COMMITTED',
            studentId: stu.id,
            enrollmentId: enrRes.rows[0].id,
          });
          await client.query(`UPDATE app.import_rows SET commit_status = 'COMMITTED' WHERE id = $1`, [row.id]);
        } else if (action === 'DIFF') {
          if (currentStuRes.rows.length === 0) {
            throw new ConflictError(`Conflicto de importación: el estudiante '${code}' ya no existe en la institución`);
          }
          const stu = currentStuRes.rows[0];
          if (stu.status !== 'ACTIVE') {
            throw new ConflictError(`Conflicto de importación: el estudiante '${code}' fue desactivado desde la vista previa`);
          }
          if (Number(stu.version) !== Number(details.existingVersion)) {
            throw new ConflictError(
              `Conflicto de concurrencia: el estudiante '${code}' fue modificado desde la vista previa`
            );
          }

          const enrRes = await client.query(
            `SELECT id, section_id, valid_from, valid_to, status, version
             FROM app.enrollments
             WHERE school_id = $1 AND id = $2 AND student_id = $3 AND academic_year_id = $4
             FOR UPDATE`,
            [schoolId, details.existingEnrollmentId, stu.id, job.academic_year_id]
          );
          if (
            enrRes.rows.length === 0 ||
            enrRes.rows[0].status !== 'ACTIVE' ||
            Number(enrRes.rows[0].version) !== Number(details.existingEnrollmentVersion)
          ) {
            throw new ConflictError(
              `Conflicto de concurrencia: la asignación de '${code}' cambió desde la vista previa`
            );
          }
          const currentEnr = enrRes.rows[0];
          let resultingEnrollmentId: string = currentEnr.id;

          if (details.studentAction === 'UPDATE') {
            const nextDocType = rawDocType ?? stu.document_type ?? 'DNI';
            const nextDocNum = docNumber ?? stu.document_number;
            await assertUniqueDoc(nextDocType, nextDocNum, code);
            await client.query(
              `UPDATE app.students
               SET given_names = $1, family_names = $2, document_type = $3, document_number = $4, version = version + 1
               WHERE id = $5 AND school_id = $6`,
              [givenNames, familyNames, nextDocType, nextDocNum, stu.id, schoolId]
            );
          }

          if (details.enrollmentAction === 'CHANGE') {
            const curValidFrom = this.formatSqlDate(currentEnr.valid_from)!;
            const curValidTo = this.formatSqlDate(currentEnr.valid_to);
            if (rowEffectiveDate <= curValidFrom || (curValidTo && rowEffectiveDate > curValidTo)) {
              throw new ConflictError(
                `Conflicto de vigencia: la fecha ${rowEffectiveDate} no es compatible con la asignación actual de '${code}'`
              );
            }

            // Revalidar que ningún padrón de puerta o aula fue fijado desde la vista previa
            const fixedRes = await client.query(
              `SELECT MAX(day_hit) AS latest_day FROM (
                 SELECT gd.school_day AS day_hit
                 FROM app.gate_expected ge
                 JOIN app.gate_days gd ON gd.id = ge.gate_day_id AND gd.school_id = ge.school_id
                 WHERE ge.school_id = $1 AND ge.student_id = $2 AND gd.school_day >= $3::date AND gd.school_day <= $4::date
                 UNION ALL
                 SELECT cs.school_day AS day_hit
                 FROM app.class_roster cr
                 JOIN app.class_sessions cs ON cs.id = cr.session_id AND cs.school_id = cr.school_id
                 WHERE cr.school_id = $1 AND cr.student_id = $2 AND cs.school_day >= $3::date AND cs.school_day <= $4::date
               ) hits`,
              [schoolId, stu.id, rowEffectiveDate, rosterYearEnd]
            );
            if (fixedRes.rows[0]?.latest_day) {
              const hitDay = this.formatSqlDate(fixedRes.rows[0].latest_day);
              throw new ConflictError(
                `Conflicto de padrón fijado: existe asistencia fijada el ${hitDay} para '${code}'; no se puede modificar silenciosamente desde la importación`
              );
            }

            const prevEndDate = previousDay(rowEffectiveDate);
            await client.query(
              `UPDATE app.enrollments
               SET valid_to = $1::date, status = 'TRANSFERRED', version = version + 1
               WHERE id = $2 AND school_id = $3`,
              [prevEndDate, currentEnr.id, schoolId]
            );

            const insNewEnr = await client.query(
              `INSERT INTO app.enrollments (
                 school_id, student_id, academic_year_id, section_id, valid_from, valid_to, status, version
               ) VALUES ($1, $2, $3, $4, $5::date, NULL, 'ACTIVE', 1)
               RETURNING id`,
              [schoolId, stu.id, job.academic_year_id, targetSectionId, rowEffectiveDate]
            );
            resultingEnrollmentId = insNewEnr.rows[0].id;
          }

          updatedCount++;
          processedRows.push({
            rowIndex,
            rowKey,
            action: 'DIFF',
            status: 'COMMITTED',
            studentId: stu.id,
            enrollmentId: resultingEnrollmentId,
          });
          await client.query(`UPDATE app.import_rows SET commit_status = 'COMMITTED' WHERE id = $1`, [row.id]);
        }
      }

      const committedAt = this.clock.now().toISOString();

      const result: CommitImportResult = {
        jobId: job.id,
        schoolId,
        status: 'COMMITTED',
        committedAt,
        selectedRowKeys: selectedSet ? [...selectedSet].sort() : null,
        totalProcessed: rows.length,
        createdCount,
        matchedCount,
        updatedCount,
        skippedCount,
        rejectedCount,
        ...(createdSectionsCount > 0 ? { createdSectionsCount } : {}),
        rows: processedRows,
      };

      // 4. Actualizar estado del job en app.import_jobs
      await client.query(
        `UPDATE app.import_jobs
         SET status = 'COMMITTED', committed_at = $1, committed_by = $2, commit_summary = $3
         WHERE id = $4 AND school_id = $5`,
        [committedAt, actorId, JSON.stringify(result), job.id, schoolId]
      );

      // 5. Registrar auditoría append-only
      await client.query(
        `INSERT INTO app.audit_events (
           school_id, actor_id, action, object_type, object_id, correlation_id, reason, details
         ) VALUES ($1, $2, 'IMPORT_COMMITTED', 'IMPORT_JOB', $3, $4, 'Confirmación y aplicación de importación masiva', $5)`,
        [
          schoolId,
          actorId,
          job.id,
          correlationId || randomUUID(),
          JSON.stringify({
            kind: job.kind,
            academicYearId: job.academic_year_id || null,
            createdCount,
            matchedCount,
            updatedCount,
            skippedCount,
            rejectedCount,
            createdSectionsCount,
            totalRows: rows.length,
          }),
        ]
      );

      await client.query('COMMIT');
      return result;
    } catch (err: any) {
      try {
        await client.query('ROLLBACK');
      } catch {
        // Conservar error original si la conexión ya cayó
      }
      if (err?.code === '23505' || err?.code === '23P01') {
        throw new ConflictError('Conflicto de unicidad o vigencia concurrente al confirmar la importación del padrón');
      }
      if (err?.code === '22001') {
        throw new ValidationError('Uno de los datos de la importación supera la longitud máxima permitida');
      }
      throw err;
    } finally {
      client.release();
    }
  }
}
