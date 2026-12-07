'use client';

import { LoadingCaption } from '../components/LoadingState';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import dynamic from 'next/dynamic';
import Image from 'next/image';
import {
  Calendar,
  CalendarClock,
  ClipboardCheck,
  Clock,
  DoorOpen,
  History,
  LayoutDashboard,
  LogIn,
  LogOut,
  Menu,
  RefreshCw,
  Search,
  ShieldCheck,
  User,
  UserCog,
  Users,
  X,
} from 'lucide-react';
import {
  fetchWorkspace,
  logoutWorkspace,
  type WorkspacePayload,
  type WorkspaceRole,
  type WorkspaceSchool,
} from '@/ui/lib/workspace-api';
import { CommandPalette } from '@/ui/components/CommandPalette';
import { AdminHomeScreen } from '@/ui/screens/AdminHomeScreen';
import { GateScreen } from '@/ui/screens/GateScreen';
import { ReportsScreen } from '@/ui/screens/ReportsScreen';
import { StudentsScreen, type StudentsTab } from '@/ui/screens/StudentsScreen';
import { CalendarScreen } from '@/ui/screens/calendar/CalendarScreen';
import { FamilyPortalWorkspace } from '@/ui/screens/family/FamilyPortalWorkspace';
import { StaffScreen } from '@/ui/screens/staff/StaffScreen';

const TeacherClassroomScreen = dynamic(() => import('@/ui/screens/classroom/TeacherClassroomScreen').then(module => module.TeacherClassroomScreen));
const AdminClassroomScreen = dynamic(() => import('@/ui/screens/AdminClassroomScreen').then(module => module.AdminClassroomScreen));
const WorkspaceModuleHost = dynamic(() => import('@/ui/components/WorkspaceModuleHost').then(module => module.WorkspaceModuleHost));

type ActiveSection =
  | 'inicio'
  | 'puerta'
  | 'aula'
  | 'supervision'
  | 'estudiantes'
  | 'horarios'
  | 'personal'
  | 'hoy'
  | 'calendario'
  | 'historial'
  | 'perfil';

const ROLE_LABELS: Record<WorkspaceRole, string> = {
  ADMIN: 'Administrador',
  TEACHER: 'Docente',
  CONTROL_STAFF: 'Control de puerta',
  GUARDIAN: 'Apoderado',
};

const SECTION_LABELS: Record<ActiveSection, string> = {
  inicio: 'Inicio',
  puerta: 'Control de puerta',
  aula: 'Asistencia en aula',
  supervision: 'Reportes',
  estudiantes: 'Estudiantes',
  horarios: 'Horarios y calendario',
  personal: 'Personal del colegio',
  hoy: 'Hoy',
  calendario: 'Calendario',
  historial: 'Historial',
  perfil: 'Mis datos',
};

function hasStaffClassroom(school: WorkspaceSchool): boolean {
  return school.classEnabled !== false && school.contexts.some(context =>
    context.role === 'CONTROL_STAFF' && context.capabilities.includes('classroom'));
}

function defaultSectionForRole(role: WorkspaceRole, school: WorkspaceSchool): ActiveSection {
  if (role === 'ADMIN') return 'inicio';
  if (role === 'CONTROL_STAFF') return school.gateEnabled === false && hasStaffClassroom(school) ? 'aula' : 'puerta';
  if (role === 'TEACHER') {
    if (school.classEnabled !== false) return 'aula';
    return navigationItemsForRole(school, role)[0]?.id ?? 'inicio';
  }
  return 'hoy';
}

