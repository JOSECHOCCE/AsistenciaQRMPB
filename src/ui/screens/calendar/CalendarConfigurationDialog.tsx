import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import { Check } from 'lucide-react';
import { CalendarProposalInputSchema, type CalendarProposalInput } from '@/server/contracts/dtos/calendar';
import { soundFX } from '@/ui/lib/sound';
import {
  CalendarRequestError, prepareCalendarCommit, prepareCalendarPreview, readCalendar, type CalendarPreview, type CalendarRead,
} from './calendar-api';
import { longSchoolDate, scheduleOnDate, shortTime } from './calendar-dates';
import { ScheduleTimes, classroomWindowTimes, scheduleTimes } from './CalendarOverview';
import { CalendarOverlay, calendarButton, calendarPrimary, calendarQuiet } from './CalendarOverlay';

export type CalendarEditorTarget = { kind: 'SCHEDULE' | 'CLASS_WINDOW'; shiftId: string } | { kind: 'DATE'; shiftId: string; date: string };
type ScheduleDraft = Omit<Extract<CalendarProposalInput, { kind: 'SCHEDULE' }>, 'expectedRevision' | 'kind'> & { kind: 'SCHEDULE' | 'CLASS_WINDOW' };
type DateDraft = { kind: 'DATE'; date: string; shiftId: string; scopeType: 'SCHOOL' | 'SHIFT'; isSchoolDay: boolean | null };
type Draft = ScheduleDraft | DateDraft;
type Operation = () => Promise<void>;

const field = 'min-h-[42px] w-full min-w-0 rounded-lg border border-hairline bg-surface px-3 py-2 text-sm font-normal text-ink focus:outline-2 focus:outline-wine';
const fieldLabel = 'grid gap-2 text-xs font-semibold text-ink-secondary';
const historyTimestamp = new Intl.DateTimeFormat('es-PE', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'America/Lima' });

function scheduleDraft(view: CalendarRead, shiftId: string, effectiveFrom: string, kind: ScheduleDraft['kind']): ScheduleDraft {
  const shift = view.shifts.find(item => item.id === shiftId);
  const classroom = [...(shift?.classroomUpcoming ?? [])].reverse().find(item => item.effectiveFrom <= effectiveFrom)
    ?? (shift?.classroomCurrent && shift.classroomCurrent.effectiveFrom <= effectiveFrom ? shift.classroomCurrent : null);
  const gate = kind === 'SCHEDULE' ? scheduleOnDate(view, shiftId, effectiveFrom) : null;
  const active = kind === 'CLASS_WINDOW' ? classroom : gate;
  return {
    kind, shiftId, effectiveFrom,
    openTime: active ? shortTime(active.openTime) : '',
    lateFrom: gate ? shortTime(gate.lateFrom) : '',
    closeTime: active ? shortTime(active.closeTime) : '',
  };
}

function initialDraft(view: CalendarRead, target: CalendarEditorTarget): Draft {
  if (target.kind === 'DATE') return { ...target, scopeType: 'SHIFT', isSchoolDay: null };
  const effectiveFrom = view.schoolDay < view.academicYear.startDate ? view.academicYear.startDate : view.schoolDay;
  return scheduleDraft(view, target.shiftId, effectiveFrom, target.kind);
}

