import { describe, expect, it, vi } from 'vitest';
import { inflateRawSync } from 'node:zlib';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { CredentialService } from '../../src/server/credentials/credential_service.js';
import type { PdfBatchGeneratorParams } from '../../src/server/credentials/credential_service.js';
import { createBatchArchive } from '../../src/server/credentials/credential_archive.js';
import { FileSystemPdfCardStorage } from '../../src/server/credentials/card_pdf_storage.js';
import { ConflictError, NotFoundError, ValidationError } from '../../src/server/contracts/errors.js';

const school = '00000000-0000-4000-8000-000000000001';
const actor = '00000000-0000-4000-8000-000000000002';
const section = '00000000-0000-4000-8000-000000000003';
const batch = '00000000-0000-4000-8000-000000000004';
const year = '00000000-0000-4000-8000-000000000005';
const student = '00000000-0000-4000-8000-000000000006';
const credential = '00000000-0000-4000-8000-000000000007';
const clock = { now: () => new Date('2026-12-04T12:00:00Z'), todaySchoolDay: () => '2026-12-04' };

function zipFiles(bytes: Buffer) {
  const files = [];
  let offset = 0;
  while (bytes.readUInt32LE(offset) === 0x04034b50) {
    const length = bytes.readUInt32LE(offset + 18);
    const nameLength = bytes.readUInt16LE(offset + 26);
    const start = offset + 30 + nameLength + bytes.readUInt16LE(offset + 28);
    files.push({ name: bytes.subarray(offset + 30, offset + 30 + nameLength).toString(), content: inflateRawSync(bytes.subarray(start, start + length)) });
    offset = start + length;
  }
  return files;
}

