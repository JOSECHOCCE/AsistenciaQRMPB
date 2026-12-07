'use client';

import React, { useEffect, useRef, useState } from 'react';
import { LoadingCaption, LoadingState } from './LoadingState';
import type { WorkspaceRole, WorkspaceSchool } from '@/ui/lib/workspace-api';

export type EmbeddedModuleKey =
  | 'supervision'
  | 'gate'
  | 'classroom'
  | 'roster'
  | 'imports'
  | 'credentials'
  | 'families'
  | 'portal';

export interface ClassroomSessionAction {
  sessionId: string;
  action: 'admin-inspect' | 'ask-start' | 'admin-takeover' | 'admin-reopen';
}

export interface SupervisionEntry {
  view: 'export' | 'review';
  channel: 'GATE' | 'CLASS';
  schoolDay: string;
  today: string;
  levelId: string;
  levelName: string;
  sectionId?: string;
  sectionLabel?: string;
}

function connectClassroomAction(root: HTMLElement, entry: ClassroomSessionAction, onReturn?: () => void) {
  // Open the existing list or confirmation flow. The legacy module still owns the operation.
  const stopLooking = () => {
    observer.disconnect();
    window.clearTimeout(expiration);
  };
  const open = () => {
    const buttons = root.querySelectorAll<HTMLButtonElement>('button[data-action][data-session-id]');
    const target = Array.from(buttons).find((button) =>
      button.dataset.action === entry.action && button.dataset.sessionId === entry.sessionId && !button.disabled);
    if (target) {
      stopLooking();
      target.click();
    } else if (root.querySelector('table')) stopLooking();
  };
  const observer = new MutationObserver(open);
  const expiration = window.setTimeout(stopLooking, 12_000);
  const handleBack = (event: MouseEvent) => {
    stopLooking();
    if (event.target instanceof Element && event.target.closest('button[data-action="admin-back"]')) onReturn?.();
  };
  root.addEventListener('click', handleBack);
  observer.observe(root, { childList: true, subtree: true });
  open();
  return () => {
    stopLooking();
    root.removeEventListener('click', handleBack);
  };
}

interface ModuleAssetSpec {
  styles: string[];
  scripts: string[];
  globalName: string;
}

const MODULE_ASSETS: Record<EmbeddedModuleKey, ModuleAssetSpec> = {
  supervision: {
    styles: ['/workspace/supervision.css?v=2', '/workspace/admin_polish.css?v=1'],
    scripts: ['/workspace/supervision.js?v=b00e51db8544'],
    globalName: 'SchoolSupervision',
  },
  gate: {
    styles: ['/workspace/gate.css?v=1', '/workspace/gate_polish.css?v=1'],
    scripts: ['/workspace/gate.js?v=1'],
    globalName: 'SchoolGate',
  },
  classroom: {
    styles: ['/workspace/classroom.css?v=2', '/workspace/classroom_polish.css?v=1'],
    scripts: ['/workspace/classroom.js?v=f8e31dfbb45a'],
    globalName: 'SchoolClassroom',
  },
  roster: {
    styles: ['/workspace/roster.css?v=2107503e890c', '/workspace/admin_polish.css?v=1'],
    scripts: ['/workspace/roster.js?v=5d03ff97bd1d'],
    globalName: 'SchoolRoster',
  },
  imports: {
    styles: ['/workspace/import_kit.css?v=72d31eb57eff', '/workspace/imports.css?v=24468c85b942', '/workspace/admin_polish.css?v=1'],
    scripts: ['/workspace/import_kit.js?v=2d51cc73d0ba', '/workspace/imports.js?v=13d1e297787c'],
    globalName: 'SchoolImports',
  },
  credentials: {
    styles: ['/workspace/credentials.css?v=cbd21e595b5e', '/workspace/admin_polish.css?v=1'],
    scripts: ['/workspace/credentials.js?v=e9157439c1d5'],
    globalName: 'SchoolCredentials',
  },
  families: {
    styles: ['/workspace/families.css?v=42af350113ec', '/workspace/admin_polish.css?v=1'],
    scripts: ['/workspace/families.js?v=18357f646f93'],
    globalName: 'SchoolFamilies',
  },
  portal: {
    styles: ['/workspace/portal.css?v=1', '/workspace/portal_polish.css?v=1'],
    scripts: ['/workspace/portal.js?v=8256d0e3f291'],
    globalName: 'SchoolPortal',
  },
};

