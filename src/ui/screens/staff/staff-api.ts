import { z } from 'zod';
import {
  StaffAccountPatchSchema, StaffAccountViewSchema, StaffDirectorySchema,
  StaffInviteInputSchema, StaffInviteResultSchema, StaffRoleEnumSchema,
  type StaffAccountPatch, type StaffInviteInput, type StaffRoleEnum,
} from '@/server/contracts/dtos/auth';

const ack = z.object({ status: z.literal('OK'), resourceId: z.string().uuid() });
const errorResponse = z.object({ error: z.object({ code: z.string(), message: z.string().max(1000).optional() }) });

export type StaffInviteResult = z.infer<typeof StaffInviteResultSchema>;
export const staffRoles = StaffRoleEnumSchema.options;

export function managedStaffRoles(roles: readonly string[]): StaffRoleEnum[] {
  return staffRoles.filter(role => roles.includes(role));
}

export function sameRoles(a: readonly string[], b: readonly string[]) {
  return a.length === b.length && a.every(role => b.includes(role)) && b.every(role => a.includes(role));
}

export class StaffRequestError extends Error {
  constructor(message: string, readonly status = 0, readonly code = '', readonly uncertain = false) {
    super(message);
  }

  get accessFailure(): 'expired' | 'forbidden' | undefined {
    return this.status === 401 ? 'expired' : this.status === 403 ? 'forbidden' : undefined;
  }
}

async function request(schoolId: string, path: string, options: RequestInit): Promise<unknown> {
  const writing = options.method === 'POST' || options.method === 'PATCH';
  let response: Response;
  try {
    response = await fetch('/api/v1/staff' + path + '?' + new URLSearchParams({ schoolId }), {
      credentials: 'same-origin', cache: 'no-store', headers: { Accept: 'application/json' }, ...options,
    });
  } catch {
    throw new StaffRequestError('La conexión se interrumpió. Vuelve a intentar.', 0, '', writing);
  }
  if (response.status === 401 || response.status === 403) {
    throw new StaffRequestError('Revisa tu acceso al colegio.', response.status);
  }
  const uncertain = writing && (response.status >= 500 || response.status === 408);
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    throw new StaffRequestError('No pudimos leer la respuesta del servidor.', response.status, '', uncertain || (writing && response.ok));
  }
  if (!response.ok) {
    const parsed = errorResponse.safeParse(body);
    const code = parsed.success ? parsed.data.error.code : '';
    const message = parsed.success && response.status < 500 ? parsed.data.error.message : undefined;
    throw new StaffRequestError(message ?? 'No pudimos completar la operación.', response.status, code,
      uncertain || (writing && code === 'OPERATION_IN_PROGRESS'));
  }
  return body;
}

export async function readStaffDirectory(schoolId: string, signal: AbortSignal) {
  const result = StaffDirectorySchema.safeParse(await request(schoolId, '', { signal }));
  if (!result.success) throw new StaffRequestError('El servidor devolvió un directorio que no pudimos verificar.');
  return result.data;
}

function prepareWrite<T>(schoolId: string, path: string, method: 'POST' | 'PATCH', input: object, accept: (body: unknown) => T | undefined) {
  const body = JSON.stringify(input);
  const key = crypto.randomUUID();
  return async () => {
    const payload = await request(schoolId, path, {
      method, body,
      headers: { Accept: 'application/json', 'Content-Type': 'application/json', 'Idempotency-Key': key },
    });
    const result = accept(payload);
    if (result === undefined) throw new StaffRequestError('No pudimos confirmar el resultado.', 0, '', true);
    return result;
  };
}

function isActivationLink(value: string) {
  try {
    const url = new URL(value);
    return ['https:', 'http:'].includes(url.protocol) && !url.username && !url.password
      && url.pathname === '/access' && url.searchParams.get('flow') === 'invitation'
      && url.hash.startsWith('#token=') && url.hash.length > 7;
  } catch {
    return false;
  }
}

export function prepareStaffInvite(schoolId: string, input: StaffInviteInput) {
  const expected = StaffInviteInputSchema.parse({ ...input, email: input.email.trim().toLowerCase() });
  return prepareWrite(schoolId, '/invitations', 'POST', expected, raw => {
    const result = StaffInviteResultSchema.safeParse(raw);
    if (!result.success) return;
    const value = result.data;
    if (value.email !== expected.email || !sameRoles(value.roles, expected.roles)) return;
    if (value.replayed ? value.activationUrl !== null : !value.activationUrl || !isActivationLink(value.activationUrl)) return;
    return value;
  });
}

export function prepareStaffPatch(schoolId: string, accountId: string, input: StaffAccountPatch) {
  const expected = StaffAccountPatchSchema.parse(input);
  return prepareWrite(schoolId, '/' + encodeURIComponent(accountId), 'PATCH', expected, raw => {
    const result = StaffAccountViewSchema.safeParse(raw);
    if (!result.success) return;
    const value = result.data;
    if (value.id !== accountId || value.version !== expected.expectedVersion + 1
      || (expected.active !== undefined && value.active !== expected.active)
      || (expected.roles && !sameRoles(managedStaffRoles(value.roles), expected.roles))) return;
    return value;
  });
}

export function prepareStaffCancellation(schoolId: string, id: string) {
  return prepareWrite(schoolId, '/invitations/' + encodeURIComponent(id) + '/cancel', 'POST', {}, raw => {
    const result = ack.safeParse(raw);
    if (result.success && result.data.resourceId === id) return result.data;
  });
}
