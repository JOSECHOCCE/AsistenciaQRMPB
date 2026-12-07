import { Pool, PoolClient } from 'pg';
import { randomUUID, randomBytes, createHash } from 'node:crypto';
import { Clock } from '../utils/clock.js';
import { AuthService } from '../auth/auth_service.js';
import { Ack } from '../contracts/dtos/auth.js';
import {
  EditGuardianContactInput,
  EditGuardianContactInputSchema,
  ManualGuardianLinkInput,
  ManualGuardianLinkInputSchema,
  IssueFamilyFlyersInput,
  IssueFamilyFlyersInputSchema,
  GuardianImportFileInput,
  FamilyCodeRedeemInput,
  FamilyCodeRedeemSchema,
  RevokeFamilyCodeInput,
  RevokeFamilyCodeInputSchema,
} from '../contracts/dtos/guardian.js';
import {
  AuthenticationError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
  ConflictError,
} from '../contracts/errors.js';
import { computeCanonicalRequestHash } from '../operations/operation_service.js';
import { generateFamilyFlyersPdf, FamilyFlyerItem } from './family_flyer_pdf.js';
import { buildZip } from '../utils/xlsx_zip.js';
import {
  familyFlyerBatchView, openFamilyFlyerPdf, sealFamilyFlyerPdf, type FamilyFlyerBatch, type FamilyFlyerBatchRow,
} from './family_flyer_batch.js';
import { parseGuardianImport, resolveGuardianImportColumns } from './family_import_columns.js';
import { withFamilyTransaction } from './family_transactions.js';

export interface Guardian {
  id: string;
  schoolId: string;
  accountId?: string | null;
  givenNames: string;
  familyNames: string;
  documentType: string;
  documentNumber?: string | null;
  phone?: string | null;
  email?: string | null;
  status: 'ACTIVE' | 'INACTIVE';
  version: number;
  createdAt: string;
  updatedAt: string;
}

export interface GuardianCreateInput {
  givenNames: string;
  familyNames: string;
  documentType?: string;
  documentNumber?: string | null;
  phone?: string | null;
  email?: string | null;
}

export interface GuardianUpdateInput {
  givenNames?: string;
  familyNames?: string;
  documentType?: string;
  documentNumber?: string | null;
  phone?: string | null;
  email?: string | null;
  expectedVersion: number;
  reason: string;
}

export interface GuardianStudentLink {
  id: string;
  schoolId: string;
  guardianId: string;
  studentId: string;
  relationship: string;
  isPrimaryContact: boolean;
  validFrom: string;
  validTo?: string | null;
  status: 'ACTIVE' | 'REVOKED';
  revocationReason?: string | null;
  version: number;
  createdAt: string;
  updatedAt: string;
  guardianName?: string;
  studentName?: string;
  studentCode?: string;
}

export interface GuardianLinkCreateInput {
  guardianId: string;
  studentId: string;
  relationship?: string;
  isPrimaryContact?: boolean;
  validFrom: string;
  validTo?: string | null;
}

export interface ChangeFamilyContactInput {
  guardianId: string;
  contactType: 'PHONE' | 'EMAIL';
  newValue: string;
  assistanceReason?: string;
}

export interface ChangeFamilyContactResult {
  verificationId: string;
  guardianId: string;
  contactType: 'PHONE' | 'EMAIL';
  newValue: string;
  verificationCode: string;
  verificationToken: string;
  expiresAt: string;
  status: 'PENDING';
}

export interface VerifyFamilyContactInput {
  verificationId: string;
  verificationCode?: string;
  verificationToken?: string;
  assistanceReason?: string;
}

export interface VerifyFamilyContactResult {
  verificationId: string;
  guardianId: string;
  contactType: 'PHONE' | 'EMAIL';
  verifiedValue: string;
  verifiedAt: string;
  status: 'VERIFIED';
}

export interface FamilyDirectorySection {
  id: string;
  label: string;
  levelId: string;
  levelName: string;
  gradeId: string;
  gradeName: string;
  sectionName: string;
  shiftId: string | null;
  shiftName: string | null;
}

export interface FamilyDirectoryStudent {
  id: string;
  code: string;
  label: string;
  sectionId: string | null;
  sectionLabel: string;
  pendingCodeId: string | null;
  codeHint: string | null;
  hasConsumedQr: boolean;
}

export interface FamilyDirectoryGuardian {
  id: string;
  displayName: string;
  givenNames: string;
  familyNames: string;
  phone: string | null;
  email: string | null;
  portalActive: boolean;
  version: number;
}

export interface FamilyDirectoryLink {
  id: string;
  guardianId: string;
  studentId: string;
  relationship: string;
  isPrimaryContact: boolean;
  version: number;
}

export interface FamilyDirectoryView {
  schoolDay: string;
  schoolName: string;
  academicYearId: string | null;
  academicYearName: string | null;
  mfaVerified: boolean;
  sections: FamilyDirectorySection[];
  students: FamilyDirectoryStudent[];
  guardians: FamilyDirectoryGuardian[];
  links: FamilyDirectoryLink[];
  flyerBatches: FamilyFlyerBatch[];
}

interface FlyerStudent {
  studentId: string;
  sectionId: string;
  levelName: string;
  gradeName: string;
  sectionName: string;
  studentName: string;
  studentCode: string;
  sectionLabel: string;
  replacesPendingCode: boolean;
}

export interface IssuedFamilyFlyersResult {
  batch: FamilyFlyerBatch;
  generatedCount: number;
  expiresAt: string;
  items: Array<{
    studentId: string;
    studentCode: string;
    codeHint: string;
  }>;
  pdfBuffer: Buffer;
}

export interface GuardianImportPreviewRow {
  rowNumber: number;
  status: 'READY' | 'SIBLING_GROUP' | 'REJECTED';
  studentId: string | null;
  studentCode: string;
  studentLabel: string;
  guardianDisplayName: string;
  relationship: string;
  phone: string | null;
  email: string | null;
  siblingCount: number;
  message: string;
}

export interface GuardianImportPreviewResult {
  fileName: string;
  summary: {
    totalRows: number;
    validLinks: number;
    groupedGuardians: number;
    siblingsDetected: number;
    rejectedRows: number;
  };
  rows: GuardianImportPreviewRow[];
  fingerprint: string;
}

export interface GuardianImportCommitResult {
  status: 'COMMITTED';
  fileName: string;
  importedLinks: number;
  createdGuardians: number;
  updatedGuardians: number;
  rejectedRows: number;
}

interface ValidatedImportCandidate {
  rowNumber: number;
  studentId: string;
  studentCode: string;
  studentLabel: string;
  givenNames: string;
  familyNames: string;
  relationship: string;
  phone: string | null;
  email: string | null;
  guardianDoc: string | null;
  isPrimaryContact: boolean;
}

interface GuardianImportIdentity {
  email: string | null;
  guardianDoc: string | null;
  phone: string | null;
}

interface GuardianImportGroup {
  existingGuardianId: string | null;
  existingGuardianVersion: number | null;
  existingLinks: { id: string; studentId: string; version: number }[];
  contact: GuardianImportIdentity;
  links: ValidatedImportCandidate[];
}

function guardianIdentityKeys({ email, guardianDoc, phone }: GuardianImportIdentity): string[] {
  const keys: string[] = [];
  if (email) keys.push(`email:${email}`);
  if (guardianDoc) keys.push(`doc:${guardianDoc}`);
  if (phone) keys.push(`phone:${phone.replace(/\D/g, '')}`);
  return keys;
}

const CODE_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ'; // 32 símbolos sin ambigüedad (0/O/1/I excluidos)
const MAX_FLYER_BATCH_STUDENTS = 1000;

function flyerFolder(value: string): string {
  const name = value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60).replace(/-$/, '');
  return !name || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/.test(name) ? 'grupo-' + (name || 'sin-nombre') : name;
}

function familyFlyerArchive(items: FamilyFlyerItem[], students: FlyerStudent[]): Buffer {
  const sections = new Map<string, { section: FlyerStudent; items: FamilyFlyerItem[] }>();
  students.forEach((section, index) => {
    const group = sections.get(section.sectionId) ?? { section, items: [] };
    group.items.push(items[index]);
    sections.set(section.sectionId, group);
  });
  const paths = new Set<string>();
  return buildZip([...sections.values()].map(({ section, items: group }) => {
    const level = flyerFolder(section.levelName);
    const grade = flyerFolder(section.gradeName);
    const label = flyerFolder(section.sectionName);
    const folder = level + '/' + grade + '/' + label;
    let unique = folder;
    while (paths.has(unique)) unique += '-' + section.sectionId;
    paths.add(unique);
    return { name: unique + '/volantes-' + label + '.pdf', content: generateFamilyFlyersPdf(group) };
  }));
}
const FLYER_TTL_MS = 30 * 24 * 60 * 60 * 1000;

function generateFamilyActivationCode(): { rawCode: string; codeHint: string; codeHash: string } {
  const bytes = randomBytes(10); // 10 símbolos * 5 bits = 50 bits de entropía sin sesgo (32 = 2^5)
  let chars = '';
  for (let i = 0; i < 10; i++) {
    chars += CODE_ALPHABET[bytes[i] & 31];
  }
  const rawCode = `MPB-${chars.slice(0, 4)}-${chars.slice(4, 8)}-${chars.slice(8, 10)}`;
  const codeHint = `MPB-••••-${chars.slice(8, 10)}`;
  const codeHash = createHash('sha256').update(rawCode).digest('hex');
  return { rawCode, codeHint, codeHash };
}

function normalizeFamilyCode(code: string): string {
  return String(code || '').trim().toUpperCase();
}

function normalizePeruPhone(raw?: string | null): string | null {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return null;
  const digitsOnly = trimmed.replace(/\D/g, '');
  if (/^9\d{8}$/.test(digitsOnly) && !trimmed.startsWith('+')) {
    return `+51 ${digitsOnly.slice(0, 3)} ${digitsOnly.slice(3, 6)} ${digitsOnly.slice(6)}`;
  }
  if (/^519\d{8}$/.test(digitsOnly)) {
    const local = digitsOnly.slice(2);
    return `+51 ${local.slice(0, 3)} ${local.slice(3, 6)} ${local.slice(6)}`;
  }
  return trimmed.replace(/\s+/g, ' ');
}

function normalizeRelationshipLabel(raw?: string | null): string {
  const v = String(raw || '').trim();
  const norm = v
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
  if (norm === 'madre' || norm === 'mama') return 'Madre';
  if (norm === 'padre' || norm === 'papa') return 'Padre';
  if (norm === 'apoderado' || norm === 'apoderado legal' || norm === 'legal_guardian' || norm === 'tutor legal') {
    return 'Apoderado legal';
  }
  return v || 'Apoderado legal';
}

function formatSectionLabel(row: {
  grade_name?: string | null;
  section_name?: string | null;
  level_name?: string | null;
  shift_name?: string | null;
}): string {
  const parts: string[] = [];
  if (row.grade_name) parts.push(String(row.grade_name));
  if (row.section_name) parts.push(`Sección ${row.section_name}`);
  const tail = [row.level_name, row.shift_name].filter(Boolean).join(' ');
  if (tail) parts.push(tail);
  return parts.length > 0 ? parts.join(' · ') : 'Sin matrícula vigente';
}

function annualFamilyEnrollment(yearParam: number, dayParam: number): string {
  return `JOIN LATERAL (
    SELECT e.section_id FROM app.enrollments e
    JOIN app.sections annual_section ON annual_section.id = e.section_id
      AND annual_section.school_id = e.school_id AND annual_section.academic_year_id = e.academic_year_id
    WHERE e.school_id = s.school_id AND e.student_id = s.id
      AND e.academic_year_id = $${yearParam}
      AND e.status IN ('ACTIVE', 'TRANSFERRED')
      AND e.valid_from <= $${dayParam}::date
      AND (e.valid_to IS NULL OR e.valid_to >= $${dayParam}::date)
    ORDER BY e.valid_from DESC, e.created_at DESC LIMIT 1
  ) enr ON TRUE`;
}

export class FamilyService {
  private pool: Pool;
  private clock: Clock;
  private authService: AuthService;

  constructor(pool: Pool, clock: Clock, authService: AuthService, private readonly flyerSecret?: string) {
    this.pool = pool;
    this.clock = clock;
    this.authService = authService;
  }

  private async familyRosterYear(queryRunner: Pick<Pool, 'query'>, schoolId: string) {
    const today = this.clock.todaySchoolDay();
    const result = await queryRunner.query<{ id: string; name: string; roster_day: string }>(
      `SELECT id, name, GREATEST(start_date, LEAST(end_date, $2::date))::text AS roster_day
       FROM app.academic_years WHERE school_id = $1
       ORDER BY CASE WHEN status IN ('OPEN', 'ACTIVE') AND start_date <= $2::date AND end_date >= $2::date THEN 0
                     WHEN status IN ('OPEN', 'ACTIVE') THEN 1 ELSE 2 END, start_date DESC
       LIMIT 1`, [schoolId, today]
    );
    return result.rows[0] ?? { id: null, name: null, roster_day: today };
  }

