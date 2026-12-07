import type { ZodType } from 'zod';
import { GateDayOverviewSchema, GatePendingStudentsSchema } from '@/server/contracts/dtos/gate_overview';

export type AccessFailure = 'expired' | 'forbidden';

export class GateOverviewRequestError extends Error {
  constructor(readonly status: number) {
    super('No se pudo consultar la jornada de Puerta.');
  }

  get accessFailure(): AccessFailure | undefined {
    return this.status === 401 ? 'expired' : this.status === 403 ? 'forbidden' : undefined;
  }
}

async function readDashboard<T>(schoolId: string, filters: Record<string, string>, schema: ZodType<T>, signal: AbortSignal) {
  const query = new URLSearchParams({ schoolId, channel: 'GATE', ...filters });
  const response = await fetch('/api/v1/supervision/dashboard?' + query, {
    cache: 'no-store', credentials: 'same-origin', signal,
  });
  if (!response.ok) throw new GateOverviewRequestError(response.status);
  return schema.parse(await response.json());
}

export function readGateOverview(schoolId: string, signal: AbortSignal) {
  return readDashboard(schoolId, { view: 'day' }, GateDayOverviewSchema, signal);
}

export function readGatePending(schoolId: string, schoolDay: string, sectionId: string, signal: AbortSignal) {
  return readDashboard(schoolId, { detail: 'pending', schoolDay, sectionId }, GatePendingStudentsSchema, signal);
}