describe('bulk credentials service and verified archive', () => {
  it('previews scoped eligible counts and rejects a year from another tenant', async () => {
    const query = vi.fn(async (sql: string, _args?: unknown[]) => {
      if (sql.includes('account_roles')) return { rows: [{}] };
      if (sql.startsWith('SELECT id FROM app.academic_years')) return { rows: [{ id: year }] };
      return { rows: [{ section_id: section, section_name: 'A', grade_name: '1', level_name: 'Primaria', total_students: 3 }] };
    });
    const service = new CredentialService({ query } as any, clock as any, {} as any);
    expect(await service.previewCardBatches(actor, school, { academicYearId: year, scope: 'school' })).toEqual({ sections: [{ sectionId: section, sectionName: 'A', gradeName: '1', levelName: 'Primaria', totalStudents: 3 }], totalStudents: 3 });
    expect(query.mock.calls.at(-1)).toEqual([expect.stringContaining("AND s.status='ACTIVE'"), [school, year, null, null, false]]);
    const sql = query.mock.calls.at(-1)![0];
    expect(sql).toContain("e.status='ACTIVE'");
    expect(sql).toContain('sec.active=TRUE');
    expect(sql).toContain('e.academic_year_id=sec.academic_year_id');
    expect(sql).toContain("c.status='ACTIVE'");
    await service.previewCardBatches(actor, school, { academicYearId: year, scope: 'shift', shiftId: section, forceReissue: true });
    expect(query.mock.calls.at(-1)).toEqual([expect.any(String), [school, year, null, section, true]]);
    query.mockImplementationOnce(async () => ({ rows: [{}] })).mockImplementationOnce(async () => ({ rows: [] }));
    await expect(service.previewCardBatches(actor, school, { academicYearId: year, scope: 'school' })).rejects.toBeInstanceOf(NotFoundError);
  });

  function batchService(allExisting = false) {
    const client = { query: vi.fn(async (_sql: string, _args?: unknown[]) => ({ rows: [{}] })), release: vi.fn() };
    const query = vi.fn(async (sql: string, args?: unknown[]) => {
      if (sql.includes('account_roles')) return { rows: [{}] };
      if (sql.includes('FROM app.sections sec')) return { rows: [{ id: section, section_name: 'A', grade_name: '1', level_name: 'Primaria', shift_name: 'Mañana', school_name: 'Synthetic school', academic_year_name: '2026' }] };
      if (sql.includes('COUNT(*)')) return { rows: [{ cnt: 1 }] };
      if (sql.includes('FROM app.enrollments')) return { rows: [{ student_id: student, code: 'SIM-1', given_names: 'Synthetic', family_names: 'One' }, { student_id: 'missing', code: 'SIM-2', given_names: 'Synthetic', family_names: 'Two' }] };
      if (sql.includes('FROM app.student_qr_credentials')) return { rows: args?.[1] === student || allExisting ? [{ id: credential, version: 2 }] : [] };
      throw new Error(`Unexpected query: ${sql}`);
    });
    const generateBatchPdf = vi.fn(async (_params: PdfBatchGeneratorParams) => ({ artifactPath: `/storage/schools/${school}/batches/${batch}.pdf`, checksum: 'a'.repeat(64) }));
    const service = new CredentialService({ query, connect: async () => client } as any, clock as any, {} as any, { generateCardPdf: vi.fn(), generateBatchPdf });
    const issue = vi.spyOn(service, 'issueCredential').mockResolvedValue({ credentialId: 'issued', studentId: 'missing', token: 'secret-token', tokenHash: 'secret-hash', status: 'ACTIVE', pdfArtifactPath: 'private', pdfChecksum: 'checksum', issuedAt: clock.now().toISOString() });
    return { service, client, generateBatchPdf, issue };
  }

  it.each([undefined, true])('missingOnly=%s retains legacy batch membership or actually omits existing cards', async (missingOnly) => {
    const { service, client, generateBatchPdf, issue } = batchService();
    const result = await service.createCardBatch(actor, school, { sectionId: section, missingOnly });
    expect(result.totalStudents).toBe(missingOnly ? 1 : 2);
    expect(result.omittedCount).toBe(missingOnly ? 2 : 1);
    expect(result.items.map((row) => row.studentId)).toEqual(missingOnly ? ['missing'] : [student, 'missing']);
    expect(generateBatchPdf.mock.calls[0][0]).toMatchObject({ items: missingOnly ? [expect.objectContaining({ studentId: 'missing' })] : [expect.objectContaining({ studentId: student }), expect.objectContaining({ studentId: 'missing' })] });
    expect(issue).toHaveBeenCalledTimes(1);
    expect(client.query.mock.calls.filter(([sql]) => sql.includes('INSERT INTO app.card_batch_items'))).toHaveLength(missingOnly ? 1 : 2);
  });

  it('creates no empty missing-only batch and handles a concurrent successful issuance without rotating its token', async () => {
    const existing = batchService(true);
    await expect(existing.service.createCardBatch(actor, school, { sectionId: section, missingOnly: true })).rejects.toMatchObject({ code: 'NO_MISSING_CREDENTIALS' });
    expect(existing.generateBatchPdf).not.toHaveBeenCalled();
    expect(existing.client.query).not.toHaveBeenCalled();
    const raced = batchService();
    raced.issue.mockRejectedValue(new ConflictError('Already active', 'CREDENTIAL_ALREADY_ACTIVE'));
    await expect(raced.service.createCardBatch(actor, school, { sectionId: section, missingOnly: true })).rejects.toMatchObject({ code: 'NO_MISSING_CREDENTIALS' });
    expect(raced.issue).toHaveBeenCalledWith(actor, school, { studentId: 'missing', revocationReason: undefined, onlyIfMissing: true });
    expect(raced.client.query).not.toHaveBeenCalled();
  });

  it('rechecks missing-only issuance after the student lock and leaves any active credential intact', async () => {
    const query = vi.fn(async (sql: string) => {
      if (sql.includes('FROM app.students s')) return { rows: [{ id: student, status: 'ACTIVE', given_names: 'Synthetic', family_names: 'Student' }] };
      return { rows: [{ id: credential }] };
    });
    const client = { query: vi.fn(async (sql: string) => ({ rows: sql.includes('SELECT status FROM app.students') ? [{ status: 'ACTIVE' }] : [{ id: credential }], rowCount: 1 })), release: vi.fn() };
    const service = new CredentialService({ query, connect: async () => client } as any, clock as any, {} as any, { generateCardPdf: async () => ({ artifactPath: 'private-card', checksum: 'a'.repeat(64) }) });
    await expect(service.issueCredential(actor, school, { studentId: student, onlyIfMissing: true })).rejects.toMatchObject({ code: 'CREDENTIAL_ALREADY_ACTIVE' });
    const commands = client.query.mock.calls.map(([sql]) => sql);
    expect(commands.findIndex((sql) => sql.includes('SELECT status FROM app.students'))).toBeLessThan(commands.findIndex((sql) => sql.includes("status='ACTIVE' FOR UPDATE")));
    expect(commands.some((sql) => sql.includes("SET status = 'REVOKED'"))).toBe(false);
    expect(commands.at(-1)).toContain("DELETE FROM app.student_qr_credentials WHERE id=$1 AND status='PENDING'");
  });

  it('rejects foreign, incomplete or repeated-section batch selections before artifact reads', async () => {
    const query = vi.fn(async (sql: string, _args?: unknown[]) => ({ rows: sql.includes('account_roles') ? [{}] : [] }));
    const service = new CredentialService({ query } as any, clock as any, {} as any);
    await expect(service.getBatchArchiveGroups(actor, school, [batch])).rejects.toBeInstanceOf(NotFoundError);
    expect(query.mock.calls.at(-1)).toEqual([expect.stringContaining("cb.school_id=$1"), [school, [batch]]]);
    await expect(service.getBatchArchiveGroups(actor, school, [batch, batch])).rejects.toBeInstanceOf(ValidationError);
    query.mockImplementation(async (sql: string) => ({ rows: sql.includes('account_roles') ? [{}] : [{ batch_id: batch, section_id: section, academic_year_id: year }, { batch_id: credential, section_id: section, academic_year_id: year }] }));
    await expect(service.getBatchArchiveGroups(actor, school, [batch, credential])).rejects.toBeInstanceOf(ValidationError);
  });

  function archiveService() {
    return {
      getBatchArchiveGroups: vi.fn().mockResolvedValue([{ batchId: batch, sectionId: section, academicYearName: '2026', levelName: 'Primaria', gradeName: '1.° Grado', sectionName: 'A' }]),
      getBatchArtifact: vi.fn().mockResolvedValue({ pdfArtifactPath: 'private', pdfChecksum: 'a'.repeat(64) }),
      getBatchPrintData: vi.fn(),
      recordBatchDownloadAudit: vi.fn(),
    };
  }

  it('sanitizes traversal and Windows device labels, disambiguates collisions and preserves the verified PDF bytes', async () => {
    const service = archiveService();
    service.getBatchArchiveGroups.mockResolvedValue([
      { batchId: batch, sectionId: section, levelName: '../Primaria', gradeName: '1/Grado', sectionName: '../../A' },
      { batchId: credential, sectionId: credential, levelName: '../Primaria', gradeName: '1/Grado', sectionName: '../../A' },
      { batchId: year, sectionId: year, levelName: 'Secundaria', gradeName: '2', sectionName: 'CON' },
    ]);
    const pdf = Buffer.from('%PDF-1.4\nverified\n%%EOF');
    const read = vi.fn(async () => pdf);
    const files = zipFiles(await createBatchArchive(service as any, actor, school, { batchIds: [batch, credential, year], format: 'a4', scope: 'school' }, read));
    expect(files.map((file) => file.name)).toEqual([
      'primaria/1-grado/a/carnets-a4-1-grado-a.pdf',
      `primaria/1-grado/a-${credential}/carnets-a4-1-grado-a.pdf`,
      'secundaria/2/grupo-con/carnets-a4-2-grupo-con.pdf',
    ]);
    expect(files.every((file) => file.content.equals(pdf))).toBe(true);
    expect(service.recordBatchDownloadAudit).toHaveBeenCalledTimes(3);
  });

  it('archives PVC using the current verified QR and refuses integrity failures or credential changes before auditing', async () => {
    const root = mkdtempSync(path.join(tmpdir(), 'credential-archive-'));
    try {
      const storage = new FileSystemPdfCardStorage(root);
      const artifact = await storage.generateCardPdf({ schoolId: school, studentId: student, credentialId: credential, token: 'ab'.repeat(32) });
      const service = archiveService();
      const data = { batchId: batch, schoolName: 'Synthetic school', academicYearName: '2026', levelName: 'Primaria', sectionLabel: 'A', groupLabel: '1 A', shiftLabel: 'Mañana', cards: [{ ...artifact, credentialId: credential, studentName: 'Synthetic Student', studentCode: 'SIM-1', version: 2 }] };
      service.getBatchPrintData.mockResolvedValue(data);
      const input = { batchIds: [batch], format: 'pvc', scope: 'section' } as const;
      const read = storage.readPdfArtifact.bind(storage);
      const files = zipFiles(await createBatchArchive(service as any, actor, school, { ...input, batchIds: [...input.batchIds] }, read));
      expect(files[0].name).toBe('primaria/1.-grado/a/carnets-pvc-1.-grado-a.pdf');
      expect(files[0].content.toString('latin1')).toContain('/MediaBox [0 0 242.65 153.01]');
      expect(service.recordBatchDownloadAudit).toHaveBeenCalledWith(actor, school, batch, 'pvc');
      service.recordBatchDownloadAudit.mockClear();
      service.getBatchPrintData.mockResolvedValueOnce(data).mockResolvedValueOnce({ ...data, cards: [] });
      await expect(createBatchArchive(service as any, actor, school, { ...input, batchIds: [...input.batchIds] }, read)).rejects.toBeInstanceOf(ConflictError);
      expect(service.recordBatchDownloadAudit).not.toHaveBeenCalled();
      service.getBatchPrintData.mockResolvedValue({ ...data, cards: [{ ...data.cards[0], checksum: '0'.repeat(64) }] });
      await expect(createBatchArchive(service as any, actor, school, { ...input, batchIds: [...input.batchIds] }, read)).rejects.toBeInstanceOf(NotFoundError);
      expect(service.recordBatchDownloadAudit).not.toHaveBeenCalled();
    } finally { rmSync(root, { recursive: true, force: true }); }
  });

  it('bounds archive size before recording a successful download', async () => {
    const service = archiveService();
    await expect(createBatchArchive(service as any, actor, school, { batchIds: [batch], format: 'a4', scope: 'school' }, async () => Buffer.alloc(64 * 1024 * 1024 + 1))).rejects.toBeInstanceOf(ValidationError);
    expect(service.recordBatchDownloadAudit).not.toHaveBeenCalled();
  });
});
