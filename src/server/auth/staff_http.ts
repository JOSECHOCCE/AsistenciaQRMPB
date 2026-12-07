import { z, ZodError } from 'zod';
import { AuthService } from './auth_service.js';
import { configuredSecret, readJson, requireJsonOrigin, sessionToken } from './auth_http.js';
import {
  StaffAccountPatchSchema,
  StaffInviteInputSchema,
  type SessionView,
} from '../contracts/dtos/auth.js';
import { resolveCorrelationId } from '../contracts/correlation.js';
import {
  AppError,
  ConflictError,
  DependencyUnavailableError,
  ForbiddenError,
  ValidationError,
} from '../contracts/errors.js';
import { getAppPool } from '../db/pool.js';
import { readIdentityMailConfig } from './identity_mail_config.js';
import { RecoveryMailQueue, type StaffInvitationEnqueue } from './identity_mail_queue.js';
import { computeCanonicalRequestHash } from '../operations/operation_service.js';
import { SystemClock } from '../utils/clock.js';

export interface StaffIdempotencyContext {
  actorId: string;
  schoolId: string;
  operationName: string;
  idempotencyKey: string;
  requestHash: string;
  httpStatus: number;
}

export interface StaffHttpDependencies {
  identify: (token: string) => Promise<SessionView>;
  authorizeAdmin: (actorId: string, schoolId: string) => Promise<void>;
  authService: () => AuthService;
  resolveInvitationEnqueue?: () => StaffInvitationEnqueue | undefined;
  runIdempotent: <T>(ctx: StaffIdempotencyContext, work: () => Promise<T>) => Promise<T>;
}

const uuid = z.string().uuid();
const schoolQuerySchema = z.object({ schoolId: uuid }).strict();

function staffInvitationOrigin(request: Request): string {
  const production = process.env.NODE_ENV === 'production';
  const configured = process.env.APP_URL?.trim();
  if (!production && !configured) return new URL(request.url).origin;

  let url: URL;
  try {
    url = new URL(configured ?? '');
  } catch {
    throw new DependencyUnavailableError('Configura el dominio público de las invitaciones.');
  }
  const host = url.hostname.replace(/\.$/, '');
  const loopback = host === 'localhost' || host.endsWith('.localhost') ||
    /^127(?:\.\d{1,3}){3}$/.test(host) || host === '[::1]';
  const validProtocol = url.protocol === 'https:' || (!production && loopback && url.protocol === 'http:');
  if (!validProtocol || (production && loopback) || url.username || url.password ||
      url.pathname !== '/' || url.search || url.hash) {
    throw new DependencyUnavailableError('Configura el dominio público de las invitaciones.');
  }
  return url.origin;
}

function parseQuery<T extends z.ZodTypeAny>(request: Request, schema: T): z.infer<T> {
  const url = new URL(request.url);
  const raw: Record<string, string> = {};
  for (const [k, v] of url.searchParams.entries()) {
    if (k in raw) throw new ValidationError(`Parámetro duplicado: ${k}`);
    raw[k] = v;
  }
  const parsed = schema.safeParse(raw);
  if (!parsed.success) throw new ValidationError(parsed.error.issues[0]?.message || 'Parámetros inválidos.');
  return parsed.data;
}

function readIdempotencyKey(request: Request): string {
  const raw = request.headers.get('idempotency-key')?.trim() || '';
  if (!uuid.safeParse(raw).success) {
    throw new ValidationError('Encabezado Idempotency-Key (UUID) obligatorio.');
  }
  return raw;
}

function extractPathId(request: Request, pattern: RegExp): string {
  const pathname = new URL(request.url).pathname;
  const match = pathname.match(pattern);
  const id = match?.[1] || '';
  if (!uuid.safeParse(id).success) {
    throw new ValidationError('Identificador de recurso inválido.');
  }
  return id;
}

function jsonResponse(body: unknown, status: number, correlationId: string): Response {
  return Response.json(body, {
    status,
    headers: {
      'Cache-Control': 'private, no-store',
      Vary: 'Cookie',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      'x-correlation-id': correlationId,
    },
  });
}

async function runPgIdempotent<T>(ctx: StaffIdempotencyContext, work: () => Promise<T>): Promise<T> {
  const pool = getAppPool();
  const reserveClient = await pool.connect();
  try {
    await reserveClient.query('BEGIN');
    await reserveClient.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [
      `staff-key:${ctx.actorId}:${ctx.operationName}:${ctx.idempotencyKey}`,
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
      `staff-key:${ctx.actorId}:${ctx.operationName}:${ctx.idempotencyKey}`,
    ]);
    const resourceId =
      result && typeof result === 'object'
        ? String((result as Record<string, unknown>).id || (result as Record<string, unknown>).resourceId || '') || null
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
  } catch (err) {
    await saveClient.query('ROLLBACK');
    throw err;
  } finally {
    saveClient.release();
  }

  return result;
}