  /**
   * Verifica que el actor tenga cuenta activa, colegio activo y rol ADMIN vigente en la escuela.
   */
  async assertAdminAccess(actorId: string, schoolId: string): Promise<void> {
    const today = this.clock.todaySchoolDay();
    const res = await this.pool.query(
      `SELECT 1
       FROM app.account_roles r
       JOIN app.accounts a ON a.id = r.account_id AND a.active = TRUE
       JOIN app.schools s ON s.id = r.school_id AND s.status = 'ACTIVE'
       WHERE r.account_id = $1
         AND r.school_id = $2
         AND r.role = 'ADMIN'
         AND r.valid_from <= $3
         AND (r.valid_to IS NULL OR r.valid_to >= $3)`,
      [actorId, schoolId, today]
    );

    if (res.rows.length === 0) {
      throw new ForbiddenError('Acción restringida: solo un administrador vigente puede gestionar apoderados y vínculos');
    }
  }

  private async assertAdmin(actorId: string, schoolId: string): Promise<void> {
    await this.assertAdminAccess(actorId, schoolId);
  }

  private async assertAdminTx(client: PoolClient, actorId: string, schoolId: string, today: string, lock = false): Promise<void> {
    const res = await client.query(
      `SELECT 1
       FROM app.account_roles r
       JOIN app.accounts a ON a.id = r.account_id AND a.active = TRUE
       JOIN app.schools s ON s.id = r.school_id AND s.status = 'ACTIVE'
       WHERE r.account_id = $1
         AND r.school_id = $2
         AND r.role = 'ADMIN'
         AND r.valid_from <= $3
         AND (r.valid_to IS NULL OR r.valid_to >= $3)
       ${lock ? 'FOR SHARE OF r, a, s' : ''}`,
      [actorId, schoolId, today]
    );
    if (res.rows.length === 0) {
      throw new ForbiddenError('Acción restringida: solo un administrador vigente puede gestionar apoderados y vínculos');
    }
  }

  async assertAdminMutationSession(client: PoolClient, actorId: string, schoolId: string, token: string): Promise<void> {
    const payload = this.authService.parseSessionToken(token);
    if (!payload || payload.accountId !== actorId || !Number.isFinite(payload.expiresAt) ||
      payload.expiresAt <= this.clock.now().getTime()) {
      throw new AuthenticationError();
    }
    await this.assertAdminTx(client, actorId, schoolId, this.clock.todaySchoolDay(), true);
    const { rows } = await client.query('SELECT session_epoch FROM app.accounts WHERE id = $1 FOR SHARE', [actorId]);
    if (Number(rows[0]?.session_epoch) !== payload.epoch) throw new AuthenticationError();
    const enrollment = await client.query('SELECT account_id FROM app.account_mfa WHERE account_id = $1 FOR SHARE', [actorId]);
    if (payload.mfaVerified !== true || !enrollment.rowCount) {
      throw new ForbiddenError('Completa la verificación adicional de seguridad.');
    }
  }

  /**
   * Consulta unificada del directorio híbrido ST-10 (DEC-20 + DEC-23).
   * Nunca expone hashes ni códigos crudos de activación.
   */
  async getFamilyDirectory(
    actorId: string,
    schoolId: string,
    mfaVerified: boolean = false
  ): Promise<FamilyDirectoryView> {
    await this.assertAdminAccess(actorId, schoolId);
    const today = this.clock.todaySchoolDay();
    const now = this.clock.now();

    const schoolRes = await this.pool.query(`SELECT name FROM app.schools WHERE id = $1`, [schoolId]);
    const schoolName = String(schoolRes.rows[0]?.name || 'Institución educativa');

    const activeYear = await this.familyRosterYear(this.pool, schoolId);
    const secRes = await this.pool.query(
      `SELECT sec.id, lv.id AS level_id, lv.name AS level_name, gr.id AS grade_id, gr.name AS grade_name,
              sec.name AS section_name, sh.id AS shift_id, sh.name AS shift_name
       FROM app.sections sec
       JOIN app.grades gr ON gr.id = sec.grade_id
       JOIN app.levels lv ON lv.id = gr.level_id
       LEFT JOIN app.shifts sh ON sh.id = sec.shift_id
       WHERE sec.school_id = $1
         AND sec.academic_year_id = $2
       ORDER BY lv.name ASC, gr.name ASC, sec.name ASC`,
      [schoolId, activeYear.id]
    );

    const sections: FamilyDirectorySection[] = secRes.rows.map((r: any) => ({
      id: String(r.id),
      label: formatSectionLabel(r),
      levelId: String(r.level_id),
      levelName: String(r.level_name),
      gradeId: String(r.grade_id),
      gradeName: String(r.grade_name),
      sectionName: String(r.section_name),
      shiftId: r.shift_id ?? null,
      shiftName: r.shift_name ?? null,
    }));

    const stuRes = await this.pool.query(
      `SELECT
         s.id,
         s.code,
         s.given_names,
         s.family_names,
         enr.section_id,
         lv.name AS level_name,
         gr.name AS grade_name,
         sec.name AS section_name,
         sh.name AS shift_name,
         pend.id AS pending_code_id,
         pend.code_hint,
         EXISTS (
           SELECT 1 FROM app.family_activation_codes c2
           WHERE c2.school_id = s.school_id AND c2.student_id = s.id AND c2.consumed_at IS NOT NULL
         ) AS has_consumed_qr
       FROM app.students s
       ${annualFamilyEnrollment(3, 4)}
       LEFT JOIN app.sections sec ON sec.id = enr.section_id
       LEFT JOIN app.grades gr ON gr.id = sec.grade_id
       LEFT JOIN app.levels lv ON lv.id = gr.level_id
       LEFT JOIN app.shifts sh ON sh.id = sec.shift_id
       LEFT JOIN LATERAL (
         SELECT c.id, c.code_hint
         FROM app.family_activation_codes c
         WHERE c.school_id = s.school_id
           AND c.student_id = s.id
           AND c.consumed_at IS NULL
           AND c.revoked_at IS NULL
           AND c.expires_at > $2
         ORDER BY c.created_at DESC
         LIMIT 1
       ) pend ON TRUE
       WHERE s.school_id = $1
         AND s.status = 'ACTIVE'
       ORDER BY LOWER(s.family_names) ASC, LOWER(s.given_names) ASC, s.code ASC`,
      [schoolId, now, activeYear.id, activeYear.roster_day]
    );

    const students: FamilyDirectoryStudent[] = stuRes.rows.map((r: any) => ({
      id: String(r.id),
      code: String(r.code),
      label: `${r.given_names || ''} ${r.family_names || ''}`.trim() || String(r.code),
      sectionId: r.section_id ? String(r.section_id) : null,
      sectionLabel: r.section_id ? formatSectionLabel(r) : 'Sin matrícula vigente',
      pendingCodeId: r.pending_code_id ? String(r.pending_code_id) : null,
      codeHint: r.code_hint ? String(r.code_hint) : null,
      hasConsumedQr: Boolean(r.has_consumed_qr),
    }));

    const guaRes = await this.pool.query(
      `SELECT g.id, g.given_names, g.family_names, g.phone, g.email, g.version,
              (g.account_id IS NOT NULL AND COALESCE(a.active, FALSE) = TRUE) AS portal_active
       FROM app.guardians g
       LEFT JOIN app.accounts a ON a.id = g.account_id
       WHERE g.school_id = $1
         AND g.status = 'ACTIVE'
       ORDER BY LOWER(g.family_names) ASC, LOWER(g.given_names) ASC, g.id ASC`,
      [schoolId]
    );

    const guardians: FamilyDirectoryGuardian[] = guaRes.rows.map((r: any) => ({
      id: String(r.id),
      displayName: `${r.given_names || ''} ${r.family_names || ''}`.trim(),
      givenNames: String(r.given_names || ''),
      familyNames: String(r.family_names || ''),
      phone: r.phone ? String(r.phone) : null,
      email: r.email ? String(r.email) : null,
      portalActive: Boolean(r.portal_active),
      version: Number(r.version),
    }));

    const linksRes = await this.pool.query(
      `SELECT l.id, l.guardian_id, l.student_id, l.relationship, l.is_primary_contact, l.version
       FROM app.guardian_student_links l
       JOIN app.guardians g ON g.id = l.guardian_id AND g.school_id = l.school_id AND g.status = 'ACTIVE'
       JOIN app.students s ON s.id = l.student_id AND s.school_id = l.school_id AND s.status = 'ACTIVE'
       WHERE l.school_id = $1
         AND l.status = 'ACTIVE'
         AND l.valid_from <= $2::date
         AND (l.valid_to IS NULL OR l.valid_to >= $2::date)
       ORDER BY l.is_primary_contact DESC, l.created_at ASC, l.id ASC`,
      [schoolId, today]
    );

    const rosterIds = new Set(students.map(student => student.id));
    const links: FamilyDirectoryLink[] = linksRes.rows.filter(r => rosterIds.has(String(r.student_id))).map((r: any) => ({
      id: String(r.id),
      guardianId: String(r.guardian_id),
      studentId: String(r.student_id),
      relationship: normalizeRelationshipLabel(r.relationship),
      isPrimaryContact: Boolean(r.is_primary_contact),
      version: Number(r.version),
    }));

    const guardianIds = new Set(links.map(link => link.guardianId));
    const flyerBatches = mfaVerified && activeYear.id
      ? (await this.pool.query<FamilyFlyerBatchRow>(
        `SELECT id, scope_label, file_name, generated_count, issued_at, expires_at
         FROM app.family_flyer_batches
         WHERE school_id = $1 AND academic_year_id = $2 AND expires_at > $3
         ORDER BY issued_at DESC, id DESC`, [schoolId, activeYear.id, now]
      )).rows.map(familyFlyerBatchView)
      : [];
    return {
      schoolDay: today,
      schoolName,
      academicYearId: activeYear.id,
      academicYearName: activeYear.name,
      mfaVerified,
      sections,
      students,
      guardians: guardians.filter(guardian => guardianIds.has(guardian.id)),
      links,
      flyerBatches,
    };
  }

