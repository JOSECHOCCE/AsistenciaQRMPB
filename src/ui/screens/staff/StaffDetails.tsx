import { ClipboardCheck, DoorOpen, ShieldCheck } from 'lucide-react';
import type { StaffAccountView, StaffRoleEnum } from '@/server/contracts/dtos/auth';
import { managedStaffRoles } from './staff-api';

export const roleOrder = ['TEACHER', 'CONTROL_STAFF', 'ADMIN'] as const;
export const roleLabels: Record<StaffRoleEnum, string> = {
  TEACHER: 'Docente', CONTROL_STAFF: 'Control de puerta', ADMIN: 'Administrador',
};
const roleDetails = {
  TEACHER: { icon: ClipboardCheck, detail: 'Registra asistencia en las secciones disponibles.' },
  CONTROL_STAFF: { icon: DoorOpen, detail: 'Opera los puntos y turnos de puerta de la jornada.' },
  ADMIN: { icon: ShieldCheck, detail: 'Gestiona el colegio. Requiere segundo factor.' },
};
export const staffField = 'min-h-10 w-full min-w-0 rounded-lg border border-hairline bg-surface px-3 py-2 text-sm font-normal text-ink outline-none focus:border-wine focus:ring-2 focus:ring-wine/20';
export const staffFieldLabel = 'grid gap-2 text-xs font-semibold text-ink-secondary';
export const staffStatuses = {
  active: { label: 'Activa', tone: 'bg-[#ebf5ee] text-[#1f5432]' },
  suspended: { label: 'Suspendida', tone: 'bg-[#fcecef] text-[#8c1d35]' },
  invited: { label: 'Invitación pendiente', tone: 'bg-[#fdf3e3] text-[#784a0f]' },
} as const;
export type StaffStatus = keyof typeof staffStatuses;

export function StaffStatusPill({ status }: { status: StaffStatus }) {
  const state = staffStatuses[status];
  return <span className={'inline-flex whitespace-nowrap rounded-full px-2.5 py-1 text-[11px] font-semibold ' + state.tone}>{state.label}</span>;
}

export function StaffAvatar({ name, status, large = false }: { name: string; status: StaffStatus; large?: boolean }) {
  const initials = name.trim().split(/\s+/u).slice(0, 2).map(word => Array.from(word)[0]).join('').toLocaleUpperCase('es-PE');
  const style = status === 'suspended' ? 'bg-[#f1eae7] text-[#705951]' : status === 'invited'
    ? 'bg-[#faf0e3] text-[#704a1e]' : 'bg-wine-soft text-wine';
  return <span aria-hidden="true" className={'grid shrink-0 place-items-center rounded-full font-semibold ' + (large ? 'size-11 text-sm ' : 'size-9 text-xs ') + style}>{initials}</span>;
}

export function RolePills({ roles }: { roles: readonly StaffRoleEnum[] }) {
  if (!roles.length) return <span className="text-sm text-ink-muted">Sin roles de personal vigentes</span>;
  return <ul className="flex flex-wrap gap-2">
    {roles.map(role => <li key={role} className={'rounded-full px-2.5 py-1 text-xs font-semibold ' +
      (role === 'ADMIN' ? 'bg-wine-soft text-wine' : 'bg-subtle text-ink-secondary')}>{roleLabels[role]}</li>)}
  </ul>;
}

export function StaffRoleChoices({ roles, onChange, self = false }: {
  roles: StaffRoleEnum[]; onChange: (roles: StaffRoleEnum[]) => void; self?: boolean;
}) {
  return (
    <fieldset className="grid gap-2">
      <legend className="mb-2 text-sm font-semibold">Roles en el colegio</legend>
      {roleOrder.map(role => {
        const checked = roles.includes(role);
        const { icon: Icon, detail } = roleDetails[role];
        return <label key={role} className={'flex min-h-[52px] items-center gap-3 rounded-lg border px-3 py-2 ' +
          (checked ? 'border-wine/25 bg-wine-soft' : 'border-hairline hover:bg-tint')}>
          <input type="checkbox" className="size-4 shrink-0 accent-wine" checked={checked} disabled={self && role === 'ADMIN'}
            onChange={event => onChange(event.target.checked ? [...roles, role] : roles.filter(item => item !== role))} />
          <span className="min-w-0 flex-1">
            <strong className="block text-[13px]">{roleLabels[role]}</strong>
            <span className="block text-xs text-ink-secondary">{detail}</span>
          </span>
          <Icon size={16} className="shrink-0 text-wine" aria-hidden="true" />
        </label>;
      })}
    </fieldset>
  );
}

export type StaffChannels = { gate: boolean; classroom: boolean };

export function staffOperations(account: StaffAccountView, channels: StaffChannels) {
  const roles = managedStaffRoles(account.roles);
  return [
    {
      role: 'TEACHER', title: 'Asistencia en aula', short: 'Aula', detail: 'Secciones disponibles de la jornada',
      state: !account.active ? 'Suspendida' : channels.classroom ? 'Por rol vigente' : 'Canal deshabilitado',
      enabled: account.active && channels.classroom,
    },
    {
      role: 'CONTROL_STAFF', title: 'Control de puerta', short: 'Puerta', detail: 'Puntos y turnos activos',
      state: !account.active ? 'Suspendida' : channels.gate ? 'Por rol vigente' : 'Canal deshabilitado',
      enabled: account.active && channels.gate,
    },
    {
      role: 'ADMIN', title: 'Administración del colegio', short: 'Dirección', detail: 'Configuración y supervisión',
      state: !account.active ? 'Suspendida' : account.mfaEnabled ? 'Segundo factor activo' : 'Segundo factor pendiente',
      enabled: account.active && account.mfaEnabled,
    },
  ].filter(item => (item.role !== 'TEACHER' || channels.classroom) && roles.some(role => role === item.role));
}

export function StaffDayAccess({ account, channels }: { account: StaffAccountView; channels: StaffChannels }) {
  const operations = staffOperations(account, channels);
  if (!operations.length) return <p className="text-sm text-ink-secondary">La cuenta no tiene acceso operativo para esta jornada.</p>;
  return <ul className="divide-y divide-hairline">
    {operations.map(item => {
      const Icon = roleDetails[item.role as StaffRoleEnum].icon;
      return <li key={item.role} className="flex flex-wrap items-start gap-3 py-3 first:pt-0">
        <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-wine-soft text-wine"><Icon size={17} aria-hidden="true" /></span>
        <div className="min-w-[10rem] flex-1">
          <h3 className="text-sm font-semibold">{item.title}</h3>
          <p className="text-[13px] text-ink-secondary">{item.detail}</p>
          {item.role === 'TEACHER' && <p className="mt-1 text-xs text-ink-muted">Hasta una lista abierta a la vez.</p>}
        </div>
        <span className={'rounded-full px-2.5 py-1 text-[11px] font-semibold ' + (item.enabled ? 'bg-[#ebf5ee] text-[#1f5432]' : 'bg-subtle text-ink-secondary')}>{item.state}</span>
      </li>;
    })}
  </ul>;
}
