'use client';

import { ArrowLeft, CalendarDays, ChevronDown, Check, Clock3, LayoutGrid, RotateCcw } from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import type { ReportCalendar, ReportChannel, ReportDay, ReportSectionCalendar } from '@/server/contracts/dtos/school_reports';
import { WorkspaceModuleHost, type SupervisionEntry } from '@/ui/components/WorkspaceModuleHost';
import type { WorkspaceSchool } from '@/ui/lib/workspace-api';
import {
  ClassroomCoverage, ClassroomList, GateReportView, ReportCalendarStrip, ReportMessage,
  groupSections, sectionLabel, type GateGroup,
} from './reports/ReportViews';
import { moveReportMonth, reportMonthLabel } from './reports/report-dates';
import { ReportExportDialog } from './reports/ReportExportDialog';
import { GateAnalyticsScreen } from './reports/GateAnalyticsScreen';

type AccessFailure = (status: 'expired' | 'forbidden') => void;
type Selection = { period: string; month: string; schoolDay: string; shiftId: string; sectionId: string | null };
const emptySelection: Selection = { period: '', month: '', schoolDay: '', shiftId: '', sectionId: null };
const channels = [{ id: 'GATE', title: 'Puerta' }, { id: 'CLASS', title: 'Aula' }] as const;
const fieldClass = 'relative flex min-h-12 min-w-0 items-center gap-2.5 rounded-lg border border-hairline bg-surface px-3 text-left transition-colors hover:border-wine/40 focus-within:outline-2 focus-within:outline-wine';

function reportUrl(schoolId: string, channel: ReportChannel, filters: Record<string, string>) {
  return `/api/v1/supervision/report-data?${new URLSearchParams({ schoolId, channel, ...filters })}`;
}

function useReportQuery<T>(url: string | null, refreshToken: number, onAccessFailure: AccessFailure, live = false) {
  const [result, setResult] = useState<{ url: string; data?: T; failed?: boolean } | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!url) return;
    const requestUrl = url;
    const controller = new AbortController();
    let timer: number;
    async function load(isRefresh = false) {
      if (isRefresh && document.hidden) {
        timer = window.setTimeout(() => { void load(true); }, 15_000);
        return;
      }
      try {
        const response = await fetch(requestUrl, { credentials: 'same-origin', cache: 'no-store', signal: controller.signal });
        if (controller.signal.aborted) return;
        if (response.status === 401 || response.status === 403) {
          onAccessFailure(response.status === 401 ? 'expired' : 'forbidden');
          return;
        }
        if (!response.ok) throw new Error('Reportes no disponible');
        const data: T = await response.json();
        if (!controller.signal.aborted) setResult({ url: requestUrl, data });
      } catch {
        if (!controller.signal.aborted) setResult({ url: requestUrl, failed: true });
      }
      if (live && !controller.signal.aborted) timer = window.setTimeout(() => { void load(true); }, 15_000);
    }
    void load();
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [url, refreshToken, onAccessFailure, attempt, live]);

  const current = url && result?.url === url ? result : null;
  return {
    data: current?.data,
    state: current?.failed ? 'error' as const : current ? 'ready' as const : 'loading' as const,
    retry: () => { setResult(null); setAttempt((value) => value + 1); },
  };
}

function ReportSelect({ label, value, valueLabel, icon, onChange, children }: {
  label: string;
  value: string;
  valueLabel: string;
  icon: ReactNode;
  onChange: (value: string) => void;
  children: ReactNode;
}) {
  return <label className={fieldClass}>
    {icon}
    <span className="min-w-0 flex-1" aria-hidden="true">
      <span className="block text-[12px] leading-snug text-ink-secondary">{label}</span>
      <span className="block truncate text-[14px] font-semibold leading-snug text-ink">{valueLabel}</span>
    </span>
    <ChevronDown size={14} className="shrink-0 text-ink-secondary" aria-hidden="true" />
    <select aria-label={label} className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
      value={value} onChange={(event) => onChange(event.target.value)}>{children}</select>
  </label>;
}

