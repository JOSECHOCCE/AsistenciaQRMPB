import { useId, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import { Check, CircleAlert, Copy, Link2 } from 'lucide-react';
import {
  StaffInviteInputSchema, type StaffAccountView, type StaffInvitationView, type StaffInviteInput,
} from '@/server/contracts/dtos/auth';
import { WorkspaceDialog, workspaceButton, workspacePrimary, workspaceQuiet } from '@/ui/components/WorkspaceDialog';
import {
  RolePills, StaffAvatar, StaffDayAccess, StaffRoleChoices, StaffStatusPill, staffField, staffFieldLabel, type StaffChannels,
} from './StaffDetails';
import {
  managedStaffRoles, prepareStaffCancellation, prepareStaffInvite, prepareStaffPatch, sameRoles, type StaffInviteResult,
} from './staff-api';
import { useStaffWrite } from './use-staff-write';

interface DialogProps {
  schoolId: string;
  canWrite: boolean;
  onClose: () => void;
  onCommitted: () => void;
  onReload: () => void;
  onAccessFailure: (status: 'expired' | 'forbidden') => void;
}

const deadline = new Intl.DateTimeFormat('es-PE', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'America/Lima' });

function expiresLabel(expiresAt: string) {
  const date = new Date(expiresAt);
  return Number.isFinite(date.getTime()) ? 'Vence el ' + deadline.format(date) : 'Vigencia no disponible';
}

function StaffSaved({ title, subtitle, children, onClose }: {
  title: string; subtitle: string; children?: ReactNode; onClose: () => void;
}) {
  const reducedMotion = useReducedMotion();
  return <WorkspaceDialog title={title} subtitle={subtitle} onClose={onClose}
    lead={<motion.span initial={reducedMotion ? false : { scale: 0.88, opacity: 0.5 }} animate={{ scale: 1, opacity: 1 }}
      transition={{ duration: reducedMotion ? 0 : 0.23 }} className="grid size-16 place-items-center rounded-full bg-[#ebf5ee] text-[#1f5432]">
      <Check size={31} aria-hidden="true" />
    </motion.span>}
    actions={<button type="button" className={workspacePrimary + ' min-w-24'} onClick={onClose}>Listo</button>}>
    {children}
  </WorkspaceDialog>;
}

function WriteIssue({ message, ambiguous = false }: { message?: string | null; ambiguous?: boolean }) {
  if (!message) return null;
  return <p role="alert" className="mt-4 rounded-lg bg-[#fdf3e3] px-3 py-2 text-sm text-[#784a0f]">
    {ambiguous ? 'El resultado sigue pendiente de confirmación. Reintenta la misma operación.' : message}
  </p>;
}

function RetryWrite({ busy, onRetry }: { busy: boolean; onRetry: () => void }) {
  return <button type="button" className={workspacePrimary} disabled={busy} onClick={onRetry}>
    {busy ? 'Comprobando…' : 'Reintentar la misma operación'}
  </button>;
}

function InvitationLink({ result }: { result: StaffInviteResult }) {
  const input = useRef<HTMLInputElement>(null);
  const [copyStatus, setCopyStatus] = useState('');
  if (!result.activationUrl) return <div className="text-sm text-ink-secondary">
    <p>{expiresLabel(result.expiresAt)} · Un solo uso.</p>
    <p className="mt-2">El enlace se entrega al emitir la invitación. Para generar otro, anula la pendiente y emite una nueva.</p>
  </div>;

  async function copy() {
    const url = result.activationUrl;
    if (!url) return;
    try {
      await navigator.clipboard.writeText(url);
      setCopyStatus('Enlace copiado');
    } catch {
      input.current?.focus();
      input.current?.select();
      setCopyStatus('El enlace está seleccionado. Cópialo con Ctrl+C.');
    }
  }

  return (
    <div className="grid gap-3">
      <p className="text-sm text-ink-secondary">{expiresLabel(result.expiresAt)} · Un solo uso.</p>
      <div className="flex min-w-0 flex-wrap items-center gap-2 rounded-lg border border-hairline bg-tint p-2">
        <Link2 size={16} aria-hidden="true" className="ml-1 text-wine" />
        <input ref={input} readOnly aria-label="Enlace de activación" value={result.activationUrl}
          className="min-w-[10rem] flex-1 rounded bg-transparent px-1.5 py-2 text-sm text-ink-secondary focus-visible:outline-2 focus-visible:outline-wine" />
        <button type="button" className={workspaceButton} onClick={() => void copy()}><Copy size={14} aria-hidden="true" />Copiar enlace</button>
      </div>
      <p role="status" className="text-xs text-ink-secondary">{copyStatus}</p>
    </div>
  );
}

