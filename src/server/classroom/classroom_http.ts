import { z, ZodError } from 'zod';
import { AuthService } from '../auth/auth_service.js';
import { configuredSecret, readJson, requireJsonOrigin, sessionToken } from '../auth/auth_http.js';
import type { SessionView } from '../contracts/dtos/auth.js';
import type { ScanPreview } from '../contracts/dtos/index.js';
import { resolveCorrelationId } from '../contracts/correlation.js';
import {
  AppError,
  AuthenticationError,
  ConflictError,
  DependencyUnavailableError,
  ForbiddenError,
  ValidationError,
} from '../contracts/errors.js';
import { getAppPool } from '../db/pool.js';
import { computeCanonicalRequestHash } from '../operations/operation_service.js';
import { StructureService } from '../structure/structure_service.js';
import { StudentService } from '../students/student_service.js';
import { SystemClock, createAttendanceClock } from '../utils/clock.js';
import { ClassroomService } from './classroom_service.js';

type Resource =
  | 'board'
  | 'sessionDetail'
  | 'startSession'
  | 'releaseEmpty'
  | 'openScanContext'
  | 'endScanContext'
  | 'qrPreview'
  | 'manualPreview'
  | 'previewPhoto'
  | 'confirmPreview'
  | 'cancelPreview'
  | 'invalidateResult'
  | 'closePreview'
  | 'closeSession'
  | 'takeOver'
  | 'reopenPreview'
  | 'reopenSession';

export interface ClassroomIdempotencyContext {
  actorId: string;
  schoolId: string;
  operationName: string;
  idempotencyKey: string;
  requestHash: string;
  httpStatus: number;
}

export interface ClassroomHttpDependencies {
  identify: (token: string) => Promise<SessionView>;
  authorizeClassroom: (actorId: string, schoolId: string) => Promise<boolean>;
  classroomService: () => ClassroomService;
  runIdempotent: <T>(ctx: ClassroomIdempotencyContext, work: () => Promise<T>) => Promise<T>;
}

const uuid = z.string().uuid();
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Fecha inválida (YYYY-MM-DD).');

const schoolOnlyQuerySchema = z.object({ schoolId: uuid }).strict();

const boardQuerySchema = z
  .object({
    schoolId: uuid,
    schoolDay: isoDate.optional(),
    mode: z.enum(['teacher', 'admin']).optional(),
  })
  .strict();

const startBodySchema = z
  .object({
    expectedVersion: z.number().int().min(1),
  })
  .strict();

const releaseBodySchema = z
  .object({
    expectedVersion: z.number().int().min(1),
    reason: z.string().trim().max(1000).optional(),
  })
  .strict();

const openScanContextBodySchema = z
  .object({
    classSessionId: uuid,
    deviceLabel: z.string().trim().max(80).optional(),
    deviceInfo: z
      .object({
        inputMode: z.enum(['CAMERA', 'HARDWARE_SCANNER', 'HYBRID']).optional(),
        hasCamera: z.boolean().optional(),
      })
      .strict()
      .optional(),
  })
  .strict();

const qrPreviewBodySchema = z
  .object({
    scanContextId: uuid,
    token: z.string().trim().min(16, 'El código leído no tiene el formato esperado.').max(256),
  })
  .strict();

const manualPreviewBodySchema = z
  .object({
    scanContextId: uuid,
    studentId: uuid,
    identityVerified: z.literal(true, {
      errorMap: () => ({ message: 'Confirma que verificaste visualmente la identidad del estudiante.' }),
    }),
    reason: z.string().trim().min(5, 'Registra el motivo de registro manual (mínimo 5 caracteres).').max(500),
  })
  .strict();

const confirmBodySchema = z
  .object({
    observation: z.string().trim().max(1000).optional(),
  })
  .strict();

const invalidateBodySchema = z
  .object({
    expectedVersion: z.number().int().min(1),
    reason: z.string().trim().min(10, 'El motivo de rectificación debe tener al menos 10 caracteres.').max(1000),
  })
  .strict();

