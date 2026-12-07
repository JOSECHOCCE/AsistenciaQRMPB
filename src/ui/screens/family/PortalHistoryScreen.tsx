'use client';

import Image from 'next/image';
import { useEffect, useRef, useState } from 'react';
import { Check, ChevronDown, ClipboardCheck, DoorOpen } from 'lucide-react';
import type { PortalDayDetail, PortalOverview } from '@/server/contracts/dtos/portal';
import { WorkspaceDialog, workspaceButton, workspaceSurface } from '@/ui/components/WorkspaceDialog';
import { PortalDayAttendance } from './PortalDayAttendance';
import { calendarLegend, PortalMonthGrid } from './PortalMonthGrid';
import { calendarDate, capitalize, longDate, PortalOverviewFeedback, usePortalOverview, type PortalOverviewProps } from './PortalOverview';
import { PortalStudentSelector } from './PortalStudentSelector';

export interface PortalHistorySelection {
  academicYearId?: string;
  month?: string;
}

interface HistoryProps extends PortalOverviewProps {
  selection: PortalHistorySelection;
  onSelectionChange: (selection: PortalHistorySelection) => void;
}

const historyFilters = {
  entries: (day: PortalDayDetail) => day.gate.state === 'ENTRY',
  late: (day: PortalDayDetail) => day.gate.state === 'ENTRY' && day.gate.punctuality === 'LATE',
  noEntry: (day: PortalDayDetail) => day.gate.state === 'NO_ENTRY',
  present: (day: PortalDayDetail) => day.classroom.state === 'PRESENT',
  absent: (day: PortalDayDetail) => day.classroom.state === 'ABSENT',
  pending: (day: PortalDayDetail) => day.classroom.state === 'PENDING' || day.classroom.state === 'REQUIRES_REVIEW',
};

type HistoryFilter = keyof typeof historyFilters;
type MonthOption = PortalOverview['availableMonths'][number];
type HistoryYear = NonNullable<PortalOverview['history']>['years'][number];

function HistoryMonthPicker({ months, month, onSelect }: {
  months: MonthOption[];
  month: string;
  onSelect: (value: string) => void;
}) {
  const disclosure = useRef<HTMLDetailsElement>(null);
  const trigger = useRef<HTMLElement>(null);
  const current = months.find(option => option.ym === month);
  const close = (restoreFocus = false) => {
    if (disclosure.current) disclosure.current.open = false;
    if (restoreFocus) trigger.current?.focus();
  };

  useEffect(() => {
    const details = disclosure.current;
    if (!details) return;
    const closeOutside = (event: PointerEvent) => {
      if (event.target instanceof Node && !details.contains(event.target)) details.open = false;
    };
    document.addEventListener('pointerdown', closeOutside);
    return () => document.removeEventListener('pointerdown', closeOutside);
  }, []);

  return (
    <details ref={disclosure} className="relative max-w-full"
      onBlur={event => { if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) close(); }}
      onKeyDown={event => {
        if (event.key !== 'Escape' || !disclosure.current?.open) return;
        event.preventDefault();
        event.stopPropagation();
        close(true);
      }}>
      <summary ref={trigger} aria-label={'Elegir mes · ' + (current?.label ?? month)}
        className="flex min-h-11 w-fit max-w-full cursor-pointer list-none items-center gap-3 rounded-lg border border-hairline bg-surface px-3 text-left text-ink hover:bg-tint focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-wine [&::-webkit-details-marker]:hidden">
        <span className="font-serif text-[22px] leading-tight sm:text-[26px]">{current?.label.replace(' de ', ' ') ?? month}</span>
        <ChevronDown size={19} className="shrink-0 text-wine" aria-hidden="true" />
      </summary>
      <ul aria-label="Meses disponibles"
        className="absolute left-0 top-full z-30 mt-1.5 max-h-[45vh] w-[273px] max-w-full space-y-0.5 overflow-y-auto rounded-xl border border-hairline bg-surface p-2 shadow-lg">
        {months.map(option => (
          <li key={option.ym}>
            <button type="button" aria-current={option.ym === month ? 'date' : undefined}
              onClick={() => { close(true); if (option.ym !== month) onSelect(option.ym); }}
              className={'flex min-h-8 w-full items-center justify-between gap-2 rounded-lg px-3 py-1.5 text-left text-sm font-medium hover:bg-tint focus-visible:outline-2 focus-visible:outline-wine '
                + (option.ym === month ? 'bg-wine-soft text-wine' : 'text-ink')}>
              {option.label.replace(' de ', ' ')}
              {option.ym === month && <Check size={16} className="shrink-0" aria-hidden="true" />}
            </button>
          </li>
        ))}
      </ul>
    </details>
  );
}

