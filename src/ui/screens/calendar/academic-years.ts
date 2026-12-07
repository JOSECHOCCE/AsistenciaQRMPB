import { YearPageSchema, YearSchema, type Year, type YearInput, type YearPatch, type YearStatusEnum } from '@/server/contracts/dtos/structure';

export const yearStatuses: Record<YearStatusEnum, string> = {
  OPEN: 'Abierto', ACTIVE: 'En curso', DRAFT: 'Borrador', INACTIVE: 'Inactivo', CLOSED: 'Cerrado',
};

const dateFormatter = new Intl.DateTimeFormat('es-PE', {
  day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC',
});
export const dateLabel = (value: string) => dateFormatter.format(new Date(value + 'T00:00:00Z'));

export class AcademicYearError extends Error {
  constructor(message: string, readonly access?: 'expired' | 'forbidden', readonly ambiguous = false) {
    super(message);
  }
}

function errorCode(payload: unknown) {
  if (!payload || typeof payload !== 'object' || !('error' in payload)) return undefined;
  const envelope = payload.error;
  return envelope && typeof envelope === 'object' && 'code' in envelope && typeof envelope.code === 'string'
    ? envelope.code : undefined;
}

async function requestYear(schoolId: string, path: string, options: RequestInit, query: Record<string, string> = {}) {
  const params = new URLSearchParams({ schoolId, ...query });
  const writing = Boolean(options.method && options.method !== 'GET');
  let response: Response;
  try {
    response = await fetch('/api/v1/academic-years' + path + '?' + params, {
      credentials: 'same-origin', cache: 'no-store', headers: { Accept: 'application/json' }, ...options,
    });
  } catch {
    throw new AcademicYearError('La conexión se interrumpió.', undefined, writing);
  }
  if (response.status === 401 || response.status === 403) {
    throw new AcademicYearError('Revisa tu acceso al colegio.', response.status === 401 ? 'expired' : 'forbidden');
  }
  const uncertain = writing && (response.status >= 500 || response.status === 408);
  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    throw new AcademicYearError('No se pudo leer la respuesta del servidor.', undefined, uncertain || writing && response.ok);
  }
  if (!response.ok) {
    const messages: Record<string, string> = {
      YEAR_CLOSED: 'Este año escolar está cerrado.',
      VERSION_CONFLICT: 'Otra persona modificó el año. Actualiza la lista y revisa la versión vigente.',
      VALIDATION_ERROR: 'Revisa el nombre, las fechas y el estado del año escolar.',
      INVALID_REQUEST: 'Revisa los datos del año escolar.',
    };
    throw new AcademicYearError(messages[errorCode(payload) ?? ''] ?? 'No se pudo completar la operación.', undefined, uncertain);
  }
  return payload;
}

export async function listAcademicYears(schoolId: string, signal: AbortSignal) {
  const years: Year[] = [];
  const seen = new Set<string>();
  let cursor: string | null = null;
  do {
    const payload = await requestYear(schoolId, '', { signal }, { limit: '100', ...(cursor ? { cursor } : {}) });
    const page = YearPageSchema.safeParse(payload);
    if (!page.success) throw new AcademicYearError('No se pudo leer la lista de años escolares.');
    years.push(...page.data.items);
    cursor = page.data.nextCursor;
    if (cursor) {
      if (seen.has(cursor)) throw new AcademicYearError('No se pudo completar la lista de años escolares.');
      seen.add(cursor);
    }
  } while (cursor);
  return years;
}

export function prepareAcademicYearSave(schoolId: string, existing: Year | undefined, input: YearInput | YearPatch) {
  const key = crypto.randomUUID();
  const body = JSON.stringify(input);
  const path = existing ? '/' + encodeURIComponent(existing.id) : '';
  return async () => {
    const payload = await requestYear(schoolId, path, {
      method: existing ? 'PATCH' : 'POST', body,
      headers: { Accept: 'application/json', 'Content-Type': 'application/json', 'Idempotency-Key': key },
    });
    const year = YearSchema.safeParse(payload);
    if (!year.success || existing && year.data.id !== existing.id) {
      throw new AcademicYearError('No se pudo confirmar el guardado.', undefined, true);
    }
    return year.data;
  };
}
