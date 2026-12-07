'use client';

import { LoadingCaption } from '../../components/LoadingState';
import { useEffect, useState } from 'react';
import { ChevronRight, Plus, Search } from 'lucide-react';
import type { StaffAccountView, StaffDirectory, StaffInvitationView, StaffRoleEnum } from '@/server/contracts/dtos/auth';
import { workspaceButton, workspacePrimary, workspaceSurface } from '@/ui/components/WorkspaceDialog';
import { StaffAccountDialog, StaffInvitationForm, StaffPendingInvitation } from './StaffDialogs';
import {
  roleLabels, roleOrder, StaffAvatar, StaffStatusPill, staffField, staffOperations, staffStatuses, type StaffChannels, type StaffStatus,
} from './StaffDetails';
import { managedStaffRoles, readStaffDirectory, StaffRequestError } from './staff-api';

type Entry = { kind: 'account'; data: StaffAccountView } | { kind: 'invitation'; data: StaffInvitationView };
type OpenDialog = Entry | { kind: 'invite' };

const normalized = (value: string) => value.normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase('es-PE').trim();
const entryStatus = (entry: Entry): StaffStatus => entry.kind === 'invitation' ? 'invited' : entry.data.active ? 'active' : 'suspended';

function AccessCell({ entry, channels }: { entry: Entry; channels: StaffChannels }) {
  if (entry.kind === 'invitation') return <span className="text-ink-muted">—</span>;
  if (!entry.data.active) return <span className="text-ink-secondary">Acceso suspendido</span>;
  const operations = staffOperations(entry.data, channels);
  const enabled = operations.filter(item => item.enabled);
  if (!enabled.length) return <span className="text-ink-secondary">{operations[0]?.state ?? 'Sin acceso operativo'}</span>;
  return <div className="grid gap-0.5">
    <strong className="font-semibold">{enabled.map(item => item.short).join(' y ')}</strong>
    <span className="text-xs text-ink-muted">{enabled.length === 1 ? enabled[0].detail : 'Accesos de la jornada'}</span>
  </div>;
}

