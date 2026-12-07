'use client';

import { useState, type ReactNode } from 'react';
import { CalendarDays, Check, ChevronRight, Clock, List, LockKeyhole, UserRound } from 'lucide-react';
import { WorkspaceDialog, workspaceButton, workspacePrimary, workspaceQuiet, workspaceSurface } from '@/ui/components/WorkspaceDialog';

export type GatePunctuality = 'ON_TIME' | 'LATE' | 'UNDETERMINED';

const punctualityLabels = {
  ON_TIME: { label: 'A tiempo', style: 'bg-[#e8f2ea] text-[#235438]' },
  LATE: { label: 'Tardanza', style: 'bg-[#faeee1] text-[#784a0f]' },
  UNDETERMINED: { label: 'Sin clasificación', style: 'bg-subtle text-ink-secondary' },
};

export interface GateOperatorRow {
  studentId: string;
  naturalName: string;
  cleanSection: string;
  gradeLabel: string;
  sectionShort: string;
  status: 'ENTRY' | 'NO_ENTRY' | 'EXEMPT';
  punctuality: GatePunctuality | null;
  arrivalTime: string | null;
}

interface GateOperatorConsoleProps {
  schoolDay: string;
  shiftLabel: string;
  shiftSelector?: ReactNode;
  status: { label: string; tone: string; dot: string };
  scheduleLabel: string;
  closeLabel: string;
  controls: ReactNode;
  feedback: ReactNode;
  scanner: ReactNode;
  camera: ReactNode;
  verification: ReactNode;
  ready: boolean;
  processing: boolean;
  hasDay: boolean;
  closed: boolean;
  loading: boolean;
  roster: readonly GateOperatorRow[] | null;
  metrics: { expected: number; entries: number; late: number; noEntry: number };
  grades: ReadonlyArray<{ gradeLabel: string; entries: number; expected: number; sectionsList: ReadonlyArray<{ sectionShort: string; entries: number; expected: number }> }>;
  receipt: { studentId: string; name: string; section: string; time: string; punctuality: GatePunctuality } | null;
  formatTime: (iso: string | null) => string;
  onRefresh: () => void;
  onVerify: (studentId: string) => void;
  beforeDetails: () => void;
}

function GatePunctualityBadge({ value }: { value: GatePunctuality | null }) {
  const { label, style } = punctualityLabels[value ?? 'UNDETERMINED'];
  return <span className={`inline-block rounded-full px-2 py-0.5 text-[11px] font-semibold ${style}`}>{label}</span>;
}

function formatGateDate(schoolDay: string): string {
  const date = new Date(`${schoolDay}T12:00:00-05:00`);
  if (Number.isNaN(date.getTime())) return schoolDay || 'Jornada escolar';
  const label = new Intl.DateTimeFormat('es-PE', { dateStyle: 'full', timeZone: 'America/Lima' }).format(date);
  return label.charAt(0).toUpperCase() + label.slice(1);
}

