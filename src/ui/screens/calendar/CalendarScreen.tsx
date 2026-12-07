'use client';

import { LoadingCaption } from '../../components/LoadingState';
import { useEffect, useState } from 'react';
import { History } from 'lucide-react';
import type { Year } from '@/server/contracts/dtos/structure';
import { SettingsDialog } from '@/ui/components/SettingsDialog';
import type { WorkspaceAttendanceChannels } from '@/ui/lib/workspace-api';
import { AcademicYearsControl } from './AcademicYearsControl';
import { CalendarConfigurationDialog, CalendarHistory, type CalendarEditorTarget } from './CalendarConfigurationDialog';
import { CalendarMonth, CalendarSchedules } from './CalendarOverview';
import { calendarButton, calendarQuiet, calendarSurface } from './CalendarOverlay';
import { CalendarRequestError, readCalendar, saveCalendarClassroomChannel, type CalendarRead } from './calendar-api';
import { shortSchoolDate } from './calendar-dates';

type ReadResult = { month: string; view: CalendarRead } | { month: string; error: CalendarRequestError };
type Dialog = { view: CalendarRead; target: CalendarEditorTarget | 'HISTORY' };

export function CalendarScreen({
  schoolId, schoolDay, refreshToken, onAccessFailure, classEnabled = true, channelsVersion, onChannelsUpdated, onRefreshChannels,
}: {
  schoolId: string; schoolDay: string; refreshToken: number; classEnabled?: boolean; channelsVersion?: number;
  onAccessFailure: (status: 'expired' | 'forbidden') => void;
  onChannelsUpdated?: (channels: WorkspaceAttendanceChannels) => void;
  onRefreshChannels?: () => void;
}) {
  const [position, setPosition] = useState({ date: schoolDay, focusDay: false });
  const [shiftId, setShiftId] = useState('');
  const [result, setResult] = useState<ReadResult>();
  const [reloadCount, setReloadCount] = useState(0);
  const [dialog, setDialog] = useState<Dialog>();
  const month = position.date.slice(0, 7);

  useEffect(() => {
    const controller = new AbortController();
    readCalendar(schoolId, month, controller.signal).then(view => {
      if (!controller.signal.aborted) setResult({ month, view });
    }).catch((cause: unknown) => {
      if (controller.signal.aborted) return;
      const error = cause instanceof CalendarRequestError ? cause : new CalendarRequestError('No pudimos cargar el calendario.');
      if (error.accessFailure) onAccessFailure(error.accessFailure);
      setResult({ month, error });
    });
    return () => controller.abort();
  }, [schoolId, month, refreshToken, reloadCount, onAccessFailure]);

  const current = result?.month === month ? result : undefined;
  const view = current && 'view' in current ? current.view : undefined;
  const error = current && 'error' in current ? current.error : undefined;
  const shift = view?.shifts.find(item => item.id === shiftId) ?? view?.shifts[0];

  function reload() {
    setResult(previous => previous && 'view' in previous ? previous : undefined);
    setReloadCount(count => count + 1);
  }

  function select(date: string, focusDay = false) {
    setPosition({ date, focusDay });
  }

  function yearSaved(year: Year) {
    if (position.date < year.startDate || position.date > year.endDate) select(year.startDate);
    reload();
  }

  function open(target: Dialog['target']) {
    if (view) setDialog({ view, target });
  }

  async function saveClassAvailability(enabled: boolean, write: { key: string; version: number }) {
    try {
      const channels = await saveCalendarClassroomChannel(schoolId, enabled, write);
      onChannelsUpdated?.(channels);
      reload();
      return channels.classEnabled;
    } catch (error) {
      const failure = error as { status?: number; retryable?: boolean };
      if (failure.status === 401) onAccessFailure('expired');
      if (failure.status === 409 && !failure.retryable) onRefreshChannels?.();
      throw error;
    }
  }

  const close = () => setDialog(undefined);
  return (
    <div className="grid min-w-0 gap-5">
      <div className="flex flex-wrap items-center justify-between gap-3 pb-0.5 pt-1">
        <div>
          <h1 className="font-serif text-[32px] font-medium leading-tight tracking-[-0.03em]">Horarios y calendario</h1>
          {view && <p className="mt-1.5 text-[13px] text-ink-muted">
            {view.academicYear.name} · {shortSchoolDate(view.academicYear.startDate)} – {shortSchoolDate(view.academicYear.endDate)}
          </p>}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {channelsVersion !== undefined && <SettingsDialog title="Ajustes de Aula" triggerLabel="Ajustes de Aula"
            description="Gestiona la disponibilidad de la asistencia en aula."
            label="Asistencia en aula" hint="Habilita las listas y consultas de Aula. El historial se conserva."
            enabled={classEnabled} version={channelsVersion} triggerClassName={calendarQuiet}
            confirmation={enabled => enabled ? 'La asistencia en aula está activada.' : 'La asistencia en aula está desactivada.'}
            onSave={saveClassAvailability} />}
          <button type="button" className={calendarQuiet} disabled={!view} aria-haspopup="dialog" onClick={() => open('HISTORY')}>
            <History size={16} aria-hidden="true" />Historial
          </button>
          <AcademicYearsControl schoolId={schoolId} onSaved={yearSaved} onSelectYear={year => select(year.startDate)} onAccessFailure={onAccessFailure} />
        </div>
      </div>
      {view ? <>
        <CalendarSchedules shifts={view.shifts} onConfigure={id => open({ kind: 'SCHEDULE', shiftId: id })} />
        {classEnabled && <CalendarSchedules classroom shifts={view.shifts} onConfigure={id => open({ kind: 'CLASS_WINDOW', shiftId: id })} />}
        {shift && <CalendarMonth view={view} shift={shift} date={position.date} focusDay={position.focusDay}
          onShift={setShiftId} onSelect={select} onConfigure={() => open({ kind: 'DATE', shiftId: shift.id, date: position.date })} />}
      </> : error ? (
        <section className={calendarSurface + ' p-5'} role="alert">
          <h2 className="text-base font-semibold">{error.code === 'YEAR_NOT_OPEN' ? 'Calendario sin año escolar' : 'Calendario no disponible'}</h2>
          <p className="mt-1.5 text-sm text-ink-secondary">{error.message}</p>
          <div className="mt-4 flex flex-wrap gap-2">
            <button type="button" className={calendarButton} onClick={reload}>Volver a intentar</button>
            {month !== schoolDay.slice(0, 7) && <button type="button" className={calendarQuiet} onClick={() => select(schoolDay)}>Volver a hoy</button>}
          </div>
        </section>
      ) : (
        <LoadingCaption label="Cargando horarios y calendario…" className={calendarSurface + ' p-5 text-sm text-ink-muted'} />
      )}
      {dialog?.target === 'HISTORY' && <CalendarHistory view={dialog.view} onClose={close} classEnabled={classEnabled} />}
      {dialog && dialog.target !== 'HISTORY' && (classEnabled || dialog.target.kind !== 'CLASS_WINDOW') && (
        <CalendarConfigurationDialog view={dialog.view} target={dialog.target} onClose={close} onSaved={reload} onAccessFailure={onAccessFailure} />
      )}
    </div>
  );
}
