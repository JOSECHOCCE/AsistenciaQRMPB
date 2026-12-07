import { z } from 'zod';
import {
  CalendarProposalInputSchema, SchoolDateSchema, type CalendarCommitInput, type CalendarProposalInput,
} from '@/server/contracts/dtos/calendar';
import { CalendarDayViewSchema } from '@/server/contracts/dtos/structure';

const revision = z.number().int().nonnegative();
const uuid = z.string().uuid();
const clockTime = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/);
const schedule = z.object({
  id: uuid, shiftId: uuid, effectiveFrom: SchoolDateSchema, effectiveTo: SchoolDateSchema.nullable(),
  openTime: clockTime, lateFrom: clockTime, closeTime: clockTime, version: revision, status: z.string(),
});
const classroomWindow = z.object({
  id: uuid, shiftId: uuid, effectiveFrom: SchoolDateSchema, openTime: clockTime, closeTime: clockTime,
});
const day = CalendarDayViewSchema.extend({ date: SchoolDateSchema });
const readSchema = z.object({
  schoolId: uuid, schoolDay: SchoolDateSchema, month: z.string(), revision,
  academicYear: z.object({ id: uuid, name: z.string(), startDate: SchoolDateSchema, endDate: SchoolDateSchema }),
  schedules: z.array(schedule),
  shifts: z.array(z.object({
    id: uuid, label: z.string(), days: z.array(day), current: schedule.nullable(),
    upcoming: z.array(schedule), agenda: z.array(day),
    classroomCurrent: classroomWindow.nullable().default(null), classroomUpcoming: z.array(classroomWindow).default([]),
  })),
  history: z.array(z.object({
    id: uuid, author: z.string(), committedAt: z.string().refine(value => Number.isFinite(Date.parse(value))),
    input: z.record(z.string(), z.unknown()), result: z.object({ revision }),
  })),
});
const previewSchema = z.object({
  id: uuid, state: z.literal('PREVIEW'), revision, input: CalendarProposalInputSchema,
  before: z.array(z.unknown()), expiresAt: z.string().refine(value => Number.isFinite(Date.parse(value))),
  canCommit: z.boolean(),
  impact: z.object({ gateDays: revision, gateEntries: revision, classSessions: revision, from: SchoolDateSchema, to: SchoolDateSchema }),
});
const commitSchema = z.object({ status: z.literal('OK'), id: uuid, revision });
const errorSchema = z.object({ error: z.object({ code: z.string() }) });

export type CalendarRead = z.infer<typeof readSchema>;
export type CalendarShift = CalendarRead['shifts'][number];
export type CalendarSchedule = z.infer<typeof schedule>;
export type CalendarPreview = z.infer<typeof previewSchema>;
export type CalendarCommit = z.infer<typeof commitSchema>;

const messages: Record<string, string> = {
  PAST_DATE: 'Esta fecha ya pasó. Escoge una fecha desde hoy en adelante.',
  VERSION_CONFLICT: 'La configuración cambió durante la revisión. Actualiza la vista previa.',
  PREVIEW_EXPIRED: 'La vista previa venció. Actualízala para revisar el cambio.',
  ATTENDANCE_IMPACT_CONFLICT: 'Ya existen registros de asistencia que impiden aplicar este cambio.',
  YEAR_NOT_OPEN: 'Verifica en Administrar años que haya un año abierto para este período.',
  YEAR_AMBIGUOUS: 'Hay más de un año escolar para este período. Revisa Administrar años.',
  IDEMPOTENCY_CONFLICT: 'La operación corresponde a otra solicitud. Actualiza la vista previa.',
  VALIDATION_ERROR: 'Revisa la fecha, el turno y los horarios de la solicitud.',
  CLASS_CHANNEL_DISABLED: 'Activa la asistencia en Aula para configurar su horario.',
};

export class CalendarRequestError extends Error {
  constructor(message: string, readonly status = 0, readonly code = '', readonly uncertain = false) {
    super(message);
  }

  get accessFailure(): 'expired' | 'forbidden' | undefined {
    return this.status === 401 ? 'expired' : this.status === 403 ? 'forbidden' : undefined;
  }
}