  /**
   * Registro puntual de apoderado con vinculación simultánea de 1 o varios hermanos (ST-10 / DEC-23).
   */
  async registerManualGuardianWithLinks(
    actorId: string,
    schoolId: string,
    rawInput: ManualGuardianLinkInput,
    correlationId?: string,
    transaction?: PoolClient
  ): Promise<{ guardianId: string; linkedCount: number; linkIds: string[] }> {
    const input = ManualGuardianLinkInputSchema.parse(rawInput);
    const today = this.clock.todaySchoolDay();
    const corrId = correlationId || randomUUID();
    const givenNames = input.givenNames.trim();
    const familyNames = input.familyNames.trim();
    const relationship = normalizeRelationshipLabel(input.relationship);
    const phone = normalizePeruPhone(input.phone);
    if (!phone) {
      throw new ValidationError('Ingresa un número de celular válido para el apoderado');
    }
    const email = input.email && input.email.trim() ? input.email.trim().toLowerCase() : null;
    const docNumber = input.documentNumber && input.documentNumber.trim() ? input.documentNumber.trim() : null;
    const studentIds = Array.from(new Set(input.studentIds));

    return withFamilyTransaction(this.pool, async (client) => {
      await this.assertAdminTx(client, actorId, schoolId, today);

      // Orden determinista de bloqueos: email (si existe) -> colegio (evita interbloqueo AB-BA con redeemFamilyCode)
      if (email) {
        await client.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`, [`family-email:${email}`]);
      }
      await client.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`, [`family-school:${schoolId}`]);

      if (email) {
        const foreignRes = await client.query(
          `SELECT 1
           FROM app.accounts a
           WHERE LOWER(a.email) = $1
             AND (
               EXISTS (SELECT 1 FROM app.account_roles ar WHERE ar.account_id = a.id AND ar.school_id <> $2)
               OR EXISTS (SELECT 1 FROM app.guardians g WHERE g.account_id = a.id AND g.school_id <> $2)
             )
           LIMIT 1`,
          [email, schoolId]
        );
        if (foreignRes.rows.length > 0) {
          throw new ConflictError('El correo ingresado ya está asociado a otra institución y no puede vincularse aquí.');
        }
      }

      const rosterYear = await this.familyRosterYear(client, schoolId);
      const stuCheck = await client.query(
        `SELECT s.id FROM app.students s ${annualFamilyEnrollment(3, 4)}
         WHERE s.school_id = $1 AND s.id = ANY($2::uuid[]) AND s.status = 'ACTIVE'`,
        [schoolId, studentIds, rosterYear.id, rosterYear.roster_day]
      );
      if (stuCheck.rows.length !== studentIds.length) {
        throw new NotFoundError('Uno o más estudiantes no pertenecen al padrón del año lectivo seleccionado.');
      }

      let existingGuardian: any = null;
      if (email) {
        const byEmail = await client.query(
          `SELECT id, phone, email, document_number
           FROM app.guardians
           WHERE school_id = $1 AND status = 'ACTIVE' AND LOWER(email) = $2
           ORDER BY account_id IS NULL ASC, created_at ASC
           LIMIT 1
           FOR UPDATE`,
          [schoolId, email]
        );
        existingGuardian = byEmail.rows[0] || null;
      }
      if (!existingGuardian && docNumber) {
        const byDoc = await client.query(
          `SELECT id, phone, email, document_number
           FROM app.guardians
           WHERE school_id = $1 AND status = 'ACTIVE' AND document_number = $2
           ORDER BY account_id IS NULL ASC, created_at ASC
           LIMIT 1
           FOR UPDATE`,
          [schoolId, docNumber]
        );
        existingGuardian = byDoc.rows[0] || null;
      }

      let guardianId: string;
      if (existingGuardian) {
        guardianId = String(existingGuardian.id);
        await client.query(
          `UPDATE app.guardians
           SET given_names = $1,
               family_names = $2,
               phone = COALESCE($3, phone),
               email = COALESCE($4, email),
               document_number = COALESCE($5, document_number),
               version = version + 1,
               updated_at = NOW()
           WHERE id = $6`,
          [givenNames, familyNames, phone, email, docNumber, guardianId]
        );
      } else {
        const insGua = await client.query(
          `INSERT INTO app.guardians (
             school_id, given_names, family_names, document_type, document_number, phone, email, status, version, created_by
           ) VALUES ($1, $2, $3, 'DNI', $4, $5, $6, 'ACTIVE', 1, $7)
           RETURNING id`,
          [schoolId, givenNames, familyNames, docNumber, phone, email, actorId]
        );
        guardianId = String(insGua.rows[0].id);

        await client.query(
          `INSERT INTO app.audit_events (
             school_id, actor_id, action, object_type, object_id, correlation_id, reason, details
           ) VALUES ($1, $2, 'GUARDIAN_CREATED', 'GUARDIAN', $3, $4, 'Registro puntual de apoderado en ST-10', $5)`,
          [schoolId, actorId, guardianId, corrId, JSON.stringify({ givenNames, familyNames, email, hasPhone: true })]
        );
      }

      const linkIds: string[] = [];
      for (const studentId of studentIds) {
        if (input.isPrimaryContact) {
          await client.query(
            `UPDATE app.guardian_student_links
             SET is_primary_contact = FALSE, version = version + 1, updated_at = NOW()
             WHERE school_id = $1 AND student_id = $2 AND status = 'ACTIVE' AND is_primary_contact = TRUE AND guardian_id <> $3`,
            [schoolId, studentId, guardianId]
          );
        }

        const existingLink = await client.query(
          `SELECT id
           FROM app.guardian_student_links
           WHERE school_id = $1 AND guardian_id = $2 AND student_id = $3 AND status = 'ACTIVE'
           LIMIT 1
           FOR UPDATE`,
          [schoolId, guardianId, studentId]
        );

        let linkId: string;
        if (existingLink.rows.length > 0) {
          linkId = String(existingLink.rows[0].id);
          await client.query(
            `UPDATE app.guardian_student_links
             SET relationship = $1,
                 is_primary_contact = $2,
                 valid_to = NULL,
                 version = version + 1,
                 updated_at = NOW()
             WHERE id = $3`,
            [relationship, input.isPrimaryContact, linkId]
          );
        } else {
          const insLink = await client.query(
            `INSERT INTO app.guardian_student_links (
               school_id, guardian_id, student_id, relationship, is_primary_contact, valid_from, status, version, created_by
             ) VALUES ($1, $2, $3, $4, $5, $6::date, 'ACTIVE', 1, $7)
             RETURNING id`,
            [schoolId, guardianId, studentId, relationship, input.isPrimaryContact, today, actorId]
          );
          linkId = String(insLink.rows[0].id);
        }

        linkIds.push(linkId);
        await client.query(
          `INSERT INTO app.audit_events (
             school_id, actor_id, action, object_type, object_id, correlation_id, reason, details
           ) VALUES ($1, $2, 'GUARDIAN_LINK_CREATED', 'GUARDIAN_STUDENT_LINK', $3, $4, 'Vinculación familiar puntual en ST-10', $5)`,
          [
            schoolId,
            actorId,
            linkId,
            corrId,
            JSON.stringify({ guardianId, studentId, relationship, isPrimaryContact: input.isPrimaryContact }),
          ]
        );
      }

      return { guardianId, linkedCount: linkIds.length, linkIds };
    }, transaction);
  }

  private async selectFamilyFlyers(
    queryRunner: Pick<Pool, 'query'>, schoolId: string, input: IssueFamilyFlyersInput, today: string, now: Date
  ) {
    const year = await this.familyRosterYear(queryRunner, schoolId);
    if (input.academicYearId && input.academicYearId !== year.id) {
      throw new ConflictError('Cambió el año lectivo. Vuelve a revisar el padrón.', 'FLYER_PREVIEW_STALE');
    }
    if (input.sectionId) {
      const section = await queryRunner.query(
        'SELECT 1 FROM app.sections WHERE id = $1 AND school_id = $2 AND academic_year_id = $3',
        [input.sectionId, schoolId, year.id]
      );
      if (!section.rows.length) throw new NotFoundError('La sección no pertenece al padrón de este año lectivo.');
    }

    const result = await queryRunner.query<{
      id: string; code: string; given_names: string; family_names: string; section_name: string;
      level_name: string; grade_name: string; section_id: string;
      shift_name: string | null; replaces_pending_code: boolean;
    }>(
      `SELECT s.id, s.code, s.given_names, s.family_names,
              lv.name AS level_name, gr.name AS grade_name, sec.id AS section_id, sec.name AS section_name, sh.name AS shift_name,
              EXISTS (
                SELECT 1 FROM app.family_activation_codes c
                WHERE c.school_id = s.school_id AND c.student_id = s.id
                  AND c.consumed_at IS NULL AND c.revoked_at IS NULL AND c.expires_at > $8
              ) AS replaces_pending_code
       FROM app.students s
       ${annualFamilyEnrollment(2, 3)}
       JOIN app.sections sec ON sec.id = enr.section_id
       JOIN app.grades gr ON gr.id = sec.grade_id
       JOIN app.levels lv ON lv.id = gr.level_id
       LEFT JOIN app.shifts sh ON sh.id = sec.shift_id
       WHERE s.school_id = $1 AND s.status = 'ACTIVE'
         AND ($4::uuid IS NULL OR s.id = $4)
         AND ($5::uuid IS NULL OR sec.id = $5)
         AND ($6::uuid IS NULL OR lv.id = $6)
         AND ($7::uuid IS NULL OR gr.id = $7)
         AND ($11::uuid IS NULL OR sec.shift_id = $11)
         AND ($9::boolean OR NOT EXISTS (
           SELECT 1 FROM app.guardian_student_links l
           JOIN app.guardians g ON g.id = l.guardian_id AND g.school_id = l.school_id AND g.status = 'ACTIVE'
           JOIN app.accounts a ON a.id = g.account_id AND a.active = TRUE
           WHERE l.school_id = s.school_id AND l.student_id = s.id AND l.status = 'ACTIVE'
             AND l.valid_from <= $10::date AND (l.valid_to IS NULL OR l.valid_to >= $10::date)
         ))
       LIMIT ${MAX_FLYER_BATCH_STUDENTS + 1}`,
      [
        schoolId, year.id, year.roster_day, input.studentId ?? null, input.studentId ? null : input.sectionId ?? null,
        input.levelId ?? null, input.gradeId ?? null, now, Boolean(input.studentId) || input.mode === 'ALL_STUDENTS', today,
        input.shiftId ?? null,
      ]
    );
    if (input.studentId && !result.rows.length) {
      throw new NotFoundError('El estudiante no pertenece al padrón de este año lectivo.');
    }
    if (result.rows.length > MAX_FLYER_BATCH_STUDENTS) {
      throw new ValidationError('El lote supera los ' + MAX_FLYER_BATCH_STUDENTS + ' volantes. Filtra por grado o sección.');
    }

    const order = new Intl.Collator('es-PE', { numeric: true, sensitivity: 'base' });
    const ordered = result.rows.sort((a, b) =>
      order.compare(a.level_name, b.level_name) || order.compare(a.grade_name, b.grade_name) ||
      order.compare(a.section_name, b.section_name) || order.compare(a.family_names, b.family_names) ||
      order.compare(a.given_names, b.given_names) || order.compare(a.code, b.code) || a.id.localeCompare(b.id)
    );
    const students: FlyerStudent[] = ordered.map(row => ({
      studentId: row.id,
      sectionId: row.section_id,
      levelName: row.level_name,
      gradeName: row.grade_name,
      sectionName: row.section_name,
      studentCode: row.code,
      studentName: (row.given_names + ' ' + row.family_names).trim() || row.code,
      sectionLabel: formatSectionLabel(row),
      replacesPendingCode: row.replaces_pending_code,
    }));
    const [first] = ordered;
    let scopeLabel = input.archiveBySection ? 'Todo el colegio' : 'Todo el padrón';
    if (first) {
      if (input.studentId) scopeLabel = first.code;
      else if (input.sectionId) scopeLabel = formatSectionLabel(first);
      else if (input.gradeId) scopeLabel = first.level_name + ' · ' + first.grade_name;
      else if (input.levelId) scopeLabel = first.level_name;
      else if (input.shiftId) scopeLabel = first.shift_name || 'Turno';
    }

    return {
      academicYearId: year.id,
      academicYearName: year.name,
      scopeLabel,
      students,
      pageCount: students.length,
      sectionCount: new Set(students.map(student => student.sectionId)).size,
      fingerprint: computeCanonicalRequestHash({
        schoolId, yearId: year.id, rosterDay: year.roster_day, students,
        levelId: input.levelId ?? null, gradeId: input.gradeId ?? null,
        sectionId: input.sectionId ?? null, studentId: input.studentId ?? null, mode: input.mode,
        shiftId: input.shiftId ?? null, archiveBySection: Boolean(input.archiveBySection),
      }),
    };
  }

  async previewFamilyFlyers(actorId: string, schoolId: string, input: IssueFamilyFlyersInput) {
    await this.assertAdminAccess(actorId, schoolId);
    return this.selectFamilyFlyers(this.pool, schoolId, input, this.clock.todaySchoolDay(), this.clock.now());
  }

