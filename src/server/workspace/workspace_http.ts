import { authHttp } from '../auth/auth_http.js';
import { SessionViewSchema, type SessionView } from '../contracts/dtos/auth.js';
import { WorkspaceViewSchema } from '../contracts/dtos/workspace.js';
import { resolveCorrelationId } from '../contracts/correlation.js';
import { AppError } from '../contracts/errors.js';
import { getAppPool } from '../db/pool.js';
import { SystemClock } from '../utils/clock.js';
import { WorkspaceService } from './workspace_service.js';

interface WorkspaceDependencies {
  identify: (request: Request) => Promise<Response>;
  load: (session: SessionView) => Promise<unknown>;
}

export function createWorkspaceHandler(deps: WorkspaceDependencies) {
  return async (request: Request): Promise<Response> => {
    const headers = new Headers({ 'Cache-Control': 'private, no-store',
      'x-correlation-id': resolveCorrelationId(request.headers.get('x-correlation-id') ?? undefined) });
    const failure = (status: number, code: string, message: string) => Response.json({ error: {
      code, message, correlationId: headers.get('x-correlation-id'), retryable: status === 503,
    } }, { status, headers });
    try {
      const identity = await deps.identify(request);
      if (!identity.ok) {
        identity.headers.forEach((value, key) => headers.set(key, value));
        headers.set('Cache-Control', 'private, no-store');
        return new Response(identity.body, { status: identity.status, headers });
      }
      const session = SessionViewSchema.parse(await identity.json());
      if (session.mfaRequired && !session.mfaVerified) return failure(403, 'MFA_REQUIRED', 'Completa la verificación adicional para acceder a tu espacio.');
      const view = WorkspaceViewSchema.parse(await deps.load(session));
      return Response.json(view, { headers });
    } catch (error) {
      if (error instanceof AppError && error.statusCode === 401) return failure(401, 'UNAUTHORIZED', 'Tu sesión ha terminado. Vuelve a iniciar sesión.');
      if (error instanceof AppError && error.statusCode === 403) return failure(403, 'FORBIDDEN', 'No tienes acceso a este espacio.');
      return failure(503, 'DEPENDENCY_UNAVAILABLE', 'No pudimos cargar tu espacio. Inténtalo nuevamente.');
    }
  };
}

export const workspaceHttp = createWorkspaceHandler({
  identify: authHttp.me,
  load: session => new WorkspaceService(getAppPool(), new SystemClock()).getWorkspace(session),
});
