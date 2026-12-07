'use client';

import { LoadingCaption } from '../components/LoadingState';
import { useEffect, useId, useMemo, useState, type ReactNode } from 'react';
import Image from 'next/image';
import { ArrowRight, CalendarDays, Check, ChevronDown, ClipboardCheck, Clock, ClockAlert, LogIn } from 'lucide-react';
import type {
  GateDayOverview, GateOverviewSection, GatePendingStudents, GateShiftOverview,
} from '@/server/contracts/dtos/gate_overview';
import { workspaceButton, workspacePrimary } from '@/ui/components/WorkspaceDialog';
import { GateOverviewRequestError, readGateOverview, readGatePending, type AccessFailure } from '@/ui/lib/gate-overview-api';
import type { WorkspaceSchool } from '@/ui/lib/workspace-api';

interface AdminHomeScreenProps {
  school: WorkspaceSchool;
  refreshToken: number;
  onNavigateModule: (target: string) => void;
  onAccessFailure: (status: AccessFailure) => void;
}

type Grade = { id: string; name: string; sections: GateOverviewSection[] };
type PendingDetail = GatePendingStudents | 'error' | 'changed';

const dateLabel = new Intl.DateTimeFormat('es-PE', {
  weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC',
});
const number = new Intl.NumberFormat('es-PE');
const surface = 'rounded-[14px] border border-hairline bg-surface';
const statusLabel: Record<GateShiftOverview['state'], string> = {
  NOT_STARTED: 'Aún no inicia', NON_SCHOOL_DAY: 'Día sin clases', OPEN: 'Recepción abierta',
  CLOSING: 'En cierre', CLOSED: 'Turno cerrado', CANCELLED: 'Turno cancelado',
};

function totals(sections: GateOverviewSection[]) {
  return sections.reduce((sum, row) => ({
    expected: sum.expected + row.expected,
    entries: sum.entries + row.entries,
    onTime: sum.onTime + row.onTime,
    late: sum.late + row.late,
    exempt: sum.exempt + row.exempt,
    pending: sum.pending === null || row.pending === null ? null : sum.pending + row.pending,
  }), { expected: 0, entries: 0, onTime: 0, late: 0, exempt: 0, pending: 0 as number | null });
}

function defaultShift(overview: GateDayOverview) {
  return overview.shifts.find(shift => shift.state === 'OPEN' || shift.state === 'CLOSING')
    ?? overview.shifts.find(shift => shift.state === 'NOT_STARTED' && shift.schedule && overview.localTime < shift.schedule.closeTime)
    ?? overview.shifts.findLast(shift => shift.state === 'CLOSED')
    ?? overview.shifts[0];
}

function groupsByGrade(sections: GateOverviewSection[]) {
  const grades = new Map<string, Grade>();
  for (const section of sections) {
    const group = grades.get(section.gradeId) ?? { id: section.gradeId, name: section.gradeName, sections: [] };
    group.sections.push(section);
    grades.set(group.id, group);
  }
  return Array.from(grades.values());
}

function Metric({ label, value, icon }: { label: string; value: number; icon?: ReactNode }) {
  return <span className="inline-flex items-center gap-1.5 text-[13px]">
    {icon}<strong className="font-semibold tabular-nums text-ink">{number.format(value)}</strong> {label}
  </span>;
}

function GateProgress({ shift }: { shift: GateShiftOverview }) {
  const summary = totals(shift.sections);
  const progress = summary.expected ? Math.min(summary.entries / summary.expected * 100, 100) : 0;
  const unclassified = summary.entries - summary.onTime - summary.late;
  return <div className="space-y-2">
    <div className="flex flex-wrap items-baseline gap-x-2.5">
      <strong className="font-serif text-[46px] font-medium leading-none tracking-[-0.025em] text-wine-deep tabular-nums">
        {number.format(summary.entries)}
      </strong>
      <span className="font-serif text-[29px] leading-none text-ink-muted tabular-nums">de {number.format(summary.expected)}</span>
      <span className="text-sm font-medium text-ink-secondary">ingresos registrados</span>
    </div>
    <div role="progressbar" aria-label="Avance de ingresos" aria-valuenow={progress}
      aria-valuetext={`${summary.entries} de ${summary.expected} ingresos registrados`}
      className="h-2 overflow-hidden rounded-full bg-subtle">
      <div className="h-full rounded-full bg-wine" style={{ width: `${progress}%` }} />
    </div>
    <div className="flex flex-wrap gap-x-6 gap-y-1.5 text-ink-secondary">
      <Metric label="a tiempo" value={summary.onTime} icon={<Check size={15} className="text-[#28603f]" aria-hidden="true" />} />
      <Metric label="tardanzas" value={summary.late} icon={<ClockAlert size={15} className="text-[#845015]" aria-hidden="true" />} />
      {summary.pending === null ? <span className="text-[13px]">Pendientes en revisión</span>
        : <Metric label={shift.state === 'CLOSED' ? 'sin registro' : 'por registrar'} value={summary.pending} />}
      {unclassified > 0 && <Metric label="sin evaluar" value={unclassified} />}
      {summary.exempt > 0 && <Metric label="exonerados" value={summary.exempt} />}
    </div>
  </div>;
}

