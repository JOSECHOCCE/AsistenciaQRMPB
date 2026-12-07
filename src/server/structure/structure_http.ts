import { z, ZodError } from 'zod';
import { AuthService } from '../auth/auth_service.js';
import { configuredSecret, readJson, requireJsonOrigin, sessionToken } from '../auth/auth_http.js';
import type { SessionView } from '../contracts/dtos/auth.js';
import { StructureKindEnumSchema } from '../contracts/dtos/structure.js';
import { resolveCorrelationId } from '../contracts/correlation.js';
import { AppError, DependencyUnavailableError, ForbiddenError, ValidationError } from '../contracts/errors.js';
import { getAppPool } from '../db/pool.js';
import { computeCanonicalRequestHash } from '../operations/operation_service.js';
import { SystemClock } from '../utils/clock.js';
import { StructureService } from './structure_service.js';
import type { StructureMutationContext } from './structure_transactions.js';

type Resource = 'config' | 'years' | 'year' | 'structure' | 'item' | 'assignments' | 'end';
export interface StructureHttpDependencies {
  identify: (token: string) => Promise<SessionView>;
  authorize: (actorId: string, schoolId: string, admin: boolean) => Promise<void>;
  service: () => StructureService;
}
const uuid = z.string().uuid();
const querySchema = z.object({
  schoolId: uuid,
  kind: StructureKindEnumSchema.optional(),
  academicYearId: uuid.optional(),
  sectionId: uuid.optional(),
  cursor: z.string().max(256).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
}).strict();

export function createStructureHandlers(deps: StructureHttpDependencies) {
  const handle = (resource: Resource) => async (request: Request): Promise<Response> => {
    const correlationId = resolveCorrelationId(request.headers.get('x-correlation-id') ?? undefined);
    const headers = new Headers({ 'Cache-Control': 'private, no-store', 'x-correlation-id': correlationId });
    try {
      const url = new URL(request.url);
      const method = request.method;
      const allowed = resource === 'config' ? ['GET','PATCH'] : resource === 'years' || resource === 'structure' || resource === 'assignments'
        ? ['GET','POST'] : resource === 'year' || resource === 'item' ? ['PATCH'] : ['POST'];
      if (!allowed.includes(method)) return Response.json({ error: { code: 'METHOD_NOT_ALLOWED', message: 'Método no permitido.', correlationId, retryable: false } }, { status: 405, headers: new Headers([...headers, ['Allow', allowed.join(', ')]]) });
      const writing = method !== 'GET';
      if (writing) requireJsonOrigin(request);
      const token = sessionToken(request);
      const session = await deps.identify(token);
      if (session.mfaRequired && !session.mfaVerified) throw new ForbiddenError('Completa la verificación adicional de seguridad.');
      const rawQuery: Record<string,string> = {};
      for (const [key,value] of url.searchParams) {
        if (key in rawQuery) throw new ValidationError('Parámetro duplicado.');
        rawQuery[key] = value;
      }
      const query = querySchema.parse(rawQuery);
      const id = ['year','item','end'].includes(resource) ? uuid.parse(url.pathname.split('/').at(resource === 'end' ? -2 : -1)) : undefined;
      if (resource === 'item' && !query.kind) throw new ValidationError('kind es obligatorio para modificar el catálogo.');
      await deps.authorize(session.accountId,query.schoolId,writing || resource === 'config' || resource === 'assignments');
      const service = deps.service();
      const actor = session.accountId, school = query.schoolId;
      let body: unknown; let status = method === 'POST' && resource !== 'end' ? 201 : 200;
      if (!writing) {
        if (resource === 'config') body = await service.getConfig(actor,school);
        else if (resource === 'years') body = await service.listYears(actor,school,query.cursor,query.limit);
        else if (resource === 'structure') body = await service.listStructure(actor,school,query);
        else body = await service.listRoomAssignments(actor,school,query);
      } else {
        const input = await readJson(request);
        const key = uuid.parse(request.headers.get('Idempotency-Key'));
        const context: StructureMutationContext = { sessionToken: token, idempotencyKey: key,
          requestHash: computeCanonicalRequestHash({ method,path: url.pathname,query,body: input,actorId: actor,schoolId: school }),
          operationName: `structure.${resource}.${method.toLowerCase()}`, httpStatus: status };
        if (resource === 'config') body = await service.updateConfig(actor,school,input as never,token,correlationId,context);
        else if (resource === 'years') body = await service.createYear(actor,school,input as never,correlationId,context);
        else if (resource === 'year') body = await service.updateYear(actor,school,id!,input as never,correlationId,context);
        else if (resource === 'structure') body = await service.createStructure(actor,school,input as never,correlationId,context);
        else if (resource === 'item') body = await service.updateStructure(actor,school,id!,input as never,correlationId,query.kind,context);
        else if (resource === 'end') body = await service.endRoomAssignment(actor,school,id!,input as never,correlationId,context);
        else {
          const result = await service.assignRoom(actor,school,input as never,correlationId,context);
          body = { status: 'OK',resourceId: result.id,version: result.version };
        }
      }
      return Response.json(body,{ status,headers });
    } catch (error) {
      const safe = error instanceof AppError ? error : error instanceof ZodError ? new ValidationError('Revisa los datos de la solicitud.') : new DependencyUnavailableError();
      return Response.json({ error: { code: safe.code,message: safe.message,correlationId,retryable: safe.retryable } }, { status: safe.statusCode,headers });
    }
  };
  return { config: handle('config'),years: handle('years'),year: handle('year'),structure: handle('structure'),item: handle('item'),assignments: handle('assignments'),end: handle('end') };
}

export const structureHttp = createStructureHandlers({
  identify: token => new AuthService(getAppPool(),new SystemClock(),configuredSecret()).getMe(token),
  authorize: async (actorId,schoolId,admin) => {
    const result = await getAppPool().query(`SELECT 1 FROM app.account_roles r JOIN app.accounts a ON a.id=r.account_id
      WHERE r.account_id=$1 AND r.school_id=$2 AND a.active AND (NOT $4::boolean OR r.role='ADMIN')
      AND r.valid_from <= $3 AND (r.valid_to IS NULL OR r.valid_to >= $3)`, [actorId,schoolId,new SystemClock().todaySchoolDay(),admin]);
    if (!result.rowCount) throw new ForbiddenError();
  },
  service: () => new StructureService(getAppPool(),new SystemClock(),new AuthService(getAppPool(),new SystemClock(),configuredSecret())),
});