async function request(path: string, schoolId: string, options: RequestInit, month?: string): Promise<unknown> {
  const query = new URLSearchParams({ schoolId });
  if (month) query.set('month', month);
  const writing = options.method === 'POST';
  let response: Response;
  try {
    response = await fetch('/api/v1/calendar' + path + '?' + query, {
      credentials: 'same-origin', cache: 'no-store', headers: { Accept: 'application/json' }, ...options,
    });
  } catch {
    throw new CalendarRequestError('La conexión se interrumpió. Vuelve a intentar.', 0, '', writing);
  }
  if (response.status === 401 || response.status === 403) {
    throw new CalendarRequestError('Revisa tu acceso al colegio.', response.status);
  }
  const uncertain = writing && (response.status >= 500 || response.status === 408);
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    throw new CalendarRequestError('No pudimos leer la respuesta del servidor.', response.status, '', uncertain || (writing && response.ok));
  }
  if (!response.ok) {
    const error = errorSchema.safeParse(body);
    const code = error.success ? error.data.error.code : '';
    throw new CalendarRequestError(messages[code] ?? 'No pudimos completar la operación.', response.status, code, uncertain);
  }
  return body;
}

export async function readCalendar(schoolId: string, month: string, signal?: AbortSignal) {
  const result = readSchema.safeParse(await request('', schoolId, { signal }, month));
  if (!result.success || result.data.schoolId !== schoolId || result.data.month !== month) {
    throw new CalendarRequestError('El servidor devolvió un calendario que no corresponde a la consulta.');
  }
  return result.data;
}

const attendanceChannels = z.object({ gateEnabled: z.boolean(), classEnabled: z.boolean(), version: z.number().int().positive() });

export async function saveCalendarClassroomChannel(
  schoolId: string, classEnabled: boolean, write: { key: string; version: number },
  reason = 'Cambio desde Horarios y calendario',
) {
  const query = new URLSearchParams({ schoolId });
  const response = await fetch('/api/v1/gate/channels?' + query, {
    method: 'POST', credentials: 'same-origin', cache: 'no-store',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json', 'Idempotency-Key': write.key },
    body: JSON.stringify({ classEnabled, expectedVersion: write.version, reason }),
  });
  const body = await response.json().catch(() => null);
  if (!response.ok) {
    throw Object.assign(new Error(body?.error?.message ?? 'No pudimos actualizar la disponibilidad de Aula.'), {
      status: response.status, retryable: body?.error?.retryable === true,
    });
  }
  const result = attendanceChannels.safeParse(body);
  if (!result.success || result.data.classEnabled !== classEnabled || result.data.version < write.version) {
    throw new Error('El servidor no confirmó el ajuste. Reintenta la misma operación.');
  }
  return result.data;
}

function prepareWrite<T>(
  path: string, schoolId: string, input: CalendarProposalInput | CalendarCommitInput,
  accept: (body: unknown) => T | undefined,
) {
  const idempotencyKey = crypto.randomUUID();
  const body = JSON.stringify(input);
  return async () => {
    const raw = await request(path, schoolId, {
      method: 'POST', body,
      headers: { Accept: 'application/json', 'Content-Type': 'application/json', 'Idempotency-Key': idempotencyKey },
    });
    const result = accept(raw);
    if (result === undefined) throw new CalendarRequestError('No pudimos verificar el resultado.', 0, '', true);
    return result;
  };
}

export function prepareCalendarPreview(schoolId: string, input: CalendarProposalInput) {
  const normalized = CalendarProposalInputSchema.parse(input);
  const expected = JSON.stringify(normalized);
  return prepareWrite('/reconciliation-preview', schoolId, normalized, (raw) => {
    const result = previewSchema.safeParse(raw);
    if (result.success && result.data.revision === input.expectedRevision && JSON.stringify(result.data.input) === expected) {
      return result.data;
    }
  });
}

export function prepareCalendarCommit(schoolId: string, proposal: CalendarPreview) {
  const input: CalendarCommitInput = { proposalId: proposal.id, expectedRevision: proposal.revision, confirmed: true };
  return prepareWrite('/reconciliations', schoolId, input, (raw) => {
    const result = commitSchema.safeParse(raw);
    if (result.success && result.data.id === proposal.id && result.data.revision === proposal.revision + 1) {
      return result.data;
    }
  });
}
