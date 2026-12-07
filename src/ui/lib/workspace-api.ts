'use client';

export type WorkspaceRole = 'ADMIN' | 'TEACHER' | 'CONTROL_STAFF' | 'GUARDIAN';

export interface WorkspaceContextItem {
  id: string;
  role: WorkspaceRole;
  kind: 'SECTION' | 'GATE_SHIFT' | 'STUDENT';
  label: string;
  detail: string;
  tutor: boolean;
  capabilities: Array<'classroom' | 'gate' | 'tutoring' | 'reports' | 'corrections'>;
}

export interface WorkspaceSchool {
  id: string;
  name: string;
  day: string;
  gateEnabled?: boolean;
  classEnabled?: boolean;
  channelsVersion?: number;
  roles: WorkspaceRole[];
  contexts: WorkspaceContextItem[];
}

export interface WorkspaceAttendanceChannels {
  gateEnabled: boolean;
  classEnabled: boolean;
  version: number;
}

export interface WorkspacePayload {
  accountId: string;
  displayName: string;
  expiresAt: string;
  schools: WorkspaceSchool[];
}

export interface GateSectionSummary {
  sectionId: string;
  label?: string;
  gradeName?: string;
  sectionName?: string;
  shiftName?: string;
  state: string;
  quality?: string;
  expected: number;
  entries: number;
  onTime?: number;
  late?: number;
  pending: number | null;
  enrolledExempt?: number;
  incidents?: number;
  lastEntry?: string | null;
  closeTime?: string | null;
}

export interface ClassSectionSummary {
  sectionId: string;
  sessionId?: string;
  label?: string;
  gradeName?: string;
  sectionName?: string;
  shiftName?: string;
  state: string;
  qualityStatus?: string;
  expectedCount: number;
  presentCount: number;
  notRegisteredCount: number;
}

export interface GateRecentArrival {
  arrivalAt: string;
  studentName: string;
  section: string;
}

export interface SupervisionDashboardResponse {
  today: string;
  timezone: string;
  updatedAt?: string;
  levelId?: string;
  levels: Array<{ id: string; name: string }>;
  sectionOptions: Array<{ sectionId: string; label: string }>;
  sections: Array<GateSectionSummary & ClassSectionSummary>;
  recent: GateRecentArrival[];
  previous: Array<{ id: string; schoolDay: string }>;
  requests: Array<{ id: string; type: string; studentName: string }>;
}

export interface UnifiedSectionRow {
  sectionId: string;
  label: string;
  levelName: string;
  shiftName: string;
  expected: number;
  gateEntries: number;
  gateOnTime: number;
  gateLate: number;
  gatePending: number;
  gateState: string;
  gateIncidents: number;
  lastEntry: string | null;
  classState: string;
  classPresent: number;
  classNotReg: number;
  classReview: boolean;
}

export interface GateSeriesDay {
  day: string;
  expected: number;
  entries: number;
  onTime: number;
  late: number;
  morningExpected: number;
  morningEntries: number;
  morningLate: number;
  afternoonExpected: number;
  afternoonEntries: number;
  afternoonLate: number;
}

export interface GatePendingPerson {
  studentId?: string;
  studentCode: string;
  studentName: string;
}

export interface DayTrendPoint {
  day: string;
  shortLabel: string;
  gateRate: number;
  classRate: number;
  gateEntries: number;
  expected: number;
  classPresent: number;
}

export interface AdminSnapshot {
  dayIso: string;
  timezone: string;
  sections: UnifiedSectionRow[];
  recent: GateRecentArrival[];
  openPreviousCount: number;
  pendingRequestsCount: number;
  totalExpected: number;
  totalEntries: number;
  totalOnTime: number;
  totalLate: number;
  totalIncidents: number;
  closedClasses: number;
  openClasses: number;
  pendingClasses: number;
  reviewClasses: number;
}

export interface StudentRecord {
  id: string;
  schoolId?: string;
  code: string;
  givenNames: string;
  familyNames: string;
  documentType: string | null;
  documentNumber: string | null;
  active: boolean;
  version: number;
  photoAvailable: boolean;
}

export interface StudentSearchHit {
  id: string;
  code: string;
  givenNames: string;
  familyNames: string;
  active: boolean;
}

