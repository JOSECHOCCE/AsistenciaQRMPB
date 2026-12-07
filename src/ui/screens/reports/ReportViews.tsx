'use client';

import { ArrowLeft, CalendarDays, ChevronLeft, ChevronRight } from 'lucide-react';
import type { ReactNode } from 'react';
import type {
  ClassroomReportDay, ClassroomReportStudentStatus, GateReportDay, GateReportStudentStatus,
  ReportDayState, ReportSectionCalendar, ReportStudent,
} from '@/server/contracts/dtos/school_reports';
import { reportDateLabel, reportMonthLabel, reportWeekday, reportWeeks } from './report-dates';

const statusColors = {
  green: 'text-[#216141]',
  amber: 'text-[#924a14]',
  red: 'text-[#a82342]',
  muted: 'text-ink-secondary',
};
const stateMarks = {
  CLOSED: { label: 'Cerrada', color: 'bg-[#26784a]', text: statusColors.green },
  UNCLOSED: { label: 'Sin cerrar', color: 'bg-[#b8671e]', text: statusColors.amber },
  NOT_TAKEN: { label: 'Lista no tomada', color: 'bg-[#b32646]', text: statusColors.red },
  NOT_STARTED: { label: 'Por iniciar', color: 'bg-[#958178]', text: statusColors.muted },
  REVIEW: { label: 'En revisión', color: 'bg-wine', text: 'text-wine' },
};
export type GateGroup = 'ON_TIME' | 'LATE' | 'WITHOUT_ENTRY';
const gateMetrics = [
  { status: 'ON_TIME', label: 'A tiempo', value: 'onTime', color: statusColors.green },
  { status: 'LATE', label: 'Tardanzas', value: 'late', color: statusColors.amber },
  { status: 'WITHOUT_ENTRY', label: 'Sin ingreso', value: 'withoutEntry', color: statusColors.red },
] as const;
const weekdays = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie'];
const control = 'inline-flex min-h-10 items-center justify-center gap-2 rounded-lg border border-hairline bg-surface px-3 text-[13px] font-semibold text-ink transition-colors hover:border-wine/35 hover:bg-wine-soft focus-visible:outline-2 focus-visible:outline-wine disabled:pointer-events-none disabled:opacity-40 max-sm:min-h-11';

