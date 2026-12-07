'use client';

import { LoadingCaption } from '../components/LoadingState';
import { useCallback, useEffect, useState } from 'react';
import {
  ArrowLeft, Check, ChevronRight, CircleAlert, ClipboardList, Clock3, LayoutGrid, List, UserRound,
} from 'lucide-react';
import { WorkspaceModuleHost, type ClassroomSessionAction } from '@/ui/components/WorkspaceModuleHost';
import { SettingsDialog } from '@/ui/components/SettingsDialog';
import { saveCalendarClassroomChannel } from '@/ui/screens/calendar/calendar-api';
import type { WorkspaceSchool } from '@/ui/lib/workspace-api';

interface SectionSession {
  sessionId: string;
  sectionName: string;
  gradeName: string;
  levelName: string;
  shiftName: string;
  state: 'PLANNED' | 'OPEN' | 'CLOSING' | 'CLOSED';
  windowStatus?: 'UNCONFIGURED' | 'BEFORE' | 'ACTIVE' | 'EXPIRED' | null;
  windowEndsAt?: string | null;
  qualityStatus: 'NORMAL' | 'REQUIRES_REVIEW';
  ownerId: string | null;
  ownerName: string | null;
  openedAt: string | null;
  closedAt: string | null;
  expectedCount: number;
  presentCount: number;
  exemptCount: number;
  notRegisteredCount: number;
  isStale: boolean;
  canStart: boolean;
}

interface Board {
  schoolDay: string;
  serverNow: string;
  gateEnabled: boolean;
  classEnabled: boolean;
  channelsVersion: number;
  calendarInfo: { isSchoolDay: boolean };
  sessions: SectionSession[];
}

interface Props {
  school: WorkspaceSchool;
  refreshToken: number;
  onAccessFailure: (status: 'expired' | 'forbidden') => void;
  onChannelsUpdated: (channels: { gateEnabled?: boolean; classEnabled?: boolean; version?: number }) => void;
  onRefreshChannels?: () => void;
}

const states = {
  closed: { label: 'Cerrada', text: 'text-[#226141]', dot: 'bg-[#2b7d56]', track: 'bg-[#dfefe5]' },
  open: { label: 'En curso', text: 'text-[#235785]', dot: 'bg-[#3479b5]', track: 'bg-[#e8f0fa]' },
  waiting: { label: 'Sin iniciar', text: 'text-ink-secondary', dot: 'bg-[#9c897f]', track: 'bg-[#eee6e0]' },
  attention: { label: 'Requiere atención', text: 'text-[#824712]', dot: 'bg-[#bd711e]', track: 'bg-[#f3dfc2]' },
};