export function StaffInvitationForm({ schoolId, canWrite, onClose, onCommitted, onAccessFailure }: DialogProps) {
  const id = useId();
  const [formError, setFormError] = useState('');
  const [draft, setDraft] = useState<StaffInviteInput>({ givenNames: '', familyNames: '', email: '', roles: ['TEACHER'] });
  const write = useStaffWrite<StaffInviteResult>(onCommitted, onAccessFailure);

  if (write.result) return (
    <StaffSaved title={write.result.replayed ? 'Invitación registrada' : 'Invitación emitida'} subtitle={write.result.displayName} onClose={onClose}>
      <InvitationLink result={write.result} />
    </StaffSaved>
  );

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canWrite || write.locked) return;
    const parsed = StaffInviteInputSchema.safeParse(draft);
    if (!parsed.success) {
      setFormError(parsed.error.issues[0]?.message ?? 'Revisa los datos de la invitación.');
      return;
    }
    setFormError('');
    write.submit(() => prepareStaffInvite(schoolId, parsed.data));
  }
  const close = () => { if (write.mayClose()) onClose(); };
  return (
    <WorkspaceDialog title="Invitar personal" subtitle="Una invitación de un solo uso, válida durante 72 horas."
      onClose={close} busy={write.busy} locked={write.locked}
      actions={write.pending ? <RetryWrite busy={write.busy} onRetry={write.retry} /> : <>
        <button type="button" className={workspaceQuiet} onClick={close} disabled={write.busy}>Cancelar</button>
        <button type="submit" form={id} className={workspacePrimary} disabled={write.busy || !canWrite}>
          {write.busy ? 'Emitiendo…' : 'Emitir invitación'}
        </button>
      </>}>
      <form id={id} onSubmit={submit}>
        <fieldset disabled={write.locked || !canWrite} className="grid gap-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <label className={staffFieldLabel}>Nombres
              <input className={staffField} value={draft.givenNames} required maxLength={100} autoComplete="given-name"
                onChange={event => setDraft({ ...draft, givenNames: event.target.value })} />
            </label>
            <label className={staffFieldLabel}>Apellidos
              <input className={staffField} value={draft.familyNames} required maxLength={100} autoComplete="family-name"
                onChange={event => setDraft({ ...draft, familyNames: event.target.value })} />
            </label>
          </div>
          <label className={staffFieldLabel}>Correo electrónico
            <input type="email" className={staffField} value={draft.email} required maxLength={255} autoComplete="off"
              onChange={event => setDraft({ ...draft, email: event.target.value })} />
          </label>
          <StaffRoleChoices roles={draft.roles} onChange={roles => setDraft({ ...draft, roles })} />
        </fieldset>
      </form>
      <WriteIssue message={formError || write.error?.message} ambiguous={!!write.pending} />
    </WorkspaceDialog>
  );
}

function Consequence({ children }: { children: ReactNode }) {
  return <div className="flex items-start gap-2.5 rounded-lg bg-[#fdf3e3] px-3 py-2.5 text-sm text-[#784a0f]">
    <CircleAlert size={17} className="mt-0.5 shrink-0" aria-hidden="true" /><p>{children}</p>
  </div>;
}

