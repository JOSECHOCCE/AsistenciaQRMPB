'use client';

import Image from 'next/image';
import { Check, Clock3, Download, LayoutGrid, Search, UserRound, X } from 'lucide-react';
import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react';
import type { ReportExportFormat } from '@/server/contracts/dtos/report';
import {
  REPORT_XLSX_MIME, REPORT_ZIP_MIME,
  type ReportChannel, type ReportExportOptions, type ReportExportPreview, type ReportPeriodPreset,
} from '@/server/contracts/dtos/school_reports';
import { searchStudentsQuick, type StudentSearchHit } from '@/ui/lib/workspace-api';
import { sectionLabel } from './ReportViews';

type AccessFailure = (status: 'expired' | 'forbidden') => void;
type Format = Exclude<ReportExportFormat, 'CSV'> | 'ZIP';
type Scope = 'school' | 'shift' | 'section' | 'student';
type Context = 'GATE' | 'CLASSROOM' | 'BOTH';
type Period = ReportPeriodPreset | 'CUSTOM';
type Draft = {
  scope: Scope;
  format: Format;
  context: Context;
  preset: Period;
  referenceDay: string;
  yearId: string;
  includeNominal: boolean;
  from: string;
  to: string;
  shiftId: string;
  gradeId: string;
  sectionId: string;
  student: StudentSearchHit | null;
};
const allSections = 'all-sections';
const periodOptions = [
  ['DAY', 'Día'], ['WEEK', 'Semana'], ['MONTH', 'Mes'], ['YEAR', 'Año lectivo'], ['CUSTOM', 'Rango personalizado'],
] as const;
const controls = [
  ['GATE', 'Puerta'], ['CLASSROOM', 'Aula'], ['BOTH', 'Puerta y Aula'],
] as const;

