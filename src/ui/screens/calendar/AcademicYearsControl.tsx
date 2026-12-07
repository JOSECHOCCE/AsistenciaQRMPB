'use client';

import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import { CalendarDays, X } from 'lucide-react';
import type { Year, YearInput } from '@/server/contracts/dtos/structure';
import { AcademicYearError, dateLabel, listAcademicYears, prepareAcademicYearSave, yearStatuses } from './academic-years';

interface Props {
  schoolId: string;
  onSaved: (year: Year) => void;
  onSelectYear: (year: Year) => void;
  onAccessFailure: (status: 'expired' | 'forbidden') => void;
}

const editableStatuses = ['DRAFT', 'OPEN', 'INACTIVE'] as const;
type Draft = YearInput & { status: typeof editableStatuses[number] };
type Review = { draft: Draft; save: () => Promise<Year> };
const action = 'inline-flex min-h-11 items-center justify-center gap-2 rounded-lg px-3.5 text-sm font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-wine disabled:opacity-50 motion-reduce:transition-none lg:min-h-10';
const primary = action + ' bg-wine text-white enabled:hover:bg-wine-hover';
const secondary = action + ' border border-hairline bg-surface text-ink enabled:hover:bg-tint';
const field = 'min-h-11 w-full min-w-0 rounded-lg border border-hairline bg-surface px-3 py-2 text-sm text-ink outline-none focus:border-wine focus:ring-2 focus:ring-wine/20 lg:min-h-10';
const blank = (): Draft => ({ name: '', startDate: '', endDate: '', status: 'OPEN' });