const loadedStyles = new Set<string>();
const loadedScripts = new Map<string, Promise<void>>();

function ensureStylesheet(href: string): void {
  if (loadedStyles.has(href)) return;
  if (document.querySelector(`link[data-ws-asset="${href}"]`)) {
    loadedStyles.add(href);
    return;
  }
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = href;
  link.dataset.wsAsset = href;
  document.head.appendChild(link);
  loadedStyles.add(href);
}

function ensureScript(src: string): Promise<void> {
  const existing = loadedScripts.get(src);
  if (existing) return existing;
  const promise = new Promise<void>((resolve, reject) => {
    const found = document.querySelector(`script[data-ws-asset="${src}"]`) as HTMLScriptElement | null;
    if (found && found.dataset.loaded === '1') {
      resolve();
      return;
    }
    const script = document.createElement('script');
    script.src = src;
    script.async = false;
    script.dataset.wsAsset = src;
    script.onload = () => {
      script.dataset.loaded = '1';
      resolve();
    };
    script.onerror = () => reject(new Error(`No se pudo cargar ${src}`));
    document.head.appendChild(script);
  });
  loadedScripts.set(src, promise);
  return promise;
}

export type PortalView = 'hoy' | 'calendario' | 'historial' | 'perfil';

interface ModuleController {
  dispose?: () => void;
  reload?: () => Promise<void>;
  setView?: (view: string, studentId?: string) => void;
}

interface WorkspaceModuleHostProps {
  moduleKey: EmbeddedModuleKey;
  school: WorkspaceSchool;
  role: WorkspaceRole;
  refreshToken: number;
  portalView?: PortalView;
  portalStudentId?: string;
  initialYearId?: string;
  onAccessFailure: (status: 'expired' | 'forbidden') => void;
  classroomAction?: ClassroomSessionAction;
  onReturnToClassroomMonitor?: () => void;
  onOpenStudent?: (code: string, studentId: string) => void;
  onOpenImport?: (yearId?: string) => void;
  onEnrollmentAction?: (mode: 'create' | 'transfer', context: import('@/ui/screens/roster-enrollment').RosterActionContext) => void;
  onRosterYearChange?: (yearId: string) => void;
  onBackToRoster?: (confirmed: boolean, yearId?: string) => void;
  onNavigatePortal?: (view: PortalView) => void;
  onPortalPendingBadge?: (count: number) => void;
  onPortalStudentChange?: (studentId: string) => void;
  onChannelsUpdated?: (ch: { gateEnabled?: boolean; classEnabled?: boolean }) => void;
  supervisionEntry?: SupervisionEntry;
  onSupervisionClose?: () => void;
}