function SectionMenu({ sections, selected, onSelect }: {
  sections: ReportSectionCalendar[];
  selected: string;
  onSelect: (id: string) => void;
}) {
  const menu = useRef<HTMLDetailsElement>(null);
  const summary = useRef<HTMLElement>(null);
  const active = sections.find((section) => section.id === selected);
  useEffect(() => {
    function dismiss(event: PointerEvent) {
      if (event.target instanceof Node && !menu.current?.contains(event.target)) menu.current?.removeAttribute('open');
    }
    document.addEventListener('pointerdown', dismiss);
    return () => document.removeEventListener('pointerdown', dismiss);
  }, []);

  function choose(id: string) {
    onSelect(id);
    menu.current?.removeAttribute('open');
    summary.current?.focus();
  }

  return <details className="relative min-w-0" ref={menu} onKeyDown={(event) => {
    if (event.key === 'Escape' && menu.current?.open) {
      event.stopPropagation();
      menu.current.open = false;
      summary.current?.focus();
    }
  }}>
    <summary ref={summary} className={`${fieldClass} cursor-pointer list-none [&::-webkit-details-marker]:hidden`}>
      <LayoutGrid size={17} className="shrink-0 text-wine" aria-hidden="true" />
      <span className="min-w-0 flex-1">
        <span className="block text-[12px] leading-snug text-ink-secondary">Sección</span>
        <span className="block truncate text-[14px] font-semibold leading-snug text-ink">{active ? sectionLabel(active) : 'Todas las secciones'}</span>
      </span>
      <ChevronDown size={14} className="shrink-0 text-ink-secondary" aria-hidden="true" />
    </summary>
    <div className="absolute left-0 top-full z-30 mt-1.5 w-[min(34rem,calc(100vw-3rem))] rounded-xl border border-hairline bg-surface p-3 shadow-xl shadow-wine-deep/10 max-sm:w-full">
      <button type="button" aria-pressed={selected === ''} onClick={() => choose('')}
        className="mb-3 min-h-11 w-full rounded-lg border border-hairline px-3 text-[14px] font-semibold transition-colors hover:border-wine/40 hover:bg-wine-soft focus-visible:outline-2 focus-visible:outline-wine aria-pressed:bg-wine-soft aria-pressed:text-wine">
        Todas las secciones
      </button>
      <div className="grid max-h-72 gap-x-4 gap-y-3 overflow-auto border-t border-hairline pt-2 sm:grid-cols-2">
        {groupSections(sections).map((group) => <section key={group[0].shiftId} className="min-w-0">
          <h3 className="px-2.5 py-1 text-[12px] font-semibold text-ink-secondary">{group[0].levelName} · {group[0].shiftName}</h3>
          {group.map((section) => <button key={section.id} type="button" aria-pressed={section.id === selected}
            onClick={() => choose(section.id)}
            className="flex min-h-10 w-full items-center justify-between gap-1 rounded-md border border-transparent px-2.5 py-1 text-left text-[14px] font-medium text-ink transition-colors hover:bg-wine-soft/70 hover:text-wine focus-visible:outline-2 focus-visible:outline-wine aria-pressed:border-wine/35 aria-pressed:bg-wine-soft aria-pressed:text-wine max-sm:min-h-11">
            <span className="min-w-0 break-words">{sectionLabel(section)}</span>
            {section.id === selected && <Check size={15} className="shrink-0" aria-hidden="true" />}
          </button>)}
        </section>)}
      </div>
    </div>
  </details>;
}

