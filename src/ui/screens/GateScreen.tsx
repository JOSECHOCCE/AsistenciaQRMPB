'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  AlertCircle,
  CalendarClock,
  Camera,
  Check,
  ChevronRight,
  Clock,
  ClockAlert,
  DoorOpen,
  LockKeyhole,
  Plus,
  QrCode,
  ShieldCheck,
  SwitchCamera,
  X,
} from 'lucide-react';
import type { StructureItem, Year } from '@/server/contracts/dtos/structure';
import { LoadingCaption } from '@/ui/components/LoadingState';
import { SettingsDialog } from '@/ui/components/SettingsDialog';
import { newIdempotencyKey as newUuid } from '@/ui/lib/idempotency-key';
import type { WorkspaceRole, WorkspaceSchool } from '@/ui/lib/workspace-api';
import { soundFX } from '@/ui/lib/sound';
import { workspaceButton } from '@/ui/components/WorkspaceDialog';
import { GateOperatorConsole, GateOperatorVerification, type GatePunctuality } from './gate/GateOperatorConsole';

/* -------------------------------------------------------------------------- */
/* Types matching /api/v1/gate/* contracts                                    */
/* -------------------------------------------------------------------------- */

interface GateScheduleInfo {
  id: string;
  openTime?: string;
  lateFrom?: string;
  closeTime?: string;
}

interface GateDaySummary {
  id: string;
  schoolId: string;
  schoolDay: string;
  shiftId: string;
  state: 'OPEN' | 'CLOSING' | 'CLOSED' | 'CANCELLED';
  scheduleVersionId?: string | null;
  qualityStatus?: 'NORMAL' | 'REQUIRES_REVIEW' | 'CONTINGENCY';
  totalExpected: number;
  totalExempt: number;
  entriesCount?: number;
  openedAt?: string;
  closedAt?: string | null;
  version?: number;
}

interface GateShiftItem {
  id: string;
  name: string;
  levelName: string;
  isSchoolDay: boolean;
  dayReason?: string | null;
  schedule?: GateScheduleInfo | null;
  gateDay?: GateDaySummary | null;
}

interface GatePointItem {
  id: string;
  name: string;
  code: string;
}

interface ActiveScanContext {
  id: string;
  gatePointId: string;
  gateDayId: string;
  active: boolean;
}

interface ActiveScanPreview {
  id: string;
  targetId: string;
  student: {
    id: string;
    code: string;
    displayName: string;
    sectionLabel: string;
    photoUrl: string | null;
  };
  observedAt: string;
  expiresAt: string;
  punctualityMode?: string;
  suggestedPunctuality: 'ON_TIME' | 'LATE' | 'UNDETERMINED' | null;
  photoAvailable: boolean;
  version: number;
}

interface GateConsoleContextResponse {
  schoolDay: string;
  serverNow?: string;
  isAdmin: boolean;
  channels?: {
    gateEnabled: boolean;
    classEnabled: boolean;
    version: number;
  };
  gatePoints: GatePointItem[];
  shifts: GateShiftItem[];
  activeContext: ActiveScanContext | null;
  activePreview: ActiveScanPreview | null;
}

interface GateRosterItem {
  studentId: string;
  code: string;
  displayName: string;
  sectionLabel: string;
  status: 'ENTRY' | 'NO_ENTRY' | 'EXEMPT';
  punctuality: 'ON_TIME' | 'LATE' | 'UNDETERMINED' | null;
  method: 'QR' | 'MANUAL' | 'EXCEPTIONAL' | 'CONTINGENCY' | null;
  arrivalTime: string | null;
  exempt: boolean;
  exemptionReason: string | null;
}

interface GateEntriesResponse {
  gateDay: GateDaySummary;
  metrics: {
    expected: number;
    entries: number;
    onTime: number;
    late: number;
    noEntry: number;
    exempt: number;
  };
  items: GateRosterItem[];
}

interface ConfiguredGateSection {
  shiftId: string;
  sectionLabel: string;
}

interface GateSectionCatalog {
  schoolId: string;
  schoolDay: string;
  sections: ConfiguredGateSection[] | null;
}

interface BarcodeDetectorLike {
  detect(source: HTMLVideoElement): Promise<Array<{ rawValue?: string }>>;
}

export interface GateScreenProps {
  school: WorkspaceSchool;
  role: WorkspaceRole;
  refreshToken: number;
  onAccessFailure: (status: 'expired' | 'forbidden') => void;
  onChannelsUpdated?: (channels: { gateEnabled?: boolean; classEnabled?: boolean }) => void;
}

type StatusTab = 'ALL_ENTRIES' | 'MISSING' | 'LATE' | 'EXEMPT';

interface RosterFilter {
  gateDayId: string;
  gradeLabel: string;
  sectionLabel?: string;
}

const PROGRESS_TICKS = [
  { id: 'ON_TIME', label: 'A tiempo', tone: 'bg-[#2b7a4b]' },
  { id: 'LATE', label: 'Tardanza', tone: 'bg-[#c67b1b]' },
  { id: 'UNDETERMINED', label: 'Sin clasificación', tone: 'bg-ink-muted/60' },
  { id: 'NO_ENTRY', label: 'Sin ingreso', tone: 'bg-[#ba2645]' },
  { id: 'EXEMPT', label: 'Exento', tone: 'border border-ink-muted/60' },
] as const;

type ProgressCounts = Record<(typeof PROGRESS_TICKS)[number]['id'], number>;

interface SectionProgress {
  sectionLabel: string;
  sectionShort: string;
  expected: number;
  entries: number;
  counts: ProgressCounts;
}

interface GradeProgress {
  gradeLabel: string;
  gradeOrder: number;
  expected: number;
  entries: number;
  sections: Map<string, SectionProgress>;
}

const PUNCTUALITY_BADGES = {
  ON_TIME: { label: 'A tiempo', tone: 'bg-[#ebf5ee] text-[#1f5432]' },
  LATE: { label: 'Tardanza', tone: 'bg-[#faeee5] text-[#784a0f]' },
  UNDETERMINED: { label: 'Sin clasificación', tone: 'bg-subtle text-ink-secondary' },
};

const SHIFT_STATUS = {
  OPEN: { label: 'Turno abierto', tone: 'text-[#1f5432]', dot: 'bg-[#2b7a4b]' },
  CLOSING: { label: 'En cierre', tone: 'text-[#784a0f]', dot: 'bg-[#bd731f]' },
  CLOSED: { label: 'Turno cerrado', tone: 'text-ink-secondary', dot: 'bg-ink-muted' },
  CANCELLED: { label: 'Turno cancelado', tone: 'text-wine', dot: 'bg-wine' },
  UNOPENED: { label: 'Turno sin abrir', tone: 'text-ink-secondary', dot: 'bg-ink-muted' },
};

const actionSize = 'min-h-11 lg:min-h-10';
const toolbarAction = 'inline-flex min-h-11 items-center justify-center gap-2 rounded-lg px-3.5 py-1.5 text-sm font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-wine disabled:opacity-50 lg:min-h-[42px]';
const toolbarSecondary = 'border border-hairline bg-white/85 text-ink hover:border-wine/40 hover:bg-wine-soft/40 active:bg-wine-soft';
const rosterFilterFeedback = [
  'enabled:cursor-pointer disabled:text-ink-muted',
  'enabled:active:border-wine enabled:active:bg-wine/20 enabled:active:duration-75',
  'focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-wine',
  'transition-[background-color,border-color,color,translate] duration-150 ease-out',
  'motion-safe:enabled:active:translate-y-px motion-reduce:transition-none',
].join(' ');
const rosterFilterIdle = 'border-transparent text-ink enabled:hover:border-wine/65 enabled:hover:bg-wine-soft/85 enabled:hover:text-wine';
const gateIconSizes = { search: 20, refresh: 16 };

function GateDesignIcon({ name }: { name: keyof typeof gateIconSizes }) {
  const size = gateIconSizes[name];
  return <img src={`/workspace/gate-icons/${name}.svg`} width={size} height={size} alt="" className="shrink-0" />;
}

const MANUAL_REASONS = [
  { short: 'Olvidó carnet', full: 'Olvidó el carnet físico en domicilio' },
  { short: 'QR dañado', full: 'Código QR deteriorado o ilegible por cámara' },
  { short: 'En trámite', full: 'Reposición de carnet en trámite administrativo' },
] as const;

const EASE_POP: [number, number, number, number] = [0.16, 1, 0.3, 1];

/* -------------------------------------------------------------------------- */
/* Helpers                                                                    */
/* -------------------------------------------------------------------------- */

function isSafePreviewPhotoUrl(url: string | null | undefined, expectedSchoolId: string): url is string {
  if (typeof url !== 'string' || !url || typeof window === 'undefined') return false;
  try {
    const parsed = new URL(url, window.location.origin);
    return (
      parsed.origin === window.location.origin &&
      /^\/api\/v1\/gate\/previews\/[0-9a-f-]{36}\/photo$/i.test(parsed.pathname) &&
      parsed.searchParams.get('schoolId') === expectedSchoolId
    );
  } catch {
    return false;
  }
}

function formatLimaTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  try {
    return new Intl.DateTimeFormat('es-PE', {
      timeZone: 'America/Lima',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    }).format(d);
  } catch {
    return d.toISOString().slice(11, 19);
  }
}

function formatShortTime(hhmmss: string | null | undefined): string {
  return typeof hhmmss === 'string' && hhmmss.length >= 5 ? hhmmss.slice(0, 5) : '—';
}

/** Convierte "Mendoza Salas, Lucía" a "Lucía Mendoza Salas" para lectura fluida */
function formatNaturalName(displayName: string): string {
  const parts = displayName.split(',');
  if (parts.length === 2) {
    return `${parts[1].trim()} ${parts[0].trim()}`.trim();
  }
  return displayName.trim();
}

function getInitials(displayName: string): string {
  const natural = formatNaturalName(displayName);
  return natural
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() || '')
    .join('');
}