export function StaffPendingInvitation({ schoolId, invite, canWrite, onClose, onCommitted, onReload, onAccessFailure }: DialogProps & {
  invite: StaffInvitationView;
}) {
  const [confirm, setConfirm] = useState(false);
  const write = useStaffWrite<{ resourceId: string }>(onCommitted, onAccessFailure);
  const close = () => { if (write.mayClose()) onClose(); };
  const outdated = !write.pending && (write.error?.status === 409 || write.error?.status === 404);
  if (write.result) return <StaffSaved title="Invitación anulada" subtitle={invite.displayName} onClose={onClose} />;
  return (
    <WorkspaceDialog title={confirm ? 'Anular invitación' : 'Invitación pendiente'} subtitle={invite.displayName + ' · ' + invite.email}
      onClose={close} busy={write.busy} locked={write.locked}
      actions={write.pending ? <RetryWrite busy={write.busy} onRetry={write.retry} /> : outdated ? (
        <button type="button" className={workspacePrimary} onClick={() => { onReload(); close(); }}>Actualizar directorio</button>
      ) : confirm ? <>
        <button type="button" className={workspaceButton} disabled={write.busy} onClick={() => { setConfirm(false); write.clearError(); }}>Volver</button>
        <button type="button" className={workspacePrimary} disabled={write.busy || !canWrite}
          onClick={() => write.submit(() => prepareStaffCancellation(schoolId, invite.id))}>{write.busy ? 'Anulando…' : 'Anular invitación'}</button>
      </> : <>
        <button type="button" className={workspaceQuiet} onClick={close}>Cerrar</button>
        <button type="button" className={workspaceButton} disabled={!canWrite} onClick={() => setConfirm(true)}>Anular invitación</button>
      </>}>
      {confirm ? <Consequence>El enlace quedará invalidado. Podrás emitir una nueva invitación para esta persona.</Consequence> : (
        <div className="grid gap-2">
          <h3 className="text-sm font-semibold">Roles</h3>
          <RolePills roles={invite.roles} />
          <p className="mt-2 border-t border-hairline pt-3 text-sm text-ink-secondary">{expiresLabel(invite.expiresAt)} · Un solo uso.</p>
        </div>
      )}
      <WriteIssue message={write.error?.message} ambiguous={!!write.pending} />
    </WorkspaceDialog>
  );
}

type AccountStage = 'profile' | 'edit' | 'review' | 'suspend' | 'reactivate';