interface AttendanceTotal {
  key: HistoryFilter;
  label: string;
  count: number;
  description?: string;
}

function HistoryTotals({ label, totals, active, onFilter }: {
  label: 'Puerta' | 'Aula';
  totals: AttendanceTotal[];
  active: HistoryFilter | null;
  onFilter: (key: HistoryFilter) => void;
}) {
  const Icon = label === 'Puerta' ? DoorOpen : ClipboardCheck;
  return (
    <div className="grid items-center gap-3 sm:grid-cols-[108px_minmax(0,1fr)]">
      <div className="flex items-center gap-2.5 text-sm font-semibold">
        <span className={'grid size-[33px] shrink-0 place-items-center rounded-lg text-wine ' + (label === 'Puerta' ? 'bg-wine-soft' : 'bg-tint')}>
          <Icon size={19} aria-hidden="true" />
        </span>
        {label}
      </div>
      <div className="grid grid-cols-1 gap-2 min-[400px]:grid-cols-3">
        {totals.map(({ key, label: name, count, description }) => {
          const selected = active === key;
          return (
            <button key={key} type="button" aria-label={[label, name, count, description].filter(value => value != null).join(' · ')}
              aria-pressed={selected} disabled={count === 0} onClick={() => onFilter(key)}
              className={'flex min-h-11 items-center gap-2 rounded-[9px] border px-2.5 py-1.5 text-left transition-colors enabled:hover:bg-wine-soft focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-wine disabled:bg-tint disabled:text-ink-muted '
                + (selected ? 'border-wine bg-wine-soft text-wine' : 'border-hairline bg-surface text-ink')}>
              <span className="shrink-0 font-serif text-[22px] leading-none tabular-nums">{count}</span>
              <span className="min-w-0 flex-1">
                <span className="block break-words text-xs font-semibold">{name}</span>
                {description && <span className="mt-0.5 block break-words text-[10px] text-ink-muted">{description}</span>}
              </span>
              {selected && <Check size={15} className="shrink-0" aria-hidden="true" />}
            </button>
          );
        })}
      </div>
    </div>
  );
}