const actionStyle = 'inline-flex min-h-11 items-center justify-center gap-2 rounded-lg border px-3.5 py-2 text-sm font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-wine disabled:opacity-50 lg:min-h-[42px]';
const quietAction = `${actionStyle} border-hairline bg-white/85 text-ink hover:border-wine/45 hover:bg-wine-soft/55`;
const panelStyle = 'precision-surface spotlight-surface flex min-w-0 flex-col rounded-[20px]';
const limaClock = new Intl.DateTimeFormat('es-PE', { timeZone: 'America/Lima', hour: '2-digit', minute: '2-digit', hour12: false });
const limaClockSeconds = new Intl.DateTimeFormat('es-PE', { timeZone: 'America/Lima', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
const limaDate = new Intl.DateTimeFormat('es-PE', { timeZone: 'America/Lima', weekday: 'long', day: 'numeric', month: 'long' });
const naturalOrder = new Intl.Collator('es-PE', { numeric: true }).compare;

function timeLabel(value?: string | null, seconds = false) {
  const instant = value ? Date.parse(value) : NaN;
  return Number.isFinite(instant) ? (seconds ? limaClockSeconds : limaClock).format(instant) : '—';
}

function gradeLabel(item: SectionSession) {
  return item.gradeName.replace(/^(\d+)\s*(?:[.°º]+)?\s*(?:grado)?$/iu, '$1.° Grado');
}

function sectionLabel(item: SectionSession) {
  return item.sectionName.trim().replace(/^(?:\d+\s*[.°º]+\s*(?:grado\s*)?[·.-]?\s*|secci[oó]n\s+)/iu, '').trim() || item.sectionName;
}

function ownerLabel(item: SectionSession) {
  const [family, given] = item.ownerName?.split(',').map((part) => part.trim()) ?? [];
  return given ? `${given} ${family}`.trim() : family || '';
}

function statusFor(item: SectionSession) {
  if (item.windowStatus === 'UNCONFIGURED') return { ...states.waiting, label: 'Horario sin configurar', alert: false };
  if (item.windowStatus === 'BEFORE') return { ...states.waiting, label: 'Fuera de horario', alert: false };
  if (item.windowStatus === 'EXPIRED') return { ...states.attention, label: item.state === 'PLANNED' ? 'No se tomó' : 'No se cerró', alert: false };
  if (item.state === 'OPEN' && !item.ownerId) return { ...states.attention, label: 'Sin responsable', alert: true };
  if (item.qualityStatus === 'REQUIRES_REVIEW') return { ...states.attention, label: 'Requiere revisión', alert: true };
  if (item.isStale) return { ...states.attention, label: 'Demora en cierre', alert: true };
  if (item.state === 'CLOSING') return { ...states.open, label: 'En cierre', alert: false };
  if (item.state === 'OPEN') return { ...states.open, alert: false };
  if (item.state === 'CLOSED') return { ...states.closed, alert: false };
  return { ...states.waiting, alert: false };
}

async function request<T>(path: string, signal: AbortSignal): Promise<T> {
  const response = await fetch(`/api/v1/${path}`, {
    credentials: 'same-origin', cache: 'no-store', signal,
    headers: { Accept: 'application/json' },
  });
  const data = await response.json().catch(() => null);
  if (!response.ok || !data) {
    throw Object.assign(new Error(data?.error?.message || 'No se pudo completar la solicitud.'), {
      status: response.status,
    });
  }
  return data as T;
}

function SectionButton({ item, selected, onSelect, list }: {
  item: SectionSession; selected: boolean; onSelect: () => void; list?: boolean;
}) {
  const state = statusFor(item);
  const progress = item.expectedCount > 0 ? Math.min(100, 100 * item.presentCount / item.expectedCount) : 0;
  return (
    <button
      type="button" aria-pressed={selected} aria-label={`${gradeLabel(item)} · ${sectionLabel(item)}, ${state.label}, ${item.presentCount} de ${item.expectedCount}`}
      onClick={onSelect}
      className={`relative grid min-h-[66px] w-full min-w-0 cursor-pointer content-center gap-1 rounded-lg border px-2 py-1.5 text-left transition-[background-color,border-color,box-shadow,translate] focus-visible:outline-2 focus-visible:outline-wine motion-reduce:transition-none sm:px-2.5 ${
        selected ? '-translate-y-px border-wine bg-wine-soft shadow-[0_3px_0_#d4a5b2,0_7px_13px_-7px_#7a243a70]'
          : `border-transparent hover:border-wine/55 hover:bg-wine-soft/65 active:translate-y-px ${state.alert ? 'bg-[#fff3e3]' : ''}`
      }`}
    >
      {list && <strong className="min-w-0 pr-5 text-sm break-words text-ink">{gradeLabel(item)} · {sectionLabel(item)}</strong>}
      <span className={`flex min-w-0 items-start gap-1.5 pr-4 text-xs font-semibold leading-tight break-words ${state.text}`}>
        <span className={`mt-1 size-1.5 shrink-0 rounded-full ${state.dot}`} aria-hidden="true" />{state.label}
      </span>
      {selected && <Check aria-hidden="true" className="absolute top-2 right-2 size-3.5 text-wine" />}
      <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
        <span className={`font-mono text-[0.9375rem] leading-tight tabular-nums ${selected ? 'text-wine' : 'text-ink'}`}>{item.presentCount}/{item.expectedCount}</span>
        <span className={`h-1 w-10 max-w-full overflow-hidden rounded-full ${state.track}`} aria-hidden="true">
          <span className={`block h-full rounded-full transition-[width] motion-reduce:transition-none ${state.dot}`} style={{ width: `${progress}%` }} />
        </span>
      </span>
      {list && item.ownerName && <span className="text-[0.9375rem] break-words text-ink-secondary">{ownerLabel(item)}</span>}
    </button>
  );
}

export function AdminClassroomScreen({ school, refreshToken, onAccessFailure, onChannelsUpdated, onRefreshChannels }: Props) {
  const schoolQuery = `schoolId=${encodeURIComponent(school.id)}`;
  const classEnabled = school.classEnabled !== false;
  const [board, setBoard] = useState<Board | null>(null);
  const [synced, setSynced] = useState(false);
  const [error, setError] = useState('');
  const [shift, setShift] = useState('');
  const [selection, setSelection] = useState('');
  const [view, setView] = useState<'map' | 'list'>('map');
  const [attention, setAttention] = useState(false);
  const [legacyAction, setLegacyAction] = useState<ClassroomSessionAction | null>(null);
  const returnToMonitor = useCallback(() => {
    setLegacyAction(null);
    window.scrollTo({ top: 0, behavior: 'auto' });
  }, []);

  useEffect(() => {
    if (!classEnabled) {
      setBoard(null);
      setSynced(false);
      setLegacyAction(null);
      return;
    }
    if (legacyAction) return;
    const controller = new AbortController();
    let reading = false;
    async function update() {
      if (reading) return;
      reading = true;
      try {
        const data = await request<Board>(`classroom/board?${schoolQuery}&mode=admin`, controller.signal);
        if (controller.signal.aborted) return;
        if (!data.classEnabled) onChannelsUpdated({ gateEnabled: data.gateEnabled, classEnabled: false, version: data.channelsVersion });
        setBoard(data);
        setSynced(true);
        setError('');
      } catch (cause) {
        if (controller.signal.aborted) return;
        const detail = cause as Error & { status?: number };
        if (detail.status === 401 || detail.status === 403) {
          onAccessFailure(detail.status === 401 ? 'expired' : 'forbidden');
          return;
        }
        setSynced(false);
        setError('No se pudo sincronizar el monitor de aulas.');
      } finally {
        reading = false;
      }
    }
    void update();
    const interval = window.setInterval(() => {
      if (document.visibilityState === 'visible') void update();
    }, 20_000);
    return () => {
      window.clearInterval(interval);
      controller.abort();
    };
  }, [schoolQuery, refreshToken, classEnabled, legacyAction, onAccessFailure, onChannelsUpdated]);

  async function saveClassAvailability(enabled: boolean, write: { key: string; version: number }) {
    try {
      const channels = await saveCalendarClassroomChannel(school.id, enabled, write, 'Cambio desde Ajustes de Monitor de aulas');
      onChannelsUpdated(channels);
      return channels.classEnabled;
    } catch (error) {
      const failure = error as { status?: number; retryable?: boolean };
      if (failure.status === 401) onAccessFailure('expired');
      if (failure.status === 409 && !failure.retryable) onRefreshChannels?.();
      throw error;
    }
  }

  const shifts = new Map<string, SectionSession[]>();
  for (const session of board?.sessions ?? []) {
    const key = [session.levelName, session.shiftName].filter(Boolean).join(' · ');
    if (!shifts.has(key)) shifts.set(key, []);
    shifts.get(key)?.push(session);
  }
  const shiftKeys = [...shifts.keys()].sort(naturalOrder);
  const currentShift = shifts.has(shift) ? shift : shiftKeys[0];
  const activeItems = shifts.get(currentShift) ?? [];
  const closedCount = activeItems.filter((item) => item.state === 'CLOSED').length;
  const attentionCount = activeItems.filter((item) => statusFor(item).alert).length;
  const visibleItems = attention ? activeItems.filter((item) => statusFor(item).alert) : activeItems;
  const selected = visibleItems.find((item) => item.sessionId === selection)
    ?? visibleItems.find((item) => item.state === 'OPEN') ?? visibleItems[0];
  const sectionId = selected?.sessionId;

  const columns = [...new Set(['A', 'B', 'C', 'D', ...activeItems.map(sectionLabel)])].sort(naturalOrder);
  const rows = new Map<string, Map<string, SectionSession>>();
  for (const item of visibleItems) {
    const grade = gradeLabel(item);
    if (!rows.has(grade)) rows.set(grade, new Map());
    rows.get(grade)?.set(sectionLabel(item), item);
  }
  const canShowMap = columns.length <= 6 && [...rows.values()].reduce((n, items) => n + items.size, 0) === visibleItems.length;
  const showMap = view === 'map' && canShowMap;
  const schoolDate = board?.schoolDay ? new Date(`${board.schoolDay}T12:00:00-05:00`) : null;
  const date = schoolDate && Number.isFinite(schoolDate.getTime()) ? limaDate.format(schoolDate) : '';
  function openSession(action: ClassroomSessionAction['action']) {
    if (!selected) return;
    setLegacyAction({ action, sessionId: selected.sessionId });
    window.scrollTo({ top: 0, behavior: 'auto' });
  }

  if (classEnabled && legacyAction) return (
    <div className="mx-auto w-full max-w-[1360px] space-y-4 pb-12">
      <button type="button" className={quietAction} onClick={returnToMonitor}>
        <ArrowLeft size={17} aria-hidden="true" /> Volver al monitor de aulas
      </button>
      <WorkspaceModuleHost moduleKey="classroom" role="ADMIN" school={school} refreshToken={refreshToken}
        classroomAction={legacyAction} onReturnToClassroomMonitor={returnToMonitor}
        onAccessFailure={onAccessFailure} onChannelsUpdated={onChannelsUpdated} />
    </div>
  );

  const state = selected ? statusFor(selected) : null;
  const teacher = selected ? ownerLabel(selected) : '';
  const initials = teacher.split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]).join('').toUpperCase();
  const expected = selected?.expectedCount ?? 0;
  const present = selected?.presentCount ?? 0;
  const remaining = selected?.state === 'CLOSED' ? selected.notRegisteredCount : Math.max(0, expected - present - (selected?.exemptCount ?? 0));
  const marks = Math.min(40, expected);
  const activeMarks = expected ? Math.min(marks, Math.round(marks * present / expected)) : 0;

  return (
    <div className="mx-auto w-full max-w-[1360px] space-y-5 pb-12 pt-1">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-serif text-[2rem] font-semibold leading-tight tracking-[-0.03em] text-ink sm:text-[2.125rem]">Monitor de aulas</h1>
          {date && <p className="mt-1 text-sm text-ink-secondary first-letter:uppercase">{date}</p>}
        </div>
        {classEnabled && board && <div className="glass-control flex shrink-0 items-center gap-2.5 rounded-xl px-3 py-2.5 text-sm" title="Última sincronización">
          <span className={`size-1.5 rounded-full ${synced ? 'bg-[#2b7d56]' : 'bg-[#bd711e]'}`} aria-hidden="true" />
          <span className={synced ? 'font-semibold text-[#226141]' : 'font-semibold text-[#824712]'}>{synced ? 'En vivo' : 'Sin sincronizar'}</span>
          <span className="border-l border-hairline pl-2.5 font-mono text-[0.9375rem] tabular-nums text-ink">{timeLabel(board.serverNow, true)}</span>
        </div>}
      </header>

      <div className="precision-surface relative z-10 flex min-w-0 flex-wrap items-center gap-x-4 gap-y-3 rounded-[18px] px-3.5 py-3 sm:px-4">
        {classEnabled && shiftKeys.length > 0 && <div role="group" aria-label="Turno escolar" className="flex max-w-full flex-wrap gap-1 rounded-xl border border-hairline bg-subtle p-1">
          {shiftKeys.map((key) => <button type="button" key={key} aria-pressed={key === currentShift} onClick={() => { setShift(key); setSelection(''); }}
            className={`min-h-11 rounded-lg px-3 text-[0.8125rem] font-semibold focus-visible:outline-2 focus-visible:outline-wine lg:min-h-8 ${key === currentShift ? 'bg-white text-wine shadow-sm' : 'text-ink-secondary hover:bg-white/70 hover:text-wine'}`}>{key}</button>)}
        </div>}
        {classEnabled && <dl className="flex items-center gap-4 sm:border-l sm:border-hairline sm:pl-4">
          <div><dt className="text-xs font-medium text-ink-secondary">Listas cerradas</dt><dd className="font-mono text-base tabular-nums text-[#226141]">{closedCount} de {activeItems.length}</dd></div>
          <div className="h-1.5 w-20 overflow-hidden rounded-full bg-[#dfefe5] sm:w-24" aria-hidden="true">
            <span className="block h-full rounded-full bg-[#2b7d56] transition-[width] motion-reduce:transition-none" style={{ width: `${activeItems.length ? 100 * closedCount / activeItems.length : 0}%` }} />
          </div>
        </dl>}
        {!classEnabled && <p role="status" className="text-sm text-ink-secondary">Asistencia en aula desactivada</p>}
        <div className="relative ml-auto flex max-w-full flex-wrap items-center gap-2">
          {classEnabled && <button type="button" aria-pressed={attention} onClick={() => setAttention(!attention)}
            className={`${actionStyle} border-[#edd0ac] text-[#824712] hover:border-[#c98942] ${attention ? 'bg-[#f8dfbd]' : 'bg-[#fff3e3]'}`}>
            <CircleAlert size={17} aria-hidden="true" /> Requieren atención <span className="rounded-full bg-[#f2ddc5] px-1.5 font-mono text-xs tabular-nums">{attentionCount}</span>
          </button>}
          <SettingsDialog title="Ajustes de Aula" description="Configura la disponibilidad de la asistencia en aula."
            label="Asistencia en aula" hint="Habilita las listas y consultas de Aula. El historial se conserva."
            enabled={classEnabled} version={school.channelsVersion ?? board?.channelsVersion ?? 1}
            disabled={school.channelsVersion === undefined && !board} triggerClassName={quietAction}
            confirmation={enabled => `La asistencia en aula está ${enabled ? 'activada' : 'desactivada'}.`}
            onSave={saveClassAvailability} />
        </div>
      </div>

      {classEnabled && error && <p role="alert" className="rounded-xl border border-[#edd0ac] bg-[#fff3e3] px-4 py-3 text-sm text-[#824712]">{error}</p>}

      {classEnabled && <div className="grid grid-cols-1 items-stretch gap-5 lg:grid-cols-12">
        <section className={`${panelStyle} lg:col-span-8`} aria-labelledby="aula-map-title">
          <div className="flex flex-wrap items-start justify-between gap-3 px-4 pt-4 pb-3 sm:px-5">
            <div><h2 id="aula-map-title" className="font-serif text-[1.375rem] font-semibold text-ink">Secciones del turno</h2><p className="text-xs text-ink-secondary">Avance de la lista por grado y sección</p></div>
            {canShowMap && <div role="group" aria-label="Vista de secciones" className="hidden rounded-lg border border-hairline bg-subtle p-1 sm:flex">
              {([{ value: 'map', label: 'Mapa', Icon: LayoutGrid }, { value: 'list', label: 'Lista', Icon: List }] as const).map(({ value, label, Icon }) =>
                <button key={value} type="button" aria-pressed={view === value} onClick={() => setView(value)} className={`inline-flex min-h-8 items-center gap-1.5 rounded-md px-2.5 text-xs font-semibold focus-visible:outline-2 focus-visible:outline-wine ${view === value ? 'bg-white text-wine shadow-sm' : 'text-ink-secondary hover:text-wine'}`}><Icon size={15} aria-hidden="true" />{label}</button>)}
            </div>}
          </div>

          {!board && !error ? <LoadingCaption label="Cargando secciones…" className="mx-4 my-2 p-5 sm:mx-5" /> : !visibleItems.length ? <p className="mx-4 my-2 rounded-xl border border-dashed border-hairline p-5 text-sm text-ink-secondary sm:mx-5" role="status">
            {!board ? 'No hay datos del monitor disponibles.' : attention ? 'Ninguna sección requiere atención en este turno.' : !board.calendarInfo.isSchoolDay ? 'Hoy no hay clases programadas.' : 'Aún no hay listas para este turno.'}
          </p> : <>
            {showMap && <div className="mx-4 hidden overflow-hidden rounded-xl border border-hairline sm:mx-5 sm:block">
              <table className="w-full table-fixed border-collapse text-left text-xs">
                <thead className="bg-subtle text-ink"><tr><th scope="col" className="w-[17%] border-r border-hairline px-2 py-2.5 sm:px-3">Grado</th>
                  {columns.map((letter) => <th scope="col" key={letter} className="border-r border-hairline px-1 py-2.5 text-center break-words last:border-r-0">Sección {letter}</th>)}
                </tr></thead>
                <tbody>{[...rows.keys()].sort(naturalOrder).map((grade) => <tr key={grade} className="border-t border-hairline">
                  <th scope="row" className="border-r border-hairline bg-subtle/35 px-2 py-2 text-sm font-semibold break-words text-ink sm:px-3">{grade}</th>
                  {columns.map((column) => {
                    const item = rows.get(grade)?.get(column);
                    return <td key={column} className="border-r border-hairline p-1 align-middle last:border-r-0">
                      {item ? <SectionButton item={item} selected={item.sessionId === sectionId} onSelect={() => setSelection(item.sessionId)} /> : <span className="block px-2 text-center text-ink-muted" aria-label="Sin lista">—</span>}
                    </td>;
                  })}
                </tr>)}</tbody>
              </table>
            </div>}
            <ul className={`mx-4 divide-y divide-hairline rounded-xl border border-hairline sm:mx-5 ${showMap ? 'sm:hidden' : ''}`}>
              {visibleItems.map((item) => <li key={item.sessionId} className="p-1"><SectionButton item={item} list selected={item.sessionId === sectionId} onSelect={() => setSelection(item.sessionId)} /></li>)}
            </ul>
          </>}
          <footer className="mt-auto flex flex-wrap items-center justify-between gap-2 px-4 py-4 text-xs text-ink-secondary sm:px-5">
            <ul className="flex flex-wrap gap-x-3 gap-y-1" aria-label="Estados de listas">
              {Object.values(states).map((item) => <li key={item.label} className="flex items-center gap-1.5"><span className={`size-1.5 rounded-full ${item.dot}`} aria-hidden="true" />{item.label}</li>)}
            </ul>
            {visibleItems.length > 0 && <span className="tabular-nums">{rows.size} {rows.size === 1 ? 'grado' : 'grados'} · {visibleItems.length} {visibleItems.length === 1 ? 'sección' : 'secciones'}</span>}
          </footer>
        </section>

        <section className={`${panelStyle} min-h-[355px] lg:col-span-4`} aria-label="Detalle de la sección">
          {selected && state ? <>
            <div className="flex flex-wrap items-start justify-between gap-2 px-4 pt-4 pb-4 sm:px-5">
              <div className="min-w-0"><h2 className="font-serif text-[1.625rem] font-semibold leading-tight break-words text-ink">{gradeLabel(selected)} · {sectionLabel(selected)}</h2><p className="mt-1 text-sm text-ink-secondary">{currentShift}</p></div>
              <span className={`inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-xs font-semibold ${state.text} ${state.track}`}><span className={`size-1.5 rounded-full ${state.dot}`} aria-hidden="true" />{state.label}</span>
            </div>
            <div className="mx-4 border-y border-hairline py-4 sm:mx-5">
              <p className="text-sm font-medium text-ink">Avance de la lista</p>
              <div className="mt-1 flex flex-wrap items-baseline justify-between gap-2">
                <p className="text-sm text-ink-secondary"><strong className="mr-2 font-mono text-4xl font-semibold tracking-tight tabular-nums text-ink">{present}</strong>de <span className="font-mono tabular-nums">{expected}</span></p>
                <p className="text-xs font-semibold tabular-nums text-ink-secondary">{remaining} {selected.state === 'CLOSED' ? 'sin registrar' : 'pendientes'}</p>
              </div>
              {marks > 0 && <div className="mt-4 flex gap-1" aria-hidden="true">
                {Array.from({ length: marks }, (_, i) => <span key={i} className={`h-4 min-w-0 flex-1 rounded-xs ${i < activeMarks ? (selected.state === 'CLOSED' ? states.closed.dot : states.open.dot) : 'bg-[#e8dfd8]'}`} />)}
              </div>}
            </div>
            <div className="mx-4 flex min-w-0 items-center gap-3 border-b border-hairline py-4 sm:mx-5">
              <span aria-hidden="true" className="grid size-12 shrink-0 place-items-center rounded-full border border-wine/15 bg-wine-soft text-sm font-semibold text-wine">{initials || <UserRound size={19} />}</span>
              <div className="min-w-0"><p className="text-xs text-ink-secondary">Docente responsable</p><p className="text-base font-semibold break-words text-ink">{teacher || 'Sin responsable'}</p></div>
            </div>
            <dl className="mx-4 divide-y divide-hairline sm:mx-5">
              <div className="flex items-center justify-between gap-2 py-3"><dt className="flex min-w-0 items-center gap-2 text-sm font-medium text-ink"><Clock3 size={16} className="shrink-0 text-wine" aria-hidden="true" />Inicio de la lista</dt><dd className="shrink-0 font-mono text-base tabular-nums text-ink">{timeLabel(selected.openedAt)}</dd></div>
              {selected.closedAt && <div className="flex items-center justify-between gap-2 py-3"><dt className="flex min-w-0 items-center gap-2 text-sm font-medium text-ink"><Check size={16} className="shrink-0 text-[#226141]" aria-hidden="true" />Cierre de la lista</dt><dd className="shrink-0 font-mono text-base tabular-nums text-ink">{timeLabel(selected.closedAt)}</dd></div>}
            </dl>
            <div className="mt-auto space-y-2 px-4 pt-4 pb-5 sm:px-5">
              {(selected.state === 'OPEN' || selected.state === 'CLOSED') && <button type="button" onClick={() => openSession('admin-inspect')} className={`${actionStyle} w-full justify-start border-wine-deep bg-wine-deep text-white hover:bg-wine-hover`}><ClipboardList size={17} aria-hidden="true" /> Ver lista <ChevronRight size={17} className="ml-auto" aria-hidden="true" /></button>}
              {board?.classEnabled && (!selected.windowEndsAt || Date.parse(board.serverNow) < Date.parse(selected.windowEndsAt)) && (selected.canStart || selected.state === 'OPEN' || selected.state === 'CLOSED') && <button type="button" className={`${quietAction} w-full`} onClick={() => openSession(selected.canStart ? 'ask-start' : selected.state === 'OPEN' ? 'admin-takeover' : 'admin-reopen')}>
                {selected.canStart ? 'Abrir de emergencia' : selected.state === 'OPEN' ? 'Gestionar responsable' : 'Reabrir lista'}
              </button>}
            </div>
          </> : <div className="p-5"><h2 className="font-serif text-xl font-semibold text-ink">Detalle de la sección</h2><p className="mt-2 text-sm text-ink-secondary">Elegí una sección para ver su lista.</p></div>}
        </section>
      </div>}
    </div>
  );
}