function validateDraft(draft: Draft, view: CalendarRead) {
  const activeDate = draft.kind === 'DATE' ? draft.date : draft.effectiveFrom;
  if (activeDate < view.schoolDay || activeDate < view.academicYear.startDate || activeDate > view.academicYear.endDate) {
    throw new CalendarRequestError('Escoge una fecha vigente dentro del año lectivo.');
  }
  if ((draft.kind !== 'DATE' || draft.scopeType === 'SHIFT') && !view.shifts.some(shift => shift.id === draft.shiftId)) {
    throw new CalendarRequestError('Selecciona un turno vigente.');
  }
  const body = draft.kind === 'DATE' ? {
    kind: 'DATE', date: draft.date, scopeType: draft.scopeType, isSchoolDay: draft.isSchoolDay,
    ...(draft.scopeType === 'SHIFT' ? { shiftId: draft.shiftId } : {}), expectedRevision: view.revision,
  } : draft.kind === 'CLASS_WINDOW' ? {
    kind: draft.kind, shiftId: draft.shiftId, effectiveFrom: draft.effectiveFrom, openTime: draft.openTime,
    closeTime: draft.closeTime, expectedRevision: view.revision,
  } : { ...draft, expectedRevision: view.revision };
  const parsed = CalendarProposalInputSchema.safeParse(body);
  if (!parsed.success) {
    throw new CalendarRequestError(draft.kind === 'DATE'
      ? 'Indica si habrá clases y revisa el alcance.'
      : draft.kind === 'CLASS_WINDOW' ? 'La hora de fin debe ser posterior a la de inicio.'
      : 'La apertura debe ser anterior a la tardanza, y la tardanza debe ser igual o anterior al cierre.');
  }
  return parsed.data;
}