  /** Issues codes and saves their printable batch in the same transaction. */
  async issueFamilyFlyers(
    actorId: string,
    schoolId: string,
    rawInput: IssueFamilyFlyersInput,
    origin: string,
    correlationId?: string,
    transaction?: PoolClient
  ): Promise<IssuedFamilyFlyersResult> {
    const input = IssueFamilyFlyersInputSchema.parse(rawInput);
    const today = this.clock.todaySchoolDay();
    const now = this.clock.now();
    const expiresAt = new Date(now.getTime() + FLYER_TTL_MS);
    const corrId = correlationId || randomUUID();

    return withFamilyTransaction(this.pool, async (client) => {
      await this.assertAdminTx(client, actorId, schoolId, today);
      await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', ['family-school:' + schoolId]);

      const selection = await this.selectFamilyFlyers(client, schoolId, input, today, now);
      if ((input.previewFingerprint || input.levelId || input.gradeId || input.academicYearId ||
        input.shiftId || input.archiveBySection) &&
          input.previewFingerprint !== selection.fingerprint) {
        throw new ConflictError('La selección cambió. Revisa de nuevo los estudiantes del lote.', 'FLYER_PREVIEW_STALE');
      }
      const { academicYearId, academicYearName, scopeLabel } = selection;
      if (!academicYearId || !academicYearName || !selection.students.length) {
        throw new ValidationError('No hay estudiantes para generar volantes con estos filtros.');
      }

      const school = await client.query<{ name: string }>('SELECT name FROM app.schools WHERE id = $1', [schoolId]);
      const schoolName = school.rows[0]?.name || 'Institución educativa';
      const batchId = randomUUID();
      const name = (academicYearName + '-' + scopeLabel).normalize('NFD')
        .replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9]+/gu, '-').replace(/^-+|-+$/gu, '').slice(0, 100);
      const fileName = 'volantes-familiares-' + name + '-' + batchId.slice(0, 8) + (input.archiveBySection ? '.zip' : '.pdf');
      const safeOrigin = origin.replace(/\/+$/, '');
      const generated = selection.students.map(student => ({ ...student, ...generateFamilyActivationCode() }));
      const flyerItems: FamilyFlyerItem[] = generated.map(student => ({
        schoolName,
        academicYearName,
        studentName: student.studentName,
        studentCode: student.studentCode,
        sectionLabel: student.sectionLabel,
        rawCode: student.rawCode,
        qrPayload: safeOrigin + '/access?flow=family#code=' + student.rawCode,
        expiresAt,
      }));
      // The existing authenticated envelope protects either artifact format.
      const pdfBuffer = input.archiveBySection ? familyFlyerArchive(flyerItems, generated) : generateFamilyFlyersPdf(flyerItems);
      const encryptedPdf = sealFamilyFlyerPdf(pdfBuffer, this.flyerSecret, schoolId, batchId);
      const studentIds = generated.map(row => row.studentId);

      await client.query(
        `UPDATE app.family_activation_codes SET revoked_at = $1
         WHERE school_id = $2 AND student_id = ANY($3::uuid[])
           AND consumed_at IS NULL AND revoked_at IS NULL`,
        [now, schoolId, studentIds]
      );
      await client.query(
        `INSERT INTO app.family_activation_codes
           (school_id, student_id, code_hint, code_hash, created_by, expires_at, created_at)
         SELECT $1, student_id, code_hint, code_hash, $2, $3, $4
         FROM unnest($5::uuid[], $6::text[], $7::text[]) AS codes(student_id, code_hint, code_hash)`,
        [schoolId, actorId, expiresAt, now, studentIds, generated.map(row => row.codeHint), generated.map(row => row.codeHash)]
      );
      await client.query(
        `INSERT INTO app.family_flyer_batches (
           id, school_id, academic_year_id, created_by, scope_label, file_name, generated_count,
           issued_at, expires_at, encrypted_pdf
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
        [batchId, schoolId, academicYearId, actorId, scopeLabel, fileName,
          generated.length, now, expiresAt, encryptedPdf]
      );
      await client.query(
        `INSERT INTO app.audit_events (
           school_id, actor_id, action, object_type, object_id, correlation_id, reason, details
         ) VALUES ($1, $2, 'FAMILY_FLYER_BATCH_ISSUED', 'SCHOOL', $3, $4, 'Generación de volantes QR familiares (DEC-23)', $5)`,
        [schoolId, actorId, schoolId, corrId, JSON.stringify({
          batchId, academicYearId, generatedCount: generated.length,
          levelId: input.levelId ?? null, gradeId: input.gradeId ?? null,
          sectionId: input.sectionId ?? null, studentId: input.studentId ?? null, mode: input.mode,
          shiftId: input.shiftId ?? null, format: input.archiveBySection ? 'ZIP' : 'PDF',
        })]
      );

      const batch = {
        id: batchId, scopeLabel, fileName, generatedCount: generated.length,
        issuedAt: now.toISOString(), expiresAt: expiresAt.toISOString(),
      };
      return {
        batch, generatedCount: batch.generatedCount, expiresAt: batch.expiresAt, pdfBuffer,
        items: generated.map(({ studentId, studentCode, codeHint }) => ({ studentId, studentCode, codeHint })),
      };
    }, transaction);
  }

  async readFamilyFlyerBatch(actorId: string, schoolId: string, batchId: string) {
    await this.assertAdminAccess(actorId, schoolId);
    const year = await this.familyRosterYear(this.pool, schoolId);
    const { rows } = await this.pool.query<Pick<FamilyFlyerBatchRow, 'file_name'> & { encrypted_pdf: Buffer }>(
      `SELECT file_name, encrypted_pdf FROM app.family_flyer_batches
       WHERE id = $1 AND school_id = $2 AND academic_year_id = $3 AND expires_at > $4`,
      [batchId, schoolId, year.id, this.clock.now()]
    );
    const [row] = rows;
    if (!row) throw new NotFoundError('El lote no está disponible para el año lectivo vigente o ya venció.');
    return {
      fileName: row.file_name,
      pdfBuffer: openFamilyFlyerPdf(row.encrypted_pdf, this.flyerSecret, schoolId, batchId),
    };
  }

  async revokeFamilyCode(
    actorId: string,
    schoolId: string,
    codeId: string,
    rawInput: RevokeFamilyCodeInput,
    correlationId: string = randomUUID(),
    transaction?: PoolClient
  ): Promise<Ack> {
    const input = RevokeFamilyCodeInputSchema.parse(rawInput);
    return withFamilyTransaction(this.pool, async (client) => {
      await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`family-school:${schoolId}`]);
      await this.assertAdminTx(client, actorId, schoolId, this.clock.todaySchoolDay(), true);
      const revoked = await client.query(
        `UPDATE app.family_activation_codes SET revoked_at = $3
         WHERE school_id = $1 AND id = $2 AND revoked_at IS NULL AND consumed_at IS NULL AND expires_at > $3
         RETURNING student_id`,
        [schoolId, codeId, this.clock.now()]
      );
      if (!revoked.rows[0]) {
        const found = await client.query('SELECT 1 FROM app.family_activation_codes WHERE school_id = $1 AND id = $2', [schoolId, codeId]);
        if (!found.rowCount) throw new NotFoundError('Código familiar no encontrado en la institución.');
        throw new ConflictError('El código familiar ya no está pendiente.');
      }
      await client.query(
        `INSERT INTO app.audit_events (school_id, actor_id, action, object_type, object_id, correlation_id, reason, details)
         VALUES ($1, $2, 'FAMILY_CODE_REVOKED', 'FAMILY_ACTIVATION_CODE', $3, $4, $5, $6)`,
        [schoolId, actorId, codeId, correlationId, input.reason, JSON.stringify({ studentId: revoked.rows[0].student_id })]
      );
      return { status: 'OK', resourceId: codeId };
    }, transaction);
  }

  /**
   * Auto-registro público de apoderado mediante código QR de un solo uso (POST /api/v1/access/family-code).
   * - Cada volante autoriza exclusivamente el student_id impreso en ese volante (cero acceso cruzado).
   * - Si el correo ya posee cuenta en este mismo colegio, exige validar la contraseña actual antes de sumar un hermano.
   * - Bloquea colisiones cross-school y cuentas suspendidas sin sobrescribir contraseñas ajenas.
   */
  async redeemFamilyCode(rawInput: FamilyCodeRedeemInput, correlationId?: string): Promise<Ack> {
    const input = FamilyCodeRedeemSchema.parse(rawInput);
    const normalizedCode = normalizeFamilyCode(input.code);
    const codeHash = createHash('sha256').update(normalizedCode).digest('hex');
    const email = input.email.trim().toLowerCase();
    const phone = normalizePeruPhone(input.phone);
    if (!phone) {
      throw new ValidationError('Ingresa un número de celular válido.');
    }
    const givenNames = input.givenNames.trim();
    const familyNames = input.familyNames.trim();
    const relationship = normalizeRelationshipLabel(input.relationship);
    const now = this.clock.now();
    const today = this.clock.todaySchoolDay();
    const corrId = correlationId || randomUUID();

    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');

      // 1. Bloquear correo en el mismo orden canónico que invite/manual/import
      await client.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`, [`family-email:${email}`]);
      await client.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`, [`auth-invite-email:${email}`]);

      // Resolve the school without holding a code-row lock. Issuance and redemption
      // both take the school lock before touching activation-code rows.
      const scope = await client.query(`SELECT school_id FROM app.family_activation_codes WHERE code_hash = $1`, [codeHash]);
      if (scope.rows.length === 0) {
        throw new ValidationError('El código del volante familiar no es válido.');
      }
      const schoolId = String(scope.rows[0].school_id);
      await client.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`, [`family-school:${schoolId}`]);

      const codeRes = await client.query(
        `SELECT id, student_id, expires_at, consumed_at, revoked_at
         FROM app.family_activation_codes
         WHERE code_hash = $1 AND school_id = $2
         FOR UPDATE`,
        [codeHash, schoolId]
      );
      if (codeRes.rows.length === 0) {
        throw new ValidationError('El código del volante familiar no es válido.');
      }
      const codeRow = codeRes.rows[0];
      const studentId = String(codeRow.student_id);

      if (codeRow.consumed_at !== null) {
        throw new ConflictError('Este código familiar ya fue utilizado.');
      }
      if (codeRow.revoked_at !== null) {
        throw new ValidationError('Este código familiar ya no está vigente. Solicita un volante en el colegio.');
      }
      if (new Date(codeRow.expires_at).getTime() <= now.getTime()) {
        throw new ValidationError('Este código familiar ha vencido. Solicita un nuevo volante en el colegio.');
      }

      const activeCheck = await client.query(
        `SELECT 1
         FROM app.students st
         JOIN app.schools sc ON sc.id = st.school_id AND sc.status = 'ACTIVE'
         WHERE st.id = $1 AND st.school_id = $2 AND st.status = 'ACTIVE'`,
        [studentId, schoolId]
      );
      if (activeCheck.rows.length === 0) {
        throw new ForbiddenError('El registro familiar no se encuentra habilitado para este estudiante.');
      }

      // 3. Resolver o crear cuenta verificando propiedad si el correo ya existe
      const accRes = await client.query(
        `SELECT id, active, password_hash
         FROM app.accounts
         WHERE LOWER(email) = $1
         FOR UPDATE`,
        [email]
      );

      let accountId: string;
      if (accRes.rows.length === 0) {
        const hashedPassword = this.authService.hashPassword(input.password);
        const newAcc = await client.query(
          `INSERT INTO app.accounts (
             auth_provider, auth_subject, email, given_names, family_names, active, session_epoch, password_hash
           ) VALUES ('LOCAL', $1, $2, $3, $4, TRUE, 1, $5)
           RETURNING id`,
          [email, email, givenNames, familyNames, hashedPassword]
        );
        accountId = String(newAcc.rows[0].id);
      } else {
        const existingAcc = accRes.rows[0];
        const foreignSchoolRes = await client.query(
          `SELECT 1 FROM app.account_roles WHERE account_id = $1 AND school_id <> $2
           UNION ALL
           SELECT 1 FROM app.guardians WHERE account_id = $1 AND school_id <> $2
           LIMIT 1`,
          [existingAcc.id, schoolId]
        );
        if (foreignSchoolRes.rows.length > 0) {
          throw new ConflictError('La cuenta asociada a este correo pertenece a otra institución.');
        }
        if (!existingAcc.active) {
          throw new ForbiddenError('La cuenta asociada a este correo se encuentra suspendida.');
        }
        if (!existingAcc.password_hash || !this.authService.verifyPassword(input.password, String(existingAcc.password_hash))) {
          throw new ConflictError(
            'Ya existe una cuenta registrada con este correo. Escribe tu contraseña actual para vincular a otro hijo.'
          );
        }
        accountId = String(existingAcc.id);
      }

      await client.query(
        `INSERT INTO app.account_roles (account_id, school_id, role, valid_from)
         SELECT $1::uuid, $2::uuid, 'GUARDIAN'::varchar, $3::date
         WHERE NOT EXISTS (
           SELECT 1 FROM app.account_roles
           WHERE account_id = $1::uuid
             AND school_id = $2::uuid
             AND role = 'GUARDIAN'
             AND (valid_to IS NULL OR valid_to >= $3::date)
         )`,
        [accountId, schoolId, today]
      );

      // 4. Resolver o crear ficha de apoderado de esta cuenta sin heredar vínculos ajenos no verificados
      const ownGuardianRes = await client.query(
        `SELECT id
         FROM app.guardians
         WHERE school_id = $1 AND account_id = $2
         LIMIT 1
         FOR UPDATE`,
        [schoolId, accountId]
      );

      let guardianId: string;
      if (ownGuardianRes.rows.length > 0) {
        guardianId = String(ownGuardianRes.rows[0].id);
        await client.query(
          `UPDATE app.guardians
           SET status = 'ACTIVE',
               phone = COALESCE($1, phone),
               email = $2,
               version = version + 1,
               updated_at = NOW()
           WHERE id = $3`,
          [phone, email, guardianId]
        );
      } else {
        // Solo reutilizar una ficha precargada sin cuenta si su único vínculo activo es exactamente este mismo estudiante
        const safePreloadedRes = await client.query(
          `SELECT g.id
           FROM app.guardians g
           JOIN app.guardian_student_links l ON l.guardian_id = g.id AND l.school_id = g.school_id
           WHERE g.school_id = $1::uuid
             AND g.account_id IS NULL
             AND g.status = 'ACTIVE'
             AND l.student_id = $2::uuid
             AND l.status = 'ACTIVE'
             AND (LOWER(g.email) = $3 OR g.phone = $4)
             AND NOT EXISTS (
               SELECT 1 FROM app.guardian_student_links l2
               WHERE l2.guardian_id = g.id
                 AND l2.student_id <> $2::uuid
                 AND l2.status = 'ACTIVE'
             )
           LIMIT 1
           FOR UPDATE OF g`,
          [schoolId, studentId, email, phone]
        );

        if (safePreloadedRes.rows.length > 0) {
          guardianId = String(safePreloadedRes.rows[0].id);
          await client.query(
            `UPDATE app.guardians
             SET account_id = $1,
                 given_names = $2,
                 family_names = $3,
                 phone = $4,
                 email = $5,
                 version = version + 1,
                 updated_at = NOW()
             WHERE id = $6`,
            [accountId, givenNames, familyNames, phone, email, guardianId]
          );
        } else {
          const insGua = await client.query(
            `INSERT INTO app.guardians (
               school_id, account_id, given_names, family_names, document_type, phone, email, status, version, created_by
             ) VALUES ($1, $2, $3, $4, 'DNI', $5, $6, 'ACTIVE', 1, $7)
             RETURNING id`,
            [schoolId, accountId, givenNames, familyNames, phone, email, accountId]
          );
          guardianId = String(insGua.rows[0].id);
        }
      }

      // 5. Crear o actualizar el vínculo exclusivamente para el studentId del volante
      const existingLinkRes = await client.query(
        `SELECT id
         FROM app.guardian_student_links
         WHERE school_id = $1 AND guardian_id = $2 AND student_id = $3 AND status = 'ACTIVE'
         LIMIT 1
         FOR UPDATE`,
        [schoolId, guardianId, studentId]
      );