export function GateOperatorVerification({ name, section, photo, time, punctuality, remaining, busy, onConfirm, onCancel }: {
  name: string;
  section: string;
  photo: ReactNode;
  time: string;
  punctuality: GatePunctuality | null;
  remaining: number;
  busy: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  return (
    <div className="flex min-h-[284px] flex-col gap-4 rounded-[11px] border border-hairline bg-subtle/60 p-4 sm:p-5">
      <div className="flex min-w-0 flex-wrap items-center gap-4">
        <div className="flex size-[72px] shrink-0 flex-col items-center justify-center gap-1 overflow-hidden rounded-xl bg-[#f0e2d5] text-xs text-ink-secondary">
          {photo || <><UserRound size={23} aria-hidden="true" /><span>Sin foto</span></>}
        </div>
        <div className="min-w-0 space-y-1.5">
          <h3 className="wrap-anywhere font-serif text-xl font-semibold leading-tight">{name}</h3>
          <p className="text-[13px] text-ink-secondary">{section}</p>
          {punctuality && <GatePunctualityBadge value={punctuality} />}
        </div>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-hairline pt-3 text-[13px] text-ink-secondary">
        <p className="inline-flex items-center gap-2"><Clock size={15} aria-hidden="true" /> Hora de lectura <strong className="tabular-nums text-ink">{time}</strong></p>
        <span className="tabular-nums">{remaining > 0 ? `${remaining} s para confirmar` : 'Tiempo de verificación agotado'}</span>
      </div>
      <p className="text-[13px] text-ink-secondary">Verifica la identidad antes de confirmar.</p>
      <div className="mt-auto flex flex-wrap justify-end gap-2">
        <button type="button" onClick={onCancel} disabled={busy} className={workspaceButton}>Cancelar</button>
        <button type="button" onClick={onConfirm} disabled={busy} className={workspacePrimary}>
          <Check size={16} aria-hidden="true" />{busy ? 'Procesando…' : 'Confirmar ingreso'}
        </button>
      </div>
    </div>
  );
}

function GateRecordsTable({ rows, closed, selectedId, formatTime, onVerify }: {
  rows: readonly GateOperatorRow[];
  closed: boolean;
  selectedId?: string;
  formatTime: GateOperatorConsoleProps['formatTime'];
  onVerify?: GateOperatorConsoleProps['onVerify'];
}) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[300px] text-left text-[12px]">
        <thead className="bg-tint text-ink-secondary">
          <tr>
            {['Hora', 'Estudiante', 'Sección', 'Estado'].map(label => <th key={label} scope="col" className="px-2.5 py-2.5 font-semibold">{label}</th>)}
            {onVerify && <th scope="col" className="sr-only">Acciones</th>}
          </tr>
        </thead>
        <tbody className="divide-y divide-hairline">
          {rows.map(row => (
            <tr key={row.studentId} className={`transition-colors hover:bg-wine-soft/65 motion-reduce:transition-none ${row.studentId === selectedId ? 'bg-[#edf6ee]' : ''}`}>
              <td className="whitespace-nowrap px-2.5 py-2.5 font-medium tabular-nums text-ink-secondary">{formatTime(row.arrivalTime)}</td>
              <th scope="row" className="wrap-anywhere px-2.5 py-2.5 font-semibold">{row.naturalName}</th>
              <td className="px-2.5 py-2.5 text-ink-secondary">{row.cleanSection}</td>
              <td className="px-2.5 py-2.5">{row.status === 'ENTRY'
                ? <GatePunctualityBadge value={row.punctuality} />
                : row.status === 'EXEMPT' ? 'Exento' : closed ? 'Sin ingreso' : 'Por registrar'}</td>
              {onVerify && <td className="px-2.5 py-1">
                <button type="button" className={workspaceQuiet} onClick={() => onVerify(row.studentId)}>Verificar</button>
              </td>}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function GateOperatorConsole({
  schoolDay, shiftLabel, shiftSelector, status, scheduleLabel, closeLabel, controls, feedback, scanner, camera, verification, ready,
  processing, hasDay, closed, loading, roster, metrics, grades, receipt, formatTime, onRefresh, onVerify, beforeDetails,
}: GateOperatorConsoleProps) {
  const [detail, setDetail] = useState<'records' | 'grades' | 'shift' | null>(null);
  const [filter, setFilter] = useState('entries');
  const [grade, setGrade] = useState('');
  const [section, setSection] = useState('');
  const entries = (roster ?? []).filter(row => row.status === 'ENTRY')
    .sort((a, b) => (b.arrivalTime ?? '').localeCompare(a.arrivalTime ?? '') || a.naturalName.localeCompare(b.naturalName, 'es'));
  const records = filter === 'pending'
    ? roster?.filter(row => row.status === 'NO_ENTRY') ?? []
    : filter === 'exempt'
      ? roster?.filter(row => row.status === 'EXEMPT') ?? []
      : filter === 'late' ? entries.filter(row => row.punctuality === 'LATE') : entries;
  const visibleRecords = records.filter(row =>
    (!grade || row.gradeLabel === grade) && (!section || row.sectionShort === section));
  const rosterMessage = loading ? 'Cargando registros del turno…' : roster ? 'Todavía no hay ingresos confirmados.' : 'Registros del turno no disponibles.';
  const close = () => setDetail(null);
  const openDetail = (next: NonNullable<typeof detail>) => {
    beforeDetails();
    setDetail(next);
  };
  const openRecords = (gradeLabel = '', sectionShort = '') => {
    setFilter('entries');
    setGrade(gradeLabel);
    setSection(sectionShort);
    openDetail('records');
  };

  return (
    <div className="space-y-[18px]">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-serif text-[36px] leading-tight tracking-[-0.025em]">Control de puerta</h1>
        <p className="flex items-center gap-2 text-[13px] text-ink-secondary"><CalendarDays size={16} className="text-wine" aria-hidden="true" />{formatGateDate(schoolDay)}</p>
      </header>

      <div className={`${workspaceSurface} flex min-h-[61px] flex-wrap items-center gap-x-4 gap-y-2 px-4 py-2.5`}>
        {shiftSelector || <strong className="text-sm">{shiftLabel}</strong>}
        <span role="status" className={`inline-flex items-center gap-1.5 rounded-full bg-tint px-2.5 py-1 text-[11px] font-semibold ${status.tone}`}>
          <span aria-hidden="true" className={`size-1.5 rounded-full ${status.dot}`} />{status.label}
        </span>
        {scheduleLabel && <span className="inline-flex items-center gap-1.5 text-xs text-ink-secondary"><Clock size={14} aria-hidden="true" />{scheduleLabel}</span>}
        <div className="ml-auto flex flex-wrap items-center justify-end gap-2">
          {controls}
          {hasDay && <button type="button" onClick={() => openDetail('shift')} className={workspaceButton}>
            <LockKeyhole size={15} className="text-wine" aria-hidden="true" />Ver cierre
          </button>}
        </div>
      </div>

      <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,637fr)_minmax(0,447fr)]">
        <section aria-labelledby="gate-operator-scan" className={`${workspaceSurface} min-w-0 space-y-3.5 p-5 sm:px-6`}>
          <h2 id="gate-operator-scan" className="font-serif text-[24px] leading-tight">Registrar ingreso</h2>
          {scanner}
          {feedback}
          {camera}
          {verification || (receipt && (
            <div role="status" className="flex flex-wrap items-center gap-3 rounded-[10px] border border-[#d3e6d7] bg-[#edf6ee] p-3.5">
              <span className="grid size-9 shrink-0 place-items-center rounded-full bg-[#286140] text-white"><Check size={19} aria-hidden="true" /></span>
              <div className="flex-1">
                <p className="text-[13px] font-semibold text-[#235438]">Ingreso registrado</p>
                <p className="mt-0.5 wrap-anywhere text-[13px]">{receipt.name} · {receipt.section} · {receipt.time}</p>
              </div>
              <GatePunctualityBadge value={receipt.punctuality} />
            </div>
          ))}
          {!verification && !receipt && (
            <div className="flex min-h-[252px] flex-col items-center justify-center gap-3.5 rounded-[11px] border border-hairline bg-subtle/60 px-4 py-5 text-center">
              {ready && <img src="/workspace/carne-lector-puerta.png" alt="" width={248} height={149} className="h-auto max-w-full" />}
              <div>
                <p role={processing ? 'status' : undefined} className="font-serif text-[23px]">
                  {processing ? 'Verificando la lectura…' : ready ? 'Listo para escanear' : status.label}
                </p>
                {ready && <p className="mt-1 text-[13px] text-ink-secondary">Acerca el carné al lector o busca al estudiante.</p>}
              </div>
            </div>
          )}
        </section>

        <section aria-labelledby="gate-operator-records" className={`${workspaceSurface} min-w-0`}>
          <div className="flex flex-wrap items-baseline justify-between gap-x-3 px-4 pt-5">
            <h2 id="gate-operator-records" className="font-serif text-[23px] leading-tight">Registros del turno</h2>
            {roster && <p className="shrink-0 font-serif tabular-nums text-ink-secondary"><strong className="text-[25px] font-medium text-wine">{metrics.entries}</strong> de {metrics.expected}</p>}
          </div>
          <p className="px-4 pt-2 pb-3 text-[12px] text-ink-secondary">Últimos 5 ingresos confirmados</p>
          {entries.length > 0
            ? <GateRecordsTable rows={entries.slice(0, 5)} closed={closed} selectedId={receipt?.studentId} formatTime={formatTime} />
            : <p className="border-t border-hairline bg-tint px-4 py-6 text-[13px] text-ink-secondary">{rosterMessage}</p>}
          <footer className="flex flex-wrap items-center justify-between gap-2 border-t border-hairline px-4 py-2.5">
            <button type="button" className={workspaceQuiet} disabled={!hasDay} onClick={() => openRecords()}>Ver todos <ChevronRight size={15} aria-hidden="true" /></button>
            <button type="button" className={workspaceButton} disabled={!hasDay} onClick={() => openDetail('grades')}><List size={15} aria-hidden="true" />Por grado</button>
          </footer>
        </section>
      </div>

      {detail && hasDay && (
        <WorkspaceDialog title={detail === 'shift' ? 'Cierre del turno' : detail === 'grades' ? 'Ingresos por grado' : 'Registros del turno'}
          subtitle={shiftLabel} onClose={close}
          actions={<>
            {detail === 'records' && <button type="button" className={workspaceButton} onClick={onRefresh} disabled={loading}>{loading ? 'Actualizando…' : 'Actualizar'}</button>}
            <button type="button" className={workspacePrimary} onClick={close}>Cerrar</button>
          </>}>
          {detail === 'shift' ? (
            <div className="space-y-3">
              <p className="text-sm text-ink-secondary">{closeLabel || status.label}</p>
              {roster ? (
                <dl className="divide-y divide-hairline rounded-lg bg-tint px-4 text-sm">
                  {[['Ingresos confirmados', metrics.entries], ['Tardanzas', metrics.late], [closed ? 'Sin ingreso' : 'Por registrar', metrics.noEntry]].map(([label, count]) => (
                    <div key={label} className="flex justify-between gap-2 py-2.5"><dt>{label}</dt><dd className="font-semibold tabular-nums">{count}</dd></div>
                  ))}
                </dl>
              ) : <p className="text-sm text-ink-secondary">{rosterMessage}</p>}
            </div>
          ) : detail === 'grades' ? (
            grades.length > 0 ? <div className="divide-y divide-hairline">
              {grades.map(group => (
                <details key={group.gradeLabel} className="group rounded-md hover:bg-tint">
                  <summary className="cursor-pointer px-3 py-3 text-sm font-semibold focus-visible:outline-2 focus-visible:outline-wine">{group.gradeLabel} · {group.entries} de {group.expected}</summary>
                  <ul className="divide-y divide-hairline px-3 text-[13px] text-ink-secondary">
                    {group.sectionsList.map((item, index) => (
                      <li key={`${item.sectionShort}-${index}`}>
                        <button type="button" onClick={() => openRecords(group.gradeLabel, item.sectionShort)}
                          className="flex min-h-10 w-full items-center justify-between gap-2 rounded-md px-2 text-left hover:bg-wine-soft/65 focus-visible:outline-2 focus-visible:outline-wine">
                          <span>Sección {item.sectionShort}</span><span className="tabular-nums">{item.entries} de {item.expected}</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                  <button type="button" className={workspaceQuiet} onClick={() => openRecords(group.gradeLabel)}>Ver registros del grado</button>
                </details>
              ))}
            </div> : <p className="text-sm text-ink-secondary">{roster ? 'El turno aún no tiene estudiantes en el padrón.' : rosterMessage}</p>
          ) : (
            <>
              <div className="mb-3 flex flex-wrap gap-2">
                <select aria-label="Estado de ingreso" value={filter} onChange={e => setFilter(e.target.value)} className={workspaceButton}>
                  <option value="entries">Ingresos confirmados</option>
                  <option value="late">Tardanzas</option>
                  <option value="pending">{closed ? 'Sin ingreso' : 'Por registrar'}</option>
                  {(roster ?? []).some(row => row.status === 'EXEMPT') && <option value="exempt">Exentos</option>}
                </select>
                <select aria-label="Grado" value={grade} onChange={event => {
                  setGrade(event.target.value);
                  setSection('');
                }} className={workspaceButton}>
                  <option value="">Todos los grados</option>
                  {grades.map(group => <option key={group.gradeLabel}>{group.gradeLabel}</option>)}
                </select>
                {section && <button type="button" className={workspaceQuiet} onClick={() => setSection('')}>Sección {section} ×</button>}
              </div>
              {visibleRecords.length > 0
                ? <GateRecordsTable rows={visibleRecords} closed={closed} formatTime={formatTime}
                    onVerify={ready && filter === 'pending' ? studentId => { close(); onVerify(studentId); } : undefined} />
                : <p className="text-sm text-ink-secondary">{roster ? 'No hay registros para esta selección.' : rosterMessage}</p>}
            </>
          )}
        </WorkspaceDialog>
      )}
    </div>
  );
}
