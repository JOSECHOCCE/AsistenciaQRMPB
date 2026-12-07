import { NextRequest } from 'next/server';
import { AuthService } from '../../../../../server/auth/auth_service.js';
import { configuredSecret } from '../../../../../server/auth/auth_http.js';
import { OperationService } from '../../../../../server/operations/operation_service.js';
import { getAppPool } from '../../../../../server/db/pool.js';
import { SystemClock } from '../../../../../server/utils/clock.js';
import { resolveCorrelationId } from '../../../../../server/contracts/correlation.js';
import {
  AppError,
  AuthenticationError,
  DependencyUnavailableError,
  ValidationError,
  formatErrorResponse,
} from '../../../../../server/contracts/errors.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

interface RouteContext {
  params: Promise<{ operationKey: string }>;
}

export async function GET(request: NextRequest, context: RouteContext): Promise<Response> {
  const correlationId = resolveCorrelationId(request.headers.get('x-correlation-id') ?? undefined);
  const headers = {
    'Cache-Control': 'private, no-store',
    'x-correlation-id': correlationId,
    'Content-Type': 'application/json; charset=utf-8',
  };

  try {
    const { operationKey } = await context.params;

    const token = request.cookies.get('school_session')?.value;
    if (!token) {
      throw new AuthenticationError('Sesión no encontrada o cookie ausente');
    }

    const secret = configuredSecret();

    const allowed = new Set(['operationName']);
    let operationName: string | undefined;

    for (const [key, value] of request.nextUrl.searchParams) {
      if (!allowed.has(key)) {
        throw new ValidationError(`Parámetro de consulta no permitido: ${key}`);
      }
      if (operationName !== undefined) {
        throw new ValidationError('Parámetro operationName duplicado');
      }
      operationName = value;
    }

    if (!operationName || operationName.trim() === '') {
      throw new ValidationError('El parámetro operationName es requerido');
    }

    const pool = getAppPool();
    const clock = new SystemClock();
    const authService = new AuthService(pool, clock, secret);
    const operationService = new OperationService(pool, clock, authService);

    const operation = await operationService.getOperationForSession(token, operationKey, operationName);

    return Response.json(operation, { status: 200, headers });
  } catch (error) {
    const safe =
      error instanceof AppError
        ? error
        : new DependencyUnavailableError('No se pudo consultar la operación temporalmente');
    const body = formatErrorResponse(safe, correlationId);
    return Response.json(body, { status: safe.statusCode, headers });
  }
}