      const hasPrimaryRes = await client.query(
        `SELECT 1
         FROM app.guardian_student_links
         WHERE school_id = $1 AND student_id = $2 AND status = 'ACTIVE' AND is_primary_contact = TRUE
         LIMIT 1`,
        [schoolId, studentId]
      );
      const makePrimary = hasPrimaryRes.rows.length === 0;

      let linkId: string;
      if (existingLinkRes.rows.length > 0) {
        linkId = String(existingLinkRes.rows[0].id);
        await client.query(
          `UPDATE app.guardian_student_links
           SET relationship = $1,
               valid_to = NULL,
               version = version + 1,
               updated_at = NOW()
           WHERE id = $2`,
          [relationship, linkId]
        );
      } else {
        const insLink = await client.query(
          `INSERT INTO app.guardian_student_links (
             school_id, guardian_id, student_id, relationship, is_primary_contact, valid_from, status, version, created_by
           ) VALUES ($1, $2, $3, $4, $5, $6::date, 'ACTIVE', 1, $7)
           RETURNING id`,
          [schoolId, guardianId, studentId, relationship, makePrimary, today, accountId]
        );
        linkId = String(insLink.rows[0].id);
      }

      await client.query(
        `UPDATE app.family_activation_codes
         SET consumed_at = $1,
             consumed_by_guardian_id = $2
         WHERE id = $3`,
        [now, guardianId, codeRow.id]
      );

      await client.query(
        `INSERT INTO app.audit_events (
           school_id, actor_id, action, object_type, object_id, correlation_id, reason, details
         ) VALUES ($1, $2, 'FAMILY_CODE_REDEEMED', 'GUARDIAN_STUDENT_LINK', $3, $4, 'Auto-activación familiar por volante QR (DEC-23)', $5)`,
        [
          schoolId,
          accountId,
          linkId,
          corrId,
          JSON.stringify({
            guardianId,
            studentId,
            relationship,
            activationCodeId: codeRow.id,
          }),
        ]
      );

      await client.query('COMMIT');
      return { status: 'OK', resourceId: linkId, version: 1 };
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  private async evaluateGuardianSpreadsheet(
    queryRunner: Pick<Pool, 'query'> | PoolClient,
    schoolId: string,
    fileInput: GuardianImportFileInput
  ): Promise<{
    preview: GuardianImportPreviewResult;
    groups: GuardianImportGroup[];
  }> {
    const { input, sheet: parsed } = parseGuardianImport(fileInput);
    const {
      studentCode: colStudentCode, studentDocument: colStudentDoc,
      guardianGivenNames: colGiven, guardianFamilyNames: colFamily, guardianFullName: colFullName,
      relationship: colRel, guardianPhone: colPhone, guardianEmail: colEmail,
      guardianDocument: colGuardianDoc, isPrimaryContact: colPrimary,
    } = resolveGuardianImportColumns(parsed.headers, input.columnMapping);

    if (!colStudentCode && !colStudentDoc) {
      throw new ValidationError(
        'El archivo debe incluir la columna codigo_estudiante (o dni_estudiante) para identificar sin ambigüedad a cada alumno.'
      );
    }
    if (!colFullName && (!colGiven || !colFamily)) {
      throw new ValidationError(
        'El archivo debe incluir nombres_apoderado y apellidos_apoderado (o nombre_apoderado).'
      );
    }

    const rosterYear = await this.familyRosterYear(queryRunner, schoolId);
    const stuRes = await queryRunner.query(
      `SELECT s.id, s.code, s.document_number, s.given_names, s.family_names
       FROM app.students s ${annualFamilyEnrollment(2, 3)}
       WHERE s.school_id = $1 AND s.status = 'ACTIVE'`,
      [schoolId, rosterYear.id, rosterYear.roster_day]
    );
    const studentByCode = new Map<string, any>();
    const studentsByDoc = new Map<string, any[]>();
    for (const s of stuRes.rows) {
      studentByCode.set(String(s.code).trim().toUpperCase(), s);
      if (s.document_number) {
        const docKey = String(s.document_number).trim().toUpperCase();
        const arr = studentsByDoc.get(docKey) || [];
        arr.push(s);
        studentsByDoc.set(docKey, arr);
      }
    }

    const existingGuaRes = await queryRunner.query(
      `SELECT g.id, g.version, LOWER(g.email) AS email_lc, g.document_number, g.phone,
              COALESCE(JSONB_AGG(JSONB_BUILD_OBJECT('id', l.id, 'studentId', l.student_id, 'version', l.version)
                ORDER BY l.id) FILTER (WHERE l.status = 'ACTIVE'), '[]') AS active_links
       FROM app.guardians g
       LEFT JOIN app.guardian_student_links l ON l.guardian_id = g.id AND l.school_id = g.school_id
       WHERE g.school_id = $1 AND g.status = 'ACTIVE'
       GROUP BY g.id`,
      [schoolId]
    );

    const existingGuardians = existingGuaRes.rows.map((guardian) => ({
      id: String(guardian.id),
      version: Number(guardian.version),
      email: guardian.email_lc ? String(guardian.email_lc).trim() : null,
      guardianDoc: guardian.document_number ? String(guardian.document_number).trim().toUpperCase() : null,
      phone: normalizePeruPhone(guardian.phone),
      links: guardian.active_links as GuardianImportGroup['existingLinks'],
    }));

    const candidateEmails = new Set<string>();
    for (const r of parsed.rows) {
      const rawEmail = colEmail ? String(r[colEmail] || '').trim().toLowerCase() : '';
      if (rawEmail && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(rawEmail)) {
        candidateEmails.add(rawEmail);
      }
    }
    const foreignEmails = new Set<string>();
    if (candidateEmails.size > 0) {
      const foreignRes = await queryRunner.query(
        `SELECT LOWER(a.email) AS email_lc
         FROM app.accounts a
         WHERE LOWER(a.email) = ANY($1::text[])
           AND (
             EXISTS (SELECT 1 FROM app.account_roles ar WHERE ar.account_id = a.id AND ar.school_id <> $2)
             OR EXISTS (SELECT 1 FROM app.guardians g WHERE g.account_id = a.id AND g.school_id <> $2)
           )`,
        [Array.from(candidateEmails), schoolId]
      );
      for (const fr of foreignRes.rows) {
        foreignEmails.add(String(fr.email_lc));
      }
    }

    const previewRows: GuardianImportPreviewRow[] = [];
    const candidates: ValidatedImportCandidate[] = [];

    parsed.rows.forEach((raw, idx) => {
      const rowNumber = idx + 2;
      const rawCode = colStudentCode ? String(raw[colStudentCode] || '').trim() : '';
      const rawStuDoc = colStudentDoc ? String(raw[colStudentDoc] || '').trim() : '';

      let givenNames = colGiven ? String(raw[colGiven] || '').trim() : '';
      let familyNames = colFamily ? String(raw[colFamily] || '').trim() : '';
      if ((!givenNames || !familyNames) && colFullName) {
        const full = String(raw[colFullName] || '').trim().replace(/\s+/g, ' ');
        const parts = full.split(' ').filter(Boolean);
        if (parts.length >= 2) {
          givenNames = givenNames || parts.slice(0, Math.ceil(parts.length / 2)).join(' ');
          familyNames = familyNames || parts.slice(Math.ceil(parts.length / 2)).join(' ');
        } else if (parts.length === 1) {
          givenNames = givenNames || parts[0];
          familyNames = familyNames || 'Apoderado';
        }
      }
      const displayName = `${givenNames} ${familyNames}`.trim() || 'Sin nombre';
      const relationship = normalizeRelationshipLabel(colRel ? raw[colRel] : '');
      const rawPhone = colPhone ? String(raw[colPhone] || '').trim() : '';
      const rawEmail = colEmail ? String(raw[colEmail] || '').trim().toLowerCase() : '';
      const rawGuaDoc = colGuardianDoc ? String(raw[colGuardianDoc] || '').trim().toUpperCase() : '';
      const rawPrim = colPrimary ? String(raw[colPrimary] || '').trim().toLowerCase() : '';
      const isPrimaryContact = rawPrim === '' || ['si', 'sí', 'true', '1', 'x', 'yes'].includes(rawPrim);

      const reject = (studentCodeLabel: string, studentLabel: string, reason: string) => {
        previewRows.push({
          rowNumber,
          status: 'REJECTED',
          studentId: null,
          studentCode: studentCodeLabel || '—',
          studentLabel,
          guardianDisplayName: displayName,
          relationship,
          phone: rawPhone || null,
          email: rawEmail || null,
          siblingCount: 0,
          message: reason,
        });
      };

      // 1. Emparejamiento estricto por código o documento exacto (prohibido adivinar por apellido)
      let matchedStudent: any = null;
      if (rawCode) {
        matchedStudent = studentByCode.get(rawCode.toUpperCase()) || null;
        if (!matchedStudent) {
          return reject(rawCode, 'Código no encontrado en el padrón activo', `El código ${rawCode} no existe en el padrón activo.`);
        }
        if (rawStuDoc && String(matchedStudent.document_number ?? '').trim().toUpperCase() !== rawStuDoc.toUpperCase()) {
          return reject(rawCode, `${matchedStudent.given_names} ${matchedStudent.family_names}`, 'El código y el documento del estudiante no coinciden.');
        }
      } else if (rawStuDoc) {
        const docMatches = studentsByDoc.get(rawStuDoc.toUpperCase()) || [];
        if (docMatches.length === 0) {
          return reject(rawStuDoc, 'Documento no encontrado en el padrón activo', `El documento ${rawStuDoc} no corresponde a un estudiante activo.`);
        }
        if (docMatches.length > 1) {
          return reject(rawStuDoc, 'Documento duplicado', 'Documento ambiguo; indica codigo_estudiante.');
        }
        matchedStudent = docMatches[0];
      } else {
        return reject('—', 'Sin identificador de estudiante', 'Falta codigo_estudiante o dni_estudiante (no se vincula por apellido).');
      }

      const studentId = String(matchedStudent.id);
      const studentCode = String(matchedStudent.code);
      const studentLabel = `${matchedStudent.given_names || ''} ${matchedStudent.family_names || ''}`.trim() || studentCode;

      if (!givenNames || !familyNames) {
        return reject(studentCode, studentLabel, 'Ingresa nombres y apellidos completos del apoderado.');
      }

      let phone: string | null = null;
      if (rawPhone) {
        if (!/^[+0-9 ()-]{7,25}$/.test(rawPhone)) {
          return reject(studentCode, studentLabel, 'Formato de celular inválido.');
        }
        phone = normalizePeruPhone(rawPhone);
      }

      let email: string | null = null;
      if (rawEmail) {
        if (rawEmail.length > 255 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(rawEmail)) {
          return reject(studentCode, studentLabel, 'Formato de correo electrónico inválido.');
        }
        if (foreignEmails.has(rawEmail)) {
          return reject(studentCode, studentLabel, 'El correo pertenece a otra institución.');
        }
        email = rawEmail;
      }

      if (!phone && !email && !rawGuaDoc) {
        return reject(studentCode, studentLabel, 'Indica al menos celular, correo o documento del apoderado.');
      }

      candidates.push({
        rowNumber,
        studentId,
        studentCode,
        studentLabel,
        givenNames,
        familyNames,
        relationship,
        phone,
        email,
        guardianDoc: rawGuaDoc || null,
        isPrimaryContact,
      });

      previewRows.push({
        rowNumber,
        status: 'READY',
        studentId,
        studentCode,
        studentLabel,
        guardianDisplayName: displayName,
        relationship,
        phone,
        email,
        siblingCount: 1,
        message: 'Listo para vincular',
      });
    });

    // Use the same identity components in preview and commit, including rows with partial contact details.
    const identityParent = new Map<string, string>();
    function identityRoot(key: string): string {
      let root = key;
      while (identityParent.has(root)) root = identityParent.get(root)!;
      if (root !== key) identityParent.set(key, root);
      return root;
    }
    for (const identity of [...existingGuardians, ...candidates]) {
      const roots = guardianIdentityKeys(identity).map(identityRoot);
      for (const root of roots.slice(1)) {
        if (root !== roots[0]) identityParent.set(root, roots[0]);
      }
    }

    const groupCandidates = new Map<string, ValidatedImportCandidate[]>();
    for (const candidate of candidates) {
      const key = identityRoot(guardianIdentityKeys(candidate)[0]);
      const links = groupCandidates.get(key) ?? [];
      links.push(candidate);
      groupCandidates.set(key, links);
    }
    const groupExisting = new Map<string, typeof existingGuardians>();
    for (const guardian of existingGuardians) {
      const [identifier] = guardianIdentityKeys(guardian);
      if (!identifier) continue;
      const key = identityRoot(identifier);
      const matches = groupExisting.get(key) ?? [];
      matches.push(guardian);
      groupExisting.set(key, matches);
    }

    const groups: GuardianImportGroup[] = [];
    let siblingsDetected = 0;
    let validLinks = 0;
    for (const [key, links] of groupCandidates) {
      const existing = groupExisting.get(key) ?? [];
      const documents = new Set([...existing, ...links].map((identity) => identity.guardianDoc).filter(Boolean));
      const ambiguous = existing.length > 1 || documents.size > 1;
      const uniqueStudents = new Set<string>();
      const accepted: ValidatedImportCandidate[] = [];
      for (const link of links) {
        const row = previewRows[link.rowNumber - 2];
        if (ambiguous || uniqueStudents.has(link.studentId)) {
          row.status = 'REJECTED';
          row.siblingCount = 0;
          row.message = ambiguous
            ? 'Los datos coinciden con más de un apoderado. Revisa el DNI, celular y correo.'
            : 'Vínculo duplicado en el mismo archivo.';
          continue;
        }
        uniqueStudents.add(link.studentId);
        accepted.push(link);
      }
      if (accepted.length === 0) continue;

      const existingLinks = existing[0]?.links ?? [];
      const siblingCount = new Set([...uniqueStudents, ...existingLinks.map((link) => link.studentId)]).size;
      for (const link of accepted) {
        const row = previewRows[link.rowNumber - 2];
        row.siblingCount = siblingCount;
        if (siblingCount > 1) {
          row.status = 'SIBLING_GROUP';
          row.message = `Agrupado automáticamente (${siblingCount} hermanos)`;
        }
      }
      if (siblingCount > 1) siblingsDetected += 1;
      validLinks += accepted.length;
      groups.push({
        existingGuardianId: existing[0]?.id ?? null,
        existingGuardianVersion: existing[0]?.version ?? null,
        existingLinks: existingLinks.filter((link) => uniqueStudents.has(link.studentId)),
        contact: {
          email: accepted.find((link) => link.email)?.email ?? null,
          guardianDoc: accepted.find((link) => link.guardianDoc)?.guardianDoc ?? null,
          phone: accepted.find((link) => link.phone)?.phone ?? null,
        },
        links: accepted,
      });
    }

    const rejectedCount = previewRows.filter((r) => r.status === 'REJECTED').length;
    return {
      preview: {
        fileName: input.fileName,
        summary: {
          totalRows: previewRows.length,
          validLinks,
          groupedGuardians: groups.length,
          siblingsDetected,
          rejectedRows: rejectedCount,
        },
        rows: previewRows,
        fingerprint: computeCanonicalRequestHash({ rows: previewRows, groups }),
      },
      groups,
    };
  }