function GateGradeDetail({ grade, schoolId, schoolDay, state, onAccessFailure, onRefresh }: {
  grade: Grade; schoolId: string; schoolDay: string; state: GateShiftOverview['state'];
  onAccessFailure: AdminHomeScreenProps['onAccessFailure']; onRefresh: () => void;
}) {
  const [details, setDetails] = useState<Map<string, PendingDetail>>();

  useEffect(() => {
    const controller = new AbortController();
    const sections = grade.sections.filter(section => section.pending !== null && section.pending > 0);
    void Promise.all(sections.map(async (section): Promise<[string, PendingDetail]> => {
      try {
        const detail = await readGatePending(schoolId, schoolDay, section.sectionId, controller.signal);
        const changed = detail.state !== state || detail.expected !== section.expected || detail.entries !== section.entries ||
          detail.pending !== section.pending;
        return [section.sectionId, changed ? 'changed' : detail];
      } catch (cause) {
        if (!controller.signal.aborted && cause instanceof GateOverviewRequestError) {
          if (cause.accessFailure) onAccessFailure(cause.accessFailure);
          if (cause.status === 409 || cause.status === 404) return [section.sectionId, 'changed'];
        }
        return [section.sectionId, 'error'];
      }
    })).then(next => {
      if (!controller.signal.aborted) setDetails(new Map(next));
    });
    return () => controller.abort();
  }, [grade, schoolId, schoolDay, state, onAccessFailure]);

  return <div className="bg-[#f8efe8] px-4 py-2 sm:px-5">
    <table className="w-full table-fixed text-left text-[13px]">
      <thead className="text-[11px] font-semibold text-ink-muted">
        <tr>
          <th scope="col" className="w-[5.875rem] py-1 pr-3">Sección</th>
          <th scope="col" className="py-1 pr-3">{state === 'CLOSED' ? 'Estudiantes sin registro' : 'Estudiantes por registrar'}</th>
          <th scope="col" className="w-[19%] py-1 pr-3">Ingresos</th>
          <th scope="col" className="w-[16%] py-1">Tardanzas</th>
        </tr>
      </thead>
      <tbody>
        {grade.sections.map(section => {
          const detail = details?.get(section.sectionId);
          let names: ReactNode = 'Consultando…';
          if (section.pending === null) names = 'En revisión';
          else if (section.pending === 0) names = 'Sin pendientes';
          else if (detail === 'error' || detail === 'changed') {
            names = <span>
              {detail === 'changed' ? 'La jornada cambió.' : 'No se pudo consultar el listado.'}{' '}
              <button type="button" onClick={onRefresh} className="rounded-sm font-semibold text-wine underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-wine">
                Actualizar Inicio
              </button>
            </span>;
          } else if (detail) names = detail.students.map(student => student.name).join(' · ');
          return <tr key={section.sectionId} className="align-top">
            <th scope="row" className="break-words py-1.5 pr-3 font-semibold">{section.sectionName}</th>
            <td className="break-words py-1.5 pr-3" aria-live="polite">{names}</td>
            <td className="py-1.5 pr-3 text-ink-secondary tabular-nums">{section.entries} de {section.expected}</td>
            <td className="py-1.5 text-ink-secondary tabular-nums">{section.late}</td>
          </tr>;
        })}
      </tbody>
    </table>
  </div>;
}