function navigationItemsForRole(school: WorkspaceSchool | null, role: WorkspaceRole, portalBadge = 0) {
  if (!school) return [];
  const gateEnabled = school.gateEnabled !== false;
  const classEnabled = school.classEnabled !== false;

  if (role === 'ADMIN') {
    const items = [{ id: 'inicio' as ActiveSection, label: 'Inicio', icon: LayoutDashboard, badge: 0 }];
    items.push({ id: 'puerta', label: 'Control de puerta', icon: LogIn, badge: 0 });
    items.push({ id: 'aula', label: 'Monitor de aulas', icon: ClipboardCheck, badge: 0 });
    items.push(
      { id: 'supervision', label: 'Reportes', icon: ShieldCheck, badge: 0 },
      { id: 'estudiantes', label: 'Estudiantes', icon: Users, badge: 0 },
      { id: 'horarios', label: 'Horarios y calendario', icon: CalendarClock, badge: 0 },
      { id: 'personal', label: 'Personal del colegio', icon: UserCog, badge: 0 }
    );
    return items;
  }

  if (role === 'GUARDIAN') {
    return [
      { id: 'hoy' as ActiveSection, label: 'Hoy', icon: Clock, badge: 0 },
      { id: 'calendario' as ActiveSection, label: 'Calendario', icon: Calendar, badge: portalBadge },
      { id: 'historial' as ActiveSection, label: 'Historial', icon: History, badge: 0 },
      { id: 'perfil' as ActiveSection, label: 'Mis datos', icon: User, badge: 0 },
    ];
  }

  if (role === 'TEACHER') {
    const items: Array<{ id: ActiveSection; label: string; icon: typeof DoorOpen; badge: number }> = [];
    if (classEnabled) items.push({ id: 'aula', label: 'Asistencia en aula', icon: ClipboardCheck, badge: 0 });
    const hasGate = school.contexts.some((c) => c.role === 'TEACHER' && c.capabilities.includes('gate'));
    if (hasGate && gateEnabled) items.push({ id: 'puerta', label: 'Control de puerta', icon: DoorOpen, badge: 0 });
    return items;
  }

  if (!gateEnabled && hasStaffClassroom(school)) {
    return [{ id: 'aula' as ActiveSection, label: 'Asistencia en aula', icon: ClipboardCheck, badge: 0 }];
  }
  return [{ id: 'puerta' as ActiveSection, label: 'Control de puerta', icon: LogIn, badge: 0 }];
}

type WorkspaceView = {
  role: WorkspaceRole | null;
  section: ActiveSection;
  studentsTab: StudentsTab;
};

const STUDENTS_TABS: readonly StudentsTab[] = ['roster', 'import', 'credentials', 'guardians'];
const STUDENTS_DESTINATIONS = new Map<string, StudentsTab>([
  ['estudiantes', 'roster'],
  ['importar', 'import'],
  ['carnets', 'credentials'],
  ['familias', 'guardians'],
]);