export function CalendarConfigurationDialog({ view, target, onClose, onSaved, onAccessFailure }: {
  view: CalendarRead; target: CalendarEditorTarget; onClose: () => void;
  onSaved: () => void; onAccessFailure: (status: 'expired' | 'forbidden') => void;
}) {
  const id = useId();
  const inFlight = useRef(false);
  const active = useRef(false);
  const reduced = useReducedMotion();
  const [snapshot, setSnapshot] = useState(view);
  const [draft, setDraft] = useState(() => initialDraft(view, target));
  const [preview, setPreview] = useState<CalendarPreview | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<CalendarRequestError | null>(null);
  const [retry, setRetry] = useState<Operation | null>(null);

  useEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);

  function report(cause: unknown) {
    const failure = cause instanceof CalendarRequestError ? cause : new CalendarRequestError('No pudimos completar la operación.');
    if (failure.accessFailure) onAccessFailure(failure.accessFailure);
    else setError(failure);
    return failure;
  }

  async function run(operation: Operation) {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setError(null);
    try {
      await operation();
      if (active.current) setRetry(null);
    } catch (cause) {
      if (active.current) {
        if (report(cause).uncertain) setRetry(() => operation);
        else setRetry(null);
      }
    } finally {
      inFlight.current = false;
      if (active.current) setBusy(false);
    }
  }

  function review(current = snapshot) {
    try {
      const request = prepareCalendarPreview(current.schoolId, validateDraft(draft, current));
      void run(async () => {
        const proposed = await request();
        if (active.current) {
          setPreview(proposed);
          setConfirmed(false);
        }
      });
    } catch (cause) {
      report(cause);
    }
  }

  async function refreshPreview() {
    if (inFlight.current || retry) return;
    let latest: CalendarRead | undefined;
    await run(async () => {
      latest = await readCalendar(snapshot.schoolId, snapshot.month);
      if (!active.current) return;
      setSnapshot(latest);
      setPreview(null);
      setConfirmed(false);
    });
    if (latest && active.current) review(latest);
  }

  function commit() {
    if (!preview?.canCommit || !confirmed || inFlight.current || retry || error) return;
    try {
      const request = prepareCalendarCommit(snapshot.schoolId, preview);
      void run(async () => {
        await request();
        if (!active.current) return;
        setSaved(true);
        onSaved();
        try { soundFX.success(); } catch { /* Confirmation is also visible. */ }
      });
    } catch (cause) {
      report(cause);
    }
  }

  function close() {
    if (!inFlight.current && !retry) onClose();
  }

  function edit() {
    setPreview(null);
    setConfirmed(false);
    setError(null);
  }

  const dateMode = draft.kind === 'DATE';
  const classroomMode = draft.kind === 'CLASS_WINDOW';
  const scheduleLabel = classroomMode ? 'horario de Aula' : 'horario de ingreso';
  const shiftLabel = (id?: string) => snapshot.shifts.find(shift => shift.id === id)?.label ?? 'Turno';
  if (saved && preview) {
    const change = preview.input;
    return <CalendarOverlay title={change.kind === 'DATE' ? 'Fecha guardada' : 'Horario guardado'}
      subtitle={change.kind === 'DATE'
        ? longSchoolDate(change.date) + ' · ' + (change.isSchoolDay ? 'Con clases' : 'Sin clases')
        : shiftLabel(change.shiftId) + ' · Rige desde ' + longSchoolDate(change.effectiveFrom)}
      lead={<motion.span initial={reduced ? false : { scale: 0.86, opacity: 0.4 }} animate={{ scale: 1, opacity: 1 }}
        transition={{ duration: reduced ? 0 : 0.23 }} className="grid size-16 place-items-center rounded-full bg-[#ebf5ee] text-[#1f5432]">
        <Check size={31} strokeWidth={1.9} aria-hidden="true" />
      </motion.span>}
      actions={<button type="button" className={calendarPrimary + ' min-w-28'} onClick={onClose}>Listo</button>} onClose={onClose} />;
  }

  const title = preview
    ? dateMode ? 'Revisar cambio de fecha' : `Revisar ${scheduleLabel}`
    : dateMode ? 'Configurar fecha' : `Configurar ${scheduleLabel}`;
  const subtitle = draft.kind === 'DATE' ? longSchoolDate(draft.date) : preview?.input && preview.input.kind !== 'DATE'
    ? shiftLabel(preview.input.shiftId) + ' · Rige desde ' + longSchoolDate(preview.input.effectiveFrom)
    : 'El horario quedará vigente desde la fecha que elijas.';
  const needsRefresh = !retry && (error?.status === 409 || error?.status === 404 || error?.code === 'PREVIEW_EXPIRED'
    || Boolean(preview && error));
  const onSubmit = (event: FormEvent<HTMLFormElement>) => { event.preventDefault(); if (!busy && !retry) review(); };
  const actions = retry ? (
    <button type="button" className={calendarPrimary} disabled={busy} onClick={() => void run(retry)}>
      {busy ? 'Comprobando…' : 'Reintentar la misma operación'}
    </button>
  ) : needsRefresh ? <>
    <button type="button" className={calendarQuiet} onClick={close} disabled={busy}>Cerrar</button>
    <button type="button" className={calendarPrimary} disabled={busy} onClick={() => void refreshPreview()}>Actualizar y revisar</button>
  </> : preview ? <>
    <button type="button" className={calendarButton} disabled={busy} onClick={edit}>Volver a editar</button>
    <button type="button" className={calendarPrimary} disabled={busy || !confirmed || !preview.canCommit} onClick={commit}>
      {busy ? 'Guardando…' : 'Confirmar y guardar'}
    </button>
  </> : <>
    <button type="button" className={calendarQuiet} disabled={busy} onClick={close}>Cancelar</button>
    <button type="submit" form={id} className={calendarPrimary} disabled={busy}>
      {busy ? 'Comprobando…' : dateMode ? 'Revisar cambio' : 'Revisar horario'}
    </button>
  </>;

  return (
    <CalendarOverlay title={title} subtitle={subtitle} actions={actions} busy={busy} locked={busy || !!retry} onClose={close}>
      {!dateMode && <ol aria-label="Pasos de configuración" className="mb-5 flex flex-wrap items-center gap-3 text-xs">
        {['Datos del horario', 'Revisar y confirmar'].map((label, index) => {
          const step = preview ? 1 : 0;
          return <li key={label} aria-current={index === step ? 'step' : undefined}
            className={'flex items-center gap-2 ' + (index === step ? 'font-semibold text-ink' : 'text-ink-muted')}>
            <span aria-hidden="true" className={'grid size-5 place-items-center rounded-full ' + (
              index === step ? 'bg-wine text-white' : 'border border-hairline text-ink-muted')}>
              {index < step ? <Check size={13} className="text-[#1f5432]" /> : index + 1}
            </span>{label}
          </li>;
        })}
      </ol>}
      {!preview ? <form id={id} onSubmit={onSubmit}>
        <fieldset disabled={busy || !!retry} className="grid gap-5">
          {draft.kind !== 'DATE' ? <>
            <div className="grid gap-4 sm:grid-cols-2">
              <label className={fieldLabel}>Nivel y turno
                <select className={field} value={draft.shiftId}
                  onChange={event => setDraft(scheduleDraft(snapshot, event.target.value, draft.effectiveFrom, draft.kind))}>
                  {snapshot.shifts.map(shift => <option value={shift.id} key={shift.id}>{shift.label}</option>)}
                </select>
              </label>
              <label className={fieldLabel}>Rige desde
                <input type="date" value={draft.effectiveFrom} required min={snapshot.schoolDay > snapshot.academicYear.startDate ? snapshot.schoolDay : snapshot.academicYear.startDate}
                  max={snapshot.academicYear.endDate} className={field} onChange={event => setDraft({ ...draft, effectiveFrom: event.target.value })} />
              </label>
            </div>
            <div className={'grid grid-cols-1 gap-3 border-t border-hairline pt-4 ' + (classroomMode ? 'min-[440px]:grid-cols-2' : 'min-[440px]:grid-cols-3')}>
              {(classroomMode ? classroomWindowTimes : scheduleTimes).map(({ field: name, label }) => <label key={name} className={fieldLabel}>{label}
                <input type="time" required value={draft[name]} className={field} onChange={event => setDraft({ ...draft, [name]: event.target.value })} />
              </label>)}
            </div>
          </> : <>
            <fieldset>
              <legend className="mb-2 text-sm font-semibold">Jornada escolar</legend>
              <div className="grid gap-2 sm:grid-cols-2">
                {[true, false].map(value => (
                  <label key={String(value)} className={'flex min-h-11 items-center gap-2 rounded-lg border px-3 text-sm font-medium ' +
                    (draft.isSchoolDay === value ? 'border-wine bg-wine-soft text-wine' : 'border-hairline hover:bg-tint')}>
                    <input required type="radio" name="calendar-classes" className="accent-wine" checked={draft.isSchoolDay === value}
                      onChange={() => setDraft({ ...draft, isSchoolDay: value })} />
                    {value ? 'Con clases' : 'Sin clases'}
                  </label>
                ))}
              </div>
            </fieldset>
            <fieldset>
              <legend className="mb-2 text-sm font-semibold">Aplica a</legend>
              <div className="grid gap-2 sm:grid-cols-2">
                {(['SHIFT', 'SCHOOL'] as const).map(scopeType => (
                  <label key={scopeType} className={'flex min-h-11 items-center gap-2 rounded-lg border px-3 text-sm font-medium ' +
                    (draft.scopeType === scopeType ? 'border-wine bg-wine-soft text-wine' : 'border-hairline hover:bg-tint')}>
                    <input type="radio" name="calendar-scope" className="accent-wine" checked={draft.scopeType === scopeType}
                      onChange={() => setDraft({ ...draft, scopeType })} />
                    {scopeType === 'SCHOOL' ? 'Todo el colegio' : shiftLabel(draft.shiftId)}
                  </label>
                ))}
              </div>
            </fieldset>
          </>}
        </fieldset>
      </form> : (
        <div className="grid gap-4">
          {preview.input.kind !== 'DATE' ? <div className="rounded-[9px] bg-tint px-4 py-3"><ScheduleTimes schedule={preview.input} compact /></div> : (
            <dl className="divide-y divide-hairline text-sm">
              <div className="grid grid-cols-[7rem_1fr] gap-2 py-2"><dt className="text-ink-muted">Fecha</dt><dd className="font-semibold">{longSchoolDate(preview.input.date)}</dd></div>
              <div className="grid grid-cols-[7rem_1fr] gap-2 py-2"><dt className="text-ink-muted">Alcance</dt><dd className="font-semibold">{preview.input.scopeType === 'SCHOOL' ? 'Todo el colegio' : shiftLabel(preview.input.shiftId)}</dd></div>
              <div className="grid grid-cols-[7rem_1fr] gap-2 py-2"><dt className="text-ink-muted">Jornada</dt><dd className="font-semibold">{preview.input.isSchoolDay ? 'Con clases' : 'Sin clases'}</dd></div>
            </dl>
          )}
          <section className={'rounded-[9px] px-4 py-3 ' + (preview.canCommit ? 'bg-tint' : 'bg-[#fdf3e3] text-[#784a0f]')}>
            <h3 className="text-sm font-semibold">Impacto de la configuración</h3>
            <p className="mt-1 text-[13px]">
              {classroomMode ? 'Se aplica a las listas que se inicien desde la fecha indicada.'
                : `${preview.impact.gateDays} jornadas de puerta · ${preview.impact.gateEntries} ingresos · ${preview.impact.classSessions} sesiones de aula`}
            </p>
            {!preview.canCommit && <p className="mt-1 text-[13px] font-medium">Ya existen registros que impiden aplicar el cambio. Elige otra fecha o alcance.</p>}
          </section>
          {preview.canCommit && <label className="flex items-center gap-2 text-sm text-ink-secondary">
            <input type="checkbox" className="size-4 accent-wine" checked={confirmed} disabled={busy || !!retry}
              onChange={event => setConfirmed(event.target.checked)} />
            {dateMode ? 'Revisé la fecha y su alcance.' : 'Revisé el horario y su fecha de vigencia.'}
          </label>}
        </div>
      )}
      {error && <p role="alert" className="mt-4 rounded-lg bg-[#fdf3e3] px-3 py-2 text-sm text-[#784a0f]">
        {retry ? 'No pudimos confirmar el resultado. Reintenta la misma operación.' : error.message}
      </p>}
    </CalendarOverlay>
  );
}

