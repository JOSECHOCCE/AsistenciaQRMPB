import type { PoolClient } from 'pg';
import { z, ZodError } from 'zod';
import { AuthService } from '../auth/auth_service.js';
import { configuredSecret, readJson, requireJsonOrigin, sessionToken } from '../auth/auth_http.js';
import type { SessionView } from '../contracts/dtos/auth.js';
import {
  EditGuardianContactInputSchema,
  IssueFamilyFlyersInputSchema,
  RevokeFamilyCodeInputSchema,
  RevokeGuardianLinkBodySchema,
} from '../contracts/dtos/guardian.js';
import { resolveCorrelationId } from '../contracts/correlation.js';
import {
  AppError,
  DependencyUnavailableError,
  ForbiddenError,
  ValidationError,
} from '../contracts/errors.js';
import { getAppPool } from '../db/pool.js';
import { computeCanonicalRequestHash } from '../operations/operation_service.js';
import { SystemClock } from '../utils/clock.js';
import { familyFlyerOrigin } from './family_flyer_origin.js';
import { FamilyService } from './family_service.js';
import { runFamilyIdempotent, type FamilyIdempotencyContext } from './family_transactions.js';

export interface FamilyHttpDependencies {
  identify: (token: string) => Promise<SessionView>;
  authorizeAdmin: (actorId: string, schoolId: string) => Promise<void>;
  familyService: () => FamilyService;
  runIdempotent: <T>(ctx: FamilyIdempotencyContext, work: (client?: PoolClient) => Promise<T>) => Promise<T>;
}

const uuid = z.string().uuid();
const schoolQuerySchema = z.object({ schoolId: uuid }).strict();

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

function privateHeaders(correlationId: string): Headers {
  return new Headers({
    'Cache-Control': 'private, no-store',
    Vary: 'Cookie',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'x-correlation-id': correlationId,
  });
}

function jsonResponse(body: unknown, status: number, correlationId: string): Response {
  return Response.json(body, { status, headers: privateHeaders(correlationId) });
}

