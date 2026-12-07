import { z, ZodError } from 'zod';
import { AuthService } from '../auth/auth_service.js';
import { configuredSecret, readJson, requireJsonOrigin, sessionToken } from '../auth/auth_http.js';
import type { SessionView } from '../contracts/dtos/auth.js';
import { resolveCorrelationId } from '../contracts/correlation.js';
import {
  AppError,
  ConflictError,
  DependencyUnavailableError,
  ForbiddenError,
  ValidationError,
} from '../contracts/errors.js';
import { getAppPool } from '../db/pool.js';
import { computeCanonicalRequestHash } from '../operations/operation_service.js';
import { SystemClock } from '../utils/clock.js';
import { FileSystemPdfCardStorage, renderBatchPrintPdf } from './card_pdf_storage.js';
import { CredentialService, serializeBatchPrintSnapshot } from './credential_service.js';
import { createBatchArchive, MAX_ARCHIVE_BATCHES } from './credential_archive.js';

type Resource =
  | 'list'
  | 'issue'
  | 'batches'
  | 'previewBatches'
  | 'downloadBatchArchive'
  | 'reissue'
  | 'revoke'
  | 'downloadCardPdf'
  | 'downloadBatchPdf';

export interface CredentialIdempotencyContext {
  actorId: string;
  schoolId: string;
  operationName: string;
  idempotencyKey: string;
  requestHash: string;
  httpStatus: number;
}

export interface CredentialHttpDependencies {
  identify: (token: string) => Promise<SessionView>;
  authorize: (actorId: string, schoolId: string) => Promise<void>;
  service: () => CredentialService;
  runIdempotent: <T>(ctx: CredentialIdempotencyContext, work: () => Promise<T>) => Promise<T>;
  readPdf: (schoolId: string, artifactPath: string, expectedChecksum: string) => Promise<Buffer>;
}

const uuid = z.string().uuid();

const listQuerySchema = z
  .object({
    schoolId: uuid,
    academicYearId: uuid.optional(),
    levelId: uuid.optional(),
    sectionId: uuid.optional(),
    status: z.enum(['ACTIVE', 'PENDING', 'REVOKED', 'NONE']).optional(),
    q: z.string().max(100).optional(),
    limit: z.coerce.number().int().min(1).max(200).optional(),
  })
  .strict();

const schoolOnlyQuerySchema = z.object({ schoolId: uuid }).strict();
const batchPdfQuerySchema = schoolOnlyQuerySchema.extend({ format: z.literal('pvc').optional() });
const batchPreviewQuerySchema = z.object({
  schoolId: uuid,
  academicYearId: uuid,
  scope: z.enum(['section', 'shift', 'school']),
  sectionId: uuid.optional(),
  shiftId: uuid.optional(),
  forceReissue: z.enum(['true', 'false']).optional().default('false').transform((v) => v === 'true'),
}).strict().superRefine((v, ctx) => {
  if ((v.scope === 'section') !== Boolean(v.sectionId) || (v.scope === 'shift') !== Boolean(v.shiftId)) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Selecciona una sección o turno para el alcance elegido.' });
  }
});
const batchArchiveBodySchema = z.object({
  batchIds: z.array(uuid).min(1).max(MAX_ARCHIVE_BATCHES),
  format: z.enum(['a4', 'pvc']),
  scope: z.enum(['section', 'shift', 'school']),
}).strict().refine((v) => new Set(v.batchIds).size === v.batchIds.length, 'Selecciona lotes distintos.');

const issueBodySchema = z
  .object({
    studentId: uuid,
  })
  .strict();

const batchBodySchema = z
  .object({
    sectionId: uuid,
    forceReissue: z.boolean().optional().default(false),
    missingOnly: z.boolean().optional(),
    reason: z.string().trim().max(300).optional(),
  })
  .strict()
  .superRefine((val, ctx) => {
    if (val.forceReissue && val.missingOnly) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['missingOnly'], message: 'Solo faltantes no admite reemisión.' });
    }
    if (val.forceReissue && val.reason && val.reason.length < 10) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['reason'],
        message: 'Ingresa un motivo auditable de al menos 10 caracteres para reemitir la sección.',
      });
    }
  });

