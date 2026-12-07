'use client';

import { LoadingCaption } from '../../components/LoadingState';
import { useEffect, useState } from 'react';
import Image from 'next/image';
import { ChevronRight } from 'lucide-react';
import type { PortalProfile } from '@/server/contracts/dtos/portal';
import { workspaceButton, workspaceSurface } from '@/ui/components/WorkspaceDialog';
import { PortalRequestError, readPortalProfile, type PortalOverviewProps } from './PortalOverview';
import { PortalTelegramSection } from './PortalTelegramSection';

const relationshipLabels = new Map([
  ['MOTHER', 'Madre'],
  ['FATHER', 'Padre'],
  ['LEGAL_GUARDIAN', 'Apoderado legal'],
  ['GRANDPARENT', 'Abuelo / Abuela'],
  ['SIBLING', 'Hermano / Hermana mayor'],
  ['OTHER', 'Apoderado autorizado'],
]);

interface PortalProfileScreenProps extends Omit<PortalOverviewProps, 'onStudentChange'> {
  onOpenStudent: (studentId: string) => void;
}

function GuardianDetails({ profile }: { profile: PortalProfile }) {
  return (
    <section className={workspaceSurface + ' grid gap-5 p-5 sm:p-[22px] xl:grid-cols-[minmax(0,1fr)_276px] xl:gap-8'}>
      <div className="min-w-0">
        <h2 className="font-serif text-[28px] leading-tight">Datos del apoderado</h2>
        <p className="mt-2 break-words text-[19px] font-semibold">{profile.guardian.fullName}</p>
        <dl className="mt-4 grid gap-4 sm:grid-cols-2">
          <div className="min-w-0">
            <dt className="text-xs font-semibold text-ink-muted">Correo de acceso</dt>
            <dd className="mt-1 break-words text-[15px] font-medium">{profile.guardian.email?.trim() || 'Sin registrar'}</dd>
          </div>
          <div className="min-w-0">
            <dt className="text-xs font-semibold text-ink-muted">Celular registrado</dt>
            <dd className="mt-1 break-words text-[15px] font-medium">{profile.guardian.phone?.trim() || 'Sin registrar'}</dd>
          </div>
          <div className="min-w-0 border-t border-hairline pt-4 sm:col-span-2">
            <dt className="text-xs font-semibold text-ink-muted">Contacto del colegio</dt>
            <dd className="mt-1 flex flex-wrap items-baseline gap-x-6 gap-y-1">
              <span className="min-w-0 break-words text-sm font-semibold text-wine">{profile.school.supportContact?.trim() || 'Administración del colegio'}</span>
              <span className="text-xs text-ink-muted">Para actualizar tus datos o un vínculo.</span>
            </dd>
          </div>
        </dl>
      </div>
      <div className="grid place-items-center border-t border-hairline pt-4 xl:border-l xl:border-t-0 xl:pl-6 xl:pt-0">
        <Image src="/portal/profile-contact-book.svg" width={236} height={148} alt="" className="h-auto max-w-full" unoptimized />
      </div>
    </section>
  );
}

function LinkedStudents({ students, onOpenStudent }: { students: PortalProfile['students']; onOpenStudent: (studentId: string) => void }) {
  return (
    <section className={workspaceSurface + ' px-5 pb-2 pt-4 sm:px-[22px]'}>
      <h2 className="border-b border-hairline pb-3 font-serif text-[26px] leading-tight">Estudiantes vinculados</h2>
      {students.length ? (
        <ul className="divide-y divide-hairline">
          {students.map(student => (
            <li key={student.id} className="grid gap-2 py-2.5 hover:bg-tint sm:min-h-[62px] sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center sm:gap-4">
              <div className="flex min-w-0 items-center gap-3.5">
                <span className="grid size-10 shrink-0 place-items-center rounded-full bg-wine-soft">
                  <Image src="/portal/profile-person.svg" width={18} height={18} alt="" unoptimized />
                </span>
                <div className="min-w-0">
                  <p className="break-words text-[15px] font-semibold">{student.fullName}</p>
                  <p className="break-words text-xs text-ink-muted">
                    {student.sectionLabel} · {relationshipLabels.get(student.relationship) ?? 'Apoderado'}
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-x-6 gap-y-2 sm:justify-end">
                {student.isPrimaryContact && (
                  <span className="rounded-full bg-[#e8f3eb] px-3 py-1 text-[11px] font-semibold text-[#286141]">Contacto principal</span>
                )}
                <button type="button" aria-label={'Ver su jornada · ' + student.fullName}
                  className={workspaceButton + ' min-w-[152px] justify-between text-wine'} onClick={() => onOpenStudent(student.id)}>
                  Ver su jornada <ChevronRight size={17} className="shrink-0 text-ink-muted" aria-hidden="true" />
                </button>
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <div className="py-5 text-sm">
          <p className="font-semibold">Todavía no hay estudiantes vinculados</p>
          <p className="mt-1 text-ink-muted">Consulta con el colegio para verificar el vínculo.</p>
        </div>
      )}
    </section>
  );
}

export function PortalProfileScreen({ schoolId, studentId, refreshToken, onAccessFailure, onPendingBadge, onOpenStudent }: PortalProfileScreenProps) {
  const [retry, setRetry] = useState(0);
  const [response, setResponse] = useState<{ key: string; profile: PortalProfile | null } | null>(null);
  const requestKey = schoolId + ':' + refreshToken + ':' + retry;
  const result = response?.key === requestKey ? response : null;

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    void readPortalProfile(schoolId, signal).then(profile => {
      if (!signal.aborted) setResponse({ key: requestKey, profile });
    }).catch(error => {
      if (signal.aborted) return;
      if (error instanceof PortalRequestError && (error.status === 401 || error.status === 403)) {
        onPendingBadge(0);
        onAccessFailure(error.status === 401 ? 'expired' : 'forbidden');
        return;
      }
      setResponse({ key: requestKey, profile: null });
    });
    return () => controller.abort();
  }, [schoolId, requestKey, onAccessFailure, onPendingBadge]);

  useEffect(() => {
    if (!result) return;
    const { profile } = result;
    if (!profile?.school.classEnabled || !profile.students.some(student => student.id === studentId)) onPendingBadge(0);
  }, [result, studentId, onPendingBadge]);

  return (
    <div className="mx-auto max-w-[1108px] space-y-6 text-ink">
      <h1 className="font-serif text-[43px] leading-none tracking-tight">Mis datos</h1>
      {!result && (
        <LoadingCaption label="Cargando datos…" className={workspaceSurface + ' flex p-6'} />
      )}
      {result && !result.profile && (
        <div className={workspaceSurface + ' flex flex-wrap items-center justify-between gap-3 p-6 text-sm'}>
          <p role="alert">No pudimos cargar tus datos.</p>
          <button type="button" className={workspaceButton} onClick={() => setRetry(value => value + 1)}>Volver a intentar</button>
        </div>
      )}
      {result?.profile && (
        <>
          <GuardianDetails profile={result.profile} />
          <LinkedStudents students={result.profile.students} onOpenStudent={onOpenStudent} />
          <PortalTelegramSection
            profile={result.profile}
            refreshToken={refreshToken}
            onAccessFailure={onAccessFailure}
          />
        </>
      )}
    </div>
  );
}