export function createStaffHandlers(deps: StaffHttpDependencies) {
  async function authenticateAdmin(request: Request, requireMfa: boolean): Promise<{ session: SessionView; schoolId: string }> {
    const token = sessionToken(request);
    const session = await deps.identify(token);
    if (session.mfaRequired && !session.mfaVerified) {
      throw new ForbiddenError('Requiere verificación de segundo factor (MFA) activa.');
    }
    if (requireMfa && !session.mfaVerified) {
      throw new ForbiddenError('Esta acción requiere verificación de segundo factor (MFA) activa.');
    }
    const { schoolId } = parseQuery(request, schoolQuerySchema);
    await deps.authorizeAdmin(session.accountId, schoolId);
    return { session, schoolId };
  }

  function handleError(err: unknown, correlationId: string): Response {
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
          message: 'Ocurrió un error interno al procesar la solicitud de personal.',
          correlationId,
        },
      },
      500,
      correlationId
    );
  }

  return {
    async list(request: Request): Promise<Response> {
      const correlationId = resolveCorrelationId(request.headers.get('x-correlation-id') ?? undefined);
      try {
        const { session, schoolId } = await authenticateAdmin(request, false);
        const directory = await deps.authService().listStaffDirectory(
          session.accountId,
          schoolId,
          session.mfaVerified
        );
        return jsonResponse(directory, 200, correlationId);
      } catch (err) {
        return handleError(err, correlationId);
      }
    },

    async invite(request: Request): Promise<Response> {
      const correlationId = resolveCorrelationId(request.headers.get('x-correlation-id') ?? undefined);
      try {
        requireJsonOrigin(request);
        const { session, schoolId } = await authenticateAdmin(request, true);
        const idemKey = readIdempotencyKey(request);
        const body = StaffInviteInputSchema.parse(await readJson(request));
        const requestHash = computeCanonicalRequestHash({ op: 'staff.invite', schoolId, body });

        // El token crudo nunca se persiste en app.idempotency_records; solo se devuelve en la creación fresca.
        let freshActivationUrl: string | null = null;
        const origin = staffInvitationOrigin(request);

        const persisted = await deps.runIdempotent(
          {
            actorId: session.accountId,
            schoolId,
            operationName: 'staff.invite',
            idempotencyKey: idemKey,
            requestHash,
            httpStatus: 201,
          },
          async () => {
            const created = await deps.authService().invite(
              session.accountId,
              schoolId,
              {
                email: body.email.trim().toLowerCase(),
                roles: body.roles,
                givenNames: body.givenNames,
                familyNames: body.familyNames,
              },
              correlationId,
              deps.resolveInvitationEnqueue?.()
            );
            freshActivationUrl = `${origin}/access?flow=invitation#token=${encodeURIComponent(created.rawToken)}`;
            return {
              status: created.ack.status,
              resourceId: created.ack.resourceId,
              email: body.email.trim().toLowerCase(),
              displayName: `${body.givenNames} ${body.familyNames}`.trim(),
              roles: body.roles,
              expiresAt: created.expiresAt,
            };
          }
        );

        return jsonResponse(
          {
            ...persisted,
            activationUrl: freshActivationUrl,
            replayed: freshActivationUrl === null,
          },
          201,
          correlationId
        );
      } catch (err) {
        return handleError(err, correlationId);
      }
    },

    async cancelInvitation(request: Request): Promise<Response> {
      const correlationId = resolveCorrelationId(request.headers.get('x-correlation-id') ?? undefined);
      try {
        requireJsonOrigin(request);
        const { session, schoolId } = await authenticateAdmin(request, true);
        const idemKey = readIdempotencyKey(request);
        const invitationId = extractPathId(request, /\/api\/v1\/staff\/invitations\/([^/]+)\/cancel$/);
        const body = request.body ? await readJson(request) : {};
        if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).length > 0) {
          throw new ValidationError('No se admiten campos adicionales al anular una invitación.');
        }
        const requestHash = computeCanonicalRequestHash({ op: 'staff.cancelInvitation', schoolId, invitationId });
        const result = await deps.runIdempotent(
          {
            actorId: session.accountId,
            schoolId,
            operationName: 'staff.cancelInvitation',
            idempotencyKey: idemKey,
            requestHash,
            httpStatus: 200,
          },
          () => deps.authService().cancelInvitation(session.accountId, schoolId, invitationId, correlationId)
        );
        return jsonResponse(result, 200, correlationId);
      } catch (err) {
        return handleError(err, correlationId);
      }
    },

    async updateAccount(request: Request): Promise<Response> {
      const correlationId = resolveCorrelationId(request.headers.get('x-correlation-id') ?? undefined);
      try {
        requireJsonOrigin(request);
        const { session, schoolId } = await authenticateAdmin(request, true);
        const idemKey = readIdempotencyKey(request);
        const targetId = extractPathId(request, /\/api\/v1\/staff\/([^/]+)$/);
        const body = StaffAccountPatchSchema.parse(await readJson(request));
        const requestHash = computeCanonicalRequestHash({ op: 'staff.updateAccount', schoolId, targetId, body });
        const updated = await deps.runIdempotent(
          {
            actorId: session.accountId,
            schoolId,
            operationName: 'staff.updateAccount',
            idempotencyKey: idemKey,
            requestHash,
            httpStatus: 200,
          },
          () =>
            deps.authService().updateStaffAccount(
              session.accountId,
              schoolId,
              targetId,
              body,
              session,
              correlationId
            )
        );
        return jsonResponse(updated, 200, correlationId);
      } catch (err) {
        return handleError(err, correlationId);
      }
    },
  };
}

let cachedAuth: AuthService | null = null;
function getRuntimeAuth(): AuthService {
  if (!cachedAuth) {
    cachedAuth = new AuthService(getAppPool(), new SystemClock(), configuredSecret());
  }
  return cachedAuth;
}

export const staffHttp = createStaffHandlers({
  identify: (token) => getRuntimeAuth().getMe(token),
  authorizeAdmin: (actorId, schoolId) => getRuntimeAuth().assertAdminAccess(actorId, schoolId),
  authService: getRuntimeAuth,
  resolveInvitationEnqueue: () => {
    if (process.env.STAFF_INVITATION_MAIL_ENABLED !== 'true') return undefined;
    const config = readIdentityMailConfig();
    if (!config) throw new DependencyUnavailableError('El correo de invitación no está configurado.');
    const queue = new RecoveryMailQueue(getAppPool(), config);
    return (client, job) => queue.enqueueInvitation(client, job);
  },
  runIdempotent: runPgIdempotent,
});
