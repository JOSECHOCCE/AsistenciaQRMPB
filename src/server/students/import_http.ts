import { z, ZodError } from 'zod';
import { AuthService } from '../auth/auth_service.js';
import { configuredSecret, requireJsonOrigin, sessionToken } from '../auth/auth_http.js';
import type { SessionView } from '../contracts/dtos/auth.js';
import { resolveCorrelationId } from '../contracts/correlation.js';
import { AppError, DependencyUnavailableError, ForbiddenError, ValidationError } from '../contracts/errors.js';
import { getAppPool } from '../db/pool.js';
import { SystemClock } from '../utils/clock.js';
import { ImportService, type RosterColumnMapping } from './import_service.js';
import { parseSpreadsheet } from './spreadsheet_parser.js';

type Resource = 'inspect' | 'preview' | 'detail' | 'commit';

export interface ImportHttpDependencies {
  identify: (token: string) => Promise<SessionView>;
  authorize: (actorId: string, schoolId: string) => Promise<void>;
  service: () => ImportService;
}

const MAX_IMPORT_BYTES = 10 * 1024 * 1024;
const MULTIPART_OVERHEAD_BYTES = 256 * 1024;
const MAX_COMMIT_JSON_BYTES = 1024 * 1024; // 1 MB para soportar hasta 5 000 selectedRowKeys

async function readBoundedJson(request: Request, maxBytes: number): Promise<unknown> {
  const reader = request.body?.getReader();
  if (!reader) return {};
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) {
        await reader.cancel();
        throw new ValidationError('La solicitud de confirmación excede el tamaño máximo permitido.');
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const text = Buffer.concat(chunks).toString('utf8').trim();
  if (!text) return {};
  try {
    return JSON.parse(text);
  } catch {
    throw new ValidationError('El cuerpo JSON de la solicitud no es válido.');
  }
}

const uuid = z.string().uuid();
const querySchema = z.object({ schoolId: uuid }).strict();

const mappingSchema = z.object({
  student_code: z.string().min(1).max(120).optional(),
  given_names: z.string().min(1).max(120).optional(),
  family_names: z.string().min(1).max(120).optional(),
  level: z.string().min(1).max(120).optional(),
  grade: z.string().min(1).max(120).optional(),
  section: z.string().min(1).max(120).optional(),
  document_type: z.string().min(1).max(120).optional(),
  document_number: z.string().min(1).max(120).optional(),
  shift: z.string().min(1).max(120).optional(),
  academic_year: z.string().min(1).max(120).optional(),
}).strict();

const commitBodySchema = z.object({
  selectedRowKeys: z.array(z.string().min(1).max(100)).max(5000).optional(),
}).strict();

async function readMultipartForm(request: Request, allowedFields: string[]): Promise<FormData> {
  const reader = request.body?.getReader();
  if (!reader) {
    throw new ValidationError('Selecciona un archivo de padrón para continuar.');
  }
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_IMPORT_BYTES + MULTIPART_OVERHEAD_BYTES) {
        await reader.cancel();
        throw new ValidationError('El archivo excede el límite máximo permitido de 10 MB.');
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  let form: FormData;
  try {
    form = await new Request(request.url, {
      method: 'POST',
      headers: request.headers,
      body: new Uint8Array(Buffer.concat(chunks)),
    }).formData();
  } catch {
    throw new ValidationError('No se pudo leer el archivo enviado. Verifica el formato e intenta nuevamente.');
  }

  for (const key of form.keys()) {
    if (!allowedFields.includes(key)) {
      throw new ValidationError(`Campo de carga no permitido: '${key}'.`);
    }
  }
  return form;
}

async function readFileFromForm(form: FormData): Promise<{ fileName: string; buffer: Buffer }> {
  const entries = form.getAll('file');
  const file = entries[0];
  if (entries.length !== 1 || !(file instanceof File) || file.size <= 0 || file.size > MAX_IMPORT_BYTES) {
    throw new ValidationError('Envía un único archivo CSV UTF-8 o XLSX de hasta 10 MB.');
  }
  return {
    fileName: file.name || 'padron.csv',
    buffer: Buffer.from(await file.arrayBuffer()),
  };
}