export function WorkspaceModuleHost({
  moduleKey,
  school,
  role,
  refreshToken,
  portalView = 'hoy',
  portalStudentId,
  initialYearId,
  onAccessFailure,
  onOpenStudent,
  onOpenImport,
  onEnrollmentAction,
  onRosterYearChange,
  onBackToRoster,
  onNavigatePortal,
  onPortalPendingBadge,
  onPortalStudentChange,
  onChannelsUpdated,
  classroomAction,
  onReturnToClassroomMonitor,
  supervisionEntry,
  onSupervisionClose,
}: WorkspaceModuleHostProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const controllerRef = useRef<ModuleController | null>(null);
  const portalLocation = useRef({ view: portalView, studentId: portalStudentId });
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    portalLocation.current = { view: portalView, studentId: portalStudentId };
    if (moduleKey === 'portal') controllerRef.current?.setView?.(portalView, portalStudentId);
  }, [moduleKey, portalView, portalStudentId]);

  useEffect(() => {
    let cancelled = false;
    let disconnectClassroomAction: (() => void) | undefined;
    const spec = MODULE_ASSETS[moduleKey];
    setLoading(true);
    setLoadError(null);

    for (const href of spec.styles) ensureStylesheet(href);

    (async () => {
      try {
        for (const src of spec.scripts) {
          await ensureScript(src);
        }
        if (cancelled || !hostRef.current) return;
        const win = window as unknown as Record<string, { mount?: (opts: Record<string, unknown>) => ModuleController }>;
        const mod = win[spec.globalName];
        if (!mod || typeof mod.mount !== 'function') {
          throw new Error(`El módulo ${spec.globalName} no está disponible.`);
        }

        hostRef.current.replaceChildren();
        const fetcher = window.fetch.bind(window);
        const common = {
          root: hostRef.current,
          doc: document,
          schoolId: school.id,
          day: school.day,
          role,
          fetcher,
          onAccessFailure,
        };

        let ctrl: ModuleController | null = null;
        if (moduleKey === 'supervision') {
          ctrl = mod.mount({ ...common, school, supervisionEntry, onSupervisionClose });
        } else if (moduleKey === 'gate' || moduleKey === 'classroom') {
          ctrl = mod.mount({ ...common, onChannelsUpdated });
        } else if (moduleKey === 'roster') {
          ctrl = mod.mount({ ...common, initialYearId, onOpenStudent, onOpenImport, onEnrollmentAction, onRosterYearChange });
        } else if (moduleKey === 'imports') {
          ctrl = mod.mount({ ...common, initialYearId: initialYearId || '', onBackToRoster });
        } else if (moduleKey === 'portal') {
          const { view, studentId } = portalLocation.current;
          const initialStudentId = studentId ?? school.contexts.find((context) => context.role === 'GUARDIAN')?.id ?? '';
          ctrl = mod.mount({
            ...common,
            initialView: view,
            initialStudentId,
            onNavigatePage: onNavigatePortal,
            onPendingBadge: onPortalPendingBadge,
            onStudentChange: onPortalStudentChange,
          });
        } else {
          ctrl = mod.mount(common);
        }

        controllerRef.current = ctrl;
        if (moduleKey === 'classroom' && role === 'ADMIN' && classroomAction) {
          disconnectClassroomAction = connectClassroomAction(hostRef.current, classroomAction, onReturnToClassroomMonitor);
        }
        setLoading(false);
      } catch (err) {
        if (!cancelled) {
          setLoadError(err instanceof Error ? err.message : 'No se pudo iniciar la pantalla.');
          setLoading(false);
        }
      }
    })();

    return () => {
      cancelled = true;
      disconnectClassroomAction?.();
      try {
        controllerRef.current?.dispose?.();
      } catch {
        // ignore dispose errors
      }
      controllerRef.current = null;
    };
  }, [moduleKey, school.id, role, classroomAction, onReturnToClassroomMonitor, supervisionEntry, onSupervisionClose]);

  // Trigger reload when user clicks topbar refresh
  useEffect(() => {
    if (refreshToken > 0 && controllerRef.current?.reload) {
      void controllerRef.current.reload();
    }
  }, [refreshToken]);

  const exportOnly = moduleKey === 'supervision' && supervisionEntry?.view === 'export';
  return (
    <div className={exportOnly ? 'relative' : 'relative min-h-[320px]'}>
      {loading && (exportOnly
        ? <LoadingCaption label="Preparando exportación…" />
        : <LoadingState label="Cargando módulo…" />
      )}
      {loadError && (
        <div role="alert" className="glass-sheet rounded-[24px] p-8 text-sm text-rose-800">
          {loadError}
          {exportOnly && <button type="button" className="ml-3 min-h-10 underline" onClick={onSupervisionClose}>Cerrar</button>}
        </div>
      )}
      <div
        ref={hostRef}
        className={`glass-module-host ${loading && !exportOnly ? 'hidden' : 'block'}`}
      />
    </div>
  );
}