const scopes = [
  { id: 'school', label: 'Todo el colegio', icon: <Image src="/workspace/report-export/school.svg" alt="" width={20} height={20} /> },
  { id: 'shift', label: 'Turno', icon: <Clock3 size={20} strokeWidth={1.75} aria-hidden="true" /> },
  { id: 'section', label: 'Grado o sección', icon: <LayoutGrid size={20} strokeWidth={1.75} aria-hidden="true" /> },
  { id: 'student', label: 'Estudiante', icon: <UserRound size={20} strokeWidth={1.75} aria-hidden="true" /> },
] as const;
const formats = [
  { id: 'PDF', label: 'PDF', hint: 'Para imprimir', icon: 'document.svg' },
  { id: 'XLSX', label: 'Excel (.xlsx)', hint: 'Para trabajar los datos', icon: 'table.svg' },
  { id: 'ZIP', label: 'Fichas individuales (ZIP)', hint: 'Un PDF por estudiante de la sección', icon: 'document.svg' },
] as const;
const mime: Record<Format, string> = { PDF: 'application/pdf', XLSX: REPORT_XLSX_MIME, ZIP: REPORT_ZIP_MIME };
const focus = 'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-wine';
const field = 'min-h-11 w-full min-w-0 rounded-lg border border-hairline bg-surface px-3 text-[15px] text-ink transition-colors hover:border-wine/45 focus:border-wine focus:outline-none focus:ring-2 focus:ring-wine/20 disabled:opacity-55';
const button = 'inline-flex min-h-11 items-center justify-center gap-2 rounded-[9px] px-4 text-sm font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-55 ' + focus;
const primary = button + ' bg-wine text-white hover:bg-wine-hover';
const label = 'block space-y-1.5 text-[13px] font-semibold text-ink-secondary';
const dates = new Intl.DateTimeFormat('es-PE', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' });

function periodLabel(from: string, to: string) {
  if (!from || !to || from > to) return 'Selecciona un período';
  const start = new Date(from + 'T00:00:00Z');
  const end = new Date(to + 'T00:00:00Z');
  if (!Number.isFinite(start.getTime()) || !Number.isFinite(end.getTime())) return 'Selecciona un período';
  return from === to ? dates.format(start) : dates.formatRange(start, end);
}

function periodDates(draft: Draft, today: string, academicYear?: ReportExportOptions['academicYears'][number]) {
  if (draft.preset === 'CUSTOM') return { from: draft.from, to: draft.to };
  if (draft.preset === 'YEAR') return academicYear ? {
    from: academicYear.startDate, to: academicYear.endDate < today ? academicYear.endDate : today,
  } : { from: '', to: '' };
  const start = new Date(draft.referenceDay + 'T00:00:00Z');
  if (!Number.isFinite(start.getTime())) return { from: '', to: '' };
  const end = new Date(start);
  if (draft.preset === 'WEEK') {
    start.setUTCDate(start.getUTCDate() - (start.getUTCDay() + 6) % 7);
    end.setTime(start.getTime());
    end.setUTCDate(end.getUTCDate() + 6);
  }
  if (draft.preset === 'MONTH') {
    start.setUTCDate(1);
    end.setUTCMonth(end.getUTCMonth() + 1, 0);
  }
  const last = end.toISOString().slice(0, 10);
  return { from: start.toISOString().slice(0, 10), to: last < today ? last : today };
}

function studentName(student: StudentSearchHit) {
  return student.givenNames + ' ' + student.familyNames;
}

function exportUrl(path: string, schoolId: string, query: Record<string, string> = {}) {
  return '/api/v1/exports' + path + '?' + new URLSearchParams({ schoolId, ...query });
}

function createExportKey() {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-');
}

async function request(url: string, signal: AbortSignal, onAccessFailure: AccessFailure, body?: string, key?: string) {
  const response = await fetch(url, {
    credentials: 'same-origin', cache: 'no-store', signal,
    ...(body ? {
      method: 'POST', body,
      headers: { 'Content-Type': 'application/json', ...(key ? { 'Idempotency-Key': key } : {}) },
    } : {}),
  });
  if (response.ok) return response;
  if (!signal.aborted && (response.status === 401 || response.status === 403)) {
    onAccessFailure(response.status === 401 ? 'expired' : 'forbidden');
  }
  const failure = await response.json().catch(() => null) as { error?: { message?: string } } | null;
  throw new Error(failure?.error?.message || 'No se pudo completar la consulta. Intenta de nuevo.');
}

function useExportQuery<T>(url: string | null, body: string | undefined, onAccessFailure: AccessFailure) {
  const key = url ? url + (body ?? '') : null;
  const [result, setResult] = useState<{ key: string; data?: T; error?: string } | null>(null);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    if (!url || !key) return;
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      try {
        const response = await request(url, controller.signal, onAccessFailure, body);
        const data: T = await response.json();
        if (!controller.signal.aborted) setResult({ key, data });
      } catch (cause) {
        if (!controller.signal.aborted) setResult({ key, error: cause instanceof Error ? cause.message : 'Consulta no disponible.' });
      }
    }, body ? 230 : 0);
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [url, key, body, onAccessFailure, retry]);
  const current = key && result?.key === key ? result : null;
  return { data: current?.data, error: current?.error, loading: !!key && !current,
    retry: () => { setResult(null); setRetry((attempt) => attempt + 1); } };
}

function OptionField({ title, value, onChange, disabled, children }: {
  title: string; value: string; onChange: (value: string) => void; disabled?: boolean; children: ReactNode;
}) {
  return <label className={label}>{title}
    <span className="relative block">
      <select className={field} disabled={disabled} value={value}
        onChange={(event) => onChange(event.target.value)}>{children}</select>
    </span>
  </label>;
}

interface ReportExportDialogProps {
  schoolId: string;
  schoolName: string;
  today: string;
  schoolDay: string;
  channel?: ReportChannel;
  gateEnabled: boolean;
  classEnabled: boolean;
  currentShiftId?: string;
  currentSectionId?: string;
  disabled: boolean;
  onAccessFailure: AccessFailure;
}

