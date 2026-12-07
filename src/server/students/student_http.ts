import { createHash } from 'node:crypto';
import { z, ZodError } from 'zod';
import { AuthService } from '../auth/auth_service.js';
import { configuredSecret, readJson, requireJsonOrigin, sessionToken } from '../auth/auth_http.js';
import type { SessionView } from '../contracts/dtos/auth.js';
import { RosterIncorporationSchema, RosterTransferSchema, type Student } from '../contracts/dtos/student.js';
import { resolveCorrelationId } from '../contracts/correlation.js';
import { AppError, DependencyUnavailableError, ForbiddenError, NotFoundError, ValidationError } from '../contracts/errors.js';
import { getAppPool } from '../db/pool.js';
import { computeCanonicalRequestHash } from '../operations/operation_service.js';
import { SystemClock } from '../utils/clock.js';
import { MAX_PHOTO_BYTES } from './image_sanitizer.js';
import { StudentService } from './student_service.js';
import type { StudentMutationContext } from './student_transactions.js';

type Resource = 'students' | 'student' | 'deactivate' | 'photos' | 'photo' | 'content' | 'roster' | 'enrollments' | 'enrollment';
export interface StudentHttpDependencies {
  identify: (token: string) => Promise<SessionView>;
  authorize: (actorId: string, schoolId: string) => Promise<void>;
  service: () => StudentService;
  now?: () => number;
}
const uuid = z.string().uuid();
const querySchema = z.object({ schoolId: uuid, q: z.string().max(100).optional(), dni: z.string().regex(/^\d{1,8}$/).optional(),
  shift: z.enum(['morning', 'afternoon']).optional(), status: z.enum(['ACTIVE', 'INACTIVE']).optional(), sectionId: uuid.optional(),
  academicYearId: uuid.optional(), levelId: uuid.optional(), levelCode: z.string().min(1).max(30).optional(), gradeId: uuid.optional(),
  shiftId: uuid.optional(), asOfDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  cursor: z.string().max(120).optional(), limit: z.coerce.number().int().min(1).max(100).optional(),
  photoId: uuid.optional(), expires: z.coerce.number().int().positive().optional() }).strict();
const view = (student: Student) => ({ id: student.id, code: student.code, givenNames: student.givenNames, familyNames: student.familyNames,
  active: student.status === 'ACTIVE', status: student.status, version: student.version, documentType: student.documentType,
  documentNumber: student.documentNumber, ...(student.photoAvailable !== undefined ? { photoAvailable: student.photoAvailable } : {}) });

async function readPhoto(request: Request): Promise<{ buffer: Buffer; mime: string }> {
  const reader = request.body?.getReader();
  if (!reader) throw new ValidationError('Selecciona una fotografía.');
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_PHOTO_BYTES + 64 * 1024) { await reader.cancel(); throw new ValidationError('La fotografía excede el límite de 2 MB.'); }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  let form: FormData;
  try { form = await new Request(request.url, { method: 'POST', headers: request.headers, body: new Uint8Array(Buffer.concat(chunks)) }).formData(); }
  catch { throw new ValidationError('El archivo no pudo procesarse.'); }
  const file = form.get('file');
  if (!(file instanceof File) || form.getAll('file').length !== 1 || [...form.keys()].some(key => key !== 'file') || !file.size || file.size > MAX_PHOTO_BYTES) {
    throw new ValidationError('Envía una sola fotografía de hasta 2 MB.');
  }
  return { buffer: Buffer.from(await file.arrayBuffer()), mime: file.type };
}

