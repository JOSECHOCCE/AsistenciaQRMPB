import { z, ZodError } from 'zod';
import type { PoolClient } from 'pg';
import { AuthService } from '../auth/auth_service.js';
import { configuredSecret, readJson, requireJsonOrigin, sessionToken } from '../auth/auth_http.js';
import type { SessionView } from '../contracts/dtos/auth.js';
import type { ScanPreview } from '../contracts/dtos/index.js';
import { ClosedGateArrivalInputSchema } from '../contracts/dtos/gate.js';
import { resolveCorrelationId } from '../contracts/correlation.js';
import {
  AppError,
  ConflictError,
  DependencyUnavailableError,
  ForbiddenError,
  ValidationError,
} from '../contracts/errors.js';
import { CorrectionService } from '../corrections/correction_service.js';
import { getAppPool } from '../db/pool.js';
import { computeCanonicalRequestHash } from '../operations/operation_service.js';
import { StructureService } from '../structure/structure_service.js';
import { StudentService } from '../students/student_service.js';
import { SystemClock, createAttendanceClock } from '../utils/clock.js';
import { CredentialService } from '../credentials/credential_service.js';
import { GateService } from './gate_service.js';

type Resource =
  | 'context'
  | 'channels'
  | 'openDay'
  | 'closeDay'
  | 'openScanContext'
  | 'endScanContext'
  | 'qrPreview'
  | 'studentsSearch'
  | 'manualPreview'
  | 'previewPhoto'
  | 'confirmPreview'
  | 'cancelPreview'
  | 'entries'
  | 'recordClosedArrival'
  | 'createException';

export interface GateIdempotencyContext {
  actorId: string;
  schoolId: string;
  operationName: string;
  idempotencyKey: string;
  requestHash: string;
  httpStatus: number;
  atomic?: true;
}

export interface GateHttpDependencies {
  identify: (token: string) => Promise<SessionView>;
  authorizeScanner: (actorId: string, schoolId: string) => Promise<void>;
  gateService: () => GateService;
  correctionService: () => CorrectionService;
  runIdempotent: <T>(ctx: GateIdempotencyContext, work: (transaction?: PoolClient) => Promise<T>) => Promise<T>;
}

const uuid = z.string().uuid();
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Fecha inválida (YYYY-MM-DD).');
const hhmmTime = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/, 'Hora declarada inválida (HH:MM).');

const schoolOnlyQuerySchema = z.object({ schoolId: uuid }).strict();

const studentsSearchQuerySchema = z
  .object({
    schoolId: uuid,
    scanContextId: uuid,
    q: z.string().max(100).optional(),
    limit: z.coerce.number().int().min(1).max(100).optional(),
  })
  .strict();

const entriesQuerySchema = z
  .object({
    schoolId: uuid,
    gateDayId: uuid,
  })
  .strict();

const channelsBodySchema = z
  .object({
    gateEnabled: z.boolean().optional(),
    classEnabled: z.boolean().optional(),
    expectedVersion: z.number().int().positive().optional(),
    reason: z.string().trim().min(5).max(300).optional(),
  })
  .strict()
  .refine((v) => v.gateEnabled !== undefined || v.classEnabled !== undefined, {
    message: 'Indica al menos un módulo para actualizar.',
  });

const openDayBodySchema = z
  .object({
    shiftId: uuid,
    schoolDay: isoDate.optional(),
  })
  .strict();

const openScanContextBodySchema = z
  .object({
    gatePointId: uuid,
    gateDayId: uuid,
    cameraGranted: z.boolean(),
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
    reason: z.string().trim().min(5, 'Registra el motivo de ingreso sin carnet (mínimo 5 caracteres).').max(300),
  })
  .strict();

const emptyOrObjectSchema = z.object({}).strict();

const createExceptionBodySchema = z
  .object({
    gateDayId: uuid,
    studentId: uuid.optional(),
    studentCode: z.string().trim().min(2).max(64).optional(),
    declaredTime: hhmmTime,
    reason: z
      .string()
      .trim()
      .min(10, 'El motivo auditable debe tener al menos 10 caracteres.')
      .max(500),
  })
  .strict()
  .refine((v) => Boolean(v.studentId || v.studentCode), {
    message: 'Selecciona un estudiante o ingresa su código institucional.',
  });

