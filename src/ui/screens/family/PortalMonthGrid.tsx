import { FileText } from 'lucide-react';
import type { PortalDayDetail, PortalOverview } from '@/server/contracts/dtos/portal';
import { calendarDate, capitalize, longDate } from './PortalOverview';

const weekdays = [['Lun', 'Lunes'], ['Mar', 'Martes'], ['Mié', 'Miércoles'], ['Jue', 'Jueves'],
  ['Vie', 'Viernes'], ['Sáb', 'Sábado'], ['Dom', 'Domingo']];
const marks = {
  registered: { sign: '✓', label: 'Registrado', color: 'bg-[#e8f3eb] text-[#286141]' },
  pending: { sign: '…', label: 'Pendiente', color: 'bg-[#fbf1dc] text-[#76511b]' },
  missing: { sign: '—', label: 'No registrado', color: 'bg-tint text-ink-secondary' },
  late: { sign: '!', label: 'Tardanza', color: 'bg-wine-soft text-wine' },
  exempt: { sign: 'E', label: 'Exonerado', color: 'bg-tint text-ink-secondary' },
};

type Mark = keyof typeof marks;
type Channel = 'P' | 'A';
export type CalendarLegendKey = Channel | Exclude<Mark, 'exempt'>;

function statusMark(record: PortalDayDetail['gate'] | PortalDayDetail['classroom']): Mark | null {
  switch (record.state) {
    case 'ENTRY':
    case 'PRESENT':
      return record.punctuality === 'LATE' ? 'late' : 'registered';
    case 'PENDING':
    case 'REQUIRES_REVIEW':
      return 'pending';
    case 'NO_ENTRY':
    case 'ABSENT':
      return 'missing';
    case 'EXEMPT':
      return 'exempt';
    default:
      return null;
  }
}

function calendarMarks(day: PortalDayDetail, school: PortalOverview['school']) {
  if (!day.isSchoolDay || day.isFuture) return [];
  const channels: { channel: Channel; label: string; record: typeof day.gate | typeof day.classroom }[] = [];
  if (school.gateEnabled) channels.push({ channel: 'P', label: 'Puerta', record: day.gate });
  if (school.classEnabled) channels.push({ channel: 'A', label: 'Aula', record: day.classroom });
  return channels.flatMap(({ channel, label, record }) => {
    const mark = statusMark(record);
    return mark ? [{ channel, mark, label: label + ' · ' + record.label }] : [];
  });
}

function dateCaption(day: PortalDayDetail) {
  if (!day.isSchoolDay) return day.holidayName || day.dayTypeLabel;
  return day.isFuture ? 'Próxima jornada' : '';
}

