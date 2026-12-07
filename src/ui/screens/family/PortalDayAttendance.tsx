import { CalendarDays, Check, ClipboardCheck, Clock, DoorOpen } from 'lucide-react';
import type { PortalDayDetail, PortalOverview } from '@/server/contracts/dtos/portal';

const tone = {
  good: 'bg-[#e8f3eb] text-[#286141]',
  pending: 'bg-[#fbf1dc] text-[#76511b]',
  neutral: 'bg-tint text-ink-secondary',
};

interface RecordedTime {
  label: string;
  value: string;
}

function AttendanceRow({ label, detail, state, appearance, recordedTime }: {
  label: 'Puerta' | 'Aula'; detail?: string; state: string; appearance: keyof typeof tone;
  recordedTime?: RecordedTime;
}) {
  const Icon = label === 'Puerta' ? DoorOpen : ClipboardCheck;
  const description = recordedTime ? [state, detail].filter(Boolean).join(' · ') : detail;
  return (
    <div className="flex items-center gap-3 py-3 first:pt-0 last:pb-0 sm:gap-4">
      <span className={'grid size-10 shrink-0 place-items-center rounded-[10px] text-wine ' + (label === 'Puerta' ? 'bg-wine-soft' : 'bg-tint')}>
        <Icon size={20} aria-hidden="true" />
      </span>
      <div className="min-w-0 flex-1">
        <div className="text-sm font-semibold text-ink">{label}</div>
        {description && <p className="mt-1 text-[13px] leading-snug text-ink-secondary">{description}</p>}
      </div>
      {recordedTime ? (
        <div className="max-w-[44%] shrink-0 text-right">
          <p className="text-[11px] font-medium text-ink-muted">{recordedTime.label}</p>
          <p className="mt-1 text-sm font-semibold tabular-nums text-ink">{recordedTime.value}</p>
        </div>
      ) : (
        <span className={'inline-flex max-w-[45%] shrink-0 items-center gap-1.5 rounded-full px-2.5 py-1.5 text-xs font-semibold ' + tone[appearance]}>
          {appearance === 'good' && <Check size={14} aria-hidden="true" className="shrink-0" />}
          {appearance === 'pending' && <Clock size={14} aria-hidden="true" className="shrink-0" />}
          {state}
        </span>
      )}
    </div>
  );
}

function formatRecording(formatter: Intl.DateTimeFormat, timestamp: string | null, empty: string) {
  if (!timestamp) return empty;
  const time = new Date(timestamp);
  return Number.isNaN(time.getTime()) ? empty : formatter.format(time);
}

export function PortalDayAttendance({ day, school, calendar = false, exactTimes = false }: {
  day: PortalDayDetail; school: PortalOverview['school']; calendar?: boolean; exactTimes?: boolean;
}) {
  const { gate, classroom } = day;
  const showGate = school.gateEnabled && gate.state !== 'DISABLED';
  const showClass = school.classEnabled && classroom.state !== 'DISABLED';
  if (!day.isSchoolDay) {
    return (
      <div className="flex items-center gap-3 text-sm font-medium text-ink">
        <span className="grid size-9 shrink-0 place-items-center rounded-full bg-tint text-wine"><CalendarDays size={18} aria-hidden="true" /></span>
        {calendar && day.holidayName ? (
          <div className="min-w-0">
            <div className="break-words font-semibold text-[#76511b]">{day.holidayName}</div>
            <div className="mt-1 text-xs text-ink-muted">Sin clases por feriado</div>
          </div>
        ) : day.holidayName ? 'Sin clases por feriado' : day.dayTypeLabel}
      </div>
    );
  }
  if (!showGate && !showClass) {
    return <p className="text-sm text-ink-muted">El colegio no tiene controles de asistencia habilitados.</p>;
  }
  if (day.isFuture) return <p className="text-sm text-ink-muted">Los registros aparecerán cuando se realice la jornada.</p>;

  const entered = gate.state === 'ENTRY';
  const gateState = entered
    ? gate.punctuality === 'ON_TIME' ? 'A tiempo' : gate.punctuality === 'LATE' ? 'Tardanza' : 'Registrado'
    : gate.state === 'PENDING' ? 'Pendiente' : gate.label;
  const gateDetail = entered && gate.localTime
    ? 'Ingresó a ' + (/^0?1:/.test(gate.localTime) ? 'la ' : 'las ') + gate.localTime
    : gate.state === 'PENDING' ? gate.label : gate.state === 'NO_ENTRY' ? 'Jornada cerrada' : undefined;
  const gateTone = entered ? gate.punctuality === 'LATE' ? 'pending' : 'good'
    : gate.state === 'PENDING' || gate.state === 'REQUIRES_REVIEW' ? 'pending' : 'neutral';

  const classState = classroom.state === 'PENDING' ? 'Pendiente' : classroom.label;
  const classDetail = classroom.state === 'PENDING' ? classroom.label
    : classroom.state === 'ABSENT' ? 'Lista cerrada' : classroom.localTime ?? undefined;
  const classTone = classroom.state === 'PENDING' || classroom.state === 'REQUIRES_REVIEW' || classroom.punctuality === 'LATE' ? 'pending'
    : classroom.state === 'PRESENT' ? 'good' : 'neutral';
  const formatter = exactTimes ? new Intl.DateTimeFormat('es-PE', {
    hour: 'numeric', minute: '2-digit', second: '2-digit', hour12: true, timeZone: school.timezone,
  }) : null;
  const gateRecordedTime = formatter ? {
    label: 'Hora de ingreso',
    value: formatRecording(formatter, gate.recordedAt, 'Sin hora de ingreso'),
  } : undefined;
  const classRecordedTime = formatter ? {
    label: 'Hora de registro',
    value: formatRecording(formatter, classroom.recordedAt, 'Sin hora de registro'),
  } : undefined;
  const gateDescription = exactTimes && entered ? undefined : gateDetail;
  const classDescription = exactTimes && classroom.state === 'PRESENT' ? 'Lista cerrada' : classDetail;
  const notices = day.publicNotices.filter(notice => notice.context === 'GATE' ? showGate : showClass);
  return (
    <>
      <div className="divide-y divide-hairline">
        {showGate && <AttendanceRow label="Puerta" state={gateState} detail={gateDescription} appearance={gateTone} recordedTime={gateRecordedTime} />}
        {showClass && <AttendanceRow label="Aula" state={classState} detail={classDescription} appearance={classTone} recordedTime={classRecordedTime} />}
      </div>
      {notices.length > 0 && (
        <div className={calendar ? 'mt-3 rounded-lg bg-wine-soft p-3' : 'mt-3 border-t border-hairline pt-3'}>
          {calendar && <h3 className="mb-1.5 text-xs font-semibold text-wine">Nota del colegio</h3>}
          <ul className="space-y-1 break-words text-[13px] text-ink-secondary">
            {notices.map((notice, index) => (
              <li key={notice.context + ':' + notice.appliedAt + ':' + index}>
                <span className="font-semibold">{notice.context === 'GATE' ? 'Puerta' : 'Aula'}</span>
                {' · ' + notice.title}
              </li>
            ))}
          </ul>
        </div>
      )}
    </>
  );
}