  async inspectGuardianImport(actorId: string, schoolId: string, file: GuardianImportFileInput) {
    await this.assertAdminAccess(actorId, schoolId);
    const { sheet } = parseGuardianImport(file);
    const samples: Record<string, string[]> = {};
    for (const header of sheet.headers) {
      const vals: string[] = [];
      for (const row of sheet.rows.slice(0, 20)) {
        const v = String(row[header] ?? '').trim();
        if (v && !vals.includes(v)) {
          vals.push(v.slice(0, 48));
          if (vals.length >= 2) break;
        }
      }
      samples[header] = vals;
    }
    return {
      headers: sheet.headers,
      rowCount: sheet.rows.length,
      samples,
      suggestedMapping: resolveGuardianImportColumns(sheet.headers),
    };
  }

  /**
   * Vista previa sin escritura de importación Excel/CSV de apoderados (ST-10 / DEC-23).
   */
  async previewGuardianImport(
    actorId: string,
    schoolId: string,
    fileInput: GuardianImportFileInput
  ): Promise<GuardianImportPreviewResult> {
    await this.assertAdminAccess(actorId, schoolId);
    const { preview } = await this.evaluateGuardianSpreadsheet(this.pool, schoolId, fileInput);
    return preview;
  }

  /**
   * Confirmación transaccional de importación Excel/CSV con agrupación automática de hermanos (ST-10 / DEC-23).
   */
  async commitGuardianImport(
    actorId: string,
    schoolId: string,
    fileInput: GuardianImportFileInput,
    correlationId?: string,
    transaction?: PoolClient,
    expectedFingerprint?: string
  ): Promise<GuardianImportCommitResult> {
    const today = this.clock.todaySchoolDay();
    const corrId = correlationId || randomUUID();
    return withFamilyTransaction(this.pool, async (client) => {
      await this.assertAdminTx(client, actorId, schoolId, today);

      const initialEval = await this.evaluateGuardianSpreadsheet(client, schoolId, fileInput);
      if (initialEval.groups.length === 0 && expectedFingerprint === undefined) {
        throw new ValidationError('El archivo no contiene vínculos válidos para confirmar.');
      }

      // Bloquear correos ordenados antes del bloqueo de escuela (orden determinista libre de deadlocks)
      const sortedEmails = Array.from(
        new Set(initialEval.groups.flatMap((group) => group.links.map((link) => link.email)).filter((e): e is string => Boolean(e)))
      ).sort();
      for (const email of sortedEmails) {
        await client.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`, [`family-email:${email}`]);
      }
      await client.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`, [`family-school:${schoolId}`]);
      await this.assertAdminTx(client, actorId, schoolId, today, true);

      // Re-evaluar bajo el candado para garantizar consistencia total frente a escrituras concurrentes
      const { preview, groups } = await this.evaluateGuardianSpreadsheet(client, schoolId, fileInput);
      if (expectedFingerprint !== undefined && preview.fingerprint !== expectedFingerprint) {
        throw new ConflictError('La vista previa cambió. Revisa las coincidencias antes de confirmar.', 'IMPORT_PREVIEW_STALE');
      }
      if (groups.length === 0) {
        throw new ValidationError('El archivo no contiene vínculos válidos para confirmar.');
      }

      let createdGuardians = 0;
      let updatedGuardians = 0;
      let importedLinks = 0;

      const auditImportObject = (action: string, objectType: string, id: string, details: object) => client.query(
        `INSERT INTO app.audit_events (
           school_id, actor_id, action, object_type, object_id, correlation_id, reason, details
         ) VALUES ($1, $2, $3, $4, $5, $6, 'Importación masiva de apoderados y hermanos (DEC-23)', $7)`,
        [schoolId, actorId, action, objectType, id, corrId, JSON.stringify(details)]
      );

      for (const { existingGuardianId, existingGuardianVersion, existingLinks, contact, links } of groups) {
        const { givenNames, familyNames } = links[0];
        const { guardianDoc, phone, email } = contact;
        const guardian = existingGuardianId
          ? await client.query(
              `UPDATE app.guardians
               SET given_names = $1, family_names = $2, document_number = COALESCE($3, document_number),
                   phone = COALESCE($4, phone), email = COALESCE($5, email),
                   version = version + 1, updated_at = NOW()
               WHERE school_id = $6 AND id = $7 AND status = 'ACTIVE' AND version = $8
               RETURNING id, version`,
              [givenNames, familyNames, guardianDoc, phone, email, schoolId, existingGuardianId, existingGuardianVersion]
            )
          : await client.query(
              `INSERT INTO app.guardians (
                 school_id, given_names, family_names, document_type, document_number, phone, email, status, version, created_by
               ) VALUES ($1, $2, $3, 'DNI', $4, $5, $6, 'ACTIVE', 1, $7)
               RETURNING id, version`,
              [schoolId, givenNames, familyNames, guardianDoc, phone, email, actorId]
            );
        if (!guardian.rows[0]) {
          throw new ConflictError('La ficha de apoderado cambió. Revisa una nueva vista previa.', 'IMPORT_PREVIEW_STALE');
        }
        const guardianId = String(guardian.rows[0].id);
        await auditImportObject(existingGuardianId ? 'GUARDIAN_UPDATED' : 'GUARDIAN_CREATED', 'GUARDIAN', guardianId, {
          version: guardian.rows[0].version,
          fields: ['givenNames', 'familyNames', ...Object.keys(contact).filter((key) => contact[key as keyof GuardianImportIdentity])],
        });
        if (existingGuardianId) updatedGuardians += 1;
        else createdGuardians += 1;

        for (const { studentId, relationship, isPrimaryContact } of links) {
          const existingLink = await client.query(
            `SELECT id, version FROM app.guardian_student_links
             WHERE school_id = $1 AND guardian_id = $2 AND student_id = $3 AND status = 'ACTIVE'
             ORDER BY id LIMIT 1 FOR UPDATE`,
            [schoolId, guardianId, studentId]
          );
          const currentLink = existingLink.rows[0];
          const reviewedLink = existingLinks.find((link) => link.studentId === studentId);
          if (currentLink?.id !== reviewedLink?.id || currentLink?.version !== reviewedLink?.version) {
            throw new ConflictError('Un vínculo cambió. Revisa una nueva vista previa.', 'IMPORT_PREVIEW_STALE');
          }
          const linkId = currentLink?.id;
          const link = linkId
            ? await client.query(
                `UPDATE app.guardian_student_links
                 SET relationship = $1, is_primary_contact = $2, valid_to = NULL,
                     version = version + 1, updated_at = NOW()
                 WHERE id = $3 RETURNING id, version`,
                [relationship, isPrimaryContact, linkId]
              )
            : await client.query(
                `INSERT INTO app.guardian_student_links (
                   school_id, guardian_id, student_id, relationship, is_primary_contact, valid_from, status, version, created_by
                 ) VALUES ($1, $2, $3, $4, $5, $6::date, 'ACTIVE', 1, $7) RETURNING id, version`,
                [schoolId, guardianId, studentId, relationship, isPrimaryContact, today, actorId]
              );
          await auditImportObject(linkId ? 'GUARDIAN_LINK_UPDATED' : 'GUARDIAN_LINK_CREATED', 'GUARDIAN_STUDENT_LINK',
            String(link.rows[0].id), { guardianId, studentId, relationship, isPrimaryContact, version: link.rows[0].version });
          importedLinks += 1;
        }
      }

      await client.query(
        `INSERT INTO app.audit_events (
           school_id, actor_id, action, object_type, object_id, correlation_id, reason, details
         ) VALUES ($1, $2, 'GUARDIAN_IMPORT_COMMITTED', 'SCHOOL', $3, $4, 'Importación masiva de apoderados y hermanos (DEC-23)', $5)`,
        [
          schoolId,
          actorId,
          schoolId,
          corrId,
          JSON.stringify({
            fileName: preview.fileName,
            importedLinks,
            createdGuardians,
            updatedGuardians,
            rejectedRows: preview.summary.rejectedRows,
          }),
        ]
      );

      return {
        status: 'COMMITTED',
        fileName: preview.fileName,
        importedLinks,
        createdGuardians,
        updatedGuardians,
        rejectedRows: preview.summary.rejectedRows,
      };
    }, transaction);
  }

  /**
   * Registra un nuevo apoderado institucional (RF-FAM-01).
   */
  async createGuardian(
    actorId: string,
    schoolId: string,
    input: GuardianCreateInput,
    correlationId?: string
  ): Promise<Guardian> {
    await this.assertAdmin(actorId, schoolId);

    const givenNames = (input.givenNames || '').trim();
    const familyNames = (input.familyNames || '').trim();

    if (!givenNames || !familyNames) {
      throw new ValidationError('Nombres y apellidos del apoderado son campos obligatorios');
    }

    const docType = (input.documentType || 'DNI').trim();
    const docNumber = input.documentNumber ? input.documentNumber.trim() : null;
    const phone = input.phone ? input.phone.trim() : null;
    const email = input.email ? input.email.trim().toLowerCase() : null;

    const res = await this.pool.query(
      `INSERT INTO app.guardians (
         school_id, given_names, family_names, document_type, document_number, phone, email, status, version, created_by
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, 'ACTIVE', 1, $8)
       RETURNING id, school_id, account_id, given_names, family_names, document_type, document_number, phone, email, status, version, created_at, updated_at`,
      [schoolId, givenNames, familyNames, docType, docNumber, phone, email, actorId]
    );

    const guardian = res.rows[0];

    await this.pool.query(
      `INSERT INTO app.audit_events (
         school_id, actor_id, action, object_type, object_id, correlation_id, reason, details
       ) VALUES ($1, $2, 'GUARDIAN_CREATED', 'GUARDIAN', $3, $4, 'Registro de apoderado institucional', $5)`,
      [
        schoolId,
        actorId,
        guardian.id,
        correlationId || randomUUID(),
        JSON.stringify({ givenNames, familyNames, docType, docNumber, email }),
      ]
    );

    return this.mapRowToGuardian(guardian);
  }

  /**
   * Obtiene la ficha de un apoderado (RF-FAM-01).
   */
  async getGuardian(actorId: string, schoolId: string, guardianId: string): Promise<Guardian> {
    await this.assertAdmin(actorId, schoolId);

    const res = await this.pool.query(
      `SELECT id, school_id, account_id, given_names, family_names, document_type, document_number, phone, email, status, version, created_at, updated_at
       FROM app.guardians
       WHERE school_id = $1 AND id = $2`,
      [schoolId, guardianId]
    );

    if (res.rows.length === 0) {
      throw new NotFoundError('Apoderado no encontrado en la institución');
    }

    return this.mapRowToGuardian(res.rows[0]);
  }

