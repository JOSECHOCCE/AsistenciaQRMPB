import { useEffect, useRef, type KeyboardEvent } from 'react';
import { CalendarDays, ChevronLeft, ChevronRight, Clock3 } from 'lucide-react';
import type { CalendarDayView } from '@/server/contracts/dtos/structure';
import type { CalendarRead, CalendarSchedule, CalendarShift } from './calendar-api';
import {
  addSchoolDays, longSchoolDate, moveSchoolMonth, scheduleOnDate, schoolMonthGrid,
  schoolMonthLabel, schoolWeekday, shortSchoolDate, shortTime, weekdayIndex,
} from './calendar-dates';
import { calendarButton, calendarSurface } from './CalendarOverlay';

const dayStates = {
  school: { label: 'Con clases', tone: 'bg-[#e5f2e8] text-[#264a34]', hover: 'hover:bg-[#d3e9da]' },
  holiday: { label: 'Feriado', tone: 'bg-[#fae8c7] text-[#64400c]', hover: 'hover:bg-[#f3dbac]' },
  weekend: { label: 'Fin de semana', tone: 'bg-[#e7edf4] text-[#3d5366]', hover: 'hover:bg-[#dae5f0]' },
  closed: { label: 'Sin clases', tone: 'bg-[#f6e6e9] text-[#762942]', hover: 'hover:bg-[#f0d7de]' },
  recess: { label: 'Receso', tone: 'bg-[#faf7f3] text-ink-secondary', hover: 'hover:bg-subtle' },
  unknown: { label: 'Sin información', tone: 'bg-tint text-ink-muted', hover: 'hover:bg-subtle' },
} as const;

function stateFor(day?: CalendarDayView) {
  if (!day) return dayStates.unknown;
  if (day.isSchoolDay) return dayStates.school;
  switch (day.dayType) {
    case 'HOLIDAY': return dayStates.holiday;
    case 'WEEKEND': return dayStates.weekend;
    case 'RECESS': return dayStates.recess;
    default: return dayStates.closed;
  }
}

export const scheduleTimes = [
  { field: 'openTime', label: 'Apertura' },
  { field: 'lateFrom', label: 'Tardanza desde' },
  { field: 'closeTime', label: 'Cierre' },
] as const;

export const classroomWindowTimes = [
  { field: 'openTime', label: 'Inicio' },
  { field: 'closeTime', label: 'Fin' },
] as const;

export function ScheduleTimes({ schedule, compact = false }: {
  schedule: Pick<CalendarSchedule, 'openTime' | 'closeTime'> & { lateFrom?: string }; compact?: boolean;
}) {
  const fields = schedule.lateFrom == null ? classroomWindowTimes : scheduleTimes;
  return (
    <dl className={'grid gap-2 sm:gap-4 ' + (fields.length === 2 ? 'grid-cols-2' : 'grid-cols-3')}>
      {fields.map(({ field, label }) => (
        <div key={field} className="min-w-0">
          <dt className="text-xs font-medium text-ink-muted">{label}</dt>
          <dd className={'mt-1 font-semibold leading-tight tracking-tight tabular-nums text-ink ' + (compact ? 'text-xl' : 'text-xl sm:text-2xl')}>
            {shortTime(schedule[field] ?? '')}
          </dd>
        </div>
      ))}
    </dl>
  );
}