export function sectionLabel(section: Pick<ReportSectionCalendar, 'gradeName' | 'sectionName'>) {
  const grade = section.gradeName.trim().replace(/(\d)\.[º°](?:\s+Grado)?$/i, '$1.° Grado');
  const letter = /(?:^|[\s·«"“])([a-z])["”»]?$/i.exec(section.sectionName.trim())?.[1];
  return `${grade} · ${letter?.toUpperCase() ?? section.sectionName}`;
}

export function groupSections(sections: ReportSectionCalendar[]) {
  const groups = new Map<string, ReportSectionCalendar[]>();
  for (const section of sections) {
    const group = groups.get(section.shiftId) ?? [];
    group.push(section);
    groups.set(section.shiftId, group);
  }
  return [...groups.values()];
}

function SchoolDayMark({ state }: { state?: ReportDayState }) {
  if (!state || state === 'SCHOOL_DAY') return null;
  return <span aria-hidden="true" className={`h-1 w-3 rounded-full ${stateMarks[state].color}`} />;
}

export function ReportCalendarStrip({ month, day, dates, today, days, classStates, canMove, onMove, onLatest, onDay }: {
  month: string;
  day: string;
  dates: string[];
  today: string;
  days?: Record<string, ReportDayState>;
  classStates?: ReportDayState[];
  canMove: (offset: number) => boolean;
  onMove: (offset: number) => void;
  onLatest: () => void;
  onDay: (day: string) => void;
}) {
  const weeks = reportWeeks(dates);
  return (
    <div className="space-y-3 border-b border-hairline pb-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <button type="button" className={control} onClick={() => onMove(-1)} disabled={!canMove(-1)} aria-label="Mes anterior">
            <ChevronLeft size={16} aria-hidden="true" />
          </button>
          <span className="min-w-32 text-center text-[15px] font-semibold text-ink">{reportMonthLabel(month)}</span>
          <button type="button" className={control} onClick={() => onMove(1)} disabled={!canMove(1)} aria-label="Mes siguiente">
            <ChevronRight size={16} aria-hidden="true" />
          </button>
        </div>
        {classStates ? <ClassroomLegend states={classStates} /> : (
          <button type="button" className={control} onClick={onLatest}>
            <CalendarDays size={16} className="text-wine" aria-hidden="true" />
            {day === today ? 'Hoy' : 'Última jornada'}
          </button>
        )}
      </div>
      {weeks.length ? (
        <div className="grid gap-2.5 [grid-template-columns:repeat(auto-fit,minmax(min(100%,190px),1fr))]">
          {weeks.map((week) => (
            <div key={week.start} className="min-w-0 rounded-lg bg-subtle/50 p-2">
              <p className="px-1 pb-1 text-[12px] font-semibold text-ink-secondary">{week.label}</p>
              <div className="grid grid-cols-5 gap-0.5">
                {week.dates.map((date, index) => {
                  if (!date) return <span key={weekdays[index]} />;
                  const state = days?.[date];
                  return (
                    <button key={date} type="button" onClick={() => onDay(date)} aria-pressed={date === day}
                      aria-current={date === today ? 'date' : undefined}
                      aria-label={state && state !== 'SCHOOL_DAY' ? `${reportDateLabel(date)}, ${stateMarks[state].label}` : reportDateLabel(date)}
                      className="flex min-h-11 min-w-0 flex-col items-center justify-center gap-0.5 rounded-md border border-transparent text-ink transition-colors hover:bg-wine-soft hover:text-wine focus-visible:outline-2 focus-visible:outline-wine aria-pressed:border-wine/65 aria-pressed:bg-wine-soft aria-pressed:text-wine">
                      <span className="text-[12px] text-ink-secondary">{weekdays[index]}</span>
                      <span className="text-[15px] font-semibold leading-none tabular-nums">{date.slice(-2)}</span>
                      <SchoolDayMark state={state} />
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      ) : <p className="text-sm text-ink-secondary">Sin jornadas lectivas para esta selección.</p>}
    </div>
  );
}

function ClassroomLegend({ states }: { states: ReportDayState[] }) {
  const entries = (['CLOSED', 'UNCLOSED', 'NOT_TAKEN', 'NOT_STARTED', 'REVIEW'] as const).filter((state) =>
    state === 'CLOSED' || state === 'UNCLOSED' || state === 'NOT_TAKEN' || states.includes(state));
  return <ul className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[12px] text-ink-secondary" aria-label="Estados de lista">
    {entries.map((state) => <li key={state} className="flex items-center gap-1.5">
      <SchoolDayMark state={state} />{stateMarks[state].label}
    </li>)}
  </ul>;
}

export function ReportMessage({ children, onRetry }: { children: ReactNode; onRetry?: () => void }) {
  return (
    <div className="flex min-h-28 flex-wrap items-center gap-3 py-6 text-sm text-ink-secondary" role={onRetry ? 'alert' : 'status'}>
      {children}
      {onRetry && <button type="button" className={control} onClick={onRetry}>Volver a intentar</button>}
    </div>
  );
}

const rosterLabels: Record<GateReportStudentStatus | ClassroomReportStudentStatus, string> = {
  ON_TIME: 'A tiempo', LATE: 'Tardanza', WITHOUT_ENTRY: 'Sin ingreso', UNDETERMINED: 'Sin clasificación',
  PRESENT: 'Presente', NOT_REGISTERED: 'Sin registrar', PENDING: 'Pendiente', REVIEW: 'En revisión',
  EXEMPT: 'Exención registrada', HISTORICAL_ABSENCE: 'Ausencia histórica',
};

function rosterTone(status: keyof typeof rosterLabels) {
  if (status === 'ON_TIME' || status === 'PRESENT') return statusColors.green;
  if (status === 'LATE' || status === 'PENDING' || status === 'REVIEW') return statusColors.amber;
  if (status === 'WITHOUT_ENTRY' || status === 'NOT_REGISTERED' || status === 'HISTORICAL_ABSENCE') return statusColors.red;
  return statusColors.muted;
}

function StudentTable({ students, timezone, hourTitle }: {
  students: ReportStudent<keyof typeof rosterLabels>[];
  timezone: string;
  hourTitle: string;
}) {
  const time = new Intl.DateTimeFormat('es-PE', {
    timeZone: timezone, hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
  });
  return (
    <table className="w-full table-fixed border-separate border-spacing-0 text-left">
      <thead className="bg-subtle/80 text-[12px] font-semibold text-ink-secondary">
        <tr>
          <th className="rounded-tl-lg px-3 py-2.5 sm:px-4" scope="col">Estudiante</th>
          <th className="w-[88px] px-1 py-2.5 text-right sm:w-[23%] sm:px-4" scope="col">{hourTitle}</th>
          <th className="w-[28%] rounded-tr-lg px-3 py-2.5 text-right sm:w-[23%] sm:px-4" scope="col">Estado</th>
        </tr>
      </thead>
      <tbody>
        {students.map((student) => (
          <tr key={student.id} className="group transition-colors hover:bg-wine-soft/75">
            <th scope="row" className="break-words border-b border-hairline px-3 py-2.5 text-[15px] font-medium text-ink group-hover:text-wine sm:px-4 sm:text-[16px]">{student.name}</th>
            <td className="border-b border-hairline px-1 py-2.5 text-right font-mono text-[15px] tabular-nums text-ink sm:px-4">
              {student.recordedAt ? <time dateTime={student.recordedAt}>{time.format(new Date(student.recordedAt))}</time> : '—'}
            </td>
            <td className={`break-words border-b border-hairline px-3 py-2.5 text-right text-[13px] font-semibold sm:px-4 ${rosterTone(student.status)}`}>
              {rosterLabels[student.status]}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function GateReportView({ data, sections, timezone, detail, detailData, detailState, onDetail, onBack, onRetry }: {
  data: GateReportDay;
  sections: ReportSectionCalendar[];
  timezone: string;
  detail: { sectionId: string; status: GateGroup } | null;
  detailData?: GateReportDay;
  detailState: 'loading' | 'error' | 'ready';
  onDetail: (sectionId: string, status: GateGroup) => void;
  onBack: () => void;
  onRetry: () => void;
}) {
  const dayRows = new Map(data.sections.map((row) => [row.sectionId, row]));
  const visibleSections = sections.filter((section) => section.days[data.schoolDay] && dayRows.has(section.id));
  const rows = visibleSections.map((section) => dayRows.get(section.id)!);
  const total = (key: 'expected' | 'onTime' | 'late' | 'withoutEntry' | 'exempt' | 'undetermined') =>
    rows.reduce((count, row) => count + (row[key] ?? 0), 0);
  const unresolved = rows.some((row) => row.state === 'REVIEW');
  const detailSection = visibleSections.find((section) => section.id === detail?.sectionId);
  const detailStudents = detailData?.students?.filter((student) => student.status === detail?.status) ?? [];
  const detailNeedsReview = detail?.status === 'WITHOUT_ENTRY' && detailData?.sections[0]?.state === 'REVIEW';
  const day = data.schoolDay;
  if (!rows.length) return <ReportMessage>Sin secciones con jornada de Puerta para esta fecha.</ReportMessage>;
  return (
    <div className="mt-5 grid min-w-0 gap-5 lg:grid-cols-[minmax(12rem,1fr)_minmax(0,3fr)] lg:gap-6">
      <aside className="min-w-0 self-start overflow-hidden rounded-xl bg-subtle/50">
        <header className="flex flex-wrap items-center gap-x-5 gap-y-1 bg-wine px-5 py-5 text-white">
          <time dateTime={day} className="font-serif text-[52px] font-medium leading-none tabular-nums sm:text-[60px]">{Number(day.slice(-2))}</time>
          <div className="min-w-0">
            <p className="font-serif text-[21px] font-semibold leading-tight">{reportWeekday(day)}</p>
            <p className="mt-1.5 text-[13px] text-white/85">{reportMonthLabel(day.slice(0, 7))}</p>
          </div>
        </header>
        <dl className="px-5 pt-2">
          {gateMetrics.map((item) => <div key={item.status} className="flex items-center justify-between gap-2 border-b border-hairline py-3">
            <dt className="flex items-center gap-2 text-sm font-semibold text-ink">
              <span className={`h-3.5 w-0.5 rounded-full bg-current ${item.color}`} aria-hidden="true" />{item.label}
            </dt>
            <dd className={`font-mono text-[19px] tabular-nums ${item.color}`}>
              {item.value === 'withoutEntry' && unresolved ? '—' : total(item.value)}
            </dd>
          </div>)}
        </dl>
        <div className="space-y-1 px-5 py-4 text-[13px] text-ink-secondary">
          <p>{total('expected')} ingresos esperados</p>
          {total('undetermined') > 0 && <p>{total('undetermined')} sin clasificación</p>}
          {total('exempt') > 0 && <p>{total('exempt')} con exención</p>}
          {unresolved && <p>Hay secciones en revisión.</p>}
          {!unresolved && rows.some((row) => row.state !== 'CLOSED') && <p>Hay turnos pendientes de cierre.</p>}
        </div>
      </aside>
      <section className="min-w-0 border-hairline lg:border-l lg:pl-6">
        {detail && detailSection ? (
          <>
            <button type="button" className={control} onClick={onBack}><ArrowLeft size={15} aria-hidden="true" /> Volver a secciones</button>
            <h3 className="mb-3 mt-3 font-serif text-2xl font-semibold tracking-[-0.02em] text-ink">
              {sectionLabel(detailSection)} <span className="text-wine">· {gateMetrics.find((item) => item.status === detail.status)?.label}</span>
            </h3>
            {detailState === 'error' ? <ReportMessage onRetry={onRetry}>No se pudo consultar el listado.</ReportMessage> :
              detailState === 'loading' ? <ReportMessage>Consultando estudiantes…</ReportMessage> :
                detailNeedsReview ? <ReportMessage>El listado está en revisión.</ReportMessage> :
                  detailStudents.length ? <StudentTable students={detailStudents} timezone={timezone} hourTitle="Hora de ingreso" /> :
                    <ReportMessage>No hay estudiantes en este grupo.</ReportMessage>}
          </>
        ) : (
          <>
            <h3 className="mb-3 font-serif text-[26px] font-semibold leading-tight tracking-[-0.02em] text-ink">Ingresos por sección</h3>
            <div className="grid min-w-0 gap-4 [grid-template-columns:repeat(auto-fit,minmax(min(100%,22rem),1fr))]">
              {groupSections(visibleSections).map((group) => (
                <div key={group[0].shiftId} className="min-w-0">
                  <h4 className="mb-2 text-[16px] font-semibold text-ink">{group[0].shiftName}</h4>
                  <table className="w-full table-fixed border-separate border-spacing-0 text-left">
                    <thead className="bg-subtle/80 text-[12px] font-semibold text-ink-secondary"><tr>
                      <th scope="col" className="rounded-tl-lg py-2 pl-2 sm:pl-3">Sección</th>
                      {gateMetrics.map((item) => <th key={item.status} scope="col" className="w-[20%] break-words px-1 py-2 text-right last:rounded-tr-lg last:pr-2">{item.label}</th>)}
                    </tr></thead>
                    <tbody>{group.map((section) => {
                      const row = dayRows.get(section.id)!;
                      return <tr key={section.id} className="transition-colors hover:bg-wine-soft/65 focus-within:bg-wine-soft/65">
                        <th scope="row" className="break-words border-b border-hairline py-2 pl-2 text-[15px] font-medium text-ink sm:pl-3">{sectionLabel(section)}</th>
                        {gateMetrics.map((item) => <td key={item.status} className="border-b border-hairline text-right last:pr-1">
                          {row[item.value] === null ? <span className="px-2 text-ink-muted" title="En revisión">—</span> : (
                            <button type="button" onClick={() => onDetail(section.id, item.status)}
                              aria-label={`${row[item.value]} ${item.label}, ${sectionLabel(section)}`}
                              className={`min-h-10 min-w-8 rounded-md px-1.5 font-mono text-[15px] tabular-nums underline underline-offset-3 transition-colors hover:bg-wine-soft focus-visible:outline-2 focus-visible:outline-wine max-sm:min-h-11 ${item.color}`}>
                              {row[item.value]}
                            </button>
                          )}
                        </td>)}
                      </tr>;
                    })}</tbody>
                  </table>
                </div>
              ))}
            </div>
          </>
        )}
      </section>
    </div>
  );
}

export function ClassroomCoverage({ sections, dates, day, onSelect }: {
  sections: ReportSectionCalendar[];
  dates: string[];
  day: string;
  onSelect: (id: string, date?: string) => void;
}) {
  const weeks = reportWeeks(dates);
  if (!sections.length) return <ReportMessage>Sin secciones para esta selección.</ReportMessage>;
  return <div className="mt-3">
    {groupSections(sections).map((group) => <section className="mt-4" key={group[0].shiftId}>
      <h3 className="border-b border-hairline pb-2 text-[15px] font-semibold text-ink">{group[0].levelName} · {group[0].shiftName}</h3>
      {group.map((section) => <div key={section.id} className="grid min-w-0 gap-1 border-b border-hairline py-2 transition-colors hover:bg-wine-soft/45 lg:grid-cols-[minmax(12rem,1fr)_minmax(0,3fr)]">
        <button type="button" className="min-h-11 rounded-md px-3 py-1.5 text-left text-[15px] font-semibold text-ink hover:text-wine focus-visible:outline-2 focus-visible:outline-wine"
          onClick={() => onSelect(section.id, day)}>{sectionLabel(section)}</button>
        <div className="flex min-w-0 flex-wrap gap-2 px-1">
          {weeks.map((week) => <div key={week.start} className="grid grid-cols-5 gap-0.5">
            {week.dates.map((date, index) => {
              const state = date ? section.days[date] : undefined;
              if (!date || !state || state === 'SCHOOL_DAY') return <span key={weekdays[index]} className="w-9" />;
              return (
                <button key={date} type="button" onClick={() => onSelect(section.id, date)}
                  aria-label={`${sectionLabel(section)}, ${reportDateLabel(date)}, ${stateMarks[state].label}`}
                  className={`flex h-11 w-9 flex-col items-center justify-center gap-1 rounded-md border text-[13px] tabular-nums transition-colors hover:bg-wine-soft focus-visible:outline-2 focus-visible:outline-wine ${date === day ? 'border-wine/40 bg-wine-soft/50' : 'border-transparent'}`}>
                  {date.slice(-2)}<SchoolDayMark state={state} />
                </button>
              );
            })}
          </div>)}
        </div>
      </div>)}
    </section>)}
  </div>;
}

export function ClassroomList({ data, timezone }: { data: ClassroomReportDay; timezone: string }) {
  const { status, students, schoolDay } = data;
  const meta = status ? stateMarks[status] : null;
  const counts = (['PRESENT', 'NOT_REGISTERED', 'PENDING', 'REVIEW', 'EXEMPT', 'HISTORICAL_ABSENCE'] as const)
    .map((key) => ({ key, count: students.filter((student) => student.status === key).length }))
    .filter(({ key, count }) => count > 0 || (students.length && key === 'PRESENT'));
  return <section className="mt-5 min-w-0">
    <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
      <h3 className="font-serif text-[25px] font-semibold leading-tight tracking-[-0.02em] text-ink">Lista del {reportDateLabel(schoolDay)}</h3>
      {meta && <span className={`text-[14px] font-semibold ${meta.text}`}>{meta.label}</span>}
    </div>
    {students.length ? <>
      <ul className="mb-4 flex flex-wrap gap-x-4 gap-y-1 text-[13px] font-semibold tabular-nums">
        {counts.map(({ key, count }) => <li key={key} className={rosterTone(key)}>
          {count} {key === 'PRESENT' ? count === 1 ? 'presente' : 'presentes' : rosterLabels[key].toLowerCase()}
        </li>)}
      </ul>
      <StudentTable students={students} timezone={timezone} hourTitle="Hora de registro" />
    </> : <ReportMessage>
      {status === 'NOT_TAKEN' ? 'La sección tenía clases ese día y la lista nunca se inició.' :
        status === 'NOT_STARTED' ? 'La lista todavía no se inició.' :
          status ? 'Esta lista no tiene estudiantes en el padrón.' : 'Sin lista para esta sección y fecha.'}
    </ReportMessage>}
  </section>;
}