export function StaffScreen({ schoolId, channels, refreshToken, onAccessFailure }: {
  schoolId: string; channels: StaffChannels; refreshToken: number;
  onAccessFailure: (status: 'expired' | 'forbidden') => void;
}) {
  const [directory, setDirectory] = useState<StaffDirectory>();
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);
  const [search, setSearch] = useState('');
  const [role, setRole] = useState<StaffRoleEnum | ''>('');
  const [status, setStatus] = useState<StaffStatus | ''>('');
  const [dialog, setDialog] = useState<OpenDialog>();

  useEffect(() => {
    const request = new AbortController();
    readStaffDirectory(schoolId, request.signal).then(data => {
      if (!request.signal.aborted) {
        setDirectory(data);
        setError('');
      }
    }).catch((cause: unknown) => {
      if (request.signal.aborted) return;
      const failure = cause instanceof StaffRequestError ? cause : new StaffRequestError('No pudimos cargar el directorio.');
      if (failure.accessFailure) {
        setDirectory(undefined);
        setDialog(undefined);
        onAccessFailure(failure.accessFailure);
        return;
      }
      setError(failure.message);
    });
    return () => request.abort();
  }, [schoolId, refreshToken, revision, onAccessFailure]);

  function reload() {
    if (!directory) setError('');
    setRevision(value => value + 1);
  }

  const accounts = directory?.items ?? [];
  const invitations = directory?.invitations ?? [];
  const query = normalized(search);
  const entries: Entry[] = [
    ...accounts.map(data => ({ kind: 'account' as const, data })),
    ...invitations.map(data => ({ kind: 'invitation' as const, data })),
  ];
  const visible = entries.filter(entry =>
    (!role || managedStaffRoles(entry.data.roles).includes(role))
    && (!status || entryStatus(entry) === status)
    && (!query || normalized(entry.data.displayName + ' ' + entry.data.email).includes(query)));
  const summary = [accounts.length + (accounts.length === 1 ? ' cuenta' : ' cuentas'),
    ...(invitations.length ? [invitations.length + (invitations.length === 1 ? ' invitación pendiente' : ' invitaciones pendientes')] : []),
  ].join(' · ');
  const canWrite = directory?.mfaVerified === true;
  const dialogProps = { schoolId, canWrite, onClose: () => setDialog(undefined), onCommitted: reload, onReload: reload, onAccessFailure };

  return (
    <div className="grid min-w-0 gap-5">
      <header className="flex flex-wrap items-start justify-between gap-3 pt-1">
        <div>
          <h1 className="font-serif text-[32px] font-medium leading-tight tracking-[-0.03em]">Personal del colegio</h1>
          {directory && <p className="mt-1.5 text-[13px] text-ink-muted">{summary}</p>}
        </div>
        <button type="button" aria-haspopup="dialog" className={workspacePrimary} disabled={!canWrite}
          onClick={() => setDialog({ kind: 'invite' })}>
          <Plus size={16} aria-hidden="true" />Invitar personal
        </button>
      </header>
      {!directory ? error ? (
        <section className={workspaceSurface + ' p-5'} role="alert">
          <h2 className="text-base font-semibold">Directorio no disponible</h2>
          <p className="mt-1 text-sm text-ink-secondary">{error}</p>
          <button type="button" className={workspaceButton + ' mt-4'} onClick={reload}>Volver a intentar</button>
        </section>
      ) : <LoadingCaption label="Cargando personal del colegio…" className={workspaceSurface + ' p-5 text-sm text-ink-muted'} /> : (
        <section className={workspaceSurface} aria-label="Directorio del personal">
          {error && <div className="flex flex-wrap items-center justify-between gap-2 border-b border-hairline bg-tint px-5 py-3">
            <p role="status" className="text-sm text-ink-secondary">El directorio muestra la última información disponible.</p>
            <button type="button" className={workspaceButton} onClick={reload}>Actualizar directorio</button>
          </div>}
          {!canWrite && <p className="border-b border-hairline bg-tint px-5 py-3 text-sm text-ink-secondary">Verifica el segundo factor para gestionar cuentas e invitaciones.</p>}
          <div className="flex flex-wrap gap-3 border-b border-hairline px-5 py-3.5">
            <label className="relative min-w-[14rem] flex-1 sm:max-w-[25rem]">
              <span className="sr-only">Buscar por nombre o correo</span>
              <Search size={15} aria-hidden="true" className="pointer-events-none absolute top-3 left-3 text-wine" />
              <input type="search" className={staffField + ' pl-9'} value={search} placeholder="Buscar por nombre o correo"
                maxLength={80} onChange={event => setSearch(event.target.value)} />
            </label>
            <label className="relative min-w-[10.5rem]">
              <span className="sr-only">Filtrar por rol</span>
              <select className={staffField} value={role} onChange={event => setRole(event.target.value as StaffRoleEnum | '')}>
                <option value="">Todos los roles</option>
                {roleOrder.map(item => <option key={item} value={item}>{roleLabels[item]}</option>)}
              </select>
            </label>
            <label className="relative min-w-[12rem]">
              <span className="sr-only">Filtrar por estado</span>
              <select className={staffField} data-select-status value={status} onChange={event => setStatus(event.target.value as StaffStatus | '')}>
                <option value="">Todos los estados</option>
                {Object.entries(staffStatuses).map(([key, item]) => <option key={key} value={key}>{item.label}</option>)}
              </select>
            </label>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[51rem] table-fixed border-collapse text-left text-[13px]">
              <thead className="bg-tint text-xs font-semibold text-ink-secondary">
                <tr>
                  <th scope="col" className="w-[31%] px-5 py-3.5">Personal</th>
                  <th scope="col" className="w-[22%] px-3 py-3.5">Roles</th>
                  <th scope="col" className="w-[25%] px-3 py-3.5">Acceso operativo</th>
                  <th scope="col" className="w-[18%] px-3 py-3.5">Estado</th>
                  <th scope="col" className="w-[4%]"><span className="sr-only">Abrir ficha</span></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-hairline border-t border-hairline">
                {visible.map(entry => {
                  const itemStatus = entryStatus(entry);
                  const { id, displayName, email } = entry.data;
                  const labels = managedStaffRoles(entry.data.roles).map(item => roleLabels[item]).join(' · ');
                  return (
                    <tr key={entry.kind + ':' + id} className="cursor-pointer transition-colors hover:bg-wine-soft/65 focus-within:bg-wine-soft/65 motion-reduce:transition-none"
                      onClick={() => setDialog(entry)}>
                      <td className="px-5 py-3">
                        <button type="button" aria-haspopup="dialog" className="flex w-full min-w-0 items-center gap-3 rounded-lg text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-wine"
                          aria-label={(entry.kind === 'invitation' ? 'Ver invitación de ' : 'Ver ficha de ') + displayName}
                          onClick={event => { event.stopPropagation(); setDialog(entry); }}>
                          <StaffAvatar name={displayName} status={itemStatus} />
                          <span className="min-w-0">
                            <strong className="block break-words text-sm font-semibold">{displayName}</strong>
                            <span className="block break-words text-xs text-ink-muted">{email}</span>
                          </span>
                        </button>
                      </td>
                      <td className="break-words px-3 py-3 font-medium">{labels || 'Sin roles vigentes'}</td>
                      <td className="px-3 py-3"><AccessCell entry={entry} channels={channels} /></td>
                      <td className="px-3 py-3"><StaffStatusPill status={itemStatus} /></td>
                      <td><ChevronRight size={16} aria-hidden="true" className="text-ink-muted" /></td>
                    </tr>
                  );
                })}
                {visible.length === 0 && <tr><td colSpan={5} className="px-5 py-8 text-center text-sm text-ink-secondary">
                  {entries.length ? 'No hay coincidencias con estos filtros.' : 'Todavía no hay cuentas ni invitaciones de personal.'}
                </td></tr>}
              </tbody>
            </table>
          </div>
        </section>
      )}
      {directory && dialog?.kind === 'invite' && <StaffInvitationForm {...dialogProps} />}
      {directory && dialog?.kind === 'invitation' && <StaffPendingInvitation invite={dialog.data} {...dialogProps} />}
      {directory && dialog?.kind === 'account' && <StaffAccountDialog account={dialog.data} currentAccountId={directory.currentAccountId}
        activeAdminCount={accounts.filter(account => account.active && account.roles.includes('ADMIN')).length} channels={channels} {...dialogProps} />}
    </div>
  );
}
