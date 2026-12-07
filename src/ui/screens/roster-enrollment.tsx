'use client';

import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import type { RosterEntry } from '@/server/contracts/dtos/student';
import type { StudentRecord } from '@/ui/lib/workspace-api';

type CatalogEntry = { id: string; name: string; parentId: string };
export interface RosterActionContext {
  year: { id: string; name: string; startDate: string; endDate: string };
  levels: Array<{ id: string; name: string }>;
  grades: CatalogEntry[];
  sections: Array<CatalogEntry & { shiftId: string }>;
  shifts: Array<{ id: string; name: string }>;
}
export interface Placement {
  shiftId: string;
  gradeId: string;
  sectionId: string;
  date: string;
}

const inputClass = 'mt-1.5 w-full rounded-xl border border-wine/15 bg-white px-3 py-2.5 text-sm font-normal text-ink focus:border-wine focus:outline-none';
const secondaryButton = 'rounded-xl border border-wine/15 bg-white px-4 py-2.5 text-xs font-semibold text-ink disabled:opacity-50';
const primaryButton = 'rounded-xl bg-wine px-4 py-2.5 text-xs font-semibold text-white hover:bg-wine-hover disabled:opacity-50';

export function defaultRosterDate(context: RosterActionContext, day: string) {
  return day < context.year.startDate ? context.year.startDate : day > context.year.endDate ? context.year.endDate : day;
}

function dateLabel(date: string) {
  return new Intl.DateTimeFormat('es-PE', { dateStyle: 'long', timeZone: 'UTC' }).format(new Date(date + 'T00:00:00Z'));
}

function selectField(label: string, children: ReactNode) {
  return <label className="block min-w-0 text-xs font-semibold text-ink-secondary">{label}{children}</label>;
}

function sectionLabel(context: RosterActionContext, section: RosterActionContext['sections'][number]) {
  const shift = context.shifts.find(item => item.id === section.shiftId);
  return shift ? section.name + ' · ' + shift.name : section.name;
}

function gradeLabel(context: RosterActionContext, grade: CatalogEntry, showLevel: boolean) {
  const level = showLevel && context.levels.find(item => item.id === grade.parentId);
  return level ? level.name + ' · ' + grade.name : grade.name;
}