function GateGradeTable({ shift, schoolId, schoolDay, onAccessFailure, onRefresh }: {
  shift: GateShiftOverview; schoolId: string; schoolDay: string;
  onAccessFailure: AdminHomeScreenProps['onAccessFailure']; onRefresh: () => void;
}) {
  const prefix = useId();
  const [expanded, setExpanded] = useState<string>();
  const grades = useMemo(() => groupsByGrade(shift.sections), [shift.sections]);

  return <section className="min-w-0 space-y-2.5" aria-label="Ingresos por grado">
    <h2 className="font-serif text-2xl leading-tight text-ink">Por grado</h2>
    <div className={surface + ' overflow-x-auto'}>
      <table className="w-full min-w-[35rem] table-fixed border-collapse text-left text-[14px]">
        <thead className="bg-subtle text-[12px] text-ink-secondary">
          <tr>
            <th scope="col" className="w-[41%] px-4 py-2.5 font-semibold sm:px-5">Grado</th>
            <th scope="col" className="w-[20%] px-3 py-2.5 font-semibold">Ingresos</th>
            <th scope="col" className="w-[16%] px-3 py-2.5 font-semibold">Tardanzas</th>
            <th scope="col" className="px-3 py-2.5 font-semibold">{shift.state === 'CLOSED' ? 'Sin registro' : 'Por registrar'}</th>
            <th scope="col" className="w-10"><span className="sr-only">Desplegar secciones</span></th>
          </tr>
        </thead>
        {grades.map(grade => {
          const total = totals(grade.sections);
          const open = expanded === grade.id;
          const detailsId = prefix + '-' + grade.id;
          const toggle = () => setExpanded(open ? undefined : grade.id);
          return <tbody key={grade.id} className="border-t border-hairline">
            <tr className="cursor-pointer transition-colors hover:bg-wine-soft/70 focus-within:bg-wine-soft/70"
              onClick={toggle}>
              <th scope="row" className="px-4 sm:px-5">
                <button type="button" aria-expanded={open} aria-controls={open ? detailsId : undefined}
                  className="min-h-11 w-full rounded-md py-2 text-left font-semibold focus-visible:outline-2 focus-visible:outline-wine"
                  onClick={event => { event.stopPropagation(); toggle(); }}>
                  {grade.name}
                </button>
              </th>
              <td className="px-3 font-semibold tabular-nums">{total.entries} de {total.expected}</td>
              <td className="px-3 font-medium text-[#845015] tabular-nums">{total.late}</td>
              <td className="px-3 font-semibold tabular-nums">{total.pending ?? 'En revisión'}</td>
              <td className="pr-3"><ChevronDown size={16} className={open ? 'rotate-180 text-wine' : 'text-ink-muted'} aria-hidden="true" /></td>
            </tr>
            {open && <tr id={detailsId}><td colSpan={5}>
              <GateGradeDetail grade={grade} schoolId={schoolId} schoolDay={schoolDay} state={shift.state}
                onAccessFailure={onAccessFailure} onRefresh={onRefresh} />
            </td></tr>}
          </tbody>;
        })}
        {!grades.length && <tbody><tr><td colSpan={5} className="px-5 py-5 text-sm text-ink-secondary">
          Este turno no tiene secciones para la jornada.
        </td></tr></tbody>}
      </table>
    </div>
  </section>;
}