export function CalendarSchedules({ shifts, onConfigure, classroom = false }: {
  shifts: CalendarShift[]; onConfigure: (shiftId: string) => void; classroom?: boolean;
}) {
  const titleId = classroom ? 'calendar-classroom-hours' : 'calendar-schedules-title';
  return (
    <section className={calendarSurface} aria-labelledby={titleId}>
      <h2 id={titleId} className="border-b border-hairline px-5 py-4 text-lg font-semibold">
        {classroom ? 'Horarios de Aula' : 'Horarios vigentes de ingreso'}
      </h2>
      {shifts.length === 0 ? <p className="px-5 py-5 text-sm text-ink-secondary">No hay turnos activos para este colegio.</p> : (
        <div className="grid divide-y divide-hairline md:grid-cols-2 md:divide-x md:divide-y-0">
          {shifts.map(shift => {
            const current = classroom ? shift.classroomCurrent : shift.current;
            const upcoming = classroom ? shift.classroomUpcoming : shift.upcoming;
            return (
            <div key={shift.id} className="grid content-start gap-3 px-5 py-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-[15px] font-semibold">{shift.label}</h3>
                <button type="button" className={calendarButton} onClick={() => onConfigure(shift.id)}>
                  <Clock3 size={16} aria-hidden="true" className="text-wine" />
                  {current ? 'Cambiar horario' : 'Configurar horario'}
                  <span className="sr-only"> de {shift.label}</span>
                </button>
              </div>
              {current ? <>
                <ScheduleTimes schedule={current} />
                <p className="text-xs text-ink-muted">Vigente desde {longSchoolDate(current.effectiveFrom)}</p>
              </> : <p className="text-sm text-ink-secondary">Horario sin configurar</p>}
              {upcoming.length > 0 && <ul className="grid gap-1 border-t border-hairline pt-2 text-xs text-ink-secondary">
                {upcoming.map(item => (
                  <li key={item.id}>
                    Programado desde {shortSchoolDate(item.effectiveFrom)} · {shortTime(item.openTime)} / {'lateFrom' in item && typeof item.lateFrom === 'string' ? `${shortTime(item.lateFrom)} / ` : ''}{shortTime(item.closeTime)}
                  </li>
                ))}
              </ul>}
            </div>
            );
          })}
        </div>
      )}
    </section>
  );
}

interface MonthProps {
  view: CalendarRead;
  shift: CalendarShift;
  date: string;
  focusDay: boolean;
  onShift: (id: string) => void;
  onSelect: (date: string, focusDay?: boolean) => void;
  onConfigure: () => void;
}