async function completeGateIdempotency(client: PoolClient, ctx: GateIdempotencyContext, result: unknown): Promise<void> {
  const response = result && typeof result === 'object' ? result as Record<string, unknown> : {};
  const resourceId = String(response.id || response.gateDayId || response.resourceId || '') || null;
  await client.query(
    `UPDATE app.idempotency_records
     SET state = 'COMPLETED', http_status = $4, resource_id = $5, response_body = $6
     WHERE actor_id = $1 AND operation_name = $2 AND idempotency_key = $3`,
    [ctx.actorId, ctx.operationName, ctx.idempotencyKey, ctx.httpStatus, resourceId, JSON.stringify(result)],
  );
}

async function runPgIdempotent<T>(ctx: GateIdempotencyContext, work: (transaction?: PoolClient) => Promise<T>): Promise<T> {
  const pool = getAppPool();
  const reserveClient = await pool.connect();
  try {
    await reserveClient.query('BEGIN');
    await reserveClient.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [
      `gate-key:${ctx.actorId}:${ctx.operationName}:${ctx.idempotencyKey}`,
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
      // Reserva PENDING abandonada tras caída de proceso: limpiar y re-reservar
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
    if (ctx.atomic) {
      const result = await work(reserveClient);
      await completeGateIdempotency(reserveClient, ctx, result);
      await reserveClient.query('COMMIT');
      return result;
    }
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
      `gate-key:${ctx.actorId}:${ctx.operationName}:${ctx.idempotencyKey}`,
    ]);
    await completeGateIdempotency(saveClient, ctx, result);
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
  gService: GateService,
  schoolId: string,
  preview: ScanPreview
): Promise<ScanPreview & { photoAvailable: boolean }> {
  const photoAvailable = await gService.hasActiveStudentPhoto(schoolId, preview.student.id);
  return {
    id: preview.id,
    context: preview.context,
    targetId: preview.targetId,
    student: {
      id: preview.student.id,
      code: preview.student.code,
      displayName: preview.student.displayName,
      sectionLabel: preview.student.sectionLabel,
      photoUrl: photoAvailable ? `/api/v1/gate/previews/${preview.id}/photo?schoolId=${schoolId}` : null,
    },
    observedAt: preview.observedAt,
    expiresAt: preview.expiresAt,
    punctualityMode: preview.punctualityMode,
    suggestedPunctuality: preview.suggestedPunctuality,
    version: preview.version,
    photoAvailable,
  };
}