export function createFamilyHandlers(deps: FamilyHttpDependencies) {
  async function authenticateAdmin(
    request: Request,
    requireMfa: boolean
  ): Promise<{ session: SessionView; schoolId: string; token: string }> {
    const token = sessionToken(request);
    const session = await deps.identify(token);
    if (session.mfaRequired && !session.mfaVerified) {
      throw new ForbiddenError('Requiere verificación de segundo factor (MFA) activa.');
    }
    if (requireMfa && !session.mfaVerified) {
      throw new ForbiddenError('Esta acción administrativa requiere verificación de segundo factor (MFA) activa.');
    }
    const { schoolId } = parseQuery(request, schoolQuerySchema);
    await deps.authorizeAdmin(session.accountId, schoolId);
    return { session, schoolId, token };
  }

  async function requireFamilyFlyer(request: Request, requireMfa: boolean): Promise<Response> {
    const correlationId = resolveCorrelationId(request.headers.get('x-correlation-id') ?? undefined);
    try {
      requireJsonOrigin(request);
      await authenticateAdmin(request, requireMfa);
      return jsonResponse({
        error: {
          code: 'FAMILY_FLYER_REQUIRED',
          message: 'Los vínculos nuevos se activan con el código del volante familiar.',
          correlationId,
        },
      }, 410, correlationId);
    } catch (err) {
      return handleError(err, correlationId);
    }
  }

  async function mutateFamilyObject<Input, Result>(
    request: Request,
    operationName: string,
    path: RegExp,
    schema: z.ZodType<Input, z.ZodTypeDef, unknown>,
    work: (service: FamilyService, actorId: string, schoolId: string, id: string, input: Input, correlationId: string, client?: PoolClient) => Promise<Result>
  ): Promise<Response> {
    const correlationId = resolveCorrelationId(request.headers.get('x-correlation-id') ?? undefined);
    try {
      requireJsonOrigin(request);
      const { session, schoolId, token } = await authenticateAdmin(request, true);
      const actorId = session.accountId;
      const idempotencyKey = readIdempotencyKey(request);
      const id = extractPathId(request, path);
      const input = schema.parse(await readJson(request));
      const result = await deps.runIdempotent({
        actorId, schoolId, operationName, idempotencyKey, httpStatus: 200,
        requestHash: computeCanonicalRequestHash({ op: operationName, schoolId, id, input }),
        revalidateAccess: (client) => deps.familyService().assertAdminMutationSession(client, actorId, schoolId, token),
      }, (client) => work(deps.familyService(), actorId, schoolId, id, input, correlationId, client));
      return jsonResponse(result, 200, correlationId);
    } catch (err) {
      return handleError(err, correlationId);
    }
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
          message: 'Ocurrió un error interno al procesar apoderados y vínculos.',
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
        const directory = await deps.familyService().getFamilyDirectory(
          session.accountId,
          schoolId,
          session.mfaVerified
        );
        return jsonResponse(directory, 200, correlationId);
      } catch (err) {
        return handleError(err, correlationId);
      }
    },

    createManualLinks: (request: Request) => requireFamilyFlyer(request, true),

    async revokeLink(request: Request): Promise<Response> {
      const correlationId = resolveCorrelationId(request.headers.get('x-correlation-id') ?? undefined);
      try {
        requireJsonOrigin(request);
        const { session, schoolId, token } = await authenticateAdmin(request, true);
        const idemKey = readIdempotencyKey(request);
        const linkId = extractPathId(request, /\/api\/v1\/families\/links\/([^/]+)\/revoke$/);
        const body = RevokeGuardianLinkBodySchema.parse(await readJson(request));
        const requestHash = computeCanonicalRequestHash({ op: 'families.revokeLink', schoolId, linkId, body });

        const result = await deps.runIdempotent(
          {
            actorId: session.accountId,
            schoolId,
            operationName: 'families.revokeLink',
            idempotencyKey: idemKey,
            requestHash,
            httpStatus: 200,
            revalidateAccess: (client) => deps.familyService().assertAdminMutationSession(client, session.accountId, schoolId, token),
          },
          (client) => deps.familyService().revokeGuardianLink(session.accountId, schoolId, linkId, body, correlationId, client)
        );
        return jsonResponse(result, 200, correlationId);
      } catch (err) {
        return handleError(err, correlationId);
      }
    },

    async previewFlyers(request: Request): Promise<Response> {
      const correlationId = resolveCorrelationId(request.headers.get('x-correlation-id') ?? undefined);
      try {
        requireJsonOrigin(request);
        const { session, schoolId } = await authenticateAdmin(request, true);
        const input = IssueFamilyFlyersInputSchema.parse(await readJson(request));
        const preview = await deps.familyService().previewFamilyFlyers(session.accountId, schoolId, input);
        return jsonResponse(preview, 200, correlationId);
      } catch (err) {
        return handleError(err, correlationId);
      }
    },

    async issueFlyers(request: Request): Promise<Response> {
      const correlationId = resolveCorrelationId(request.headers.get('x-correlation-id') ?? undefined);
      try {
        requireJsonOrigin(request);
        const { session, schoolId, token } = await authenticateAdmin(request, true);
        const idemKey = readIdempotencyKey(request);
        const body = IssueFamilyFlyersInputSchema.parse(await readJson(request));
        const requestHash = computeCanonicalRequestHash({ op: 'families.issueFlyers', schoolId, body });
        const origin = familyFlyerOrigin(request);

        // The acknowledgement keeps only the ID and masked metadata of the encrypted artifact.
        let freshPdfBase64: string | null = null;

        const persisted = await deps.runIdempotent(
          {
            actorId: session.accountId,
            schoolId,
            operationName: 'families.issueFlyers',
            idempotencyKey: idemKey,
            requestHash,
            httpStatus: 201,
            revalidateAccess: (client) => deps.familyService().assertAdminMutationSession(client, session.accountId, schoolId, token),
          },
          async (client) => {
            const generated = await deps.familyService().issueFamilyFlyers(
              session.accountId,
              schoolId,
              body,
              origin,
              correlationId,
              client
            );
            freshPdfBase64 = generated.pdfBuffer.toString('base64');
            return {
              resourceId: generated.batch.id,
              batch: generated.batch,
              generatedCount: generated.generatedCount,
              expiresAt: generated.expiresAt,
              items: generated.items,
            };
          }
        );

        const replayed = freshPdfBase64 === null;
        let pdfBase64: string | null = freshPdfBase64;
        if (replayed && persisted.batch?.id) {
          const original = await deps.familyService().readFamilyFlyerBatch(session.accountId, schoolId, persisted.batch.id);
          pdfBase64 = original.pdfBuffer.toString('base64');
        }
        const isArchive = persisted.batch?.fileName.endsWith('.zip');
        return jsonResponse({
          ...persisted, ...(isArchive ? { archiveBase64: pdfBase64 } : { pdfBase64 }), replayed,
        }, 201, correlationId);
      } catch (err) {
        return handleError(err, correlationId);
      }
    },

    async downloadFlyerBatch(request: Request): Promise<Response> {
      const correlationId = resolveCorrelationId(request.headers.get('x-correlation-id') ?? undefined);
      try {
        const { session, schoolId } = await authenticateAdmin(request, true);
        const batchId = extractPathId(request, /\/families\/flyers\/([^/]+)\/pdf\/?$/);
        const { fileName, pdfBuffer } = await deps.familyService().readFamilyFlyerBatch(session.accountId, schoolId, batchId);
        const headers = privateHeaders(correlationId);
        headers.set('Content-Type', fileName.endsWith('.zip') ? 'application/zip' : 'application/pdf');
        headers.set('Content-Disposition', 'attachment; filename="' + fileName + '"');
        return new Response(new Uint8Array(pdfBuffer), { status: 200, headers });
      } catch (err) {
        return handleError(err, correlationId);
      }
    },

    editContact(request: Request): Promise<Response> {
      return mutateFamilyObject(request, 'families.editContact', /\/api\/v1\/families\/guardians\/([^/]+)\/contact$/,
        EditGuardianContactInputSchema,
        (service, actorId, schoolId, id, input, correlationId, client) =>
          service.editGuardianContact(actorId, schoolId, id, input, correlationId, client));
    },

    revokeCode(request: Request): Promise<Response> {
      return mutateFamilyObject(request, 'families.revokeCode', /\/api\/v1\/families\/codes\/([^/]+)\/revoke$/,
        RevokeFamilyCodeInputSchema,
        (service, actorId, schoolId, id, input, correlationId, client) =>
          service.revokeFamilyCode(actorId, schoolId, id, input, correlationId, client));
    },

    inspectImport: (request: Request) => requireFamilyFlyer(request, false),
    previewImport: (request: Request) => requireFamilyFlyer(request, false),
    commitImport: (request: Request) => requireFamilyFlyer(request, true),
  };
}

let cachedAuth: AuthService | null = null;
let cachedFamily: FamilyService | null = null;

function getRuntimeAuth(): AuthService {
  if (!cachedAuth) {
    cachedAuth = new AuthService(getAppPool(), new SystemClock(), configuredSecret());
  }
  return cachedAuth;
}

function getRuntimeFamily(): FamilyService {
  if (!cachedFamily) {
    cachedFamily = new FamilyService(getAppPool(), new SystemClock(), getRuntimeAuth(), configuredSecret());
  }
  return cachedFamily;
}

export const familyHttp = createFamilyHandlers({
  identify: (token) => getRuntimeAuth().getMe(token),
  authorizeAdmin: (actorId, schoolId) => getRuntimeFamily().assertAdminAccess(actorId, schoolId),
  familyService: getRuntimeFamily,
  runIdempotent: (context, work) => runFamilyIdempotent(getAppPool(), context, work),
});