export function CalendarMonth({ view, shift, date, focusDay, onShift, onSelect, onConfigure }: MonthProps) {
  const root = useRef<HTMLTableElement>(null);
  const days = new Map(shift.days.map(day => [day.date, day]));
  const firstMonth = view.academicYear.startDate.slice(0, 7);
  const lastMonth = view.academicYear.endDate.slice(0, 7);
  const inYear = (target: string) => target.slice(0, 7) >= firstMonth && target.slice(0, 7) <= lastMonth;
  const weeks = schoolMonthGrid(view.month);
  const previous = moveSchoolMonth(view.month + '-01', -1);
  const next = moveSchoolMonth(view.month + '-01', 1);

  useEffect(() => {
    if (!focusDay) return;
    root.current?.querySelector<HTMLButtonElement>('[data-date="' + date + '"]')?.focus();
  }, [date, focusDay]);

  function handleKeys(event: KeyboardEvent<HTMLButtonElement>, day: string) {
    const offsets: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 };
    let target: string;
    if (event.key in offsets) target = addSchoolDays(day, offsets[event.key]);
    else if (event.key === 'Home') target = addSchoolDays(day, -weekdayIndex(day));
    else if (event.key === 'End') target = addSchoolDays(day, 6 - weekdayIndex(day));
    else if (event.key === 'PageUp' || event.key === 'PageDown') target = moveSchoolMonth(day, event.key === 'PageUp' ? -1 : 1);
    else return;
    event.preventDefault();
    if (target === day || (target.slice(0, 7) !== view.month && !inYear(target))) return;
    onSelect(target, true);
  }

  return (
    <section className={calendarSurface} aria-labelledby="school-calendar-title">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-hairline px-5 py-3">
        <h2 id="school-calendar-title" className="text-lg font-semibold">Calendario lectivo</h2>
        <label className="relative inline-flex items-center">
          <span className="sr-only">Nivel y turno del calendario</span>
          <select value={shift.id} onChange={event => onShift(event.target.value)} className={calendarButton}>
            {view.shifts.map(item => <option value={item.id} key={item.id}>{item.label}</option>)}
          </select>
        </label>
      </div>
      <div className="grid min-w-0 min-[1320px]:grid-cols-[minmax(0,2fr)_minmax(18rem,1fr)]">
        <div className="min-w-0 p-3 sm:p-5">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
            <h3 className="font-serif text-[25px] leading-tight tracking-tight capitalize">{schoolMonthLabel(view.month).replace(' de ', ' ')}</h3>
            <div className="flex items-center gap-1.5 sm:gap-2">
              <button type="button" className={calendarButton} onClick={() => onSelect(view.schoolDay)}>Hoy</button>
              <button type="button" className={calendarButton + ' !px-2.5'} aria-label="Mes anterior" disabled={!inYear(previous)}
                onClick={() => onSelect(previous)}>
                <ChevronLeft size={16} aria-hidden="true" />
              </button>
              <button type="button" className={calendarButton + ' !px-2.5'} aria-label="Mes siguiente" disabled={!inYear(next)}
                onClick={() => onSelect(next)}>
                <ChevronRight size={16} aria-hidden="true" />
              </button>
            </div>
          </div>
          <div className="overflow-hidden rounded-[10px] border border-hairline">
            <table ref={root} className="w-full table-fixed border-collapse text-left">
              <caption className="sr-only">{schoolMonthLabel(view.month)}. Usa las flechas para cambiar de día.</caption>
              <thead className="bg-subtle/70 text-xs text-ink-secondary">
                <tr>{['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'].map((day, i) => (
                  <th key={day} scope="col" className={'px-1.5 py-2 font-semibold sm:px-3 ' + (i > 4 ? 'bg-[#dae5f0] text-[#3d5366]' : '')}>{day}</th>
                ))}</tr>
              </thead>
              <tbody>{weeks.map(week => <tr key={week[0]}>
                {week.map(day => {
                  const number = Number(day.slice(8));
                  const item = days.get(day), state = stateFor(item), chosen = date === day;
                  const inMonth = day.slice(0, 7) === view.month;
                  return (
                    <td key={day} className={'border-t border-r border-hairline p-0 align-top last:border-r-0 ' + (inMonth ? state.tone : dayStates.recess.tone)}>
                      {!inMonth ? (
                        <div aria-hidden="true" className="min-h-[58px] px-1.5 py-2 text-sm text-ink-muted sm:px-3">{number}</div>
                      ) : (
                        <button type="button" data-date={day} tabIndex={chosen ? 0 : -1} aria-pressed={chosen}
                          aria-current={day === view.schoolDay ? 'date' : undefined}
                          aria-label={[longSchoolDate(day), state.label, item?.reason, day < view.schoolDay ? 'Solo consulta' : null].filter(Boolean).join('. ')}
                          title={item?.reason ?? undefined}
                          onClick={() => onSelect(day)} onKeyDown={event => handleKeys(event, day)}
                          className={'flex min-h-[58px] w-full flex-col gap-0.5 px-1.5 py-1.5 text-left transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-wine sm:px-3 ' + state.hover + (chosen ? ' ring-2 ring-inset ring-wine' : '')}>
                          <span className="flex w-full items-baseline justify-between gap-1 text-sm font-semibold tabular-nums">
                            {number}
                            {state === dayStates.holiday && <span className="hidden text-[9px] font-medium sm:inline">Feriado</span>}
                            {state === dayStates.school && <span aria-hidden="true" className="size-1.5 rounded-full bg-[#507858]" />}
                          </span>
                          {state === dayStates.holiday
                            ? <span className="text-[10px] leading-[1.15] font-semibold [overflow-wrap:anywhere] sm:text-[11px]">{item?.reason || 'Feriado'}</span>
                            : state === dayStates.closed && <span className="text-[10px] leading-tight font-medium sm:text-[11px]">Sin clases</span>}
                        </button>
                      )}
                    </td>
                  );
                })}
              </tr>)}</tbody>
            </table>
          </div>
          <ul className="mt-4 flex flex-wrap gap-x-4 gap-y-2 text-xs text-ink-secondary" aria-label="Estados de jornada">
            {[dayStates.school, dayStates.weekend, dayStates.closed, dayStates.holiday].map(state => (
              <li className="flex items-center gap-1.5" key={state.label}>
                <span aria-hidden="true" className={'size-3 rounded-[3px] border border-hairline ' + state.tone} />{state.label}
              </li>
            ))}
          </ul>
        </div>
        <DayDetail view={view} shift={shift} date={date} onSelect={onSelect} onConfigure={onConfigure} />
      </div>
    </section>
  );
}

