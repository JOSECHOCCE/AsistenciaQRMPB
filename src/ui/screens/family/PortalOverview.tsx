'use client';

import { LoadingCaption } from '../../components/LoadingState';
import { useEffect, useState } from 'react';
import type { PortalHistoryRequest, PortalLinkedStudent, PortalOverview, PortalProfile } from '@/server/contracts/dtos/portal';
import { workspaceButton, workspaceSurface } from '@/ui/components/WorkspaceDialog';

export interface PortalOverviewProps {
  schoolId: string;
  studentId: string;
  refreshToken: number;
  onStudentChange: (studentId: string) => void;
  onPendingBadge: (count: number) => void;
  onAccessFailure: (status: 'expired' | 'forbidden') => void;
}

type PortalOverviewResult =
  | { status: 'ready'; students: PortalLinkedStudent[]; overview: PortalOverview }
  | { status: 'empty'; today: string; support: string | null }
  | { status: 'error'; message: string };

export class PortalRequestError extends Error {
  constructor(readonly status: number) {
    super('No se pudo consultar el Portal familiar.');
  }
}

async function readPortal<T>(path: string, signal: AbortSignal): Promise<T> {
  const response = await fetch(path, { signal, credentials: 'same-origin', cache: 'no-store' });
  if (!response.ok) throw new PortalRequestError(response.status);
  return response.json();
}

export async function readPortalProfile(schoolId: string, signal: AbortSignal): Promise<PortalProfile> {
  const query = new URLSearchParams({ schoolId });
  const profile = await readPortal<PortalProfile>('/api/v1/portal/profile?' + query, signal);
  if (profile.school.id !== schoolId) throw new Error('Portal school mismatch');
  return profile;
}

export function usePortalOverview(
  { schoolId, studentId, refreshToken, onPendingBadge, onAccessFailure }: PortalOverviewProps,
  month?: string,
  history?: PortalHistoryRequest,
) {
  const [retry, setRetry] = useState(0);
  const [response, setResponse] = useState<{ key: string; result: PortalOverviewResult } | null>(null);
  const historyView = history !== undefined;
  const academicYearId = history?.academicYearId;
  const requestKey = [schoolId, studentId, month, refreshToken, retry, historyView, academicYearId].join(':');
  const result = response?.key === requestKey ? response.result : null;

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const publish = (result: PortalOverviewResult) => { if (!signal.aborted) setResponse({ key: requestKey, result }); };
    if (!historyView) onPendingBadge(0);

    void (async () => {
      let profileRead = false;
      try {
        const profile = await readPortalProfile(schoolId, signal);
        if (signal.aborted) return;
        profileRead = true;
        const selected = profile.students.find(student => student.id === studentId) ?? profile.students[0];
        if (!selected) {
          publish({ status: 'empty', today: profile.school.today, support: profile.school.supportContact });
          return;
        }
        const query = new URLSearchParams({ schoolId });
        if (month) query.set('month', month);
        if (historyView) {
          query.set('view', 'history');
          if (academicYearId) query.set('academicYearId', academicYearId);
        }
        const overview = await readPortal<PortalOverview>('/api/v1/portal/students/' + encodeURIComponent(selected.id) + '/overview?' + query, signal);
        if (signal.aborted) return;
        if (overview.student.id !== selected.id || overview.school.id !== schoolId ||
            (historyView ? !overview.history : month && overview.month !== month)) {
          throw new Error('Portal overview scope mismatch');
        }
        publish({ status: 'ready', students: profile.students, overview });
        if (!historyView) onPendingBadge(overview.school.classEnabled ? overview.monthSummary.pendingCount : 0);
      } catch (error) {
        if (signal.aborted) return;
        if (error instanceof PortalRequestError && error.status === 401) {
          onAccessFailure('expired');
          return;
        }
        if (error instanceof PortalRequestError && error.status === 403) {
          if (!profileRead) onAccessFailure('forbidden');
          else publish({ status: 'error', message: 'El vínculo con este estudiante ya no está vigente.' });
          return;
        }
        publish({ status: 'error', message: 'No pudimos cargar la asistencia. Vuelve a intentar.' });
      }
    })();
    return () => controller.abort();
  }, [schoolId, studentId, month, historyView, academicYearId, requestKey, onAccessFailure, onPendingBadge]);

  return { result, retry: () => setRetry(value => value + 1) };
}

export const calendarDate = (date: string) => new Date(date + 'T00:00:00Z');
export const longDate = new Intl.DateTimeFormat('es-PE', { dateStyle: 'full', timeZone: 'UTC' });
export const capitalize = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

export function PortalOverviewFeedback({ result, onRetry }: { result: PortalOverviewResult | null; onRetry: () => void }) {
  return (
    <>
      {!result && (
        <LoadingCaption label="Cargando asistencia…" className={workspaceSurface + ' flex p-6'} />
      )}
      {result?.status === 'empty' && (
        <div className={workspaceSurface + ' space-y-1 p-6'}>
          <p className="text-sm font-semibold">No hay estudiantes vinculados.</p>
          <p className="text-sm text-ink-muted">Consulta con el colegio para verificar tu vínculo.</p>
          {result.support && <p className="break-words text-sm text-ink-secondary">{result.support}</p>}
        </div>
      )}
      {result?.status === 'error' && (
        <div role="alert" className={workspaceSurface + ' flex flex-wrap items-center gap-3 p-6 text-sm'}>
          <p>{result.message}</p>
          <button type="button" className={workspaceButton} onClick={onRetry}>Reintentar</button>
        </div>
      )}
    </>
  );
}