function cleanSectionLabel(rawLabel?: string, gradeName?: string, sectionName?: string): string {
  const g = (gradeName || '').trim();
  const s = (sectionName || '').trim();
  if (g && s) {
    // Avoid "1.° Grado 1.° A" duplication when sectionName already starts with the grade prefix
    const numMatch = g.match(/^(\d+)/);
    if (numMatch && new RegExp(`^${numMatch[1]}\\s*[.°ºo]*\\s+`, 'i').test(s)) {
      const letter = s.replace(new RegExp(`^${numMatch[1]}\\s*[.°ºo]*\\s*`, 'i'), '').trim();
      return letter ? `${g} · ${letter}` : g;
    }
    return `${g} · ${s}`;
  }
  const raw = (rawLabel || '').trim();
  if (raw) {
    return raw.replace(/^(\d+\.\s*°\s*Grado)\s+\1?\s*(\d+\.\s*°\s*)?/i, (_, grade) => `${grade} · `);
  }
  return 'Sección';
}

export async function fetchWorkspace(): Promise<
  | { status: 'ready'; data: WorkspacePayload }
  | { status: 'expired' | 'forbidden' | 'unavailable' | 'offline' }
> {
  let res: Response;
  try {
    res = await fetch('/api/v1/workspace', {
      credentials: 'same-origin',
      cache: 'no-store',
      headers: { Accept: 'application/json' },
    });
  } catch {
    return { status: 'offline' };
  }
  if (res.status === 401) return { status: 'expired' };
  if (res.status === 403) return { status: 'forbidden' };
  if (!res.ok) return { status: 'unavailable' };
  const data = (await res.json().catch(() => null)) as WorkspacePayload | null;
  if (!data || !Array.isArray(data.schools)) return { status: 'unavailable' };
  return { status: 'ready', data };
}

export async function logoutWorkspace(): Promise<boolean> {
  try {
    const res = await fetch('/api/v1/auth/logout', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: '{}',
    });
    return res.ok || res.status === 401;
  } catch {
    return false;
  }
}

export function getPreviousWeekdays(fromIso: string, count: number): string[] {
  const days: string[] = [];
  const cursor = new Date(`${fromIso}T12:00:00Z`);
  if (Number.isNaN(cursor.getTime())) return days;
  while (days.length < count) {
    cursor.setUTCDate(cursor.getUTCDate() - 1);
    const dow = cursor.getUTCDay();
    if (dow === 0 || dow === 6) continue;
    days.push(cursor.toISOString().slice(0, 10));
  }
  return days;
}