const closeBodySchema = z
  .object({
    closePreviewId: uuid,
    expectedVersion: z.number().int().min(1),
  })
  .strict();

const takeoverBodySchema = z
  .object({
    toAccountId: uuid,
    expectedVersion: z.number().int().min(1),
    reason: z.string().trim().min(10, 'El motivo administrativo debe tener al menos 10 caracteres.').max(1000),
  })
  .strict();

const reopenPreviewBodySchema = z
  .object({
    expectedVersion: z.number().int().min(1),
    newOwnerId: uuid,
    reason: z.string().trim().min(10, 'El motivo de reapertura debe tener al menos 10 caracteres.').max(1000),
  })
  .strict();

const reopenBodySchema = z
  .object({
    reopenPreviewId: uuid,
    expectedVersion: z.number().int().min(1),
  })
  .strict();

const emptyObjectSchema = z.object({}).strict();

async function runPgIdempotent<T>(ctx: ClassroomIdempotencyContext, work: () => Promise<T>): Promise<T> {
  const pool = getAppPool();
  const reserveClient = await pool.connect();
  try {
    await reserveClient.query('BEGIN');
    await reserveClient.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [
      `classroom-key:${ctx.actorId}:${ctx.operationName}:${ctx.idempotencyKey}`,
    ]);
    const existing = (
      await reserveClient.query(
        `SELECT request_hash, state, response_body, created_at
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
      if (existing.state === 'COMPLETED') {
        await reserveClient.query('COMMIT');
        return (typeof existing.response_body === 'string'
          ? JSON.parse(existing.response_body)
          : existing.response_body) as T;
      }
      const createdAtMs = existing.created_at ? new Date(existing.created_at).getTime() : Date.now();
      if (Date.now() - createdAtMs < 30_000) {
        throw new ConflictError('La operación aún se encuentra en proceso.', 'OPERATION_IN_PROGRESS');
      }
      await reserveClient.query(
        `DELETE FROM app.idempotency_records
         WHERE actor_id = $1 AND operation_name = $2 AND idempotency_key = $3 AND state = 'PENDING'`,
        [ctx.actorId, ctx.operationName, ctx.idempotencyKey]
      );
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

  const saveClient = await pool.connect();
  try {
    await saveClient.query('BEGIN');
    await saveClient.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [
      `classroom-key:${ctx.actorId}:${ctx.operationName}:${ctx.idempotencyKey}`,
    ]);
    const resourceId =
      result && typeof result === 'object'
        ? String((result as Record<string, unknown>).id || (result as Record<string, unknown>).sessionId || '') || null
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
    await pool
      .query(
        `DELETE FROM app.idempotency_records
         WHERE actor_id = $1 AND operation_name = $2 AND idempotency_key = $3 AND state = 'PENDING'`,
        [ctx.actorId, ctx.operationName, ctx.idempotencyKey]
      )
      .catch(() => {});
    throw saveErr;
  } finally {
    saveClient.release();
  }

  return result;
}

async function sanitizePreviewResponse(
  service: ClassroomService,
  schoolId: string,
  preview: ScanPreview
): Promise<ScanPreview & { photoAvailable: boolean }> {
  const photoAvailable = await service.hasActiveStudentPhoto(schoolId, preview.student.id);
  return {
    id: preview.id,
    context: preview.context,
    targetId: preview.targetId,
    student: {
      id: preview.student.id,
      code: preview.student.code,
      displayName: preview.student.displayName,
      sectionLabel: preview.student.sectionLabel,
      photoUrl: photoAvailable ? `/api/v1/classroom/previews/${preview.id}/photo?schoolId=${schoolId}` : null,
    },
    observedAt: preview.observedAt,
    expiresAt: preview.expiresAt,
    punctualityMode: preview.punctualityMode,
    suggestedPunctuality: preview.suggestedPunctuality,
    version: preview.version,
    photoAvailable,
  };
}

export function createClassroomHandlers(deps: ClassroomHttpDependencies) {
  function jsonResponse(body: unknown, status: number, correlationId: string): Response {
    const headers = new Headers({
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      Vary: 'Cookie',
      'x-correlation-id': correlationId,
    });
    return new Response(JSON.stringify(body), { status, headers });
  }

  function parseQuery<T extends z.ZodTypeAny>(request: Request, schema: T): z.infer<T> {
    const params = new URL(request.url).searchParams;
    const raw: Record<string, string> = {};
    for (const [k, v] of params.entries()) {
      if (Object.prototype.hasOwnProperty.call(raw, k)) {
        throw new ValidationError('Parámetro de consulta duplicado.');
      }
      raw[k] = v;
    }
    return schema.parse(raw);
  }

  function requireIdempotencyKey(request: Request): string {
    const raw = (request.headers.get('idempotency-key') || '').trim();
    if (!uuid.safeParse(raw).success) {
      throw new ValidationError('Encabezado Idempotency-Key (UUID) requerido.');
    }
    return raw;
  }

  function extractSegmentUuid(request: Request, parentSegment: string): string {
    const parts = new URL(request.url).pathname.split('/').filter(Boolean);
    const idx = parts.lastIndexOf(parentSegment);
    const candidate = idx >= 0 ? parts[idx + 1] : undefined;
    if (!candidate || !uuid.safeParse(candidate).success) {
      throw new ValidationError('Identificador inválido en la ruta.');
    }
    return candidate;
  }

  async function authenticate(request: Request, schoolId: string): Promise<{ session: SessionView; isAdmin: boolean }> {
    const token = sessionToken(request);
    if (!token) {
      throw new AuthenticationError('Inicia sesión para continuar.');
    }
    const session = await deps.identify(token);
    if (session.mfaRequired && !session.mfaVerified) {
      throw new ForbiddenError('Completa la verificación de seguridad (MFA) para continuar.');
    }
    const isAdmin = await deps.authorizeClassroom(session.accountId, schoolId);
    return { session, isAdmin };
  }

  async function handle(resource: Resource, request: Request): Promise<Response> {
    const correlationId = resolveCorrelationId(request.headers.get('x-correlation-id') ?? undefined);
    try {
      const isRead = resource === 'board' || resource === 'sessionDetail' || resource === 'previewPhoto';
      if (isRead && request.method !== 'GET') {
        return jsonResponse(
          { error: { code: 'METHOD_NOT_ALLOWED', message: 'Método HTTP no permitido.', correlationId } },
          405,
          correlationId
        );
      }
      if (!isRead && request.method !== 'POST') {
        return jsonResponse(
          { error: { code: 'METHOD_NOT_ALLOWED', message: 'Método HTTP no permitido.', correlationId } },
          405,
          correlationId
        );
      }
      if (!isRead) {
        requireJsonOrigin(request);
      }

      if (resource === 'board') {
        const query = parseQuery(request, boardQuerySchema);
        const { session, isAdmin } = await authenticate(request, query.schoolId);
        if (query.mode === 'admin' && !isAdmin) {
          throw new ForbiddenError('El Monitor en Tiempo Real de Aulas es exclusivo del perfil Administrador.');
        }
        const result = await deps.classroomService().getClassroomBoard(session.accountId, query.schoolId, {
          schoolDay: query.schoolDay,
          mode: query.mode,
        });
        return jsonResponse(result, 200, correlationId);
      }

      const { schoolId } = parseQuery(request, schoolOnlyQuerySchema);
      const { session } = await authenticate(request, schoolId);
      const service = deps.classroomService();

      if (resource === 'sessionDetail') {
        const sessionId = extractSegmentUuid(request, 'sessions');
        const detail = await service.getSessionDetail(session.accountId, schoolId, sessionId);
        return jsonResponse(detail, 200, correlationId);
      }

      if (resource === 'previewPhoto') {
        const previewId = extractSegmentUuid(request, 'previews');
        const photo = await service.getActivePreviewPrivatePhoto(session.accountId, schoolId, previewId);
        return new Response(new Uint8Array(photo.buffer), {
          status: 200,
          headers: {
            'Content-Type': photo.mimeType,
            'Cache-Control': 'private, no-store',
            'X-Content-Type-Options': 'nosniff',
            'Referrer-Policy': 'no-referrer',
            Vary: 'Cookie',
            'x-correlation-id': correlationId,
          },
        });
      }

      const rawBody = await readJson(request);

      if (resource === 'startSession') {
        const sessionId = extractSegmentUuid(request, 'sessions');
        const body = startBodySchema.parse(rawBody);
        const idemKey = requireIdempotencyKey(request);
        const requestHash = computeCanonicalRequestHash({ schoolId, sessionId, ...body });
        const result = await deps.runIdempotent(
          {
            actorId: session.accountId,
            schoolId,
            operationName: 'classroom.startSession',
            idempotencyKey: idemKey,
            requestHash,
            httpStatus: 200,
          },
          () => service.startClassSession(session.accountId, schoolId, sessionId, body)
        );
        return jsonResponse(result, 200, correlationId);
      }

      if (resource === 'releaseEmpty') {
        const sessionId = extractSegmentUuid(request, 'sessions');
        const body = releaseBodySchema.parse(rawBody);
        const idemKey = requireIdempotencyKey(request);
        const requestHash = computeCanonicalRequestHash({ schoolId, sessionId, ...body });
        const result = await deps.runIdempotent(
          {
            actorId: session.accountId,
            schoolId,
            operationName: 'classroom.releaseEmpty',
            idempotencyKey: idemKey,
            requestHash,
            httpStatus: 200,
          },
          () =>
            service.releaseEmptySession(session.accountId, schoolId, sessionId, body, {
              correlationId,
            })
        );
        return jsonResponse(result, 200, correlationId);
      }

      if (resource === 'openScanContext') {
        const body = openScanContextBodySchema.parse(rawBody);
        const ctx = await service.createScanContext(session.accountId, schoolId, body);
        return jsonResponse(ctx, 201, correlationId);
      }

      if (resource === 'endScanContext') {
        const scanContextId = extractSegmentUuid(request, 'scan-contexts');
        emptyObjectSchema.parse(rawBody);
        const ended = await service.endScanContextOwned(session.accountId, schoolId, scanContextId);
        return jsonResponse(ended, 200, correlationId);
      }

      if (resource === 'qrPreview') {
        const body = qrPreviewBodySchema.parse(rawBody);
        const preview = await service.previewQr(session.accountId, schoolId, body);
        const sanitized = await sanitizePreviewResponse(service, schoolId, preview);
        return jsonResponse(sanitized, 201, correlationId);
      }

      if (resource === 'manualPreview') {
        const body = manualPreviewBodySchema.parse(rawBody);
        const preview = await service.previewManual(session.accountId, schoolId, body);
        const sanitized = await sanitizePreviewResponse(service, schoolId, preview);
        return jsonResponse(sanitized, 201, correlationId);
      }

      if (resource === 'confirmPreview') {
        const previewId = extractSegmentUuid(request, 'previews');
        const body = confirmBodySchema.parse(rawBody);
        const idemKey = requireIdempotencyKey(request);
        const requestHash = computeCanonicalRequestHash({ schoolId, previewId, ...body });
        const confirmed = await deps.runIdempotent(
          {
            actorId: session.accountId,
            schoolId,
            operationName: 'classroom.confirmPreview',
            idempotencyKey: idemKey,
            requestHash,
            httpStatus: 200,
          },
          () =>
            service.confirmClass(
              session.accountId,
              schoolId,
              { previewId, ...(body.observation ? { observation: body.observation } : {}) },
              { correlationId }
            )
        );
        return jsonResponse(confirmed, 200, correlationId);
      }

      if (resource === 'cancelPreview') {
        const previewId = extractSegmentUuid(request, 'previews');
        emptyObjectSchema.parse(rawBody);
        const result = await service.cancelPreview(session.accountId, schoolId, previewId);
        return jsonResponse(result, 200, correlationId);
      }

      if (resource === 'invalidateResult') {
        const resultId = extractSegmentUuid(request, 'results');
        const body = invalidateBodySchema.parse(rawBody);
        const idemKey = requireIdempotencyKey(request);
        const requestHash = computeCanonicalRequestHash({ schoolId, resultId, ...body });
        const ack = await deps.runIdempotent(
          {
            actorId: session.accountId,
            schoolId,
            operationName: 'classroom.invalidateResult',
            idempotencyKey: idemKey,
            requestHash,
            httpStatus: 200,
          },
          () => service.invalidateOpenResult(session.accountId, schoolId, resultId, body, { correlationId })
        );
        return jsonResponse(ack, 200, correlationId);
      }

      if (resource === 'closePreview') {
        const sessionId = extractSegmentUuid(request, 'sessions');
        const body = startBodySchema.parse(rawBody);
        const idemKey = requireIdempotencyKey(request);
        const requestHash = computeCanonicalRequestHash({ schoolId, sessionId, ...body });
        const preview = await deps.runIdempotent(
          {
            actorId: session.accountId,
            schoolId,
            operationName: 'classroom.closePreview',
            idempotencyKey: idemKey,
            requestHash,
            httpStatus: 201,
          },
          async () => {
            const raw = await service.previewClassClose(session.accountId, schoolId, sessionId, body, {
              correlationId,
            });
            // MEDIA-3: nunca exponer ni persistir URLs firmadas HMAC de fotos en closePreview
            const stripPhoto = (list?: Array<{ id: string; code: string; displayName: string; sectionLabel: string; photoUrl?: string | null }>) =>
              Array.isArray(list) ? list.map((item) => ({ ...item, photoUrl: null })) : undefined;
            if ('notRegistered' in raw && raw.notRegistered) {
              return { ...raw, notRegistered: stripPhoto(raw.notRegistered)! };
            }
            if ('wouldBeAbsent' in raw && raw.wouldBeAbsent) {
              return { ...raw, wouldBeAbsent: stripPhoto(raw.wouldBeAbsent)! };
            }
            return raw;
          }
        );
        return jsonResponse(preview, 201, correlationId);
      }

      if (resource === 'closeSession') {
        const sessionId = extractSegmentUuid(request, 'sessions');
        const body = closeBodySchema.parse(rawBody);
        const idemKey = requireIdempotencyKey(request);
        const requestHash = computeCanonicalRequestHash({ schoolId, sessionId, ...body });
        const closed = await deps.runIdempotent(
          {
            actorId: session.accountId,
            schoolId,
            operationName: 'classroom.closeSession',
            idempotencyKey: idemKey,
            requestHash,
            httpStatus: 200,
          },
          () => service.closeClassSession(session.accountId, schoolId, sessionId, body, { correlationId })
        );
        return jsonResponse(closed, 200, correlationId);
      }

      if (resource === 'takeOver') {
        const sessionId = extractSegmentUuid(request, 'sessions');
        const body = takeoverBodySchema.parse(rawBody);
        const idemKey = requireIdempotencyKey(request);
        // Validar rol ADMIN antes de reservar idempotencia
        await service.assertAdminAccess(session.accountId, schoolId);
        const requestHash = computeCanonicalRequestHash({ schoolId, sessionId, ...body });
        const taken = await deps.runIdempotent(
          {
            actorId: session.accountId,
            schoolId,
            operationName: 'classroom.takeOver',
            idempotencyKey: idemKey,
            requestHash,
            httpStatus: 200,
          },
          () => service.takeOverSession(session.accountId, schoolId, sessionId, body, { correlationId })
        );
        return jsonResponse(taken, 200, correlationId);
      }

      if (resource === 'reopenPreview') {
        const sessionId = extractSegmentUuid(request, 'sessions');
        const body = reopenPreviewBodySchema.parse(rawBody);
        const idemKey = requireIdempotencyKey(request);
        await service.assertAdminAccess(session.accountId, schoolId);
        const requestHash = computeCanonicalRequestHash({ schoolId, sessionId, ...body });
        const preview = await deps.runIdempotent(
          {
            actorId: session.accountId,
            schoolId,
            operationName: 'classroom.reopenPreview',
            idempotencyKey: idemKey,
            requestHash,
            httpStatus: 201,
          },
          () => service.previewClassReopen(session.accountId, schoolId, sessionId, body, { correlationId })
        );
        return jsonResponse(preview, 201, correlationId);
      }

      // reopenSession
      const sessionId = extractSegmentUuid(request, 'sessions');
      const body = reopenBodySchema.parse(rawBody);
      const idemKey = requireIdempotencyKey(request);
      await service.assertAdminAccess(session.accountId, schoolId);
      const requestHash = computeCanonicalRequestHash({ schoolId, sessionId, ...body });
      const reopened = await deps.runIdempotent(
        {
          actorId: session.accountId,
          schoolId,
          operationName: 'classroom.reopenSession',
          idempotencyKey: idemKey,
          requestHash,
          httpStatus: 200,
        },
        () => service.reopenClassSession(session.accountId, schoolId, sessionId, body, { correlationId })
      );
      return jsonResponse(reopened, 200, correlationId);
    } catch (err) {
      if (err instanceof ZodError) {
        return jsonResponse(
          {
            error: {
              code: 'VALIDATION_ERROR',
              message: err.issues[0]?.message || 'Datos de solicitud inválidos.',
              correlationId,
            },
          },
          422,
          correlationId
        );
      }
      if (err instanceof AppError) {
        return jsonResponse(
          {
            error: {
              code: err.code,
              message: err.message,
              correlationId,
              ...(err.details ? { details: err.details } : {}),
            },
          },
          err.statusCode,
          correlationId
        );
      }
      if (err instanceof DependencyUnavailableError) {
        return jsonResponse(
          {
            error: {
              code: 'SERVICE_UNAVAILABLE',
              message: 'El servicio no está disponible temporalmente.',
              correlationId,
            },
          },
          503,
          correlationId
        );
      }
      return jsonResponse(
        {
          error: {
            code: 'INTERNAL_ERROR',
            message: 'Ocurrió un error interno al procesar la solicitud de aula.',
            correlationId,
          },
        },
        500,
        correlationId
      );
    }
  }

  return {
    board: (req: Request) => handle('board', req),
    sessionDetail: (req: Request) => handle('sessionDetail', req),
    startSession: (req: Request) => handle('startSession', req),
    releaseEmpty: (req: Request) => handle('releaseEmpty', req),
    openScanContext: (req: Request) => handle('openScanContext', req),
    endScanContext: (req: Request) => handle('endScanContext', req),
    qrPreview: (req: Request) => handle('qrPreview', req),
    manualPreview: (req: Request) => handle('manualPreview', req),
    previewPhoto: (req: Request) => handle('previewPhoto', req),
    confirmPreview: (req: Request) => handle('confirmPreview', req),
    cancelPreview: (req: Request) => handle('cancelPreview', req),
    invalidateResult: (req: Request) => handle('invalidateResult', req),
    closePreview: (req: Request) => handle('closePreview', req),
    closeSession: (req: Request) => handle('closeSession', req),
    takeOver: (req: Request) => handle('takeOver', req),
    reopenPreview: (req: Request) => handle('reopenPreview', req),
    reopenSession: (req: Request) => handle('reopenSession', req),
  };
}

function getRuntimeServices() {
  const secret = configuredSecret();
  const pool = getAppPool();
  const clock = createAttendanceClock();
  const auth = new AuthService(pool, new SystemClock(), secret);
  const structureService = new StructureService(pool, clock, auth);
  const studentService = new StudentService(pool, clock, auth, secret);
  const classroom = new ClassroomService(pool, clock, auth, structureService, studentService);
  return { auth, classroom };
}

export const classroomHttp = createClassroomHandlers({
  identify: (token) => getRuntimeServices().auth.getMe(token),
  authorizeClassroom: (actorId, schoolId) => getRuntimeServices().classroom.assertClassStaffAccess(actorId, schoolId),
  classroomService: () => getRuntimeServices().classroom,
  runIdempotent: runPgIdempotent,
});