const reissueBodySchema = z
  .object({
    studentId: uuid,
    reason: z.string().trim().min(10, 'El motivo auditable debe tener al menos 10 caracteres.').max(300),
    expectedVersion: z.number().int().positive().optional(),
  })
  .strict();

const revokeBodySchema = z
  .object({
    reason: z.string().trim().min(10, 'El motivo auditable debe tener al menos 10 caracteres.').max(300),
    expectedVersion: z.number().int().positive().optional(),
  })
  .strict();

function safeFilenamePart(value: string): string {
  const clean = String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
  return clean || 'documento';
}

async function runPgIdempotent<T>(ctx: CredentialIdempotencyContext, work: () => Promise<T>): Promise<T> {
  const pool = getAppPool();
  // 1. Atomic reservation as PENDING before executing work() to block concurrent duplicate requests
  const reserveClient = await pool.connect();
  try {
    await reserveClient.query('BEGIN');
    await reserveClient.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [
      `cred-key:${ctx.actorId}:${ctx.idempotencyKey}`,
    ]);
    const existing = (
      await reserveClient.query(
        `SELECT request_hash, state, response_body
         FROM app.idempotency_records
         WHERE actor_id = $1 AND operation_name = $2 AND idempotency_key = $3
         FOR UPDATE`,
        [ctx.actorId, ctx.operationName, ctx.idempotencyKey]
      )
    ).rows[0];
    if (existing) {
      if (existing.request_hash !== ctx.requestHash) {
        throw new ConflictError('La clave de idempotencia fue utilizada con otra solicitud.', 'IDEMPOTENCY_CONFLICT');
      }
      if (existing.state !== 'COMPLETED') {
        throw new ConflictError('La operación aún se encuentra en proceso.', 'OPERATION_IN_PROGRESS');
      }
      await reserveClient.query('COMMIT');
      return existing.response_body as T;
    }

    await reserveClient.query(
      `INSERT INTO app.idempotency_records (
         actor_id, operation_name, idempotency_key, request_hash, state, http_status
       ) VALUES ($1, $2, $3, $4, 'PENDING', $5)`,
      [ctx.actorId, ctx.operationName, ctx.idempotencyKey, ctx.requestHash, ctx.httpStatus]
    );
    await reserveClient.query('COMMIT');
  } catch (err) {
    await reserveClient.query('ROLLBACK');
    throw err;
  } finally {
    reserveClient.release();
  }

  // 2. Execute business mutation; release PENDING reservation on failure so retries are not stuck
  let result: T;
  try {
    result = await work();
  } catch (workErr) {
    await pool
      .query(
        `DELETE FROM app.idempotency_records
         WHERE actor_id = $1 AND operation_name = $2 AND idempotency_key = $3 AND state = 'PENDING'`,
        [ctx.actorId, ctx.operationName, ctx.idempotencyKey]
      )
      .catch(() => {});
    throw workErr;
  }

  // 3. Finalize reservation as COMPLETED (propagate persistence errors instead of swallowing)
  const saveClient = await pool.connect();
  try {
    await saveClient.query('BEGIN');
    await saveClient.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [
      `cred-key:${ctx.actorId}:${ctx.idempotencyKey}`,
    ]);
    const resourceId =
      result && typeof result === 'object'
        ? String(
            (result as Record<string, unknown>).credentialId ||
              (result as Record<string, unknown>).batchId ||
              (result as Record<string, unknown>).id ||
              ''
          ) || null
        : null;
    await saveClient.query(
      `UPDATE app.idempotency_records
       SET state = 'COMPLETED',
           http_status = $4,
           resource_id = $5,
           response_body = $6
       WHERE actor_id = $1 AND operation_name = $2 AND idempotency_key = $3`,
      [ctx.actorId, ctx.operationName, ctx.idempotencyKey, ctx.httpStatus, resourceId, JSON.stringify(result)]
    );
    await saveClient.query('COMMIT');
  } catch (saveErr) {
    await saveClient.query('ROLLBACK');
    throw saveErr;
  } finally {
    saveClient.release();
  }

  return result;
}