export function AdminHomeScreen({ school, refreshToken, onNavigateModule, onAccessFailure }: AdminHomeScreenProps) {
  const [selectedId, setSelectedId] = useState<string>();
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{ key: string; data?: GateDayOverview }>();
  const enabled = school.gateEnabled !== false;
  const schoolId = school.id;
  const requestKey = [schoolId, school.day, refreshToken, attempt, enabled].join(':');

  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    readGateOverview(schoolId, controller.signal).then(data => {
      if (!controller.signal.aborted) setResult({ key: requestKey, data });
    }).catch((cause: unknown) => {
      if (controller.signal.aborted) return;
      if (cause instanceof GateOverviewRequestError && cause.accessFailure) onAccessFailure(cause.accessFailure);
      setResult({ key: requestKey });
    });
    return () => controller.abort();
  }, [enabled, schoolId, requestKey, onAccessFailure]);

  const current = enabled && result?.key === requestKey ? result : undefined;
  const overview = current?.data;
  const shift = overview?.shifts.find(item => item.id === selectedId) ?? (overview ? defaultShift(overview) : undefined);
  const schoolDay = overview?.schoolDay ?? school.day;
  const retry = () => setAttempt(value => value + 1);
  const needsReview = shift?.quality === 'REQUIRES_REVIEW' && shift.state !== 'CANCELLED';
  const open = shift?.state === 'OPEN' && !needsReview;

  return <div className="mx-auto w-full max-w-[1108px] space-y-5 pb-10">
    <header className="flex flex-wrap items-center justify-between gap-2 pt-1">
      <h1 className="font-serif text-[36px] leading-tight tracking-[-0.025em] text-ink">Inicio</h1>
      <time dateTime={schoolDay} className="inline-flex items-center gap-2 text-[13px] font-medium text-ink-secondary capitalize">
        <CalendarDays size={16} className="text-wine" aria-hidden="true" />{dateLabel.format(new Date(schoolDay + 'T00:00:00Z'))}
      </time>
    </header>
    <section className={surface + ' grid min-w-0 gap-5 p-4 sm:p-6 xl:grid-cols-[minmax(0,1fr)_278px] xl:items-center xl:gap-8'}
      aria-labelledby="gate-home-title" aria-busy={enabled && !current}>
      <div className="min-w-0 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="gate-home-title" className="font-serif text-[26px] leading-tight text-ink">Ingreso por Puerta</h2>
          {shift && <span className={`inline-flex items-center gap-2 rounded-full px-3 py-1 text-xs font-semibold ${
            open ? 'bg-[#eaf3ec] text-[#28603f]' : needsReview ? 'bg-[#f7ead7] text-[#784a0f]' : 'bg-subtle text-ink-secondary'
          }`}>
            <span className="size-1.5 rounded-full bg-current" aria-hidden="true" />
            {needsReview ? 'En revisión' : statusLabel[shift.state]}
          </span>}
        </div>
        {!enabled ? <p className="text-sm text-ink-secondary">Este colegio tiene desactivado el control de Puerta.</p>
          : !current ? <LoadingCaption label="Cargando la jornada…" />
          : !overview ? <div role="alert" className="space-y-2">
            <p className="text-sm text-ink-secondary">No se pudo consultar la jornada de Puerta.</p>
            <button type="button" onClick={retry} className={workspaceButton}>Volver a intentar</button>
          </div> : !shift ? <p className="text-sm text-ink-secondary">No hay turnos configurados.</p> : <>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div role="group" aria-label="Turno" className="inline-flex flex-wrap gap-1 rounded-[10px] border border-hairline p-1">
                {overview.shifts.map(item => <button type="button" key={item.id} aria-pressed={item.id === shift.id}
                  onClick={() => setSelectedId(item.id)}
                  className="min-h-10 rounded-md px-3 text-[13px] font-semibold text-ink-secondary hover:bg-wine-soft focus-visible:outline-2 focus-visible:outline-wine aria-pressed:bg-wine-soft aria-pressed:text-wine">
                  {item.name} · {item.levelName}
                </button>)}
              </div>
              {shift.state !== 'NON_SCHOOL_DAY' && <span className="inline-flex items-center gap-2 text-[13px] font-medium text-ink-secondary tabular-nums">
                <Clock size={15} aria-hidden="true" />
                {shift.schedule ? `${shift.schedule.openTime} a ${shift.schedule.closeTime}` : 'Horario sin configurar'}
              </span>}
            </div>
            {shift.state === 'NON_SCHOOL_DAY'
              ? <p className="text-sm text-ink-secondary">{shift.dayReason ?? 'El turno no tiene clases en esta fecha.'}</p>
              : <GateProgress shift={shift} />}
          </>}
      </div>
      <div className="grid w-full max-w-[278px] gap-2.5">
        <Image src="/workspace/porteria-inicio.png" width={278} height={165} alt=""
          unoptimized className="h-auto w-full rounded-xl" />
        {enabled && <button type="button" onClick={() => onNavigateModule('puerta')}
          className={workspacePrimary + ' w-full justify-between'}>
          <span className="inline-flex items-center gap-2"><LogIn size={20} strokeWidth={2.1} aria-hidden="true" />Ir a Control de puerta</span>
          <ArrowRight size={16} aria-hidden="true" />
        </button>}
      </div>
    </section>
    {shift && shift.state !== 'NON_SCHOOL_DAY' && <GateGradeTable key={requestKey + ':' + shift.id} shift={shift}
      schoolId={schoolId} schoolDay={schoolDay} onAccessFailure={onAccessFailure} onRefresh={retry} />}
    {school.classEnabled !== false && overview && overview.openClassroomLists > 0 && <button type="button"
      onClick={() => onNavigateModule('aula')}
      className="inline-flex min-h-10 flex-wrap items-center gap-2 rounded-md text-left text-[13px] text-ink-secondary hover:text-wine focus-visible:outline-2 focus-visible:outline-wine">
      <ClipboardCheck size={16} aria-hidden="true" /><strong>Aula</strong>
      {overview.openClassroomLists === 1 ? '1 lista sigue abierta' : `${overview.openClassroomLists} listas siguen abiertas`}
    </button>}
  </div>;
}