export function ReportExportDialog({
  schoolId, schoolName, today, schoolDay, channel, gateEnabled, classEnabled,
  currentShiftId, currentSectionId, disabled, onAccessFailure,
}: ReportExportDialogProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const id = useId();
  const inFlight = useRef<AbortController | null>(null);
  const pending = useRef<{ body: string; key: string; receipt?: { exportId: string; fileName: string } } | null>(null);
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<Draft>({
    scope: 'school', format: 'PDF', from: '', to: '', shiftId: '', gradeId: '', sectionId: '', student: null,
    context: 'GATE', preset: 'DAY', referenceDay: '', yearId: '', includeNominal: false,
  });
  const [nameQuery, setNameQuery] = useState('');
  const [hits, setHits] = useState<{ query: string; items: StudentSearchHit[]; failed?: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState('');
  const [printUrl, setPrintUrl] = useState<string | null>(null);

  useEffect(() => {
    if (open && dialog.current && !dialog.current.open) dialog.current.showModal();
  }, [open]);
  useEffect(() => () => inFlight.current?.abort(), []);
  useEffect(() => () => { if (printUrl) URL.revokeObjectURL(printUrl); }, [printUrl]);

  const { context, preset, scope, format, student } = draft;
  const availableControls = controls.filter(([value]) => value === 'BOTH'
    ? gateEnabled && classEnabled : value === 'GATE' ? gateEnabled : classEnabled);
  const validControl = availableControls.some(([value]) => value === context);
  const years = useExportQuery<ReportExportOptions>(
    open && preset === 'YEAR' && today && validControl
      ? exportUrl('/options', schoolId, { from: today, to: today, context }) : null,
    undefined, onAccessFailure,
  );
  const academicYears = years.data?.academicYears ?? [];
  const selectedYear = draft.yearId ? academicYears.find((year) => year.id === draft.yearId)
    : academicYears.find((year) => year.startDate <= schoolDay && year.endDate >= schoolDay) ?? academicYears[0];
  const { from, to } = periodDates(draft, today, selectedYear);
  const validPeriod = !!from && !!to && from <= to && to <= today && Date.parse(to) - Date.parse(from) <= 366 * 86400000;
  const catalog = useExportQuery<ReportExportOptions>(
    open && validPeriod && validControl ? exportUrl('/options', schoolId, { from, to, context }) : null,
    undefined, onAccessFailure,
  );
  const sections = catalog.data?.sections ?? [];
  const initialSection = sections.find((section) => section.id === draft.sectionId);
  const shiftId = draft.shiftId || initialSection?.shiftId || '';
  const gradeId = draft.gradeId || initialSection?.gradeId || '';
  const shifts = [...new Map(sections.map((section) => [section.shiftId, section])).values()];
  const selectedShift = shifts.find((item) => item.shiftId === shiftId);
  const atShift = sections.filter((section) => section.shiftId === shiftId);
  const grades = [...new Map(atShift.map((section) => [section.gradeId, section.gradeName])).entries()];
  const atGrade = atShift.filter((section) => section.gradeId === gradeId);
  const selectedSection = atGrade.find((section) => section.id === draft.sectionId);
  const fullGrade = !!selectedShift && draft.sectionId === allSections && atGrade.length > 0;
  const acceptsZip = scope === 'section' && !!selectedSection;
  const acceptsNominal = (scope === 'school' || scope === 'shift') && format === 'PDF';
  const duplicateSectionNames = new Set(atGrade.filter((section, index) =>
    atGrade.findIndex((option) => option.sectionName === section.sectionName) !== index).map((section) => section.sectionName));
  const validScope = scope === 'school' || (scope === 'shift' && selectedShift) || (scope === 'section' && (selectedSection || fullGrade)) ||
    (scope === 'student' && student);
  const body = validControl && validPeriod && validScope && (format !== 'ZIP' || acceptsZip) ? JSON.stringify({
    from, to, context, format,
    ...(preset !== 'CUSTOM' ? { periodPreset: preset } : {}),
    ...(acceptsNominal && draft.includeNominal ? { includeNominal: true } : {}),
    ...(scope === 'shift' && selectedShift ? { shiftId: selectedShift.shiftId } : {}),
    ...(scope === 'section' && selectedSection ? { sectionId: selectedSection.id } : {}),
    ...(scope === 'section' && fullGrade ? { gradeId, shiftId } : {}),
    ...(scope === 'student' && student ? { studentId: student.id } : {}),
  }) : undefined;
  const preview = useExportQuery<ReportExportPreview>(
    open && body ? exportUrl('/preview', schoolId) : null, body, onAccessFailure,
  );

  const studentQuery = nameQuery.trim();
  const needsStudentSearch = open && scope === 'student' && !student && studentQuery.length >= 2;
  useEffect(() => {
    if (!needsStudentSearch) return;
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      try {
        const items = await searchStudentsQuick(schoolId, studentQuery, controller.signal);
        if (!controller.signal.aborted) setHits({ query: studentQuery, items });
      } catch {
        if (!controller.signal.aborted) setHits({ query: studentQuery, items: [], failed: true });
      }
    }, 230);
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [needsStudentSearch, schoolId, studentQuery]);

  function update(next: Partial<Draft>) {
    setDraft((current) => {
      const merged = { ...current, ...next };
      if (merged.format === 'ZIP' && (merged.scope !== 'section' || !merged.sectionId || merged.sectionId === allSections)) {
        merged.format = 'PDF';
      }
      return merged;
    });
    setPrintUrl(null);
    setReady(false);
    setError('');
  }

  function start() {
    setDraft({
      scope: currentSectionId ? 'section' : currentShiftId ? 'shift' : 'school',
      format: 'PDF', from: schoolDay, to: schoolDay, shiftId: currentShiftId ?? '',
      gradeId: '', sectionId: currentSectionId ?? '', student: null,
      context: channel === 'CLASS' ? 'CLASSROOM' : 'GATE',
      preset: 'DAY', referenceDay: schoolDay, yearId: '', includeNominal: false,
    });
    setNameQuery('');
    setHits(null);
    pending.current = null;
    setReady(false);
    setPrintUrl(null);
    setError('');
    setOpen(true);
  }

  async function download(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!body || inFlight.current) return;
    const controller = new AbortController();
    inFlight.current = controller;
    const operation = pending.current?.body === body ? pending.current : { body, key: createExportKey() };
    pending.current = operation;
    setBusy(true);
    setReady(false);
    setError('');
    try {
      if (!operation.receipt) {
        const response = await request(exportUrl('', schoolId), controller.signal, onAccessFailure, body, operation.key);
        const receipt = await response.json() as { exportId?: string; fileName?: string; format?: string };
        if (receipt.format !== format || !receipt.exportId || !receipt.fileName || !/^[\w.-]+$/.test(receipt.fileName)) {
          throw new Error('El servidor no confirmó el archivo.');
        }
        operation.receipt = { exportId: receipt.exportId, fileName: receipt.fileName };
      }
      const file = await request(exportUrl('/' + encodeURIComponent(operation.receipt.exportId) + '/file', schoolId),
        controller.signal, onAccessFailure);
      const blob = await file.blob();
      if (controller.signal.aborted) return;
      if (!blob.size || blob.type !== mime[format]) {
        throw new Error('No se recibió el archivo en el formato elegido.');
      }
      const objectUrl = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = objectUrl;
      link.download = operation.receipt.fileName;
      document.body.appendChild(link);
      link.click();
      link.remove();
      if (format === 'PDF') setPrintUrl(objectUrl);
      else window.setTimeout(() => URL.revokeObjectURL(objectUrl), 10000);
      setReady(true);
    } catch (cause) {
      if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : 'No se pudo descargar el reporte.');
    } finally {
      inFlight.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  const scopeLabel = scopes.find((entry) => entry.id === scope)!.label;
  const ownLabel = scope === 'student' && student ? studentName(student)
    : scope === 'section' && selectedSection ? sectionLabel(selectedSection)
      : scope === 'section' && fullGrade ? (grades.find(([grade]) => grade === gradeId)?.[1] ?? 'Grado') + ' · Todas las secciones'
      : scope === 'shift' && selectedShift ? selectedShift.levelName + ' · ' + selectedShift.shiftName : scopeLabel;
  const period = periodLabel(from, to);
  const results = hits?.query === studentQuery ? hits : null;
  const empty = format === 'ZIP' ? preview.data?.students === 0 : preview.data?.records === 0 && preview.data.untakenLists === 0;
  const formatName = format === 'PDF' ? 'PDF' : format === 'ZIP' ? 'ZIP' : 'Excel';
  const channelName = controls.find(([value]) => value === context)?.[1] ?? 'Asistencia';

  return <>
    <button type="button" onClick={start} disabled={disabled || !channel || !schoolDay}
      aria-haspopup="dialog" aria-controls={id} className={primary}>
      <Download size={17} aria-hidden="true" /> Exportar
    </button>
    <dialog ref={dialog} id={id} aria-labelledby={id + '-title'} aria-describedby={id + '-channel'}
      onClose={() => { setOpen(false); setPrintUrl(null); }} onCancel={(event) => { if (inFlight.current) event.preventDefault(); }}
      onKeyDown={(event) => event.stopPropagation()}
      className="fixed inset-0 m-auto h-fit max-h-[calc(100dvh_-_1.5rem)] w-[calc(100%_-_1.5rem)] max-w-[1136px] overflow-auto overscroll-contain rounded-[18px] border border-hairline bg-surface p-0 text-ink shadow-[0_24px_64px_-12px_rgba(49,22,28,0.34)] backdrop:bg-[#302426]/50 sm:max-h-[calc(100dvh_-_3rem)] sm:w-[calc(100%_-_3rem)]">
      {open && <form onSubmit={download} aria-busy={busy}>
        <header className="flex items-center justify-between gap-3 border-b border-hairline px-5 py-4 sm:px-8 sm:py-5">
          <div className="min-w-0">
            <h2 id={id + '-title'} className="font-serif text-[28px] leading-tight font-semibold tracking-[-0.023em] sm:text-[34px]">Exportar reporte</h2>
            <p id={id + '-channel'} className="mt-1 text-[14px] text-ink-secondary">{channelName}</p>
          </div>
          <button type="button" aria-label="Cerrar exportación" onClick={() => dialog.current?.close()} disabled={busy}
            className={'grid size-11 shrink-0 place-items-center rounded-[9px] bg-tint text-ink-secondary hover:bg-wine-soft hover:text-wine disabled:opacity-55 ' + focus}>
            <X size={20} strokeWidth={1.75} aria-hidden="true" />
          </button>
        </header>

        <div className="grid min-w-0 lg:min-h-[34rem] lg:grid-cols-[13.875rem_minmax(0,1fr)_minmax(16.5rem,30%)]">
          <nav aria-label="Alcance de la exportación" className="border-b border-hairline bg-tint px-4 py-4 lg:border-r lg:border-b-0 lg:py-5">
            <p className="mb-3 px-1 text-[14px] font-semibold text-ink-secondary">Alcance</p>
            <div className="grid grid-cols-2 gap-2 lg:grid-cols-1">
              {scopes.map((item) => <button key={item.id} type="button" aria-pressed={scope === item.id} disabled={busy}
                onClick={() => update({ scope: item.id })}
                className={'flex min-h-[50px] min-w-0 items-center gap-2 rounded-[9px] border border-transparent px-2.5 py-1.5 text-left text-[14px] font-semibold transition-colors hover:bg-wine-soft/65 aria-pressed:border-wine/55 aria-pressed:bg-wine-soft disabled:opacity-55 ' + focus}>
                <span className="shrink-0 text-wine">{item.icon}</span><span className="min-w-0 grow wrap-break-word">{item.label}</span>
                {scope === item.id && <Check className="shrink-0 text-wine" size={15} aria-hidden="true" />}
              </button>)}
            </div>
          </nav>

          <fieldset disabled={busy} className="min-w-0 space-y-5 px-5 py-5 sm:px-7 sm:py-6">
            <legend className="sr-only">Filtros y formato</legend>
            <div className="min-w-0">
              <h3 className="font-serif text-[26px] leading-snug font-semibold tracking-[-0.014em]">{scopeLabel}</h3>
              {scope === 'school' && sections.length > 0 && <p className="mt-1 text-[15px] text-ink-secondary">
                {shifts.length} {shifts.length === 1 ? 'turno' : 'turnos'} · {sections.length} {sections.length === 1 ? 'sección' : 'secciones'}
              </p>}
            </div>
            {(scope === 'shift' || scope === 'section') && <div className="space-y-3">
              <OptionField title="Turno" value={selectedShift?.shiftId ?? ''} disabled={!catalog.data || !shifts.length}
                onChange={(value) => update({ shiftId: value, gradeId: '', sectionId: '' })}>
                <option value="">{catalog.loading ? 'Consultando turnos…' : 'Selecciona un turno'}</option>
                {shifts.map((item) => <option key={item.shiftId} value={item.shiftId}>{item.levelName} · {item.shiftName}</option>)}
              </OptionField>
              {scope === 'section' && <div className="grid min-w-0 gap-3 sm:grid-cols-2">
                <OptionField title="Grado" value={grades.some(([key]) => key === gradeId) ? gradeId : ''} disabled={!selectedShift}
                  onChange={(value) => update({ gradeId: value, sectionId: '' })}>
                  <option value="">Selecciona un grado</option>
                  {grades.map(([key, name]) => <option key={key} value={key}>{name}</option>)}
                </OptionField>
                <OptionField title="Sección" value={fullGrade ? allSections : selectedSection?.id ?? ''} disabled={!atGrade.length}
                  onChange={(value) => update({ sectionId: value })}>
                  <option value="">Selecciona el alcance</option>
                  <option value={allSections}>Todas las secciones del grado</option>
                  {atGrade.map((item) => <option key={item.id} value={item.id}>
                    {sectionLabel(item).split(' · ').at(-1)}{duplicateSectionNames.has(item.sectionName) ? ' · ' + item.academicYear : ''}
                  </option>)}
                </OptionField>
              </div>}
              {catalog.error && <p role="alert" className="text-[13px] text-[#8b361e]">
                {catalog.error} <button type="button" onClick={catalog.retry} className={'underline ' + focus}>Reintentar</button>
              </p>}
            </div>}
            {scope === 'student' && <div className="space-y-2">
              <label className={label}>Nombre o código
                <span className="relative block">
                  <Search size={18} aria-hidden="true" className="pointer-events-none absolute top-3.5 left-3 text-wine" />
                  <input type="search" value={nameQuery} maxLength={100} placeholder="Busca un estudiante"
                    className={field + ' pl-10'} onChange={(event) => { setNameQuery(event.target.value); update({ student: null }); }} />
                </span>
              </label>
              {student ? <div className="flex min-h-[54px] min-w-0 items-center gap-3 rounded-[9px] border border-wine/40 bg-wine-soft px-3 py-2">
                <UserRound size={18} aria-hidden="true" className="shrink-0 text-wine" />
                <div className="min-w-0 grow">
                  <p className="wrap-break-word text-sm font-semibold">{studentName(student)}</p>
                  <p className="wrap-break-word text-[13px] text-ink-secondary">{student.code}</p>
                </div>
                <Check size={18} aria-hidden="true" className="shrink-0 text-wine" />
              </div> : needsStudentSearch && <div aria-live="polite" className="overflow-hidden rounded-[9px] border border-hairline">
                {!results ? <p className="px-3 py-2 text-sm text-ink-secondary">Buscando…</p>
                  : results.failed ? <p className="px-3 py-2 text-sm text-[#8b361e]">No se pudo buscar. Cambia el término para reintentar.</p>
                    : results.items.length ? <ul aria-label="Estudiantes encontrados">
                      {results.items.map((hit) => <li key={hit.id}>
                        <button type="button" onClick={() => { setNameQuery(studentName(hit)); update({ student: hit }); }}
                          className={'flex min-h-11 w-full flex-wrap items-center justify-between gap-x-3 border-b border-hairline px-3 py-1.5 text-left text-sm hover:bg-wine-soft ' + focus}>
                          <span className="font-medium">{studentName(hit)}</span><span className="text-[13px] text-ink-secondary">{hit.code}</span>
                        </button>
                      </li>)}
                    </ul> : <p className="px-3 py-2 text-sm text-ink-secondary">Sin resultados.</p>}
              </div>}
            </div>}

            <div className="space-y-2">
              <div className="grid min-w-0 gap-3 sm:grid-cols-2">
                <OptionField title="Control" value={context} onChange={(value) => update({ context: value as Context })}>
                  {availableControls.map(([value, title]) => <option key={value} value={value}>{title}</option>)}
                </OptionField>
                <OptionField title="Período" value={preset} onChange={(value) =>
                  update({ preset: value as Period, ...(value === 'CUSTOM' ? { from, to } : {}) })}>
                  {periodOptions.map(([value, title]) => <option key={value} value={value}>{title}</option>)}
                </OptionField>
              </div>
              {preset === 'YEAR' ? <>
                <OptionField title="Año lectivo" value={selectedYear?.id ?? ''} disabled={!academicYears.length}
                  onChange={(value) => update({ yearId: value })}>
                  {!academicYears.length && <option value="">{years.loading ? 'Consultando años…' : 'Sin años lectivos disponibles'}</option>}
                  {academicYears.map((year) => <option key={year.id} value={year.id}>{year.name}</option>)}
                </OptionField>
                {years.error && <p role="alert" className="text-sm text-[#8b361e]">{years.error}{' '}
                  <button type="button" onClick={years.retry} className={'underline ' + focus}>Reintentar</button>
                </p>}
              </> : preset !== 'CUSTOM' ? <label className={label}>{preset === 'DAY' ? 'Fecha' : 'Fecha de referencia'}
                <input type="date" required max={today} value={draft.referenceDay} className={field + ' block font-mono tabular-nums'}
                  onChange={(event) => update({ referenceDay: event.target.value })} />
              </label> : <div className="grid min-w-0 gap-3 sm:grid-cols-2">
                <label className={label}>Desde
                  <input type="date" required max={to || today} value={from} className={field + ' block font-mono tabular-nums'}
                    onChange={(event) => update({ from: event.target.value })} />
                </label>
                <label className={label}>Hasta
                  <input type="date" required min={from || undefined} max={today} value={to} className={field + ' block font-mono tabular-nums'}
                    onChange={(event) => update({ to: event.target.value })} />
                </label>
              </div>}
              {!!from && !!to && !validPeriod && <p role="alert" className="text-[13px] text-[#8b361e]">Selecciona un rango válido de hasta un año escolar.</p>}
            </div>
            <div className="space-y-2.5 border-t border-hairline pt-4">
              <h4 className="text-[16px] font-semibold">Formato</h4>
              <div className="grid min-w-0 gap-2.5 sm:grid-cols-2">
                {formats.filter((item) => item.id !== 'ZIP' || acceptsZip).map((item) => <button key={item.id} type="button" aria-pressed={format === item.id}
                  onClick={() => update({ format: item.id })}
                  className={'flex min-h-[56px] min-w-0 items-center gap-2.5 rounded-[9px] border border-hairline px-3 py-1.5 text-left transition-colors hover:bg-tint aria-pressed:border-wine/55 aria-pressed:bg-wine-soft ' + focus}>
                  <Image src={'/workspace/report-export/' + item.icon} width={21} height={21} alt="" className="shrink-0" />
                  <span className="min-w-0 grow">
                    <span className="block text-sm font-semibold">{item.label}</span>
                    <span className="block text-[12px] leading-snug text-ink-secondary">{item.hint}</span>
                  </span>
                  {format === item.id && <Check size={16} aria-hidden="true" className="shrink-0 text-wine" />}
                </button>)}
              </div>
              {acceptsNominal && <label className="flex min-h-11 items-center gap-2.5 text-sm text-ink">
                <input type="checkbox" className="size-4 accent-wine" checked={draft.includeNominal}
                  onChange={(event) => update({ includeNominal: event.target.checked })} />
                Incluir detalle de estudiantes
              </label>}
            </div>
          </fieldset>

          <aside className="min-w-0 border-t border-hairline bg-tint px-5 py-5 lg:border-t-0 lg:border-l lg:px-6">
            <div className="mb-4 flex items-center justify-between gap-2">
              <h3 className="text-[16px] font-semibold">Vista previa</h3>
              <span className={'rounded-md px-3 py-1.5 text-[12px] font-semibold ' +
                (format === 'PDF' ? 'bg-wine-soft text-wine' : 'bg-[#e7f3eb] text-[#216141]')}>{format}</span>
            </div>
            <div className="min-h-56 space-y-2 rounded-[10px] border border-hairline bg-surface px-4 py-5">
              <span className="block h-[3px] w-6 rounded-full bg-wine" aria-hidden="true" />
              <p className="wrap-break-word text-[12px] text-ink-secondary">{preview.data?.schoolName ?? schoolName}</p>
              <p className="font-serif text-[21px] leading-snug font-semibold">{format === 'ZIP' ? 'Fichas individuales' : 'Reporte de ' + channelName}</p>
              <p className="wrap-break-word text-sm font-semibold">{ownLabel}</p>
              <p className="text-[13px] text-ink-secondary">{period}</p>
              <div aria-live="polite" className="mt-4 space-y-2 border-t border-hairline pt-3">
                {!body ? <p className="text-[13px] text-ink-secondary">Completa el alcance y el período.</p>
                  : preview.loading ? <p className="text-[13px] text-ink-secondary">Consultando registros…</p>
                    : preview.error ? <p className="text-[13px] leading-relaxed text-[#8b361e]">{preview.error}{' '}
                      <button type="button" onClick={preview.retry} className={'underline ' + focus}>Reintentar</button>
                    </p> : preview.data && (empty ? <p className="text-[13px] text-ink-secondary">Sin registros para esta selección.</p> : <>
                      <div className="flex flex-wrap items-center gap-x-2.5">
                        <span className="font-mono text-[26px] leading-tight font-medium text-wine tabular-nums">
                          {scope === 'student' ? preview.data.records : preview.data.students}
                        </span>
                        <span className="text-[13px] text-ink-secondary">{scope === 'student' ? 'registros' : format === 'ZIP' ? 'fichas individuales' : 'estudiantes'}</span>
                      </div>
                      {!!preview.data.untakenLists && <p className="text-[13px] text-ink-secondary">Listas no tomadas · {preview.data.untakenLists}</p>}
                      <dl className="divide-y divide-hairline border-t border-hairline">
                        {preview.data.rows.map((item, index) => <div key={item.label + index} className="flex items-center justify-between gap-2 py-2 text-[13px]">
                          <dt className="min-w-0 wrap-break-word">{item.label}</dt>
                          <dd className="shrink-0 font-mono text-wine tabular-nums">{item.value}</dd>
                        </div>)}
                      </dl>
                    </>)}
              </div>
            </div>
            <p className="mt-3 text-[12px] text-ink-secondary">Resumen de la selección</p>
          </aside>
        </div>

        <footer className="sticky bottom-0 z-10 flex flex-wrap items-center justify-between gap-3 border-t border-hairline bg-surface px-5 py-4 sm:px-8">
          <div className="min-w-0 grow basis-52">
            {ready ? <p role="status" className="inline-flex min-h-11 items-center gap-2.5 rounded-[9px] border border-[#beddca] bg-[#e7f3eb] px-3 text-sm font-semibold text-[#216141]">
              <span className="grid size-6 shrink-0 place-items-center rounded-full bg-[#216141] text-white"><Check size={16} aria-hidden="true" /></span>
              Archivo listo
            </p> : error ? <p role="alert" className="text-sm text-[#8b361e]">{error}</p>
              : <p className="wrap-break-word text-[13px] text-ink-secondary">{ownLabel} · {period}</p>}
          </div>
          <div className="flex flex-wrap justify-end gap-2.5">
            {printUrl && <a href={printUrl} target="_blank" rel="noopener noreferrer"
              className={button + ' border border-hairline bg-surface hover:bg-tint'}>Abrir PDF para imprimir</a>}
            <button type="button" disabled={busy} onClick={() => dialog.current?.close()}
              className={button + ' border border-hairline bg-surface hover:bg-tint'}>Cancelar</button>
            <button type="submit" disabled={!body || busy || empty} className={primary + ' min-w-[10.5rem]'}>
              <Download size={18} aria-hidden="true" />{busy ? 'Preparando archivo…' : 'Descargar ' + formatName}
            </button>
          </div>
        </footer>
      </form>}
    </dialog>
  </>;
}