async function fetchSupervisionAllLevels(
  schoolId: string,
  channel: 'GATE' | 'CLASS',
  schoolDay: string,
  signal?: AbortSignal
): Promise<{
  timezone: string;
  sections: Array<(GateSectionSummary & ClassSectionSummary) & { levelName: string }>;
  recent: GateRecentArrival[];
  previous: Array<{ id: string; schoolDay: string }>;
  requests: Array<{ id: string; type: string; studentName: string }>;
} | null> {
  const buildUrl = (levelId?: string) => {
    const params = new URLSearchParams({ schoolId, channel, schoolDay });
    if (levelId) params.set('levelId', levelId);
    return `/api/v1/supervision/dashboard?${params}`;
  };

  const firstRes = await fetch(buildUrl(), { credentials: 'same-origin', cache: 'no-store', signal });
  if (firstRes.status === 401 || firstRes.status === 403) return null;
  if (!firstRes.ok) throw new Error('No se pudo consultar la supervisión escolar.');
  const first = (await firstRes.json()) as SupervisionDashboardResponse;

  const levelMap = new Map<string, string>();
  for (const lvl of first.levels || []) levelMap.set(lvl.id, lvl.name);

  const firstLevelName = (first.levelId && levelMap.get(first.levelId)) || first.levels?.[0]?.name || 'General';
  const sections: Array<(GateSectionSummary & ClassSectionSummary) & { levelName: string }> =
    (first.sections || []).map((s) => ({ ...s, levelName: firstLevelName }));
  const recent: GateRecentArrival[] = [...(first.recent || [])];
  const previous = [...(first.previous || [])];
  const requests = [...(first.requests || [])];

  const remainingLevels = (first.levels || []).filter((l) => l.id !== first.levelId);
  if (remainingLevels.length > 0) {
    const chunks = await Promise.all(
      remainingLevels.map(async (lvl) => {
        const res = await fetch(buildUrl(lvl.id), { credentials: 'same-origin', cache: 'no-store', signal });
        if (!res.ok) return null;
        const body = (await res.json()) as SupervisionDashboardResponse;
        return { levelName: lvl.name, body };
      })
    );
    for (const chunk of chunks) {
      if (!chunk) continue;
      for (const s of chunk.body.sections || []) {
        sections.push({ ...s, levelName: chunk.levelName });
      }
      if (chunk.body.recent) recent.push(...chunk.body.recent);
      if (chunk.body.previous) previous.push(...chunk.body.previous);
      if (chunk.body.requests) requests.push(...chunk.body.requests);
    }
  }

  const dedupe = <T,>(arr: T[], keyFn: (x: T) => string) => {
    const seen = new Set<string>();
    return arr.filter((item) => {
      const key = keyFn(item);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  };

  return {
    timezone: first.timezone || 'America/Lima',
    sections: dedupe(sections, (s) => `${s.sectionId || s.label}`),
    recent: recent
      .sort((a, b) => Date.parse(b.arrivalAt || '0') - Date.parse(a.arrivalAt || '0'))
      .slice(0, 8),
    previous: dedupe(previous, (p) => p.id),
    requests: dedupe(requests, (r) => r.id),
  };
}

export async function fetchAdminSnapshot(
  school: WorkspaceSchool,
  dayIso: string,
  signal?: AbortSignal
): Promise<AdminSnapshot | null> {
  const [gate, classroom] = await Promise.all([
    school.gateEnabled !== false
      ? fetchSupervisionAllLevels(school.id, 'GATE', dayIso, signal)
      : Promise.resolve(null),
    school.classEnabled !== false
      ? fetchSupervisionAllLevels(school.id, 'CLASS', dayIso, signal)
      : Promise.resolve(null),
  ]);
  if (gate === null && classroom === null && school.gateEnabled !== false && school.classEnabled !== false) {
    return null;
  }

  const map = new Map<string, UnifiedSectionRow>();
  for (const g of gate?.sections || []) {
    const entriesNum = Number(g.entries) || 0;
    const lateNum = Number(g.late) || 0;
    const onTimeNum = g.onTime !== undefined ? Number(g.onTime) || 0 : Math.max(0, entriesNum - lateNum);
    map.set(g.sectionId, {
      sectionId: g.sectionId,
      label: cleanSectionLabel(g.label, g.gradeName, g.sectionName),
      levelName: g.levelName,
      shiftName: g.shiftName || (g.levelName.toLowerCase().includes('sec') ? 'Tarde' : 'Mañana'),
      expected: Number(g.expected) || 0,
      gateEntries: entriesNum,
      gateOnTime: onTimeNum,
      gateLate: lateNum,
      gatePending: Number(g.pending ?? Math.max(0, (Number(g.expected) || 0) - entriesNum)),
      gateState: g.state || 'NOT_STARTED',
      gateIncidents: Number(g.incidents) || 0,
      lastEntry: g.lastEntry ?? null,
      classState: 'PLANNED',
      classPresent: 0,
      classNotReg: 0,
      classReview: false,
    });
  }

  for (const c of classroom?.sections || []) {
    const existing = map.get(c.sectionId) || {
      sectionId: c.sectionId,
      label: cleanSectionLabel(c.label, c.gradeName, c.sectionName),
      levelName: c.levelName,
      shiftName: c.shiftName || (c.levelName.toLowerCase().includes('sec') ? 'Tarde' : 'Mañana'),
      expected: Number(c.expectedCount) || 0,
      gateEntries: 0,
      gateOnTime: 0,
      gateLate: 0,
      gatePending: Number(c.expectedCount) || 0,
      gateState: 'NOT_STARTED',
      gateIncidents: 0,
      lastEntry: null,
      classState: 'PLANNED',
      classPresent: 0,
      classNotReg: 0,
      classReview: false,
    };
    existing.classState = c.state || 'PLANNED';
    existing.classPresent = Number(c.presentCount) || 0;
    existing.classNotReg = Number(c.notRegisteredCount) || 0;
    existing.classReview = c.qualityStatus === 'REQUIRES_REVIEW';
    if (!existing.expected && c.expectedCount) existing.expected = Number(c.expectedCount);
    map.set(c.sectionId, existing);
  }

  const sections = Array.from(map.values());
  const totalExpected = sections.reduce((s, r) => s + r.expected, 0);
  const totalEntries = sections.reduce((s, r) => s + r.gateEntries, 0);
  const totalOnTime = sections.reduce((s, r) => s + r.gateOnTime, 0);
  const totalLate = sections.reduce((s, r) => s + r.gateLate, 0);
  const totalIncidents = sections.reduce((s, r) => s + r.gateIncidents, 0);
  const closedClasses = sections.filter((r) => r.classState === 'CLOSED').length;
  const openClasses = sections.filter((r) => r.classState === 'OPEN' || r.classState === 'CLOSING').length;
  const reviewClasses = sections.filter((r) => r.classReview).length;
  const pendingClasses = Math.max(0, sections.length - closedClasses - openClasses);

  return {
    dayIso,
    timezone: gate?.timezone || classroom?.timezone || 'America/Lima',
    sections,
    recent: gate?.recent || [],
    openPreviousCount: classroom?.previous?.length || 0,
    pendingRequestsCount: classroom?.requests?.length || 0,
    totalExpected,
    totalEntries,
    totalOnTime,
    totalLate,
    totalIncidents,
    closedClasses,
    openClasses,
    pendingClasses,
    reviewClasses,
  };
}

export async function fetchGateSeries(
  schoolId: string,
  from: string,
  to: string,
  signal?: AbortSignal
): Promise<GateSeriesDay[]> {
  const params = new URLSearchParams({ schoolId, from, to });
  const res = await fetch(`/api/v1/supervision/gate-series?${params}`, {
    credentials: 'same-origin',
    cache: 'no-store',
    signal,
  });
  if (!res.ok) return [];
  const body = (await res.json().catch(() => null)) as { days?: GateSeriesDay[] } | null;
  return Array.isArray(body?.days) ? body.days : [];
}

export async function fetchGateSectionPending(
  schoolId: string,
  schoolDay: string,
  sectionId: string,
  signal?: AbortSignal
): Promise<GatePendingPerson[]> {
  const params = new URLSearchParams({
    schoolId,
    channel: 'GATE',
    schoolDay,
    sectionId,
    detail: 'pending',
  });
  const res = await fetch(`/api/v1/supervision/dashboard?${params}`, {
    credentials: 'same-origin',
    cache: 'no-store',
    signal,
  });
  if (!res.ok) return [];
  const body = (await res.json().catch(() => null)) as {
    students?: Array<{ studentId?: string; studentCode?: string; studentName?: string; code?: string; name?: string }>;
    items?: Array<{ studentId?: string; studentCode?: string; studentName?: string; code?: string; name?: string }>;
  } | null;
  const rows = body?.students || body?.items || [];
  return rows.map((item) => ({
    studentId: item.studentId,
    studentCode: item.studentCode || item.code || '',
    studentName: item.studentName || item.name || 'Estudiante',
  }));
}

export async function fetchRecentTrend(
  school: WorkspaceSchool,
  days: string[],
  signal?: AbortSignal
): Promise<DayTrendPoint[]> {
  const ordered = [...days].reverse();
  const fmt = new Intl.DateTimeFormat('es-PE', { weekday: 'short', day: 'numeric', timeZone: 'UTC' });

  const results = await Promise.all(
    ordered.map(async (day) => {
      try {
        const snap = await fetchAdminSnapshot(school, day, signal);
        if (!snap || snap.totalExpected === 0) return null;
        const classPresent = snap.sections.reduce((acc, s) => acc + s.classPresent, 0);
        const d = new Date(`${day}T12:00:00Z`);
        const shortLabel = Number.isNaN(d.getTime()) ? day.slice(5) : fmt.format(d);
        return {
          day,
          shortLabel: shortLabel.charAt(0).toUpperCase() + shortLabel.slice(1),
          gateRate: Math.round((snap.totalEntries / snap.totalExpected) * 100),
          classRate: Math.round((classPresent / snap.totalExpected) * 100),
          gateEntries: snap.totalEntries,
          expected: snap.totalExpected,
          classPresent,
        } satisfies DayTrendPoint;
      } catch {
        return null;
      }
    })
  );

  return results.filter((item): item is DayTrendPoint => item !== null);
}

export async function searchStudentsQuick(
  schoolId: string,
  query: string,
  signal?: AbortSignal
): Promise<StudentSearchHit[]> {
  const q = query.trim();
  if (q.length < 2) return [];
  const params = new URLSearchParams({ schoolId, q, limit: '6' });
  const res = await fetch(`/api/v1/students?${params}`, {
    credentials: 'same-origin',
    cache: 'no-store',
    signal,
  });
  if (!res.ok) return [];
  const body = (await res.json().catch(() => null)) as { items?: StudentSearchHit[] } | null;
  return body?.items || [];
}

export async function fetchStudentRecord(
  schoolId: string,
  studentId: string,
  signal?: AbortSignal
): Promise<StudentRecord> {
  const params = new URLSearchParams({ schoolId });
  const res = await fetch(`/api/v1/students/${encodeURIComponent(studentId)}?${params}`, {
    credentials: 'same-origin',
    cache: 'no-store',
    signal,
  });
  if (!res.ok) throw new Error('No se pudo abrir la ficha del estudiante.');
  return (await res.json()) as StudentRecord;
}

export async function fetchStudentPhoto(
  schoolId: string,
  studentId: string,
  signal?: AbortSignal
): Promise<{ photoId: string; url: string; expiresAt: string } | null> {
  const params = new URLSearchParams({ schoolId });
  const res = await fetch(`/api/v1/students/${encodeURIComponent(studentId)}/photo?${params}`, {
    credentials: 'same-origin',
    cache: 'no-store',
    signal,
  });
  if (!res.ok) return null;
  return (await res.json()) as { photoId: string; url: string; expiresAt: string };
}

export async function createStudentRecord(
  schoolId: string,
  input: {
    code: string;
    givenNames: string;
    familyNames: string;
    documentType?: string | null;
    documentNumber?: string | null;
  }
): Promise<StudentRecord> {
  const params = new URLSearchParams({ schoolId });
  const res = await fetch(`/api/v1/students?${params}`, {
    method: 'POST',
    credentials: 'same-origin',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      'Idempotency-Key': crypto.randomUUID(),
    },
    body: JSON.stringify(input),
  });
  const body = await res.json().catch(() => null);
  if (!res.ok) {
    throw new Error(body?.error?.message || 'No se pudo registrar al estudiante.');
  }
  return body as StudentRecord;
}

export async function updateStudentRecord(
  schoolId: string,
  studentId: string,
  input: {
    givenNames: string;
    familyNames: string;
    documentType?: string | null;
    documentNumber?: string | null;
    expectedVersion: number;
  }
): Promise<StudentRecord> {
  const params = new URLSearchParams({ schoolId });
  const res = await fetch(`/api/v1/students/${encodeURIComponent(studentId)}?${params}`, {
    method: 'PATCH',
    credentials: 'same-origin',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      'Idempotency-Key': crypto.randomUUID(),
    },
    body: JSON.stringify(input),
  });
  const body = await res.json().catch(() => null);
  if (!res.ok) {
    throw new Error(body?.error?.message || 'No se pudieron actualizar los datos.');
  }
  return body as StudentRecord;
}

