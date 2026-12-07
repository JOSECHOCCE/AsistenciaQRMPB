'use client';

import Image from 'next/image';
import { useRef, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import type { PortalOverview } from '@/server/contracts/dtos/portal';
import { workspaceButton, workspaceSurface } from '@/ui/components/WorkspaceDialog';
import { PortalDayAttendance } from './PortalDayAttendance';
import { PortalStudentSelector } from './PortalStudentSelector';
import { calendarLegend, PortalMonthGrid, type CalendarLegendKey } from './PortalMonthGrid';
import { calendarDate, capitalize, longDate, PortalOverviewFeedback, usePortalOverview, type PortalOverviewProps } from './PortalOverview';

export interface PortalCalendarSelection {
  month?: string;
  date?: string;
}

interface PortalCalendarProps extends PortalOverviewProps {
  selection: PortalCalendarSelection;
  onSelectionChange: (selection: PortalCalendarSelection) => void;
}

const monthTitle = new Intl.DateTimeFormat('es-PE', { month: 'long', year: 'numeric', timeZone: 'UTC' });

function CalendarMonth({ overview, selection, onSelectionChange, highlight, onHighlightChange }: {
  overview: PortalOverview;
  selection: PortalCalendarSelection;
  onSelectionChange: (selection: PortalCalendarSelection) => void;
  highlight: CalendarLegendKey | null;
  onHighlightChange: (highlight: CalendarLegendKey | null) => void;
}) {
  const detailRef = useRef<HTMLElement>(null);
  const { month, calendarDays, school } = overview;
  const todayMonth = school.today.slice(0, 7);
  const previous = overview.availableMonths.filter(option => option.ym < month).at(-1);
  const next = overview.availableMonths.find(option => option.ym > month);
  const day = calendarDays.find(item => item.date === selection.date)
    ?? calendarDays.find(item => item.date === school.today)
    ?? [...calendarDays].reverse().find(item => item.isSchoolDay && !item.isFuture)
    ?? calendarDays[0] ?? overview.todayRecord;
  const legend = calendarLegend(school);
  const filter = legend.some(item => item.key === highlight) ? highlight : null;

  const selectDay = (date: string) => {
    onSelectionChange({ ...selection, date });
    if (window.matchMedia('(max-width: 1279px)').matches) {
      detailRef.current?.scrollIntoView({ block: 'nearest' });
    }
  };
  const goToToday = () => onSelectionChange({
    month: month === todayMonth ? selection.month : todayMonth,
    date: school.today,
  });

  return (
    <div className="grid items-start gap-[22px] xl:grid-cols-[minmax(0,1fr)_320px]">
      <div className="min-w-0 space-y-2">
        <section aria-labelledby="family-calendar-month" className={workspaceSurface}>
          <header className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-3 sm:px-5 sm:py-3.5">
            <h2 id="family-calendar-month" className="font-serif text-[25px] leading-tight text-ink sm:text-[28px]">
              {capitalize(monthTitle.format(calendarDate(month + '-01')).replace(' de ', ' '))}
            </h2>
            <div className="flex items-center gap-1.5 sm:gap-2">
              <button type="button" onClick={goToToday} className={workspaceButton + (day.date === school.today ? ' bg-wine-soft text-wine' : ' text-wine')}>
                Hoy
              </button>
              <button type="button" aria-label="Mes anterior" disabled={!previous} onClick={() => previous && onSelectionChange({ month: previous.ym })}
                className={workspaceButton + ' min-w-9 !px-0'}>
                <ChevronLeft size={17} aria-hidden="true" />
              </button>
              <button type="button" aria-label="Mes siguiente" disabled={!next} onClick={() => next && onSelectionChange({ month: next.ym })}
                className={workspaceButton + ' min-w-9 !px-0'}>
                <ChevronRight size={17} aria-hidden="true" />
              </button>
            </div>
          </header>
          <PortalMonthGrid overview={overview} date={day.date} filter={filter} onSelect={selectDay} />
        </section>
        {legend.length > 0 && (
          <div role="group" aria-label="Leyenda de asistencia" className={workspaceSurface + ' flex flex-wrap items-center gap-x-2 px-2.5 py-1'}>
            {legend.map(item => (
              <button key={item.key} type="button" aria-pressed={filter === item.key}
                onClick={() => onHighlightChange(filter === item.key ? null : item.key)}
                className={'inline-flex min-h-8 items-center gap-1.5 rounded-md px-1.5 text-[11px] font-medium transition-colors hover:bg-tint focus-visible:outline-2 focus-visible:outline-wine '
                  + (filter === item.key ? 'bg-wine-soft text-wine' : 'text-ink-secondary')}>
                <span aria-hidden="true" className={'grid size-[18px] place-items-center rounded-[5px] text-[10px] font-semibold ' + item.color}>{item.sign}</span>
                {item.label}
              </button>
            ))}
          </div>
        )}
      </div>
      <aside ref={detailRef} aria-labelledby="family-calendar-detail" className={workspaceSurface + ' flex min-h-[457px] min-w-0 flex-col'}>
        <div aria-live="polite" className="flex-1 p-5">
          <header className="mb-3 border-b border-hairline pb-3">
            <h2 id="family-calendar-detail" className="break-words font-serif text-[24px] leading-tight text-ink">
              {capitalize(longDate.format(calendarDate(day.date)).replace(/ de \d{4}$/, ''))}
            </h2>
            <p className="mt-1 text-xs text-ink-muted">{day.sectionLabel || overview.student.sectionLabel}</p>
          </header>
          <PortalDayAttendance day={day} school={school} calendar />
        </div>
        <div className="border-t border-hairline bg-[#f8efe5] px-4 py-[5px]">
          <Image src="/portal/calendar-attendance.svg" width={246} height={148} alt="" unoptimized className="mx-auto block max-w-full" />
        </div>
      </aside>
    </div>
  );
}

export function PortalCalendarScreen(props: PortalCalendarProps) {
  const { result, retry } = usePortalOverview(props, props.selection.month);
  const [highlight, setHighlight] = useState<CalendarLegendKey | null>(null);
  return (
    <div className="mx-auto max-w-[1108px] space-y-6 text-ink">
      <header className="flex flex-wrap items-center justify-between gap-4">
        <h1 className="font-serif text-[43px] leading-none tracking-tight">Calendario</h1>
        {result?.status === 'ready' && <PortalStudentSelector student={result.overview.student} students={result.students}
          onStudentChange={studentId => { setHighlight(null); props.onStudentChange(studentId); }} person />}
      </header>
      <PortalOverviewFeedback result={result} onRetry={retry} />
      {result?.status === 'ready' && <CalendarMonth overview={result.overview} selection={props.selection}
        onSelectionChange={props.onSelectionChange} highlight={highlight} onHighlightChange={setHighlight} />}
    </div>
  );
}