export function useRosterWrite(schoolId: string) {
  const pending = useRef<{ signature: string; key: string } | null>(null);
  return async function write<T>(path: string, method: 'POST' | 'PATCH', input: object): Promise<T> {
    const body = JSON.stringify(input);
    const signature = path + ':' + body;
    if (pending.current?.signature !== signature) pending.current = { signature, key: crypto.randomUUID() };
    const response = await fetch(path + '?' + new URLSearchParams({ schoolId }), {
      method, body, credentials: 'same-origin', cache: 'no-store',
      headers: { 'Content-Type': 'application/json', 'Idempotency-Key': pending.current.key },
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data?.error?.message || 'No se pudo guardar el cambio.');
    pending.current = null;
    return data as T;
  };
}

function useStudentMatches<T>(path: string | null): { path: string; items: T[]; error?: string; loading?: boolean } | null {
  const [state, setState] = useState<{ path: string; items: T[]; error?: string } | null>(null);
  useEffect(() => {
    if (!path) return;
    const request = new AbortController();
    const timer = window.setTimeout(async () => {
      try {
        const response = await fetch(path, { credentials: 'same-origin', cache: 'no-store', signal: request.signal });
        const data = await response.json();
        if (!response.ok) throw new Error(data?.error?.message || 'No se pudo buscar estudiantes.');
        if (!request.signal.aborted) setState({ path, items: Array.isArray(data?.items) ? data.items : [] });
      } catch (error) {
        if (!request.signal.aborted) setState({ path, items: [], error: error instanceof Error ? error.message : 'No se pudo buscar estudiantes.' });
      }
    }, 220);
    return () => { window.clearTimeout(timer); request.abort(); };
  }, [path]);
  if (!path) return null;
  return state?.path === path ? state : { path, items: [], loading: true };
}

export function IncorporationPlacement({ context, value, onChange }: {
  context: RosterActionContext; value: Placement; onChange: (value: Placement) => void;
}) {
  const shiftSections = context.sections.filter(item => item.shiftId === value.shiftId);
  const shiftGrades = context.grades.filter(item => shiftSections.some(section => section.parentId === item.id));
  const gradeSections = shiftSections.filter(item => item.parentId === value.gradeId);
  const section = gradeSections.find(item => item.id === value.sectionId);
  const showLevel = new Set(shiftGrades.map(item => item.parentId)).size > 1;
  return <>
    <div className="grid gap-3 border-t border-wine/10 pt-4 sm:grid-cols-2">
      {selectField('Turno', <select className={inputClass} value={value.shiftId} required
        onChange={event => onChange({ ...value, shiftId: event.target.value, gradeId: '', sectionId: '' })}>
        <option value="">Elige un turno</option>
        {context.shifts.map(shift => <option value={shift.id} key={shift.id}>{shift.name}</option>)}
      </select>)}
      {selectField('Grado', <select className={inputClass} value={value.gradeId} required disabled={!value.shiftId}
        onChange={event => onChange({ ...value, gradeId: event.target.value, sectionId: '' })}>
        <option value="">Elige un grado</option>
        {shiftGrades.map(grade => <option value={grade.id} key={grade.id}>{gradeLabel(context, grade, showLevel)}</option>)}
      </select>)}
      {selectField('Sección', <select className={inputClass} value={value.sectionId} required disabled={!value.gradeId}
        onChange={event => onChange({ ...value, sectionId: event.target.value })}>
        <option value="">Elige una sección</option>
        {gradeSections.map(item => <option value={item.id} key={item.id}>{item.name}</option>)}
      </select>)}
      {selectField('Incorporación desde', <input className={inputClass} type="date" required min={context.year.startDate}
        max={context.year.endDate} value={value.date} onChange={event => onChange({ ...value, date: event.target.value })} />)}
    </div>
    {section && value.date && <div className="rounded-xl bg-wine-soft p-3 text-sm text-wine" role="status">
      <p>Se incorporará a {section.name} desde el {dateLabel(value.date)}.</p>
      <p className="mt-1 text-xs text-ink-muted">Las listas de asistencia que ya se fijaron conservan sus registros.</p>
    </div>}
  </>;
}

export function SectionTransfer({ context, schoolId, day, saving, onSaving, onClose, onSuccess }: {
  context: RosterActionContext; schoolId: string; day: string; saving: boolean;
  onSaving: (value: boolean) => void; onClose: () => void; onSuccess: (message: string) => void;
}) {
  const [query, setQuery] = useState('');
  const [shift, setShift] = useState('');
  const [grade, setGrade] = useState('');
  const [section, setSection] = useState('');
  const [selected, setSelected] = useState<RosterEntry | null>(null);
  const [destination, setDestination] = useState('');
  const [date, setDate] = useState(defaultRosterDate(context, day));
  const [error, setError] = useState('');
  const write = useRosterWrite(schoolId);
  const params = new URLSearchParams({ schoolId, academicYearId: context.year.id, limit: '30' });
  for (const [key, value] of Object.entries({ q: query.trim(), shiftId: shift, gradeId: grade, sectionId: section })) {
    if (value) params.set(key, value);
  }
  const matches = useStudentMatches<RosterEntry>(!selected && (query.trim().length >= 2 || shift || grade || section) ? '/api/v1/roster?' + params : null);
  const candidates = matches?.items.filter(item => item.assignmentStatus === 'ACTIVE') ?? [];
  const shiftSections = context.sections.filter(item => !shift || item.shiftId === shift);
  const shiftGrades = context.grades.filter(item => shiftSections.some(entry => entry.parentId === item.id));
  const showLevel = new Set(shiftGrades.map(item => item.parentId)).size > 1;
  const target = context.sections.find(item => item.id === destination);

  function clearSelection() {
    setSelected(null);
    setDestination('');
    setError('');
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!selected || !target || !date || saving) return;
    onSaving(true);
    setError('');
    try {
      await write('/api/v1/students/enrollments/' + selected.enrollmentId, 'PATCH', {
        newSectionId: target.id, effectiveDate: date, expectedVersion: selected.version,
      });
      onSuccess(`${selected.givenNames} ${selected.familyNames} cambiará a ${target.name} desde el ${dateLabel(date)}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo guardar el cambio de sección.');
    } finally {
      onSaving(false);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-4">
      <p className="text-sm text-ink-secondary">Usa esta opción después de importar el padrón del año lectivo seleccionado.</p>
      <fieldset className="space-y-4" disabled={saving}>
        {selectField('Buscar estudiante', <input className={inputClass} value={query} type="search" maxLength={100}
          onChange={event => { setQuery(event.target.value); clearSelection(); }} placeholder="Nombre, DNI o código institucional" />)}
        <div className="grid gap-3 sm:grid-cols-3">
          {selectField('Turno', <select className={inputClass} value={shift} onChange={event => {
            setShift(event.target.value); setGrade(''); setSection(''); clearSelection();
          }}>
            <option value="">Todos</option>
            {context.shifts.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select>)}
          {selectField('Grado', <select className={inputClass} value={grade} onChange={event => {
            setGrade(event.target.value); setSection(''); clearSelection();
          }}>
            <option value="">Todos</option>
            {shiftGrades.map(item => <option key={item.id} value={item.id}>{gradeLabel(context, item, showLevel)}</option>)}
          </select>)}
          {selectField('Sección actual', <select className={inputClass} value={section} disabled={!grade} onChange={event => {
            setSection(event.target.value); clearSelection();
          }}>
            <option value="">{grade ? 'Todas' : 'Elige un grado'}</option>
            {shiftSections.filter(item => item.parentId === grade).map(item =>
              <option key={item.id} value={item.id}>{sectionLabel(context, item)}</option>)}
          </select>)}
        </div>
        {matches && (
          <div className="max-h-44 overflow-auto rounded-xl border border-wine/15" aria-label="Resultados de búsqueda">
            {candidates.map(item => <button key={item.enrollmentId} type="button"
              className="block w-full px-3 py-2 text-left text-sm hover:bg-wine-soft" onClick={() => {
                setSelected(item); setDestination(''); setError('');
                setDate(current => current < item.validFrom ? item.validFrom : current);
              }}>
              {item.givenNames} {item.familyNames}<span className="block text-xs text-ink-muted">{item.studentCode} · {item.sectionName} · {item.shiftName}</span>
            </button>)}
            {!candidates.length && <p role="status" className="px-3 py-2 text-xs text-ink-muted">
              {matches.loading ? 'Buscando…' : matches.error || 'Sin matrículas vigentes para estos filtros.'}
            </p>}
          </div>
        )}
        {selected && <>
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-wine-soft p-3 text-sm">
            <div><strong>{selected.givenNames} {selected.familyNames}</strong>
              <span className="block text-xs text-ink-muted">{selected.studentCode} · {selected.sectionName} · {selected.shiftName}</span></div>
            <button type="button" className="text-xs font-semibold text-wine underline" onClick={clearSelection}>Cambiar selección</button>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            {selectField('Cambiar a', <select className={inputClass} required value={destination}
              onChange={event => setDestination(event.target.value)}>
              <option value="">Elige la nueva sección</option>
              {context.sections.filter(item => item.parentId === selected.gradeId && item.id !== selected.sectionId).map(item =>
                <option key={item.id} value={item.id}>{sectionLabel(context, item)}</option>)}
            </select>)}
            {selectField('Cambio desde', <input className={inputClass} type="date" required value={date}
              min={selected.validFrom} max={selected.validTo || context.year.endDate} onChange={event => setDate(event.target.value)} />)}
          </div>
          {target && date && <div className="rounded-xl bg-wine-soft p-3 text-sm text-wine" role="status">
            <strong>{selected.sectionName} → {target.name} desde el {dateLabel(date)}</strong>
            <p className="mt-1 text-xs text-ink-muted">La asistencia registrada se conserva. Si ya se fijó el padrón de una jornada, el sistema te pedirá una fecha posterior.</p>
          </div>}
        </>}
      </fieldset>
      {error && <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-900">{error}</p>}
      <div className="flex flex-wrap justify-end gap-2 pt-2">
        <button className={secondaryButton} type="button" onClick={onClose} disabled={saving}>Cancelar</button>
        <button className={primaryButton} type="submit" disabled={saving || !target || !date}>
          {saving ? 'Guardando…' : 'Confirmar cambio'}
        </button>
      </div>
    </form>
  );
}

export type IncorporatedStudent = { student: StudentRecord };