export function ReportsScreen({ school, refreshToken, onAccessFailure, onNavigateModule }: {
  school: WorkspaceSchool;
  refreshToken: number;
  onAccessFailure: AccessFailure;
  onNavigateModule: (target: string) => void;
}) {
  const available = channels.filter((channel) => channel.id === 'GATE' ? school.gateEnabled !== false : school.classEnabled !== false);
  const [active, setActive] = useState<ReportChannel>('GATE');
  const [showAnalytics, setShowAnalytics] = useState(false);
  const analyticsOpen = showAnalytics && school.gateEnabled !== false;
  const channel = available.some(({ id }) => id === active) ? active : available[0]?.id;
  const [filters, setFilters] = useState({ GATE: emptySelection, CLASS: emptySelection });
  const [gateDetail, setGateDetail] = useState<{ day: string; sectionId: string; status: GateGroup } | null>(null);
  const [entry, setEntry] = useState<SupervisionEntry | null>(null);
  const closeLegacy = useCallback(() => setEntry(null), []);
  const selection = channel ? filters[channel] : emptySelection;
  const isClass = channel === 'CLASS';
  function update(next: Partial<Selection>) {
    if (channel) setFilters((current) => ({ ...current, [channel]: { ...current[channel], ...next } }));
    setGateDetail(null);
  }

  const calendarQuery = useReportQuery<ReportCalendar>(!analyticsOpen && channel ? reportUrl(
    school.id, channel, selection.period ? { period: selection.period } : {},
  ) : null, refreshToken, onAccessFailure);
  const calendar = calendarQuery.data;
  const today = calendar?.today ?? school.day;
  const period = selection.period || calendar?.period || today.slice(0, 7);
  const years = calendar?.years ?? [today.slice(0, 4)];
  const allSections = calendar?.sections ?? [];
  const groups = groupSections(allSections);
  const filteredSections = allSections.filter((section) => !selection.shiftId || section.shiftId === selection.shiftId);
  const selectedSection = filteredSections.find((item) => item.id === selection.sectionId) ??
    (isClass && selection.sectionId !== '' ? filteredSections.find((item) => Object.keys(item.days).length) ?? filteredSections[0] : undefined);
  const sections = selectedSection ? [selectedSection] : filteredSections;
  const allDays = [...new Set(sections.flatMap((section) => Object.keys(section.days)))].sort();
  const annual = period.length === 4;
  const month = annual ? selection.month || allDays.at(-1)?.slice(0, 7) ||
    (today.startsWith(period) ? today.slice(0, 7) : `${period}-01`) : period;
  const dates = allDays.filter((day) => day.startsWith(month));
  const schoolDay = dates.includes(selection.schoolDay) ? selection.schoolDay : dates.at(-1) ?? '';
  const detail = channel === 'GATE' && gateDetail?.day === schoolDay && sections.some((section) => section.id === gateDetail.sectionId)
    ? gateDetail : null;
  const live = channel === 'GATE' && schoolDay === today;

  const dayQuery = useReportQuery<ReportDay>(!analyticsOpen && channel && schoolDay && (!isClass || selectedSection) ? reportUrl(school.id, channel, {
    schoolDay, ...(isClass && selectedSection ? { sectionId: selectedSection.id } : {}),
  }) : null, refreshToken, onAccessFailure, live);
  const detailQuery = useReportQuery<ReportDay>(!analyticsOpen && detail ? reportUrl(school.id, 'GATE', {
    schoolDay, sectionId: detail.sectionId,
  }) : null, refreshToken, onAccessFailure, live);
  const selectedIds = new Set(sections.filter((section) => section.days[schoolDay]).map((section) => section.id));
  const data = dayQuery.data;
  const studentCount = data?.channel === 'GATE' ? data.sections.reduce((sum, row) => sum + (selectedIds.has(row.sectionId) ? row.expected : 0), 0) : data?.expected;
  const classStates = selectedSection && isClass ? Object.values(selectedSection.days) : [];
  const closed = classStates.filter((status) => status === 'CLOSED').length;
  const notTaken = classStates.filter((status) => status === 'NOT_TAKEN').length;
  const canMove = (offset: number) => {
    const next = moveReportMonth(month, offset);
    return next <= today.slice(0, 7) && (annual ? next.startsWith(period) : years.includes(next.slice(0, 4)));
  };
  const changeMonth = (offset: number) => {
    if (canMove(offset)) update(annual ? { month: moveReportMonth(month, offset), schoolDay: '' } :
      { period: moveReportMonth(month, offset), month: '', schoolDay: '' });
  };
  const openReview = () => {
    if (!channel || !schoolDay) return;
    const reportSection = selectedSection ?? sections.find((section) => section.days[schoolDay]);
    if (!reportSection) return;
    setEntry({
      view: 'review', channel, schoolDay, today,
      levelId: reportSection.levelId, levelName: reportSection.levelName,
      sectionId: selectedSection?.id, sectionLabel: selectedSection && sectionLabel(selectedSection),
    });
  };
  const sectionPicker = <SectionMenu sections={filteredSections} selected={selectedSection?.id ?? ''}
    onSelect={(sectionId) => update({ sectionId, schoolDay: selection.schoolDay })} />;

  if (analyticsOpen) return <div className="mx-auto w-full max-w-[1160px]">
    <button type="button" onClick={() => setShowAnalytics(false)}
      className="inline-flex min-h-10 items-center gap-2 rounded-md text-[13px] font-semibold text-wine hover:underline focus-visible:outline-2 focus-visible:outline-wine">
      <ArrowLeft size={16} aria-hidden="true" />Volver a Reportes
    </button>
    <GateAnalyticsScreen school={{ ...school, classEnabled: false }} refreshToken={refreshToken}
      onNavigateModule={target => target === 'supervision' ? setShowAnalytics(false) : onNavigateModule(target)} />
  </div>;

  if (entry?.view === 'review') return <div className="mx-auto w-full max-w-[1360px] pb-12">
    <button type="button" onClick={closeLegacy}
      className="mb-4 min-h-11 rounded-lg border border-hairline bg-surface px-4 text-sm font-semibold text-wine hover:bg-wine-soft focus-visible:outline-2 focus-visible:outline-wine">
      Volver a Reportes
    </button>
    <WorkspaceModuleHost moduleKey="supervision" school={school} role="ADMIN" refreshToken={refreshToken}
      onAccessFailure={onAccessFailure} supervisionEntry={entry} />
  </div>;

  return <div className="mx-auto w-full max-w-[1360px] space-y-4 pb-10">
    <header className="flex flex-wrap items-center justify-between gap-3 pt-1">
      <h1 className="font-serif text-[36px] font-semibold leading-tight tracking-[-0.032em] text-ink sm:text-[42px]">Reportes</h1>
      <div className="flex flex-wrap items-center gap-2">
        {channel === 'GATE' && <button type="button" onClick={() => setShowAnalytics(true)}
          className="min-h-11 rounded-lg border border-hairline bg-surface px-4 text-[13px] font-semibold text-wine hover:bg-wine-soft focus-visible:outline-2 focus-visible:outline-wine">
          Análisis de Puerta
        </button>}
        <ReportExportDialog schoolId={school.id} schoolName={school.name} channel={channel} today={today} schoolDay={schoolDay || today}
          gateEnabled={school.gateEnabled !== false} classEnabled={school.classEnabled !== false}
          currentShiftId={selection.shiftId || undefined} currentSectionId={selectedSection?.id} disabled={calendarQuery.state !== 'ready'}
          onAccessFailure={onAccessFailure} />
      </div>
    </header>
    {available.length ? <>
      <nav className="inline-flex gap-1 rounded-[10px] border border-hairline bg-subtle/70 p-1" aria-label="Controles de asistencia">
        {available.map((item) => <button type="button" key={item.id} aria-pressed={channel === item.id}
          className="min-h-10 min-w-24 rounded-md border border-transparent px-4 text-[14px] font-semibold text-ink-secondary transition-colors hover:bg-wine-soft hover:text-wine focus-visible:outline-2 focus-visible:outline-wine aria-pressed:border-hairline aria-pressed:bg-surface aria-pressed:text-wine max-sm:min-h-11"
          onClick={() => { setActive(item.id); setGateDetail(null); }}>{item.title}</button>)}
      </nav>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className={`grid w-full min-w-0 gap-2 sm:w-auto sm:grid-cols-2 lg:w-[min(100%,63rem)] ${isClass ?
          'lg:grid-cols-[minmax(15rem,1.8fr)_minmax(10rem,1fr)_minmax(9rem,0.9fr)_auto]' :
          'lg:grid-cols-[minmax(10rem,1fr)_minmax(9rem,1fr)_minmax(13rem,1.2fr)_auto]'}`}>
          {isClass && sectionPicker}
          <ReportSelect label="Período" value={period} valueLabel={annual ? `Todo ${period}` : reportMonthLabel(period)}
            icon={<CalendarDays size={17} className="shrink-0 text-wine" aria-hidden="true" />}
            onChange={(next) => update({ period: next, schoolDay: '', month: '' })}>
            {years.map((year) => <optgroup key={year} label={year}>
              <option value={year}>Todo {year}</option>
              {Array.from({ length: year === today.slice(0, 4) ? Number(today.slice(5, 7)) : 12 }, (_, index) => {
                const option = `${year}-${String(index + 1).padStart(2, '0')}`;
                return <option key={option} value={option}>{reportMonthLabel(option)}</option>;
              })}
            </optgroup>)}
          </ReportSelect>
          <ReportSelect label="Turno" value={selection.shiftId} valueLabel={groups.find((group) => group[0].shiftId === selection.shiftId)?.[0].shiftName ?? 'Todos los turnos'}
            icon={<Clock3 size={17} className="shrink-0 text-wine" aria-hidden="true" />}
            onChange={(shiftId) => update({ shiftId, sectionId: null })}>
            <option value="">Todos los turnos</option>
            {groups.map((group) => <option key={group[0].shiftId} value={group[0].shiftId}>{group[0].shiftName}</option>)}
          </ReportSelect>
          {!isClass && sectionPicker}
          <button type="button" onClick={() => update(emptySelection)}
            className="inline-flex min-h-11 w-fit items-center gap-2 rounded-md px-2 text-[13px] font-semibold text-wine transition-colors hover:bg-wine-soft focus-visible:outline-2 focus-visible:outline-wine">
            <RotateCcw size={16} aria-hidden="true" /> Restablecer
          </button>
        </div>
        {calendar && <p className="text-[13px] text-ink-secondary" aria-live="polite">
          {studentCount === undefined ? '' : `${studentCount} ${studentCount === 1 ? 'estudiante' : 'estudiantes'}`}
          {!selectedSection && sections.length > 0 && <>{studentCount === undefined ? '' : ' · '}{sections.length} {sections.length === 1 ? 'sección' : 'secciones'}</>}
        </p>}
      </div>
      <section className="precision-surface spotlight-surface min-w-0 px-4 py-5 sm:px-6 sm:py-6 lg:px-7" aria-busy={calendarQuery.state === 'loading'}>
        <header className="mb-4 flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="break-words font-serif text-[28px] font-semibold leading-tight tracking-[-0.027em] text-ink sm:text-[33px]">
              {isClass ? selectedSection ? sectionLabel(selectedSection) : 'Listas por sección' : 'Ingresos por fecha'}
            </h2>
            {isClass && selectedSection && <p className="mt-1 text-[14px] text-ink-secondary">{selectedSection.levelName} · {selectedSection.shiftName}</p>}
          </div>
          {isClass && selectedSection && classStates.length > 0 && <div className="sm:text-right">
            <p className="text-[15px] font-semibold tabular-nums text-[#216141]">{closed} de {classStates.length} {classStates.length === 1 ? 'lista cerrada' : 'listas cerradas'}</p>
            {notTaken > 0 && <p className="mt-0.5 text-[13px] text-ink-secondary">{notTaken} {notTaken === 1 ? 'lista no tomada' : 'listas no tomadas'}</p>}
          </div>}
        </header>
        {calendarQuery.state === 'error' ? <ReportMessage onRetry={calendarQuery.retry}>No se pudo consultar el calendario.</ReportMessage> :
          !calendar ? <ReportMessage>Consultando jornadas…</ReportMessage> : <>
            <ReportCalendarStrip month={month} day={schoolDay} dates={dates} today={today}
              days={isClass ? selectedSection?.days : undefined}
              classStates={isClass ? sections.flatMap((section) => Object.values(section.days)) : undefined}
              canMove={canMove} onMove={changeMonth} onLatest={() => update({ period: '', month: '', schoolDay: '' })}
              onDay={(date) => update({ schoolDay: date })} />
            {isClass && !selectedSection ? <ClassroomCoverage sections={sections} dates={dates} day={schoolDay}
              onSelect={(sectionId, date) => update({ sectionId, schoolDay: date ?? '' })} /> :
              schoolDay && (dayQuery.state === 'error' ?
                <ReportMessage onRetry={dayQuery.retry}>No se pudieron consultar los registros de la jornada.</ReportMessage> :
                !data ? <ReportMessage>Consultando registros…</ReportMessage> :
                data.channel === 'CLASS' ? <ClassroomList data={data} timezone={calendar.timezone} /> :
                  <GateReportView sections={sections} data={data} timezone={calendar.timezone} detail={detail}
                    detailData={detailQuery.data?.channel === 'GATE' ? detailQuery.data : undefined} detailState={detailQuery.state}
                    onDetail={(sectionId, status) => setGateDetail({ day: schoolDay, sectionId, status })}
                    onBack={() => setGateDetail(null)} onRetry={detailQuery.retry} />)}
          </>}
      </section>
      {isClass && schoolDay && <button type="button" onClick={openReview}
        className="min-h-11 rounded-md px-2 text-[13px] font-semibold text-wine underline-offset-4 hover:bg-wine-soft hover:underline focus-visible:outline-2 focus-visible:outline-wine">
        Revisar solicitudes de Aula
      </button>}
    </> : <section className="precision-surface px-6"><ReportMessage>El colegio tiene desactivados los dos controles de asistencia.</ReportMessage></section>}
  </div>;
}
