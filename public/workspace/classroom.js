/* ST-15 · Asistencia en aula unificada (DEC-17, DEC-18, DEC-20, DEC-21) integrada en /workspace */
var SchoolClassroom = (function () {
  'use strict';

  const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const SAFE_PHOTO_RE = /^\/api\/v1\/classroom\/previews\/[0-9a-f-]{36}\/photo\?schoolId=[0-9a-f-]{36}$/i;
  const FETCH_TIMEOUT_MS = 15000;
  const ADMIN_POLL_MS = 20000;

  function esc(v) {
    return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function safePhotoUrl(url) {
    return typeof url === 'string' && SAFE_PHOTO_RE.test(url) ? url : null;
  }

  function newUuid() {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return crypto.randomUUID();
    }
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function (c) {
      const r = (Math.random() * 16) | 0;
      const v = c === 'x' ? r : (r & 0x3) | 0x8;
      return v.toString(16);
    });
  }

  function formatTime(iso) {
    if (!iso) return '—';
    try {
      const d = new Date(iso);
      return d.toLocaleTimeString('es-PE', { hour: '2-digit', minute: '2-digit' });
    } catch {
      return '—';
    }
  }

  function initials(name) {
    return String(name || '')
      .split(/[\s,]+/)
      .filter(Boolean)
      .slice(0, 2)
      .map(function (p) { return p[0]; })
      .join('')
      .toUpperCase() || 'ES';
  }

  function mount(options) {
    const root = options.root;
    const doc = options.doc || document;
    const schoolId = options.schoolId;
    const role = options.role === 'ADMIN' ? 'ADMIN' : 'TEACHER';
    const fetcher = options.fetcher || window.fetch.bind(window);
    const onAccessFailure = typeof options.onAccessFailure === 'function' ? options.onAccessFailure : function () {};
    const onChannelsUpdated = typeof options.onChannelsUpdated === 'function' ? options.onChannelsUpdated : function () {};

    let disposed = false;
    let activeAbort = null;
    let busy = false;
    let online = typeof navigator !== 'undefined' ? navigator.onLine !== false : true;

    let board = null;
    let detail = null;
    let selectedSessionId = null; // usado por ADMIN al inspeccionar o abrir una sesión
    let banner = null; // { kind: 'error'|'warning'|'success'|'neutral', title, message }

    // Filtros
    let shiftFilter = 'ALL';
    let adminFilter = 'ALL';
    let searchTerm = '';
    let rosterFilter = 'ALL';
    let rosterSearch = '';

    // Idempotencia preservada en reintentos de red (asociada a cada recurso objetivo)
    let pendingStartKey = null;
    let pendingStartSessionId = null;
    let pendingReleaseKey = null;
    let pendingReleaseSessionId = null;
    let pendingConfirmKey = null;
    let pendingConfirmPreviewId = null;
    let pendingInvalidateKey = null;
    let pendingInvalidateTargetId = null;
    let pendingCloseKey = null;
    let pendingCloseSessionId = null;
    let pendingTakeoverKey = null;
    let pendingTakeoverSessionId = null;
    let pendingReopenKey = null;
    let pendingReopenSessionId = null;

    // Modales temporales
    let pendingStartTarget = null;
    let pendingManualStudent = null;
    let pendingInvalidateResult = null;
    let pendingClosePreview = null;
    let pendingTakeoverTarget = null;
    let pendingReopenTarget = null;
    let pendingReopenPreview = null;

    // Cámara y temporizadores
    let mediaStream = null;
    let scanFrameId = null;
    let cameraActive = false;
    let cameraStarting = false;
    let lastQrToken = '';
    let lastQrAt = 0;
    let ttlTimer = null;
    let adminPollTimer = null;

    function clearTimers() {
      if (ttlTimer) {
        window.clearInterval(ttlTimer);
        ttlTimer = null;
      }
      if (adminPollTimer) {
        window.clearInterval(adminPollTimer);
        adminPollTimer = null;
      }
    }

    function stopCamera() {
      cameraStarting = false;
      cameraActive = false;
      if (scanFrameId) {
        window.cancelAnimationFrame(scanFrameId);
        scanFrameId = null;
      }
      if (mediaStream) {
        try {
          mediaStream.getTracks().forEach(function (t) { t.stop(); });
        } catch {}
        mediaStream = null;
      }
    }

    async function apiFetch(url, opts) {
      const controller = new AbortController();
      const externalSignal = opts && opts.signal;
      let abortedByCaller = false;
      const onExternalAbort = function () {
        abortedByCaller = true;
        controller.abort();
      };
      if (externalSignal) {
        if (externalSignal.aborted) {
          return { ok: false, status: 0, code: 'ABORTED', message: '' };
        }
        externalSignal.addEventListener('abort', onExternalAbort, { once: true });
      }
      const timer = window.setTimeout(function () { controller.abort(); }, FETCH_TIMEOUT_MS);
      const method = (opts && opts.method) || 'GET';
      const headers = Object.assign(
        { Accept: 'application/json' },
        method !== 'GET' ? { 'Content-Type': 'application/json' } : {},
        (opts && opts.headers) || {}
      );
      try {
        const res = await fetcher(url, {
          method: method,
          credentials: 'same-origin',
          cache: 'no-store',
          headers: headers,
          body: opts && opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
          signal: controller.signal,
        });
        window.clearTimeout(timer);
        if (externalSignal) externalSignal.removeEventListener('abort', onExternalAbort);
        if (res.status === 401) {
          onAccessFailure('expired');
          return { ok: false, status: 401, code: 'UNAUTHORIZED', message: 'Tu sesión ha terminado.' };
        }
        let payload = null;
        try { payload = await res.json(); } catch {}
        if (!res.ok) {
          const err = payload && payload.error ? payload.error : {};
          return {
            ok: false,
            status: res.status,
            code: err.code || 'REQUEST_ERROR',
            message: err.message || 'No pudimos completar la operación.',
            details: err.details,
          };
        }
        return { ok: true, status: res.status, data: payload };
      } catch (e) {
        window.clearTimeout(timer);
        if (externalSignal) externalSignal.removeEventListener('abort', onExternalAbort);
        if (abortedByCaller) {
          return { ok: false, status: 0, code: 'ABORTED', message: '' };
        }
        if (e && e.name === 'AbortError') {
          return { ok: false, status: 0, code: 'TIMEOUT', message: 'La operación tardó demasiado. Verifica tu conexión e intenta nuevamente.' };
        }
        return { ok: false, status: 0, code: 'OFFLINE', message: 'No pudimos comunicarnos con el servidor. Verifica tu conexión.' };
      }
    }

    function setBanner(kind, title, message) {
      banner = { kind: kind, title: title, message: message };
    }

    function clearBanner() {
      banner = null;
    }

    function domainErrorMessage(res) {
      switch (res.code) {
        case 'WRONG_SECTION':
          return {
            kind: 'error',
            title: 'Carnet de otra sección',
            message: 'Este estudiante no pertenece al padrón de la sección abierta. Verifica el aula antes de continuar.',
          };
        case 'ALREADY_REGISTERED':
          return {
            kind: 'warning',
            title: 'Estudiante ya registrado',
            message: 'Esta persona ya tiene presencia confirmada en la lista actual.',
          };
        case 'QR_REVOKED':
        case 'QR_INVALID':
          return {
            kind: 'error',
            title: 'Carnet QR no válido o revocado',
            message: res.message || 'Este carnet fue revocado o reemplazado. Usa registro manual sin carnet si corresponde.',
          };
        case 'TEACHER_ALREADY_HAS_OPEN_SESSION':
          return {
            kind: 'warning',
            title: 'Ya tienes una lista abierta',
            message: 'Regla de aula: solo puedes mantener una sección abierta a la vez. Cierra o cancela tu lista actual primero.',
          };
        case 'SESSION_HAS_CONFIRMED_RECORDS':
          return {
            kind: 'warning',
            title: 'No se puede cancelar la apertura',
            message: 'Ya existen estudiantes confirmados en esta lista. Cierra la lista o solicita destrabe administrativo.',
          };
        case 'SESSION_ALREADY_OPEN':
          return {
            kind: 'warning',
            title: 'Sección tomada por otro docente',
            message: 'Otro responsable acaba de iniciar esta sección. El tablero se actualizará automáticamente.',
          };
        case 'CLASS_CHANNEL_DISABLED':
          return {
            kind: 'warning',
            title: 'Módulo de aula deshabilitado',
            message: 'La administración desactivó temporalmente el registro de asistencia en aula para esta institución.',
          };
        case 'PENDING_SCAN_PREVIEW':
          return {
            kind: 'warning',
            title: 'Hay una ficha pendiente de confirmación',
            message: 'Confirma o descarta la ficha congelada actual antes de leer el siguiente carnet.',
          };
        case 'PREVIEW_EXPIRED':
          return {
            kind: 'warning',
            title: 'Ficha vencida (30 s)',
            message: 'El tiempo de verificación venció sin registrar asistencia. Vuelve a escanear o seleccionar al estudiante.',
          };
        default:
          return {
            kind: 'error',
            title: 'No se pudo completar la acción',
            message: res.message || 'Ocurrió un error inesperado.',
          };
      }
    }

    async function loadBoard(silent) {
      if (disposed) return;
      if (activeAbort) activeAbort.abort();
      const myAbort = new AbortController();
      activeAbort = myAbort;
      const modeParam = role === 'ADMIN' ? 'admin' : 'teacher';
      const res = await apiFetch(
        '/api/v1/classroom/board?schoolId=' + encodeURIComponent(schoolId) + '&mode=' + modeParam,
        { signal: myAbort.signal }
      );
      if (disposed || myAbort.signal.aborted || res.code === 'ABORTED') return;
      if (!res.ok) {
        if (res.status === 403 && !silent) {
          onAccessFailure('forbidden');
          return;
        }
        if (!silent) {
          const mapped = domainErrorMessage(res);
          setBanner(mapped.kind, mapped.title, mapped.message);
          render();
        }
        return;
      }
      board = res.data;

      // Si es TEACHER y ya tiene una sesión OPEN, entrar automáticamente en Tiempo 2 (modo foco)
      if (role === 'TEACHER') {
        if (board.myOpenSession) {
          selectedSessionId = board.myOpenSession.sessionId;
          await loadSessionDetail(selectedSessionId, true);
        } else {
          selectedSessionId = null;
          detail = null;
          stopCamera();
        }
      } else if (role === 'ADMIN' && selectedSessionId) {
        await loadSessionDetail(selectedSessionId, true);
      }
      render();
      syncTimers();
    }

    async function loadSessionDetail(sessionId, skipRender) {
      if (disposed || !sessionId) return;
      const res = await apiFetch(
        '/api/v1/classroom/sessions/' + encodeURIComponent(sessionId) + '/detail?schoolId=' + encodeURIComponent(schoolId)
      );
      if (disposed) return;
      if (!res.ok) {
        if (res.status === 403 || res.status === 404) {
          selectedSessionId = null;
          detail = null;
          stopCamera();
        }
        const mapped = domainErrorMessage(res);
        setBanner(mapped.kind, mapped.title, mapped.message);
        if (!skipRender) render();
        return;
      }
      detail = res.data;
      if (!detail.activePreview || detail.activePreview.id !== pendingConfirmPreviewId) {
        pendingConfirmKey = null;
        pendingConfirmPreviewId = detail.activePreview ? detail.activePreview.id : null;
      }
      if (!skipRender) {
        render();
        syncTimers();
      }
    }

    async function ensureScanContext() {
      if (!detail || !detail.session || detail.session.state !== 'OPEN') return null;
      if (detail.activeScanContext && detail.activeScanContext.id) {
        return detail.activeScanContext.id;
      }
      const res = await apiFetch(
        '/api/v1/classroom/scan-contexts?schoolId=' + encodeURIComponent(schoolId),
        {
          method: 'POST',
          body: {
            classSessionId: detail.session.id,
            deviceLabel: 'Consola web aula',
            deviceInfo: { inputMode: 'HYBRID', hasCamera: Boolean(navigator.mediaDevices) },
          },
        }
      );
      if (!res.ok) {
        const mapped = domainErrorMessage(res);
        setBanner(mapped.kind, mapped.title, mapped.message);
        render();
        return null;
      }
      detail.activeScanContext = res.data;
      return res.data.id;
    }

    async function handleQrToken(rawToken) {
      const token = String(rawToken || '').trim();
      if (!token || busy || !detail || detail.isReadOnly || detail.session.state !== 'OPEN') return;
      if (detail.activePreview) {
        setBanner('warning', 'Confirma o descarta la ficha actual', 'Hay una verificación congelada en espera.');
        render();
        return;
      }
      const nowMs = Date.now();
      if (token === lastQrToken && nowMs - lastQrAt < 2000) return;
      lastQrToken = token;
      lastQrAt = nowMs;

      busy = true;
      clearBanner();
      render();
      try {
        const ctxId = await ensureScanContext();
        if (!ctxId) return;
        const res = await apiFetch(
          '/api/v1/classroom/previews/qr?schoolId=' + encodeURIComponent(schoolId),
          {
            method: 'POST',
            body: { scanContextId: ctxId, token: token },
          }
        );
        if (!res.ok) {
          const mapped = domainErrorMessage(res);
          setBanner(mapped.kind, mapped.title, mapped.message);
          return;
        }
        detail.activePreview = res.data;
        pendingConfirmKey = null;
        pendingConfirmPreviewId = res.data.id;
      } finally {
        busy = false;
        render();
        syncTimers();
      }
    }

    async function startCamera() {
      if (cameraActive || cameraStarting) return;
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        setBanner('warning', 'Cámara no disponible', 'Usa el lector QR USB/HID o el registro manual desde el padrón.');
        render();
        return;
      }
      cameraStarting = true;
      try {
        const ctxId = await ensureScanContext();
        if (!ctxId || disposed || !cameraStarting) {
          cameraStarting = false;
          return;
        }
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: 'environment' } },
          audio: false,
        });
        if (disposed || !cameraStarting) {
          try { stream.getTracks().forEach(function (t) { t.stop(); }); } catch {}
          cameraStarting = false;
          return;
        }
        mediaStream = stream;
        cameraStarting = false;
        cameraActive = true;
        clearBanner();
        render();
        const video = root.querySelector('#class-camera-video');
        if (video) {
          video.srcObject = mediaStream;
          await video.play().catch(function () {});
        }
        if (typeof window.BarcodeDetector === 'function') {
          const detector = new window.BarcodeDetector({ formats: ['qr_code'] });
          const scanLoop = async function () {
            if (!cameraActive || disposed) return;
            const v = root.querySelector('#class-camera-video');
            if (v && v.readyState >= 2 && !busy && detail && !detail.activePreview) {
              try {
                const codes = await detector.detect(v);
                if (codes && codes.length > 0 && codes[0].rawValue) {
                  await handleQrToken(codes[0].rawValue);
                }
              } catch {}
            }
            if (cameraActive && !disposed) {
              scanFrameId = window.requestAnimationFrame(scanLoop);
            }
          };
          scanFrameId = window.requestAnimationFrame(scanLoop);
        }
      } catch {
        stopCamera();
        setBanner('warning', 'Permiso de cámara denegado', 'Habilita la cámara o utiliza el lector QR / registro manual.');
        render();
      }
    }

    async function doStartSession(item) {
      if (!item || busy) return;
      busy = true;
      clearBanner();
      if (pendingStartSessionId !== item.sessionId || !pendingStartKey) {
        pendingStartSessionId = item.sessionId;
        pendingStartKey = newUuid();
      }
      render();
      try {
        const res = await apiFetch(
          '/api/v1/classroom/sessions/' + encodeURIComponent(item.sessionId) + '/start?schoolId=' + encodeURIComponent(schoolId),
          {
            method: 'POST',
            headers: { 'Idempotency-Key': pendingStartKey },
            body: { expectedVersion: item.version },
          }
        );
        if (!res.ok) {
          if (res.status !== 0) {
            pendingStartKey = null;
            pendingStartSessionId = null;
          }
          const mapped = domainErrorMessage(res);
          setBanner(mapped.kind, mapped.title, mapped.message);
          pendingStartTarget = null;
          await loadBoard(true);
          return;
        }
        pendingStartKey = null;
        pendingStartSessionId = null;
        pendingStartTarget = null;
        selectedSessionId = item.sessionId;
        setBanner('success', 'Lista iniciada', 'Ya eres el responsable activo de esta sección. Puedes escanear carnets o marcar presencia.');
        await loadBoard(true);
        await loadSessionDetail(item.sessionId, false);
      } finally {
        busy = false;
        render();
      }
    }

    async function doReleaseEmpty(sessionId, expectedVersion, adminReason) {
      if (busy) return;
      busy = true;
      clearBanner();
      if (pendingReleaseSessionId !== sessionId || !pendingReleaseKey) {
        pendingReleaseSessionId = sessionId;
        pendingReleaseKey = newUuid();
      }
      render();
      try {
        const body = { expectedVersion: expectedVersion };
        if (adminReason) body.reason = adminReason;
        const res = await apiFetch(
          '/api/v1/classroom/sessions/' + encodeURIComponent(sessionId) + '/release?schoolId=' + encodeURIComponent(schoolId),
          {
            method: 'POST',
            headers: { 'Idempotency-Key': pendingReleaseKey },
            body: body,
          }
        );
        if (!res.ok) {
          if (res.status !== 0) {
            pendingReleaseKey = null;
            pendingReleaseSessionId = null;
          }
          const mapped = domainErrorMessage(res);
          setBanner(mapped.kind, mapped.title, mapped.message);
          return;
        }
        pendingReleaseKey = null;
        pendingReleaseSessionId = null;
        pendingTakeoverTarget = null;
        stopCamera();
        selectedSessionId = null;
        detail = null;
        setBanner('success', 'Apertura cancelada y sección liberada', 'La sección volvió a estado disponible para que el docente correcto la inicie.');
        await loadBoard(false);
      } finally {
        busy = false;
        render();
      }
    }

    async function doConfirmPreview() {
      if (busy || !detail || !detail.activePreview) return;
      const preview = detail.activePreview;
      busy = true;
      clearBanner();
      if (pendingConfirmPreviewId !== preview.id || !pendingConfirmKey) {
        pendingConfirmPreviewId = preview.id;
        pendingConfirmKey = newUuid();
      }
      render();
      try {
        const res = await apiFetch(
          '/api/v1/classroom/previews/' + encodeURIComponent(preview.id) + '/confirm?schoolId=' + encodeURIComponent(schoolId),
          {
            method: 'POST',
            headers: { 'Idempotency-Key': pendingConfirmKey },
            body: {},
          }
        );
        if (!res.ok) {
          if (res.status !== 0) {
            pendingConfirmKey = null;
            pendingConfirmPreviewId = null;
          }
          const mapped = domainErrorMessage(res);
          setBanner(mapped.kind, mapped.title, mapped.message);
          if (res.code === 'PREVIEW_EXPIRED') {
            detail.activePreview = null;
          }
          return;
        }
        pendingConfirmKey = null;
        pendingConfirmPreviewId = null;
        detail.activePreview = null;
        setBanner('success', 'Presencia confirmada', preview.student.displayName + ' quedó registrado en la lista de hoy.');
        await loadSessionDetail(detail.session.id, false);
      } finally {
        busy = false;
        render();
      }
    }

    async function doCancelPreview() {
      if (busy || !detail || !detail.activePreview) return;
      const previewId = detail.activePreview.id;
      busy = true;
      clearBanner();
      render();
      try {
        await apiFetch(
          '/api/v1/classroom/previews/' + encodeURIComponent(previewId) + '/cancel?schoolId=' + encodeURIComponent(schoolId),
          { method: 'POST', body: {} }
        );
        pendingConfirmKey = null;
        pendingConfirmPreviewId = null;
        detail.activePreview = null;
      } finally {
        busy = false;
        render();
      }
    }

    async function doManualPreview(studentId, reason) {
      if (busy || !detail) return;
      busy = true;
      clearBanner();
      render();
      try {
        const ctxId = await ensureScanContext();
        if (!ctxId) return;
        const res = await apiFetch(
          '/api/v1/classroom/previews/manual?schoolId=' + encodeURIComponent(schoolId),
          {
            method: 'POST',
            body: {
              scanContextId: ctxId,
              studentId: studentId,
              identityVerified: true,
              reason: reason,
            },
          }
        );
        if (!res.ok) {
          const mapped = domainErrorMessage(res);
          setBanner(mapped.kind, mapped.title, mapped.message);
          return;
        }
        pendingManualStudent = null;
        detail.activePreview = res.data;
        pendingConfirmKey = null;
        pendingConfirmPreviewId = res.data.id;
      } finally {
        busy = false;
        render();
        syncTimers();
      }
    }

    async function doInvalidateResult(resultId, expectedVersion, reason) {
      if (busy || !detail) return;
      busy = true;
      clearBanner();
      if (pendingInvalidateTargetId !== resultId || !pendingInvalidateKey) {
        pendingInvalidateTargetId = resultId;
        pendingInvalidateKey = newUuid();
      }
      render();
      try {
        const res = await apiFetch(
          '/api/v1/classroom/results/' + encodeURIComponent(resultId) + '/invalidate?schoolId=' + encodeURIComponent(schoolId),
          {
            method: 'POST',
            headers: { 'Idempotency-Key': pendingInvalidateKey },
            body: { expectedVersion: expectedVersion, reason: reason },
          }
        );
        if (!res.ok) {
          if (res.status !== 0) {
            pendingInvalidateKey = null;
            pendingInvalidateTargetId = null;
          }
          const mapped = domainErrorMessage(res);
          setBanner(mapped.kind, mapped.title, mapped.message);
          return;
        }
        pendingInvalidateKey = null;
        pendingInvalidateTargetId = null;
        pendingInvalidateResult = null;
        setBanner('success', 'Registro rectificado', 'El estudiante volvió a estado pendiente en la lista abierta.');
        await loadSessionDetail(detail.session.id, false);
      } finally {
        busy = false;
        render();
      }
    }

    async function doRequestClosePreview() {
      if (busy || !detail) return;
      busy = true;
      clearBanner();
      render();
      try {
        const res = await apiFetch(
          '/api/v1/classroom/sessions/' + encodeURIComponent(detail.session.id) + '/close-preview?schoolId=' + encodeURIComponent(schoolId),
          {
            method: 'POST',
            headers: { 'Idempotency-Key': newUuid() },
            body: { expectedVersion: detail.session.version },
          }
        );
        if (!res.ok) {
          const mapped = domainErrorMessage(res);
          setBanner(mapped.kind, mapped.title, mapped.message);
          return;
        }
        pendingClosePreview = res.data;
        pendingCloseKey = null;
        pendingCloseSessionId = detail.session.id;
      } finally {
        busy = false;
        render();
      }
    }

    async function doConfirmClose() {
      if (busy || !detail || !pendingClosePreview) return;
      busy = true;
      clearBanner();
      if (pendingCloseSessionId !== detail.session.id || !pendingCloseKey) {
        pendingCloseSessionId = detail.session.id;
        pendingCloseKey = newUuid();
      }
      render();
      try {
        const res = await apiFetch(
          '/api/v1/classroom/sessions/' + encodeURIComponent(detail.session.id) + '/close?schoolId=' + encodeURIComponent(schoolId),
          {
            method: 'POST',
            headers: { 'Idempotency-Key': pendingCloseKey },
            body: {
              closePreviewId: pendingClosePreview.id,
              expectedVersion: detail.session.version,
            },
          }
        );
        if (!res.ok) {
          if (res.status !== 0) {
            pendingCloseKey = null;
            pendingCloseSessionId = null;
            pendingClosePreview = null;
          }
          const mapped = domainErrorMessage(res);
          setBanner(mapped.kind, mapped.title, mapped.message);
          return;
        }
        pendingCloseKey = null;
        pendingCloseSessionId = null;
        pendingClosePreview = null;
        stopCamera();
        setBanner('success', 'Lista finalizada correctamente', 'Los estudiantes sin registro quedaron como «No registrado» (sin generar faltas automáticas).');
        if (role === 'TEACHER') {
          selectedSessionId = null;
          detail = null;
        }
        await loadBoard(false);
      } finally {
        busy = false;
        render();
      }
    }

    async function doAdminTakeover(item, toAccountId, reason) {
      if (busy || !item) return;
      busy = true;
      clearBanner();
      if (pendingTakeoverSessionId !== item.sessionId || !pendingTakeoverKey) {
        pendingTakeoverSessionId = item.sessionId;
        pendingTakeoverKey = newUuid();
      }
      render();
      try {
        const res = await apiFetch(
          '/api/v1/classroom/sessions/' + encodeURIComponent(item.sessionId) + '/takeover?schoolId=' + encodeURIComponent(schoolId),
          {
            method: 'POST',
            headers: { 'Idempotency-Key': pendingTakeoverKey },
            body: {
              toAccountId: toAccountId,
              expectedVersion: item.version,
              reason: reason,
            },
          }
        );
        if (!res.ok) {
          if (res.status !== 0) {
            pendingTakeoverKey = null;
            pendingTakeoverSessionId = null;
          }
          const mapped = domainErrorMessage(res);
          setBanner(mapped.kind, mapped.title, mapped.message);
          return;
        }
        pendingTakeoverKey = null;
        pendingTakeoverSessionId = null;
        pendingTakeoverTarget = null;
        setBanner('success', 'Control reasignado', 'Se transfirió la responsabilidad de la lista y se invalidó el escáner anterior.');
        await loadBoard(false);
      } finally {
        busy = false;
        render();
      }
    }

    async function doAdminReopenPreview(item, newOwnerId, reason) {
      if (busy || !item) return;
      busy = true;
      clearBanner();
      render();
      try {
        const res = await apiFetch(
          '/api/v1/classroom/sessions/' + encodeURIComponent(item.sessionId) + '/reopen-preview?schoolId=' + encodeURIComponent(schoolId),
          {
            method: 'POST',
            headers: { 'Idempotency-Key': newUuid() },
            body: {
              expectedVersion: item.version,
              newOwnerId: newOwnerId,
              reason: reason,
            },
          }
        );
        if (!res.ok) {
          const mapped = domainErrorMessage(res);
          setBanner(mapped.kind, mapped.title, mapped.message);
          return;
        }
        pendingReopenPreview = res.data;
        pendingReopenKey = null;
        pendingReopenSessionId = item.sessionId;
      } finally {
        busy = false;
        render();
      }
    }

    async function doAdminReopenConfirm() {
      if (busy || !pendingReopenTarget || !pendingReopenPreview) return;
      busy = true;
      clearBanner();
      if (pendingReopenSessionId !== pendingReopenTarget.sessionId || !pendingReopenKey) {
        pendingReopenSessionId = pendingReopenTarget.sessionId;
        pendingReopenKey = newUuid();
      }
      render();
      try {
        const res = await apiFetch(
          '/api/v1/classroom/sessions/' + encodeURIComponent(pendingReopenTarget.sessionId) + '/reopen?schoolId=' + encodeURIComponent(schoolId),
          {
            method: 'POST',
            headers: { 'Idempotency-Key': pendingReopenKey },
            body: {
              reopenPreviewId: pendingReopenPreview.id,
              expectedVersion: pendingReopenTarget.version,
            },
          }
        );
        if (!res.ok) {
          if (res.status !== 0) {
            pendingReopenKey = null;
            pendingReopenSessionId = null;
          }
          const mapped = domainErrorMessage(res);
          setBanner(mapped.kind, mapped.title, mapped.message);
          return;
        }
        pendingReopenKey = null;
        pendingReopenSessionId = null;
        pendingReopenTarget = null;
        pendingReopenPreview = null;
        setBanner('success', 'Lista reabierta con auditoría', 'La sesión pasó a estado abierta en revisión para el docente asignado.');
        await loadBoard(false);
      } finally {
        busy = false;
        render();
      }
    }

    async function doToggleClassChannel(nextEnabled) {
      if (busy || !board || role !== 'ADMIN') return;
      if (!nextEnabled && !board.gateEnabled) {
        setBanner('warning', 'Al menos un módulo debe quedar activo', 'No puedes desactivar Aula si Control de puerta ya está desactivado.');
        render();
        return;
      }
      busy = true;
      clearBanner();
      render();
      try {
        const res = await apiFetch(
          '/api/v1/gate/channels?schoolId=' + encodeURIComponent(schoolId),
          {
            method: 'POST',
            headers: { 'Idempotency-Key': newUuid() },
            body: {
              gateEnabled: board.gateEnabled,
              classEnabled: nextEnabled,
              expectedVersion: board.channelsVersion,
              reason: nextEnabled
                ? 'Activación del módulo de asistencia en aula (DEC-20)'
                : 'Desactivación temporal del módulo de asistencia en aula (DEC-20)',
            },
          }
        );
        if (!res.ok) {
          const mapped = domainErrorMessage(res);
          setBanner(mapped.kind, mapped.title, mapped.message);
          return;
        }
        onChannelsUpdated({ gateEnabled: res.data.gateEnabled, classEnabled: res.data.classEnabled });
        setBanner(
          'success',
          nextEnabled ? 'Módulo de aula activado' : 'Módulo de aula desactivado',
          nextEnabled
            ? 'Los docentes ya pueden ver la pizarra del día y abrir listas de aula.'
            : 'Se bloquearon nuevas tomas de lista en aula; el historial cerrado se conserva intacto.'
        );
        await loadBoard(false);
      } finally {
        busy = false;
        render();
      }
    }

    function syncTimers() {
      clearTimers();
      if (disposed) return;

      if (detail && detail.activePreview) {
        ttlTimer = window.setInterval(function () {
          if (!detail || !detail.activePreview) {
            clearTimers();
            return;
          }
          const remaining = Math.max(0, Math.ceil((Date.parse(detail.activePreview.expiresAt) - Date.now()) / 1000));
          const label = root.querySelector('#class-ttl-seconds');
          const bar = root.querySelector('#class-ttl-bar-fill');
          if (label) label.textContent = remaining + ' s';
          if (bar) bar.style.width = Math.min(100, Math.round((remaining / 30) * 100)) + '%';
          if (remaining <= 0) {
            detail.activePreview = null;
            pendingConfirmKey = null;
            pendingConfirmPreviewId = null;
            setBanner('warning', 'Ficha vencida (30 s)', 'El tiempo de verificación terminó sin confirmar presencia.');
            render();
            syncTimers();
          }
        }, 500);
      }

      if (role === 'ADMIN' && !selectedSessionId) {
        adminPollTimer = window.setInterval(function () {
          if (!disposed && !busy && doc.visibilityState === 'visible') {
            loadBoard(true);
          }
        }, ADMIN_POLL_MS);
      }
    }

    function renderBannerHtml() {
      if (!banner) return '';
      return '<div class="class-banner is-' + esc(banner.kind) + '" role="status">' +
        '<div class="class-banner-copy"><strong>' + esc(banner.title) + '</strong><p>' + esc(banner.message) + '</p></div>' +
        '<button type="button" class="button quiet" data-action="dismiss-banner">Cerrar</button>' +
        '</div>';
    }

    function renderTeacherBoard() {
      const shifts = Array.from(new Set(
        board.availableSections.concat(board.lockedSections).map(function (s) {
          return s.levelName + ' · ' + s.shiftName;
        })
      ));
      const q = searchTerm.trim().toLowerCase();
      const matchesFilter = function (item) {
        const key = item.levelName + ' · ' + item.shiftName;
        if (shiftFilter !== 'ALL' && key !== shiftFilter) return false;
        if (!q) return true;
        return (
          item.gradeName.toLowerCase().includes(q) ||
          item.sectionName.toLowerCase().includes(q) ||
          (item.roomLabel || '').toLowerCase().includes(q) ||
          (item.ownerName || '').toLowerCase().includes(q)
        );
      };
      const available = board.availableSections.filter(matchesFilter);
      const locked = board.lockedSections.filter(matchesFilter);

      let html = '<div class="class-board-stack">';
      if (!board.classEnabled) {
        html += '<div class="class-banner is-warning"><div class="class-banner-copy">' +
          '<strong>Asistencia en aula desactivada en esta institución</strong>' +
          '<p>Tu colegio tiene temporalmente desactivado el módulo de aula. Comunícate con la administración si necesitas habilitarlo.</p>' +
          '</div></div>';
      } else if (!board.calendarInfo.isSchoolDay) {
        html += '<div class="class-banner is-neutral"><div class="class-banner-copy">' +
          '<strong>Fecha no lectiva (' + esc(board.schoolDay) + ')</strong>' +
          '<p>' + esc(board.calendarInfo.reason || 'Hoy no hay sesiones lectivas programadas en el calendario escolar.') + '</p>' +
          '</div></div>';
      }

      html += '<div class="class-toolbar">' +
        '<div class="class-filter-pills" role="group" aria-label="Filtrar por nivel y turno">' +
        '<button type="button" class="class-chip' + (shiftFilter === 'ALL' ? ' is-active' : '') + '" data-shift-filter="ALL">Todos</button>' +
        shifts.map(function (sh) {
          return '<button type="button" class="class-chip' + (shiftFilter === sh ? ' is-active' : '') + '" data-shift-filter="' + esc(sh) + '">' + esc(sh) + '</button>';
        }).join('') +
        '</div>' +
        '<input type="search" class="class-search-input" id="class-board-search" placeholder="Buscar sección o salón..." value="' + esc(searchTerm) + '" aria-label="Buscar sección">' +
        '</div>';

      // Grupo 1: Disponibles para iniciar ahora
      html += '<section class="class-board-group" aria-labelledby="class-avail-title">' +
        '<div class="class-group-header"><div><h2 id="class-avail-title">Disponibles para iniciar ahora</h2>' +
        '<p>Elige únicamente el aula en la que te encuentras. Al abrirla, solo podrás llevar esta lista hasta cerrarla o cancelarla.</p></div>' +
        '<span class="class-count-pill is-available">' + available.length + ' disponibles</span></div>';

      if (available.length === 0) {
        html += '<div class="class-section-row"><p class="class-section-meta">No hay secciones pendientes con el filtro actual.</p></div>';
      } else {
        html += available.map(function (item) {
          return '<div class="class-section-row' + (item.isTutor ? ' is-suggested' : '') + '">' +
            '<div class="class-section-info">' +
            '<div class="class-section-title"><strong>' + esc(item.gradeName) + ' · ' + esc(item.sectionName) + '</strong>' +
            (item.isTutor ? '<span class="class-tutor-badge">Tu tutoría</span>' : '') +
            '</div>' +
            '<div class="class-section-meta">' + esc(item.levelName) + ' · ' + esc(item.shiftName) +
            (item.roomLabel ? ' · ' + esc(item.roomLabel) + ' (informativo)' : '') +
            ' · ' + item.expectedCount + ' estudiantes</div>' +
            '</div>' +
            '<div class="class-section-actions">' +
            (item.expectedCount === 0
              ? '<span class="class-lock-pill">Sin padrón activo</span>'
              : '<button type="button" class="button primary" data-action="ask-start" data-session-id="' + esc(item.sessionId) + '"' + (!item.canStart || busy ? ' disabled' : '') + '>Iniciar lista</button>') +
            '</div></div>';
        }).join('');
      }
      html += '</section>';

      // Grupo 2: En curso por otro docente / Ya cerradas hoy (nunca desaparecen)
      html += '<section class="class-board-group is-muted" aria-labelledby="class-locked-title">' +
        '<div class="class-group-header"><div><h2 id="class-locked-title">En curso por otro docente o ya finalizadas hoy</h2>' +
        '<p>Estas secciones permanecen visibles como referencia de la jornada y están bloqueadas para evitar listas duplicadas.</p></div>' +
        '<span class="class-count-pill">' + locked.length + ' bloqueadas</span></div>';

      if (locked.length === 0) {
        html += '<div class="class-section-row is-locked"><p class="class-section-meta">Aún no hay secciones tomadas por otros docentes ni finalizadas hoy.</p></div>';
      } else {
        html += locked.map(function (item) {
          const isClosed = item.state === 'CLOSED';
          return '<div class="class-section-row is-locked">' +
            '<div class="class-section-info">' +
            '<div class="class-section-title"><strong>' + esc(item.gradeName) + ' · ' + esc(item.sectionName) + '</strong></div>' +
            '<div class="class-section-meta">' + esc(item.levelName) + ' · ' + esc(item.shiftName) +
            (item.roomLabel ? ' · ' + esc(item.roomLabel) : '') +
            ' · Responsable: ' + esc(item.ownerName || 'Docente asignado') + '</div>' +
            '</div>' +
            '<div class="class-section-actions">' +
            (isClosed
              ? '<span class="class-lock-pill">Finalizada · ' + item.presentCount + '/' + item.expectedCount + ' presentes (' + formatTime(item.closedAt) + ')</span>'
              : '<span class="class-lock-pill is-live">Tomando lista · ' + item.presentCount + '/' + item.expectedCount + '</span>') +
            '</div></div>';
        }).join('');
      }
      html += '</section></div>';
      return html;
    }

    function renderAdminMonitor() {
      const k = board.kpis || { total: 0, open: 0, planned: 0, closed: 0, staleCount: 0 };
      const q = searchTerm.trim().toLowerCase();
      const rows = (board.sessions || []).filter(function (item) {
        if (adminFilter === 'OPEN' && item.state !== 'OPEN') return false;
        if (adminFilter === 'PLANNED' && item.state !== 'PLANNED') return false;
        if (adminFilter === 'CLOSED' && item.state !== 'CLOSED') return false;
        if (adminFilter === 'STALE' && !item.isStale) return false;
        if (!q) return true;
        return (
          item.gradeName.toLowerCase().includes(q) ||
          item.sectionName.toLowerCase().includes(q) ||
          (item.ownerName || '').toLowerCase().includes(q) ||
          (item.roomLabel || '').toLowerCase().includes(q)
        );
      });

      let html = '';
      if (!board.classEnabled) {
        html += '<div class="class-banner is-warning"><div class="class-banner-copy">' +
          '<strong>Módulo de aula desactivado (DEC-20)</strong>' +
          '<p>Los docentes no pueden iniciar nuevas listas mientras el módulo permanezca desactivado. El historial cerrado se mantiene disponible para consulta.</p>' +
          '</div></div>';
      }

      html += '<div class="class-kpi-grid">' +
        '<div class="class-kpi-card"><span class="class-kpi-label">Secciones del día</span><strong class="class-kpi-value">' + k.total + '</strong></div>' +
        '<div class="class-kpi-card is-live"><span class="class-kpi-label">Tomándose ahora</span><strong class="class-kpi-value">' + k.open + '</strong></div>' +
        '<div class="class-kpi-card"><span class="class-kpi-label">Sin iniciar</span><strong class="class-kpi-value">' + k.planned + '</strong></div>' +
        '<div class="class-kpi-card' + (k.staleCount > 0 ? ' is-warning' : '') + '"><span class="class-kpi-label">Finalizadas hoy</span><strong class="class-kpi-value">' + k.closed + '</strong></div>' +
        '</div>';

      html += '<div class="class-toolbar" style="margin-bottom:14px">' +
        '<div class="class-filter-pills" role="group" aria-label="Filtrar monitor de aulas">' +
        [
          ['ALL', 'Todas (' + k.total + ')'],
          ['OPEN', 'En vivo (' + k.open + ')'],
          ['PLANNED', 'Sin iniciar (' + k.planned + ')'],
          ['CLOSED', 'Finalizadas (' + k.closed + ')'],
          ['STALE', 'Alerta >45m (' + k.staleCount + ')'],
        ].map(function (pair) {
          return '<button type="button" class="class-chip' + (adminFilter === pair[0] ? ' is-active' : '') + '" data-admin-filter="' + pair[0] + '">' + pair[1] + '</button>';
        }).join('') +
        '</div>' +
        '<input type="search" class="class-search-input" id="class-board-search" placeholder="Buscar sección, docente o salón..." value="' + esc(searchTerm) + '" aria-label="Buscar en monitor">' +
        '</div>';

      html += '<div class="class-table-wrap"><table class="class-table">' +
        '<thead><tr><th>Sección y turno</th><th>Estado</th><th>Docente responsable</th><th>Avance</th><th>Acciones administrativas</th></tr></thead><tbody>';

      if (rows.length === 0) {
        html += '<tr><td colspan="5" style="text-align:center;padding:24px;color:#6c5952">No hay secciones que coincidan con el filtro seleccionado.</td></tr>';
      } else {
        html += rows.map(function (item) {
          const pct = item.expectedCount > 0 ? Math.min(100, Math.round((item.presentCount / item.expectedCount) * 100)) : 0;
          let badge = '<span class="class-badge is-planned">Sin iniciar</span>';
          if (item.state === 'OPEN') {
            badge = '<span class="class-badge is-open">En vivo · ' + item.elapsedMinutes + ' min</span>' +
              (item.isStale ? ' <span class="class-badge is-stale">Alerta &gt;45m</span>' : '');
          } else if (item.state === 'CLOSED') {
            badge = '<span class="class-badge is-closed">Finalizada ' + formatTime(item.closedAt) + '</span>';
          }

          let actions = '';
          if (item.state === 'OPEN') {
            actions += '<button type="button" class="button secondary" data-action="admin-inspect" data-session-id="' + esc(item.sessionId) + '">Ver en vivo</button>';
            if (board.classEnabled) {
              actions += '<button type="button" class="button quiet" data-action="admin-takeover" data-session-id="' + esc(item.sessionId) + '">Destrabar / Control</button>';
            }
          } else if (item.state === 'PLANNED') {
            actions += '<button type="button" class="button secondary" data-action="ask-start" data-session-id="' + esc(item.sessionId) + '"' + (!item.canStart || busy ? ' disabled' : '') + '>Abrir (emergencia)</button>';
          } else if (item.state === 'CLOSED') {
            actions += '<button type="button" class="button quiet" data-action="admin-inspect" data-session-id="' + esc(item.sessionId) + '">Ver detalle</button>';
            if (board.classEnabled) {
              actions += '<button type="button" class="button secondary" data-action="admin-reopen" data-session-id="' + esc(item.sessionId) + '">Reabrir lista</button>';
            }
          }

          return '<tr>' +
            '<td><strong>' + esc(item.gradeName) + ' · ' + esc(item.sectionName) + '</strong><br><span class="class-section-meta">' +
            esc(item.levelName) + ' · ' + esc(item.shiftName) + (item.roomLabel ? ' · ' + esc(item.roomLabel) : '') + '</span></td>' +
            '<td>' + badge + '</td>' +
            '<td>' + (item.ownerName ? '<strong>' + esc(item.ownerName) + '</strong>' : '<span class="class-section-meta">Sin responsable</span>') + '</td>' +
            '<td><div class="class-progress-box"><strong>' + item.presentCount + ' / ' + item.expectedCount + '</strong>' +
            (item.state === 'CLOSED' ? ' <span class="class-section-meta">(' + item.notRegisteredCount + ' no reg.)</span>' : '') +
            '<div class="class-progress-track"><div class="class-progress-fill' + (item.state === 'CLOSED' ? ' is-done' : '') + '" style="width:' + pct + '%"></div></div></div></td>' +
            '<td><div class="class-row-actions">' + actions + '</div></td>' +
            '</tr>';
        }).join('');
      }
      html += '</tbody></table></div>';
      return html;
    }

    function renderSessionFocusView() {
      const s = detail.session;
      const resultsByStudent = new Map();
      (detail.results || []).forEach(function (r) { resultsByStudent.set(r.studentId, r); });
      const total = detail.roster.length;
      const presentCount = detail.roster.filter(function (st) { return st.attendanceState === 'PRESENT'; }).length;
      const exemptCount = detail.roster.filter(function (st) { return st.exempt || st.attendanceState === 'EXEMPT'; }).length;
      const pendingCount = Math.max(0, total - presentCount - exemptCount);
      const canOperate = detail.classEnabled && s.state === 'OPEN' && !detail.isReadOnly;

      let html = '';

      if (role === 'ADMIN') {
        html += '<div style="margin-bottom:14px"><button type="button" class="button quiet" data-action="admin-back">← Volver al Monitor en Tiempo Real</button></div>';
      }

      if (s.windowExpired) {
        html += '<div class="class-banner is-neutral"><div class="class-banner-copy">' +
          '<strong>Terminó el horario de Aula</strong><p>Se conservaron los registros confirmados.</p></div></div>';
      } else if (detail.isReadOnly) {
        html += '<div class="class-banner is-neutral"><div class="class-banner-copy">' +
          '<strong>Inspección administrativa en vivo (solo lectura)</strong>' +
          '<p>Estás observando la toma de lista de ' + esc(s.ownerName || 'el docente responsable') + ' sin interrumpir su sesión ni su cámara.</p>' +
          '</div></div>';
      }

      html += '<section class="class-focus-bar">' +
        '<div class="class-focus-title">' +
        '<h2>' + esc(s.gradeName || '') + ' · ' + esc(s.sectionName || '') + '</h2>' +
        '<p>' + esc(detail.levelName || '') + (s.shiftName ? ' · ' + esc(s.shiftName) : '') +
        (detail.roomLabel ? ' · ' + esc(detail.roomLabel) + ' (informativo)' : '') +
        ' · Responsable: ' + esc(s.ownerName || 'Tú') +
        ' · <strong>' + presentCount + '/' + total + ' presentes</strong>' +
        (exemptCount > 0 ? ' · ' + exemptCount + ' exentos' : '') +
        ' · ' + pendingCount + (s.state === 'CLOSED' ? ' no registrados' : ' pendientes') + '</p>' +
        '</div>' +
        '<div class="class-focus-actions">';

      if (canOperate && detail.canReleaseEmpty) {
        html += '<button type="button" class="button class-release-btn" data-action="release-empty"' + (busy ? ' disabled' : '') + '>Cancelar apertura (me equivoqué de sección)</button>';
      }
      if (canOperate) {
        html += '<button type="button" class="button primary" data-action="request-close-preview"' + (busy || detail.activePreview ? ' disabled' : '') + '>Finalizar lista</button>';
      }
      html += '</div></section>';

      if (canOperate) {
        html += '<div class="class-focus-grid">';
        // Columna izquierda: Escáner QR + lector USB
        html += '<section class="class-panel">' +
          '<div class="class-panel-head"><h3>Escáner QR de aula</h3>' +
          '<button type="button" class="button secondary" data-action="' + (cameraActive ? 'stop-camera' : 'start-camera') + '">' +
          (cameraActive ? 'Detener cámara' : 'Activar cámara') + '</button></div>' +
          '<div class="class-scanner-viewport">' +
          (cameraActive
            ? '<video id="class-camera-video" playsinline muted></video><div class="class-reticle"><div class="class-laser"></div></div>'
            : '<div class="class-scanner-placeholder"><strong>Cámara en espera</strong><p>Activa la cámara o escanea directamente con un lector QR USB/HID. El sistema valida que el carnet pertenezca a esta sección.</p></div>') +
          '</div>' +
          '<form id="class-qr-form" class="class-scanner-controls">' +
          '<input type="password" id="class-qr-input" autocomplete="off" placeholder="Lectura con lector USB/HID (Enter)" aria-label="Entrada de lector QR"' + (busy || detail.activePreview ? ' disabled' : '') + '>' +
          '<button type="submit" class="button secondary"' + (busy || detail.activePreview ? ' disabled' : '') + '>Leer carnet</button>' +
          '</form></section>';

        // Columna derecha: Ficha congelada 30s
        html += '<section class="class-panel class-preview-card">' +
          '<div class="class-panel-head"><h3>Verificación de identidad (30 s)</h3>' +
          (detail.activePreview ? '<span class="session-pill is-warning" id="class-ttl-seconds">30 s</span>' : '') +
          '</div>';

        if (!detail.activePreview) {
          html += '<div class="class-preview-empty"><strong>Sin ficha pendiente</strong>' +
            '<p>Escanea un carnet QR o usa «Sin carnet» en el padrón inferior para verificar la foto y confirmar presencia. El aula no registra tardanzas ni faltas.</p></div>';
        } else {
          const pr = detail.activePreview;
          const pUrl = safePhotoUrl(pr.student && pr.student.photoUrl);
          html += '<div class="class-preview-identity">' +
            '<div class="class-preview-photo">' + (pUrl ? '<img src="' + esc(pUrl) + '" alt="Fotografía oficial">' : esc(initials(pr.student.displayName))) + '</div>' +
            '<div class="class-preview-meta">' +
            '<h4>' + esc(pr.student.displayName) + '</h4>' +
            '<p>Código: ' + esc(pr.student.code) + ' · ' + esc(pr.student.sectionLabel) + '</p>' +
            '<p><span class="class-badge is-present">Presencia en aula (sin tardanza)</span></p>' +
            '</div></div>' +
            '<div class="class-ttl-bar"><div class="class-ttl-fill" id="class-ttl-bar-fill" style="width:100%"></div></div>' +
            '<div class="class-preview-actions">' +
            '<button type="button" class="button primary" data-action="confirm-preview"' + (busy ? ' disabled' : '') + '>Confirmar presencia</button>' +
            '<button type="button" class="button quiet" data-action="cancel-preview"' + (busy ? ' disabled' : '') + '>Descartar</button>' +
            '</div>';
        }
        html += '</section></div>';
      }

      // Padrón de la sección
      const rq = rosterSearch.trim().toLowerCase();
      const filteredRoster = detail.roster.filter(function (st) {
        if (rosterFilter === 'PENDING' && st.attendanceState !== 'PENDING' && st.attendanceState !== 'NOT_REGISTERED') return false;
        if (rosterFilter === 'PRESENT' && st.attendanceState !== 'PRESENT') return false;
        if (rosterFilter === 'EXEMPT' && !st.exempt && st.attendanceState !== 'EXEMPT') return false;
        if (!rq) return true;
        return st.displayName.toLowerCase().includes(rq) || st.code.toLowerCase().includes(rq);
      });

      html += '<section class="class-panel">' +
        '<div class="class-panel-head"><h3>Padrón de la sección (' + total + ')</h3>' +
        '<div class="class-toolbar">' +
        '<div class="class-filter-pills">' +
        [
          ['ALL', 'Todos (' + total + ')'],
          ['PENDING', (s.state === 'CLOSED' ? 'No registrados (' : 'Pendientes (') + pendingCount + ')'],
          ['PRESENT', 'Presentes (' + presentCount + ')'],
          ['EXEMPT', 'Exentos (' + exemptCount + ')'],
        ].map(function (p) {
          return '<button type="button" class="class-chip' + (rosterFilter === p[0] ? ' is-active' : '') + '" data-roster-filter="' + p[0] + '">' + p[1] + '</button>';
        }).join('') +
        '</div>' +
        '<input type="search" class="class-search-input" id="class-roster-search" placeholder="Filtrar estudiante por nombre o código..." value="' + esc(rosterSearch) + '" aria-label="Filtrar padrón">' +
        '</div></div>' +
        '<div class="class-table-wrap"><table class="class-table">' +
        '<thead><tr><th>Código</th><th>Estudiante</th><th>Estado en aula</th><th>Acción</th></tr></thead><tbody>';

      if (filteredRoster.length === 0) {
        html += '<tr><td colspan="4" style="text-align:center;padding:20px;color:#6c5952">Sin estudiantes para este filtro.</td></tr>';
      } else {
        html += filteredRoster.map(function (st) {
          const resRec = resultsByStudent.get(st.studentId);
          let badge = '<span class="class-badge is-planned">Pendiente</span>';
          if (st.attendanceState === 'PRESENT') {
            badge = '<span class="class-badge is-present">Presente' + (resRec ? ' · ' + formatTime(resRec.recordedAt) : '') + '</span>';
          } else if (st.attendanceState === 'NOT_REGISTERED') {
            badge = '<span class="class-badge is-not-reg">No registrado</span>';
          } else if (st.exempt || st.attendanceState === 'EXEMPT') {
            badge = '<span class="class-badge is-exempt">Exento</span>';
          }

          let actionHtml = '<span class="class-section-meta">—</span>';
          if (canOperate) {
            if (st.attendanceState === 'PENDING' && !st.exempt) {
              actionHtml = '<button type="button" class="button secondary" data-action="open-manual" data-student-id="' + esc(st.studentId) + '"' + (busy || detail.activePreview ? ' disabled' : '') + '>Sin carnet</button>';
            } else if (st.attendanceState === 'PRESENT' && resRec) {
              actionHtml = '<button type="button" class="button quiet" data-action="open-invalidate" data-result-id="' + esc(resRec.id) + '" data-result-version="' + resRec.version + '" data-student-name="' + esc(st.displayName) + '"' + (busy ? ' disabled' : '') + '>Rectificar</button>';
            }
          }

          return '<tr><td><code>' + esc(st.code) + '</code></td><td><strong>' + esc(st.displayName) + '</strong>' +
            (st.exemptionReason ? '<br><span class="class-section-meta">' + esc(st.exemptionReason) + '</span>' : '') +
            '</td><td>' + badge + '</td><td>' + actionHtml + '</td></tr>';
        }).join('');
      }
      html += '</tbody></table></div></section>';
      return html;
    }

    function renderDialogs() {
      let html = '';

      // 1. Candado de confirmación de inicio (DEC-21)
      if (pendingStartTarget) {
        const it = pendingStartTarget;
        html += '<dialog class="class-dialog" id="class-modal-start" open>' +
          '<div class="class-dialog-body">' +
          '<h3>¿Confirmas que estás en esta sección?</h3>' +
          '<p>Al iniciar la lista pasarás a ser el responsable exclusivo de esta sección' +
          (role === 'TEACHER' ? ' y no podrás abrir otra lista al mismo tiempo.' : ' (apertura administrativa de emergencia).') + '</p>' +
          '<div class="class-dialog-summary">' +
          '<div><strong>Sección:</strong> ' + esc(it.gradeName) + ' · ' + esc(it.sectionName) + '</div>' +
          '<div><strong>Nivel / Turno:</strong> ' + esc(it.levelName) + ' · ' + esc(it.shiftName) + '</div>' +
          (it.roomLabel ? '<div><strong>Salón informativo:</strong> ' + esc(it.roomLabel) + '</div>' : '') +
          '<div><strong>Padrón esperado:</strong> ' + it.expectedCount + ' estudiantes</div>' +
          '</div>' +
          '<div class="class-dialog-actions">' +
          '<button type="button" class="button quiet" data-action="close-modals">Cancelar</button>' +
          '<button type="button" class="button primary" data-action="confirm-start"' + (busy ? ' disabled' : '') + '>Sí, iniciar esta lista</button>' +
          '</div></div></dialog>';
      }

      // 2. Registro manual sin carnet (RF-CLA-04)
      if (pendingManualStudent) {
        html += '<dialog class="class-dialog" id="class-modal-manual" open>' +
          '<div class="class-dialog-body">' +
          '<h3>Registro manual sin carnet</h3>' +
          '<p>Estudiante: <strong>' + esc(pendingManualStudent.displayName) + '</strong> (' + esc(pendingManualStudent.code) + ')</p>' +
          '<form id="class-manual-form">' +
          '<label class="class-dialog-check"><input type="checkbox" id="class-manual-verified" required> <span>Confirmo que verifiqué visualmente la presencia e identidad del estudiante en el aula.</span></label>' +
          '<label class="class-dialog-field">Motivo del registro sin carnet (mín. 5 caracteres)<textarea id="class-manual-reason" rows="2" minlength="5" maxlength="500" required placeholder="Ej. Olvidó el carnet físico en casa"></textarea></label>' +
          '<div class="class-dialog-actions">' +
          '<button type="button" class="button quiet" data-action="close-modals">Cancelar</button>' +
          '<button type="submit" class="button primary"' + (busy ? ' disabled' : '') + '>Preparar ficha de confirmación</button>' +
          '</div></form></div></dialog>';
      }

      // 3. Rectificación en sesión abierta
      if (pendingInvalidateResult) {
        html += '<dialog class="class-dialog" id="class-modal-invalidate" open>' +
          '<div class="class-dialog-body">' +
          '<h3>Rectificar presencia registrada</h3>' +
          '<p>Se anulará el registro de <strong>' + esc(pendingInvalidateResult.studentName) + '</strong> con traza de auditoría.</p>' +
          '<form id="class-invalidate-form">' +
          '<label class="class-dialog-field">Motivo auditable (mín. 10 caracteres)<textarea id="class-invalidate-reason" rows="3" minlength="10" maxlength="1000" required placeholder="Describe por qué se rectifica este registro"></textarea></label>' +
          '<div class="class-dialog-actions">' +
          '<button type="button" class="button quiet" data-action="close-modals">Cancelar</button>' +
          '<button type="submit" class="button primary"' + (busy ? ' disabled' : '') + '>Confirmar rectificación</button>' +
          '</div></form></div></dialog>';
      }

      // 4. Resumen previo al cierre (ST-18 + DEC-18)
      if (pendingClosePreview) {
        const cp = pendingClosePreview;
        const notReg = cp.notRegistered || [];
        html += '<dialog class="class-dialog" id="class-modal-close" open>' +
          '<div class="class-dialog-body">' +
          '<h3>Resumen previo al cierre de lista</h3>' +
          '<p>Revisa los totales antes de cerrar. Los estudiantes no marcados quedarán como <strong>«No registrado»</strong> (nunca como falta automática).</p>' +
          '<div class="class-dialog-summary">' +
          '<div><strong>Presentes confirmados:</strong> ' + cp.counts.present + '</div>' +
          '<div><strong>No registrados al cierre:</strong> ' + cp.counts.pending + '</div>' +
          '<div><strong>Exentos:</strong> ' + cp.counts.exempt + '</div>' +
          '</div>' +
          (notReg.length > 0
            ? '<p style="margin-bottom:6px;font-weight:600">Estudiantes que quedarán como «No registrado»:</p><ul class="class-close-list">' +
              notReg.map(function (st) { return '<li>' + esc(st.code) + ' · ' + esc(st.displayName) + '</li>'; }).join('') +
              '</ul>'
            : '<p>Todos los estudiantes esperados fueron registrados.</p>') +
          '<div class="class-dialog-actions">' +
          '<button type="button" class="button quiet" data-action="close-modals">Volver a la lista</button>' +
          '<button type="button" class="button primary" data-action="confirm-close"' + (busy ? ' disabled' : '') + '>Confirmar cierre definitivo</button>' +
          '</div></div></dialog>';
      }

      // 5. Destrabe / Toma de control administrativo (DEC-21)
      if (pendingTakeoverTarget && board) {
        const it = pendingTakeoverTarget;
        const staffOpts = (board.staffOptions || []).map(function (st) {
          return '<option value="' + esc(st.accountId) + '">' + esc(st.displayName) + ' (' + (st.role === 'ADMIN' ? 'Administrador' : 'Docente') + ')</option>';
        }).join('');
        html += '<dialog class="class-dialog" id="class-modal-takeover" open>' +
          '<div class="class-dialog-body">' +
          '<h3>Destrabar / Control administrativo</h3>' +
          '<p>Sección: <strong>' + esc(it.gradeName) + ' · ' + esc(it.sectionName) + '</strong> · Responsable actual: ' + esc(it.ownerName || 'Docente') + ' (' + it.presentCount + '/' + it.expectedCount + ').</p>' +
          '<form id="class-takeover-form">' +
          '<label class="class-dialog-field">Nuevo responsable (para reasignar control)<select id="class-takeover-target">' + staffOpts + '</select></label>' +
          '<label class="class-dialog-field">Motivo administrativo auditable (mín. 10 caracteres)<textarea id="class-takeover-reason" rows="3" minlength="10" maxlength="1000" required placeholder="Ej. Docente titular sin batería / apertura equivocada"></textarea></label>' +
          '<div class="class-dialog-actions">' +
          '<button type="button" class="button quiet" data-action="close-modals">Cancelar</button>' +
          (it.presentCount === 0
            ? '<button type="button" class="button class-release-btn" data-action="admin-confirm-release"' + (busy ? ' disabled' : '') + '>Liberar sección (0 reg.)</button>'
            : '') +
          '<button type="submit" class="button primary"' + (busy ? ' disabled' : '') + '>Tomar / Reasignar control</button>' +
          '</div></form></div></dialog>';
      }

      // 6. Reapertura administrativa auditada
      if (pendingReopenTarget && board) {
        const it = pendingReopenTarget;
        const staffOpts = (board.staffOptions || []).map(function (st) {
          return '<option value="' + esc(st.accountId) + '">' + esc(st.displayName) + ' (' + (st.role === 'ADMIN' ? 'Administrador' : 'Docente') + ')</option>';
        }).join('');
        html += '<dialog class="class-dialog" id="class-modal-reopen" open>' +
          '<div class="class-dialog-body">' +
          '<h3>Reabrir lista cerrada</h3>' +
          '<p>Sección: <strong>' + esc(it.gradeName) + ' · ' + esc(it.sectionName) + '</strong>. La reapertura queda registrada en auditoría y marca la sesión en revisión.</p>';

        if (!pendingReopenPreview) {
          html += '<form id="class-reopen-preview-form">' +
            '<label class="class-dialog-field">Responsable asignado tras reabrir<select id="class-reopen-owner">' + staffOpts + '</select></label>' +
            '<label class="class-dialog-field">Motivo de reapertura (mín. 10 caracteres)<textarea id="class-reopen-reason" rows="3" minlength="10" maxlength="1000" required placeholder="Describe el motivo autorizado por dirección"></textarea></label>' +
            '<div class="class-dialog-actions">' +
            '<button type="button" class="button quiet" data-action="close-modals">Cancelar</button>' +
            '<button type="submit" class="button primary"' + (busy ? ' disabled' : '') + '>Evaluar impacto</button>' +
            '</div></form>';
        } else {
          html += '<div class="class-dialog-summary">' +
            '<div><strong>Registros preservados:</strong> ' + pendingReopenPreview.preservedRecordIds.length + '</div>' +
            '<div><strong>Vuelven a pendiente:</strong> ' + pendingReopenPreview.returnToPending.length + '</div>' +
            '</div>' +
            '<div class="class-dialog-actions">' +
            '<button type="button" class="button quiet" data-action="close-modals">Cancelar</button>' +
            '<button type="button" class="button primary" data-action="confirm-reopen"' + (busy ? ' disabled' : '') + '>Confirmar reapertura</button>' +
            '</div>';
        }
        html += '</div></dialog>';
      }

      return html;
    }

    function render() {
      if (disposed) return;
      if (!board) {
        root.innerHTML = '<section class="class-module"><section class="state-panel"><h2 class="app-loading-caption" role="status"><span class="app-loading-dots" aria-hidden="true"><i></i></span>Cargando asistencia en aula…</h2><p>Consultando las secciones del día y su estado en tiempo real.</p></section></section>';
        return;
      }

      const showSessionView = Boolean(detail && selectedSessionId);
      const sessionStatePill = showSessionView
        ? (detail.session.windowExpired
            ? '<span class="session-pill is-warning">No se cerró</span>'
            : detail.session.state === 'OPEN'
            ? '<span class="session-pill is-open">Lista abierta</span>'
            : '<span class="session-pill is-closed">Lista finalizada</span>')
        : (role === 'ADMIN'
            ? '<span class="session-pill is-open">Monitor en vivo · ' + esc(board.schoolDay) + '</span>'
            : '<span class="session-pill is-planned">Pizarra del día · ' + esc(board.schoolDay) + '</span>');

      let html = '<section class="class-module">';
      html += '<div class="class-top-bar">' +
        '<div class="class-live-telemetry">' +
        '<span class="net-pill' + (online ? '' : ' is-offline') + '"><span class="net-dot"></span>' + (online ? 'En línea' : 'Sin conexión') + '</span>' +
        sessionStatePill +
        '</div>';

      if (role === 'ADMIN' && !showSessionView) {
        html += '<div class="class-channel-toggle">' +
          '<label class="class-channel-switch">' +
          '<input type="checkbox" id="class-channel-checkbox"' + (board.classEnabled ? ' checked' : '') + (busy ? ' disabled' : '') + '>' +
          '<span>Módulo de aula activo (DEC-20)</span>' +
          '</label></div>';
      }
      html += '</div>';

      html += renderBannerHtml();

      if (showSessionView) {
        html += renderSessionFocusView();
      } else if (role === 'ADMIN') {
        html += renderAdminMonitor();
      } else {
        html += renderTeacherBoard();
      }

      html += renderDialogs();
      html += '</section>';
      root.innerHTML = html;

      if (cameraActive && mediaStream) {
        const video = root.querySelector('#class-camera-video');
        if (video && video.srcObject !== mediaStream) {
          video.srcObject = mediaStream;
          video.play().catch(function () {});
        }
      }
    }

    function findSessionById(sessionId) {
      if (!board) return null;
      const all = (board.sessions && board.sessions.length ? board.sessions : []).concat(
        board.availableSections || [],
        board.lockedSections || [],
        board.myOpenSession ? [board.myOpenSession] : []
      );
      return all.find(function (x) { return x && x.sessionId === sessionId; }) || null;
    }

    function onClick(ev) {
      const shiftBtn = ev.target.closest('[data-shift-filter]');
      if (shiftBtn) {
        shiftFilter = shiftBtn.dataset.shiftFilter || 'ALL';
        render();
        return;
      }
      const adminBtn = ev.target.closest('[data-admin-filter]');
      if (adminBtn) {
        adminFilter = adminBtn.dataset.adminFilter || 'ALL';
        render();
        return;
      }
      const rosterBtn = ev.target.closest('[data-roster-filter]');
      if (rosterBtn) {
        rosterFilter = rosterBtn.dataset.rosterFilter || 'ALL';
        render();
        return;
      }

      const actEl = ev.target.closest('[data-action]');
      if (!actEl) return;
      const action = actEl.dataset.action;

      if (action === 'dismiss-banner') {
        clearBanner();
        render();
      } else if (action === 'close-modals') {
        pendingStartTarget = null;
        pendingStartKey = null;
        pendingStartSessionId = null;
        pendingManualStudent = null;
        pendingInvalidateResult = null;
        pendingInvalidateKey = null;
        pendingInvalidateTargetId = null;
        pendingClosePreview = null;
        pendingCloseKey = null;
        pendingCloseSessionId = null;
        pendingReleaseKey = null;
        pendingReleaseSessionId = null;
        pendingTakeoverTarget = null;
        pendingTakeoverKey = null;
        pendingTakeoverSessionId = null;
        pendingReopenTarget = null;
        pendingReopenPreview = null;
        pendingReopenKey = null;
        pendingReopenSessionId = null;
        render();
      } else if (action === 'ask-start') {
        const item = findSessionById(actEl.dataset.sessionId);
        if (item) {
          pendingStartTarget = item;
          render();
        }
      } else if (action === 'confirm-start') {
        doStartSession(pendingStartTarget);
      } else if (action === 'release-empty') {
        if (detail && detail.session) {
          doReleaseEmpty(detail.session.id, detail.session.version, '');
        }
      } else if (action === 'start-camera') {
        startCamera();
      } else if (action === 'stop-camera') {
        stopCamera();
        render();
      } else if (action === 'confirm-preview') {
        doConfirmPreview();
      } else if (action === 'cancel-preview') {
        doCancelPreview();
      } else if (action === 'open-manual') {
        const stId = actEl.dataset.studentId;
        const st = detail && detail.roster.find(function (x) { return x.studentId === stId; });
        if (st) {
          pendingManualStudent = st;
          render();
        }
      } else if (action === 'open-invalidate') {
        pendingInvalidateResult = {
          resultId: actEl.dataset.resultId,
          version: Number(actEl.dataset.resultVersion || 1),
          studentName: actEl.dataset.studentName || 'Estudiante',
        };
        render();
      } else if (action === 'request-close-preview') {
        doRequestClosePreview();
      } else if (action === 'confirm-close') {
        doConfirmClose();
      } else if (action === 'admin-inspect') {
        const sid = actEl.dataset.sessionId;
        if (sid) {
          selectedSessionId = sid;
          clearBanner();
          loadSessionDetail(sid, false);
        }
      } else if (action === 'admin-back') {
        stopCamera();
        selectedSessionId = null;
        detail = null;
        clearBanner();
        loadBoard(false);
      } else if (action === 'admin-takeover') {
        const item = findSessionById(actEl.dataset.sessionId);
        if (item) {
          pendingTakeoverTarget = item;
          render();
        }
      } else if (action === 'admin-confirm-release') {
        const reasonInput = root.querySelector('#class-takeover-reason');
        const reason = reasonInput ? reasonInput.value.trim() : '';
        if (reason.length < 10) {
          setBanner('warning', 'Motivo requerido', 'Ingresa un motivo administrativo de al menos 10 caracteres para liberar esta sesión.');
          render();
          return;
        }
        if (pendingTakeoverTarget) {
          doReleaseEmpty(pendingTakeoverTarget.sessionId, pendingTakeoverTarget.version, reason);
        }
      } else if (action === 'admin-reopen') {
        const item = findSessionById(actEl.dataset.sessionId);
        if (item) {
          pendingReopenTarget = item;
          pendingReopenPreview = null;
          render();
        }
      } else if (action === 'confirm-reopen') {
        doAdminReopenConfirm();
      }
    }

    function onInput(ev) {
      if (ev.target && ev.target.id === 'class-board-search') {
        searchTerm = ev.target.value;
        render();
        const el = root.querySelector('#class-board-search');
        if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); }
      } else if (ev.target && ev.target.id === 'class-roster-search') {
        rosterSearch = ev.target.value;
        render();
        const el = root.querySelector('#class-roster-search');
        if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); }
      }
    }

    function onChange(ev) {
      if (ev.target && ev.target.id === 'class-channel-checkbox') {
        doToggleClassChannel(Boolean(ev.target.checked));
      }
    }

    function onSubmit(ev) {
      if (!ev.target) return;
      if (ev.target.id === 'class-qr-form') {
        ev.preventDefault();
        const inp = root.querySelector('#class-qr-input');
        const val = inp ? inp.value : '';
        if (inp) inp.value = '';
        handleQrToken(val);
      } else if (ev.target.id === 'class-manual-form') {
        ev.preventDefault();
        const chk = root.querySelector('#class-manual-verified');
        const txt = root.querySelector('#class-manual-reason');
        if (!chk || !chk.checked || !txt || txt.value.trim().length < 5) return;
        doManualPreview(pendingManualStudent.studentId, txt.value.trim());
      } else if (ev.target.id === 'class-invalidate-form') {
        ev.preventDefault();
        const txt = root.querySelector('#class-invalidate-reason');
        if (!txt || txt.value.trim().length < 10 || !pendingInvalidateResult) return;
        doInvalidateResult(pendingInvalidateResult.resultId, pendingInvalidateResult.version, txt.value.trim());
      } else if (ev.target.id === 'class-takeover-form') {
        ev.preventDefault();
        const sel = root.querySelector('#class-takeover-target');
        const txt = root.querySelector('#class-takeover-reason');
        if (!sel || !UUID_RE.test(sel.value) || !txt || txt.value.trim().length < 10) return;
        doAdminTakeover(pendingTakeoverTarget, sel.value, txt.value.trim());
      } else if (ev.target.id === 'class-reopen-preview-form') {
        ev.preventDefault();
        const sel = root.querySelector('#class-reopen-owner');
        const txt = root.querySelector('#class-reopen-reason');
        if (!sel || !UUID_RE.test(sel.value) || !txt || txt.value.trim().length < 10) return;
        doAdminReopenPreview(pendingReopenTarget, sel.value, txt.value.trim());
      }
    }

    function onOnline() {
      online = true;
      render();
    }
    function onOffline() {
      online = false;
      render();
    }

    root.addEventListener('click', onClick);
    root.addEventListener('input', onInput);
    root.addEventListener('change', onChange);
    root.addEventListener('submit', onSubmit);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);

    render();
    loadBoard(false);

    return {
      reload: function () {
        return loadBoard(false);
      },
      dispose: function () {
        disposed = true;
        clearTimers();
        stopCamera();
        if (activeAbort) activeAbort.abort();
        root.removeEventListener('click', onClick);
        root.removeEventListener('input', onInput);
        root.removeEventListener('change', onChange);
        root.removeEventListener('submit', onSubmit);
        window.removeEventListener('online', onOnline);
        window.removeEventListener('offline', onOffline);
      },
    };
  }

  return { mount: mount };
})();