function DayDetail({ view, shift, date, onSelect, onConfigure }: Pick<MonthProps, 'view' | 'shift' | 'date' | 'onSelect' | 'onConfigure'>) {
  const day = shift.days.find(item => item.date === date);
  const state = stateFor(day);
  const canConfigure = day && date >= view.schoolDay && date >= view.academicYear.startDate && date <= view.academicYear.endDate;
  const schedule = scheduleOnDate(view, shift.id, date);
  const after = date > view.schoolDay ? date : view.schoolDay;
  const upcoming = [...new Map([...shift.agenda, ...shift.days].map(item => [item.date, item])).values()]
    .filter(item => item.date > after && !item.isSchoolDay && !['WEEKEND', 'RECESS'].includes(item.dayType))
    .sort((a, b) => a.date.localeCompare(b.date)).slice(0, 3);
  return (
    <aside aria-label="Detalle del día" className="min-w-0 border-t border-hairline bg-tint/80 p-5 min-[1320px]:border-t-0 min-[1320px]:border-l">
      <div aria-live="polite" className="grid gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-3">
            <strong className="font-serif text-[54px] leading-none font-medium tracking-tight text-wine">{Number(date.slice(8))}</strong>
            <div>
              <h3 className="text-base font-semibold capitalize">{schoolWeekday(date)}</h3>
              <p className="text-[13px] text-ink-muted capitalize">{schoolMonthLabel(view.month)}</p>
            </div>
          </div>
          <span className={'ml-auto rounded-full px-2.5 py-1 text-xs font-semibold ' + state.tone}>{state.label}</span>
        </div>
        {day?.reason && <p className="text-sm text-ink-secondary">{day.reason}</p>}
        <div className="border-t border-hairline pt-3.5">
          <h4 className="text-xs font-semibold text-ink-secondary">Ingreso por puerta</h4>
          {day?.isSchoolDay ? schedule ? (
            <p className="mt-1 flex flex-wrap items-baseline gap-x-3 gap-y-1">
              <strong className="text-[23px] tracking-tight tabular-nums">{shortTime(schedule.openTime)}–{shortTime(schedule.closeTime)}</strong>
              <span className="text-xs text-ink-muted">Tardanza desde {shortTime(schedule.lateFrom)}</span>
            </p>
          ) : <p className="mt-1 text-sm text-ink-secondary">Horario sin configurar</p>
            : <p className="mt-1 text-sm text-ink-secondary">{day ? 'No corresponde ingreso en esta fecha.' : 'Horario no disponible para la fecha.'}</p>}
        </div>
      </div>
      {!canConfigure ? <p className="mt-4 text-xs font-semibold text-ink-muted">Solo consulta</p> : (
        <button type="button" className={calendarButton + ' mt-4 w-full border-wine/25 text-wine'} onClick={onConfigure}>
          <CalendarDays size={16} aria-hidden="true" />Configurar fecha
        </button>
      )}
      <div className="mt-5 border-t border-hairline pt-4">
        <h4 className="text-sm font-semibold">Próximas fechas sin clases</h4>
        {upcoming.length ? <ul className="mt-2 divide-y divide-hairline">
          {upcoming.map(item => <li key={item.date}>
            <button type="button" onClick={() => onSelect(item.date)} className="grid min-h-10 w-full grid-cols-[3.5rem_minmax(0,1fr)] items-start gap-2 rounded px-1 py-2 text-left text-[13px] hover:bg-wine-soft focus-visible:outline-2 focus-visible:outline-wine">
              <strong className="font-semibold text-wine">{shortSchoolDate(item.date)}</strong>
              <span className="text-ink-secondary">{item.reason || stateFor(item).label}</span>
            </button>
          </li>)}
        </ul> : <p className="mt-2 text-[13px] text-ink-muted">Sin próximas fechas especiales.</p>}
      </div>
    </aside>
  );
}