export function StaffAccountDialog({ account, currentAccountId, activeAdminCount, channels, schoolId, canWrite,
  onClose, onCommitted, onReload, onAccessFailure }: DialogProps & {
  account: StaffAccountView; currentAccountId: string; activeAdminCount: number; channels: StaffChannels;
}) {
  const [stage, setStage] = useState<AccountStage>('profile');
  const [operations, setOperations] = useState(false);
  const currentRoles = managedStaffRoles(account.roles);
  const [roles, setRoles] = useState(currentRoles);
  const [reason, setReason] = useState('');
  const write = useStaffWrite<StaffAccountView>(onCommitted, onAccessFailure);
  const state = account.active ? 'active' : 'suspended';
  const self = account.id === currentAccountId;
  const guardian = account.roles.includes('GUARDIAN');
  const lastAdmin = account.active && account.roles.includes('ADMIN') && activeAdminCount <= 1;
  const protectAdmin = self || lastAdmin;
  const canSuspend = canWrite && !protectAdmin;
  const changed = roles.length > 0 && !sameRoles(roles, currentRoles) && (!protectAdmin || roles.includes('ADMIN'));
  const blockedReason = self ? 'Tu cuenta debe conservar el acceso de administrador.'
    : lastAdmin ? 'El colegio debe conservar al menos un administrador activo.' : undefined;

  function selectStage(next: AccountStage) {
    if (write.locked) return;
    setReason('');
    write.clearError();
    setStage(next);
  }

  function save() {
    if (!canWrite || reason.trim().length < 10 || write.locked) return;
    const common = { expectedVersion: account.version, reason: reason.trim() };
    if (stage === 'review' && changed) write.submit(() => prepareStaffPatch(schoolId, account.id, { ...common, roles }));
    if (stage === 'suspend' && account.active && canSuspend) write.submit(() => prepareStaffPatch(schoolId, account.id, { ...common, active: false }));
    if (stage === 'reactivate' && !account.active) write.submit(() => prepareStaffPatch(schoolId, account.id, { ...common, active: true }));
  }

  const close = () => { if (write.mayClose()) onClose(); };
  if (write.result) {
    const title = stage === 'suspend' ? 'Acceso suspendido' : stage === 'reactivate' ? 'Cuenta reactivada' : 'Acceso actualizado';
    return <StaffSaved title={title} subtitle={write.result.displayName} onClose={onClose} />;
  }

  const title = {
    profile: account.displayName, edit: 'Editar acceso', review: 'Revisar cambios de acceso',
    suspend: 'Suspender acceso', reactivate: 'Reactivar cuenta',
  }[stage];
  const outdated = !write.pending && (write.error?.status === 409 || write.error?.status === 404);
  const confirmAction = stage === 'suspend' ? 'Suspender acceso' : stage === 'reactivate' ? 'Reactivar cuenta' : 'Confirmar y guardar';
  let actions: ReactNode;
  if (write.pending) actions = <RetryWrite busy={write.busy} onRetry={write.retry} />;
  else if (outdated) actions = <button type="button" className={workspacePrimary} onClick={() => { onReload(); close(); }}>Actualizar directorio</button>;
  else if (stage === 'profile') actions = <>
    <button type="button" className={workspaceQuiet} onClick={close}>Cerrar</button>
    {!operations && <>
      {account.active ? <button type="button" className={workspaceButton} disabled={!canSuspend} title={blockedReason} onClick={() => selectStage('suspend')}>Suspender acceso</button>
        : <button type="button" className={workspaceButton} disabled={!canWrite} onClick={() => selectStage('reactivate')}>Reactivar cuenta</button>}
      <button type="button" className={workspacePrimary} disabled={!canWrite} onClick={() => { setRoles(currentRoles); selectStage('edit'); }}>Editar acceso</button>
    </>}
  </>;
  else if (stage === 'edit') actions = <>
    <button type="button" className={workspaceButton} onClick={() => selectStage('profile')}>Volver</button>
    <button type="button" className={workspacePrimary} disabled={!changed || !canWrite} onClick={() => selectStage('review')}>Revisar cambios</button>
  </>;
  else actions = <>
    <button type="button" className={workspaceButton} disabled={write.busy} onClick={() => selectStage(stage === 'review' ? 'edit' : 'profile')}>
      {stage === 'review' ? 'Volver a editar' : 'Volver'}
    </button>
    <button type="button" className={workspacePrimary} disabled={!canWrite || write.busy || reason.trim().length < 10 || (stage === 'suspend' && !canSuspend)} onClick={save}>
      {write.busy ? 'Guardando…' : confirmAction}
    </button>
  </>;

  return (
    <WorkspaceDialog title={title} subtitle={stage === 'profile' ? account.email : account.displayName + ' · ' + account.email}
      identity={stage === 'profile' ? <StaffAvatar name={account.displayName} status={state} large /> : undefined}
      actions={actions} onClose={close} busy={write.busy} locked={write.locked}>
      {stage === 'profile' ? (
        <div className="grid gap-4">
          <div role="group" aria-label="Información de la cuenta" className="flex flex-wrap gap-1.5 border-b border-hairline pb-3">
            {['Acceso', 'Operación del día'].map((label, index) => (
              <button type="button" key={label} aria-pressed={operations === !!index}
                className={workspaceQuiet + (operations === !!index ? ' bg-wine-soft' : ' text-ink-secondary')}
                onClick={() => setOperations(!!index)}>{label}</button>
            ))}
          </div>
          {operations ? <StaffDayAccess account={account} channels={channels} /> : <>
            <div className="grid gap-2"><h3 className="text-sm font-semibold">Roles activos</h3><RolePills roles={currentRoles} /></div>
            <div className="grid justify-items-start gap-2"><h3 className="text-sm font-semibold">Estado de la cuenta</h3><StaffStatusPill status={state} /></div>
            {guardian && <p className="text-xs text-ink-muted">También es apoderado. Sus vínculos se gestionan en Apoderados y vínculos.</p>}
            {account.roles.includes('ADMIN') && !account.mfaEnabled && <p className="text-xs text-ink-muted">Segundo factor pendiente.</p>}
          </>}
        </div>
      ) : stage === 'edit' ? (
        <StaffRoleChoices roles={roles} onChange={setRoles} self={protectAdmin} />
      ) : (
        <div className="grid gap-4">
          {stage === 'review' ? <>
            <div className="grid gap-2"><h3 className="text-xs font-semibold text-ink-muted">Roles actuales</h3><RolePills roles={currentRoles} /></div>
            <div className="grid gap-2 border-t border-hairline pt-3"><h3 className="text-xs font-semibold text-ink-muted">Roles después del cambio</h3><RolePills roles={roles} /></div>
            {currentRoles.some(role => !roles.includes(role)) && <Consequence>La retirada de un rol cerrará las sesiones abiertas de esta cuenta.</Consequence>}
          </> : stage === 'suspend' ? (
            <Consequence>Se cerrarán las sesiones y se bloqueará el acceso de esta cuenta.{guardian ? ' Esto incluye el acceso de apoderado.' : ''}</Consequence>
          ) : <Consequence>La cuenta podrá volver a ingresar con sus roles vigentes.</Consequence>}
          <label className={staffFieldLabel}>Motivo del cambio
            <textarea className={staffField} value={reason} rows={2} minLength={10} maxLength={1000} required
              disabled={write.locked || !canWrite} onChange={event => setReason(event.target.value)} />
            <span className="font-normal text-ink-muted">Mínimo 10 caracteres.</span>
          </label>
        </div>
      )}
      <WriteIssue message={write.error?.message} ambiguous={!!write.pending} />
    </WorkspaceDialog>
  );
}
