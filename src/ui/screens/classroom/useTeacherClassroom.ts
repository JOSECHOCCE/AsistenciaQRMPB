'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  ClassroomBoardSectionItem, ClassroomBoardView, ClassroomSessionDetailView,
  ClassRosterStudentItem, ClosePreview, ScanContextView,
} from '@/server/contracts/dtos/classroom';
import { soundFX } from '@/ui/lib/sound';
import { ClassroomRequestError, classroomRequest, classroomWrite } from './teacher-classroom-api';

type Preview = NonNullable<ClassroomSessionDetailView['activePreview']>;
type AttendanceResult = ClassroomSessionDetailView['results'][number];
type Snapshot = {
  board: ClassroomBoardView;
  section: ClassroomBoardSectionItem | null;
  detail: ClassroomSessionDetailView | null;
  clockOffset: number;
};

export type ClassroomDialog =
  | { type: 'start'; section: ClassroomBoardSectionItem }
  | { type: 'manual'; student: ClassRosterStudentItem }
  | { type: 'rectify'; student: ClassRosterStudentItem; result: AttendanceResult }
  | { type: 'close'; summary: ClosePreview };

const messageOf = (error: unknown) => error instanceof Error ? error.message : 'No se pudo completar la operación de aula.';
const sessionRoute = (id: string) => '/sessions/' + encodeURIComponent(id);
const previewRoute = (id: string) => '/previews/' + encodeURIComponent(id);

