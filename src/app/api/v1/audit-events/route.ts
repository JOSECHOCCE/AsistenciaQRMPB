import { NextRequest } from 'next/server';
import { AuditService } from '../../../../server/audit/audit_service.js';
import { AuthService } from '../../../../server/auth/auth_service.js';
import { configuredSecret } from '../../../../server/auth/auth_http.js';
import { getAppPool } from '../../../../server/db/pool.js';
import { SystemClock } from '../../../../server/utils/clock.js';
import { resolveCorrelationId } from '../../../../server/contracts/correlation.js';
import {
  AppError, AuthenticationError, DependencyUnavailableError, ValidationError, formatErrorResponse,
} from '../../../../server/contracts/errors.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest): Promise<Response> {
  const correlationId = resolveCorrelationId(request.headers.get('x-correlation-id') ?? undefined);
  const headers = { 'Cache-Control': 'private, no-store', 'x-correlation-id': correlationId,
    'Content-Type': 'application/json; charset=utf-8' };
  try {
    const token = request.cookies.get('school_session')?.value;
    if (!token) throw new AuthenticationError();
    const secret = configuredSecret();
    const query: Record<string, unknown> = {};
    const allowed = new Set(['from', 'to', 'objectId', 'cursor', 'limit']);
    for (const [key, value] of request.nextUrl.searchParams) {
      if (!allowed.has(key) || Object.hasOwn(query, key)) throw new ValidationError('Parámetros de auditoría inesperados o repetidos');
      if (key === 'limit' && !/^\d+$/.test(value)) throw new ValidationError('El límite debe ser un entero entre 1 y 100');
      query[key] = key === 'limit' ? Number(value) : value;
    }
    const pool = getAppPool(), clock = new SystemClock();
    const service = new AuditService(pool, clock, new AuthService(pool, clock, secret));
    return Response.json(await service.listAuditForSession(token, query), { headers });
  } catch (error) {
    const safe = error instanceof AppError ? error : new DependencyUnavailableError('No se pudo consultar la auditoría temporalmente');
    const body = formatErrorResponse(safe, correlationId);
    const messages: Record<string, string> = {
      FORBIDDEN: 'No cuenta con autorización para consultar la auditoría',
      VALIDATION_ERROR: 'Filtros de auditoría inválidos',
      DEPENDENCY_UNAVAILABLE: 'La auditoría no está disponible temporalmente',
    };
    body.error.message = messages[safe.code] ?? body.error.message;
    return Response.json(body, { status: safe.statusCode, headers });
  }
}