export function createCredentialHandlers(deps: CredentialHttpDependencies) {
  const handle = (resource: Resource) => async (request: Request): Promise<Response> => {
    const correlationId = resolveCorrelationId(request.headers.get('x-correlation-id') ?? undefined);
    const headers = new Headers({
      'Cache-Control': 'private, no-store',
      'x-correlation-id': correlationId,
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      Vary: 'Cookie',
    });

    try {
      const url = new URL(request.url);
      const method = request.method;
      const isRead = resource === 'list' || resource === 'previewBatches' || resource === 'downloadCardPdf' || resource === 'downloadBatchPdf';
      const allowed = isRead ? ['GET'] : ['POST'];
      if (!allowed.includes(method)) {
        return Response.json(
          { error: { code: 'METHOD_NOT_ALLOWED', message: 'Método no permitido.', correlationId, retryable: false } },
          { status: 405, headers: new Headers([...headers, ['Allow', allowed.join(', ')]]) }
        );
      }

      if (!isRead) {
        requireJsonOrigin(request);
      }

      const token = sessionToken(request);
      const session = await deps.identify(token);
      if (session.mfaRequired && !session.mfaVerified) {
        throw new ForbiddenError('Completa la verificación adicional de seguridad.');
      }

      const rawQuery: Record<string, string> = {};
      for (const [key, value] of url.searchParams) {
        if (key in rawQuery) throw new ValidationError('Parámetro duplicado.');
        rawQuery[key] = value;
      }

      const actorId = session.accountId;

      if (resource === 'list') {
        const query = listQuerySchema.parse(rawQuery);
        await deps.authorize(actorId, query.schoolId);
        const result = await deps.service().listCredentials(actorId, query.schoolId, {
          academicYearId: query.academicYearId,
          levelId: query.levelId,
          sectionId: query.sectionId,
          status: query.status,
          search: query.q,
          limit: query.limit,
        });
        return Response.json(result, { status: 200, headers });
      }

      if (resource === 'previewBatches') {
        const { schoolId, ...input } = batchPreviewQuerySchema.parse(rawQuery);
        await deps.authorize(actorId, schoolId);
        const preview = await deps.service().previewCardBatches(actorId, schoolId, input);
        return Response.json({ ...preview, archiveBatchLimit: MAX_ARCHIVE_BATCHES }, { status: 200, headers });
      }

      const query = (resource === 'downloadBatchPdf' ? batchPdfQuerySchema : schoolOnlyQuerySchema).parse(rawQuery);
      const schoolId = query.schoolId;
      await deps.authorize(actorId, schoolId);

      const segments = url.pathname.split('/').filter(Boolean);
      const service = deps.service();

      if (resource === 'downloadBatchArchive') {
        const input = batchArchiveBodySchema.parse(await readJson(request));
        const bytes = await createBatchArchive(service, actorId, schoolId, input, deps.readPdf);
        const archiveHeaders = new Headers(headers);
        archiveHeaders.set('Content-Type', 'application/zip');
        const scopeLabel = { section: 'seccion', shift: 'turno', school: 'colegio' }[input.scope];
        archiveHeaders.set('Content-Disposition', `attachment; filename="carnets-${input.format}-${scopeLabel}.zip"`);
        return new Response(new Uint8Array(bytes), { status: 200, headers: archiveHeaders });
      }

      if (resource === 'downloadCardPdf') {
        // /api/v1/credentials/{id}/card
        const credentialId = uuid.parse(segments.at(-2));
        const info = await service.getCardByCredentialId(actorId, schoolId, credentialId);
        const pdfBytes = await deps.readPdf(schoolId, info.pdfArtifactPath, info.pdfChecksum);
        await service.recordCardDownloadAudit(actorId, schoolId, info.credentialId, info.studentId);
        const pdfHeaders = new Headers(headers);
        pdfHeaders.set('Content-Type', 'application/pdf');
        pdfHeaders.set(
          'Content-Disposition',
          `attachment; filename="carnet-${safeFilenamePart(info.studentCode)}.pdf"`
        );
        return new Response(new Uint8Array(pdfBytes), { status: 200, headers: pdfHeaders });
      }

      if (resource === 'downloadBatchPdf') {
        // /api/v1/credentials/batches/{id}/pdf
        const batchId = uuid.parse(segments.at(-2));
        if ('format' in query && query.format === 'pvc') {
          const info = await service.getBatchPrintData(actorId, schoolId, batchId);
          const pdfBytes = await renderBatchPrintPdf(info, (path, checksum) => deps.readPdf(schoolId, path, checksum));
          const current = await service.getBatchPrintData(actorId, schoolId, batchId, false);
          if (serializeBatchPrintSnapshot(info) !== serializeBatchPrintSnapshot(current)) {
            throw new ConflictError('Las credenciales del lote cambiaron. Vuelve a descargar para imprenta.');
          }
          await service.recordBatchDownloadAudit(actorId, schoolId, batchId, 'pvc');
          const filename = [info.academicYearName, info.levelName, info.groupLabel].map(safeFilenamePart).join('-').toLowerCase();
          const pdfHeaders = new Headers(headers);
          pdfHeaders.set('Content-Type', 'application/pdf');
          pdfHeaders.set('Content-Disposition', `attachment; filename="carnets-pvc-${filename}.pdf"`);
          return new Response(new Uint8Array(pdfBytes), { status: 200, headers: pdfHeaders });
        }
        const info = await service.getBatchArtifact(actorId, schoolId, batchId);
        const pdfBytes = await deps.readPdf(schoolId, info.pdfArtifactPath, info.pdfChecksum);
        await service.recordBatchDownloadAudit(actorId, schoolId, info.batchId);
        const filename = [info.academicYearName, info.levelName, info.sectionLabel]
          .filter((part): part is string => Boolean(part)).map(safeFilenamePart).join('-').toLowerCase();
        const pdfHeaders = new Headers(headers);
        pdfHeaders.set('Content-Type', 'application/pdf');
        pdfHeaders.set(
          'Content-Disposition',
          `attachment; filename="lote-carnets-${filename}.pdf"`
        );
        return new Response(new Uint8Array(pdfBytes), { status: 200, headers: pdfHeaders });
      }

      // All POST mutations require UUID Idempotency-Key
      const idempotencyKey = uuid.parse(request.headers.get('Idempotency-Key'));
      const rawBody = await readJson(request);

      if (resource === 'issue') {
        const body = issueBodySchema.parse(rawBody);
        const httpStatus = 201;
        const responseBody = await deps.runIdempotent(
          {
            actorId,
            schoolId,
            operationName: 'credentials.issue',
            idempotencyKey,
            requestHash: computeCanonicalRequestHash({ method, path: url.pathname, schoolId, body, actorId }),
            httpStatus,
          },
          async () => {
            const issued = await service.issueCredential(actorId, schoolId, { studentId: body.studentId });
            return {
              credentialId: issued.credentialId,
              studentId: issued.studentId,
              status: issued.status,
              issuedAt: issued.issuedAt,
              pdfAvailable: Boolean(issued.pdfArtifactPath && issued.pdfChecksum),
            };
          }
        );
        return Response.json(responseBody, { status: httpStatus, headers });
      }

      if (resource === 'batches') {
        const body = batchBodySchema.parse(rawBody);
        const httpStatus = 201;
        const responseBody = await deps.runIdempotent(
          {
            actorId,
            schoolId,
            operationName: 'credentials.batch',
            idempotencyKey,
            requestHash: computeCanonicalRequestHash({ method, path: url.pathname, schoolId, body, actorId }),
            httpStatus,
          },
          async () => {
            const batch = await service.createCardBatch(actorId, schoolId, {
              sectionId: body.sectionId,
              forceReissue: body.forceReissue,
              missingOnly: body.missingOnly,
              reason: body.reason,
            });
            return {
              batchId: batch.batchId,
              sectionId: batch.sectionId,
              totalStudents: batch.totalStudents,
              omittedCount: batch.omittedCount ?? 0,
              status: batch.status,
              createdAt: batch.createdAt,
              pdfAvailable: Boolean(batch.pdfArtifactPath && batch.pdfChecksum),
              reissuedCount: batch.items.filter((i) => i.reissued).length,
            };
          }
        );
        return Response.json(responseBody, { status: httpStatus, headers });
      }

      if (resource === 'reissue') {
        // /api/v1/credentials/{id}/reissue
        const credentialId = uuid.parse(segments.at(-2));
        const body = reissueBodySchema.parse(rawBody);
        const httpStatus = 201;
        const responseBody = await deps.runIdempotent(
          {
            actorId,
            schoolId,
            operationName: 'credentials.reissue',
            idempotencyKey,
            requestHash: computeCanonicalRequestHash({ method, path: url.pathname, schoolId, credentialId, body, actorId }),
            httpStatus,
          },
          async () => {
            const replaced = await service.replaceCredential(actorId, schoolId, {
              credentialId,
              studentId: body.studentId,
              reason: body.reason,
              expectedVersion: body.expectedVersion,
            });
            return {
              credentialId: replaced.credentialId,
              studentId: replaced.studentId,
              status: replaced.status,
              issuedAt: replaced.issuedAt,
              pdfAvailable: Boolean(replaced.pdfArtifactPath && replaced.pdfChecksum),
            };
          }
        );
        return Response.json(responseBody, { status: httpStatus, headers });
      }

      // revoke: /api/v1/credentials/{id}/revoke
      const credentialId = uuid.parse(segments.at(-2));
      const body = revokeBodySchema.parse(rawBody);
      const httpStatus = 200;
      const responseBody = await deps.runIdempotent(
        {
          actorId,
          schoolId,
          operationName: 'credentials.revoke',
          idempotencyKey,
          requestHash: computeCanonicalRequestHash({ method, path: url.pathname, schoolId, body, actorId }),
          httpStatus,
        },
        async () => {
          const revoked = await service.revokeCredential(actorId, schoolId, {
            credentialId,
            reason: body.reason,
            expectedVersion: body.expectedVersion,
          });
          return {
            id: revoked.id,
            studentId: revoked.studentId,
            status: revoked.status,
            version: revoked.version,
            revokedAt: revoked.revokedAt,
            revocationReason: revoked.revocationReason,
          };
        }
      );
      return Response.json(responseBody, { status: httpStatus, headers });
    } catch (error) {
      const safe =
        error instanceof AppError
          ? error
          : error instanceof ZodError
            ? new ValidationError(error.issues[0]?.message || 'Revisa los datos enviados.')
            : new DependencyUnavailableError();
      return Response.json(
        { error: { code: safe.code, message: safe.message, correlationId, retryable: safe.retryable } },
        { status: safe.statusCode, headers }
      );
    }
  };

  return {
    list: handle('list'),
    issue: handle('issue'),
    createBatch: handle('batches'),
    previewBatches: handle('previewBatches'),
    downloadBatchArchive: handle('downloadBatchArchive'),
    reissue: handle('reissue'),
    revoke: handle('revoke'),
    downloadCardPdf: handle('downloadCardPdf'),
    downloadBatchPdf: handle('downloadBatchPdf'),
  };
}

const pdfStorage = new FileSystemPdfCardStorage();

export const credentialHttp = createCredentialHandlers({
  identify: (token) => new AuthService(getAppPool(), new SystemClock(), configuredSecret()).getMe(token),
  authorize: async (actor, school) => {
    const result = await getAppPool().query(
      `SELECT 1 FROM app.account_roles r
       JOIN app.accounts a ON a.id = r.account_id
       WHERE r.account_id = $1 AND r.school_id = $2 AND a.active = TRUE AND r.role = 'ADMIN'
         AND r.valid_from <= $3 AND (r.valid_to IS NULL OR r.valid_to >= $3)`,
      [actor, school, new SystemClock().todaySchoolDay()]
    );
    if (!result.rowCount) throw new ForbiddenError();
  },
  service: () =>
    new CredentialService(
      getAppPool(),
      new SystemClock(),
      new AuthService(getAppPool(), new SystemClock(), configuredSecret()),
      pdfStorage
    ),
  runIdempotent: runPgIdempotent,
  readPdf: (schoolId, artifactPath, expectedChecksum) =>
    pdfStorage.readPdfArtifact(schoolId, artifactPath, expectedChecksum),
});