export function useTeacherClassroom(schoolId: string, accountId: string, refreshToken: number,
  onAccessFailure: (status: 'expired' | 'forbidden') => void) {
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [dialog, setDialog] = useState<ClassroomDialog | null>(null);
  const [busy, setBusy] = useState(false);
  const [stale, setStale] = useState(false);
  const [savedId, setSavedId] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [canRetry, setCanRetry] = useState(false);
  const latest = useRef<Snapshot | null>(null);
  const live = useRef(false);
  const operationInFlight = useRef(false);
  const retryAction = useRef<(() => Promise<void>) | null>(null);

  useEffect(() => {
    live.current = true;
    return () => { live.current = false; };
  }, []);

  const accept = useCallback((value: Snapshot | null) => {
    if (!live.current) return;
    latest.current = value;
    setSnapshot(value);
  }, []);

  const load = useCallback(async (requested?: string | null) => {
    try {
      const board = await classroomRequest<ClassroomBoardView>(schoolId, '/board?mode=teacher');
      if (!live.current) return;
      const clockOffset = Date.parse(board.serverNow) - Date.now();
      const wanted = requested === undefined ? latest.current?.section?.sessionId : requested;
      const ownOpenList = board.myOpenSession?.isMine ? board.myOpenSession : null;
      const closedList = board.lockedSections.find(section =>
        section.sessionId === wanted && section.isMine && (section.state === 'CLOSED' || section.windowStatus === 'EXPIRED'));
      const section = board.classEnabled ? ownOpenList ?? closedList ?? null : null;
      const detail = section
        ? await classroomRequest<ClassroomSessionDetailView>(schoolId, sessionRoute(section.sessionId) + '/detail')
        : null;
      if (detail && (
        detail.session.schoolId !== schoolId || detail.session.ownerId !== accountId ||
        detail.session.id !== section?.sessionId || detail.session.schoolDay !== board.schoolDay ||
        (detail.activePreview && (
          detail.activePreview.context !== 'CLASS' || detail.activePreview.targetId !== detail.session.id
        ))
      )) {
        throw new ClassroomRequestError('La lista ya cambió. Actualiza para volver a consultarla.', 409, false);
      }
      if (!live.current) return;
      if (section?.sessionId !== latest.current?.section?.sessionId) setSavedId(null);
      accept(detail && !detail.classEnabled
        ? { board: { ...board, classEnabled: false }, section: null, detail: null, clockOffset: 0 }
        : { board, section, detail, clockOffset: Number.isFinite(clockOffset) ? clockOffset : 0 });
      if (detail?.activePreview || detail?.session.state !== 'OPEN' || detail.session.windowExpired) setDialog(null);
      setStale(false);
    } catch (problem) {
      if (!live.current) return;
      setStale(true);
      setError(messageOf(problem));
      if (problem instanceof ClassroomRequestError) {
        if (problem.status === 401 || problem.status === 403) {
          accept(null);
          onAccessFailure(problem.status === 401 ? 'expired' : 'forbidden');
        } else if (problem.status === 409) {
          accept(null);
          setDialog(null);
        }
      }
    }
  }, [accept, accountId, onAccessFailure, schoolId]);

  const run = useCallback(async (action: () => Promise<void>, replayable = false, replay = false) => {
    if (!live.current || operationInFlight.current || (retryAction.current && !replay)) return;
    operationInFlight.current = true;
    setBusy(true);
    setError('');
    try {
      await action();
      retryAction.current = null;
      if (live.current) setCanRetry(false);
    } catch (problem) {
      if (!live.current) return;
      if (problem instanceof ClassroomRequestError && problem.status === 401) {
        accept(null);
        onAccessFailure('expired');
        return;
      }
      const uncertain = problem instanceof ClassroomRequestError && problem.retryable;
      if (replayable && uncertain) {
        retryAction.current = action;
        setCanRetry(true);
        setError('Se interrumpió la conexión. Reintenta la misma operación para recuperar su resultado.');
      } else {
        retryAction.current = null;
        setCanRetry(false);
        if (problem instanceof ClassroomRequestError &&
          (uncertain || [403, 409, 410].includes(problem.status))) {
          setDialog(null);
          await load();
        }
        if (live.current) setError(messageOf(problem));
      }
    } finally {
      operationInFlight.current = false;
      if (live.current) setBusy(false);
    }
  }, [accept, load, onAccessFailure]);

  useEffect(() => { void run(() => load()); }, [load, refreshToken, run]);

  useEffect(() => {
    if (!snapshot?.board.classEnabled || busy || canRetry || stale) return;
    const { board, clockOffset } = snapshot;
    const serverNow = Date.parse(board.serverNow);
    const next = [board.nextRefreshAt, ...[board.myOpenSession, ...board.availableSections]
      .flatMap(item => [item?.windowStartsAt, item?.windowEndsAt])]
      .map(instant => instant ? Date.parse(instant) : NaN)
      .filter(instant => instant > serverNow)
      .sort((a, b) => a - b)[0];
    if (!next) return;
    const timer = window.setTimeout(() => void run(() => load()), Math.max(0, next - (Date.now() + clockOffset)) + 80);
    return () => window.clearTimeout(timer);
  }, [snapshot, busy, canRetry, stale, run, load]);

  const detail = snapshot?.detail ?? null;
  const preview = detail?.activePreview ?? null;
  const editable = Boolean(detail && !stale && detail.classEnabled && !detail.isReadOnly &&
    detail.session.state === 'OPEN' && !detail.session.windowExpired && detail.session.ownerId === accountId);

  function write<T>(path: string, body: Record<string, unknown>, applied: (result: T) => Promise<void>, replayable = true) {
    const command = classroomWrite(body);
    return run(async () => {
      const result = await classroomRequest<T>(schoolId, path, command);
      if (live.current) await applied(result);
    }, replayable);
  }

  function readSection(sectionId: string | null) {
    setSavedId(null);
    return run(() => load(sectionId));
  }

  function openSection(section: ClassroomBoardSectionItem) {
    if (stale || !section.canStart) return;
    const id = section.sessionId;
    return write(sessionRoute(id) + '/start', { expectedVersion: section.version }, async () => {
      setDialog(null);
      setSavedId(null);
      await load(id);
      soundFX.open();
    });
  }

  function releaseSection() {
    if (!editable || !detail?.canReleaseEmpty || preview) return;
    const { id, version } = detail.session;
    return write(sessionRoute(id) + '/release', { expectedVersion: version }, async () => {
      setSavedId(null);
      await load(null);
      soundFX.close();
    });
  }

  function replacePreview(next: Preview | null, context?: ScanContextView) {
    const current = latest.current;
    if (!current?.detail) return;
    accept({
      ...current,
      detail: { ...current.detail, activePreview: next, activeScanContext: context ?? current.detail.activeScanContext },
    });
  }

  function preparePreview(
    method: 'qr' | 'manual',
    source: 'CAMERA' | 'HARDWARE_SCANNER' | 'MANUAL',
    input: Record<string, unknown>,
  ) {
    if (!editable || !detail || preview) return;
    const sessionId = detail.session.id;
    return run(async () => {
      const active = detail.activeScanContext;
      const contextBody = source === 'MANUAL' ? { classSessionId: sessionId } : {
        classSessionId: sessionId,
        deviceInfo: { inputMode: source, hasCamera: source === 'CAMERA' },
      };
      const context = active?.context === 'CLASS' && active.targetId === sessionId
        ? active
        : await classroomRequest<ScanContextView>(schoolId, '/scan-contexts', classroomWrite(contextBody));
      if (!live.current) return;
      if (context.context !== 'CLASS' || context.targetId !== sessionId) {
        throw new ClassroomRequestError('Vuelve a cargar la lista antes de escanear.', 409, false);
      }
      const next = await classroomRequest<Preview>(schoolId, '/previews/' + method,
        classroomWrite({ ...input, scanContextId: context.id }));
      if (!live.current) return;
      if (next.context !== 'CLASS' || next.targetId !== sessionId) {
        throw new ClassroomRequestError('La ficha pertenece a otra lista. Actualiza el padrón.', 409, false);
      }
      setSavedId(null);
      setDialog(null);
      replacePreview(next, context);
      soundFX.open();
    });
  }

  function scan(rawToken: string, source: 'CAMERA' | 'HARDWARE_SCANNER') {
    const token = rawToken.trim();
    if (dialog || token.length < 16 || token.length > 256) return;
    return preparePreview('qr', source, { token });
  }

  function manual(student: ClassRosterStudentItem, reason: string, verified: boolean) {
    const motive = reason.trim();
    if (!verified || motive.length < 5 || motive.length > 500 ||
      !detail?.roster.some(row => row.studentId === student.studentId && row.attendanceState === 'PENDING')) return;
    return preparePreview('manual', 'MANUAL', { studentId: student.studentId, reason: motive, identityVerified: true });
  }

  function confirmPreview() {
    if (!editable || !preview || !detail) return;
    const { id } = detail.session;
    return write(previewRoute(preview.id) + '/confirm', {}, async () => {
      replacePreview(null);
      setSavedId(preview.student.id);
      soundFX.success();
      await load(id);
    });
  }

  function cancelPreview() {
    if (!editable || !preview || !detail) return;
    const id = detail.session.id;
    return write(previewRoute(preview.id) + '/cancel', {}, async () => {
      replacePreview(null);
      await load(id);
      soundFX.close();
    }, false);
  }

  function rectify(result: AttendanceResult, reason: string) {
    const motive = reason.trim();
    if (!editable || !detail || preview || motive.length < 10 || motive.length > 1000 ||
      !detail.results.some(row => row.id === result.id && row.version === result.version && row.presence === 'PRESENT')) return;
    const id = detail.session.id;
    return write('/results/' + encodeURIComponent(result.id) + '/invalidate',
      { expectedVersion: result.version, reason: motive }, async () => {
        setSavedId(null);
        setDialog(null);
        await load(id);
        soundFX.success();
      });
  }

  function prepareClose() {
    if (!editable || !detail || preview) return;
    const { id, version } = detail.session;
    return write<ClosePreview>(sessionRoute(id) + '/close-preview', { expectedVersion: version }, async summary => {
      if (summary.sessionId !== id) throw new ClassroomRequestError('Vuelve a preparar el resumen de cierre.', 409, false);
      setDialog({ type: 'close', summary });
    });
  }

  function close(summary: ClosePreview) {
    if (!editable || !detail || preview || summary.sessionId !== detail.session.id) return;
    return write(sessionRoute(summary.sessionId) + '/close', {
      closePreviewId: summary.id, expectedVersion: summary.sessionVersion,
    }, async () => {
      setSavedId(null);
      setDialog(null);
      await load(summary.sessionId);
      soundFX.close();
    });
  }

  return {
    snapshot, dialog, setDialog, error, busy, stale, canRetry, savedId, detail, preview, editable,
    readSection, openSection, releaseSection, scan, manual, confirmPreview, cancelPreview, rectify,
    prepareClose, close,
    refresh: () => run(() => load()),
    retry: () => { if (retryAction.current) void run(retryAction.current, true, true); },
  };
}
