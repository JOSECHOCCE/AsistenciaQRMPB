import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { encodeQrMatrix } from '../../src/server/credentials/qr_matrix.js';
import { FileSystemPdfCardStorage } from '../../src/server/credentials/card_pdf_storage.js';
import { createCredentialHandlers } from '../../src/server/credentials/credential_http.js';
import { ConflictError, ForbiddenError, NotFoundError } from '../../src/server/contracts/errors.js';

const schoolId = '00000000-0000-4000-8000-000000000001';
const otherSchoolId = '00000000-0000-4000-8000-000000000099';
const actorId = '00000000-0000-4000-8000-000000000002';
const studentId = '00000000-0000-4000-8000-000000000003';
const sectionId = '00000000-0000-4000-8000-000000000004';
const credentialId = '00000000-0000-4000-8000-000000000005';
const batchId = '00000000-0000-4000-8000-000000000006';
const idemKey = '00000000-0000-4000-8000-000000000007';

describe('ST-11 backend QR matrix, private PDF storage, and authenticated HTTP boundary', () => {
  describe('QR matrix and FileSystemPdfCardStorage', () => {
    it('encodes a 64-char opaque hex token into a 37x37 QR Version 5-M matrix with finder patterns', () => {
      const token = 'a1b2c3d4'.repeat(8);
      const matrix = encodeQrMatrix(token);
      expect(matrix.length).toBe(37);
      expect(matrix.every((row) => row.length === 37)).toBe(true);
      // Top-left 7x7 finder border must be dark
      for (let i = 0; i < 7; i++) {
        expect(matrix[0][i]).toBe(true);
        expect(matrix[6][i]).toBe(true);
        expect(matrix[i][0]).toBe(true);
        expect(matrix[i][6]).toBe(true);
      }
      // Dark module at (row=29, col=8)
      expect(matrix[29][8]).toBe(true);
    });

    it('generates real PDF 1.4 bytes, verifies SHA-256 checksum, and blocks cross-tenant or traversal paths', async () => {
      const tempRoot = mkdtempSync(path.join(tmpdir(), 'cred-pdf-test-'));
      try {
        const storage = new FileSystemPdfCardStorage(tempRoot);
        const token = 'f0e1d2c3'.repeat(8);
        const artifact = await storage.generateCardPdf({
          schoolId,
          studentId,
          credentialId,
          token,
          schoolName: 'I.E.P. Maria Parado de Bellido',
          academicYearName: '2026',
          studentCode: 'EST-2026-0001',
          studentName: 'Registro Sintetico',
          groupLabel: '1.° Grado · Seccion A',
          shiftLabel: 'Primaria · Manana',
          version: 1,
        });

        expect(artifact.artifactPath).toBe(`/storage/schools/${schoolId}/cards/${credentialId}.pdf`);
        expect(artifact.checksum).toMatch(/^[a-f0-9]{64}$/);

        const bytes = await storage.readPdfArtifact(schoolId, artifact.artifactPath, artifact.checksum);
        expect(bytes.subarray(0, 8).toString('ascii')).toBe('%PDF-1.4');
        expect(bytes.toString('latin1')).toContain('%%EOF');
        // Never leak raw opaque token as plaintext text in the PDF
        expect(bytes.toString('latin1')).not.toContain(token);
        expect(createHash('sha256').update(bytes).digest('hex')).toBe(artifact.checksum);

        // Cross-tenant read must fail
        await expect(
          storage.readPdfArtifact(otherSchoolId, artifact.artifactPath, artifact.checksum)
        ).rejects.toBeInstanceOf(NotFoundError);

        // Traversal attempt must fail
        await expect(
          storage.readPdfArtifact(schoolId, `/storage/schools/${schoolId}/cards/../../etc/passwd.pdf`, artifact.checksum)
        ).rejects.toBeInstanceOf(NotFoundError);

        // Checksum mismatch must fail
        await expect(
          storage.readPdfArtifact(schoolId, artifact.artifactPath, '0'.repeat(64))
        ).rejects.toBeInstanceOf(NotFoundError);
      } finally {
        rmSync(tempRoot, { recursive: true, force: true });
      }
    });

    it('prints the institutional level and supports layouts with and without a student photo', async () => {
      const tempRoot = mkdtempSync(path.join(tmpdir(), 'cred-photo-test-'));
      try {
        const storage = new FileSystemPdfCardStorage(tempRoot);
        const photo = await sharp({
          create: { width: 100, height: 150, channels: 3, background: '#843947' },
        }).png().toBuffer();
        const params = { schoolId, studentId, credentialId, token: 'ab'.repeat(32) };
        for (const [shiftLabel, studentPhoto] of [
          ['Primaria · Mañana', photo],
          ['Secundaria · Tarde', undefined],
        ] as const) {
          const artifact = await storage.generateCardPdf({ ...params, shiftLabel, studentPhoto });
          const pdf = (await storage.readPdfArtifact(schoolId, artifact.artifactPath, artifact.checksum)).toString('latin1');
          expect(pdf).toContain('CONTROL DE ASISTENCIA');
          expect(pdf).toContain(shiftLabel.startsWith('Primaria') ? 'PRIMARIA' : 'SECUNDARIA');
          expect(pdf.includes('/DCTDecode')).toBe(Boolean(studentPhoto));
        }
      } finally {
        rmSync(tempRoot, { recursive: true, force: true });
      }
    });
  });

  describe('createCredentialHandlers HTTP security boundary', () => {
    let service: any;
    let identify: any;
    let authorize: any;
    let runIdempotent: any;
    let readPdf: any;
    let handlers: ReturnType<typeof createCredentialHandlers>;

    beforeEach(() => {
      service = {
        listCredentials: vi.fn().mockResolvedValue({
          academicYear: { id: '00000000-0000-4000-8000-000000000010', name: '2026', status: 'OPEN' },
          schoolName: 'I.E.P. María Parado de Bellido',
          items: [
            {
              studentId,
              studentCode: 'EST-2026-0001',
              givenNames: 'Registro',
              familyNames: 'Sintético',
              studentStatus: 'ACTIVE',
              photoAvailable: false,
              academicYearId: '00000000-0000-4000-8000-000000000010',
              academicYearName: '2026',
              levelId: '00000000-0000-4000-8000-000000000011',
              levelName: 'Primaria',
              gradeName: '1.° Grado',
              sectionId,
              sectionName: 'A',
              shiftName: 'Mañana',
              credential: {
                id: credentialId,
                status: 'ACTIVE',
                version: 2,
                issuedAt: '2026-03-01T08:00:00.000Z',
                revokedAt: null,
                revocationReason: null,
                pdfAvailable: true,
              },
            },
          ],
          batches: [],
        }),
        issueCredential: vi.fn().mockResolvedValue({
          credentialId,
          studentId,
          token: 'super-secret-opaque-token-must-never-leak-in-http-json',
          tokenHash: 'hash-must-never-leak',
          status: 'ACTIVE',
          pdfArtifactPath: `/storage/schools/${schoolId}/cards/${credentialId}.pdf`,
          pdfChecksum: 'a'.repeat(64),
          issuedAt: '2026-03-01T08:00:00.000Z',
        }),
        replaceCredential: vi.fn().mockResolvedValue({
          credentialId,
          studentId,
          token: 'super-secret-replacement-token-must-never-leak',
          tokenHash: 'hash-must-never-leak',
          status: 'ACTIVE',
          pdfArtifactPath: `/storage/schools/${schoolId}/cards/${credentialId}.pdf`,
          pdfChecksum: 'b'.repeat(64),
          issuedAt: '2026-03-02T08:00:00.000Z',
        }),
        revokeCredential: vi.fn().mockResolvedValue({
          id: credentialId,
          schoolId,
          studentId,
          status: 'REVOKED',
          tokenHash: 'hash-must-never-leak',
          pdfArtifactPath: null,
          pdfChecksum: null,
          issuedAt: '2026-03-01T08:00:00.000Z',
          revokedAt: '2026-03-02T09:00:00.000Z',
          revocationReason: 'Pérdida reportada por secretaría',
          version: 3,
          createdAt: '2026-03-01T08:00:00.000Z',
          updatedAt: '2026-03-02T09:00:00.000Z',
        }),
        createCardBatch: vi.fn().mockResolvedValue({
          batchId,
          schoolId,
          sectionId,
          totalStudents: 25,
          omittedCount: 1,
          status: 'COMPLETED',
          pdfArtifactPath: `/storage/schools/${schoolId}/batches/${batchId}.pdf`,
          pdfChecksum: 'c'.repeat(64),
          items: [{ studentId, credentialId, reissued: false }],
          createdAt: '2026-03-01T08:00:00.000Z',
        }),
        getCardByCredentialId: vi.fn().mockResolvedValue({
          credentialId,
          studentId,
          studentCode: 'EST-2026-0001',
          pdfArtifactPath: `/storage/schools/${schoolId}/cards/${credentialId}.pdf`,
          pdfChecksum: 'a'.repeat(64),
        }),
        recordCardDownloadAudit: vi.fn().mockResolvedValue(undefined),
        getBatchArtifact: vi.fn().mockResolvedValue({
          batchId,
          academicYearName: '2026', levelName: 'Primaria', sectionLabel: '1 A',
          pdfArtifactPath: `/storage/schools/${schoolId}/batches/${batchId}.pdf`,
          pdfChecksum: 'c'.repeat(64),
        }),
        recordBatchDownloadAudit: vi.fn().mockResolvedValue(undefined),
        previewCardBatches: vi.fn().mockResolvedValue({ sections: [{ sectionId, sectionName: 'A', gradeName: '1', levelName: 'Primaria', totalStudents: 2 }], totalStudents: 2 }),
        getBatchArchiveGroups: vi.fn().mockResolvedValue([{ batchId, sectionId, academicYearName: '2026', levelName: 'Primaria', gradeName: '1.° Grado', sectionName: 'A' }]),
      };
      identify = vi.fn().mockResolvedValue({ accountId: actorId, roles: ['ADMIN'], mfaRequired: true, mfaVerified: true });
      authorize = vi.fn().mockResolvedValue(undefined);
      runIdempotent = vi.fn(async (_ctx: any, work: () => Promise<any>) => work());
      readPdf = vi.fn().mockResolvedValue(Buffer.from('%PDF-1.4\n%%EOF'));
      handlers = createCredentialHandlers({
        identify,
        authorize,
        service: () => service,
        runIdempotent,
        readPdf,
      });
    });

    function postJson(pathSuffix: string, body: unknown, extraHeaders: Record<string, string> = {}) {
      return new Request(`http://school.test/api/v1/credentials${pathSuffix}?schoolId=${schoolId}`, {
        method: 'POST',
        headers: {
          cookie: 'school_session=opaque-session',
          origin: 'http://school.test',
          'content-type': 'application/json',
          'Idempotency-Key': idemKey,
          ...extraHeaders,
        },
        body: JSON.stringify(body),
      });
    }

    it('previews eligible groups by school, shift or section behind the existing authorization boundary', async () => {
      const yearId = '00000000-0000-4000-8000-000000000010';
      const request = (extra: string) => new Request(`http://school.test/api/v1/credentials/batches/preview?schoolId=${schoolId}&academicYearId=${yearId}&${extra}`, { headers: { cookie: 'school_session=opaque-session' } });
      for (const extra of ['scope=school', `scope=section&sectionId=${sectionId}`, `scope=shift&shiftId=${sectionId}&forceReissue=true`]) {
        const response = await handlers.previewBatches(request(extra));
        expect(response.status).toBe(200);
        expect(await response.json()).toMatchObject({ totalStudents: 2, archiveBatchLimit: 80 });
      }
      expect(service.previewCardBatches).toHaveBeenLastCalledWith(actorId, schoolId, { academicYearId: yearId, scope: 'shift', shiftId: sectionId, forceReissue: true });
      for (const extra of ['scope=section', 'scope=shift', `scope=school&sectionId=${sectionId}`, 'scope=school&forceReissue=1']) {
        expect((await handlers.previewBatches(request(extra))).status).toBe(422);
      }
      authorize.mockRejectedValueOnce(new ForbiddenError());
      expect((await handlers.previewBatches(request('scope=school'))).status).toBe(403);
      identify.mockResolvedValueOnce({ accountId: actorId, mfaRequired: true, mfaVerified: false });
      expect((await handlers.previewBatches(request('scope=school'))).status).toBe(403);
      expect(service.previewCardBatches).toHaveBeenCalledTimes(3);
    });

    it('passes explicit missing-only batches while preserving existing caller defaults and idempotency hashing', async () => {
      expect((await handlers.createBatch(postJson('/batches', { sectionId, missingOnly: true }))).status).toBe(201);
      expect(service.createCardBatch).toHaveBeenLastCalledWith(actorId, schoolId, expect.objectContaining({ missingOnly: true, forceReissue: false }));
      const missingHash = runIdempotent.mock.calls[0][0].requestHash;
      expect((await handlers.createBatch(postJson('/batches', { sectionId }))).status).toBe(201);
      expect(service.createCardBatch).toHaveBeenLastCalledWith(actorId, schoolId, expect.objectContaining({ missingOnly: undefined, forceReissue: false }));
      expect(runIdempotent.mock.calls[1][0].requestHash).not.toBe(missingHash);
      expect((await handlers.createBatch(postJson('/batches', { sectionId, missingOnly: true, forceReissue: true }))).status).toBe(422);
    });

    it('returns a private ZIP with safe level/grade/section folders only after all artifacts verify', async () => {
      const request = (body: unknown = { batchIds: [batchId], format: 'a4', scope: 'school' }, headers = {}) => postJson('/batches/archive', body, headers);
      const response = await handlers.downloadBatchArchive(request());
      expect(response.status).toBe(200);
      expect(response.headers.get('content-type')).toBe('application/zip');
      expect(response.headers.get('cache-control')).toBe('private, no-store');
      expect(response.headers.get('content-disposition')).toContain('carnets-a4-colegio.zip');
      const bytes = Buffer.from(await response.arrayBuffer());
      expect(bytes.readUInt32LE(0)).toBe(0x04034b50);
      expect(bytes.toString('utf8')).toContain('primaria/1.-grado/a/carnets-a4-1.-grado-a.pdf');
      expect(readPdf).toHaveBeenCalledWith(schoolId, `/storage/schools/${schoolId}/batches/${batchId}.pdf`, 'c'.repeat(64));
      expect(service.recordBatchDownloadAudit).toHaveBeenCalledTimes(1);
      service.recordBatchDownloadAudit.mockClear();
      readPdf.mockRejectedValueOnce(new NotFoundError());
      expect((await handlers.downloadBatchArchive(request())).status).toBe(404);
      expect(service.recordBatchDownloadAudit).not.toHaveBeenCalled();
      expect((await handlers.downloadBatchArchive(request(undefined, { origin: 'http://elsewhere.test' }))).status).toBe(403);
      expect((await handlers.downloadBatchArchive(request({ batchIds: [batchId, batchId], format: 'a4', scope: 'school' }))).status).toBe(422);
      expect((await handlers.downloadBatchArchive(request({ batchIds: Array(81).fill(batchId), format: 'a4', scope: 'school' }))).status).toBe(422);
      authorize.mockRejectedValueOnce(new ForbiddenError());
      expect((await handlers.downloadBatchArchive(request())).status).toBe(403);
    });

    it('list enforces auth/MFA/ADMIN and returns sanitized rows without tokens or artifact paths', async () => {
      const ok = await handlers.list(
        new Request(`http://school.test/api/v1/credentials?schoolId=${schoolId}&status=ACTIVE`, {
          method: 'GET',
          headers: { cookie: 'school_session=opaque-session' },
        })
      );
      expect(ok.status).toBe(200);
      expect(ok.headers.get('cache-control')).toContain('no-store');
      const body = await ok.json();
      expect(body.items).toHaveLength(1);
      expect(JSON.stringify(body)).not.toContain('tokenHash');

      // MFA not verified -> 403
      identify.mockResolvedValueOnce({ accountId: actorId, roles: ['ADMIN'], mfaRequired: true, mfaVerified: false });
      const mfaFail = await handlers.list(
        new Request(`http://school.test/api/v1/credentials?schoolId=${schoolId}`, {
          method: 'GET',
          headers: { cookie: 'school_session=opaque-session' },
        })
      );
      expect(mfaFail.status).toBe(403);

      // Non-ADMIN -> 403
      authorize.mockRejectedValueOnce(new ForbiddenError());
      const roleFail = await handlers.list(
        new Request(`http://school.test/api/v1/credentials?schoolId=${schoolId}`, {
          method: 'GET',
          headers: { cookie: 'school_session=opaque-session' },
        })
      );
      expect(roleFail.status).toBe(403);
    });

    it('issue never exposes raw token, tokenHash, or filesystem path in JSON and enforces CSRF + Idempotency-Key', async () => {
      const ok = await handlers.issue(postJson('/issue', { studentId }));
      expect(ok.status).toBe(201);
      const json = await ok.json();
      expect(json.credentialId).toBe(credentialId);
      expect(json.pdfAvailable).toBe(true);
      expect(json.token).toBeUndefined();
      expect(json.tokenHash).toBeUndefined();
      expect(json.pdfArtifactPath).toBeUndefined();
      expect(runIdempotent).toHaveBeenCalledTimes(1);

      // Cross-origin blocked -> 403
      const csrfFail = await handlers.issue(postJson('/issue', { studentId }, { origin: 'http://evil.test' }));
      expect(csrfFail.status).toBe(403);

      // Missing Idempotency-Key -> 422
      const missingKey = await handlers.issue(postJson('/issue', { studentId }, { 'Idempotency-Key': 'not-a-uuid' }));
      expect(missingKey.status).toBe(422);
    });

    it('revoke and reissue require auditable reason >= 10 chars and propagate 409 conflicts', async () => {
      const shortRevoke = await handlers.revoke(postJson(`/${credentialId}/revoke`, { reason: 'corto' }));
      expect(shortRevoke.status).toBe(422);

      const okRevoke = await handlers.revoke(
        postJson(`/${credentialId}/revoke`, { reason: 'Pérdida del carnet reportada por la familia', expectedVersion: 2 })
      );
      expect(okRevoke.status).toBe(200);
      const revJson = await okRevoke.json();
      expect(revJson.status).toBe('REVOKED');
      expect(revJson.tokenHash).toBeUndefined();

      service.revokeCredential.mockRejectedValueOnce(new ConflictError('La credencial cambió en otro equipo.'));
      const conflict = await handlers.revoke(
        postJson(`/${credentialId}/revoke`, { reason: 'Pérdida del carnet reportada por la familia', expectedVersion: 1 })
      );
      expect(conflict.status).toBe(409);

      const shortReissue = await handlers.reissue(postJson(`/${credentialId}/reissue`, { studentId, reason: 'breve' }));
      expect(shortReissue.status).toBe(422);

      const okReissue = await handlers.reissue(
        postJson(`/${credentialId}/reissue`, { studentId, reason: 'Deterioro físico del plástico PVC', expectedVersion: 2 })
      );
      expect(okReissue.status).toBe(201);
      expect(service.replaceCredential).toHaveBeenCalledWith(actorId, schoolId, {
        credentialId,
        studentId,
        reason: 'Deterioro físico del plástico PVC',
        expectedVersion: 2,
      });
      const reissueJson = await okReissue.json();
      expect(reissueJson.token).toBeUndefined();
      expect(reissueJson.pdfArtifactPath).toBeUndefined();
    });

    it('accepts bulk reissue without a typed reason and names private PDFs by classroom', async () => {
      const badBatch = await handlers.createBatch(
        postJson('/batches', { sectionId, forceReissue: true, reason: 'corto' })
      );
      expect(badBatch.status).toBe(422);

      const okBatch = await handlers.createBatch(
        postJson('/batches', { sectionId, forceReissue: true })
      );
      expect(okBatch.status).toBe(201);
      const batchJson = await okBatch.json();
      expect(batchJson.batchId).toBe(batchId);
      expect(batchJson.omittedCount).toBe(1);
      expect(batchJson.pdfArtifactPath).toBeUndefined();

      const pdfRes = await handlers.downloadCardPdf(
        new Request(`http://school.test/api/v1/credentials/${credentialId}/card?schoolId=${schoolId}`, {
          method: 'GET',
          headers: { cookie: 'school_session=opaque-session' },
        })
      );
      expect(pdfRes.status).toBe(200);
      expect(pdfRes.headers.get('content-type')).toBe('application/pdf');
      expect(pdfRes.headers.get('cache-control')).toBe('private, no-store');
      expect(pdfRes.headers.get('x-content-type-options')).toBe('nosniff');
      expect(pdfRes.headers.get('content-disposition')).toContain('attachment;');
      expect(service.recordCardDownloadAudit).toHaveBeenCalledTimes(1);

      // Failed PDF read must NOT record download audit
      readPdf.mockRejectedValueOnce(new NotFoundError('Archivo ausente'));
      const missingPdfRes = await handlers.downloadCardPdf(
        new Request(`http://school.test/api/v1/credentials/${credentialId}/card?schoolId=${schoolId}`, {
          method: 'GET',
          headers: { cookie: 'school_session=opaque-session' },
        })
      );
      expect(missingPdfRes.status).toBe(404);
      expect(service.recordCardDownloadAudit).toHaveBeenCalledTimes(1);

      const batchPdfRes = await handlers.downloadBatchPdf(
        new Request(`http://school.test/api/v1/credentials/batches/${batchId}/pdf?schoolId=${schoolId}`, {
          method: 'GET',
          headers: { cookie: 'school_session=opaque-session' },
        })
      );
      expect(batchPdfRes.status).toBe(200);
      expect(batchPdfRes.headers.get('content-type')).toBe('application/pdf');
      expect(batchPdfRes.headers.get('content-disposition')).toBe('attachment; filename="lote-carnets-2026-primaria-1-a.pdf"');
      expect(service.recordBatchDownloadAudit).toHaveBeenCalledTimes(1);
    });

    it('exports already-issued cards as a private CR80 PDF with full names and their original QR matrices', async () => {
      const tempRoot = mkdtempSync(path.join(tmpdir(), 'cred-pvc-test-'));
      try {
        const storage = new FileSystemPdfCardStorage(tempRoot);
        const tokens = ['ab'.repeat(32), 'cd'.repeat(32)];
        const longName = 'María Guadalupe de los Ángeles Alvarado Salvatierra';
        const cards = [];
        for (const [index, token] of tokens.entries()) {
          const id = index === 0 ? credentialId : '00000000-0000-4000-8000-000000000015';
          const name = index === 0 ? longName : 'Registro Sintético';
          const artifact = await storage.generateCardPdf({ schoolId, studentId, credentialId: id, token, studentName: name });
          cards.push({ ...artifact, credentialId: id, studentName: name, studentCode: `SIM-00${index + 1}`, version: 2 });
        }
        service.getBatchPrintData = vi.fn().mockResolvedValue({
          batchId, schoolName: 'Colegio de prueba', academicYearName: '2027', levelName: 'Secundaria',
          sectionLabel: 'B', groupLabel: '5 B', shiftLabel: 'Secundaria · Tarde', cards,
        });
        readPdf.mockImplementation(storage.readPdfArtifact.bind(storage));
        const response = await handlers.downloadBatchPdf(new Request(
          `http://school.test/api/v1/credentials/batches/${batchId}/pdf?schoolId=${schoolId}&format=pvc`,
          { headers: { cookie: 'school_session=opaque-session' } }
        ));
        expect(response.status).toBe(200);
        expect(response.headers.get('cache-control')).toBe('private, no-store');
        expect(response.headers.get('content-disposition')).toContain('carnets-pvc-2027-secundaria-5-b.pdf');
        const pdf = Buffer.from(await response.arrayBuffer()).toString('latin1');
        expect(pdf).toContain('/Count 2');
        expect(pdf.match(/\/MediaBox \[0 0 242\.65 153\.01\]/g)).toHaveLength(2);
        const labels = [...pdf.matchAll(/\(([^()]*)\) Tj/g)]
          .map((match) => match[1].replace(/\\([0-7]{3})/g, (_, octal) => String.fromCharCode(parseInt(octal, 8))));
        expect(labels.join(' ')).toContain(longName);
        const blocks = [...pdf.matchAll(/0\.106 0\.082 0\.141 rg\n((?:[\d.]+ [\d.]+ [\d.]+ [\d.]+ re f\n)+)/g)];
        expect(blocks).toHaveLength(2);
        for (const [index, block] of blocks.entries()) {
          const marks = block[1].trim().split('\n').map((line) => line.split(' ').slice(0, 3).map(Number));
          const [left, top, cell] = marks[0];
          const expected = encodeQrMatrix(tokens[index]).flatMap((row, y) =>
            row.flatMap((dark, x) => dark ? [`${y},${x}`] : [])
          );
          expect(marks.map(([x, y]) => `${Math.round((top - y) / cell)},${Math.round((x - left) / cell)}`)).toEqual(expected);
          expect(pdf).not.toContain(tokens[index]);
        }
        expect(service.recordBatchDownloadAudit).toHaveBeenCalledWith(actorId, schoolId, batchId, 'pvc');
        expect(service.issueCredential).not.toHaveBeenCalled();
        expect(service.replaceCredential).not.toHaveBeenCalled();
      } finally {
        rmSync(tempRoot, { recursive: true, force: true });
      }
    });

    it('refuses print exports when the active PDF is unavailable or the requester is outside the school', async () => {
      const printRequest = () => new Request(
        `http://school.test/api/v1/credentials/batches/${batchId}/pdf?schoolId=${schoolId}&format=pvc`,
        { headers: { cookie: 'school_session=opaque-session' } }
      );
      service.getBatchPrintData = vi.fn().mockRejectedValue(new ConflictError('Falta un carnet activo.'));
      expect((await handlers.downloadBatchPdf(printRequest())).status).toBe(409);
      expect(service.recordBatchDownloadAudit).not.toHaveBeenCalled();
      authorize.mockRejectedValueOnce(new ForbiddenError());
      expect((await handlers.downloadBatchPdf(printRequest())).status).toBe(403);
      expect(service.getBatchPrintData).toHaveBeenCalledTimes(1);
      expect(readPdf).not.toHaveBeenCalled();
    });
  });
});