export function createStudentHandlers(deps: StudentHttpDependencies) {
  const handle = (resource: Resource) => async (request: Request): Promise<Response> => {
    const correlationId = resolveCorrelationId(request.headers.get('x-correlation-id') ?? undefined);
    const headers = new Headers({ 'Cache-Control': 'private, no-store', 'x-correlation-id': correlationId,
      'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'Vary': 'Cookie' });
    try {
      const url = new URL(request.url), method = request.method;
      const allowed = resource === 'students' ? ['GET', 'POST'] : resource === 'student' ? ['GET', 'PATCH']
        : resource === 'enrollment' ? ['PATCH']
        : resource === 'deactivate' || resource === 'photos' || resource === 'enrollments' ? ['POST'] : ['GET'];
      if (!allowed.includes(method)) return Response.json({ error: { code: 'METHOD_NOT_ALLOWED', message: 'Método no permitido.', correlationId, retryable: false } }, { status: 405, headers: new Headers([...headers, ['Allow', allowed.join(', ')]]) });
      const writing = method !== 'GET';
      if (writing) {
        if (resource === 'photos') {
          if (request.headers.get('origin') !== url.origin || !request.headers.get('content-type')?.toLowerCase().startsWith('multipart/form-data;')) throw new ForbiddenError();
        } else requireJsonOrigin(request);
      }
      const token = sessionToken(request), session = await deps.identify(token);
      if (session.mfaRequired && !session.mfaVerified) throw new ForbiddenError('Completa la verificación adicional de seguridad.');
      const raw: Record<string, string> = {};
      for (const [key, value] of url.searchParams) { if (key in raw) throw new ValidationError('Parámetro duplicado.'); raw[key] = value; }
      const allowedQuery = resource === 'students' && method === 'GET'
        ? ['schoolId', 'q', 'dni', 'shift', 'status', 'sectionId', 'cursor', 'limit']
        : resource === 'roster'
          ? ['schoolId', 'academicYearId', 'levelId', 'levelCode', 'gradeId', 'sectionId', 'shiftId', 'shift', 'q', 'asOfDate', 'cursor', 'limit']
          : resource === 'content' ? ['schoolId', 'photoId', 'expires'] : ['schoolId'];
      if (Object.keys(raw).some(key => !allowedQuery.includes(key))) throw new ValidationError('Parámetro no permitido para esta operación.');
      const query = querySchema.parse(raw);
      const id = resource === 'students' || resource === 'roster' || resource === 'enrollments' ? undefined
        : uuid.parse(url.pathname.split('/').at(resource === 'student' || resource === 'enrollment' ? -1 : resource === 'content' ? -3 : -2));
      await deps.authorize(session.accountId, query.schoolId);
      const service = deps.service(), actor = session.accountId, school = query.schoolId;
      const photoView = (photo: { id: string; createdAt?: string }, fresh = false) => {
        const expiry = (fresh ? (deps.now?.() ?? Date.now()) : new Date(photo.createdAt ?? '').getTime()) + 300_000;
        if (!Number.isFinite(expiry)) throw new DependencyUnavailableError();
        return { photoId: photo.id, url: `${url.origin}/api/v1/students/${id}/photo/content?schoolId=${school}&photoId=${photo.id}&expires=${expiry}`, expiresAt: new Date(expiry).toISOString() };
      };
      if (!writing) {
        if (resource === 'roster') {
          try {
            const page = await service.listRoster(actor, school, {
              academicYearId: query.academicYearId,
              levelId: query.levelId,
              levelCode: query.levelCode,
              gradeId: query.gradeId,
              sectionId: query.sectionId,
              shiftId: query.shiftId,
              shift: query.shift,
              search: query.q,
              asOfDate: query.asOfDate,
              cursor: query.cursor,
              limit: query.limit,
            });
            return Response.json(page, { headers });
          } catch (err) {
            if (!query.academicYearId && err instanceof NotFoundError) {
              return Response.json({ academicYear: null, effectiveDate: null, items: [], nextCursor: null, totalCount: 0 }, { headers });
            }
            throw err;
          }
        }
        if (resource === 'students') {
          const page = await service.listStudents(actor, school, { search: query.q, dni: query.dni, shift: query.shift, sectionId: query.sectionId, status: query.status, cursor: query.cursor, limit: query.limit });
          return Response.json({ ...page, items: page.items.map(student => ({ ...view(student), photoAvailable: student.photoAvailable ?? false })) }, { headers });
        }
        if (resource === 'student') return Response.json(view(await service.getStudent(actor, school, id!)), { headers });
        if (resource === 'photo') {
          const photo = await service.getPhotoMetadata(actor, school, id!);
          if (!photo) throw new NotFoundError('El estudiante no tiene fotografía.');
          return Response.json(photoView(photo, true), { headers });
        }
        if (!query.photoId || !query.expires || query.expires <= (deps.now?.() ?? Date.now())) throw new ForbiddenError('La vista de fotografía venció. Vuelve a cargarla.');
        const photo = await service.getPrivatePhoto(actor, school, id!, query.photoId);
        headers.set('Content-Type', photo.mimeType);
        headers.set('Content-Disposition', 'inline');
        return new Response(new Uint8Array(photo.buffer), { headers });
      }
      const key = uuid.parse(request.headers.get('Idempotency-Key'));
      const photo = resource === 'photos' ? await readPhoto(request) : undefined;
      const input = photo ? { mime: photo.mime, sha256: createHash('sha256').update(photo.buffer).digest('hex') } : await readJson(request);
      const status = method === 'POST' && resource !== 'deactivate' ? 201 : 200;
      const context: StudentMutationContext = { sessionToken: token, idempotencyKey: key,
        requestHash: computeCanonicalRequestHash({ method, path: url.pathname, query, body: input, actorId: actor, schoolId: school }),
        operationName: `student.${resource}.${method.toLowerCase()}`, httpStatus: status };
      let body: unknown;
      if (resource === 'students') body = view(await service.createStudent(actor, school, input as never, correlationId, context));
      else if (resource === 'enrollments') {
        const result = await service.incorporateStudent(actor, school, RosterIncorporationSchema.parse(input), correlationId, context);
        body = { student: view(result.student), enrollment: result.enrollment };
      }
      else if (resource === 'enrollment') {
        body = await service.transferRosterEnrollment(actor, school, id!, RosterTransferSchema.parse(input), correlationId, context);
      }
      else if (resource === 'student') body = view(await service.updateStudent(actor, school, id!, input as never, correlationId, context));
      else if (resource === 'deactivate') { await service.deactivateStudent(actor, school, id!, input as never, correlationId, context); body = { status: 'OK' }; }
      else body = photoView(await service.uploadPhoto(actor, school, id!, photo!.buffer, photo!.mime, correlationId, context));
      return Response.json(body, { status, headers });
    } catch (error) {
      const safe = error instanceof AppError ? error : error instanceof ZodError ? new ValidationError('Revisa los datos de la solicitud.') : new DependencyUnavailableError();
      return Response.json({ error: { code: safe.code, message: safe.message, correlationId, retryable: safe.retryable } }, { status: safe.statusCode, headers });
    }
  };
  return { students: handle('students'), student: handle('student'), deactivate: handle('deactivate'), photos: handle('photos'), photo: handle('photo'), content: handle('content'), roster: handle('roster'), enrollments: handle('enrollments'), enrollment: handle('enrollment') };
}

export const studentHttp = createStudentHandlers({
  identify: token => new AuthService(getAppPool(), new SystemClock(), configuredSecret()).getMe(token),
  authorize: async (actor, school) => {
    const result = await getAppPool().query(`SELECT 1 FROM app.account_roles r JOIN app.accounts a ON a.id=r.account_id
      WHERE r.account_id=$1 AND r.school_id=$2 AND a.active AND r.role='ADMIN'
      AND r.valid_from <= $3 AND (r.valid_to IS NULL OR r.valid_to >= $3)`, [actor, school, new SystemClock().todaySchoolDay()]);
    if (!result.rowCount) throw new ForbiddenError();
  },
  service: () => new StudentService(getAppPool(), new SystemClock(), new AuthService(getAppPool(), new SystemClock(), configuredSecret()), configuredSecret()),
});