  /**
   * Actualiza datos maestros de un apoderado con control de versión concurrente (RF-FAM-01).
   */
  async updateGuardian(
    actorId: string,
    schoolId: string,
    guardianId: string,
    input: GuardianUpdateInput,
    correlationId?: string
  ): Promise<Guardian> {
    await this.assertAdmin(actorId, schoolId);

    if (!input.reason || input.reason.trim().length < 10) {
      throw new ValidationError('El motivo de actualización debe tener al menos 10 caracteres');
    }

    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');

      const currentRes = await client.query(
        `SELECT id, school_id, given_names, family_names, document_type, document_number, phone, email, status, version
         FROM app.guardians
         WHERE school_id = $1 AND id = $2
         FOR UPDATE`,
        [schoolId, guardianId]
      );

      if (currentRes.rows.length === 0) {
        throw new NotFoundError('Apoderado no encontrado en la institución');
      }

      const current = currentRes.rows[0];
      if (current.version !== input.expectedVersion) {
        throw new ConflictError(
          `Conflicto de concurrencia: la versión del apoderado (${current.version}) no coincide con la esperada (${input.expectedVersion})`
        );
      }

      const givenNames = input.givenNames !== undefined ? input.givenNames.trim() : current.given_names;
      const familyNames = input.familyNames !== undefined ? input.familyNames.trim() : current.family_names;
      const docType = input.documentType !== undefined ? input.documentType.trim() : current.document_type;
      const docNumber = input.documentNumber !== undefined ? (input.documentNumber ? input.documentNumber.trim() : null) : current.document_number;
      const phone = input.phone !== undefined ? (input.phone ? input.phone.trim() : null) : current.phone;
      const email = input.email !== undefined ? (input.email ? input.email.trim().toLowerCase() : null) : current.email;

      const updateRes = await client.query(
        `UPDATE app.guardians
         SET given_names = $1, family_names = $2, document_type = $3, document_number = $4, phone = $5, email = $6,
             version = version + 1, updated_at = NOW()
         WHERE id = $7
         RETURNING id, school_id, account_id, given_names, family_names, document_type, document_number, phone, email, status, version, created_at, updated_at`,
        [givenNames, familyNames, docType, docNumber, phone, email, guardianId]
      );
      const updated = updateRes.rows[0];

      await client.query(
        `INSERT INTO app.audit_events (
           school_id, actor_id, action, object_type, object_id, correlation_id, reason, details
         ) VALUES ($1, $2, 'GUARDIAN_UPDATED', 'GUARDIAN', $3, $4, $5, $6)`,
        [
          schoolId,
          actorId,
          guardianId,
          correlationId || randomUUID(),
          input.reason.trim(),
          JSON.stringify({ givenNames, familyNames, docType, docNumber, phone, email, version: updated.version }),
        ]
      );

      await client.query('COMMIT');
      return this.mapRowToGuardian(updated);
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  /**
   * Lista apoderados registrados en la institución (RF-FAM-01).
   */
  async listGuardians(
    actorId: string,
    schoolId: string,
    query?: { search?: string; status?: 'ACTIVE' | 'INACTIVE'; limit?: number }
  ): Promise<Guardian[]> {
    await this.assertAdmin(actorId, schoolId);

    const conditions = ['school_id = $1'];
    const params: any[] = [schoolId];

    if (query?.status) {
      params.push(query.status);
      conditions.push(`status = $${params.length}`);
    }

    if (query?.search && query.search.trim().length > 0) {
      params.push(`%${query.search.trim()}%`);
      const idx = params.length;
      conditions.push(`(given_names ILIKE $${idx} OR family_names ILIKE $${idx} OR document_number ILIKE $${idx})`);
    }

    const limit = query?.limit || 50;
    params.push(limit);

    const res = await this.pool.query(
      `SELECT id, school_id, account_id, given_names, family_names, document_type, document_number, phone, email, status, version, created_at, updated_at
       FROM app.guardians
       WHERE ${conditions.join(' AND ')}
       ORDER BY family_names ASC, given_names ASC
       LIMIT $${params.length}`,
      params
    );

    return res.rows.map((r) => this.mapRowToGuardian(r));
  }

  /**
   * Crea y verifica formalmente un vínculo entre apoderado y estudiante (RF-FAM-01).
   */
  async createGuardianLink(
    actorId: string,
    schoolId: string,
    input: GuardianLinkCreateInput,
    correlationId?: string
  ): Promise<GuardianStudentLink> {
    await this.assertAdmin(actorId, schoolId);

    if (input.validTo && input.validFrom > input.validTo) {
      throw new ValidationError('La fecha de inicio de vigencia no puede ser posterior a la fecha de fin');
    }

    const guardianRes = await this.pool.query(
      `SELECT id, given_names, family_names FROM app.guardians WHERE school_id = $1 AND id = $2 AND status = 'ACTIVE'`,
      [schoolId, input.guardianId]
    );
    if (guardianRes.rows.length === 0) {
      throw new NotFoundError('Apoderado no encontrado en la institución');
    }
    const guardian = guardianRes.rows[0];

    const studentRes = await this.pool.query(
      `SELECT id, code, given_names, family_names FROM app.students WHERE school_id = $1 AND id = $2 AND status = 'ACTIVE'`,
      [schoolId, input.studentId]
    );
    if (studentRes.rows.length === 0) {
      throw new NotFoundError('Estudiante no encontrado en la institución');
    }
    const student = studentRes.rows[0];

    const relationship = input.relationship || 'LEGAL_GUARDIAN';
    const isPrimary = input.isPrimaryContact ?? false;

    const res = await this.pool.query(
      `INSERT INTO app.guardian_student_links (
         school_id, guardian_id, student_id, relationship, is_primary_contact, valid_from, valid_to, status, version, created_by
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, 'ACTIVE', 1, $8)
       RETURNING id, school_id, guardian_id, student_id, relationship, is_primary_contact, valid_from, valid_to, status, revocation_reason, version, created_at, updated_at`,
      [schoolId, input.guardianId, input.studentId, relationship, isPrimary, input.validFrom, input.validTo || null, actorId]
    );

    const link = res.rows[0];

    await this.pool.query(
      `INSERT INTO app.audit_events (
         school_id, actor_id, action, object_type, object_id, correlation_id, reason, details
       ) VALUES ($1, $2, 'GUARDIAN_LINK_CREATED', 'GUARDIAN_STUDENT_LINK', $3, $4, 'Verificación y formalización de vínculo apoderado-estudiante', $5)`,
      [
        schoolId,
        actorId,
        link.id,
        correlationId || randomUUID(),
        JSON.stringify({
          guardianId: input.guardianId,
          studentId: input.studentId,
          relationship,
          isPrimary,
          validFrom: input.validFrom,
        }),
      ]
    );

    return {
      ...this.mapRowToLink(link),
      guardianName: `${guardian.given_names} ${guardian.family_names}`,
      studentName: `${student.given_names} ${student.family_names}`,
      studentCode: student.code,
    };
  }

  /**
   * Revoca un vínculo familiar con motivo de auditoría y control de versión (RF-FAM-01).
   */
  async revokeGuardianLink(
    actorId: string,
    schoolId: string,
    linkId: string,
    input: { reason: string; expectedVersion: number },
    correlationId?: string,
    transaction?: PoolClient
  ): Promise<GuardianStudentLink> {
    const today = this.clock.todaySchoolDay();
    if (!input.reason || input.reason.trim().length < 10) {
      throw new ValidationError('El motivo de revocación debe tener al menos 10 caracteres');
    }

    return withFamilyTransaction(this.pool, async (client) => {
      await this.assertAdminTx(client, actorId, schoolId, today);

      const currentRes = await client.query(
        `SELECT id, school_id, guardian_id, student_id, relationship, is_primary_contact, valid_from, valid_to, status, revocation_reason, version
         FROM app.guardian_student_links
         WHERE school_id = $1 AND id = $2
         FOR UPDATE`,
        [schoolId, linkId]
      );

      if (currentRes.rows.length === 0) {
        throw new NotFoundError('Vínculo familiar no encontrado en la institución');
      }

      const current = currentRes.rows[0];

      if (current.status === 'REVOKED') {
        throw new ConflictError('El vínculo familiar ya fue revocado previamente');
      }

      if (current.version !== input.expectedVersion) {
        throw new ConflictError(
          `Conflicto de concurrencia: la versión del vínculo (${current.version}) no coincide con la esperada (${input.expectedVersion})`
        );
      }

      const updateRes = await client.query(
        `UPDATE app.guardian_student_links
         SET status = 'REVOKED', revocation_reason = $1, version = version + 1, updated_at = NOW(), revoked_by = $2
         WHERE id = $3
         RETURNING id, school_id, guardian_id, student_id, relationship, is_primary_contact, valid_from, valid_to, status, revocation_reason, version, created_at, updated_at`,
        [input.reason.trim(), actorId, linkId]
      );
      const updated = updateRes.rows[0];

      await client.query(
        `UPDATE app.telegram_notification_dispatches
         SET status = 'CANCELLED',
             error_code = 'GUARDIAN_LINK_REVOKED',
             error_message = 'Vínculo familiar revocado antes del despacho.',
             updated_at = NOW()
         WHERE school_id = $1
           AND guardian_id = $2
           AND student_id = $3
           AND status = 'PENDING'`,
        [schoolId, current.guardian_id, current.student_id]
      );

      await client.query(
        `INSERT INTO app.audit_events (
           school_id, actor_id, action, object_type, object_id, correlation_id, reason, details
         ) VALUES ($1, $2, 'GUARDIAN_LINK_REVOKED', 'GUARDIAN_STUDENT_LINK', $3, $4, $5, $6)`,
        [
          schoolId,
          actorId,
          linkId,
          correlationId || randomUUID(),
          input.reason.trim(),
          JSON.stringify({
            guardianId: current.guardian_id,
            studentId: current.student_id,
            version: updated.version,
          }),
        ]
      );

      return this.mapRowToLink(updated);
    }, transaction);
  }

  /**
   * Lista vínculos familiares con filtros por apoderado o estudiante (RF-FAM-01).
   */
  async listGuardianLinks(
    actorId: string,
    schoolId: string,
    filter: { guardianId?: string; studentId?: string; status?: 'ACTIVE' | 'REVOKED' }
  ): Promise<GuardianStudentLink[]> {
    await this.assertAdmin(actorId, schoolId);

    const conditions = ['l.school_id = $1'];
    const params: any[] = [schoolId];

    if (filter.guardianId) {
      params.push(filter.guardianId);
      conditions.push(`l.guardian_id = $${params.length}`);
    }

    if (filter.studentId) {
      params.push(filter.studentId);
      conditions.push(`l.student_id = $${params.length}`);
    }

    if (filter.status) {
      params.push(filter.status);
      conditions.push(`l.status = $${params.length}`);
    }

    const res = await this.pool.query(
      `SELECT l.id, l.school_id, l.guardian_id, l.student_id, l.relationship, l.is_primary_contact,
              l.valid_from, l.valid_to, l.status, l.revocation_reason, l.version, l.created_at, l.updated_at,
              g.given_names as guardian_given_names, g.family_names as guardian_family_names,
              s.code as student_code, s.given_names as student_given_names, s.family_names as student_family_names
       FROM app.guardian_student_links l
       JOIN app.guardians g ON g.id = l.guardian_id
       JOIN app.students s ON s.id = l.student_id
       WHERE ${conditions.join(' AND ')}
       ORDER BY l.created_at DESC`,
      params
    );

    return res.rows.map((r) => ({
      ...this.mapRowToLink(r),
      guardianName: `${r.guardian_given_names} ${r.guardian_family_names}`,
      studentName: `${r.student_given_names} ${r.student_family_names}`,
      studentCode: r.student_code,
    }));
  }

  private mapRowToGuardian(r: any): Guardian {
    return {
      id: r.id,
      schoolId: r.school_id,
      accountId: r.account_id || null,
      givenNames: r.given_names,
      familyNames: r.family_names,
      documentType: r.document_type,
      documentNumber: r.document_number || null,
      phone: r.phone || null,
      email: r.email || null,
      status: r.status,
      version: Number(r.version),
      createdAt: new Date(r.created_at).toISOString(),
      updatedAt: new Date(r.updated_at).toISOString(),
    };
  }

  private mapRowToLink(r: any): GuardianStudentLink {
    return {
      id: r.id,
      schoolId: r.school_id,
      guardianId: r.guardian_id,
      studentId: r.student_id,
      relationship: r.relationship,
      isPrimaryContact: Boolean(r.is_primary_contact),
      validFrom: typeof r.valid_from === 'string' ? r.valid_from : r.valid_from.toISOString().split('T')[0],
      validTo: r.valid_to ? (typeof r.valid_to === 'string' ? r.valid_to : r.valid_to.toISOString().split('T')[0]) : null,
      status: r.status,
      revocationReason: r.revocation_reason || null,
      version: Number(r.version),
      createdAt: new Date(r.created_at).toISOString(),
      updatedAt: new Date(r.updated_at).toISOString(),
    };
  }

  async editGuardianContact(
    actorId: string,
    schoolId: string,
    guardianId: string,
    rawInput: EditGuardianContactInput,
    correlationId: string = randomUUID(),
    transaction?: PoolClient
  ): Promise<Ack> {
    const input = EditGuardianContactInputSchema.parse(rawInput);
    const phone = normalizePeruPhone(input.phone);
    if (input.phone !== undefined && !/^\+51 9\d{2} \d{3} \d{3}$/.test(phone ?? '')) {
      throw new ValidationError('Ingresa un celular peruano válido.');
    }
    const today = this.clock.todaySchoolDay();
    return withFamilyTransaction(this.pool, async (client) => {
      await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`family-school:${schoolId}`]);
      await this.assertAdminTx(client, actorId, schoolId, today, true);
      const guardian = (await client.query(
        `SELECT version, phone, email FROM app.guardians
         WHERE school_id = $1 AND id = $2 AND status = 'ACTIVE' FOR UPDATE`,
        [schoolId, guardianId]
      )).rows[0];
      if (!guardian) throw new NotFoundError('Apoderado no encontrado en la institución.');
      if (guardian.version !== input.expectedVersion) {
        throw new ConflictError('El contacto cambió. Vuelve a abrir la ficha del apoderado.');
      }

      if (input.link) {
        const selection = input.link;
        const link = (await client.query(
          `SELECT student_id, version FROM app.guardian_student_links
           WHERE school_id = $1 AND guardian_id = $2 AND id = $3 AND status = 'ACTIVE'
             AND valid_from <= $4 AND (valid_to IS NULL OR valid_to >= $4) FOR UPDATE`,
          [schoolId, guardianId, selection.id, today]
        )).rows[0];
        if (!link) throw new NotFoundError('Vínculo familiar no encontrado en la institución.');
        if (link.version !== selection.expectedVersion) {
          throw new ConflictError('El vínculo cambió. Vuelve a abrir la ficha del apoderado.');
        }
        const changed = await client.query(
          `UPDATE app.guardian_student_links
           SET is_primary_contact = (id = $3 AND $4::boolean), version = version + 1, updated_at = NOW()
           WHERE school_id = $1 AND student_id = $2 AND status = 'ACTIVE'
             AND valid_from <= $5 AND (valid_to IS NULL OR valid_to >= $5)
             AND (id = $3 OR $4::boolean)
             AND is_primary_contact IS DISTINCT FROM (id = $3 AND $4::boolean)
           RETURNING id, guardian_id, is_primary_contact, version`,
          [schoolId, link.student_id, selection.id, selection.isPrimaryContact, today]
        );
        for (const updated of changed.rows) {
          await client.query(
            `INSERT INTO app.audit_events (school_id, actor_id, action, object_type, object_id, correlation_id, reason, details)
             VALUES ($1, $2, 'GUARDIAN_LINK_UPDATED', 'GUARDIAN_STUDENT_LINK', $3, $4, $5, $6)`,
            [schoolId, actorId, updated.id, correlationId, input.reason, JSON.stringify({
              guardianId: updated.guardian_id, studentId: link.student_id,
              isPrimaryContact: updated.is_primary_contact, version: updated.version,
            })]
          );
        }
      }

      const changes = [
        { type: 'PHONE' as const, value: phone, current: guardian.phone },
        { type: 'EMAIL' as const, value: input.email?.toLowerCase(), current: guardian.email },
      ];
      for (const { type, value, current } of changes) {
        if (!value || value === current) continue;
        const pending = await this.changeFamilyContact(actorId, schoolId, {
          guardianId, contactType: type, newValue: value, assistanceReason: input.reason,
        }, correlationId, client);
        await this.verifyFamilyContact(actorId, schoolId, {
          verificationId: pending.verificationId, assistanceReason: input.reason,
        }, correlationId, client);
      }
      return { status: 'OK', resourceId: guardianId };
    }, transaction);
  }

  /**
   * Inicia solicitud de cambio de teléfono o email de un apoderado (RF-FAM-02).
   */
  async changeFamilyContact(
    actorId: string,
    schoolId: string,
    input: ChangeFamilyContactInput,
    correlationId: string = randomUUID(),
    transaction?: PoolClient
  ): Promise<ChangeFamilyContactResult> {
    const db = transaction ?? this.pool;
    const today = this.clock.todaySchoolDay();
    const roleRes = await db.query(
      `SELECT r.role
       FROM app.account_roles r
       JOIN app.accounts a ON a.id = r.account_id AND a.active = TRUE
       JOIN app.schools s ON s.id = r.school_id AND s.status = 'ACTIVE'
       WHERE r.account_id = $1 AND r.school_id = $2
         AND r.valid_from <= $3 AND (r.valid_to IS NULL OR r.valid_to >= $3)`,
      [actorId, schoolId, today]
    );
    const roles = roleRes.rows.map((r: { role: string }) => r.role);
    const isAdmin = roles.includes('ADMIN');
    const isGuardian = roles.includes('GUARDIAN');

    if (!isAdmin && !isGuardian) {
      throw new ForbiddenError('No autorizado para modificar contactos de apoderados');
    }

    const guardianRes = await db.query(
      `SELECT * FROM app.guardians WHERE id = $1 AND school_id = $2`,
      [input.guardianId, schoolId]
    );
    if (guardianRes.rows.length === 0) {
      throw new NotFoundError('Apoderado no encontrado en la institución');
    }
    const guardian = guardianRes.rows[0];

    if (!isAdmin && guardian.account_id !== actorId) {
      throw new ForbiddenError('No autorizado para modificar los datos de otro apoderado');
    }

    if (isAdmin && input.assistanceReason !== undefined) {
      if (input.assistanceReason.trim().length < 10) {
        throw new ValidationError('El motivo de asistencia institucional debe tener al menos 10 caracteres');
      }
    }

    if (!['PHONE', 'EMAIL'].includes(input.contactType)) {
      throw new ValidationError(`Tipo de contacto inválido: ${input.contactType}`);
    }

    const trimmedValue = (input.newValue || '').trim();
    if (!trimmedValue) {
      throw new ValidationError('El valor del nuevo contacto no puede estar vacío');
    }

    if (input.contactType === 'PHONE') {
      if (trimmedValue.length < 6 || trimmedValue.length > 30) {
        throw new ValidationError('El número de teléfono debe tener entre 6 y 30 caracteres');
      }
    } else if (input.contactType === 'EMAIL') {
      const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
      if (!emailRegex.test(trimmedValue)) {
        throw new ValidationError('Formato de correo electrónico inválido');
      }
    }

    const verificationCode = Math.floor(100000 + Math.random() * 900000).toString();
    const verificationToken = randomUUID().replace(/-/g, '');
    const verificationTokenHash = createHash('sha256').update(verificationToken).digest('hex');
    const now = this.clock.now();
    const expiresAt = new Date(now.getTime() + 15 * 60 * 1000);

    const verifRes = await db.query(
      `INSERT INTO app.guardian_contact_verifications (
         school_id, guardian_id, contact_type, new_value, verification_code, verification_token_hash,
         status, assisted_by, assistance_reason, expires_at, created_at
       ) VALUES ($1, $2, $3, $4, $5, $6, 'PENDING', $7, $8, $9, $10)
       RETURNING id`,
      [
        schoolId,
        input.guardianId,
        input.contactType,
        trimmedValue,
        verificationCode,
        verificationTokenHash,
        isAdmin && input.assistanceReason ? actorId : null,
        input.assistanceReason ? input.assistanceReason.trim() : null,
        expiresAt,
        now,
      ]
    );

    const verificationId = verifRes.rows[0].id;

    await db.query(
      `INSERT INTO app.audit_events (
         school_id, actor_id, action, object_type, object_id, correlation_id, reason, details, occurred_at
       ) VALUES ($1, $2, 'FAMILY_CONTACT_CHANGE_REQUESTED', 'GUARDIAN_CONTACT_VERIFICATION', $3, $4, $5, $6, $7)`,
      [
        schoolId,
        actorId,
        verificationId,
        correlationId,
        input.assistanceReason ? input.assistanceReason.trim() : 'Solicitud de cambio de contacto familiar',
        JSON.stringify({
          guardianId: input.guardianId,
          contactType: input.contactType,
          newValue: trimmedValue,
          expiresAt: expiresAt.toISOString(),
        }),
        now,
      ]
    );

    return {
      verificationId,
      guardianId: input.guardianId,
      contactType: input.contactType,
      newValue: trimmedValue,
      verificationCode,
      verificationToken,
      expiresAt: expiresAt.toISOString(),
      status: 'PENDING',
    };
  }

  /**
   * Confirma y activa el nuevo contacto tras verificación exitosa (RF-FAM-02).
   */
  async verifyFamilyContact(
    actorId: string,
    schoolId: string,
    input: VerifyFamilyContactInput,
    correlationId: string = randomUUID(),
    transaction?: PoolClient
  ): Promise<VerifyFamilyContactResult> {
    const db = transaction ?? this.pool;
    const verifRes = await db.query(
      `SELECT * FROM app.guardian_contact_verifications
       WHERE id = $1 AND school_id = $2`,
      [input.verificationId, schoolId]
    );
    if (verifRes.rows.length === 0) {
      throw new NotFoundError('Solicitud de verificación no encontrada en la institución');
    }
    const verif = verifRes.rows[0];

    if (verif.status !== 'PENDING') {
      throw new ConflictError(`La solicitud de verificación ya fue procesada (estado actual: ${verif.status})`);
    }

    const now = this.clock.now();
    if (new Date(verif.expires_at) < now) {
      await db.query(
        `UPDATE app.guardian_contact_verifications SET status = 'EXPIRED' WHERE id = $1`,
        [input.verificationId]
      );
      throw new ValidationError('El código o token de verificación ha expirado');
    }

    const guardianRes = await db.query(
      `SELECT * FROM app.guardians WHERE id = $1 AND school_id = $2`,
      [verif.guardian_id, schoolId]
    );
    if (guardianRes.rows.length === 0) {
      throw new NotFoundError('Apoderado no encontrado');
    }
    const guardian = guardianRes.rows[0];

    const today = this.clock.todaySchoolDay();
    const roleRes = await db.query(
      `SELECT r.role
       FROM app.account_roles r
       JOIN app.accounts a ON a.id = r.account_id AND a.active = TRUE
       JOIN app.schools s ON s.id = r.school_id AND s.status = 'ACTIVE'
       WHERE r.account_id = $1 AND r.school_id = $2
         AND r.valid_from <= $3 AND (r.valid_to IS NULL OR r.valid_to >= $3)`,
      [actorId, schoolId, today]
    );
    const roles = roleRes.rows.map((r: { role: string }) => r.role);
    const isAdmin = roles.includes('ADMIN');
    const isGuardian = roles.includes('GUARDIAN');

    if (!isAdmin && !isGuardian) {
      throw new ForbiddenError('No autorizado para verificar contactos');
    }

    if (!isAdmin && guardian.account_id !== actorId) {
      throw new ForbiddenError('No autorizado para verificar contacto de otro apoderado');
    }

    const isAssisted = isAdmin && input.assistanceReason && input.assistanceReason.trim().length >= 10;
    let codeMatched = false;

    if (input.verificationCode && input.verificationCode === verif.verification_code) {
      codeMatched = true;
    }

    if (!codeMatched && input.verificationToken) {
      const hashed = createHash('sha256').update(input.verificationToken).digest('hex');
      if (hashed === verif.verification_token_hash) {
        codeMatched = true;
      }
    }

    if (!codeMatched && !isAssisted) {
      throw new ValidationError('Código o token de verificación inválido');
    }

    return withFamilyTransaction(this.pool, async (client) => {
      await client.query(
        `UPDATE app.guardian_contact_verifications
         SET status = 'VERIFIED',
             verified_at = $1,
             assisted_by = COALESCE($2, assisted_by),
             assistance_reason = COALESCE($3, assistance_reason)
         WHERE id = $4`,
        [
          now,
          isAdmin ? actorId : null,
          isAssisted ? input.assistanceReason?.trim() : null,
          input.verificationId,
        ]
      );

      const field = verif.contact_type === 'PHONE' ? 'phone' : 'email';
      await client.query(
        `UPDATE app.guardians
         SET ${field} = $1,
             version = version + 1,
             updated_at = $2
         WHERE id = $3 AND school_id = $4`,
        [verif.new_value, now, verif.guardian_id, schoolId]
      );

      await client.query(
        `INSERT INTO app.audit_events (
           school_id, actor_id, action, object_type, object_id, correlation_id, reason, details, occurred_at
         ) VALUES ($1, $2, 'FAMILY_CONTACT_VERIFIED', 'GUARDIAN', $3, $4, $5, $6, $7)`,
        [
          schoolId,
          actorId,
          verif.guardian_id,
          correlationId,
          isAssisted ? input.assistanceReason?.trim() : 'Verificación de contacto completada exitosamente',
          JSON.stringify({
            verificationId: input.verificationId,
            contactType: verif.contact_type,
            newValue: verif.new_value,
            assistedBy: isAdmin ? actorId : null,
          }),
          now,
        ]
      );

      return {
        verificationId: input.verificationId,
        guardianId: verif.guardian_id,
        contactType: verif.contact_type,
        verifiedValue: verif.new_value,
        verifiedAt: now.toISOString(),
        status: 'VERIFIED',
      };
    }, transaction);
  }
}