/** Separa `3.° Grado "B"` o `1.° Primaria · A` en { gradeLabel, sectionShort, cleanFull } */
function parseSectionParts(rawLabel: string): {
  gradeLabel: string;
  sectionShort: string;
  cleanFull: string;
  gradeOrder: number;
} {
  const trimmed = (rawLabel || '').trim();
  const quoteMatch = trimmed.match(/^(.*?)\s*["«]([^"»]*)["»]$/);
  let gradeLabel = trimmed;
  let sectionShort = 'Única';

  if (quoteMatch) {
    gradeLabel = quoteMatch[1].trim();
    sectionShort = quoteMatch[2].trim();
  } else if (trimmed.includes('·')) {
    const segs = trimmed.split('·').map((s) => s.trim()).filter(Boolean);
    if (segs.length >= 2) {
      sectionShort = segs[segs.length - 1];
      gradeLabel = segs.slice(0, -1).join(' · ');
    }
  } else {
    const tailMatch = trimmed.match(/^(.*\S)\s+([A-Z])$/);
    if (tailMatch) {
      gradeLabel = tailMatch[1].trim();
      sectionShort = tailMatch[2].trim();
    }
  }

  gradeLabel = gradeLabel.replace(/\s+/g, ' ').trim() || 'Sin grado';
  const numMatch = gradeLabel.match(/(\d+)/);
  sectionShort = sectionShort.replace(/^Secci[oó]n\s+/i, '');
  const sectionGrade = sectionShort.match(/^(\d+)\s*\.?\s*[°ºª]\s*/);
  if (sectionGrade && sectionGrade[1] === numMatch?.[1]) {
    sectionShort = sectionShort.slice(sectionGrade[0].length);
  }
  sectionShort = sectionShort.trim() || 'Única';
  const cleanFull = sectionShort === 'Única' ? gradeLabel : `${gradeLabel} · ${sectionShort}`;

  const num = numMatch ? parseInt(numMatch[1], 10) : 99;
  const isSec = /secundaria/i.test(gradeLabel) ? 100 : /inicial/i.test(gradeLabel) ? 0 : 10;
  return {
    gradeLabel,
    sectionShort,
    cleanFull,
    gradeOrder: isSec + num,
  };
}

async function readGateCatalog<T>(
  resource: 'academic-years' | 'structure',
  query: Record<string, string>,
  signal: AbortSignal
): Promise<T[]> {
  const params = new URLSearchParams({ ...query, limit: '100' });
  const items: T[] = [];
  let cursor: string | null = null;
  do {
    if (cursor) params.set('cursor', cursor);
    const response = await fetch(`/api/v1/${resource}?${params}`, {
      credentials: 'same-origin',
      cache: 'no-store',
      signal,
    });
    if (!response.ok) throw new Error('No se pudieron cargar los grados y secciones.');
    const page = (await response.json()) as { items: T[]; nextCursor: string | null };
    items.push(...page.items);
    cursor = page.nextCursor;
  } while (cursor);
  return items;
}

async function fetchConfiguredGateSections(
  schoolId: string,
  schoolDay: string,
  signal: AbortSignal
): Promise<ConfiguredGateSection[]> {
  const years = await readGateCatalog<Year>('academic-years', { schoolId }, signal);
  const year = years.find((item) => item.status === 'OPEN' && item.startDate <= schoolDay && schoolDay <= item.endDate);
  if (!year) return [];

  const [grades, sections] = await Promise.all([
    readGateCatalog<StructureItem>('structure', { schoolId, kind: 'GRADE' }, signal),
    readGateCatalog<StructureItem>('structure', { schoolId, kind: 'SECTION', academicYearId: year.id }, signal),
  ]);
  const gradeNames = new Map(grades.filter((grade) => grade.active !== false).map((grade) => [grade.id, grade.name]));
  return sections.flatMap((section) => {
    const gradeName = section.parentId ? gradeNames.get(section.parentId) : undefined;
    if (section.active === false || !section.shiftId || !gradeName) return [];
    // Match the raw label in /gate/entries so a configured section and its roster share a row.
    return [{ shiftId: section.shiftId, sectionLabel: `${gradeName} "${section.name}"`.trim() }];
  });
}

function formatSchoolDay(iso: string): string {
  const date = new Date(`${iso}T12:00:00-05:00`);
  if (Number.isNaN(date.getTime())) return iso || 'Jornada escolar';
  const label = date.toLocaleDateString('es-PE', {
    timeZone: 'America/Lima', weekday: 'long', day: 'numeric', month: 'long',
  });
  return label.charAt(0).toUpperCase() + label.slice(1);
}

function handlePointerGlow(event: React.PointerEvent<HTMLElement>) {
  if (event.pointerType === 'touch') return;
  const bounds = event.currentTarget.getBoundingClientRect();
  event.currentTarget.style.setProperty('--mx', `${event.clientX - bounds.left}px`);
  event.currentTarget.style.setProperty('--my', `${event.clientY - bounds.top}px`);
}

const StudentProgressTicks = React.memo(function StudentProgressTicks({ counts }: { counts: ProgressCounts }) {
  return (
    <span className="flex max-w-36 flex-wrap items-center gap-[3px]" aria-hidden="true">
      {PROGRESS_TICKS.flatMap(({ id, tone }) => (
        Array.from({ length: counts[id] }, (_, index) => (
          <span key={`${id}-${index}`} className={`h-4 w-1.5 rounded-sm ${tone}`} />
        ))
      ))}
    </span>
  );
});

function matchesMultiTerm(query: string, target: string): boolean {
  const hay = target.toLowerCase();
  return query
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .every((t) => hay.includes(t));
}

function methodLabel(method: GateRosterItem['method']): string {
  if (method === 'QR') return 'QR en puerta';
  if (method === 'MANUAL') return 'Manual';
  if (method === 'EXCEPTIONAL') return 'Excepción';
  if (method === 'CONTINGENCY') return 'Contingencia';
  return '—';
}

/* -------------------------------------------------------------------------- */
/* Main Component                                                             */
/* -------------------------------------------------------------------------- */

export function GateScreen({
  school,
  role,
  refreshToken,
  onAccessFailure,
  onChannelsUpdated,
}: GateScreenProps) {
  const gateOperator = role === 'CONTROL_STAFF';
  const previewRequestInFlight = useRef(false);
  const entriesRequestVersion = useRef(0);
  const cameraRequestVersion = useRef(0);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [schoolDay, setSchoolDay] = useState('');
  const [isAdmin, setIsAdmin] = useState(role === 'ADMIN');
  const [channels, setChannels] = useState({
    gateEnabled: school.gateEnabled !== false,
    classEnabled: school.classEnabled !== false,
    version: 1,
  });
  const latestChannelsVersion = useRef(channels.version);
  const [gatePoints, setGatePoints] = useState<GatePointItem[]>([]);
  const [shifts, setShifts] = useState<GateShiftItem[]>([]);
  const [selectedPointId, setSelectedPointId] = useState('');
  const [selectedShiftId, setSelectedShiftId] = useState('');
  const [activeContext, setActiveContext] = useState<ActiveScanContext | null>(null);
  const [activePreview, setActivePreview] = useState<ActiveScanPreview | null>(null);
  const [photoBroken, setPhotoBroken] = useState(false);

  // Roster & metrics for the active shift's gateDay
  const [entriesLoading, setEntriesLoading] = useState(false);
  const [gateDayDetail, setGateDayDetail] = useState<GateDaySummary | null>(null);
  const [metrics, setMetrics] = useState({
    expected: 0,
    entries: 0,
    onTime: 0,
    late: 0,
    noEntry: 0,
    exempt: 0,
  });
  const [rosterItems, setRosterItems] = useState<GateRosterItem[]>([]);
  const [sectionCatalog, setSectionCatalog] = useState<GateSectionCatalog | null>(null);

  // Universal Omni-Bar state (Proposal C + 21st CommandMenu keyboard pattern)
  const [omniQuery, setOmniQuery] = useState('');
  const [omniActiveIdx, setOmniActiveIdx] = useState(0);
  const [manualReasonIdx, setManualReasonIdx] = useState(0);
  const omniInputRef = useRef<HTMLInputElement | null>(null);

  const [statusTab, setStatusTab] = useState<StatusTab>('ALL_ENTRIES');
  const [rosterFilter, setRosterFilter] = useState<RosterFilter | null>(null);

  // Camera Optical Sheet state (Desktop optional + Mobile primary for CONTROL_STAFF)
  const [cameraOpen, setCameraOpen] = useState(false);
  const [facingMode, setFacingMode] = useState<'environment' | 'user'>('environment');
  const [cameraLive, setCameraLive] = useState(false);
  const [hwTokenInput, setHwTokenInput] = useState('');
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const detectorRef = useRef<BarcodeDetectorLike | null>(null);
  const lastOperatorQr = useRef<string | null>(null);
  const cameraAutoOpenBlocked = useRef(false);
  const resumeCameraAfterConfirmation = useRef<{ gateDayId: string; version: number } | null>(null);

  // Modals / Popovers: Close Shift, Post-Close Exception, Admin Channel Settings
  const [closeConfirmGateDayId, setCloseConfirmGateDayId] = useState<string | null>(null);
  const [closedArrivalGateDayId, setClosedArrivalGateDayId] = useState<string | null>(null);
  const [excStudentCode, setExcStudentCode] = useState('');
  const [excDeclaredTime, setExcDeclaredTime] = useState('');
  const [excReason, setExcReason] = useState('');
  const closedArrivalRetry = useRef<{ body: string; key: string } | null>(null);

  // Live Feedback, Sticky Idempotency-Key & Server Clock
  const [banner, setBanner] = useState<{
    tone: 'warning' | 'success' | 'neutral';
    title: string;
    desc?: string;
    retryConfirm?: boolean;
  } | null>(null);
  const [confirmedStamp, setConfirmedStamp] = useState<{
    studentId: string;
    gateDayId: string | undefined;
    punctuality: GatePunctuality;
    name: string;
    section: string;
    time: string;
    late: boolean;
  } | null>(null);
  const pendingConfirmKeyRef = useRef<string | null>(null);
  const serverOffsetMsRef = useRef<number>(0);
  const onAccessFailureRef = useRef(onAccessFailure);
  const onChannelsUpdatedRef = useRef(onChannelsUpdated);
  const schoolChannelsRef = useRef({
    gateEnabled: school.gateEnabled !== false,
    classEnabled: school.classEnabled !== false,
  });
  useEffect(() => {
    onAccessFailureRef.current = onAccessFailure;
    onChannelsUpdatedRef.current = onChannelsUpdated;
    schoolChannelsRef.current = {
      gateEnabled: school.gateEnabled !== false,
      classEnabled: school.classEnabled !== false,
    };
  }, [onAccessFailure, onChannelsUpdated, school.gateEnabled, school.classEnabled]);

  const applyChannels = useCallback((updated: typeof channels) => {
    if (updated.version < latestChannelsVersion.current) return;
    latestChannelsVersion.current = updated.version;
    setChannels(updated);
    if (
      updated.gateEnabled !== schoolChannelsRef.current.gateEnabled ||
      updated.classEnabled !== schoolChannelsRef.current.classEnabled
    ) {
      onChannelsUpdatedRef.current?.(updated);
    }
  }, []);
  const [serverClockStr, setServerClockStr] = useState('');
  const [previewRemainingSec, setPreviewRemainingSec] = useState(30);

  // Initialize native BarcodeDetector if browser supports it
  useEffect(() => {
    if (typeof window !== 'undefined' && 'BarcodeDetector' in window) {
      try {
        const Ctor = (window as unknown as { BarcodeDetector: new (opts: { formats: string[] }) => BarcodeDetectorLike })
          .BarcodeDetector;
        detectorRef.current = new Ctor({ formats: ['qr_code'] });
      } catch {
        detectorRef.current = null;
      }
    }
  }, []);

  // Tick server clock every second
  useEffect(() => {
    const updateClock = () => {
      const nowIso = new Date(Date.now() + serverOffsetMsRef.current).toISOString();
      setServerClockStr(formatLimaTime(nowIso));
    };
    updateClock();
    const id = window.setInterval(updateClock, 1000);
    return () => window.clearInterval(id);
  }, []);

  /* ------------------------------------------------------------------------ */
  /* Authenticated Gate API helper with Idempotency-Key                       */
  /* ------------------------------------------------------------------------ */

  const gateApi = useCallback(
    async <T,>(
      pathSuffix: string,
      opts: { method?: 'GET' | 'POST'; body?: unknown; idempotencyKey?: string } = {}
    ): Promise<T> => {
      const method = opts.method || 'GET';
      const headers: Record<string, string> = { Accept: 'application/json' };
      if (method !== 'GET') {
        headers['Content-Type'] = 'application/json';
        headers['Idempotency-Key'] = opts.idempotencyKey || newUuid();
      }
      let res: Response;
      try {
        res = await fetch(`/api/v1/gate${pathSuffix}`, {
          method,
          credentials: 'same-origin',
          cache: 'no-store',
          headers,
          ...(opts.body !== undefined ? { body: JSON.stringify(opts.body) } : {}),
        });
      } catch {
        throw Object.assign(
          new Error('No pudimos conectar con el servidor institucional. Verifica tu red e inténtalo de nuevo.'),
          { kind: 'network', retryable: true }
        );
      }

      let payload: Record<string, unknown> | null = null;
      try {
        payload = (await res.json()) as Record<string, unknown>;
      } catch {
        payload = null;
      }

      if (res.status === 401) {
        onAccessFailureRef.current('expired');
        throw Object.assign(new Error('Sesión vencida.'), { status: 401, retryable: false });
      }

      if (!res.ok) {
        const errObj = (payload?.error || {}) as { message?: string; code?: string; retryable?: boolean };
        const isTransientStatus = res.status >= 500 || res.status === 429 || res.status === 408;
        throw Object.assign(new Error(errObj.message || 'No se pudo completar la operación en puerta.'), {
          status: res.status,
          code: errObj.code || 'ERROR',
          retryable: typeof errObj.retryable === 'boolean' ? errObj.retryable : isTransientStatus,
        });
      }

      return payload as T;
    },
    []
  );

  /* ------------------------------------------------------------------------ */
  /* Load Gate Context & Shift Entries                                        */
  /* ------------------------------------------------------------------------ */

  const loadEntries = useCallback(
    async (gateDayId: string, silent = false) => {
      const requestVersion = ++entriesRequestVersion.current;
      if (!gateDayId) {
        setGateDayDetail(null);
        setRosterItems([]);
        setMetrics({ expected: 0, entries: 0, onTime: 0, late: 0, noEntry: 0, exempt: 0 });
        return;
      }
      if (!silent) setEntriesLoading(true);
      try {
        const res = await gateApi<GateEntriesResponse>(
          `/entries?schoolId=${encodeURIComponent(school.id)}&gateDayId=${encodeURIComponent(gateDayId)}`
        );
        if (gateOperator && requestVersion !== entriesRequestVersion.current) return;
        setGateDayDetail(res.gateDay);
        setMetrics(res.metrics);
        setRosterItems(Array.isArray(res.items) ? res.items : []);
      } catch (err) {
        if (gateOperator) {
          if (requestVersion !== entriesRequestVersion.current) return;
          if ((err as { status?: number }).status === 403) {
            setGateDayDetail(null);
            setRosterItems([]);
            setActivePreview(null);
            setConfirmedStamp(null);
            onAccessFailureRef.current('forbidden');
            return;
          }
        }
        if (!silent) {
          const e = err as Error;
          setBanner({ tone: 'warning', title: 'No se pudo cargar la nómina del turno', desc: e.message });
        }
      } finally {
        if (gateOperator ? requestVersion === entriesRequestVersion.current : !silent) setEntriesLoading(false);
      }
    },
    [gateApi, gateOperator, school.id]
  );

  const loadContext = useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true);
      try {
        const data = await gateApi<GateConsoleContextResponse>(
          `/context?schoolId=${encodeURIComponent(school.id)}`
        );
        setSchoolDay(data.schoolDay || '');
        if (data.serverNow) {
          const parsed = Date.parse(data.serverNow);
          if (Number.isFinite(parsed)) {
            serverOffsetMsRef.current = parsed - Date.now();
          }
        }
        setIsAdmin(Boolean(data.isAdmin));
        if (data.channels) {
          applyChannels({
            gateEnabled: data.channels.gateEnabled !== false,
            classEnabled: data.channels.classEnabled !== false,
            version: Number(data.channels.version || 1),
          });
        }
        const pts = Array.isArray(data.gatePoints) ? data.gatePoints : [];
        const shs = Array.isArray(data.shifts) ? data.shifts : [];
        setGatePoints(pts);
        setShifts(shs);
        setActiveContext(data.activeContext || null);
        if (data.activePreview) {
          setActivePreview(data.activePreview);
          setPhotoBroken(false);
        }

        setSelectedPointId((prev) => {
          if (data.activeContext?.gatePointId) return data.activeContext.gatePointId;
          if (prev && pts.some((p) => p.id === prev)) return prev;
          return pts[0]?.id || '';
        });

        let resolvedShiftId = '';
        setSelectedShiftId((prev) => {
          if (data.activeContext?.gateDayId) {
            const matched = shs.find((s) => s.gateDay?.id === data.activeContext?.gateDayId);
            if (matched) {
              resolvedShiftId = matched.id;
              return matched.id;
            }
          }
          if (prev && shs.some((s) => s.id === prev)) {
            resolvedShiftId = prev;
            return prev;
          }
          const openShift = shs.find((s) => s.gateDay?.state === 'OPEN') || shs[0];
          resolvedShiftId = openShift?.id || '';
          return resolvedShiftId;
        });

        const targetShift =
          shs.find((s) => s.id === resolvedShiftId) || shs.find((s) => s.gateDay?.state === 'OPEN') || shs[0];
        if (targetShift?.gateDay?.id) {
          await loadEntries(targetShift.gateDay.id, silent);
        } else {
          setGateDayDetail(null);
          setRosterItems([]);
          setMetrics({ expected: 0, entries: 0, onTime: 0, late: 0, noEntry: 0, exempt: 0 });
        }
      } catch (err) {
        const e = err as Error & { status?: number };
        if (e.status === 403 && !silent) {
          onAccessFailureRef.current('forbidden');
          return;
        }
        if (!silent) {
          setBanner({
            tone: 'warning',
            title: 'No pudimos sincronizar Control de puerta',
            desc: e.message,
          });
        }
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [applyChannels, gateApi, loadEntries, school.id]
  );

  useEffect(() => {
    void loadContext(false);
  }, [loadContext, refreshToken]);

  useEffect(() => {
    if (role !== 'ADMIN' || !isAdmin || !schoolDay) return;
    const controller = new AbortController();
    const schoolId = school.id;
    void fetchConfiguredGateSections(schoolId, schoolDay, controller.signal)
      .catch(() => null)
      .then((sections) => {
        if (!controller.signal.aborted) setSectionCatalog({ schoolId, schoolDay, sections });
      });
    return () => controller.abort();
  }, [isAdmin, refreshToken, role, school.id, schoolDay]);

  const currentShift = useMemo(
    () => shifts.find((s) => s.id === selectedShiftId) || shifts[0] || null,
    [shifts, selectedShiftId]
  );
  const currentGateDay = gateDayDetail?.shiftId === currentShift?.id ? gateDayDetail : currentShift?.gateDay || null;
  const shiftOpen = channels.gateEnabled && currentGateDay?.state === 'OPEN';
  const shiftClosing = channels.gateEnabled && currentGateDay?.state === 'CLOSING';
  const shiftClosed = channels.gateEnabled && currentGateDay?.state === 'CLOSED';
  const rosterReady = Boolean(
    gateDayDetail && gateDayDetail.id === currentGateDay?.id && gateDayDetail.schoolId === school.id &&
    gateDayDetail.shiftId === currentShift?.id && gateDayDetail.schoolDay === schoolDay
  );

  // Reload entries whenever user switches shift pill
  const handleSelectShift = async (shiftId: string) => {
    if (shiftId === selectedShiftId) return;
    soundFX.tick();
    entriesRequestVersion.current += 1;
    setSelectedShiftId(shiftId);
    setRosterFilter(null);
    setBanner(null);
    const nextShift = shifts.find((s) => s.id === shiftId);
    if (nextShift?.gateDay?.id) {
      await loadEntries(nextShift.gateDay.id, false);
    } else {
      setGateDayDetail(null);
      setRosterItems([]);
      setMetrics({ expected: 0, entries: 0, onTime: 0, late: 0, noEntry: 0, exempt: 0 });
    }
  };

  // Keep syncing through scheduled closure without refreshing a frozen preview.
  const gateDayId = currentGateDay?.id;
  useEffect(() => {
    if (!gateDayId || (!shiftOpen && !shiftClosing) || activePreview) return;
    const id = window.setInterval(() => {
      if (document.visibilityState === 'visible' && !busy) {
        void loadEntries(gateDayId, true);
      }
    }, 8000);
    return () => window.clearInterval(id);
  }, [gateDayId, shiftOpen, shiftClosing, activePreview, busy, loadEntries]);

  /* ------------------------------------------------------------------------ */
  /* 30-Second Frozen Preview Countdown                                       */
  /* ------------------------------------------------------------------------ */

  useEffect(() => {
    if (!activePreview) return;
    const tick = () => {
      const nowServer = Date.now() + serverOffsetMsRef.current;
      const expMs = Date.parse(activePreview.expiresAt);
      const rem = Math.ceil((expMs - nowServer) / 1000);
      if (rem <= 0) {
        if (busy || pendingConfirmKeyRef.current) {
          setPreviewRemainingSec(0);
          return;
        }
        setActivePreview(null);
        setBanner({
          tone: 'neutral',
          title: 'La verificación de 30 segundos expiró sin confirmarse',
          desc: 'No se guardó ningún ingreso. Vuelve a seleccionar al estudiante o escanear su carnet.',
        });
        return;
      }
      setPreviewRemainingSec(Math.min(30, Math.max(0, rem)));
    };
    tick();
    const id = window.setInterval(tick, 400);
    return () => window.clearInterval(id);
  }, [activePreview, busy]);

  /* ------------------------------------------------------------------------ */
  /* Ensure Active ScanContext (Seamless for Desktop Manual OR Live Camera)   */
  /* ------------------------------------------------------------------------ */

  const ensureScanContext = useCallback(
    async (mode: 'MANUAL_DESKTOP' | 'CAMERA'): Promise<ActiveScanContext> => {
      if (!currentGateDay || currentGateDay.state !== 'OPEN') {
        throw new Error('Primero debes abrir el turno de puerta actual.');
      }
      const pointId = selectedPointId || gatePoints[0]?.id;
      if (!pointId) {
        throw new Error('No hay puntos de ingreso activos para este colegio.');
      }

      if (
        activeContext &&
        activeContext.active &&
        activeContext.gateDayId === currentGateDay.id &&
        activeContext.gatePointId === pointId
      ) {
        return activeContext;
      }

      const ctx = await gateApi<ActiveScanContext>(
        `/scan-contexts?schoolId=${encodeURIComponent(school.id)}`,
        {
          method: 'POST',
          body: {
            gatePointId: pointId,
            gateDayId: currentGateDay.id,
            cameraGranted: true,
            deviceInfo: {
              inputMode: mode === 'CAMERA' ? 'CAMERA' : 'HARDWARE_SCANNER',
              hasCamera: mode === 'CAMERA',
            },
          },
        }
      );
      setActiveContext(ctx);
      return ctx;
    },
    [activeContext, currentGateDay, gateApi, gatePoints, school.id, selectedPointId]
  );

  /* ------------------------------------------------------------------------ */
  /* Camera Stream Management & QR Scan Loop                                  */
  /* ------------------------------------------------------------------------ */

  const stopCameraStream = useCallback(() => {
    cameraRequestVersion.current += 1;
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => {
        try {
          t.stop();
        } catch {
          // ignore
        }
      });
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setCameraLive(false);
  }, []);

  const attachCameraVideo = useCallback((video: HTMLVideoElement | null) => {
    videoRef.current = video;
    if (video && streamRef.current) video.srcObject = streamRef.current;
  }, []);

  useEffect(() => {
    if (!shiftOpen && (cameraLive || (gateOperator && cameraOpen))) {
      stopCameraStream();
      setCameraOpen(false);
    }
  }, [shiftOpen, cameraLive, cameraOpen, gateOperator, stopCameraStream]);

  useEffect(() => {
    return () => {
      stopCameraStream();
    };
  }, [stopCameraStream]);

  const submitQrToken = useCallback(
    async (rawToken: string, mode: 'CAMERA' | 'MANUAL_DESKTOP' = 'CAMERA') => {
      const clean = rawToken.trim();
      if (busy || clean.length < 16 || activePreview || previewRequestInFlight.current) return;
      previewRequestInFlight.current = true;
      if (gateOperator) lastOperatorQr.current = clean;
      setBusy(true);
      setBanner(null);
      try {
        const ctx = await ensureScanContext(mode);
        const pv = await gateApi<ActiveScanPreview>(
          `/qr-previews?schoolId=${encodeURIComponent(school.id)}`,
          {
            method: 'POST',
            body: {
              scanContextId: ctx.id,
              token: clean,
            },
          }
        );
        pendingConfirmKeyRef.current = null;
        setPhotoBroken(false);
        setActivePreview(pv);
        soundFX.open();
        if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
          try {
            navigator.vibrate(35);
          } catch {
            // ignore
          }
        }
      } catch (err) {
        const e = err as Error & { code?: string };
        soundFX.alert();
        const codeTitles: Record<string, string> = {
          QR_REVOKED: 'Carnet QR revocado o reemplazado',
          QR_INVALID: 'Credencial QR no activa',
          WRONG_SHIFT: 'El estudiante pertenece a otro turno escolar',
          ALREADY_REGISTERED: 'Este estudiante ya tiene ingreso confirmado hoy',
          PENDING_SCAN_PREVIEW: 'Ya hay una ficha congelada pendiente de confirmar',
          SESSION_CLOSED: 'El turno de puerta ya fue cerrado',
        };
        setBanner({
          tone: e.code === 'ALREADY_REGISTERED' ? 'neutral' : 'warning',
          title: (e.code && codeTitles[e.code]) || 'Lectura rechazada por el servidor',
          desc: e.message,
        });
      } finally {
        previewRequestInFlight.current = false;
        setBusy(false);
      }
    },
    [activePreview, busy, ensureScanContext, gateApi, gateOperator, school.id]
  );

  const startCameraStream = useCallback(
    async (nextFacing: 'environment' | 'user' = facingMode) => {
      if (!currentGateDay || currentGateDay.state !== 'OPEN') {
        setBanner({
          tone: 'warning',
          title: 'Turno no abierto',
          desc: 'Abre primero el turno escolar antes de activar la cámara lectora.',
        });
        return;
      }
      stopCameraStream();
      const requestVersion = cameraRequestVersion.current;
      if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
        if (gateOperator) {
          cameraAutoOpenBlocked.current = true;
          setCameraOpen(false);
        }
        setBanner({
          tone: 'warning',
          title: 'Cámara no disponible en este navegador',
          desc: 'Usa la Barra Universal para registrar por apellido o conecta un lector óptico.',
        });
        return;
      }
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: nextFacing } },
          audio: false,
        });
        if (requestVersion !== cameraRequestVersion.current) {
          for (const track of stream.getTracks()) track.stop();
          return;
        }
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play().catch(() => {});
        }
        if (requestVersion !== cameraRequestVersion.current) return;
        await ensureScanContext('CAMERA');
        if (requestVersion === cameraRequestVersion.current) {
          cameraAutoOpenBlocked.current = false;
          setCameraLive(true);
        }
      } catch (camErr) {
        if (requestVersion !== cameraRequestVersion.current) return;
        stopCameraStream();
        const denied =
          camErr instanceof Error && (camErr.name === 'NotAllowedError' || camErr.name === 'SecurityError');
        if (gateOperator) {
          cameraAutoOpenBlocked.current = denied || (camErr instanceof Error && camErr.name === 'NotFoundError');
          setCameraOpen(false);
        }
        setBanner({
          tone: 'warning',
          title: denied ? 'Permiso de cámara denegado' : 'No se pudo iniciar la cámara',
          desc: denied
            ? 'Autoriza el permiso de cámara en la barra del navegador o usa la Barra Universal.'
            : 'Verifica que otra aplicación no esté ocupando la cámara.',
        });
      }
    },
    [currentGateDay, ensureScanContext, facingMode, gateOperator, stopCameraStream]
  );

  // Continuous QR detection loop when camera is live and no preview is frozen
  useEffect(() => {
    if (!cameraLive || !cameraOpen || activePreview) return;
    const detector = detectorRef.current;
    if (!detector) return;

    const requestVersion = cameraRequestVersion.current;
    let cancelled = false;
    let detecting = false;
    const id = window.setInterval(async () => {
      const video = videoRef.current;
      if (!video || video.readyState < 2 || busy || detecting) return;
      detecting = true;
      try {
        const codes = await detector.detect(video);
        if (cancelled || requestVersion !== cameraRequestVersion.current) return;
        const raw = codes?.[0]?.rawValue?.trim();
        if (!raw || raw.length < 16) {
          lastOperatorQr.current = null;
        } else if (!gateOperator || raw !== lastOperatorQr.current) {
          await submitQrToken(raw);
        }
      } catch {
        // ignore transient frame decode error
      } finally {
        detecting = false;
      }
    }, 250);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, [cameraLive, cameraOpen, activePreview, busy, gateOperator, submitQrToken]);

  /* ------------------------------------------------------------------------ */
  /* Manual Preview, Confirm, Cancel, Shift Open/Close & Exceptions           */
  /* ------------------------------------------------------------------------ */

  const handleStartManualPreview = useCallback(
    async (student: GateRosterItem) => {
      if (busy || activePreview || previewRequestInFlight.current) return;
      previewRequestInFlight.current = true;
      setBusy(true);
      setBanner(null);
      try {
        const ctx = await ensureScanContext('MANUAL_DESKTOP');
        const reasonText = MANUAL_REASONS[manualReasonIdx]?.full || MANUAL_REASONS[0].full;
        const pv = await gateApi<ActiveScanPreview>(
          `/manual-previews?schoolId=${encodeURIComponent(school.id)}`,
          {
            method: 'POST',
            body: {
              scanContextId: ctx.id,
              studentId: student.studentId,
              identityVerified: true,
              reason: reasonText,
            },
          }
        );
        pendingConfirmKeyRef.current = null;
        setPhotoBroken(false);
        setActivePreview(pv);
        soundFX.open();
      } catch (err) {
        const e = err as Error;
        soundFX.alert();
        setBanner({ tone: 'warning', title: 'No se pudo abrir la ficha de verificación', desc: e.message });
      } finally {
        previewRequestInFlight.current = false;
        setBusy(false);
      }
    },
    [activePreview, busy, ensureScanContext, gateApi, manualReasonIdx, school.id]
  );

  const handleConfirmPreview = useCallback(async () => {
    if (busy || !activePreview) return;
    setBusy(true);
    setBanner(null);
    const pv = activePreview;
    const cameraVersionAtConfirmation = cameraRequestVersion.current;
    const idemKey = pendingConfirmKeyRef.current || newUuid();
    pendingConfirmKeyRef.current = idemKey;
    try {
      const confirmed = await gateApi<{
        id: string;
        punctuality?: GatePunctuality;
        effectiveArrivalAt?: string;
        recordedAt?: string;
      }>(`/previews/${encodeURIComponent(pv.id)}/confirm?schoolId=${encodeURIComponent(school.id)}`, {
        method: 'POST',
        idempotencyKey: idemKey,
        body: {},
      });
      pendingConfirmKeyRef.current = null;
      setActivePreview(null);
      setOmniQuery('');
      if (gateOperator && activeContext?.gateDayId) {
        setHwTokenInput('');
        resumeCameraAfterConfirmation.current = {
          gateDayId: activeContext.gateDayId,
          version: cameraVersionAtConfirmation,
        };
      }

      const finalPunctuality = confirmed.punctuality ?? pv.suggestedPunctuality ?? 'UNDETERMINED';
      const isLate = finalPunctuality === 'LATE';
      if (isLate) soundFX.alert();
      else soundFX.success();

      if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
        try {
          navigator.vibrate(isLate ? [45, 40, 45] : 45);
        } catch {
          // ignore
        }
      }

      const timeStr = formatLimaTime(confirmed.effectiveArrivalAt || confirmed.recordedAt);
      setConfirmedStamp({
        studentId: pv.student.id,
        gateDayId: activeContext?.gateDayId,
        punctuality: finalPunctuality,
        name: formatNaturalName(pv.student.displayName),
        section: parseSectionParts(pv.student.sectionLabel).cleanFull,
        time: timeStr,
        late: isLate,
      });

      if (currentGateDay?.id) {
        await loadEntries(currentGateDay.id, !gateOperator);
      }
    } catch (err) {
      const e = err as Error & { retryable?: boolean; status?: number; code?: string };
      if (e.retryable) {
        setBanner({
          tone: 'warning',
          title: 'Conexión interrumpida al confirmar el ingreso',
          desc: 'Conservamos la clave de idempotencia para reintentar sin duplicar el registro.',
          retryConfirm: true,
        });
      } else {
        pendingConfirmKeyRef.current = null;
        if (e.status === 410 || e.code === 'PREVIEW_EXPIRED') {
          setActivePreview(null);
        }
        setBanner({ tone: 'warning', title: 'No se pudo confirmar el ingreso', desc: e.message });
      }
    } finally {
      setBusy(false);
    }
  }, [activeContext?.gateDayId, activePreview, busy, currentGateDay?.id, gateApi, gateOperator, loadEntries, school.id]);

  useEffect(() => {
    if (!gateOperator || loading || busy || activePreview) return;
    const resume = resumeCameraAfterConfirmation.current;
    resumeCameraAfterConfirmation.current = null;
    if (!resume || cameraOpen || cameraAutoOpenBlocked.current || !channels.gateEnabled ||
      currentGateDay?.id !== resume.gateDayId || currentGateDay.state !== 'OPEN' ||
      cameraRequestVersion.current !== resume.version || document.querySelector('dialog[open]')) return;

    setCameraOpen(true);
    void startCameraStream();
  }, [activePreview, busy, cameraOpen, channels.gateEnabled, currentGateDay, gateOperator, loading, startCameraStream]);

  // Auto-dismiss confirmed stamp after 4.5s
  useEffect(() => {
    if (!confirmedStamp) return;
    const id = window.setTimeout(() => setConfirmedStamp(null), 4500);
    return () => window.clearTimeout(id);
  }, [confirmedStamp]);

  const handleCancelPreview = useCallback(async () => {
    if (busy || !activePreview) return;
    setBusy(true);
    const pvId = activePreview.id;
    try {
      await gateApi(`/previews/${encodeURIComponent(pvId)}/cancel?schoolId=${encodeURIComponent(school.id)}`, {
        method: 'POST',
        body: {},
      });
    } catch {
      // release locally even if already expired
    } finally {
      pendingConfirmKeyRef.current = null;
      setActivePreview(null);
      setBusy(false);
      soundFX.close();
    }
  }, [activePreview, busy, gateApi, school.id]);

  const handleOpenShiftDay = async () => {
    if (busy || !currentShift) return;
    setBusy(true);
    setBanner(null);
    try {
      await gateApi(`/days?schoolId=${encodeURIComponent(school.id)}`, {
        method: 'POST',
        body: { shiftId: currentShift.id, schoolDay: schoolDay || undefined },
      });
      soundFX.success();
      await loadContext(false);
    } catch (err) {
      const e = err as Error;
      setBanner({ tone: 'warning', title: 'No se pudo abrir el turno', desc: e.message });
    } finally {
      setBusy(false);
    }
  };

  const handleCloseShiftDay = async () => {
    if (busy || !isAdmin || !shiftOpen || !gateDayId || gateDayId !== closeConfirmGateDayId) return;
    setBusy(true);
    setBanner(null);
    try {
      stopCameraStream();
      setCameraOpen(false);
      await gateApi(
        `/days/${encodeURIComponent(gateDayId)}/close?schoolId=${encodeURIComponent(school.id)}`,
        { method: 'POST', body: {} }
      );
      setActiveContext(null);
      setActivePreview(null);
      setCloseConfirmGateDayId(null);
      soundFX.close();
      await loadContext(false);
      setBanner({
        tone: 'neutral',
        title: 'Turno de puerta cerrado correctamente',
        desc: 'Los esperados sin registro quedaron como falta de ingreso en puerta (sin generar faltas en aula).',
      });
    } catch (err) {
      const e = err as Error;
      setBanner({ tone: 'warning', title: 'No se pudo cerrar el turno', desc: e.message });
    } finally {
      setBusy(false);
    }
  };

  const handleRegisterClosedArrival = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy || !currentGateDay || currentGateDay.state !== 'CLOSED' || currentGateDay.id !== closedArrivalGateDayId) return;
    const trimmedReason = excReason.trim();
    const trimmedCode = excStudentCode.trim();
    const gatePointId = selectedPointId || gatePoints[0]?.id;
    if (!gatePointId || trimmedCode.length < 2 || !excDeclaredTime || trimmedReason.length < 10) {
      setBanner({
        tone: 'warning',
        title: 'Completa los datos del ingreso',
        desc: 'Indica el punto de ingreso, el código del estudiante, la hora de llegada y el motivo.',
      });
      return;
    }
    const body = { gateDayId: currentGateDay.id, gatePointId, studentCode: trimmedCode, declaredTime: excDeclaredTime, reason: trimmedReason };
    const fingerprint = JSON.stringify(body);
    const key = closedArrivalRetry.current?.body === fingerprint ? closedArrivalRetry.current.key : newUuid();
    closedArrivalRetry.current = { body: fingerprint, key };
    setBusy(true);
    try {
      await gateApi(`/closed-arrivals?schoolId=${encodeURIComponent(school.id)}`, { method: 'POST', body, idempotencyKey: key });
      closedArrivalRetry.current = null;
      setClosedArrivalGateDayId(null);
      setExcStudentCode('');
      setExcDeclaredTime('');
      setExcReason('');
      soundFX.success();
      setBanner({ tone: 'success', title: 'Ingreso registrado como tardanza' });
      await loadEntries(body.gateDayId, true);
    } catch (err) {
      const ex = err as Error;
      setBanner({ tone: 'warning', title: 'No se pudo registrar el ingreso', desc: ex.message });
    } finally {
      setBusy(false);
    }
  };

  async function saveGateSettings(nextGate: boolean, write: { version: number; key: string }) {
    if (!isAdmin) throw Object.assign(new Error('Solo un administrador puede guardar este ajuste.'), { status: 403 });
    if (busy) throw new Error('Espera a que termine la operación en curso.');
    if (!nextGate && !channels.classEnabled) {
      throw Object.assign(new Error('El colegio debe mantener al menos un módulo de asistencia activo.'), { status: 422 });
    }

    setBusy(true);
    try {
      const updated = await gateApi<typeof channels>(
        `/channels?schoolId=${encodeURIComponent(school.id)}`,
        {
          method: 'POST',
          idempotencyKey: write.key,
          body: {
            gateEnabled: nextGate,
            expectedVersion: write.version,
            reason: 'Cambio desde Ajustes de Control de puerta',
          },
        }
      );
      if (updated.version < latestChannelsVersion.current) {
        throw Object.assign(new Error('El ajuste cambió en otra sesión. Revisa el estado actual.'), { status: 409 });
      }
      applyChannels(updated);
      if (!updated.gateEnabled) {
        setActiveContext(null);
        setActivePreview(null);
      }
      return updated.gateEnabled;
    } catch (cause) {
      const failure = cause as { status?: number; retryable?: boolean };
      if (failure.status === 409 && !failure.retryable) void loadContext(true);
      throw cause;
    } finally {
      setBusy(false);
    }
  }

  /* ------------------------------------------------------------------------ */
  /* Derived Data: Omni-Bar Matches, Grades Structure, Filtered Rows          */
  /* ------------------------------------------------------------------------ */

  const enrichedRoster = useMemo(
    () =>
      (rosterReady ? rosterItems : []).map((item) => {
        const parsed = parseSectionParts(item.sectionLabel);
        return {
          ...item,
          naturalName: formatNaturalName(item.displayName),
          initials: getInitials(item.displayName),
          gradeLabel: parsed.gradeLabel,
          sectionShort: parsed.sectionShort,
          cleanSection: parsed.cleanFull,
          gradeOrder: parsed.gradeOrder,
        };
      }),
    [rosterItems, rosterReady]
  );

  // Instant Omni-Bar candidate matches (prioritize NO_ENTRY so unarrived students can be registered in 1 keystroke!)
  // Issued school cards contain 32 random bytes encoded as hex.
  const operatorReadsQr = gateOperator && /^[0-9a-f]{64}$/i.test(omniQuery.trim()) &&
    !enrichedRoster.some(row => row.code.toLowerCase() === omniQuery.trim().toLowerCase());
  const omniMatches = useMemo(() => {
    const q = omniQuery.trim();
    if (!q || operatorReadsQr) return [];
    return enrichedRoster
      .filter((it) => matchesMultiTerm(
        q,
        `${it.naturalName} ${it.displayName} ${it.code} ${it.sectionLabel} ${it.cleanSection} ${it.sectionShort === 'Única' ? '' : 'Sección'}`
      ))
      .sort((a, b) => {
        if (a.status === 'NO_ENTRY' && b.status !== 'NO_ENTRY') return -1;
        if (a.status !== 'NO_ENTRY' && b.status === 'NO_ENTRY') return 1;
        return a.naturalName.localeCompare(b.naturalName, 'es');
      })
      .slice(0, 5);
  }, [enrichedRoster, omniQuery, operatorReadsQr]);

  useEffect(() => {
    setOmniActiveIdx(0);
  }, [omniQuery]);

  // Global keyboard shortcuts: `/` or `F2` focuses Omni-Bar; Enter/Esc confirms/cancels frozen preview!
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (activePreview) {
        if (!gateOperator && e.key === 'Enter' && !e.repeat) {
          e.preventDefault();
          void handleConfirmPreview();
        } else if (e.key === 'Escape') {
          e.preventDefault();
          void handleCancelPreview();
        }
        return;
      }
      const tag = (e.target as HTMLElement | null)?.tagName;
      const inInput = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
      if ((e.key === 'F2' || (e.key === '/' && !inInput)) && !e.ctrlKey && !e.metaKey) {
        e.preventDefault();
        omniInputRef.current?.focus();
        if (gateOperator) omniInputRef.current?.select();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activePreview, gateOperator, handleCancelPreview, handleConfirmPreview]);

  useEffect(() => {
    if (gateOperator && !loading && !busy && !document.querySelector('dialog[open]')) {
      omniInputRef.current?.focus({ preventScroll: true });
    }
  }, [activePreview?.id, busy, cameraOpen, currentGateDay?.id, gateOperator, loading]);

  const activeShiftId = currentShift?.id;
  const activeCatalog = role === 'ADMIN' && isAdmin && sectionCatalog?.schoolId === school.id &&
    sectionCatalog.schoolDay === schoolDay ? sectionCatalog : null;

  // Keep configured sections visible even when the gate roster has no students in them.
  const gradesSummary = useMemo(() => {
    const map = new Map<string, GradeProgress>();

    function ensureSection(
      sectionLabel: string,
      parts: Pick<ReturnType<typeof parseSectionParts>, 'gradeLabel' | 'gradeOrder' | 'sectionShort'>
    ) {
      let grade = map.get(parts.gradeLabel);
      if (!grade) {
        grade = {
          gradeLabel: parts.gradeLabel,
          gradeOrder: parts.gradeOrder,
          expected: 0,
          entries: 0,
          sections: new Map(),
        };
        map.set(parts.gradeLabel, grade);
      }
      let section = grade.sections.get(sectionLabel);
      if (!section) {
        section = {
          sectionLabel,
          sectionShort: parts.sectionShort,
          expected: 0,
          entries: 0,
          counts: { ON_TIME: 0, LATE: 0, UNDETERMINED: 0, NO_ENTRY: 0, EXEMPT: 0 },
        };
        grade.sections.set(sectionLabel, section);
      }
      return { grade, section };
    }

    for (const { shiftId, sectionLabel } of activeCatalog?.sections ?? []) {
      if (shiftId === activeShiftId) ensureSection(sectionLabel, parseSectionParts(sectionLabel));
    }

    for (const item of enrichedRoster) {
      const { grade, section } = ensureSection(item.sectionLabel, item);
      grade.expected += 1;
      section.expected += 1;
      const status = item.status === 'ENTRY' ? item.punctuality ?? 'UNDETERMINED' : item.status;
      section.counts[status] += 1;
      if (item.status === 'ENTRY') {
        grade.entries += 1;
        section.entries += 1;
      }
    }

    return Array.from(map.values())
      .sort((a, b) => a.gradeOrder - b.gradeOrder || a.gradeLabel.localeCompare(b.gradeLabel, 'es'))
      .map((g) => ({
        ...g,
        sectionsList: Array.from(g.sections.values()).sort((a, b) =>
          a.sectionShort.localeCompare(b.sectionShort, 'es')
        ),
      }));
  }, [activeCatalog, activeShiftId, enrichedRoster]);

  const totalSectionsCount = useMemo(
    () => gradesSummary.reduce((acc, g) => acc + g.sectionsList.length, 0),
    [gradesSummary]
  );

  const filterGrade = gradesSummary.find((grade) => grade.gradeLabel === rosterFilter?.gradeLabel);
  const currentFilter = rosterFilter && rosterFilter.gateDayId === currentGateDay?.id && filterGrade &&
    (rosterFilter.sectionLabel === undefined || filterGrade.sections.has(rosterFilter.sectionLabel)) ? rosterFilter : null;
  const scopedRoster = useMemo(() => {
    if (!currentFilter) return enrichedRoster;
    return enrichedRoster.filter((item) => item.gradeLabel === currentFilter.gradeLabel &&
      (currentFilter.sectionLabel === undefined || item.sectionLabel === currentFilter.sectionLabel));
  }, [enrichedRoster, currentFilter]);

  const scopedMetrics = useMemo(() => {
    if (!currentFilter) return metrics;
    const totals = { expected: scopedRoster.length, entries: 0, noEntry: 0, late: 0, exempt: 0 };
    for (const item of scopedRoster) {
      if (item.status === 'ENTRY') {
        totals.entries += 1;
        if (item.punctuality === 'LATE') totals.late += 1;
      } else if (item.status === 'NO_ENTRY') {
        totals.noEntry += 1;
      } else {
        totals.exempt += 1;
      }
    }
    return totals;
  }, [metrics, currentFilter, scopedRoster]);

  const filteredStudentRows = useMemo(() => {
    return scopedRoster
      .filter((it) => {
        if (statusTab === 'ALL_ENTRIES' && it.status !== 'ENTRY') return false;
        if (statusTab === 'MISSING' && it.status !== 'NO_ENTRY') return false;
        if (statusTab === 'LATE' && !(it.status === 'ENTRY' && it.punctuality === 'LATE')) return false;
        if (statusTab === 'EXEMPT' && it.status !== 'EXEMPT') return false;
        return true;
      })
      .sort((a, b) => {
        if (a.arrivalTime && b.arrivalTime) {
          return b.arrivalTime.localeCompare(a.arrivalTime);
        }
        if (a.arrivalTime) return -1;
        if (b.arrivalTime) return 1;
        return a.naturalName.localeCompare(b.naturalName, 'es');
      });
  }, [scopedRoster, statusTab]);

  const toggleRosterFilter = (gradeLabel: string, sectionLabel?: string) => {
    if (!currentGateDay || !rosterReady) return;
    soundFX.tick();
    setRosterFilter((previous) => (
      previous?.gateDayId === currentGateDay.id && previous.gradeLabel === gradeLabel && previous.sectionLabel === sectionLabel
        ? null
        : { gateDayId: currentGateDay.id, gradeLabel, sectionLabel }
    ));
  };

  /* ------------------------------------------------------------------------ */
  /* Render                                                                   */
  /* ------------------------------------------------------------------------ */

  if (loading) {
    return (
      <div className="mx-auto w-full max-w-[1360px] space-y-5 py-4">
        <LoadingCaption label="Cargando Control de puerta…" />
        <div className="h-10 w-64 max-w-full rounded-lg bg-subtle motion-safe:animate-pulse" />
        <div className="precision-surface h-[58px] rounded-[20px]" />
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12 xl:grid-cols-[minmax(0,35fr)_minmax(0,65fr)]">
          <div className="precision-surface h-64 rounded-[20px] lg:col-span-4 xl:col-span-1" />
          <div className="precision-surface h-64 rounded-[20px] lg:col-span-8 xl:col-span-1" />
        </div>
      </div>
    );
  }

  const filterLabel = currentFilter?.sectionLabel
    ? parseSectionParts(currentFilter.sectionLabel).cleanFull
    : currentFilter?.gradeLabel;
  const shiftStatus = channels.gateEnabled
    ? SHIFT_STATUS[currentGateDay?.state ?? 'UNOPENED']
    : { label: 'Control de puerta desactivado', tone: 'text-ink-secondary', dot: 'bg-ink-muted' };
  const configuredSchedule = currentShift?.schedule;
  const pinnedScheduleId = currentGateDay?.scheduleVersionId;
  const shiftSchedule = pinnedScheduleId === undefined || pinnedScheduleId === configuredSchedule?.id
    ? configuredSchedule
    : null;
  const lateFromStr = formatShortTime(shiftSchedule?.lateFrom);
  const closeTimeStr = formatShortTime(shiftSchedule?.closeTime);
  const canAdvanceClose = closeTimeStr !== '—' && serverClockStr !== '' && serverClockStr.slice(0, 5) < closeTimeStr;
  const safePhoto =
    activePreview?.photoAvailable && isSafePreviewPhotoUrl(activePreview.student.photoUrl, school.id)
      ? activePreview.student.photoUrl
      : null;

  const operatorCanScan = Boolean(channels.gateEnabled && shiftOpen && gatePoints.length > 0);
  const operatorRosterReady = Boolean(channels.gateEnabled && gateDayDetail &&
    gateDayDetail.id === currentGateDay?.id && gateDayDetail.shiftId === currentShift?.id &&
    gateDayDetail.schoolId === school.id && gateDayDetail.schoolDay === schoolDay);
  const operatorPreview = channels.gateEnabled && currentGateDay &&
    activeContext?.gateDayId === currentGateDay.id ? activePreview : null;
  const operatorReceipt = channels.gateEnabled && currentGateDay &&
    confirmedStamp?.gateDayId === currentGateDay.id ? confirmedStamp : null;
  const feedback = (
    <AnimatePresence>
      {banner && (
        <motion.div
          initial={{ opacity: 0, y: -6 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -6 }}
          transition={{ duration: 0.18, ease: EASE_POP }}
          role="alert"
          className={`mt-5 flex items-start justify-between gap-3 rounded-xl border px-4 py-3 text-xs ${
            banner.tone === 'success'
              ? 'border-[#CBEAD9] bg-[#EDF8F2] text-[#146341]'
              : banner.tone === 'warning'
                ? 'border-[#F3D7B6] bg-[#FEF6EC] text-[#8A4A0B]'
                : 'border-[#E6DAD0] bg-[#FAF5F0] text-ink-secondary'
          }`}
        >
          <div className="flex items-start gap-2.5">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <div>
              <p className="font-semibold">{banner.title}</p>
              {banner.desc && <p className="mt-0.5 opacity-90">{banner.desc}</p>}
            </div>
          </div>
          <div className="flex items-center gap-2">
            {banner.retryConfirm && (
              <button
                type="button"
                onClick={() => void handleConfirmPreview()}
                className="rounded-lg bg-wine px-3 py-1 font-semibold text-white"
              >
                Reintentar confirmación
              </button>
            )}
            <button
              type="button"
              onClick={() => setBanner(null)}
              className="rounded-md p-1 opacity-70 hover:opacity-100"
              aria-label="Cerrar aviso"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </motion.div>
      )}

      {!gateOperator && confirmedStamp && !activePreview && (
        <motion.div
          initial={{ opacity: 0, y: -6 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -4 }}
          transition={{ duration: 0.2, ease: EASE_POP }}
          className="mt-5 flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-[#CBEAD9] bg-[#EDF8F2] px-4 py-2.5 text-xs text-[#146341]"
        >
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-[#1D8F5E] text-white">
              <Check className="h-3.5 w-3.5" />
            </span>
            <span className="min-w-0 wrap-anywhere">
              <strong className="text-[0.9375rem]">{confirmedStamp.name}</strong> ({confirmedStamp.section}) registrado correctamente
            </span>
          </div>
          <span className="font-mono text-[0.9375rem] font-semibold tabular-nums">
            {confirmedStamp.time} · {confirmedStamp.late ? 'Tardanza' : 'A tiempo'}
          </span>
        </motion.div>
      )}
    </AnimatePresence>
  );
  const cameraPanel = (
    <AnimatePresence>
      {cameraOpen && shiftOpen && (
        <motion.section
          initial={{ opacity: 0, height: 0 }}
          animate={{ opacity: 1, height: 'auto' }}
          exit={{ opacity: 0, height: 0 }}
          transition={{ duration: 0.24, ease: EASE_POP }}
          className="mt-5 overflow-hidden"
        >
          <div className="rounded-2xl border border-[#E4D7CD] bg-[#1F1015] p-4 text-white shadow-[0_12px_30px_rgba(30,14,20,0.16)] sm:p-5">
            <div className="flex flex-wrap items-center justify-between gap-3 pb-3">
              <div className="flex items-center gap-2.5">
                <span
                  className={`h-2 w-2 rounded-full ${
                    cameraLive ? 'bg-[#34D399] animate-pulse' : 'bg-amber-400'
                  }`}
                />
                <span className="text-xs font-semibold tracking-wide">
                  {cameraLive
                    ? gateOperator && !detectorRef.current
                      ? 'Cámara activa · Usa el lector óptico o la búsqueda'
                      : 'Lector QR activo · Enfoca el carnet escolar'
                    : 'Preparando cámara…'}
                </span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    const next = facingMode === 'environment' ? 'user' : 'environment';
                    setFacingMode(next);
                    void startCameraStream(next);
                  }}
                  className={`${actionSize} inline-flex items-center gap-1.5 rounded-lg bg-white/10 px-2.5 text-xs font-medium text-white/90 hover:bg-white/15 focus-visible:outline-2 focus-visible:outline-peach`}
                >
                  <SwitchCamera className="h-3.5 w-3.5" />
                  <span>{facingMode === 'environment' ? 'Cámara trasera' : 'Cámara frontal'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    stopCameraStream();
                    setCameraOpen(false);
                  }}
                  className="inline-flex size-11 items-center justify-center rounded-lg bg-white/10 text-white/80 hover:bg-white/20 focus-visible:outline-2 focus-visible:outline-peach lg:size-10"
                  aria-label="Cerrar cámara"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            <div className="grid gap-4 md:grid-cols-[1fr_320px] md:items-center">
              <div className="relative aspect-[16/10] max-h-[280px] w-full overflow-hidden rounded-xl bg-black/70">
                <video
                  ref={attachCameraVideo}
                  autoPlay
                  playsInline
                  muted
                  className="h-full w-full object-cover"
                />
                <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                  <div className="h-40 w-40 rounded-2xl border-2 border-white/60 shadow-[0_0_0_9999px_rgba(0,0,0,0.28)]" />
                </div>
              </div>

              <div className="space-y-3 text-xs text-white/80">
                <p className="leading-relaxed">
                  <strong className="text-white">Verificación humana obligatoria:</strong> al detectar un QR, la
                  ficha se congela 30 segundos con su foto privada antes de guardar el ingreso.
                </p>
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    const raw = hwTokenInput.trim();
                    setHwTokenInput('');
                    if (raw) void submitQrToken(raw, 'MANUAL_DESKTOP');
                  }}
                  className="flex gap-2"
                >
                  <input
                    type="password"
                    value={hwTokenInput}
                    onChange={(e) => setHwTokenInput(e.target.value)}
                    placeholder="Lector óptico directo (Enter)…"
                    autoComplete="off"
                    maxLength={256}
                    className={`${actionSize} min-w-0 flex-1 rounded-lg border border-white/15 bg-white/10 px-3 text-base text-white placeholder:text-white/60 focus-visible:outline-2 focus-visible:outline-peach lg:text-sm`}
                  />
                  <button
                    type="submit"
                    disabled={busy || hwTokenInput.trim().length < 16}
                    aria-label="Leer código QR"
                    className={`${actionSize} inline-flex items-center justify-center rounded-lg bg-wine px-3 text-xs font-semibold text-white focus-visible:outline-2 focus-visible:outline-peach disabled:opacity-40`}
                  >
                    <QrCode className="h-4 w-4" />
                  </button>
                </form>
              </div>
            </div>
          </div>
        </motion.section>
      )}
    </AnimatePresence>
  );
  const gateSearch = (
    <div className="relative" role="search" aria-label="Búsqueda de estudiantes en puerta">
      <div className="flex min-h-[56px] items-center justify-between gap-3 px-4 sm:px-5">
        <div className="flex min-w-0 flex-1 items-center gap-3 self-stretch">
          <GateDesignIcon name="search" />
          <input
            ref={omniInputRef}
            type={operatorReadsQr && !activePreview ? "password" : "text"}
            readOnly={gateOperator && (busy || !!activePreview)}
            autoComplete={gateOperator ? "off" : undefined}
            autoCapitalize={gateOperator ? "none" : undefined}
            spellCheck={gateOperator ? false : undefined}
            aria-label={gateOperator ? "Escanea el carné o busca un estudiante" : "Buscar estudiante en puerta"}
            aria-keyshortcuts="F2 /"
            value={gateOperator && activePreview ? "" : omniQuery}
            onChange={(e) => setOmniQuery(e.target.value)}
            onKeyDown={(e) => {
              if (gateOperator && e.key === 'Enter') {
                e.preventDefault();
                if (busy || activePreview || e.repeat || e.nativeEvent.isComposing) return;
                if (operatorReadsQr) {
                  const token = omniQuery.trim();
                  setOmniQuery('');
                  void submitQrToken(token, 'MANUAL_DESKTOP');
                  return;
                }
              }
              if (!omniMatches.length) {
                if (e.key === 'Escape' && omniQuery) setOmniQuery('');
                return;
              }
              if (e.key === 'ArrowDown') {
                e.preventDefault();
                setOmniActiveIdx((i) => (i + 1) % omniMatches.length);
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                setOmniActiveIdx((i) => (i - 1 + omniMatches.length) % omniMatches.length);
              } else if (e.key === 'Escape') {
                e.preventDefault();
                setOmniQuery('');
              } else if (e.key === 'Enter') {
                const chosen = omniMatches[omniActiveIdx];
                if (chosen && chosen.status === 'NO_ENTRY' && shiftOpen) {
                  e.preventDefault();
                  void handleStartManualPreview(chosen);
                }
              }
            }}
            placeholder={
              gateOperator && operatorCanScan ? 'Escanea el carné o busca un estudiante…' : rosterReady
                ? 'Busca por nombre, apellido o código…'
                : entriesLoading
                  ? 'Cargando el padrón del turno…'
                  : currentGateDay
                    ? 'El padrón del turno no está disponible'
                    : currentShift?.isSchoolDay === false
                      ? 'Hoy es día no lectivo'
                      : 'Abre el turno para habilitar la búsqueda…'
            }
            disabled={gateOperator ? !operatorCanScan : !rosterReady}
            className="min-w-0 flex-1 self-stretch bg-transparent text-base font-medium text-ink caret-wine placeholder:font-normal placeholder:text-ink-muted focus:outline-hidden disabled:cursor-not-allowed lg:text-[0.9375rem]"
          />
        </div>

        <div className="flex shrink-0 items-center gap-2">
          {omniQuery && !(gateOperator && activePreview) ? (
            <button
              type="button"
              onClick={() => setOmniQuery('')}
              className={`${actionSize} rounded-lg px-2 text-sm font-medium text-ink-secondary hover:text-wine focus-visible:outline-2 focus-visible:outline-wine`}
            >
              Limpiar
            </button>
          ) : rosterReady && (
            <span className="hidden items-center gap-1.5 sm:flex" aria-hidden="true">
              <kbd className="rounded-md border border-hairline bg-tint px-2 py-1 font-mono text-xs text-ink-secondary">F2</kbd>
              <kbd className="rounded-md border border-hairline bg-tint px-2 py-1 font-mono text-xs text-ink-secondary">/</kbd>
            </span>
          )}
        </div>
      </div>

      {/* Docked Instant Result Rows */}
      <AnimatePresence initial={false}>
        {omniQuery.trim().length > 0 && rosterReady && (!gateOperator || (!activePreview && !operatorReadsQr && operatorCanScan && operatorRosterReady)) && (
          <motion.div
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: 'auto' }}
            exit={{ opacity: 0, height: 0 }}
            transition={{ duration: 0.18, ease: EASE_POP }}
            className="overflow-hidden border-t border-[#EFE5DD] bg-[#FAF5F0]"
          >
            {omniMatches.length === 0 ? (
              <div className="px-5 py-3 text-xs text-ink-muted">
                Sin coincidencias en este turno.
              </div>
            ) : (
              <div role="listbox" aria-label="Resultados rápidos de puerta" className="divide-y divide-[#EFE5DD]">
                {omniMatches.map((m, idx) => {
                  const isSelected = idx === omniActiveIdx;
                  const canRegister = m.status === 'NO_ENTRY' && shiftOpen;
                  const punctuality = PUNCTUALITY_BADGES[m.punctuality ?? 'UNDETERMINED'];
                  return (
                    <div
                      key={m.studentId}
                      role="option"
                      aria-selected={isSelected}
                      onMouseEnter={() => setOmniActiveIdx(idx)}
                      className={`flex flex-col justify-between gap-3 px-4 py-3 transition-colors focus-within:bg-wine-soft/60 sm:px-5 lg:flex-row lg:items-center ${
                        isSelected ? 'bg-wine-soft/70' : ''
                      }`}
                    >
                      <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5">
                        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[9px] bg-[#F2DFDF] text-[11px] font-bold text-wine">
                          {m.initials}
                        </span>
                        <span className="text-base font-semibold text-ink wrap-anywhere">{m.naturalName}</span>
                        <span className="text-[0.8125rem] text-ink-secondary wrap-anywhere">{m.cleanSection}</span>
                        {m.status === 'ENTRY' ? (
                          <>
                            <span className="font-mono text-[0.9375rem] font-medium text-ink tabular-nums">{formatLimaTime(m.arrivalTime)}</span>
                            <span className={`rounded-lg px-2.5 py-0.5 text-xs font-semibold ${punctuality.tone}`}>
                              {punctuality.label}
                            </span>
                          </>
                        ) : m.status === 'EXEMPT' ? (
                          <span className="rounded-full bg-[#EFE7E0] px-2.5 py-0.5 text-[11px] font-medium text-[#6B5D57]">
                            Exento
                          </span>
                        ) : (
                          <span className="rounded-full bg-[#EFE7E0] px-2.5 py-0.5 text-[11px] font-medium text-[#6B5D57]">
                            Sin ingreso hoy
                          </span>
                        )}
                      </div>

                      {canRegister && (
                        <div className="flex flex-wrap items-center gap-2 lg:shrink-0">
                          <select
                            value={manualReasonIdx}
                            onChange={(e) => setManualReasonIdx(Number(e.target.value))}
                            aria-label="Motivo de ingreso sin carnet"
                            className={`${actionSize} glass-control max-w-full rounded-lg px-2.5 text-sm font-medium text-ink-secondary focus-visible:outline-2 focus-visible:outline-wine`}
                          >
                            {MANUAL_REASONS.map((r, rIdx) => (
                              <option key={r.short} value={rIdx}>
                                {r.short}
                              </option>
                            ))}
                          </select>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleStartManualPreview(m)}
                            className={`${actionSize} inline-flex items-center gap-1.5 rounded-lg bg-wine px-3.5 text-sm font-semibold text-white transition-colors hover:bg-wine-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-wine disabled:opacity-50`}
                          >
                            <Check className="h-3.5 w-3.5" />
                            <span>Registrar ingreso</span>
                            {isSelected && (
                              <span className="font-mono text-[11px] text-[#F3CBD4]">↵</span>
                            )}
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
  return (
    <div className={gateOperator ? "mx-auto w-full max-w-[1108px] pb-14 pt-1" : "mx-auto w-full max-w-[1360px] pb-14 pt-1"}>
      {gateOperator ? (
        <GateOperatorConsole
          key={currentGateDay?.id ?? currentShift?.id ?? school.id}
          schoolDay={schoolDay}
          shiftLabel={currentShift ? [currentShift.name, currentShift.levelName].filter(Boolean).join(' · ') : 'Turno escolar'}
          shiftSelector={shifts.length > 1 ? (
            <select aria-label="Turno escolar" className={workspaceButton} value={currentShift?.id ?? ''}
              disabled={busy || entriesLoading || !!activePreview} onChange={event => {
                setCameraOpen(false);
                stopCameraStream();
                setOmniQuery('');
                void handleSelectShift(event.target.value);
              }}>
              {shifts.map(shift => <option key={shift.id} value={shift.id}>{shift.name} · {shift.levelName}</option>)}
            </select>
          ) : undefined}
          status={!channels.gateEnabled ? { label: 'Control de puerta desactivado', tone: 'text-ink-secondary', dot: 'bg-ink-muted' }
            : shiftOpen ? { label: 'Recepción abierta', tone: 'bg-[#e8f2ea] text-[#235438]', dot: 'bg-[#2b7a4b]' }
            : currentShift?.isSchoolDay === false ? { label: 'Día no lectivo', tone: 'text-ink-secondary', dot: 'bg-ink-muted' } : shiftStatus}
          scheduleLabel={channels.gateEnabled && shiftOpen && shiftSchedule?.closeTime ? "Cierra a las " + formatShortTime(shiftSchedule.closeTime) : ""}
          closeLabel={currentGateDay?.closedAt ? "Cerrado a las " + formatShortTime(formatLimaTime(currentGateDay.closedAt))
            : shiftSchedule?.closeTime ? "Cierre automático a las " + formatShortTime(shiftSchedule.closeTime) : ""}
          controls={<>
            {gatePoints.length > 1 && operatorCanScan && (
              <select value={selectedPointId} onChange={event => setSelectedPointId(event.target.value)}
                disabled={busy || !!activePreview} aria-label="Punto de ingreso" className={workspaceButton}>
                {gatePoints.map(point => <option key={point.id} value={point.id}>{point.name}</option>)}
              </select>
            )}
            {operatorCanScan && <button type="button" className={workspaceButton} aria-pressed={cameraOpen}
              onClick={() => {
                setCameraOpen(!cameraOpen);
                if (cameraOpen) stopCameraStream();
                else void startCameraStream(facingMode);
              }}>
              <Camera size={16} aria-hidden="true" />{cameraOpen ? 'Ocultar cámara' : 'Usar cámara'}
            </button>}
            {channels.gateEnabled && shiftClosed && currentGateDay && (
              <button type="button" className={workspaceButton} disabled={busy || gatePoints.length === 0}
                onClick={() => setClosedArrivalGateDayId(currentGateDay.id)}>
                <Plus size={16} aria-hidden="true" />Registrar ingreso
              </button>
            )}
          </>}
          feedback={feedback}
          scanner={<div className="overflow-hidden rounded-[10px] border border-wine/60 focus-within:ring-2 focus-within:ring-wine/30">{gateSearch}</div>}
          camera={cameraPanel}
          verification={operatorPreview && <GateOperatorVerification
            name={formatNaturalName(operatorPreview.student.displayName)}
            section={parseSectionParts(operatorPreview.student.sectionLabel).cleanFull}
            photo={safePhoto && !photoBroken ? <img src={safePhoto} alt="Foto privada de verificación"
              referrerPolicy="no-referrer" onError={() => setPhotoBroken(true)} className="size-full object-cover" /> : null}
            time={formatShortTime(formatLimaTime(operatorPreview.observedAt))}
            punctuality={operatorPreview.suggestedPunctuality}
            remaining={previewRemainingSec}
            busy={busy}
            onConfirm={() => void handleConfirmPreview()}
            onCancel={() => void handleCancelPreview()}
          />}
          ready={operatorCanScan && !activePreview && !busy}
          processing={busy && !activePreview}
          hasDay={Boolean(channels.gateEnabled && currentGateDay)}
          closed={shiftClosed}
          loading={entriesLoading}
          roster={operatorRosterReady ? enrichedRoster : null}
          metrics={metrics}
          grades={operatorRosterReady ? gradesSummary : []}
          receipt={operatorReceipt}
          formatTime={timestamp => formatShortTime(formatLimaTime(timestamp))}
          onRefresh={() => { if (currentGateDay) void loadEntries(currentGateDay.id, false); }}
          onVerify={studentId => {
            if (!operatorCanScan || !operatorRosterReady || !currentGateDay) return;
            const student = enrichedRoster.find(row => row.studentId === studentId && row.status === 'NO_ENTRY');
            if (student) void handleStartManualPreview(student);
          }}
          beforeDetails={() => {
            setCameraOpen(false);
            stopCameraStream();
          }}
        />
      ) : (<>
      <header className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
          <div className="min-w-0">
            <h1 className="font-serif text-[2rem] leading-tight font-semibold tracking-[-0.03em] text-ink sm:text-[2.125rem]">
              Control de puerta
            </h1>
            <p className="mt-1 text-sm text-ink-secondary">{formatSchoolDay(schoolDay)}</p>
          </div>
          <div className="glass-control inline-flex min-h-[50px] shrink-0 items-center gap-2.5 rounded-xl px-3 py-1.5 leading-tight">
            <Clock size={18} strokeWidth={1.8} className="shrink-0 text-wine" aria-hidden="true" />
            <dl>
              <dt className="text-xs text-ink-secondary">Hora del servidor</dt>
              <dd className="font-mono text-base font-medium text-ink tabular-nums">{serverClockStr || '—'}</dd>
            </dl>
          </div>
        </div>

        <div className="precision-surface relative z-10 flex min-w-0 flex-wrap items-center gap-x-5 gap-y-3 rounded-[18px] px-3.5 py-3 sm:px-4">
          <div className="flex min-w-0 max-w-full flex-col items-start gap-1.5">
            <span role="status" className={`inline-flex items-center gap-2 text-[0.8125rem] font-semibold ${shiftStatus.tone}`}>
              <span className={`size-1.5 shrink-0 rounded-full ${shiftStatus.dot}`} aria-hidden="true" />
              {shiftStatus.label}
            </span>
            {shifts.length > 0 && (
              <div
                role="tablist"
                aria-label="Seleccionar turno escolar"
                className="inline-flex max-w-full flex-wrap items-center gap-0.5 rounded-lg border border-hairline bg-subtle p-1"
              >
                {shifts.map((sh) => {
                  const active = sh.id === currentShift?.id;
                  return (
                    <button
                      key={sh.id}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => void handleSelectShift(sh.id)}
                      className={`relative min-h-11 rounded-lg px-3 py-1 text-[0.8125rem] transition-colors focus-visible:outline-2 focus-visible:outline-wine lg:min-h-8 ${
                        active ? 'font-semibold text-wine' : 'font-medium text-ink-secondary hover:text-ink'
                      }`}
                    >
                      {active && (
                        <motion.span
                          layoutId="gate-shift-pill"
                          transition={{ type: 'spring', stiffness: 460, damping: 36 }}
                          className="absolute inset-0 rounded-[7px] bg-white shadow-[0_1px_2px_rgba(30,20,18,0.06)]"
                        />
                      )}
                      <span className="relative z-10">
                        {sh.levelName} · {sh.name}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          <dl className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2 leading-tight sm:gap-x-5">
            <div className="flex items-center gap-2.5 sm:border-l sm:border-hairline sm:pl-5">
              <ClockAlert size={18} strokeWidth={1.8} className="shrink-0 text-[#9a520b]" aria-hidden="true" />
              <div>
                <dt className="text-[0.8125rem] text-ink-secondary">Tardanza desde</dt>
                <dd className="mt-1 font-mono text-base font-medium text-ink tabular-nums">{lateFromStr}</dd>
              </div>
            </div>
            <div className="flex items-center gap-2.5 border-l border-hairline pl-4 sm:pl-5">
              <CalendarClock size={18} strokeWidth={1.8} className="shrink-0 text-wine" aria-hidden="true" />
              <div>
                <dt className="text-[0.8125rem] text-ink-secondary">Cierre automático</dt>
                <dd className="mt-1 font-mono text-base font-medium text-wine tabular-nums">{closeTimeStr}</dd>
              </div>
            </div>
          </dl>

          <div className="relative ml-auto flex min-w-0 max-w-full flex-wrap items-center gap-2.5">
            {gatePoints.length > 1 && (
              <select
                value={selectedPointId}
                onChange={(e) => setSelectedPointId(e.target.value)}
                aria-label="Punto de ingreso"
                className={`${actionSize} glass-control min-w-0 max-w-full truncate rounded-lg px-3 text-sm font-medium text-ink focus-visible:outline-2 focus-visible:outline-wine`}
              >
                {gatePoints.map((pt) => (
                  <option key={pt.id} value={pt.id}>
                    {pt.name}
                  </option>
                ))}
              </select>
            )}

            {shiftOpen && isAdmin && (
              <button
                type="button"
                disabled={busy}
                onClick={() => setCloseConfirmGateDayId(gateDayId ?? null)}
                className={`${toolbarAction} ${toolbarSecondary}`}
              >
                <LockKeyhole size={18} strokeWidth={1.8} className="shrink-0 text-wine" aria-hidden="true" />
                <span>{canAdvanceClose ? 'Adelantar cierre' : 'Cerrar turno'}</span>
              </button>
            )}

            {shiftOpen && (
              <button
                type="button"
                onClick={() => {
                  const next = !cameraOpen;
                  setCameraOpen(next);
                  if (next) {
                    void startCameraStream(facingMode);
                  } else {
                    stopCameraStream();
                  }
                }}
                aria-pressed={cameraOpen}
                className={`${toolbarAction} border ${
                  cameraOpen
                    ? 'border-wine/30 bg-wine-soft text-wine hover:bg-wine-soft/75'
                    : 'border-wine-deep bg-wine-deep text-white hover:border-wine-hover hover:bg-wine-hover active:bg-wine'
                }`}
              >
                <Camera size={18} strokeWidth={1.8} className="shrink-0" aria-hidden="true" />
                <span>{cameraOpen ? 'Ocultar cámara' : 'Usar cámara'}</span>
              </button>
            )}

            {channels.gateEnabled && !currentGateDay && isAdmin && currentShift?.isSchoolDay !== false && (
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleOpenShiftDay()}
                className={`${toolbarAction} bg-wine-deep text-white hover:bg-wine-hover active:bg-wine`}
              >
                <DoorOpen size={18} strokeWidth={1.8} className="shrink-0" aria-hidden="true" />
                <span>Abrir turno</span>
              </button>
            )}

            {shiftClosed && (
              <button
                type="button"
                disabled={busy || gatePoints.length === 0}
                onClick={() => setClosedArrivalGateDayId(gateDayId ?? null)}
                className={`${toolbarAction} ${toolbarSecondary}`}
              >
                <Plus size={18} strokeWidth={1.8} className="shrink-0 text-wine" aria-hidden="true" />
                <span>Registrar ingreso</span>
              </button>
            )}

            {isAdmin && (
              <SettingsDialog
                title="Ajustes de Control de puerta"
                description="Configura cómo se registran los ingresos al colegio."
                label="Control de puerta"
                hint="Permite al personal de puerta registrar ingresos."
                enabled={channels.gateEnabled}
                version={channels.version}
                triggerClassName={`${toolbarAction} ${toolbarSecondary}`}
                disabled={busy}
                confirmation={(enabled) => `El control de puerta está ${enabled ? 'activado' : 'desactivado'}.`}
                onSave={saveGateSettings}
              />
            )}
          </div>
        </div>
      </header>

      {/* -------------------------------------------------------------------- */}
      {/* FEEDBACK BANNER OR CONFIRMED STAMP                                   */}
      {/* -------------------------------------------------------------------- */}
      {feedback}


      {/* -------------------------------------------------------------------- */}
      {/* OPTIONAL LIVE OPTICAL QR CAMERA PANEL (Mobile One-Handed + Desktop)  */}
      {/* -------------------------------------------------------------------- */}
      {cameraPanel}


      {/* -------------------------------------------------------------------- */}
      {/* 2. SIGNATURE UNIVERSAL OMNI-BAR + 30s FROZEN IDENTITY PASS           */}
      {/*    (21st CommandMenu keyboard & spring height-morph pattern)         */}
      {/* -------------------------------------------------------------------- */}
      <div
        onPointerMove={handlePointerGlow}
        className="precision-surface spotlight-surface mt-6 rounded-[20px] focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-wine/60"
      >
        {activePreview ? (
          /* 30-SECOND FROZEN INSTITUTIONAL VERIFICATION PASS */
          <motion.div
            key="frozen-preview"
            initial={{ opacity: 0, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.2, ease: EASE_POP }}
          >
            <div className="flex flex-wrap items-center justify-between gap-2 bg-wine px-4 py-2.5 text-white sm:px-5">
              <div className="flex items-center gap-2 text-[11px] font-bold tracking-[0.08em] uppercase">
                <ShieldCheck className="h-4 w-4 text-[#9BF0C7]" />
                <span>Identidad verificada · Ficha congelada</span>
              </div>
              <div className="flex items-center gap-3 font-mono text-xs tabular-nums">
                <span className="text-[#F3D3C6]">{activePreview.student.code}</span>
                <span className="rounded-md bg-white/15 px-2 py-0.5 font-semibold text-white">
                  00:{String(previewRemainingSec).padStart(2, '0')}s
                </span>
              </div>
            </div>

            {/* Smooth 30s countdown hairline */}
            <div className="h-1 w-full bg-[#F2E8E1]">
              <div
                className="h-full bg-wine motion-safe:transition-[width] motion-safe:duration-300"
                style={{ width: `${Math.min(100, (previewRemainingSec / 30) * 100)}%` }}
              />
            </div>

            <div className="flex flex-col justify-between gap-4 p-4 sm:flex-row sm:items-center sm:p-5">
              <div className="flex min-w-0 items-center gap-4">
                <div className="flex h-[74px] w-[66px] shrink-0 items-center justify-center overflow-hidden rounded-xl border border-[#E6D8CE] bg-[#F5ECE6]">
                  {safePhoto && !photoBroken ? (
                    <img
                      src={safePhoto}
                      alt="Fotografía privada de verificación"
                      referrerPolicy="no-referrer"
                      onError={() => setPhotoBroken(true)}
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <div className="text-center text-[10px] font-semibold leading-tight text-wine/70 px-1">
                      Sin foto
                    </div>
                  )}
                </div>

                <div className="min-w-0 space-y-1">
                  <h2 className="text-base font-semibold text-ink wrap-anywhere">
                    {formatNaturalName(activePreview.student.displayName)}
                  </h2>
                  <p className="text-xs font-medium text-ink-secondary">
                    {parseSectionParts(activePreview.student.sectionLabel).cleanFull}
                  </p>
                  <div className="flex flex-wrap items-center gap-2 pt-0.5">
                    <span
                      className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                        activePreview.suggestedPunctuality === 'LATE'
                          ? 'bg-[#FEF0DB] text-[#9A520B]'
                          : 'bg-[#E6F6EE] text-[#146341]'
                      }`}
                    >
                      ● {activePreview.suggestedPunctuality === 'LATE' ? 'Tardanza' : 'A tiempo'}
                    </span>
                    <span className="inline-flex flex-wrap items-baseline gap-1.5 text-[0.8125rem] text-ink-secondary">
                      Hora del servidor
                      <span className="font-mono text-[0.9375rem] text-ink tabular-nums">{formatLimaTime(activePreview.observedAt)}</span>
                    </span>
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2.5 sm:shrink-0">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleCancelPreview()}
                  className={`${actionSize} glass-control rounded-xl px-3.5 text-sm font-semibold text-ink-secondary transition-colors hover:text-wine focus-visible:outline-2 focus-visible:outline-wine disabled:opacity-50`}
                >
                  Cancelar <kbd className="ml-1 font-mono text-[10px] opacity-70">Esc</kbd>
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleConfirmPreview()}
                  className={`${actionSize} inline-flex items-center gap-2 rounded-xl bg-wine px-4 text-sm font-semibold text-white transition-colors hover:bg-wine-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-wine disabled:opacity-50`}
                >
                  <Check className="h-4 w-4" />
                  <span>Confirmar ingreso</span>
                  <kbd className="rounded bg-white/15 px-1.5 py-0.5 font-mono text-[10px]">↵</kbd>
                </button>
              </div>
            </div>
          </motion.div>
        ) : (
          gateSearch
        )}
      </div>

      <div className="mt-6 grid grid-cols-1 gap-5 lg:grid-cols-12 xl:grid-cols-[minmax(0,35fr)_minmax(0,65fr)]">
        <section
          onPointerMove={handlePointerGlow}
          className="precision-surface spotlight-surface flex min-w-0 flex-col rounded-[20px] lg:col-span-4 xl:col-span-1"
          aria-labelledby="gate-progress-heading"
        >
          <div className="relative border-b border-wine/[0.08] px-4 py-4 sm:px-6">
            <h2 id="gate-progress-heading" className="font-serif text-xl font-semibold tracking-[-0.02em] text-ink">
              Avance por grado y sección
            </h2>
            <ul className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs text-ink-secondary">
              {PROGRESS_TICKS.filter(({ id }) => {
                if (id === 'EXEMPT') return rosterReady && metrics.exempt > 0;
                if (id === 'UNDETERMINED') return rosterReady && metrics.entries > metrics.onTime + metrics.late;
                return true;
              }).map(({ id, label, tone }) => (
                <li key={id} className="inline-flex items-center gap-1.5">
                  <span className={`h-3 w-[5px] rounded-sm ${tone}`} aria-hidden="true" />
                  {label}
                </li>
              ))}
            </ul>
          </div>

          {entriesLoading && !rosterReady ? (
            <div className="relative space-y-3 px-4 py-5 motion-safe:animate-pulse sm:px-6" aria-hidden="true">
              {[0, 1, 2].map((row) => <div key={row} className="h-10 rounded-lg bg-subtle/65" />)}
            </div>
          ) : gradesSummary.length > 0 ? (
            <div
              role="region"
              aria-label="Detalle del avance"
              tabIndex={0}
              className="relative max-h-80 flex-1 space-y-3 overflow-y-auto px-3 py-3 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-wine sm:px-4 lg:max-h-[30rem]"
            >
              {gradesSummary.map((grade) => {
                const gradeSelected = currentFilter?.gradeLabel === grade.gradeLabel && currentFilter.sectionLabel === undefined;
                return (
                  <div key={grade.gradeLabel}>
                    <h3>
                      <button
                        type="button"
                        aria-controls="gate-arrivals-list"
                        aria-pressed={gradeSelected}
                        disabled={!rosterReady}
                        onClick={() => toggleRosterFilter(grade.gradeLabel)}
                        className={`${actionSize} ${rosterFilterFeedback} flex w-full items-center justify-between gap-3 rounded-lg border px-2.5 py-1.5 text-left text-[0.9375rem] font-semibold ${
                          gradeSelected ? 'border-wine bg-wine-soft text-wine' : `${rosterFilterIdle} bg-subtle/70`
                        }`}
                      >
                        <span className="min-w-0 wrap-anywhere">{grade.gradeLabel}</span>
                        {grade.expected > 0 && (
                          <span className="shrink-0 font-mono text-[0.9375rem] text-wine tabular-nums">
                            {grade.entries}/{grade.expected}
                          </span>
                        )}
                      </button>
                    </h3>

                    <ul aria-label={`Secciones de ${grade.gradeLabel}`} className="mt-1.5 ml-3 divide-y divide-hairline/70 border-l border-hairline pl-2.5 sm:ml-4 sm:pl-3">
                      {grade.sectionsList.map((section) => {
                        const sectionSelected = currentFilter?.gradeLabel === grade.gradeLabel &&
                          currentFilter.sectionLabel === section.sectionLabel;
                        const hasRoster = section.expected > 0;
                        const { ON_TIME: onTime, LATE: late, UNDETERMINED: unclassified, NO_ENTRY: missing, EXEMPT: exempt } = section.counts;
                        const details = hasRoster ? [
                          late > 0 && `${late} ${late === 1 ? 'tardanza' : 'tardanzas'}`,
                          unclassified > 0 && `${unclassified} sin clasificación`,
                          missing > 0 && `${missing} sin ingreso`,
                          exempt > 0 && `${exempt} ${exempt === 1 ? 'exento' : 'exentos'}`,
                          section.entries === section.expected && 'Ingresos completos',
                        ].filter(Boolean).join(' · ') : currentGateDay && !rosterReady
                          ? 'Padrón del turno no disponible'
                          : 'Sin padrón en este turno';
                        return (
                          <li key={section.sectionLabel} className="py-0.5">
                            <button
                              type="button"
                              aria-controls="gate-arrivals-list"
                              aria-pressed={sectionSelected}
                              disabled={!rosterReady}
                              onClick={() => toggleRosterFilter(grade.gradeLabel, section.sectionLabel)}
                              className={`${actionSize} ${rosterFilterFeedback} relative flex w-full min-w-0 flex-wrap items-center justify-between gap-x-2 gap-y-1 rounded-lg border py-1 pr-2.5 pl-6 text-left ${
                                sectionSelected ? 'border-wine bg-wine-soft text-wine' : rosterFilterIdle
                              }`}
                            >
                              {sectionSelected && (
                                <Check className="absolute top-1/2 left-1.5 size-3.5 -translate-y-1/2" strokeWidth={2.25} aria-hidden="true" />
                              )}
                              <span className="min-w-0 basis-32 grow">
                                <span className="block text-sm leading-tight font-semibold wrap-anywhere">Sección {section.sectionShort}</span>
                                <span className="mt-0.5 block text-xs text-ink-secondary wrap-anywhere">
                                  {hasRoster && <span className="sr-only">{onTime} a tiempo. </span>}
                                  {details}
                                </span>
                              </span>
                              {hasRoster && (
                                <span className="ml-auto flex min-w-0 max-w-full items-center gap-2.5">
                                  <StudentProgressTicks counts={section.counts} />
                                  <span className="shrink-0 font-mono text-[0.9375rem] font-medium tabular-nums">
                                    {section.entries}/{section.expected}
                                  </span>
                                </span>
                              )}
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                );
              })}
            </div>
          ) : (
            <p className="relative flex-1 px-4 py-6 text-sm text-ink-secondary sm:px-6">
              {rosterReady
                ? 'No hay estudiantes en el padrón de este turno.'
                : currentGateDay
                  ? 'El padrón del turno no está disponible.'
                  : 'El avance se muestra al abrir el turno.'}
            </p>
          )}

          {(gradesSummary.length > 0 || activeCatalog?.sections === null) && (
            <footer className="relative border-t border-wine/[0.08] px-4 py-2.5 text-xs text-ink-secondary sm:px-6">
              {gradesSummary.length > 0 && (
                <p>
                  {gradesSummary.length} {gradesSummary.length === 1 ? 'grado' : 'grados'} · {totalSectionsCount}{' '}
                  {totalSectionsCount === 1 ? 'sección' : 'secciones'}
                </p>
              )}
              {activeCatalog?.sections === null && <p role="status">No se pudieron cargar las secciones configuradas.</p>}
            </footer>
          )}
        </section>

        <section
          onPointerMove={handlePointerGlow}
          className="precision-surface spotlight-surface flex min-w-0 flex-col rounded-[20px] lg:col-span-8 xl:col-span-1"
          aria-labelledby="gate-arrivals-heading"
        >
          <div className="relative flex min-w-0 flex-wrap items-start justify-between gap-2.5 px-4 pt-4 pb-1 sm:px-6">
            <div className="min-w-0">
              <h2 id="gate-arrivals-heading" className="font-serif text-xl font-semibold tracking-[-0.02em] text-ink">
                Registros del turno
              </h2>
              <p className="mt-0.5 text-[0.8125rem] text-ink-secondary">
                {filterLabel ? 'Ingresos registrados de la selección' : 'Ingresos registrados del turno'}
              </p>
            </div>
            <div className="ml-auto flex min-w-0 max-w-full flex-wrap items-center justify-end gap-x-4 gap-y-2">
              {rosterReady && (!currentFilter || scopedMetrics.expected > 0) && (
                <span className="font-mono text-base font-medium text-wine tabular-nums">
                  {scopedMetrics.entries}/{scopedMetrics.expected}
                </span>
              )}
              {filterLabel && (
                <button
                  type="button"
                  onClick={() => setRosterFilter(null)}
                  aria-label={`Quitar filtro de ${filterLabel}`}
                  className={`${actionSize} inline-flex max-w-full items-center gap-2 rounded-lg bg-wine-soft px-3 py-1 text-left text-sm font-semibold text-wine transition-colors hover:bg-wine-soft/70 focus-visible:outline-2 focus-visible:outline-wine`}
                >
                  <span className="min-w-0 wrap-anywhere">{filterLabel}</span>
                  <X className="size-3.5 shrink-0" aria-hidden="true" />
                </button>
              )}
            </div>
          </div>

          <div
            role="group"
            aria-label="Estado del ingreso"
            className="relative flex flex-wrap items-center gap-x-5 border-b border-wine/[0.08] px-4 sm:px-6"
          >
            {([
              { id: 'ALL_ENTRIES', label: 'Ingresos', count: scopedMetrics.entries },
              { id: 'MISSING', label: shiftClosed ? 'Sin ingreso' : 'Faltan llegar', count: scopedMetrics.noEntry },
              { id: 'LATE', label: 'Tardanzas', count: scopedMetrics.late },
              { id: 'EXEMPT', label: 'Exentos', count: scopedMetrics.exempt },
            ] as const).map((tab) => (
              <button
                key={tab.id}
                type="button"
                aria-controls="gate-arrivals-list"
                aria-pressed={statusTab === tab.id}
                onClick={() => {
                  soundFX.tick();
                  setStatusTab(tab.id);
                }}
                className={`${actionSize} inline-flex items-center gap-1.5 border-b-2 text-sm transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-wine ${
                  statusTab === tab.id
                    ? 'border-wine font-semibold text-ink'
                    : 'border-transparent font-medium text-ink-secondary hover:text-wine'
                }`}
              >
                {tab.label}
                {rosterReady && (
                  <span className="font-mono text-xs font-medium text-wine tabular-nums">{tab.count}</span>
                )}
              </button>
            ))}
          </div>

          <div
            id="gate-arrivals-list"
            role="region"
            aria-label="Lista de estudiantes"
            aria-busy={entriesLoading}
            tabIndex={0}
            className="relative max-h-[27rem] min-w-0 flex-1 overflow-y-auto focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-wine"
          >
            {!currentGateDay ? (
              <div className="max-w-[64ch] px-4 py-8 sm:px-6">
                {currentShift?.isSchoolDay === false ? (
                  <>
                    <p className="text-base font-semibold text-ink">Hoy es día no lectivo según el calendario escolar</p>
                    <p className="mt-1.5 text-sm leading-relaxed text-ink-secondary">
                      {currentShift.dayReason ? `${currentShift.dayReason}. ` : ''}
                      Si hay una actividad extraordinaria, habilita esta fecha en{' '}
                      <strong className="font-semibold">Horarios y calendario</strong> para abrir el turno de puerta.
                    </p>
                  </>
                ) : (
                  <>
                    <p className="text-base font-semibold text-ink">El turno aún no ha sido abierto hoy</p>
                    <p className="mt-1.5 text-sm text-ink-secondary">
                      {isAdmin
                        ? 'Haz clic en «Abrir turno» arriba para fijar el padrón esperado y comenzar a recibir ingresos.'
                        : 'Solicita al administrador la apertura del turno escolar.'}
                    </p>
                  </>
                )}
              </div>
            ) : entriesLoading && !rosterReady ? (
              <div className="divide-y divide-hairline" role="status">
                <span className="sr-only">Cargando registros del turno…</span>
                {[0, 1, 2].map((row) => (
                  <div key={row} className="flex items-center justify-between gap-3 px-4 py-4 motion-safe:animate-pulse sm:px-6">
                    <div className="h-4 w-40 max-w-[60%] rounded bg-subtle" />
                    <div className="h-4 w-16 rounded bg-subtle" />
                  </div>
                ))}
              </div>
            ) : !rosterReady ? (
              <p className="px-4 py-8 text-sm text-ink-secondary sm:px-6">No se pudieron cargar los registros del turno.</p>
            ) : currentFilter && scopedMetrics.expected === 0 ? (
              <p className="px-4 py-8 text-sm text-ink-secondary sm:px-6" role="status">
                La selección no tiene padrón en este turno.
              </p>
            ) : filteredStudentRows.length === 0 ? (
              <p className="px-4 py-8 text-sm text-ink-secondary sm:px-6" role="status">
                {statusTab === 'ALL_ENTRIES'
                  ? 'Aún no se han registrado ingresos en esta selección.'
                  : statusTab === 'MISSING'
                    ? 'No hay estudiantes sin ingreso en esta selección.'
                    : 'Sin registros para este estado.'}
              </p>
            ) : (
              <ul className="divide-y divide-wine/[0.07]">
                {filteredStudentRows.map((row) => {
                  const isEntry = row.status === 'ENTRY';
                  const canQuickRegister = row.status === 'NO_ENTRY' && shiftOpen;
                  const punctuality = PUNCTUALITY_BADGES[row.punctuality ?? 'UNDETERMINED'];
                  return (
                    <li
                      key={row.studentId}
                      className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 px-4 py-2.5 transition-colors hover:bg-tint sm:px-6"
                    >
                      <div className="flex min-w-0 items-center gap-3">
                        <span className="hidden size-8 shrink-0 place-items-center rounded-full bg-wine-soft text-xs font-semibold text-wine sm:grid" aria-hidden="true">
                          {row.initials}
                        </span>
                        <div className="min-w-0">
                          <p className="text-base leading-snug font-semibold text-ink wrap-anywhere">{row.naturalName}</p>
                          <p className="mt-0.5 text-[0.8125rem] leading-snug text-ink-secondary wrap-anywhere">
                            {row.cleanSection}
                            {isEntry && row.method && (
                              <span className={row.method === 'MANUAL' ? 'font-medium text-wine' : ''}>
                                {' · '}{methodLabel(row.method)}
                              </span>
                            )}
                          </p>
                        </div>
                      </div>

                      <div className="flex max-w-[7.5rem] flex-wrap items-center justify-end gap-x-4 gap-y-1 sm:max-w-none">
                        {isEntry ? (
                          <>
                            <span className="whitespace-nowrap font-mono text-base font-medium text-ink tabular-nums">
                              {formatLimaTime(row.arrivalTime)}
                            </span>
                            <span className={`min-w-[5.625rem] rounded-lg px-2.5 py-1 text-center text-xs font-semibold ${punctuality.tone}`}>
                              {punctuality.label}
                            </span>
                          </>
                        ) : canQuickRegister ? (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleStartManualPreview(row)}
                            aria-label={`Registrar ingreso de ${row.naturalName}`}
                            className={`${actionSize} inline-flex items-center gap-0.5 rounded-lg border border-hairline bg-white px-2.5 text-sm font-semibold text-wine transition-colors hover:border-wine/40 hover:bg-wine-soft/35 focus-visible:outline-2 focus-visible:outline-wine disabled:opacity-50`}
                          >
                            Registrar <ChevronRight className="size-4" aria-hidden="true" />
                          </button>
                        ) : (
                          <span className={`rounded-lg px-2.5 py-1 text-xs font-semibold ${
                            row.status === 'EXEMPT' ? 'bg-subtle text-ink-secondary' : 'bg-[#fcecef] text-[#8c1d35]'
                          }`}>
                            {row.status === 'EXEMPT' ? 'Exento' : shiftClosed ? 'Sin ingreso' : 'Pendiente'}
                          </span>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          {currentGateDay && (
            <footer className="relative flex flex-wrap items-center justify-between gap-x-3 border-t border-wine/[0.08] px-4 py-1 text-xs text-ink-secondary sm:px-6">
              {(shiftOpen || shiftClosing) && rosterReady && (
                <span className="inline-flex items-center gap-2">
                  <span className="size-1.5 rounded-full bg-[#2b7a4b]" aria-hidden="true" />
                  Sincronización automática
                </span>
              )}
              <button
                type="button"
                disabled={entriesLoading}
                onClick={() => void loadEntries(currentGateDay.id, false)}
                className={`${actionSize} ml-auto inline-flex items-center gap-2 rounded-lg px-2 text-[0.8125rem] font-semibold text-wine transition-colors hover:bg-wine-soft/50 focus-visible:outline-2 focus-visible:outline-wine disabled:opacity-50`}
              >
                <GateDesignIcon name="refresh" />
                {entriesLoading ? 'Actualizando…' : 'Actualizar ahora'}
              </button>
            </footer>
          )}
        </section>
      </div>

      </>)}

      {/* -------------------------------------------------------------------- */}
      {/* CLOSE SHIFT CONFIRMATION MODAL                                       */}
      {/* -------------------------------------------------------------------- */}
      <AnimatePresence>
        {isAdmin && shiftOpen && gateDayId && closeConfirmGateDayId === gateDayId && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/35 p-4 backdrop-blur-[2px]"
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.96, y: 8 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 8 }}
              transition={{ duration: 0.18, ease: EASE_POP }}
              className="w-full max-w-md rounded-2xl border border-[#E5D9CF] bg-white p-6 shadow-xl"
            >
              <h2 className="font-serif text-xl font-semibold text-ink">
                {canAdvanceClose ? 'Adelantar cierre de puerta' : 'Cerrar turno de puerta'}
              </h2>
              <p className="mt-2 text-xs leading-relaxed text-ink-secondary">
                Se cerrará el turno <strong>{currentShift?.name}</strong> con{' '}
                <strong>{metrics.entries}</strong> ingresos confirmados de{' '}
                <strong>{metrics.expected}</strong> esperados. Los{' '}
                <strong>{metrics.noEntry}</strong> estudiantes pendientes quedarán como falta de ingreso en
                puerta (sin generar ausencias en aula).
              </p>
              <div className="mt-6 flex items-center justify-end gap-2.5">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setCloseConfirmGateDayId(null)}
                  className="rounded-xl border border-[#E3D6CC] px-4 py-2 text-xs font-semibold text-ink-secondary hover:bg-[#FAF5F0]"
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleCloseShiftDay()}
                  className="rounded-xl bg-wine px-4 py-2 text-xs font-semibold text-white hover:bg-[#651D30] disabled:opacity-50"
                >
                  Confirmar cierre
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}

        {shiftClosed && closedArrivalGateDayId && closedArrivalGateDayId === gateDayId && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/35 p-4 backdrop-blur-[2px]"
          >
            <motion.form
              onSubmit={(e) => void handleRegisterClosedArrival(e)}
              initial={{ opacity: 0, scale: 0.96, y: 8 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 8 }}
              transition={{ duration: 0.18, ease: EASE_POP }}
              className="w-full max-w-md rounded-2xl border border-[#E5D9CF] bg-white p-6 shadow-xl"
            >
              <h2 className="font-serif text-xl font-semibold text-ink">Registrar ingreso con el turno cerrado</h2>
              <p className="mt-1.5 text-xs text-ink-secondary">
                Al guardar, el ingreso se agrega al turno como tardanza con la hora de llegada y el motivo indicados.
              </p>
              <div className="mt-4 space-y-3 text-xs">
                <div className="grid grid-cols-2 gap-3">
                  <label className="block space-y-1 font-medium text-ink">
                    <span>Código del estudiante</span>
                    <input
                      type="text"
                      required
                      minLength={2}
                      maxLength={64}
                      value={excStudentCode}
                      onChange={(e) => setExcStudentCode(e.target.value)}
                      placeholder="Ej. EST-2026-0014"
                      className="w-full rounded-lg border border-[#E3D6CC] px-3 py-2 font-mono text-xs focus:border-wine focus:outline-none"
                    />
                  </label>
                  <label className="block space-y-1 font-medium text-ink">
                    <span>Hora de llegada</span>
                    <input
                      type="time"
                      required
                      value={excDeclaredTime}
                      onChange={(e) => setExcDeclaredTime(e.target.value)}
                      className="w-full rounded-lg border border-[#E3D6CC] px-3 py-2 font-mono text-xs focus:border-wine focus:outline-none"
                    />
                  </label>
                </div>
                <label className="block space-y-1 font-medium text-ink">
                  <span>Motivo del registro (mínimo 10 caracteres)</span>
                  <textarea
                    rows={3}
                    required
                    minLength={10}
                    maxLength={400}
                    value={excReason}
                    onChange={(e) => setExcReason(e.target.value)}
                    placeholder="Ej. Llegó tras una cita y presentó una constancia en portería."
                    className="w-full rounded-lg border border-[#E3D6CC] px-3 py-2 text-xs focus:border-wine focus:outline-none"
                  />
                </label>
              </div>
              <div className="mt-5 flex items-center justify-end gap-2.5">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setClosedArrivalGateDayId(null)}
                  className="rounded-xl border border-[#E3D6CC] px-4 py-2 text-xs font-semibold text-ink-secondary hover:bg-[#FAF5F0]"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="rounded-xl bg-wine px-4 py-2 text-xs font-semibold text-white hover:bg-[#651D30] disabled:opacity-50"
                >
                  Registrar ingreso
                </button>
              </div>
            </motion.form>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