function CalendarDay({ day, school, selected, filter, compact, highlighted, onClick }: {
  day: PortalDayDetail;
  school: PortalOverview['school'];
  selected: boolean;
  filter: CalendarLegendKey | null;
  compact: boolean;
  highlighted: boolean;
  onClick: () => void;
}) {
  const dayMarks = calendarMarks(day, school);
  const current = day.date === school.today;
  const holiday = !day.isSchoolDay && (Boolean(day.holidayName) || day.dayType === 'HOLIDAY');
  const caption = dateCaption(day);
  const weekend = !day.isSchoolDay && day.dayType === 'WEEKEND';
  const showNote = day.publicNotices.some(note => note.context === 'GATE' ? school.gateEnabled : school.classEnabled);
  const match = dayMarks.some(({ channel, mark }) => filter === mark ||
    (filter === channel && (mark === 'registered' || mark === 'late')));
  const label = [capitalize(longDate.format(calendarDate(day.date))), caption,
    ...dayMarks.map(r => r.label), showNote ? 'Nota del colegio' : ''].filter(Boolean).join(' · ');
  const color = holiday ? 'bg-[#fbf1dc] text-[#76511b] hover:bg-[#f7e8cb]'
    : !day.isSchoolDay ? 'bg-tint text-ink-secondary hover:bg-wine-soft' : 'bg-surface text-ink hover:bg-tint';

  return (
    <button type="button" aria-pressed={compact ? undefined : selected} aria-haspopup={compact ? 'dialog' : undefined} aria-current={current ? 'date' : undefined}
      aria-label={label} onClick={onClick}
      className={'relative flex min-w-0 flex-col items-start gap-1.5 p-1.5 text-left transition-colors focus-visible:z-10 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-wine motion-reduce:transition-none sm:px-2.5 sm:py-2 '
        + (compact ? 'min-h-[51px] sm:grid sm:grid-cols-[minmax(0,1fr)_auto] sm:content-start sm:items-center ' : 'min-h-[72px] ')
        + color + (selected || highlighted ? ' z-[1] rounded-[7px] ring-2 ring-inset ring-wine' : '')}>
      <span className={'flex w-full flex-wrap items-center justify-between gap-0.5 text-[13px] font-semibold ' + (current ? 'text-wine' : '')}>
        <span>{calendarDate(day.date).getUTCDate()}</span>
        {current && <span className="rounded-full bg-wine-soft px-1.5 py-0.5 text-[9px] text-wine">Hoy</span>}
        {!current && showNote && <FileText size={12} className="text-wine" aria-hidden="true" />}
      </span>
      {caption && !weekend && (
        <span className="text-[10px] leading-tight [overflow-wrap:anywhere] sm:col-span-2 sm:text-[11px]">{caption}</span>
      )}
      {dayMarks.length > 0 && (
        <span aria-hidden="true" className="flex flex-wrap gap-0.5 sm:gap-1">
          {dayMarks.map(({ channel, mark }) => (
            <span key={channel}
              className={'inline-flex min-h-[19px] min-w-6 items-center justify-center whitespace-nowrap rounded-[5px] px-1 text-[9px] font-semibold sm:min-w-8 sm:text-[10px] '
                + (filter && !match ? 'bg-tint text-ink-muted' : marks[mark].color)}>
              {channel} {marks[mark].sign}
            </span>
          ))}
        </span>
      )}
    </button>
  );
}

export function PortalMonthGrid({ overview, date, filter = null, compact = false, highlight, onSelect }: {
  overview: PortalOverview;
  date?: string;
  filter?: CalendarLegendKey | null;
  compact?: boolean;
  highlight?: (day: PortalDayDetail) => boolean;
  onSelect: (date: string) => void;
}) {
  const first = calendarDate(overview.month + '-01');
  const leading = (first.getUTCDay() + 6) % 7;
  const previousLast = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth(), 0)).getUTCDate();
  const trailing = (7 - (leading + overview.calendarDays.length) % 7) % 7;
  const adjacentDate = (number: number, key: string) => (
    <span key={key} aria-hidden="true" className={(compact ? 'min-h-[51px]' : 'min-h-[72px]') + ' bg-[#faf7f4] p-1.5 text-[13px] font-medium text-ink-muted/70 sm:px-2.5 sm:py-2'}>{number}</span>
  );
  return (
    <>
      <div className="grid grid-cols-7 border-y border-hairline bg-tint py-2 text-center text-[11px] font-semibold text-ink-secondary">
        {weekdays.map(([label, name]) => <span key={name} aria-label={name}>{label}</span>)}
      </div>
      <div className="grid grid-cols-7 gap-px bg-hairline">
        {Array.from({ length: leading }, (_, i) => adjacentDate(previousLast - leading + i + 1, 'before-' + i))}
        {overview.calendarDays.map(day => <CalendarDay key={day.date} day={day} school={overview.school}
          selected={date === day.date} filter={filter} compact={compact} highlighted={highlight?.(day) ?? false} onClick={() => onSelect(day.date)} />)}
        {Array.from({ length: trailing }, (_, i) => adjacentDate(i + 1, 'after-' + i))}
      </div>
    </>
  );
}

export function calendarLegend(school: PortalOverview['school']) {
  const items: { key: CalendarLegendKey; sign: string; label: string; color: string }[] = [];
  if (school.gateEnabled) items.push({ key: 'P', sign: 'P', label: 'Puerta', color: 'bg-wine-soft text-wine' });
  if (school.classEnabled) items.push({ key: 'A', sign: 'A', label: 'Aula', color: 'bg-wine-soft text-wine' });
  if (items.length > 0) {
    for (const key of ['registered', 'pending', 'missing', 'late'] as const) items.push({ key, ...marks[key] });
  }
  return items;
}