export function createImportHandlers(deps: ImportHttpDependencies) {
  const handle = (resource: Resource) => async (request: Request): Promise<Response> => {
    const correlationId = resolveCorrelationId(request.headers.get('x-correlation-id') ?? undefined);
    const headers = new Headers({
      'Cache-Control': 'private, no-store',
      'x-correlation-id': correlationId,
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      'Vary': 'Cookie',
    });

    try {
      const url = new URL(request.url);
      const method = request.method;
      const allowed = resource === 'detail' ? ['GET'] : ['POST'];
      if (!allowed.includes(method)) {
        return Response.json(
          { error: { code: 'METHOD_NOT_ALLOWED', message: 'Método no permitido.', correlationId, retryable: false } },
          { status: 405, headers: new Headers([...headers, ['Allow', allowed.join(', ')]]) }
        );
      }

      if (resource === 'inspect' || resource === 'preview') {
        if (
          request.headers.get('origin') !== url.origin ||
          !request.headers.get('content-type')?.toLowerCase().startsWith('multipart/form-data;')
        ) {
          throw new ForbiddenError();
        }
      } else if (resource === 'commit') {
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
      const query = querySchema.parse(rawQuery);
      const schoolId = query.schoolId;
      const actorId = session.accountId;

      const jobId =
        resource === 'detail'
          ? uuid.parse(url.pathname.split('/').at(-1))
          : resource === 'commit'
            ? uuid.parse(url.pathname.split('/').at(-2))
            : undefined;

      await deps.authorize(actorId, schoolId);

      if (resource === 'inspect') {
        const form = await readMultipartForm(request, ['file']);
        const { fileName, buffer } = await readFileFromForm(form);
        const parsed = parseSpreadsheet(fileName, buffer);
        if (parsed.headers.length === 0 || parsed.rows.length === 0) {
          throw new ValidationError('El archivo está vacío o no contiene encabezados y filas de datos.');
        }
        const samples: Record<string, string[]> = {};
        for (const header of parsed.headers) {
          const vals: string[] = [];
          for (const row of parsed.rows.slice(0, 20)) {
            const v = String(row[header] ?? '').trim();
            if (v && !vals.includes(v)) {
              vals.push(v.slice(0, 48));
              if (vals.length >= 2) break;
            }
          }
          samples[header] = vals;
        }
        return Response.json(
          {
            fileName,
            headers: parsed.headers,
            rowCount: parsed.rows.length,
            samples,
          },
          { status: 200, headers }
        );
      }

      const service = deps.service();

      if (resource === 'detail') {
        const preview = await service.getImport(actorId, schoolId, jobId!);
        return Response.json(preview, { status: 200, headers });
      }

      if (resource === 'preview') {
        const form = await readMultipartForm(request, ['file', 'academicYearId', 'effectiveDate', 'columnMapping']);
        const { fileName, buffer } = await readFileFromForm(form);
        const rawYear = form.get('academicYearId');
        const academicYearId = uuid.parse(typeof rawYear === 'string' ? rawYear.trim() : '');

        const rawDate = form.get('effectiveDate');
        const effectiveDate = typeof rawDate === 'string' && rawDate.trim() ? rawDate.trim() : undefined;
        if (effectiveDate && !/^\d{4}-\d{2}-\d{2}$/.test(effectiveDate)) {
          throw new ValidationError('La fecha de vigencia debe tener formato YYYY-MM-DD.');
        }

        let columnMapping: RosterColumnMapping | undefined;
        const rawMapping = form.get('columnMapping');
        if (typeof rawMapping === 'string' && rawMapping.trim()) {
          let parsedJson: unknown;
          try {
            parsedJson = JSON.parse(rawMapping);
          } catch {
            throw new ValidationError('El mapeo de columnas no es un JSON válido.');
          }
          columnMapping = mappingSchema.parse(parsedJson);
        }

        const preview = await service.previewImport(
          actorId,
          schoolId,
          {
            kind: 'ROSTER',
            fileName,
            content: buffer,
            academicYearId,
            effectiveDate,
            columnMapping,
          },
          correlationId
        );
        return Response.json(preview, { status: 201, headers });
      }

      // commit
      uuid.parse(request.headers.get('Idempotency-Key'));
      const rawBody = await readBoundedJson(request, MAX_COMMIT_JSON_BYTES);
      const parsedBody = commitBodySchema.parse(rawBody ?? {});
      const result = await service.commitImport(
        actorId,
        schoolId,
        {
          jobId: jobId!,
          selectedRowKeys: parsedBody.selectedRowKeys,
        },
        correlationId
      );
      return Response.json(result, { status: 200, headers });
    } catch (error) {
      const safe =
        error instanceof AppError
          ? error
          : error instanceof ZodError
            ? new ValidationError('Revisa los datos enviados para la importación.')
            : new DependencyUnavailableError();
      return Response.json(
        { error: { code: safe.code, message: safe.message, correlationId, retryable: safe.retryable } },
        { status: safe.statusCode, headers }
      );
    }
  };

  return {
    inspect: handle('inspect'),
    preview: handle('preview'),
    detail: handle('detail'),
    commit: handle('commit'),
  };
}

export const importHttp = createImportHandlers({
  identify: (token) => new AuthService(getAppPool(), new SystemClock(), configuredSecret()).getMe(token),
  authorize: async (actor, school) => {
    const result = await getAppPool().query(
      `SELECT 1 FROM app.account_roles r JOIN app.accounts a ON a.id = r.account_id
       WHERE r.account_id = $1 AND r.school_id = $2 AND a.active AND r.role = 'ADMIN'
         AND r.valid_from <= $3 AND (r.valid_to IS NULL OR r.valid_to >= $3)`,
      [actor, school, new SystemClock().todaySchoolDay()]
    );
    if (!result.rowCount) throw new ForbiddenError();
  },
  service: () =>
    new ImportService(
      getAppPool(),
      new SystemClock(),
      new AuthService(getAppPool(), new SystemClock(), configuredSecret())
    ),
});