export function createGateHandlers(deps: GateHttpDependencies) {
  const readResources = new Set<Resource>(['context', 'studentsSearch', 'previewPhoto', 'entries']);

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
      const isRead = readResources.has(resource);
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

      // 1. Validate query params strictly first (prevents QR token leakage in query string with 422)
      const rawQuery: Record<string, string> = {};
      for (const [key, value] of url.searchParams) {
        if (key in rawQuery) throw new ValidationError('Parámetro duplicado.');
        rawQuery[key] = value;
      }

      // 2. Authenticate session and enforce MFA when required on the account
      const token = sessionToken(request);
      const session = await deps.identify(token);
      if (session.mfaRequired && !session.mfaVerified) {
        throw new ForbiddenError('Completa la verificación adicional de seguridad.');
      }
      const actorId = session.accountId;

      if (resource === 'studentsSearch') {
        const query = studentsSearchQuerySchema.parse(rawQuery);
        await deps.authorizeScanner(actorId, query.schoolId);
        const items = await deps.gateService().searchExpectedStudents(actorId, query.schoolId, query.scanContextId, {
          search: query.q,
          limit: query.limit,
        });
        return Response.json({ items }, { status: 200, headers });
      }

      if (resource === 'entries') {
        const query = entriesQuerySchema.parse(rawQuery);
        await deps.authorizeScanner(actorId, query.schoolId);
        const gService = deps.gateService();
        const [gateDay, items] = await Promise.all([
          gService.getGateDay(actorId, query.schoolId, query.gateDayId),
          gService.getGateExpectedWithStatus(actorId, query.schoolId, query.gateDayId),
        ]);
        let entriesCount = 0;
        let onTime = 0;
        let late = 0;
        let noEntry = 0;
        let exempt = 0;
        for (const item of items) {
          if (item.status === 'ENTRY') {
            entriesCount++;
            if (item.punctuality === 'ON_TIME') onTime++;
            else if (item.punctuality === 'LATE') late++;
          } else if (item.status === 'EXEMPT') {
            exempt++;
          } else {
            noEntry++;
          }
        }
        return Response.json(
          {
            gateDay,
            metrics: {
              expected: items.length,
              entries: entriesCount,
              onTime,
              late,
              noEntry,
              exempt,
            },
            items,
          },
          { status: 200, headers }
        );
      }

      const query = schoolOnlyQuerySchema.parse(rawQuery);
      const schoolId = query.schoolId;
      await deps.authorizeScanner(actorId, schoolId);
      const gService = deps.gateService();
      const segments = url.pathname.split('/').filter(Boolean);

      if (resource === 'context') {
        const state = await gService.getGateConsoleState(actorId, schoolId);
        return Response.json(state, { status: 200, headers });
      }

      if (resource === 'previewPhoto') {
        // /api/v1/gate/previews/{id}/photo
        const previewId = uuid.parse(segments.at(-2));
        const photo = await gService.getActivePreviewPrivatePhoto(actorId, schoolId, previewId);
        const imgHeaders = new Headers(headers);
        imgHeaders.set('Content-Type', photo.mimeType);
        imgHeaders.set('Content-Disposition', 'inline');
        return new Response(new Uint8Array(photo.buffer), { status: 200, headers: imgHeaders });
      }

      // All POST mutations require UUID Idempotency-Key
      const idempotencyKey = uuid.parse(request.headers.get('Idempotency-Key'));
      const rawBody = await readJson(request);

      if (resource === 'channels') {
        await gService.assertAdminAccess(actorId, schoolId);
        const body = channelsBodySchema.parse(rawBody);
        const httpStatus = 200;
        const responseBody = await deps.runIdempotent(
          {
            actorId,
            schoolId,
            operationName: 'gate.channels',
            idempotencyKey,
            requestHash: computeCanonicalRequestHash({ method, path: url.pathname, schoolId, body, actorId }),
            httpStatus,
          },
          () => gService.updateAttendanceChannels(actorId, schoolId, body)
        );
        return Response.json(responseBody, { status: httpStatus, headers });
      }

      if (resource === 'openDay') {
        await gService.assertAdminAccess(actorId, schoolId);
        const body = openDayBodySchema.parse(rawBody);
        const targetSchoolDay = body.schoolDay || createAttendanceClock().todaySchoolDay();
        const httpStatus = 201;
        const responseBody = await deps.runIdempotent(
          {
            actorId,
            schoolId,
            operationName: 'gate.openDay',
            idempotencyKey,
            requestHash: computeCanonicalRequestHash({
              method,
              path: url.pathname,
              schoolId,
              body: { shiftId: body.shiftId, schoolDay: targetSchoolDay },
              actorId,
            }),
            httpStatus,
          },
          () => gService.createGateDay(actorId, schoolId, { shiftId: body.shiftId, schoolDay: targetSchoolDay })
        );
        return Response.json(responseBody, { status: httpStatus, headers });
      }

      if (resource === 'closeDay') {
        // /api/v1/gate/days/{id}/close
        const gateDayId = uuid.parse(segments.at(-2));
        emptyOrObjectSchema.parse(rawBody ?? {});
        const httpStatus = 200;
        const responseBody = await deps.runIdempotent(
          {
            actorId,
            schoolId,
            operationName: 'gate.closeDay',
            idempotencyKey,
            requestHash: computeCanonicalRequestHash({ method, path: url.pathname, schoolId, gateDayId, actorId }),
            httpStatus,
          },
          () => gService.closeGateDay(actorId, schoolId, gateDayId)
        );
        return Response.json(responseBody, { status: httpStatus, headers });
      }

      if (resource === 'openScanContext') {
        const body = openScanContextBodySchema.parse(rawBody);
        const httpStatus = 201;
        const responseBody = await deps.runIdempotent(
          {
            actorId,
            schoolId,
            operationName: 'gate.openScanContext',
            idempotencyKey,
            requestHash: computeCanonicalRequestHash({ method, path: url.pathname, schoolId, body, actorId }),
            httpStatus,
          },
          () => gService.createScanContext(actorId, schoolId, body)
        );
        return Response.json(responseBody, { status: httpStatus, headers });
      }

      if (resource === 'endScanContext') {
        // /api/v1/gate/scan-contexts/{id}/end
        const contextId = uuid.parse(segments.at(-2));
        emptyOrObjectSchema.parse(rawBody ?? {});
        const httpStatus = 200;
        const responseBody = await deps.runIdempotent(
          {
            actorId,
            schoolId,
            operationName: 'gate.endScanContext',
            idempotencyKey,
            requestHash: computeCanonicalRequestHash({ method, path: url.pathname, schoolId, contextId, actorId }),
            httpStatus,
          },
          () => gService.endScanContextOwned(actorId, schoolId, contextId)
        );
        return Response.json(responseBody, { status: httpStatus, headers });
      }

      if (resource === 'qrPreview') {
        const body = qrPreviewBodySchema.parse(rawBody);
        const httpStatus = 201;
        const responseBody = await deps.runIdempotent(
          {
            actorId,
            schoolId,
            operationName: 'gate.qrPreview',
            idempotencyKey,
            requestHash: computeCanonicalRequestHash({
              method,
              path: url.pathname,
              schoolId,
              scanContextId: body.scanContextId,
              tokenDigest: computeCanonicalRequestHash({ token: body.token }),
              actorId,
            }),
            httpStatus,
          },
          async () => {
            const preview = await gService.previewQr(actorId, schoolId, {
              scanContextId: body.scanContextId,
              token: body.token,
            });
            return sanitizePreviewResponse(gService, schoolId, preview);
          }
        );
        return Response.json(responseBody, { status: httpStatus, headers });
      }

      if (resource === 'manualPreview') {
        const body = manualPreviewBodySchema.parse(rawBody);
        const httpStatus = 201;
        const responseBody = await deps.runIdempotent(
          {
            actorId,
            schoolId,
            operationName: 'gate.manualPreview',
            idempotencyKey,
            requestHash: computeCanonicalRequestHash({ method, path: url.pathname, schoolId, body, actorId }),
            httpStatus,
          },
          async () => {
            const preview = await gService.previewManual(actorId, schoolId, body);
            return sanitizePreviewResponse(gService, schoolId, preview);
          }
        );
        return Response.json(responseBody, { status: httpStatus, headers });
      }

      if (resource === 'confirmPreview') {
        // /api/v1/gate/previews/{id}/confirm — idempotencia atómica dentro de confirmGate en una sola transacción
        const previewId = uuid.parse(segments.at(-2));
        emptyOrObjectSchema.parse(rawBody ?? {});
        const responseBody = await gService.confirmGate(
          actorId,
          schoolId,
          { previewId },
          { idempotencyKey, correlationId }
        );
        return Response.json(responseBody, { status: 200, headers });
      }

      if (resource === 'cancelPreview') {
        // /api/v1/gate/previews/{id}/cancel
        const previewId = uuid.parse(segments.at(-2));
        emptyOrObjectSchema.parse(rawBody ?? {});
        const httpStatus = 200;
        const responseBody = await deps.runIdempotent(
          {
            actorId,
            schoolId,
            operationName: 'gate.cancelPreview',
            idempotencyKey,
            requestHash: computeCanonicalRequestHash({ method, path: url.pathname, schoolId, previewId, actorId }),
            httpStatus,
          },
          () => gService.cancelPreview(actorId, schoolId, previewId)
        );
        return Response.json(responseBody, { status: httpStatus, headers });
      }

      if (resource === 'recordClosedArrival') {
        const body = ClosedGateArrivalInputSchema.parse(rawBody);
        const responseBody = await deps.runIdempotent({
          actorId, schoolId, idempotencyKey, operationName: 'gate.recordClosedArrival', httpStatus: 201, atomic: true,
          requestHash: computeCanonicalRequestHash({ method, path: url.pathname, schoolId, body, actorId }),
        }, async (transaction) => {
          if (!transaction) throw new DependencyUnavailableError();
          return gService.recordClosedArrival(actorId, schoolId, body, transaction, correlationId);
        });
        return Response.json(responseBody, { status: 201, headers });
      }

      // createException: /api/v1/gate/exceptions — exigir canal Puerta habilitado (DEC-20)
      await gService.assertGateOperational(schoolId);
      const body = createExceptionBodySchema.parse(rawBody);
      const httpStatus = 201;
      const responseBody = await deps.runIdempotent(
        {
          actorId,
          schoolId,
          operationName: 'gate.createException',
          idempotencyKey,
          requestHash: computeCanonicalRequestHash({ method, path: url.pathname, schoolId, body, actorId }),
          httpStatus,
        },
        async () => {
          const gateDay = await gService.getGateDay(actorId, schoolId, body.gateDayId);
          const resolvedStudentId =
            body.studentId || (await gService.resolveStudentIdByCode(actorId, schoolId, body.studentCode!));
          const hhmm = body.declaredTime.length === 5 ? `${body.declaredTime}:00` : body.declaredTime;
          const effectiveArrivalAt = new Date(`${gateDay.schoolDay}T${hhmm}-05:00`).toISOString();
          return deps.correctionService().requestCorrection(actorId, schoolId, {
            context: 'GATE',
            targetId: body.gateDayId,
            studentId: resolvedStudentId,
            schoolDay: gateDay.schoolDay,
            type: 'LATE_ARRIVAL',
            requestedChange: {
              effectiveArrivalAt,
              punctuality: 'LATE',
            },
            reason: body.reason,
          });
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
    context: handle('context'),
    updateChannels: handle('channels'),
    openDay: handle('openDay'),
    closeDay: handle('closeDay'),
    openScanContext: handle('openScanContext'),
    endScanContext: handle('endScanContext'),
    qrPreview: handle('qrPreview'),
    studentsSearch: handle('studentsSearch'),
    manualPreview: handle('manualPreview'),
    previewPhoto: handle('previewPhoto'),
    confirmPreview: handle('confirmPreview'),
    cancelPreview: handle('cancelPreview'),
    entries: handle('entries'),
    createException: handle('createException'),
    recordClosedArrival: handle('recordClosedArrival'),
  };
}

export function buildGateService(): GateService {
  const pool = getAppPool();
  const clock = createAttendanceClock();
  const secret = configuredSecret();
  const authService = new AuthService(pool, new SystemClock(), secret);
  const structureService = new StructureService(pool, clock, authService);
  const studentService = new StudentService(pool, clock, authService, secret);
  const credentialService = new CredentialService(pool, clock, authService);
  return new GateService(pool, clock, authService, structureService, studentService, credentialService);
}

function buildCorrectionService(): CorrectionService {
  const pool = getAppPool();
  const clock = new SystemClock();
  const authService = new AuthService(pool, clock, configuredSecret());
  return new CorrectionService(pool, clock, authService, buildGateService());
}

export const gateHttp = createGateHandlers({
  identify: (token) => new AuthService(getAppPool(), new SystemClock(), configuredSecret()).getMe(token),
  authorizeScanner: async (actor, school) => {
    const today = new SystemClock().todaySchoolDay();
    const pool = getAppPool();
    const roleRes = await pool.query(
      `SELECT 1 FROM app.account_roles r
       JOIN app.accounts a ON a.id = r.account_id AND a.active = TRUE
       WHERE r.account_id = $1 AND r.school_id = $2
         AND r.role IN ('ADMIN', 'CONTROL_STAFF')
         AND r.valid_from <= $3 AND (r.valid_to IS NULL OR r.valid_to >= $3)`,
      [actor, school, today]
    );
    if (roleRes.rowCount) return;

    const grantRes = await pool.query(
      `SELECT 1 FROM app.scope_grants sg
       JOIN app.accounts a ON a.id = sg.account_id AND a.active = TRUE
       WHERE sg.account_id = $1
         AND sg.permission = 'gate.scan'
         AND sg.valid_from <= $3 AND (sg.valid_to IS NULL OR sg.valid_to >= $3)
         AND sg.revoked_at IS NULL
         AND (
           (sg.scope_type = 'SCHOOL' AND sg.scope_id = $2)
           OR (sg.scope_type IN ('GATE_SHIFT', 'SHIFT') AND EXISTS (
             SELECT 1 FROM app.shifts sh WHERE sh.id = sg.scope_id AND sh.school_id = $2
           ))
           OR (sg.scope_type = 'GATE_POINT' AND EXISTS (
             SELECT 1 FROM app.gate_points gp WHERE gp.id = sg.scope_id AND gp.school_id = $2
           ))
         )`,
      [actor, school, today]
    );
    if (!grantRes.rowCount) throw new ForbiddenError();
  },
  gateService: buildGateService,
  correctionService: buildCorrectionService,
  runIdempotent: runPgIdempotent,
});