export function CalendarHistory({ view, onClose, classEnabled = true }: { view: CalendarRead; onClose: () => void; classEnabled?: boolean }) {
  const history = classEnabled ? view.history : view.history.filter(item => item.input.kind !== 'CLASS_WINDOW');
  return (
    <CalendarOverlay title="Historial de versiones" onClose={onClose}
      actions={<button type="button" className={calendarButton} onClick={onClose}>Cerrar</button>}>
      {history.length === 0 ? <p className="text-sm text-ink-secondary">Todavía no hay versiones guardadas.</p> : (
        <ol className="divide-y divide-hairline">
          {history.map(item => {
            const input = item.input;
            const shift = view.shifts.find(entry => entry.id === input.shiftId)?.label;
            const date = input.kind === 'DATE' ? input.date : input.effectiveFrom;
            const dateText = typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date) && Number.isFinite(Date.parse(date))
              ? longSchoolDate(date) : null;
            return <li className="py-3 first:pt-0 last:pb-0" key={item.id}>
              <h3 className="text-sm font-semibold">
                {input.kind === 'SCHEDULE' ? 'Horario de ingreso' : input.kind === 'CLASS_WINDOW' ? 'Horario de Aula' : 'Jornada escolar'}
                {shift ? ' · ' + shift : input.scopeType === 'SCHOOL' ? ' · Todo el colegio' : ''}
              </h3>
              {dateText && <p className="mt-1 text-[13px] text-ink-secondary">
                {input.kind !== 'DATE' ? 'Rige desde ' : input.isSchoolDay === true ? 'Con clases el ' : input.isSchoolDay === false ? 'Sin clases el ' : ''}
                {dateText}
              </p>}
              {input.kind === 'SCHEDULE' && typeof input.openTime === 'string' && typeof input.lateFrom === 'string' && typeof input.closeTime === 'string' && (
                <p className="mt-1 text-[13px] tabular-nums text-ink-secondary">{[input.openTime, input.lateFrom, input.closeTime].map(shortTime).join(' / ')}</p>
              )}
              {input.kind === 'CLASS_WINDOW' && typeof input.openTime === 'string' && typeof input.closeTime === 'string' && (
                <p className="mt-1 text-[13px] tabular-nums text-ink-secondary">{shortTime(input.openTime)} – {shortTime(input.closeTime)}</p>
              )}
              <p className="mt-1 text-xs text-ink-muted">Versión {item.result.revision} · {item.author} · {historyTimestamp.format(new Date(item.committedAt))}</p>
            </li>;
          })}
        </ol>
      )}
    </CalendarOverlay>
  );
}