export function AcademicYearsControl({ schoolId, onSaved, onSelectYear, onAccessFailure }: Props) {
  const id = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const inFlight = useRef(false);
  const reducedMotion = useReducedMotion();
  const [open, setOpen] = useState(false);
  const [years, setYears] = useState<Year[]>();
  const [revision, setRevision] = useState(0);
  const [stage, setStage] = useState<'list' | 'edit' | 'review' | 'saved'>('list');
  const [selected, setSelected] = useState<Year>();
  const [draft, setDraft] = useState<Draft>(blank);
  const [review, setReview] = useState<Review>();
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [retryOnly, setRetryOnly] = useState(false);
  const [refreshRequired, setRefreshRequired] = useState(false);

  useEffect(() => {
    if (!open) return;
    if (!dialog.current?.open) dialog.current?.showModal();
    const request = new AbortController();
    setYears(undefined);
    setError('');
    listAcademicYears(schoolId, request.signal).then((result) => {
      if (!request.signal.aborted) setYears(result);
    }).catch((cause: unknown) => {
      if (request.signal.aborted) return;
      if (cause instanceof AcademicYearError && cause.access) onAccessFailure(cause.access);
      else setError(cause instanceof AcademicYearError ? cause.message : 'No se pudieron cargar los años escolares.');
    });
    return () => request.abort();
  }, [open, revision, schoolId, onAccessFailure]);

  useEffect(() => {
    if (open) heading.current?.focus();
  }, [open, stage]);

  function openList() {
    setStage('list');
    setSelected(undefined);
    setReview(undefined);
    setError('');
    setRetryOnly(false);
    setRefreshRequired(false);
  }

  function edit(year?: Year) {
    setSelected(year);
    setDraft(year ? {
      name: year.name, startDate: year.startDate, endDate: year.endDate,
      status: year.status === 'DRAFT' || year.status === 'INACTIVE' ? year.status : 'OPEN',
    } : blank());
    setError('');
    setStage('edit');
  }

  function prepare(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const next = { ...draft, name: draft.name.trim() };
    if (!next.name) { setError('Escribe el nombre del año escolar.'); return; }
    if (!next.startDate || !next.endDate || next.startDate >= next.endDate) {
      setError('La fecha de fin debe ser posterior a la de inicio.');
      return;
    }
    try {
      const base = { name: next.name, startDate: next.startDate, endDate: next.endDate };
      const input = selected ? { ...base, status: next.status, expectedVersion: selected.version } : base;
      setReview({ draft: next, save: prepareAcademicYearSave(schoolId, selected, input) });
      setError('');
      setStage('review');
    } catch {
      setError('No se pudo preparar la operación. Actualiza la página y vuelve a intentar.');
    }
  }

  async function commit() {
    if (!review || inFlight.current || refreshRequired) return;
    inFlight.current = true;
    setSaving(true);
    setError('');
    try {
      const year = await review.save();
      setRetryOnly(false);
      setStage('saved');
      onSaved(year);
    } catch (cause) {
      const failure = cause instanceof AcademicYearError ? cause : undefined;
      if (failure?.access) {
        onAccessFailure(failure.access);
        return;
      }
      setRetryOnly(Boolean(failure?.ambiguous));
      setRefreshRequired(!failure?.ambiguous);
      setError(failure?.ambiguous
        ? 'No se pudo confirmar el guardado. Reintenta la misma operación.'
        : failure?.message ?? 'No se pudo guardar el año.');
    } finally {
      inFlight.current = false;
      setSaving(false);
    }
  }

  function close() {
    if (!inFlight.current && !retryOnly) dialog.current?.close();
  }

  const title = stage === 'list' ? 'Años escolares'
    : stage === 'review' ? 'Revisar año escolar'
      : stage === 'saved' ? 'Cambios guardados' : selected ? 'Editar año escolar' : 'Agregar año escolar';
  const summary = review && [
    ['Nombre', review.draft.name],
    ['Inicio', dateLabel(review.draft.startDate)],
    ['Fin', dateLabel(review.draft.endDate)],
    ['Estado', selected ? yearStatuses[review.draft.status] : yearStatuses.OPEN],
  ];

  return <>
    <button type="button" aria-haspopup="dialog" className={secondary} onClick={() => { openList(); setOpen(true); }}>
      <CalendarDays size={17} aria-hidden="true" />Administrar años
    </button>
    {open && <dialog ref={dialog} aria-labelledby={id + '-title'} aria-busy={saving} onClose={() => setOpen(false)}
      onCancel={(event) => { event.preventDefault(); close(); }} onKeyDown={(event) => event.stopPropagation()}
      className="fixed inset-0 m-auto h-fit max-h-[calc(100dvh_-_2rem)] w-[calc(100%_-_2rem)] max-w-[43rem] overflow-hidden rounded-[19px] border border-hairline bg-surface p-0 text-ink shadow-[0_10px_35px_rgba(25,25,25,0.16)] backdrop:bg-[#2c2020]/36 backdrop:backdrop-blur-[5px]">
      <div className="flex max-h-[calc(100dvh_-_2rem_-_2px)] flex-col">
        <header className="flex shrink-0 items-start justify-between gap-3 border-b border-hairline px-5 py-5 sm:px-7">
          <h2 ref={heading} tabIndex={-1} id={id + '-title'} className="font-serif text-[1.7rem] leading-tight font-semibold outline-none">{title}</h2>
          <button type="button" aria-label="Cerrar" disabled={saving || retryOnly} onClick={close}
            className={action + ' size-11 shrink-0 p-0 text-ink-muted enabled:hover:bg-tint'}><X size={19} aria-hidden="true" /></button>
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 py-5 sm:px-7">
          {stage === 'list' && (years?.length ? <ul>
            {years.map((year) => <li key={year.id} className="flex flex-wrap items-center justify-between gap-3 border-t border-hairline px-2 py-2.5 first:border-t-0 hover:bg-tint focus-within:bg-tint">
              <div className="min-w-0">
                <button type="button" aria-label={'Ver calendario de ' + year.name} className="rounded text-left text-[15px] font-semibold break-words hover:text-wine hover:underline focus-visible:outline-2 focus-visible:outline-wine"
                  onClick={() => { close(); onSelectYear(year); }}>{year.name}</button>
                <p className="text-sm text-ink-muted">{dateLabel(year.startDate)} – {dateLabel(year.endDate)} · {yearStatuses[year.status]}</p>
              </div>
              {year.status !== 'CLOSED' && <button type="button" aria-label={'Editar ' + year.name} className={secondary} onClick={() => edit(year)}>Editar</button>}
            </li>)}
          </ul> : !error && <p role="status" className="text-sm text-ink-secondary">{years ? 'Todavía no hay años escolares.' : 'Cargando años escolares…'}</p>)}
          {stage === 'edit' && (
            <form id={id + '-form'} onSubmit={prepare} className="grid gap-4">
              <label className="grid gap-1.5 text-sm font-semibold text-ink-secondary">
                Nombre <input required maxLength={50} value={draft.name} onChange={(event) => setDraft({ ...draft, name: event.target.value })} className={field} />
              </label>
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="grid gap-1.5 text-sm font-semibold text-ink-secondary">
                  Inicio <input required type="date" value={draft.startDate} onChange={(event) => setDraft({ ...draft, startDate: event.target.value })} className={field} />
                </label>
                <label className="grid gap-1.5 text-sm font-semibold text-ink-secondary">
                  Fin <input required type="date" value={draft.endDate} onChange={(event) => setDraft({ ...draft, endDate: event.target.value })} className={field} />
                </label>
              </div>
              {selected && (
                <label className="grid gap-1.5 text-sm font-semibold text-ink-secondary">
                  Estado <select value={draft.status} onChange={(event) => setDraft({ ...draft, status: event.target.value as Draft['status'] })} className={field}>
                    {editableStatuses.map((status) => <option key={status} value={status}>{yearStatuses[status]}</option>)}
                  </select>
                </label>
              )}
            </form>
          )}
          {stage === 'review' && <dl className="divide-y divide-hairline">
            {summary?.map(([label, value]) => <div key={label} className="grid grid-cols-[minmax(6.25rem,35%)_minmax(0,1fr)] gap-3 py-3">
              <dt className="text-sm text-ink-muted">{label}</dt><dd className="min-w-0 break-words text-[15px] font-medium">{value}</dd>
            </div>)}
          </dl>}
          {stage === 'saved' && <div role="status" className="grid justify-items-center gap-3 text-center">
            <span className="grid size-[58px] place-items-center rounded-full border border-[#c1dec8] bg-[#ebf5ee] text-[#1f5432]">
              <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <motion.path d="m5 12 4 4L19 6" initial={reducedMotion ? false : { pathLength: 0 }} animate={{ pathLength: 1 }}
                  transition={{ duration: reducedMotion ? 0 : 0.28, ease: [0.16, 1, 0.3, 1] }} />
              </svg>
            </span>
            <p className="text-sm text-ink-secondary">El servidor confirmó el guardado.</p>
          </div>}
          {error && <p role="alert" className="mt-3 rounded-lg border border-[#eccda1] bg-[#fdf3e3] px-3 py-2 text-sm text-[#784a0f]">{error}</p>}
        </div>
        <footer className="flex shrink-0 flex-wrap justify-end gap-2.5 border-t border-hairline bg-tint px-5 py-4 sm:px-7">
          {stage === 'list' && (error
            ? <button type="button" className={secondary} onClick={() => setRevision((value) => value + 1)}>Reintentar</button>
            : <button type="button" className={primary} disabled={!years} onClick={() => edit()}>Agregar año escolar</button>)}
          {stage === 'edit' && <>
            <button type="button" className={secondary} onClick={openList}>Volver</button>
            <button type="submit" form={id + '-form'} className={primary}>Revisar datos</button>
          </>}
          {stage === 'review' && (refreshRequired
            ? <button type="button" className={primary} onClick={() => { openList(); setRevision((value) => value + 1); }}>Actualizar años</button>
            : <>
              {!retryOnly && <button type="button" className={secondary} disabled={saving}
                onClick={() => { setDraft(review?.draft ?? draft); setReview(undefined); setStage('edit'); }}>Volver a editar</button>}
              <button type="button" className={primary} disabled={saving} onClick={commit}>
                {saving ? 'Guardando…' : retryOnly ? 'Reintentar guardado' : 'Confirmar y guardar'}
              </button>
            </>)}
          {stage === 'saved' && <button type="button" className={primary} onClick={close}>Listo</button>}
        </footer>
      </div>
    </dialog>}
  </>;
}
