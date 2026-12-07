/* ST-12 · Control de puerta unificado (DEC-20) conectado a /api/v1/gate/* */
var SchoolGate = (function () {
  'use strict';

  const escapeHtml = (value) =>
    String(value == null ? '' : value).replace(/[&<>"']/g, (ch) => ({
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;',
    }[ch]));

  function newUuid() {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return crypto.randomUUID();
    }
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
      const r = (Math.random() * 16) | 0;
      return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
    });
  }

  function isSafePreviewPhotoUrl(url, expectedSchoolId) {
    if (typeof url !== 'string' || !url) return false;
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

  function formatLimaTime(iso) {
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

  function formatShortTime(hhmmss) {
    return typeof hhmmss === 'string' && hhmmss.length >= 5 ? hhmmss.slice(0, 5) : '—';
  }

  const icon = (name) => `<svg class="icon" viewBox="0 0 24 24" aria-hidden="true">${{
    calendar: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M7 3v4M17 3v4M3 10h18"/>',
    camera: '<path d="M4 8a2 2 0 0 1 2-2h2l1.5-2h5L16 6h2a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2z"/><circle cx="12" cy="12.5" r="3.2"/>',
    qr: '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><path d="M14 14h3v3h-3zM18 18h3v3h-3zM18 14h3M14 18v3"/>',
    search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/>',
    check: '<path d="m5 12.5 4.5 4.5L19 7.5"/>',
    clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3.2 2"/>',
    alert: '<circle cx="12" cy="12" r="9"/><path d="M12 8v5M12 16.5h.01"/>',
    shield: '<path d="m12 3 7 3v6c0 4.5-3 7.5-7 9-4-1.5-7-4.5-7-9V6z"/><path d="m9.5 12.2 1.8 1.8 3.6-4"/>',
    lock: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
    gate: '<path d="M4 21h16M6 21V4h12v17M10 12h1.5"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
  }[name] || ''}</svg>`;

  function mount(options) {
    const { root, doc, schoolId, fetcher, onAccessFailure, onChannelsUpdated } = options;
    let disposed = false;
    let busy = false;
    const abortCtrl = new AbortController();

    let activeStream = null;
    let barcodeDetector = null;
    let scanTimer = null;
    let ttlInterval = null;
    let autoReleaseInterval = null;
    let serverOffsetMs = 0;

    let state = {
      loaded: false,
      offline: typeof navigator !== 'undefined' ? !navigator.onLine : false,
      schoolDay: '',
      isAdmin: false,
      channels: { gateEnabled: true, classEnabled: true, version: 1 },
      gatePoints: [],
      shifts: [],
      selectedPointId: '',
      selectedShiftId: '',
      cameraMode: 'environment',
      activeContext: null,
      activePreview: null,
      confirmedCard: null,
      recentArrivals: [],
      mode: 'scanner',
      banner: null,
      pendingConfirmKey: null,
      entries: {
        loadedGateDayId: '',
        loading: false,
        gateDay: null,
        metrics: { expected: 0, entries: 0, onTime: 0, late: 0, noEntry: 0, exempt: 0 },
        items: [],
        sectionFilter: '',
        statusFilter: '',
        query: '',
      },
      manualCandidates: [],
    };

    if (typeof window !== 'undefined' && 'BarcodeDetector' in window) {
      try {
        barcodeDetector = new window.BarcodeDetector({ formats: ['qr_code'] });
      } catch {
        barcodeDetector = null;
      }
    }

    root.innerHTML = `
      <div class="gate-module">
        <div class="gate-top-strip">
          <div class="gate-live-telemetry" aria-label="Estado operativo de la jornada">
            <span class="net-pill" data-el="netPill"><span class="net-dot" aria-hidden="true"></span><span data-el="netLabel">En línea</span></span>
            <span class="day-state-pill" data-el="dayStatePill">Cargando turno…</span>
          </div>
          <div class="gate-channels-bar" data-el="channelsBar" hidden>
            <strong>Módulos activos del colegio:</strong>
            <label class="gate-channel-switch">
              <input type="checkbox" data-el="toggleGateChannel" checked>
              <span>Control de puerta</span>
            </label>
            <label class="gate-channel-switch">
              <input type="checkbox" data-el="toggleClassChannel" checked>
              <span>Control de aula</span>
            </label>
          </div>
        </div>

        <section class="gate-station-bar" aria-label="Configuración del puesto de ingreso">
          <div class="station-controls">
            <label class="form-field">
              Punto de ingreso
              <select data-el="gatePointSelect"><option value="">Sin puntos activos</option></select>
            </label>
            <label class="form-field">
              Turno autorizado
              <select data-el="gateShiftSelect"><option value="">Sin turnos configurados</option></select>
            </label>
            <label class="form-field">
              Lector / cámara
              <select data-el="cameraDeviceSelect">
                <option value="environment">Cámara posterior (óptica principal)</option>
                <option value="user">Cámara frontal del equipo</option>
                <option value="hardware">Lector óptico USB 2D del puesto</option>
              </select>
            </label>
          </div>
          <div class="station-schedule-strip">
            <div class="schedule-meta">
              <span class="schedule-item">${icon('calendar')}<strong data-el="schoolDayText">—</strong></span>
              <span aria-hidden="true">·</span>
              <span class="schedule-item">${icon('clock')}<span data-el="scheduleWindowText">—</span></span>
            </div>
            <div class="station-actions">
              <button class="button secondary" type="button" data-el="openDayBtn" hidden>Abrir jornada del turno</button>
              <button class="button secondary" type="button" data-el="closeDayBtn" hidden>Cerrar jornada</button>
              <button class="button secondary" type="button" data-el="openManualBtn" disabled>${icon('search')}<span>Sin carnet</span></button>
              <button class="button primary" type="button" data-el="toggleContextBtn" disabled>${icon('camera')}<span data-el="toggleContextLabel">Abrir puesto y cámara</span></button>
            </div>
          </div>
        </section>

        <div class="gate-banner" data-el="gateBanner" role="alert" hidden>
          ${icon('alert')}
          <div class="gate-banner-copy">
            <strong data-el="gateBannerTitle"></strong>
            <p data-el="gateBannerDesc"></p>
          </div>
          <button class="button secondary" type="button" data-el="gateBannerAction" hidden></button>
        </div>

        <nav class="gate-mode-tabs" role="tablist" aria-label="Modos del control de puerta">
          <button class="gate-mode-tab is-active" type="button" role="tab" aria-selected="true" data-el="tabScannerBtn">
            ${icon('qr')}<span>Escáner y confirmación en vivo</span>
          </button>
          <button class="gate-mode-tab" type="button" role="tab" aria-selected="false" data-el="tabLogBtn">
            ${icon('gate')}<span>Ingresos del día y excepciones</span>
          </button>
        </nav>

        <section class="gate-console-grid" data-el="panelScanner" aria-label="Consola de lectura QR y verificación humana">
          <div class="optical-chamber" data-el="opticalChamber" data-scanner-state="standby">
            <header class="chamber-topbar">
              <div class="chamber-status">
                <span class="chamber-led" aria-hidden="true"></span>
                <strong data-el="chamberStatusLabel">Puesto en espera de apertura</strong>
              </div>
              <span class="chamber-privacy">${icon('shield')}Decodificación local · sin envío de video</span>
            </header>

            <div class="viewfinder-stage">
              <video class="camera-video" data-el="cameraFeed" playsinline muted hidden></video>
              <div class="reticle-frame" aria-hidden="true">
                <svg class="reticle-corners" viewBox="0 0 240 240">
                  <path d="M8 52 V14 A6 6 0 0 1 14 8 H52"/>
                  <path d="M188 8 H226 A6 6 0 0 1 232 14 V52"/>
                  <path d="M8 188 V226 A6 6 0 0 0 14 232 H52"/>
                  <path d="M188 232 H226 A6 6 0 0 0 232 226 V188"/>
                </svg>
                <div class="reticle-laser"></div>
                <div class="reticle-center-mark"></div>
              </div>
              <div class="viewfinder-overlay" data-el="viewfinderOverlay">
                <span class="overlay-badge">${icon('camera')}</span>
                <h2 data-el="overlayTitle">Puesto listo para iniciar lectura</h2>
                <p data-el="overlayDesc">Confirma el punto de ingreso y el turno autorizado arriba para habilitar la lectura de carnets QR.</p>
              </div>
            </div>

            <footer class="chamber-footer">
              <span>Un código QR leído no guarda asistencia por sí solo: primero congela la ficha durante 30 segundos para verificar identidad.</span>
              <form class="chamber-hardware-form" data-el="hardwareForm" autocomplete="off" hidden>
                <label class="sr-only" for="gate-hw-token">Lectura de escáner óptico del puesto</label>
                <input id="gate-hw-token" data-el="hardwareInput" type="password" placeholder="Lectura directa de escáner óptico USB 2D (pulsa Enter)" autocomplete="off" maxlength="256">
                <button type="submit">Verificar QR</button>
              </form>
            </footer>
          </div>

          <aside class="verification-desk" aria-live="polite">
            <div class="desk-idle" data-el="deskIdle">
              <div class="desk-idle-header">
                <h2>Verificación de llegada</h2>
                <p>Al presentar un carnet frente al visor, aquí se congelará la fotografía privada, la sección del estudiante y la puntualidad calculada por el servidor.</p>
              </div>
              <dl class="desk-guarantees">
                <div>
                  <dt>Protección contra cruce de alumnos</dt>
                  <dd>Mientras revisas una ficha, el lector bloquea nuevas lecturas durante 30 segundos hasta que confirmes o canceles.</dd>
                </div>
                <div>
                  <dt>Independencia de controles</dt>
                  <dd>El registro en puerta acredita únicamente la llegada al colegio; no marca presencia ni genera ausencias en aula.</dd>
                </div>
              </dl>
              <div class="recent-arrivals">
                <div class="recent-header">
                  <h3>Últimas llegadas confirmadas en este puesto</h3>
                  <span class="recent-count" data-el="recentCountBadge">0 hoy</span>
                </div>
                <ul class="recent-list" data-el="recentList">
                  <li class="recent-empty">Aún no se han confirmado ingresos en esta sesión de puesto.</li>
                </ul>
              </div>
            </div>

            <div class="desk-preview" data-el="deskPreview" hidden>
              <div class="ttl-header">
                <div class="ttl-meta">
                  <span class="lock-pill">${icon('lock')}Ficha congelada</span>
                  <span class="ttl-clock" data-el="ttlText">00:30 para confirmar</span>
                </div>
                <div class="ttl-track" role="progressbar" aria-valuemin="0" aria-valuemax="30">
                  <div class="ttl-bar" data-el="ttlBar"></div>
                </div>
              </div>

              <div class="identity-sheet">
                <div class="identity-photo-box" data-el="previewPhotoBox"></div>
                <div class="identity-details">
                  <div class="punctuality-row">
                    <span class="punctuality-badge is-ontime" data-el="previewPunctualityBadge">Puntual</span>
                    <span class="observed-time" data-el="previewObservedTime">Hora servidor: —</span>
                  </div>
                  <h2 class="identity-name" data-el="previewStudentName">—</h2>
                  <p class="identity-code" data-el="previewStudentCode">—</p>
                  <p class="identity-section" data-el="previewStudentSection">—</p>
                </div>
              </div>

              <div class="preview-alert" data-el="previewAlert" role="status" hidden>
                ${icon('alert')}
                <div>
                  <strong data-el="previewAlertTitle"></strong>
                  <p data-el="previewAlertDesc"></p>
                </div>
              </div>

              <div class="confirm-actions">
                <button class="button-confirm-arrival" type="button" data-el="confirmArrivalBtn">
                  ${icon('check')}<span data-el="confirmArrivalLabel">Confirmar ingreso al colegio</span>
                </button>
                <div class="confirm-secondary-row">
                  <button class="button secondary" type="button" data-el="cancelPreviewBtn">Cancelar lectura</button>
                </div>
              </div>
            </div>

            <div class="desk-confirmed" data-el="deskConfirmed" hidden>
              <div class="confirmed-stamp">
                <span class="confirmed-check" aria-hidden="true">${icon('check')}</span>
                <div>
                  <h2>Ingreso registrado en servidor</h2>
                  <p data-el="confirmedMeta">—</p>
                </div>
              </div>
              <dl class="confirmed-summary">
                <div><dt>Estudiante</dt><dd data-el="confirmedStudent">—</dd></div>
                <div><dt>Sección y turno</dt><dd data-el="confirmedSection">—</dd></div>
                <div><dt>Clasificación</dt><dd data-el="confirmedPunctuality">—</dd></div>
              </dl>
              <div class="confirmed-footer">
                <span data-el="autoReleaseText">El visor vuelve a quedar disponible automáticamente en 10 s.</span>
                <button class="button primary" type="button" data-el="nextStudentBtn">Siguiente estudiante ahora</button>
              </div>
            </div>
          </aside>
        </section>

        <section class="gate-log-board" data-el="panelLog" aria-labelledby="gate-log-heading" hidden>
          <header class="log-header">
            <div>
              <h2 id="gate-log-heading">Ingresos de la jornada por turno</h2>
              <p>Mientras la puerta está abierta, quien aún no llega figura pendiente. Al cerrar el turno, los esperados sin registro pasan a falta de ingreso sin generar falta en aula.</p>
            </div>
            <button class="button secondary" type="button" data-el="openExceptionBtn">${icon('plus')}<span>Registrar excepción posterior</span></button>
          </header>

          <div class="log-metrics" aria-label="Totales de la jornada de puerta">
            <div class="metric-cell"><span>Esperados en turno</span><strong data-el="metricExpected">—</strong></div>
            <div class="metric-cell"><span>Ingresos puntuales</span><strong data-el="metricOnTime">—</strong></div>
            <div class="metric-cell"><span>Tardanzas</span><strong data-el="metricLate">—</strong></div>
            <div class="metric-cell"><span data-el="metricMissingLabel">Pendientes / Sin ingreso</span><strong data-el="metricMissing">—</strong></div>
            <div class="metric-cell"><span>Calidad de jornada</span><strong data-el="metricQuality">—</strong></div>
          </div>

          <form class="log-filters" data-el="logFiltersForm" role="search" aria-label="Filtrar registros de puerta">
            <label class="form-field">
              Sección del turno
              <select data-el="logSectionFilter"><option value="">Todas las secciones</option></select>
            </label>
            <label class="form-field">
              Estado en puerta
              <select data-el="logStatusFilter">
                <option value="">Todos</option>
                <option value="ON_TIME">Puntual</option>
                <option value="LATE">Tardanza</option>
                <option value="NO_ENTRY">Pendiente / Sin ingreso</option>
                <option value="EXEMPT">Exento</option>
              </select>
            </label>
            <label class="form-field">
              Buscar por código o apellidos
              <input data-el="logQueryInput" type="search" placeholder="Código institucional o apellidos" autocomplete="off" maxlength="100">
            </label>
            <button class="button secondary" type="submit">Filtrar</button>
          </form>

          <div class="table-scroll">
            <table class="gate-table" aria-label="Registros de ingreso del turno">
              <thead>
                <tr>
                  <th scope="col">Estudiante</th>
                  <th scope="col">Sección</th>
                  <th scope="col">Estado en puerta</th>
                  <th scope="col">Hora servidor</th>
                  <th scope="col">Método</th>
                </tr>
              </thead>
              <tbody data-el="logTableBody"></tbody>
            </table>
          </div>
        </section>

        <dialog class="gate-dialog" data-el="manualDialog" aria-labelledby="gate-manual-title">
          <form method="dialog" data-el="manualForm" novalidate>
            <header class="dialog-header">
              <h2 id="gate-manual-title">Ingreso manual sin carnet físico</h2>
              <p>Busca dentro del padrón del turno abierto, selecciona al estudiante, confirma la verificación visual y genera la ficha congelada de 30 segundos.</p>
            </header>
            <div class="dialog-content">
              <label class="form-field">
                Código institucional o apellidos del estudiante
                <div class="manual-search-row">
                  <input data-el="manualQueryInput" type="search" placeholder="Ej.: EST-2026-0001 o apellidos" autocomplete="off" maxlength="100">
                  <button class="button secondary" type="button" data-el="manualSearchBtn">Buscar</button>
                </div>
                <span class="field-error" data-el="manualError" role="alert" hidden></span>
              </label>

              <ul class="manual-results-list" data-el="manualResultsList" hidden></ul>

              <label class="form-field dialog-spaced-field">
                Motivo del registro sin QR
                <select data-el="manualReasonSelect">
                  <option value="Olvidó el carnet físico en domicilio">Olvidó el carnet físico en casa</option>
                  <option value="Código QR deteriorado o ilegible por cámara">Código QR deteriorado o ilegible por cámara</option>
                  <option value="Reposición de carnet en trámite administrativo">Reposición de carnet en trámite en secretaría</option>
                </select>
              </label>

              <label class="form-field dialog-spaced-field">
                Observación complementaria (opcional)
                <textarea data-el="manualNotesInput" rows="2" maxlength="180" placeholder="Detalle breve de la verificación en portería"></textarea>
              </label>

              <label class="manual-verify-check">
                <input type="checkbox" data-el="manualIdentityCheck">
                <span>Confirmo que verifiqué presencialmente la identidad del estudiante en el punto de ingreso.</span>
              </label>

              <p class="dialog-impact-note">Esta acción no registra la asistencia de inmediato: abrirá la ficha congelada con fotografía privada para tu confirmación final.</p>
            </div>
            <footer class="dialog-footer">
              <button class="button quiet" type="submit" value="cancel">Cancelar</button>
              <button class="button primary" type="submit" value="confirm" data-el="manualSubmitBtn">Cargar ficha para verificar</button>
            </footer>
          </form>
        </dialog>

        <dialog class="gate-dialog" data-el="exceptionDialog" aria-labelledby="gate-exc-title">
          <form method="dialog" data-el="exceptionForm" novalidate>
            <header class="dialog-header">
              <h2 id="gate-exc-title">Excepción posterior al cierre de puerta</h2>
              <p>Registra una llegada extemporánea sustentada para revisión administrativa. La hora declarada se conserva separada de la decisión.</p>
            </header>
            <div class="dialog-content">
              <div class="dialog-two-cols">
                <label class="form-field">
                  Código del estudiante
                  <input data-el="excStudentCode" type="text" placeholder="Código del padrón" maxlength="64" required>
                </label>
                <label class="form-field">
                  Hora declarada de llegada
                  <input data-el="excDeclaredTime" type="time" required>
                </label>
              </div>
              <label class="form-field dialog-spaced-field">
                Motivo documentado (mínimo 10 caracteres)
                <textarea data-el="excReason" rows="3" maxlength="400" placeholder="Ej.: Cita médica acreditada con constancia física en portería" required></textarea>
                <span class="field-error" data-el="excError" role="alert" hidden></span>
              </label>
              <p class="dialog-impact-note">La excepción auditada se tramita únicamente sobre el control de puerta y no modifica la lista diaria del aula.</p>
            </div>
            <footer class="dialog-footer">
              <button class="button quiet" type="submit" value="cancel">Cancelar</button>
              <button class="button primary" type="submit" value="confirm">Enviar para decisión administrativa</button>
            </footer>
          </form>
        </dialog>

        <dialog class="gate-dialog" data-el="closeDayDialog" aria-labelledby="gate-close-title">
          <form method="dialog" data-el="closeDayForm">
            <header class="dialog-header">
              <h2 id="gate-close-title">Cerrar jornada ordinaria de puerta</h2>
              <p data-el="closeDaySummaryText">Al cerrar el turno, los puestos activos finalizarán y los esperados sin registro quedarán como falta de ingreso en puerta, sin generar faltas en aula.</p>
            </header>
            <footer class="dialog-footer">
              <button class="button quiet" type="submit" value="cancel">Cancelar</button>
              <button class="button primary" type="submit" value="confirm">Confirmar cierre de turno</button>
            </footer>
          </form>
        </dialog>
      </div>
    `;

    const q = (key) => root.querySelector(`[data-el="${key}"]`);

    function stopTimers() {
      if (scanTimer) {
        window.clearInterval(scanTimer);
        scanTimer = null;
      }
      if (ttlInterval) {
        window.clearInterval(ttlInterval);
        ttlInterval = null;
      }
      if (autoReleaseInterval) {
        window.clearInterval(autoReleaseInterval);
        autoReleaseInterval = null;
      }
    }

    function stopCamera() {
      if (scanTimer) {
        window.clearInterval(scanTimer);
        scanTimer = null;
      }
      if (activeStream) {
        activeStream.getTracks().forEach((t) => {
          try { t.stop(); } catch { /* ignore */ }
        });
        activeStream = null;
      }
      const video = q('cameraFeed');
      if (video) {
        video.srcObject = null;
        video.hidden = true;
      }
      const chamber = q('opticalChamber');
      if (chamber) chamber.classList.remove('has-live-video');
    }

    async function apiRequest(pathSuffix, optionsReq = {}) {
      const method = optionsReq.method || 'GET';
      const headers = { Accept: 'application/json', ...(optionsReq.headers || {}) };
      if (method !== 'GET') {
        headers['Content-Type'] = 'application/json';
        headers['Idempotency-Key'] = optionsReq.idempotencyKey || newUuid();
      }
      const reqCtrl = new AbortController();
      let timedOut = false;
      const onParentAbort = () => reqCtrl.abort();
      if (abortCtrl.signal.aborted) reqCtrl.abort();
      else abortCtrl.signal.addEventListener('abort', onParentAbort, { once: true });
      const timeoutMs = optionsReq.timeoutMs || 15000;
      const timeoutHandle = window.setTimeout(() => {
        timedOut = true;
        reqCtrl.abort();
      }, timeoutMs);

      let response;
      try {
        response = await fetcher(`/api/v1/gate${pathSuffix}`, {
          method,
          credentials: 'same-origin',
          cache: 'no-store',
          headers,
          signal: reqCtrl.signal,
          ...(optionsReq.body !== undefined ? { body: JSON.stringify(optionsReq.body) } : {}),
        });
      } catch (err) {
        if (timedOut && !disposed) {
          throw Object.assign(
            new Error('La solicitud excedió el tiempo de espera del servidor institucional.'),
            { kind: 'timeout', retryable: true }
          );
        }
        if (disposed || (err && err.name === 'AbortError')) {
          throw Object.assign(new Error('Aborted'), { aborted: true });
        }
        state.offline = true;
        throw Object.assign(new Error('No pudimos conectar con el servidor institucional.'), {
          kind: 'network',
          retryable: true,
        });
      } finally {
        window.clearTimeout(timeoutHandle);
        abortCtrl.signal.removeEventListener('abort', onParentAbort);
      }
      state.offline = false;
      let payload = null;
      try {
        payload = await response.json();
      } catch {
        payload = null;
      }
      if (response.status === 401) {
        if (onAccessFailure) onAccessFailure('expired');
        throw Object.assign(new Error('Sesión vencida.'), { kind: 'auth', status: 401 });
      }
      if (!response.ok) {
        const errInfo = (payload && payload.error) || {};
        throw Object.assign(
          new Error(errInfo.message || 'No se pudo completar la operación en puerta.'),
          {
            kind: 'http',
            status: response.status,
            code: errInfo.code || 'ERROR',
            retryable: Boolean(errInfo.retryable),
          }
        );
      }
      return payload;
    }

    function currentShift() {
      return state.shifts.find((s) => s.id === state.selectedShiftId) || state.shifts[0] || null;
    }

    function startScanLoop() {
      if (scanTimer) window.clearInterval(scanTimer);
      if (!barcodeDetector || !activeStream) return;
      const video = q('cameraFeed');
      scanTimer = window.setInterval(async () => {
        if (
          disposed ||
          busy ||
          !state.activeContext ||
          state.activePreview ||
          state.confirmedCard ||
          !video ||
          video.readyState < 2
        ) {
          return;
        }
        try {
          const codes = await barcodeDetector.detect(video);
          if (codes && codes.length > 0 && codes[0].rawValue) {
            const rawToken = String(codes[0].rawValue).trim();
            if (rawToken.length >= 16) {
              await submitQrToken(rawToken);
            }
          }
        } catch {
          /* frame decode ignored */
        }
      }, 240);
    }

    async function ensureCameraIfNeeded() {
      if (state.cameraMode === 'hardware') {
        stopCamera();
        return true;
      }
      if (activeStream) return true;
      stopCamera();
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        state.banner = {
          tone: 'warning',
          title: 'Equipo sin cámara disponible en el navegador',
          desc: 'Selecciona «Lector óptico USB 2D del puesto» arriba o utiliza «Sin carnet» una vez abierto el puesto.',
        };
        renderView();
        return false;
      }
      try {
        activeStream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: state.cameraMode } },
          audio: false,
        });
        if (disposed) {
          stopCamera();
          return false;
        }
        const video = q('cameraFeed');
        video.srcObject = activeStream;
        video.hidden = false;
        q('opticalChamber').classList.add('has-live-video');
        await video.play().catch(() => {});
        startScanLoop();
        return true;
      } catch (camErr) {
        const denied = camErr && (camErr.name === 'NotAllowedError' || camErr.name === 'SecurityError');
        state.banner = {
          tone: 'warning',
          title: denied ? 'Permiso de cámara denegado' : 'No se encontró una cámara óptica disponible',
          desc: denied
            ? 'Autoriza el acceso a la cámara en el navegador para abrir el visor óptico, o cambia el selector a «Lector óptico USB 2D del puesto».'
            : 'Conecta una cámara o cambia el selector superior a «Lector óptico USB 2D del puesto».',
        };
        renderView();
        return false;
      }
    }

    function syncPreviewCountdown() {
      if (ttlInterval) {
        window.clearInterval(ttlInterval);
        ttlInterval = null;
      }
      if (!state.activePreview) return;

      const updateTick = () => {
        if (disposed || !state.activePreview) return;
        const nowAdjusted = Date.now() + serverOffsetMs;
        const expiresMs = Date.parse(state.activePreview.expiresAt);
        const remSec = Math.ceil((expiresMs - nowAdjusted) / 1000);
        if (remSec <= 0) {
          // Si hay una confirmación en vuelo o pendiente de reintento seguro, preservar pendingConfirmKey
          if (busy || state.pendingConfirmKey) {
            q('ttlText').textContent = 'Verificando confirmación pendiente…';
            q('ttlBar').style.width = '0%';
            return;
          }
          window.clearInterval(ttlInterval);
          ttlInterval = null;
          state.activePreview = null;
          state.pendingConfirmKey = null;
          state.banner = {
            tone: 'warning',
            title: 'La ficha congelada de 30 segundos venció sin confirmarse',
            desc: 'No se guardó ningún ingreso. Presenta nuevamente el carnet del estudiante o repite la búsqueda manual.',
            actionLabel: 'Continuar lectura',
          };
          renderView();
          return;
        }
        const clamped = Math.min(30, Math.max(0, remSec));
        q('ttlText').textContent = `00:${String(clamped).padStart(2, '0')} para confirmar`;
        q('ttlBar').style.width = `${((clamped / 30) * 100).toFixed(1)}%`;
      };

      updateTick();
      ttlInterval = window.setInterval(updateTick, 500);
    }

    function startConfirmedAutoRelease() {
      if (autoReleaseInterval) window.clearInterval(autoReleaseInterval);
      let rem = 10;
      q('autoReleaseText').textContent = `El visor vuelve a quedar disponible automáticamente en ${rem} s.`;
      autoReleaseInterval = window.setInterval(() => {
        if (disposed || !state.confirmedCard) {
          window.clearInterval(autoReleaseInterval);
          autoReleaseInterval = null;
          return;
        }
        rem -= 1;
        if (rem <= 0) {
          window.clearInterval(autoReleaseInterval);
          autoReleaseInterval = null;
          state.confirmedCard = null;
          renderView();
          return;
        }
        q('autoReleaseText').textContent = `El visor vuelve a quedar disponible automáticamente en ${rem} s.`;
      }, 1000);
    }

    function renderPreviewPhoto(preview) {
      const box = q('previewPhotoBox');
      const hasPhoto = Boolean(preview.photoAvailable && isSafePreviewPhotoUrl(preview.student.photoUrl, schoolId));
      box.className = `identity-photo-box${hasPhoto ? ' has-photo' : ' is-missing'}`;
      box.replaceChildren();

      if (hasPhoto) {
        const img = doc.createElement('img');
        img.src = preview.student.photoUrl;
        img.alt = 'Fotografía privada de verificación';
        img.referrerPolicy = 'no-referrer';
        img.addEventListener('error', () => {
          box.className = 'identity-photo-box is-missing';
          box.innerHTML = `<svg class="identity-silhouette" viewBox="0 0 80 96" aria-hidden="true"><circle cx="40" cy="34" r="15" fill="currentColor" opacity=".24"/><path d="M15 84 C15 64 26 56 40 56 C54 56 65 64 65 84 Z" fill="currentColor" opacity=".2"/></svg><span class="photo-seal">Sin fotografía cargada</span>`;
        });
        const seal = doc.createElement('span');
        seal.className = 'photo-seal';
        seal.textContent = 'Foto privada verificada';
        box.append(img, seal);
      } else {
        box.innerHTML = `<svg class="identity-silhouette" viewBox="0 0 80 96" aria-hidden="true"><circle cx="40" cy="34" r="15" fill="currentColor" opacity=".24"/><path d="M15 84 C15 64 26 56 40 56 C54 56 65 64 65 84 Z" fill="currentColor" opacity=".2"/></svg><span class="photo-seal">Sin fotografía cargada</span>`;
      }
    }

    function renderLogTable() {
      const tbody = q('logTableBody');
      const shift = currentShift();
      const gd = state.entries.gateDay || (shift && shift.gateDay);

      if (!gd) {
        q('metricExpected').textContent = '—';
        q('metricOnTime').textContent = '—';
        q('metricLate').textContent = '—';
        q('metricMissingLabel').textContent = 'Pendientes / Sin ingreso';
        q('metricMissing').textContent = '—';
        q('metricQuality').textContent = 'Sin abrir';
        tbody.innerHTML = `<tr><td colspan="5"><div class="gate-empty" role="status"><h3>Jornada de puerta aún no iniciada</h3><p>Cuando se abra el turno actual se mostrarán aquí los estudiantes esperados, ingresos puntuales, tardanzas y casos sin ingreso.</p></div></td></tr>`;
        return;
      }

      const m = state.entries.metrics;
      const isClosed = gd.state === 'CLOSED';
      q('metricExpected').textContent = String(m.expected);
      q('metricOnTime').textContent = String(m.onTime);
      q('metricLate').textContent = String(m.late);
      q('metricMissingLabel').textContent = isClosed ? 'Sin ingreso (NO_ENTRY)' : 'Pendientes por llegar';
      q('metricMissing').textContent = String(m.noEntry);
      q('metricQuality').textContent =
        gd.qualityStatus === 'REQUIRES_REVIEW'
          ? 'Requiere revisión'
          : gd.qualityStatus === 'CONTINGENCY'
            ? 'Contingencia'
            : 'Normal';

      const sections = Array.from(new Set(state.entries.items.map((it) => it.sectionLabel).filter(Boolean))).sort();
      const secSel = q('logSectionFilter');
      const prevSec = state.entries.sectionFilter;
      secSel.innerHTML =
        `<option value="">Todas las secciones</option>` +
        sections.map((s) => `<option value="${escapeHtml(s)}">${escapeHtml(s)}</option>`).join('');
      secSel.value = sections.includes(prevSec) ? prevSec : '';

      const qTerm = state.entries.query.trim().toLowerCase();
      const filtered = state.entries.items.filter((item) => {
        if (state.entries.sectionFilter && item.sectionLabel !== state.entries.sectionFilter) return false;
        if (state.entries.statusFilter === 'ON_TIME' && !(item.status === 'ENTRY' && item.punctuality === 'ON_TIME')) return false;
        if (state.entries.statusFilter === 'LATE' && !(item.status === 'ENTRY' && item.punctuality === 'LATE')) return false;
        if (state.entries.statusFilter === 'NO_ENTRY' && item.status !== 'NO_ENTRY') return false;
        if (state.entries.statusFilter === 'EXEMPT' && item.status !== 'EXEMPT') return false;
        if (qTerm) {
          const hay = `${item.code || ''} ${item.displayName || ''}`.toLowerCase();
          if (!hay.includes(qTerm)) return false;
        }
        return true;
      });

      if (state.entries.loading) {
        tbody.innerHTML = `<tr><td colspan="5"><div class="gate-empty" role="status"><h3>Actualizando registros del turno…</h3></div></td></tr>`;
        return;
      }

      if (filtered.length === 0) {
        tbody.innerHTML = `<tr><td colspan="5"><div class="gate-empty" role="status"><h3>Sin coincidencias con el filtro seleccionado</h3><p>Prueba limpiando el texto de búsqueda o cambiando el estado en puerta.</p></div></td></tr>`;
        return;
      }

      const methodLabels = {
        QR: 'QR verificado',
        MANUAL: 'Manual con foto',
        EXCEPTIONAL: 'Excepción aprobada',
        CONTINGENCY: 'Planilla contingencia',
      };

      tbody.innerHTML = filtered
        .map((item) => {
          let badgeHtml;
          if (item.status === 'ENTRY') {
            badgeHtml =
              item.punctuality === 'LATE'
                ? '<span class="punctuality-badge is-late">Tardanza</span>'
                : '<span class="punctuality-badge is-ontime">Puntual</span>';
          } else if (item.status === 'EXEMPT') {
            badgeHtml = '<span class="day-state-pill">Exento</span>';
          } else {
            badgeHtml = isClosed
              ? '<span class="day-state-pill is-closed">Sin ingreso</span>'
              : '<span class="day-state-pill is-closing">Pendiente</span>';
          }
          const timeStr = item.arrivalTime ? formatLimaTime(item.arrivalTime) : '—';
          const methodStr = item.method ? methodLabels[item.method] || item.method : isClosed ? 'Cierre de turno' : 'En espera';
          return `<tr>
            <td><strong>${escapeHtml(item.displayName)}</strong><small>${escapeHtml(item.code)}</small></td>
            <td>${escapeHtml(item.sectionLabel)}</td>
            <td>${badgeHtml}</td>
            <td>${escapeHtml(timeStr)}</td>
            <td>${escapeHtml(methodStr)}</td>
          </tr>`;
        })
        .join('');
    }

    function renderView() {
      if (disposed) return;

      const netPill = q('netPill');
      netPill.classList.toggle('is-offline', state.offline);
      q('netLabel').textContent = state.offline ? 'Sin conexión · Contingencia en papel' : 'En línea';

      // Channels bar for ADMIN (DEC-20)
      const channelsBar = q('channelsBar');
      channelsBar.hidden = !state.isAdmin;
      if (state.isAdmin) {
        q('toggleGateChannel').checked = state.channels.gateEnabled;
        q('toggleClassChannel').checked = state.channels.classEnabled;
        q('toggleGateChannel').disabled = busy;
        q('toggleClassChannel').disabled = busy;
      }

      // Gate points & shifts selectors
      const ptSel = q('gatePointSelect');
      ptSel.innerHTML = state.gatePoints.length
        ? state.gatePoints
            .map((pt) => `<option value="${escapeHtml(pt.id)}">${escapeHtml(pt.name)} (${escapeHtml(pt.code)})</option>`)
            .join('')
        : '<option value="">Sin puntos de ingreso activos</option>';
      if (state.selectedPointId && state.gatePoints.some((p) => p.id === state.selectedPointId)) {
        ptSel.value = state.selectedPointId;
      }
      ptSel.disabled = busy || Boolean(state.activeContext) || !state.gatePoints.length;

      const shSel = q('gateShiftSelect');
      shSel.innerHTML = state.shifts.length
        ? state.shifts
            .map((sh) => `<option value="${escapeHtml(sh.id)}">${escapeHtml(sh.levelName)} · Turno ${escapeHtml(sh.name)}</option>`)
            .join('')
        : '<option value="">Sin turnos configurados</option>';
      if (state.selectedShiftId && state.shifts.some((s) => s.id === state.selectedShiftId)) {
        shSel.value = state.selectedShiftId;
      }
      shSel.disabled = busy || Boolean(state.activeContext);

      q('cameraDeviceSelect').value = state.cameraMode;
      q('cameraDeviceSelect').disabled = busy || Boolean(state.activeContext);

      const shift = currentShift();
      const gd = shift ? shift.gateDay : null;

      q('schoolDayText').textContent = state.schoolDay ? `Fecha escolar: ${state.schoolDay}` : 'Fecha del colegio';
      if (!shift) {
        q('scheduleWindowText').textContent = 'No hay turnos disponibles para esta fecha';
      } else if (!shift.isSchoolDay) {
        q('scheduleWindowText').textContent = shift.dayReason || 'Día no lectivo en calendario escolar';
      } else if (shift.schedule) {
        q('scheduleWindowText').textContent = `Apertura ${formatShortTime(shift.schedule.openTime)} · Tardanza desde ${formatShortTime(shift.schedule.lateFrom)} · Cierre ${formatShortTime(shift.schedule.closeTime)}`;
      } else {
        q('scheduleWindowText').textContent = 'Sin horario de puerta activo (puntualidad referencial)';
      }

      // Day pill
      const dayPill = q('dayStatePill');
      if (!state.channels.gateEnabled) {
        dayPill.textContent = 'Módulo de puerta desactivado';
        dayPill.className = 'day-state-pill is-closed';
      } else if (!shift) {
        dayPill.textContent = 'Sin turnos';
        dayPill.className = 'day-state-pill';
      } else if (!shift.isSchoolDay) {
        dayPill.textContent = 'Día no lectivo';
        dayPill.className = 'day-state-pill is-closed';
      } else if (!gd) {
        dayPill.textContent = 'Jornada por abrir';
        dayPill.className = 'day-state-pill';
      } else if (gd.state === 'OPEN') {
        dayPill.textContent = `Jornada abierta (${gd.entriesCount}/${gd.totalExpected})`;
        dayPill.className = 'day-state-pill is-open';
      } else {
        dayPill.textContent = 'Jornada cerrada';
        dayPill.className = 'day-state-pill is-closed';
      }

      // Station action buttons
      const canOperate = state.channels.gateEnabled && !state.offline && Boolean(shift && shift.isSchoolDay);
      const openDayBtn = q('openDayBtn');
      const closeDayBtn = q('closeDayBtn');
      const openManualBtn = q('openManualBtn');
      const toggleContextBtn = q('toggleContextBtn');

      openDayBtn.hidden = !(state.isAdmin && canOperate && !gd);
      openDayBtn.disabled = busy;

      closeDayBtn.hidden = !(canOperate && gd && gd.state === 'OPEN');
      closeDayBtn.disabled = busy;

      const contextOpen = Boolean(state.activeContext && state.activeContext.active);
      toggleContextBtn.disabled =
        busy ||
        !canOperate ||
        !gd ||
        gd.state !== 'OPEN' ||
        (!contextOpen && state.gatePoints.length === 0);
      q('toggleContextLabel').textContent = contextOpen ? 'Cerrar puesto' : 'Abrir puesto y cámara';

      openManualBtn.disabled =
        busy || !canOperate || !contextOpen || Boolean(state.activePreview) || Boolean(state.confirmedCard);

      // Banner
      const bannerEl = q('gateBanner');
      if (!state.channels.gateEnabled) {
        bannerEl.className = 'gate-banner is-neutral';
        q('gateBannerTitle').textContent = 'El control de ingreso en puerta está desactivado para este colegio';
        q('gateBannerDesc').textContent =
          'Según la configuración institucional vigente, el colegio opera sin registro en puerta. Los datos históricos se conservan intactos y la asistencia en aula funciona de manera independiente.';
        q('gateBannerAction').hidden = true;
        bannerEl.hidden = false;
      } else if (state.banner) {
        bannerEl.className = `gate-banner${state.banner.tone ? ` is-${state.banner.tone}` : ''}`;
        q('gateBannerTitle').textContent = state.banner.title;
        q('gateBannerDesc').textContent = state.banner.desc;
        const act = q('gateBannerAction');
        if (state.banner.actionLabel) {
          act.textContent = state.banner.actionLabel;
          act.hidden = false;
        } else {
          act.hidden = true;
        }
        bannerEl.hidden = false;
      } else {
        bannerEl.hidden = true;
      }

      // Tabs
      const isScanner = state.mode === 'scanner';
      q('tabScannerBtn').classList.toggle('is-active', isScanner);
      q('tabScannerBtn').setAttribute('aria-selected', String(isScanner));
      q('tabLogBtn').classList.toggle('is-active', !isScanner);
      q('tabLogBtn').setAttribute('aria-selected', String(!isScanner));
      q('panelScanner').hidden = !isScanner;
      q('panelLog').hidden = isScanner;

      // Optical chamber & verification desk
      const chamber = q('opticalChamber');
      const hwForm = q('hardwareForm');

      if (!state.channels.gateEnabled) {
        chamber.dataset.scannerState = 'standby';
        q('chamberStatusLabel').textContent = 'Módulo de puerta desactivado';
        q('overlayTitle').textContent = 'Control de puerta inactivo';
        q('overlayDesc').textContent = state.isAdmin
          ? 'Puedes volver a habilitar el módulo «Control de puerta» en la barra superior cuando el colegio lo requiera.'
          : 'La administración del colegio mantiene desactivado el registro en puerta.';
        hwForm.hidden = true;
      } else if (shift && !shift.isSchoolDay) {
        chamber.dataset.scannerState = 'standby';
        q('chamberStatusLabel').textContent = 'Fecha sin clases en calendario';
        q('overlayTitle').textContent = 'Hoy figura como día no lectivo en el calendario escolar';
        q('overlayDesc').textContent =
          'No se abren puestos de ingreso ni se generan faltas de ingreso en feriados o suspensiones.';
        hwForm.hidden = true;
      } else if (gd && gd.state === 'CLOSED') {
        chamber.dataset.scannerState = 'standby';
        q('chamberStatusLabel').textContent = 'Control ordinario finalizado';
        q('overlayTitle').textContent = 'La jornada ordinaria de puerta ya cerró';
        q('overlayDesc').textContent =
          'Los estudiantes esperados sin registro quedaron identificados como falta de ingreso. Las llegadas posteriores se tramitan como excepción.';
        hwForm.hidden = true;
      } else if (!gd) {
        chamber.dataset.scannerState = 'standby';
        q('chamberStatusLabel').textContent = 'Jornada pendiente de apertura';
        q('overlayTitle').textContent = state.isAdmin
          ? 'Abre primero la jornada del turno seleccionado'
          : 'Esperando apertura del turno por administración';
        q('overlayDesc').textContent = state.isAdmin
          ? 'Pulsa «Abrir jornada del turno» arriba para fijar el padrón esperado del día y habilitar los puestos.'
          : 'En cuanto administración inicie la jornada de este turno podrás abrir tu puesto de lectura.';
        hwForm.hidden = true;
      } else if (!contextOpen) {
        chamber.dataset.scannerState = 'standby';
        q('chamberStatusLabel').textContent = 'Puesto en espera de apertura';
        q('overlayTitle').textContent = 'Puesto listo para iniciar lectura';
        q('overlayDesc').textContent =
          'Confirma el punto de ingreso y pulsa «Abrir puesto y cámara» para comenzar el registro de llegadas.';
        hwForm.hidden = true;
      } else if (state.activePreview) {
        chamber.dataset.scannerState = 'locked';
        chamber.classList.remove('has-live-video');
        q('chamberStatusLabel').textContent = 'Lector en pausa · verificando identidad';
        q('overlayTitle').textContent = 'Lector bloqueado durante la verificación';
        q('overlayDesc').textContent =
          'Confirma o cancela la ficha congelada a la derecha antes de presentar el siguiente carnet.';
        hwForm.hidden = true;
      } else {
        chamber.dataset.scannerState = 'scanning';
        if (activeStream) chamber.classList.add('has-live-video');
        q('chamberStatusLabel').textContent =
          state.cameraMode === 'hardware'
            ? `Puesto activo en ${state.activeContext.gatePointName} · lector USB 2D listo`
            : `Visor óptico activo en ${state.activeContext.gatePointName} · esperando carnet QR`;
        q('overlayTitle').textContent = 'Lector óptico listo para recibir carnets QR';
        q('overlayDesc').textContent =
          state.cameraMode === 'hardware'
            ? 'Presenta el carnet ante el lector óptico 2D del puesto o utiliza «Sin carnet» para búsqueda verificada.'
            : 'Acerca el código QR del carnet frente al recuadro o utiliza el lector óptico conectado al puesto.';
        hwForm.hidden = false;
      }

      // Desk panels
      const hasPreview = Boolean(state.activePreview);
      const hasConfirmed = !hasPreview && Boolean(state.confirmedCard);
      q('deskIdle').hidden = hasPreview || hasConfirmed;
      q('deskPreview').hidden = !hasPreview;
      q('deskConfirmed').hidden = !hasConfirmed;

      if (hasPreview) {
        const pv = state.activePreview;
        renderPreviewPhoto(pv);
        const isLate = pv.suggestedPunctuality === 'LATE';
        const pBadge = q('previewPunctualityBadge');
        pBadge.textContent = isLate ? 'Tardanza' : pv.suggestedPunctuality === 'ON_TIME' ? 'Puntual' : 'Horario referencial';
        pBadge.className = `punctuality-badge ${isLate ? 'is-late' : 'is-ontime'}`;
        q('previewObservedTime').textContent = `Hora servidor: ${formatLimaTime(pv.observedAt)}`;
        q('previewStudentName').textContent = pv.student.displayName;
        q('previewStudentCode').textContent = pv.student.code;
        q('previewStudentSection').textContent = pv.student.sectionLabel;

        const alertBox = q('previewAlert');
        if (!pv.photoAvailable) {
          q('previewAlertTitle').textContent = 'Estudiante sin fotografía privada registrada';
          q('previewAlertDesc').textContent =
            'Verifica presencialmente su identidad con documento o personal responsable antes de confirmar.';
          alertBox.hidden = false;
        } else if (isLate) {
          q('previewAlertTitle').textContent = 'Llegada posterior a la hora límite de puntualidad';
          q('previewAlertDesc').textContent =
            'El servidor clasificará el ingreso como Tardanza según el horario vigente del turno.';
          alertBox.hidden = false;
        } else {
          alertBox.hidden = true;
        }

        q('confirmArrivalBtn').disabled = busy;
        q('cancelPreviewBtn').disabled = busy;
      } else if (hasConfirmed) {
        const cf = state.confirmedCard;
        q('confirmedMeta').textContent = `Hora confirmada por servidor: ${formatLimaTime(cf.recordedAt)}`;
        q('confirmedStudent').textContent = `${cf.displayName} (${cf.code})`;
        q('confirmedSection').textContent = cf.sectionLabel;
        q('confirmedPunctuality').textContent = cf.punctuality === 'LATE' ? 'Tardanza' : 'Puntual';
      } else {
        q('recentCountBadge').textContent = `${state.recentArrivals.length} en sesión`;
        q('recentList').innerHTML = state.recentArrivals.length
          ? state.recentArrivals
              .slice(0, 5)
              .map(
                (r) => `<li class="recent-item">
                  <div><strong>${escapeHtml(r.code)}</strong> · ${escapeHtml(r.sectionLabel)}</div>
                  <span>${escapeHtml(r.punctuality === 'LATE' ? 'Tardanza' : 'Puntual')} · ${escapeHtml(formatLimaTime(r.recordedAt))}</span>
                </li>`
              )
              .join('')
          : '<li class="recent-empty">Aún no se han confirmado ingresos en esta sesión de puesto.</li>';
      }

      q('openExceptionBtn').disabled = busy || !gd;
      renderLogTable();
    }

    async function loadConsoleState() {
      try {
        const data = await apiRequest(`/context?schoolId=${encodeURIComponent(schoolId)}`);
        if (disposed) return;
        state.loaded = true;
        state.schoolDay = data.schoolDay || '';
        if (data.serverNow) {
          const parsedNow = Date.parse(data.serverNow);
          if (Number.isFinite(parsedNow)) serverOffsetMs = parsedNow - Date.now();
        }
        state.isAdmin = Boolean(data.isAdmin);
        if (data.channels) {
          state.channels = {
            gateEnabled: data.channels.gateEnabled !== false,
            classEnabled: data.channels.classEnabled !== false,
            version: Number(data.channels.version || 1),
          };
          if (onChannelsUpdated) onChannelsUpdated(state.channels);
        }
        state.gatePoints = Array.isArray(data.gatePoints) ? data.gatePoints : [];
        state.shifts = Array.isArray(data.shifts) ? data.shifts : [];
        state.activeContext = data.activeContext || null;
        state.activePreview = data.activePreview || null;

        if (state.activeContext) {
          state.selectedPointId = state.activeContext.gatePointId || state.selectedPointId;
          const matchingShift = state.shifts.find(
            (sh) => sh.gateDay && sh.gateDay.id === state.activeContext.gateDayId
          );
          if (matchingShift) state.selectedShiftId = matchingShift.id;
        }
        if (!state.selectedPointId && state.gatePoints[0]) {
          state.selectedPointId = state.gatePoints[0].id;
        }
        if (!state.selectedShiftId && state.shifts[0]) {
          state.selectedShiftId = state.shifts[0].id;
        }

        if (state.activePreview) {
          syncPreviewCountdown();
        }
        renderView();
        if (state.mode === 'log') {
          await loadEntriesForCurrentShift();
        }
      } catch (err) {
        if (err && err.aborted) return;
        if (err && err.status === 403 && !state.loaded) {
          if (onAccessFailure) onAccessFailure('forbidden');
          return;
        }
        state.banner = {
          title: state.offline ? 'Sin conexión con el servidor institucional' : 'No pudimos cargar la consola de puerta',
          desc: err.message || 'Verifica tu conexión e inténtalo nuevamente.',
          actionLabel: 'Reintentar',
          retryLoad: true,
        };
        renderView();
      }
    }

    async function loadEntriesForCurrentShift() {
      const shift = currentShift();
      const gd = shift && shift.gateDay;
      if (!gd) {
        state.entries.gateDay = null;
        state.entries.items = [];
        renderView();
        return;
      }
      state.entries.loading = true;
      renderLogTable();
      try {
        const res = await apiRequest(
          `/entries?schoolId=${encodeURIComponent(schoolId)}&gateDayId=${encodeURIComponent(gd.id)}`
        );
        if (disposed) return;
        state.entries.loading = false;
        state.entries.loadedGateDayId = gd.id;
        state.entries.gateDay = res.gateDay;
        state.entries.metrics = res.metrics || state.entries.metrics;
        state.entries.items = Array.isArray(res.items) ? res.items : [];
        renderView();
      } catch (err) {
        if (err && err.aborted) return;
        state.entries.loading = false;
        state.banner = {
          tone: 'warning',
          title: 'No pudimos actualizar la lista de ingresos del turno',
          desc: err.message,
        };
        renderView();
      }
    }

    async function submitQrToken(rawToken) {
      if (busy || !state.activeContext || state.activePreview) return;
      busy = true;
      state.banner = null;
      state.confirmedCard = null;
      renderView();
      try {
        const preview = await apiRequest(`/qr-previews?schoolId=${encodeURIComponent(schoolId)}`, {
          method: 'POST',
          body: {
            scanContextId: state.activeContext.id,
            token: rawToken,
          },
        });
        if (disposed) return;
        state.activePreview = preview;
        state.pendingConfirmKey = null;
        syncPreviewCountdown();
      } catch (err) {
        if (err && err.aborted) return;
        const code = err.code || '';
        const titles = {
          QR_REVOKED: 'Carnet QR revocado o reemplazado',
          QR_INVALID: 'Credencial QR no activa',
          WRONG_SHIFT: 'El estudiante pertenece a otro turno escolar',
          ALREADY_REGISTERED: 'Este estudiante ya cuenta con ingreso confirmado hoy',
          PENDING_SCAN_PREVIEW: 'Ya existe una ficha congelada pendiente de confirmación',
          SESSION_CLOSED: 'La jornada de puerta ya fue cerrada',
        };
        state.banner = {
          tone: code === 'ALREADY_REGISTERED' ? 'neutral' : 'warning',
          title: titles[code] || 'Lectura rechazada por el servidor',
          desc: err.message,
          actionLabel: 'Continuar escaneando',
        };
      } finally {
        busy = false;
        renderView();
      }
    }

    async function handleConfirmArrival() {
      if (busy || !state.activePreview) return;
      busy = true;
      state.banner = null;
      const pv = state.activePreview;
      const idemKey = state.pendingConfirmKey || newUuid();
      state.pendingConfirmKey = idemKey;
      renderView();
      try {
        const confirmed = await apiRequest(
          `/previews/${encodeURIComponent(pv.id)}/confirm?schoolId=${encodeURIComponent(schoolId)}`,
          {
            method: 'POST',
            idempotencyKey: idemKey,
            body: {},
          }
        );
        if (disposed) return;
        if (ttlInterval) {
          window.clearInterval(ttlInterval);
          ttlInterval = null;
        }
        state.activePreview = null;
        state.pendingConfirmKey = null;
        const card = {
          id: confirmed.id,
          code: pv.student.code,
          displayName: pv.student.displayName,
          sectionLabel: pv.student.sectionLabel,
          punctuality: confirmed.punctuality || pv.suggestedPunctuality || 'ON_TIME',
          recordedAt: confirmed.effectiveArrivalAt || confirmed.recordedAt || new Date().toISOString(),
        };
        state.confirmedCard = card;
        state.recentArrivals.unshift(card);

        const shift = currentShift();
        if (shift && shift.gateDay) {
          shift.gateDay.entriesCount = Number(shift.gateDay.entriesCount || 0) + 1;
        }
        renderView();
        startConfirmedAutoRelease();
      } catch (err) {
        if (err && err.aborted) return;
        if (err.kind === 'network' || err.retryable) {
          state.banner = {
            tone: 'warning',
            title: 'Respuesta interrumpida al confirmar el ingreso',
            desc: 'Conservamos la clave de idempotencia para verificar o completar el registro sin duplicarlo.',
            actionLabel: 'Reintentar confirmación segura',
            retryConfirm: true,
          };
        } else {
          state.pendingConfirmKey = null;
          if (err.code === 'PREVIEW_EXPIRED' || err.status === 410) {
            state.activePreview = null;
          }
          state.banner = {
            tone: 'warning',
            title: 'No se pudo confirmar la llegada',
            desc: err.message,
          };
        }
      } finally {
        busy = false;
        renderView();
      }
    }

    async function handleCancelPreview() {
      if (busy || !state.activePreview) return;
      busy = true;
      const pvId = state.activePreview.id;
      renderView();
      try {
        await apiRequest(
          `/previews/${encodeURIComponent(pvId)}/cancel?schoolId=${encodeURIComponent(schoolId)}`,
          { method: 'POST', body: {} }
        );
      } catch {
        /* even if already expired on server, release locally */
      } finally {
        if (!disposed) {
          if (ttlInterval) {
            window.clearInterval(ttlInterval);
            ttlInterval = null;
          }
          state.activePreview = null;
          state.pendingConfirmKey = null;
          busy = false;
          renderView();
        }
      }
    }

    // Wire UI Events
    q('gatePointSelect').addEventListener('change', (e) => {
      state.selectedPointId = e.target.value;
      renderView();
    });

    q('gateShiftSelect').addEventListener('change', async (e) => {
      state.selectedShiftId = e.target.value;
      state.banner = null;
      renderView();
      if (state.mode === 'log') {
        await loadEntriesForCurrentShift();
      }
    });

    q('cameraDeviceSelect').addEventListener('change', (e) => {
      state.cameraMode = e.target.value;
      renderView();
    });

    q('tabScannerBtn').addEventListener('click', () => {
      state.mode = 'scanner';
      renderView();
    });

    q('tabLogBtn').addEventListener('click', async () => {
      state.mode = 'log';
      renderView();
      await loadEntriesForCurrentShift();
    });

    q('openDayBtn').addEventListener('click', async () => {
      const shift = currentShift();
      if (busy || !shift) return;
      busy = true;
      state.banner = null;
      renderView();
      try {
        await apiRequest(`/days?schoolId=${encodeURIComponent(schoolId)}`, {
          method: 'POST',
          body: { shiftId: shift.id, schoolDay: state.schoolDay || undefined },
        });
        state.banner = {
          tone: 'success',
          title: `Jornada abierta para ${shift.levelName} · Turno ${shift.name}`,
          desc: 'El padrón esperado quedó fijado. Ya puedes abrir el puesto de ingreso y la cámara.',
        };
        await loadConsoleState();
      } catch (err) {
        if (!err.aborted) {
          state.banner = { tone: 'warning', title: 'No se pudo abrir la jornada del turno', desc: err.message };
        }
      } finally {
        busy = false;
        renderView();
      }
    });

    q('closeDayBtn').addEventListener('click', () => {
      const shift = currentShift();
      if (busy || !shift || !shift.gateDay) return;
      const gd = shift.gateDay;
      const pendingCount = Math.max(0, gd.totalExpected - gd.entriesCount - gd.totalExempt);
      q('closeDaySummaryText').textContent =
        `Se cerrará el turno ${shift.name} (${gd.entriesCount} ingresos confirmados de ${gd.totalExpected} esperados; ${pendingCount} quedarán como falta de ingreso en puerta sin generar ausencias en aula).`;
      const dlg = q('closeDayDialog');
      dlg.returnValue = '';
      dlg.showModal();
    });

    q('closeDayDialog').addEventListener('close', async () => {
      const dlg = q('closeDayDialog');
      if (dlg.returnValue !== 'confirm') return;
      const shift = currentShift();
      if (busy || !shift || !shift.gateDay) return;
      busy = true;
      renderView();
      try {
        stopCamera();
        await apiRequest(
          `/days/${encodeURIComponent(shift.gateDay.id)}/close?schoolId=${encodeURIComponent(schoolId)}`,
          { method: 'POST', body: {} }
        );
        state.activeContext = null;
        state.activePreview = null;
        state.confirmedCard = null;
        state.mode = 'log';
        state.banner = {
          tone: 'neutral',
          title: 'Jornada de puerta cerrada correctamente',
          desc: 'Los puestos activos finalizaron. Las llegadas posteriores pueden registrarse como excepción sujeta a decisión administrativa.',
        };
        await loadConsoleState();
      } catch (err) {
        if (!err.aborted) {
          state.banner = { tone: 'warning', title: 'No se pudo cerrar la jornada', desc: err.message };
        }
      } finally {
        busy = false;
        renderView();
      }
    });

    q('toggleContextBtn').addEventListener('click', async () => {
      if (busy) return;
      if (state.activeContext && state.activeContext.active) {
        busy = true;
        renderView();
        try {
          stopCamera();
          await apiRequest(
            `/scan-contexts/${encodeURIComponent(state.activeContext.id)}/end?schoolId=${encodeURIComponent(schoolId)}`,
            { method: 'POST', body: {} }
          );
          state.activeContext = null;
          state.activePreview = null;
          state.confirmedCard = null;
          state.banner = null;
        } catch (err) {
          if (!err.aborted) {
            state.banner = { tone: 'warning', title: 'No se pudo cerrar el puesto', desc: err.message };
          }
        } finally {
          busy = false;
          renderView();
        }
        return;
      }

      const shift = currentShift();
      if (!shift || !shift.gateDay || !state.selectedPointId) return;

      busy = true;
      state.banner = null;
      renderView();
      try {
        const cameraReady = await ensureCameraIfNeeded();
        if (!cameraReady) return;

        const ctx = await apiRequest(`/scan-contexts?schoolId=${encodeURIComponent(schoolId)}`, {
          method: 'POST',
          body: {
            gatePointId: state.selectedPointId,
            gateDayId: shift.gateDay.id,
            cameraGranted: true,
            deviceInfo: {
              inputMode: state.cameraMode === 'hardware' ? 'HARDWARE_SCANNER' : 'CAMERA',
              hasCamera: state.cameraMode !== 'hardware',
            },
          },
        });
        state.activeContext = ctx;
        startScanLoop();
      } catch (err) {
        stopCamera();
        if (!err.aborted) {
          state.banner = { tone: 'warning', title: 'No se pudo abrir el puesto de lectura', desc: err.message };
        }
      } finally {
        busy = false;
        renderView();
      }
    });

    q('hardwareForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const input = q('hardwareInput');
      const raw = input.value.trim();
      input.value = '';
      if (!raw) return;
      await submitQrToken(raw);
    });

    q('confirmArrivalBtn').addEventListener('click', handleConfirmArrival);
    q('cancelPreviewBtn').addEventListener('click', handleCancelPreview);
    q('nextStudentBtn').addEventListener('click', () => {
      if (autoReleaseInterval) {
        window.clearInterval(autoReleaseInterval);
        autoReleaseInterval = null;
      }
      state.confirmedCard = null;
      renderView();
    });

    q('gateBannerAction').addEventListener('click', async () => {
      const b = state.banner;
      state.banner = null;
      renderView();
      if (b && b.retryLoad) {
        await loadConsoleState();
      } else if (b && b.retryConfirm) {
        await handleConfirmArrival();
      }
    });

    // Independent Institutional Channel Toggles (DEC-20)
    async function handleChannelToggle(changedField, nextChecked) {
      if (busy || !state.isAdmin) return;
      const nextGate = changedField === 'gate' ? nextChecked : state.channels.gateEnabled;
      const nextClass = changedField === 'class' ? nextChecked : state.channels.classEnabled;
      if (!nextGate && !nextClass) {
        state.banner = {
          tone: 'warning',
          title: 'Al menos un módulo debe permanecer activo',
          desc: 'La institución debe mantener habilitado el control de puerta, el control de aula o ambos.',
        };
        renderView();
        return;
      }
      busy = true;
      renderView();
      try {
        if (!nextGate) stopCamera();
        const updated = await apiRequest(`/channels?schoolId=${encodeURIComponent(schoolId)}`, {
          method: 'POST',
          body: {
            gateEnabled: nextGate,
            classEnabled: nextClass,
            expectedVersion: state.channels.version,
          },
        });
        state.channels = {
          gateEnabled: updated.gateEnabled !== false,
          classEnabled: updated.classEnabled !== false,
          version: Number(updated.version || state.channels.version + 1),
        };
        if (onChannelsUpdated) onChannelsUpdated(state.channels);
        await loadConsoleState();
      } catch (err) {
        if (!err.aborted) {
          state.banner = {
            tone: 'warning',
            title: 'No se pudo actualizar la configuración de módulos',
            desc: err.message,
          };
        }
      } finally {
        busy = false;
        renderView();
      }
    }

    q('toggleGateChannel').addEventListener('change', (e) => handleChannelToggle('gate', e.target.checked));
    q('toggleClassChannel').addEventListener('change', (e) => handleChannelToggle('class', e.target.checked));

    // Manual lookup modal
    async function runManualSearch() {
      if (!state.activeContext) return;
      const term = q('manualQueryInput').value.trim();
      const errEl = q('manualError');
      errEl.hidden = true;
      try {
        const res = await apiRequest(
          `/students-search?schoolId=${encodeURIComponent(schoolId)}&scanContextId=${encodeURIComponent(state.activeContext.id)}&q=${encodeURIComponent(term)}&limit=25`
        );
        state.manualCandidates = Array.isArray(res.items) ? res.items : [];
        const listEl = q('manualResultsList');
        if (state.manualCandidates.length === 0) {
          listEl.innerHTML = `<li class="manual-result-item"><span>No se encontraron estudiantes en el turno actual.</span></li>`;
        } else {
          listEl.innerHTML = state.manualCandidates
            .map(
              (c, idx) => `<li class="manual-result-item">
                <label>
                  <input type="radio" name="gateManualStudent" value="${escapeHtml(c.studentId)}" ${c.hasEntry ? 'disabled' : idx === 0 ? 'checked' : ''}>
                  <span><strong>${escapeHtml(c.displayName)}</strong> · ${escapeHtml(c.code)} (${escapeHtml(c.sectionLabel)})</span>
                </label>
                ${c.hasEntry ? '<span class="day-state-pill is-open">Ya ingresó</span>' : ''}
              </li>`
            )
            .join('');
        }
        listEl.hidden = false;
      } catch (err) {
        errEl.textContent = err.message;
        errEl.hidden = false;
      }
    }

    q('openManualBtn').addEventListener('click', async () => {
      if (!state.activeContext || busy) return;
      q('manualQueryInput').value = '';
      q('manualNotesInput').value = '';
      q('manualIdentityCheck').checked = false;
      q('manualError').hidden = true;
      q('manualResultsList').hidden = true;
      state.manualCandidates = [];
      const dlg = q('manualDialog');
      dlg.returnValue = '';
      dlg.showModal();
      await runManualSearch();
    });

    q('manualSearchBtn').addEventListener('click', runManualSearch);
    q('manualQueryInput').addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        runManualSearch();
      }
    });

    q('manualForm').addEventListener('submit', async (e) => {
      if (e.submitter && e.submitter.value !== 'confirm') return;
      e.preventDefault();
      if (busy) return;
      const errEl = q('manualError');
      const selectedRadio = root.querySelector('input[name="gateManualStudent"]:checked');
      if (!selectedRadio) {
        errEl.textContent = 'Selecciona un estudiante disponible del padrón del turno.';
        errEl.hidden = false;
        return;
      }
      if (!q('manualIdentityCheck').checked) {
        errEl.textContent = 'Debes confirmar que verificaste presencialmente la identidad del estudiante.';
        errEl.hidden = false;
        return;
      }
      const baseReason = q('manualReasonSelect').value;
      const extraNotes = q('manualNotesInput').value.trim();
      const fullReason = extraNotes ? `${baseReason}: ${extraNotes}` : baseReason;

      busy = true;
      const submitBtn = q('manualSubmitBtn');
      if (submitBtn) submitBtn.disabled = true;
      errEl.hidden = true;
      try {
        const preview = await apiRequest(`/manual-previews?schoolId=${encodeURIComponent(schoolId)}`, {
          method: 'POST',
          body: {
            scanContextId: state.activeContext.id,
            studentId: selectedRadio.value,
            identityVerified: true,
            reason: fullReason,
          },
        });
        q('manualDialog').close('confirm');
        state.mode = 'scanner';
        state.activePreview = preview;
        state.pendingConfirmKey = null;
        syncPreviewCountdown();
      } catch (err) {
        errEl.textContent = err.message;
        errEl.hidden = false;
      } finally {
        busy = false;
        if (submitBtn) submitBtn.disabled = false;
        renderView();
      }
    });

    // Exception modal
    q('openExceptionBtn').addEventListener('click', () => {
      const shift = currentShift();
      if (!shift || !shift.gateDay || busy) return;
      q('excStudentCode').value = '';
      q('excDeclaredTime').value = '';
      q('excReason').value = '';
      q('excError').hidden = true;
      const dlg = q('exceptionDialog');
      dlg.returnValue = '';
      dlg.showModal();
    });

    q('exceptionForm').addEventListener('submit', async (e) => {
      if (e.submitter && e.submitter.value !== 'confirm') return;
      e.preventDefault();
      if (busy) return;
      const shift = currentShift();
      if (!shift || !shift.gateDay) return;
      const studentCode = q('excStudentCode').value.trim();
      const declaredTime = q('excDeclaredTime').value.trim();
      const reason = q('excReason').value.trim();
      const errEl = q('excError');

      if (!studentCode || !declaredTime) {
        errEl.textContent = 'Completa el código del estudiante y la hora declarada.';
        errEl.hidden = false;
        return;
      }
      if (reason.length < 10) {
        errEl.textContent = 'Documenta un motivo auditable de al menos 10 caracteres.';
        errEl.hidden = false;
        return;
      }

      busy = true;
      const confirmBtn = e.submitter;
      if (confirmBtn) confirmBtn.disabled = true;
      errEl.hidden = true;
      try {
        await apiRequest(`/exceptions?schoolId=${encodeURIComponent(schoolId)}`, {
          method: 'POST',
          body: {
            gateDayId: shift.gateDay.id,
            studentCode,
            declaredTime,
            reason,
          },
        });
        q('exceptionDialog').close('confirm');
        state.banner = {
          tone: 'success',
          title: 'Solicitud de excepción registrada para decisión administrativa',
          desc: `Se envió la solicitud de llegada extemporánea (${studentCode.toUpperCase()} · ${declaredTime}) sin alterar la asistencia en aula.`,
        };
      } catch (err) {
        errEl.textContent = err.message;
        errEl.hidden = false;
      } finally {
        busy = false;
        if (confirmBtn) confirmBtn.disabled = false;
        renderView();
      }
    });

    // Log filters
    q('logFiltersForm').addEventListener('submit', (e) => {
      e.preventDefault();
      state.entries.sectionFilter = q('logSectionFilter').value;
      state.entries.statusFilter = q('logStatusFilter').value;
      state.entries.query = q('logQueryInput').value;
      renderLogTable();
    });
    q('logSectionFilter').addEventListener('change', (e) => {
      state.entries.sectionFilter = e.target.value;
      renderLogTable();
    });
    q('logStatusFilter').addEventListener('change', (e) => {
      state.entries.statusFilter = e.target.value;
      renderLogTable();
    });

    const onOnline = () => {
      state.offline = false;
      renderView();
    };
    const onOffline = () => {
      state.offline = true;
      renderView();
    };
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);

    loadConsoleState();

    return {
      reload: loadConsoleState,
      dispose() {
        disposed = true;
        abortCtrl.abort();
        stopTimers();
        stopCamera();
        window.removeEventListener('online', onOnline);
        window.removeEventListener('offline', onOffline);
      },
    };
  }

  return { mount };
})();