export async function uploadStudentPhoto(
  schoolId: string,
  studentId: string,
  file: File
): Promise<{ photoId: string; url: string; expiresAt: string }> {
  const params = new URLSearchParams({ schoolId });
  const form = new FormData();
  form.append('file', file);
  const res = await fetch(`/api/v1/students/${encodeURIComponent(studentId)}/photos?${params}`, {
    method: 'POST',
    credentials: 'same-origin',
    headers: {
      Accept: 'application/json',
      'Idempotency-Key': crypto.randomUUID(),
    },
    body: form,
  });
  const body = await res.json().catch(() => null);
  if (!res.ok) {
    throw new Error(body?.error?.message || 'La fotografía fue rechazada (JPG/PNG/WebP máx. 2 MB).');
  }
  return body as { photoId: string; url: string; expiresAt: string };
}

export async function deactivateStudentRecord(
  schoolId: string,
  studentId: string,
  reason: string,
  expectedVersion: number
): Promise<void> {
  const params = new URLSearchParams({ schoolId });
  const res = await fetch(`/api/v1/students/${encodeURIComponent(studentId)}/deactivate?${params}`, {
    method: 'POST',
    credentials: 'same-origin',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      'Idempotency-Key': crypto.randomUUID(),
    },
    body: JSON.stringify({ reason, expectedVersion }),
  });
  const body = await res.json().catch(() => null);
  if (!res.ok) {
    throw new Error(body?.error?.message || 'No se pudo desactivar al estudiante.');
  }
}
