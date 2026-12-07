'use client';

import Image from 'next/image';
import { useEffect, useState } from 'react';
import { ChevronRight } from 'lucide-react';
import type { PortalDayDetail } from '@/server/contracts/dtos/portal';
import { WorkspaceDialog, workspaceSurface } from '@/ui/components/WorkspaceDialog';
import { PortalDayAttendance } from './PortalDayAttendance';
import { PortalStudentSelector } from './PortalStudentSelector';
import { calendarDate, capitalize, longDate, PortalOverviewFeedback, usePortalOverview, type PortalOverviewProps } from './PortalOverview';

const weekRange = new Intl.DateTimeFormat('es-PE', { day: 'numeric', month: 'long', timeZone: 'UTC' });
const weekday = new Intl.DateTimeFormat('es-PE', { weekday: 'short', timeZone: 'UTC' });
function SchoolWeek({ days, today, onSelect }: { days: PortalDayDetail[]; today: string; onSelect: (day: PortalDayDetail) => void }) {
  const first = days[0];
  const last = days[days.length - 1];
  if (!first || !last) return null;
  return (
    <section aria-labelledby="portal-week-title" className={workspaceSurface + ' p-4 sm:p-5'}>
      <div className="mb-4 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 id="portal-week-title" className="font-serif text-[27px] leading-none text-ink">Esta semana</h2>
        <p className="text-[13px] font-medium text-ink-muted">{weekRange.formatRange(calendarDate(first.date), calendarDate(last.date))}</p>
      </div>
      <div className="grid grid-cols-2 gap-2 min-[480px]:grid-cols-4 xl:grid-cols-7">
        {days.map(day => {
          const date = calendarDate(day.date);
          const current = day.date === today;
          const holiday = !day.isSchoolDay && day.dayType === 'HOLIDAY';
          const description = holiday ? day.holidayName ?? day.dayTypeLabel
            : current && day.isSchoolDay ? 'Hoy'
              : day.isSchoolDay ? day.isFuture ? 'Próxima jornada' : 'Día de clases' : day.dayTypeLabel;
          const color = holiday ? 'border-[#ead9b9] bg-[#fbf1dc] text-[#76511b] hover:bg-[#f7e8cb]'
            : current ? 'border-wine bg-wine-soft text-wine hover:bg-[#f1e0e5]'
              : day.isSchoolDay ? 'border-hairline bg-surface text-ink hover:bg-tint' : 'border-hairline bg-tint text-ink-secondary hover:bg-wine-soft';
          return (
            <button key={day.date} type="button" aria-haspopup="dialog" aria-current={current ? 'date' : undefined}
              aria-label={capitalize(longDate.format(date)) + ' · ' + description} onClick={() => onSelect(day)}
              className={'flex min-h-[116px] min-w-0 flex-col items-start rounded-[11px] border px-3 py-2.5 text-left transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-wine motion-reduce:transition-none ' + color + (current ? ' ring-1 ring-inset ring-wine' : '')}>
              <span className="flex w-full items-center justify-between gap-1 text-xs font-semibold">
                {capitalize(weekday.format(date))}
                {holiday && <ChevronRight size={14} aria-hidden="true" className="shrink-0" />}
              </span>
              <span className="my-1 font-serif text-[32px] leading-none">{date.getUTCDate()}</span>
              <span className="mt-2 break-words text-xs font-medium leading-tight">{description}</span>
            </button>
          );
        })}
      </div>
    </section>
  );
}

export function PortalTodayScreen(props: PortalOverviewProps) {
  const { studentId, refreshToken, onStudentChange } = props;
  const { result, retry } = usePortalOverview(props);
  const [dialog, setDialog] = useState<PortalDayDetail | null>(null);

  useEffect(() => setDialog(null), [studentId, refreshToken]);

  const overview = result?.status === 'ready' ? result.overview : null;
  const today = overview?.school.today ?? (result?.status === 'empty' ? result.today : null);
  const closeDialog = () => setDialog(null);
  const queryTime = overview && new Intl.DateTimeFormat('es-PE', {
    hour: 'numeric', minute: '2-digit', timeZone: overview.school.timezone,
  }).format(new Date(overview.computedAt));

  return (
    <div className="mx-auto max-w-[1108px] space-y-6 text-ink">
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-serif text-[45px] leading-none tracking-tight">Hoy</h1>
          {today && <p className="mt-3 text-sm font-medium text-ink-muted">{capitalize(longDate.format(calendarDate(today)))}</p>}
        </div>
        {result?.status === 'ready' && <PortalStudentSelector student={result.overview.student} students={result.students} onStudentChange={onStudentChange} />}
      </header>
      <PortalOverviewFeedback result={result} onRetry={retry} />
      {overview && (
        <>
          <section aria-labelledby="portal-attendance-title" className={workspaceSurface + ' grid items-center gap-5 p-5 sm:p-6 md:grid-cols-[minmax(0,1fr)_246px] md:gap-9'}>
            <div className="min-w-0">
              <div className="mb-4 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                <h2 id="portal-attendance-title" className="font-serif text-[30px] leading-none">Asistencia</h2>
                <p className="text-xs text-ink-muted">Última consulta · {queryTime}</p>
              </div>
              <PortalDayAttendance day={overview.todayRecord} school={overview.school} />
            </div>
            <Image src="/portal/calendar-today.svg" width={246} height={184} alt="" unoptimized className="mx-auto block max-w-full md:mx-0" />
          </section>
          <SchoolWeek days={overview.weekStrip} today={overview.school.today} onSelect={setDialog} />
        </>
      )}
      {overview && dialog && (
        <WorkspaceDialog compact title={dialog.holidayName ?? 'Asistencia del día'}
          subtitle={capitalize(longDate.format(calendarDate(dialog.date)))} onClose={closeDialog}>
          {dialog.isHistoricalSection && <p className="mb-3 text-sm text-ink-secondary">{dialog.sectionLabel}</p>}
          <PortalDayAttendance day={dialog} school={overview.school} />
        </WorkspaceDialog>
      )}
    </div>
  );
}