function HistoryMonth({ overview, yearId, years, onSelectionChange }: {
  overview: PortalOverview;
  yearId: string;
  years: HistoryYear[];
  onSelectionChange: (selection: PortalHistorySelection) => void;
}) {
  const [filter, setFilter] = useState<HistoryFilter | null>(null);
  const [date, setDate] = useState<string | null>(null);
  const { monthSummary, school } = overview;
  const { gate, classroom } = monthSummary;
  const gateTotals: AttendanceTotal[] = gate && school.gateEnabled ? [
    { key: 'entries', label: 'Ingresos', count: gate.entries },
    { key: 'late', label: 'Tardanzas', count: gate.late },
    { key: 'noEntry', label: 'Sin ingreso', count: gate.noEntry },
  ] : [];
  const classTotals: AttendanceTotal[] = classroom && school.classEnabled ? [
    { key: 'present', label: 'Presentes', count: classroom.present },
    { key: 'absent', label: 'Faltas', count: classroom.absent,
      description: classroom.absentJustified > 0 ? classroom.absentJustified + (classroom.absentJustified === 1 ? ' justificada' : ' justificadas') : undefined },
    { key: 'pending', label: 'Pendientes', count: classroom.pending },
  ] : [];
  const active = [...gateTotals, ...classTotals].some(item => item.key === filter && item.count > 0) ? filter : null;
  const highlight = active ? (day: PortalDayDetail) => day.isSchoolDay && !day.isFuture
    && day.dayType !== 'NOT_ENROLLED' && historyFilters[active](day) : undefined;
  const selected = overview.calendarDays.find(day => day.date === date);
  const legend = calendarLegend(school);
  const toggleFilter = (key: HistoryFilter) => setFilter(value => value === key ? null : key);

  return (
    <>
      <section aria-label="Resumen mensual" className="grid items-center gap-4 rounded-[16px] border border-hairline bg-surface p-4 sm:p-5 xl:grid-cols-[minmax(0,1fr)_276px] xl:gap-6">
        <div className="min-w-0 space-y-3">
          <header className="flex flex-wrap items-end gap-x-4 gap-y-3 border-b border-hairline pb-3">
            <label className="grid min-w-0 max-w-full gap-1 text-xs font-semibold text-ink-secondary">
              <span>Año lectivo</span>
              <span className="relative block min-w-28 max-w-full">
                <select value={yearId} onChange={event => onSelectionChange({ academicYearId: event.target.value })}
                  className="min-h-11 w-full appearance-none truncate rounded-lg border border-hairline bg-surface py-2 pl-3 pr-9 text-sm font-semibold text-ink hover:bg-tint focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-wine">
                  {years.map(year => <option key={year.id} value={year.id}>{year.name}</option>)}
                </select>
                <ChevronDown size={17} className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-wine" aria-hidden="true" />
              </span>
            </label>
            <div className="min-w-0 max-w-full space-y-1">
              <p className="text-xs font-semibold text-ink-secondary">Mes</p>
              <HistoryMonthPicker months={overview.availableMonths} month={overview.month}
                onSelect={month => onSelectionChange({ academicYearId: yearId, month })} />
            </div>
          </header>
          {gateTotals.length > 0 && <HistoryTotals label="Puerta" totals={gateTotals} active={active} onFilter={toggleFilter} />}
          {classTotals.length > 0 && <HistoryTotals label="Aula" totals={classTotals} active={active} onFilter={toggleFilter} />}
          {gateTotals.length === 0 && classTotals.length === 0 &&
            <p className="py-2 text-sm text-ink-muted">El colegio no tiene controles de asistencia habilitados.</p>}
        </div>
        <div className="xl:border-l xl:border-hairline xl:pl-5">
          <Image src="/portal/history-folder.svg" width={236} height={148} alt="" unoptimized className="mx-auto block max-w-full" />
        </div>
      </section>

      <section aria-labelledby="history-dates" className={workspaceSurface}>
        <header className="flex min-h-[60px] flex-wrap items-center justify-between gap-2 px-4 py-2.5 sm:px-5">
          <h2 id="history-dates" className="font-serif text-[25px] leading-tight text-ink">Fechas del mes</h2>
          {active && <button type="button" className={workspaceButton + ' text-wine'} onClick={() => setFilter(null)}>Ver todas</button>}
        </header>
        <PortalMonthGrid overview={overview} onSelect={setDate} highlight={highlight} compact />
        {legend.length > 0 && (
          <ul aria-label="Leyenda de asistencia" className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-hairline px-4 py-2 text-[11px] text-ink-secondary sm:px-5">
            {legend.map(item => (
              <li key={item.key} className="inline-flex items-center gap-1.5">
                <span aria-hidden="true" className={'grid size-[18px] place-items-center rounded-[5px] font-semibold ' + item.color}>{item.sign}</span>
                {item.label}
              </li>
            ))}
          </ul>
        )}
      </section>

      {selected && (
        <WorkspaceDialog compact title={capitalize(longDate.format(calendarDate(selected.date)))}
          subtitle={selected.sectionLabel || overview.student.sectionLabel} onClose={() => setDate(null)}>
          <PortalDayAttendance day={selected} school={school} calendar exactTimes />
        </WorkspaceDialog>
      )}
    </>
  );
}

export function PortalHistoryScreen(props: HistoryProps) {
  const { selection, onSelectionChange } = props;
  const { result, retry } = usePortalOverview(props, selection.month, { academicYearId: selection.academicYearId });
  const ready = result?.status === 'ready' ? result : null;
  const history = ready?.overview.history;

  return (
    <div className="mx-auto max-w-[1108px] space-y-6 text-ink">
      <header className="flex flex-wrap items-center justify-between gap-4">
        <h1 className="font-serif text-[43px] leading-none tracking-tight">Historial</h1>
        {ready && <PortalStudentSelector student={ready.overview.student} students={ready.students} onStudentChange={props.onStudentChange} person />}
      </header>
      <PortalOverviewFeedback result={result} onRetry={retry} />
      {ready && history?.selectedYearId && (
        <HistoryMonth overview={ready.overview} yearId={history.selectedYearId} years={history.years} onSelectionChange={onSelectionChange} />
      )}
      {ready && !history?.selectedYearId && (
        <p className={workspaceSurface + ' p-5 text-sm text-ink-secondary'}>Este estudiante aún no tiene un padrón disponible.</p>
      )}
    </div>
  );
}