function readSavedView(key: string): Partial<WorkspaceView> | null {
  try {
    const raw = window.sessionStorage.getItem(key);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function availableSection(school: WorkspaceSchool, role: WorkspaceRole, section: ActiveSection | undefined) {
  if (section === 'aula' && role === 'CONTROL_STAFF' && hasStaffClassroom(school)) return section;
  return navigationItemsForRole(school, role).find(item => item.id === section)?.id;
}

function WorkspaceBrand({ isFamily }: { isFamily: boolean }) {
  return (
    <div className="flex flex-col items-center text-center">
      <span className="grid size-11 place-items-center rounded-lg bg-[#f8eee3] p-1 lg:size-[52px]">
        <Image
          src="/workspace/school-crest.png"
          alt=""
          width={52}
          height={52}
          sizes="(min-width: 1024px) 52px, 44px"
          className="size-full object-contain mix-blend-multiply"
        />
      </span>
      <span className="mt-2.5 block font-serif text-xl font-medium leading-[1.12] tracking-[-0.02em] text-[#fffaf6] lg:text-[22px]">
        María Parado
        <br />
        de Bellido
      </span>
      <span className="mt-1.5 block text-xs text-[#f0d9cf]">
        {isFamily ? 'Portal familiar' : 'Asistencia escolar'}
      </span>
    </div>
  );
}

export function WorkspaceShell() {
  const [status, setStatus] = useState<'loading' | 'ready' | 'expired' | 'forbidden' | 'unavailable' | 'offline'>('loading');
  const [payload, setPayload] = useState<WorkspacePayload | null>(null);
  const [navigation, setNavigation] = useState<WorkspaceView & { storageKey: string | null }>({
    role: null,
    section: 'inicio',
    studentsTab: 'roster',
    storageKey: null,
  });
  const { role: activeRole, section: requestedSection, studentsTab } = navigation;
  const [pendingStudent, setPendingStudent] = useState<{ id: string } | null>(null);
  const [portalBadge, setPortalBadge] = useState(0);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [refreshToken, setRefreshToken] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);

  const loadSession = useCallback(async () => {
    setRefreshing(true);
    const res = await fetchWorkspace();
    setRefreshing(false);
    if (res.status !== 'ready') {
      setStatus(res.status);
      return;
    }
    const params = new URLSearchParams(window.location.search);
    const openCalendar = params.get('tab') === 'horarios';
    const linkedSchoolId = openCalendar ? params.get('schoolId') : null;
    const firstSchool = linkedSchoolId
      ? res.data.schools.find((item) => item.id === linkedSchoolId && item.roles.includes('ADMIN'))
      : res.data.schools[0];
    if (linkedSchoolId && !firstSchool) {
      setStatus('forbidden');
      return;
    }
    setPayload(linkedSchoolId && firstSchool ? { ...res.data, schools: [firstSchool] } : res.data);
    if (firstSchool) {
      const storageKey = `workspace-view:${res.data.accountId}:${firstSchool.id}`;
      const entry = window.performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined;
      const restored = entry?.type === 'reload' ? readSavedView(storageKey) : null;
      setNavigation((prev) => {
        if (prev.storageKey === storageKey && prev.role && firstSchool.roles.includes(prev.role)) return prev;

        const defaultRole = openCalendar && firstSchool.roles.includes('ADMIN')
          ? 'ADMIN' : firstSchool.roles[0] || null;
        const saved = prev.storageKey === null ? restored : null;
        const savedRole = firstSchool.roles.find(role => role === saved?.role);
        const nextRole = savedRole ?? defaultRole;
        const savedSection = savedRole ? availableSection(firstSchool, savedRole, saved?.section) : undefined;
        const defaultSection = nextRole ? defaultSectionForRole(nextRole, firstSchool) : 'inicio';
        return {
          storageKey,
          role: nextRole,
          section: savedSection ?? (!prev.storageKey && openCalendar && nextRole === 'ADMIN' ? 'horarios' : defaultSection),
          studentsTab: savedSection === 'estudiantes'
            ? (STUDENTS_TABS.find(tab => tab === saved?.studentsTab) ?? 'roster')
            : 'roster',
        };
      });
    }
    setStatus('ready');
    setRefreshToken((n) => n + 1);
  }, []);

  useEffect(() => {
    void loadSession();
  }, [loadSession]);

  useEffect(() => {
    const { storageKey, role, section, studentsTab } = navigation;
    if (status !== 'ready' || !storageKey || !role) return;
    try {
      window.sessionStorage.setItem(storageKey, JSON.stringify({ role, section, studentsTab }));
    } catch {
      // The workspace can still open when browser storage is disabled.
    }
  }, [navigation, status]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const school: WorkspaceSchool | null = payload?.schools?.[0] ?? null;
  const schoolId = school?.id;
  const role: WorkspaceRole = activeRole || school?.roles?.[0] || 'ADMIN';
  const classEnabled = school?.classEnabled !== false;
  const activeSection = school && (requestedSection === 'aula' || (role === 'TEACHER' && requestedSection === 'inicio'))
    ? availableSection(school, role, requestedSection) ?? defaultSectionForRole(role, school)
    : requestedSection;

  const navItems = useMemo(() => navigationItemsForRole(school, role, portalBadge), [school, role, portalBadge]);

  const initials = useMemo(() => {
    const name = payload?.displayName || '';
    return name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((p) => p[0])
      .join('')
      .toUpperCase();
  }, [payload?.displayName]);

  const handleNavigate = (target: string, extra?: { studentId?: string }) => {
    if (target === 'aula' && !classEnabled && role !== 'ADMIN') return;
    setMobileMenuOpen(false);
    setPendingStudent(extra?.studentId ? { id: extra.studentId } : null);

    const tab = STUDENTS_DESTINATIONS.get(target);
    setNavigation(prev => ({
      ...prev,
      section: tab ? 'estudiantes' : target as ActiveSection,
      studentsTab: tab ?? prev.studentsTab,
    }));
    window.scrollTo({ top: 0, behavior: 'auto' });
  };

  const handleChannelsUpdated = useCallback(
    (ch: { gateEnabled?: boolean; classEnabled?: boolean; version?: number }) => {
      const nextGate = ch.gateEnabled !== false;
      const nextClass = ch.classEnabled !== false;
      setPayload((prev) => {
        if (!prev || !schoolId) return prev;
        const target = prev.schools.find((s) => s.id === schoolId);
        const version = ch.version ?? target?.channelsVersion;
        if (target?.channelsVersion !== undefined && version !== undefined && version < target.channelsVersion) return prev;
        if (
          target &&
          (target.gateEnabled !== false) === nextGate &&
          (target.classEnabled !== false) === nextClass && target.channelsVersion === version
        ) {
          return prev;
        }
        return {
          ...prev,
          schools: prev.schools.map((s) =>
            s.id === schoolId
              ? {
                  ...s,
                  gateEnabled: nextGate,
                  classEnabled: nextClass,
                  channelsVersion: version,
                }
              : s
          ),
        };
      });
    },
    [schoolId]
  );

  useEffect(() => {
    if (status !== 'ready' || role !== 'TEACHER') return;
    function refreshOnReturn() {
      if (document.visibilityState === 'visible') void loadSession();
    }
    document.addEventListener('visibilitychange', refreshOnReturn);
    return () => document.removeEventListener('visibilitychange', refreshOnReturn);
  }, [loadSession, role, status]);

  const handleLogout = async () => {
    if (loggingOut) return;
    setLoggingOut(true);
    const ok = await logoutWorkspace();
    if (ok) {
      window.location.replace('/login');
    } else {
      setLoggingOut(false);
    }
  };

  if (status === 'loading') {
    return (
      <div className="workspace-ambient-bg flex min-h-screen items-center justify-center p-6">
        <div className="glass-sheet w-full max-w-md rounded-3xl p-8 text-center">
          <h1 className="font-serif text-2xl font-medium text-ink">Preparando tu espacio</h1>
          <LoadingCaption label="Verificando sesión institucional…" className="mt-2" />
        </div>
      </div>
    );
  }

  if (status !== 'ready' || !payload || !school) {
    return (
      <div className="workspace-ambient-bg flex min-h-screen items-center justify-center p-6">
        <div className="glass-sheet w-full max-w-md rounded-3xl p-8">
          <h1 className="font-serif text-2xl font-medium text-ink">
            {status === 'expired' ? 'Tu sesión ha terminado' : 'No pudimos conectar'}
          </h1>
          <p className="mt-2 text-sm text-ink-secondary">
            {status === 'expired'
              ? 'Vuelve a iniciar sesión para ingresar a tu espacio.'
              : 'Verifica tu conexión e intenta nuevamente.'}
          </p>
          <div className="mt-6">
            {status === 'expired' || status === 'forbidden' ? (
              <a
                href="/login"
                className="btn-shine-pro inline-flex items-center justify-center rounded-xl bg-wine px-4 py-2.5 text-sm font-semibold text-white hover:bg-wine-hover"
              >
                Ir a inicio de sesión
              </a>
            ) : (
              <button
                type="button"
                onClick={() => void loadSession()}
                className="rounded-xl bg-wine px-4 py-2.5 text-sm font-semibold text-white hover:bg-wine-hover"
              >
                Reintentar
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }

  const pageHeadingTitle =
    role === 'ADMIN' && activeSection === 'aula'
      ? 'Monitor de aulas'
      : SECTION_LABELS[activeSection] || 'Inicio';

  const roleSelector = school.roles.length > 1 && (
    <select
      value={role}
      onChange={(event) => {
        const next = school.roles.find((availableRole) => availableRole === event.target.value);
        if (!next) return;
        setNavigation((previous) => ({ ...previous, role: next, section: defaultSectionForRole(next, school) }));
        setMobileMenuOpen(false);
      }}
      aria-label="Cambiar perfil"
      className="min-h-11 w-full rounded-xl border border-white/15 bg-white/10 px-3 py-2 text-sm font-medium text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-peach lg:min-h-0 lg:text-xs"
    >
      {school.roles.map((availableRole) => (
        <option key={availableRole} value={availableRole} className="text-ink">
          {ROLE_LABELS[availableRole]}
        </option>
      ))}
    </select>
  );

  return (
    <div className="workspace-ambient-bg flex min-h-screen" data-role={role}>
      {/* Refined Burgundy Institutional Sidebar */}
      <aside className="sticky top-0 hidden h-screen w-[248px] shrink-0 flex-col border-r border-white/10 bg-gradient-to-b from-[#5d182d] via-[#481222] to-[#340b17] px-4 py-7 text-[#fff8f3] shadow-[4px_0_32px_-16px_rgba(52,11,23,0.45)] lg:flex">
        <a
          href="/"
          className="mb-5 block border-b border-white/12 px-2.5 pb-5 transition-opacity hover:opacity-90"
        >
          <WorkspaceBrand isFamily={role === 'GUARDIAN'} />
        </a>

        <nav aria-label="Navegación principal" className="flex-1 space-y-1 overflow-y-auto">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = activeSection === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => handleNavigate(item.id)}
                aria-current={active ? 'page' : undefined}
                className={`relative flex w-full items-center gap-3 rounded-xl px-3.5 py-2.5 text-left text-[13.5px] font-medium transition-colors ${
                  active
                    ? 'text-[#3c0e1c]'
                    : 'text-[#faece5]/82 hover:bg-white/[0.08] hover:text-white'
                }`}
              >
                {active && (
                  <motion.span
                    layoutId="sidebar-active-pill"
                    transition={{ type: 'spring', stiffness: 380, damping: 32 }}
                    className="absolute inset-0 rounded-xl bg-white/95 shadow-[0_8px_22px_-8px_rgba(18,3,8,0.45)]"
                  />
                )}
                <Icon
                  className={`relative z-10 h-[18px] w-[18px] shrink-0 ${
                    active ? 'text-wine' : 'text-peach/80'
                  }`}
                />
                <span className="relative z-10 flex-1 truncate">{item.label}</span>
                {item.badge > 0 && (
                  <span
                    className={`relative z-10 rounded-full px-2 py-0.5 text-[10px] font-bold ${
                      active ? 'bg-wine-soft text-wine' : 'bg-peach/25 text-peach'
                    }`}
                  >
                    {item.badge}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="mt-5 space-y-2 border-t border-white/12 pt-4">
          {roleSelector}
          <div className="flex items-center gap-2.5 rounded-2xl bg-white/[0.06] px-3 py-2.5 backdrop-blur-sm">
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-peach/20 text-xs font-bold text-peach">
              {initials}
            </span>
            <div className="min-w-0 flex-1">
              <p className="truncate text-xs font-semibold text-white">{payload.displayName}</p>
              <p className="text-[11px] text-peach/80">{ROLE_LABELS[role]}</p>
            </div>
          </div>
        </div>
      </aside>

      {/* Mobile Drawer */}
      <AnimatePresence>
        {mobileMenuOpen && (
          <div className="fixed inset-0 z-50 flex lg:hidden">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setMobileMenuOpen(false)}
              className="fixed inset-0 bg-[#1e1216]/40 backdrop-blur-xs"
            />
            <motion.aside
              initial={{ x: '-100%' }}
              animate={{ x: 0 }}
              exit={{ x: '-100%' }}
              transition={{ type: 'spring', stiffness: 320, damping: 32 }}
              className="relative z-10 flex h-full w-[268px] flex-col bg-gradient-to-b from-[#5d182d] to-[#340b17] p-5 text-[#fff8f3]"
            >
              <div className="relative mb-4 border-b border-white/12 px-10 pb-4">
                <WorkspaceBrand isFamily={role === 'GUARDIAN'} />
                <button
                  type="button"
                  onClick={() => setMobileMenuOpen(false)}
                  className="absolute -right-1 -top-1 grid size-11 place-items-center rounded-lg text-peach hover:bg-white/10"
                  aria-label="Cerrar menú"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>
              {roleSelector && (
                <div className="mb-4 space-y-2">
                  <p className="text-xs font-semibold text-peach">Cambiar perfil</p>
                  {roleSelector}
                </div>
              )}
              <nav aria-label="Navegación principal" className="min-h-0 flex-1 space-y-1 overflow-y-auto">
                {navItems.map((item) => {
                  const Icon = item.icon;
                  const active = activeSection === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => handleNavigate(item.id)}
                      aria-current={active ? 'page' : undefined}
                      className={`flex min-h-11 w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-sm font-medium ${
                        active ? 'bg-white/95 text-[#3c0e1c]' : 'text-[#faece5]/85 hover:bg-white/10'
                      }`}
                    >
                      <Icon className={`h-4 w-4 ${active ? 'text-wine' : 'text-peach/80'}`} />
                      <span>{item.label}</span>
                    </button>
                  );
                })}
              </nav>
            </motion.aside>
          </div>
        )}
      </AnimatePresence>

      {/* Main Luminous Area */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="glass-topbar sticky top-0 z-30">
          <div className="mx-auto flex h-[62px] max-w-[1280px] items-center justify-between gap-2 px-4 sm:gap-4 sm:px-8">
            <div className="flex min-w-0 items-center gap-2 sm:gap-3">
              <button
                type="button"
                onClick={() => setMobileMenuOpen(true)}
                className="glass-control inline-flex size-11 shrink-0 items-center justify-center rounded-xl text-ink lg:hidden"
                aria-label="Abrir navegación"
                aria-expanded={mobileMenuOpen}
              >
                <Menu className="h-4.5 w-4.5" />
              </button>
              <strong className="truncate text-sm font-semibold text-ink sm:hidden">{pageHeadingTitle}</strong>
              <div className="hidden items-center gap-2 text-xs text-ink-muted sm:flex">
                <span className="truncate">{school.name}</span>
                <span className="text-wine/25">/</span>
                <strong className="font-semibold text-ink">{pageHeadingTitle}</strong>
              </div>
            </div>

            <div className="flex shrink-0 items-center gap-1 sm:gap-2">
              {role === 'CONTROL_STAFF' && activeSection === 'puerta' && hasStaffClassroom(school) && (
                <button
                  type="button"
                  onClick={() => handleNavigate('aula')}
                  aria-label="Ir a asistencia en aula"
                  className="glass-control inline-flex h-11 w-11 items-center justify-center rounded-xl text-xs font-semibold text-ink-secondary hover:text-wine focus-visible:outline-2 focus-visible:outline-wine sm:w-auto sm:gap-1.5 sm:px-3 lg:h-9"
                >
                  <ClipboardCheck className="h-4.5 w-4.5 sm:h-3.5 sm:w-3.5" aria-hidden="true" />
                  <span className="hidden sm:inline">Asistencia en aula</span>
                </button>
              )}
              {role === 'ADMIN' && (
                <button
                  type="button"
                  onClick={() => setPaletteOpen(true)}
                  aria-label="Buscar estudiante o módulo"
                  className="glass-control flex h-11 w-11 items-center justify-center rounded-xl text-xs text-ink-muted transition-all hover:border-wine/25 hover:bg-white/95 hover:text-ink md:w-auto md:gap-2.5 md:px-3 lg:h-9"
                >
                  <Search className="h-3.5 w-3.5 text-wine" />
                  <span className="hidden md:inline">Buscar estudiante o módulo…</span>
                  <kbd className="hidden rounded-md bg-wine-soft/80 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-wine md:inline">
                    Ctrl K
                  </kbd>
                </button>
              )}

              <button
                type="button"
                onClick={() => void loadSession()}
                disabled={refreshing}
                title="Actualizar"
                aria-label="Actualizar"
                className="glass-control inline-flex size-11 items-center justify-center rounded-xl text-ink-secondary transition-colors hover:border-wine/25 hover:bg-white/95 hover:text-wine disabled:opacity-50 lg:size-9"
              >
                <RefreshCw className={`h-4 w-4 ${refreshing ? 'motion-safe:animate-spin' : ''}`} />
              </button>

              <button
                type="button"
                onClick={() => void handleLogout()}
                disabled={loggingOut}
                aria-label="Salir"
                className="glass-control inline-flex h-11 w-11 items-center justify-center rounded-xl text-xs font-semibold text-ink-secondary transition-colors hover:border-rose-200 hover:bg-rose-50/90 hover:text-rose-800 sm:w-auto sm:gap-1.5 sm:px-3 lg:h-9"
              >
                <LogOut className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Salir</span>
              </button>
            </div>
          </div>
        </header>

        <main className="w-full flex-1 px-5 pt-6 sm:px-8">
          <AnimatePresence mode="wait">
            {role === 'ADMIN' && activeSection === 'inicio' ? (
              <motion.div
                key="admin-home"
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -6 }}
                transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
              >
                <AdminHomeScreen
                  key={school.id}
                  school={school}
                  refreshToken={refreshToken}
                  onNavigateModule={handleNavigate}
                  onAccessFailure={setStatus}
                />
              </motion.div>
            ) : role === 'ADMIN' && activeSection === 'estudiantes' ? (
              <motion.div
                key="admin-students"
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -6 }}
                transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
              >
                <StudentsScreen
                  key={school.id}
                  school={school}
                  activeTab={studentsTab}
                  pendingStudent={pendingStudent}
                  refreshToken={refreshToken}
                  onChangeTab={(nextTab) => {
                    setPendingStudent(null);
                    setNavigation(prev => ({ ...prev, studentsTab: nextTab }));
                  }}
                  onAccessFailure={setStatus}
                />
              </motion.div>
            ) : activeSection === 'puerta' && role !== 'GUARDIAN' ? (
              <motion.div
                key="gate-console"
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -6 }}
                transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
              >
                <GateScreen
                  key={school.id + ":" + role}
                  school={school}
                  role={role}
                  refreshToken={refreshToken}
                  onAccessFailure={(st) => setStatus(st)}
                  onChannelsUpdated={handleChannelsUpdated}
                />
              </motion.div>
            ) : classEnabled && activeSection === 'aula' && role === 'TEACHER' ? (
              <motion.div
                key="teacher-classroom"
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -6 }}
                transition={{ duration: 0.2 }}
              >
                <TeacherClassroomScreen key={school.id + ':' + payload.accountId} schoolId={school.id}
                  accountId={payload.accountId} refreshToken={refreshToken} onAccessFailure={setStatus} onChannelsUpdated={handleChannelsUpdated} />
              </motion.div>
            ) : role === 'TEACHER' && !classEnabled ? (
              <section className="glass-sheet mx-auto max-w-xl rounded-2xl p-6" aria-labelledby="attendance-unavailable">
                <h1 id="attendance-unavailable" className="font-serif text-2xl text-ink">Asistencia en aula desactivada</h1>
              </section>
            ) : activeSection === 'supervision' && role === 'ADMIN' ? (
              <motion.div
                key="reports"
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -6 }}
                transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
                className="min-w-0"
              >
                <ReportsScreen key={school.id} school={school} refreshToken={refreshToken} onAccessFailure={setStatus}
                  onNavigateModule={handleNavigate} />
              </motion.div>
            ) : activeSection === 'horarios' && role === 'ADMIN' ? (
              <motion.div
                key="calendar"
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -6 }}
                transition={{ duration: 0.2 }}
                className="mx-auto max-w-[1220px] pb-12"
              >
                <CalendarScreen key={school.id} schoolId={school.id} schoolDay={school.day} classEnabled={classEnabled}
                  channelsVersion={school.channelsVersion} refreshToken={refreshToken} onAccessFailure={setStatus}
                  onChannelsUpdated={handleChannelsUpdated} onRefreshChannels={loadSession} />
              </motion.div>
            ) : activeSection === 'personal' && role === 'ADMIN' ? (
              <motion.div
                key="staff"
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -6 }}
                transition={{ duration: 0.2 }}
                className="mx-auto max-w-[1220px] pb-12"
              >
                <StaffScreen key={school.id} schoolId={school.id} refreshToken={refreshToken} onAccessFailure={setStatus}
                  channels={{ gate: school.gateEnabled !== false, classroom: school.classEnabled !== false }} />
              </motion.div>
            ) : role === 'GUARDIAN' ? (
              <motion.div
                key="guardian-portal"
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -6 }}
                transition={{ duration: 0.2 }}
                className="mx-auto max-w-[1220px] pb-12"
              >
                <FamilyPortalWorkspace
                  key={school.id + ':' + payload.accountId}
                  school={school}
                  refreshToken={refreshToken}
                  view={
                    activeSection === 'calendario' ||
                    activeSection === 'historial' ||
                    activeSection === 'perfil'
                      ? activeSection
                      : 'hoy'
                  }
                  onAccessFailure={setStatus}
                  onNavigate={handleNavigate}
                  onPendingBadge={setPortalBadge}
                />
              </motion.div>
            ) : (
              <motion.div
                key={`module-${activeSection}`}
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -6 }}
                transition={{ duration: 0.2 }}
                className={activeSection === 'aula' && role === 'ADMIN' ? 'mx-auto w-full max-w-[1360px]' : 'mx-auto max-w-[1220px] space-y-5 pb-12'}
              >
                {!(activeSection === 'aula' && role === 'ADMIN') && (
                  <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                    <h1 className="font-serif text-[30px] font-medium leading-tight tracking-[-0.03em] text-ink">
                      {pageHeadingTitle}
                    </h1>
                  </div>
                )}

                {activeSection === 'aula' && (role === 'ADMIN' ? (
                  <AdminClassroomScreen key={school.id} school={school} refreshToken={refreshToken}
                    onAccessFailure={setStatus} onChannelsUpdated={handleChannelsUpdated} onRefreshChannels={loadSession} />
                ) : classEnabled && (
                  <WorkspaceModuleHost
                    moduleKey="classroom"
                    school={school}
                    role={role}
                    refreshToken={refreshToken}
                    onAccessFailure={(st) => setStatus(st)}
                    onChannelsUpdated={handleChannelsUpdated}
                  />
                ))}
              </motion.div>
            )}
          </AnimatePresence>
        </main>
      </div>

      {role === 'ADMIN' && (
        <CommandPalette
          open={paletteOpen}
          onClose={() => setPaletteOpen(false)}
          schoolId={school.id}
          classEnabled={classEnabled}
          onNavigate={handleNavigate}
        />
      )}
    </div>
  );
}
