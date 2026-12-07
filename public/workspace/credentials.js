/* ST-11 · Carnets y credenciales QR (Revisión 02 aprobada) conectado a /api/v1/credentials/* */
var SchoolCredentials = (function () {
  'use strict';

  const escapeHtml = (value) =>
    String(value == null ? '' : value).replace(/[&<>"']/g, (ch) => ({
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;',
    }[ch]));

  const isObject = (value) => value && typeof value === 'object' && !Array.isArray(value);
  const failure = (state, message, code) => Object.assign(new Error(message || state), { state, code: code || '' });

  function newUuid() {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return crypto.randomUUID();
    }
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
      const r = (Math.random() * 16) | 0;
      return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
    });
  }

  function isSafePhotoUrl(url) {
    if (typeof url !== 'string' || !url) return false;
    try {
      const parsed = new URL(url, window.location.origin);
      return parsed.origin === window.location.origin && parsed.pathname.startsWith('/api/v1/students/');
    } catch {
      return false;
    }
  }

  function formatDateTime(iso) {
    if (!iso) return '—';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '—';
    try {
      return new Intl.DateTimeFormat('es-PE', {
        dateStyle: 'medium',
        timeStyle: 'short',
      }).format(d);
    } catch {
      return d.toISOString().slice(0, 16).replace('T', ' ');
    }
  }

  const icon = (name) => `<svg class="icon" viewBox="0 0 24 24" aria-hidden="true">${{
    layers: '<path d="m12 3 9 4.5-9 4.5-9-4.5zM3 12l9 4.5 9-4.5M3 16.5 12 21l9-4.5"/>',
    search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/>',
    card: '<rect x="3" y="5" width="18" height="14" rx="2"/><circle cx="9" cy="11" r="2"/><path d="M6.5 16a3 3 0 0 1 5 0M15 9h3M15 12h3M15 15h2"/>',
    expand: '<path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7"/>',
    close: '<path d="m18 6-12 12M6 6l12 12"/>',
    download: '<path d="M12 4v12m-5-5 5 5 5-5M4 18v1a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-1"/>',
    refresh: '<path d="M20 11a8 8 0 0 0-14.5-4.6L3 9m0-5v5h5M4 13a8 8 0 0 0 14.5 4.6L21 15m0 5v-5h-5"/>',
    ban: '<circle cx="12" cy="12" r="9"/><path d="m5.6 5.6 12.8 12.8"/>',
    alert: '<circle cx="12" cy="12" r="9"/><path d="M12 8v5M12 16.5h.01"/>',
    shield: '<path d="m12 3 7 3v6c0 4.5-3 7.5-7 9-4-1.5-7-4.5-7-9V6z"/><path d="m9.5 12.2 1.8 1.8 3.6-4"/>',
  }[name] || ''}</svg>`;

  function buildCrestSvg() {
    return `<svg class="pvc-crest" viewBox="0 0 80 80" aria-hidden="true">
      <circle cx="40" cy="40" r="36" fill="#fef3c7" stroke="#e5a95c" stroke-width="3.5"/>
      <path d="M40 7 A33 33 0 0 0 40 73 Z" fill="#132245"/>
      <path d="M40 7 A33 33 0 0 1 40 73 Z" fill="#881337"/>
      <rect x="9" y="31" width="62" height="18" rx="3" fill="#fffaf4"/>
      <text x="40" y="43.5" text-anchor="middle" font-family="Georgia, serif" font-size="13.5" font-weight="700" fill="#132245">MPB</text>
    </svg>`;
  }

  function buildGuillocheSvg() {
    return `<svg class="pvc-guilloche" viewBox="0 0 640 404" preserveAspectRatio="none" aria-hidden="true">
      <g fill="none" stroke="rgba(122,36,58,0.065)" stroke-width="1.2">
        <path d="M0 240 Q160 175 320 240 T640 240"/>
        <path d="M0 258 Q160 193 320 258 T640 258"/>
        <path d="M0 276 Q160 211 320 276 T640 276"/>
        <path d="M0 294 Q160 229 320 294 T640 294"/>
        <path d="M0 312 Q160 247 320 312 T640 312"/>
        <path d="M0 330 Q160 265 320 330 T640 330"/>
        <path d="M0 348 Q160 283 320 348 T640 348"/>
      </g>
    </svg>`;
  }

  function buildQrSvg(isRevoked) {
    const fill = isRevoked ? '#9b7b80' : '#1b1524';
    const cornerStroke = isRevoked ? '#dc2626' : '#10b981';
    const cells = [];
    for (let r = 0; r < 7; r++) {
      for (let c = 0; c < 7; c++) {
        if ((r * 5 + c * 3 + r) % 2 === 0) {
          cells.push(`<rect x="${34 + c * 5.2}" y="${34 + r * 5.2}" width="3.8" height="3.8" rx="0.6" fill="${fill}"/>`);
        }
      }
    }
    return `
      <svg class="pvc-qr-corners" viewBox="0 0 100 100" aria-hidden="true">
        <g fill="none" stroke="${cornerStroke}" stroke-width="3.2" stroke-linecap="round">
          <path d="M4 18 V4 H18"/>
          <path d="M82 4 H96 V18"/>
          <path d="M4 82 V96 H18"/>
          <path d="M82 96 H96 V82"/>
        </g>
      </svg>
      <svg class="pvc-qr-svg" viewBox="0 0 100 100" aria-hidden="true">
        <rect x="6" y="6" width="24" height="24" rx="2.5" fill="none" stroke="${fill}" stroke-width="5"/>
        <rect x="13" y="13" width="10" height="10" rx="1" fill="${fill}"/>
        <rect x="70" y="6" width="24" height="24" rx="2.5" fill="none" stroke="${fill}" stroke-width="5"/>
        <rect x="77" y="13" width="10" height="10" rx="1" fill="${fill}"/>
        <rect x="6" y="70" width="24" height="24" rx="2.5" fill="none" stroke="${fill}" stroke-width="5"/>
        <rect x="13" y="77" width="10" height="10" rx="1" fill="${fill}"/>
        <rect x="72" y="72" width="16" height="16" rx="1.8" fill="none" stroke="${fill}" stroke-width="4"/>
        <rect x="77.5" y="77.5" width="5" height="5" fill="${fill}"/>
        ${cells.join('')}
      </svg>`;
  }

  function buildPhotoBlock(hasPhoto, photoUrl) {
    if (hasPhoto && isSafePhotoUrl(photoUrl)) {
      return `<img src="${escapeHtml(photoUrl)}" alt="Fotografía institucional del estudiante" referrerpolicy="no-referrer">`;
    }
    if (!hasPhoto) {
      return `<svg class="pvc-photo-silhouette" viewBox="0 0 64 64" aria-hidden="true">
          <circle cx="32" cy="24" r="11" fill="none" stroke="currentColor" stroke-width="2.5" stroke-dasharray="4 3"/>
          <path d="M14 54 C14 42 22 37 32 37 C42 37 50 42 50 54" fill="none" stroke="currentColor" stroke-width="2.5" stroke-dasharray="4 3"/>
        </svg>
        <span class="pvc-photo-caption">Sin foto</span>`;
    }
    return `<svg class="pvc-photo-silhouette" viewBox="0 0 64 64" aria-hidden="true">
        <circle cx="32" cy="23" r="11" fill="rgba(122,36,58,0.28)"/>
        <path d="M13 55 C13 42 21 36 32 36 C43 36 51 42 51 55 Z" fill="rgba(122,36,58,0.24)"/>
        <path d="M27 36 L32 42 L37 36" fill="none" stroke="#fff" stroke-width="2.4" stroke-linecap="round"/>
      </svg>
      <span class="pvc-photo-caption">Foto verificada</span>`;
  }

  function renderPvcCardHtml(cfg) {
    const stateCls =
      cfg.status === 'ACTIVE'
        ? 'is-active'
        : cfg.status === 'PENDING'
          ? 'is-pending'
          : cfg.status === 'REVOKED'
            ? 'is-revoked'
            : 'is-none';

    const chipLabel =
      cfg.status === 'ACTIVE'
        ? '● ACTIVA'
        : cfg.status === 'PENDING'
          ? '◐ PENDIENTE'
          : cfg.status === 'REVOKED'
            ? '✕ REVOCADA'
            : '○ SIN EMITIR';

    const qrCaption =
      cfg.status === 'ACTIVE'
        ? `QR ACTIVO · ${cfg.version || 'v1'}`
        : cfg.status === 'PENDING'
          ? 'GENERANDO PDF…'
          : cfg.status === 'REVOKED'
            ? 'QR ANULADO'
            : 'QR PENDIENTE';

    const schoolTitle = cfg.schoolName || 'I.E.P. María Parado de Bellido';

    return `<article class="pvc-card ${stateCls}" aria-label="Vista previa del carnet institucional">
      ${buildGuillocheSvg()}
      <div class="pvc-glare" aria-hidden="true"></div>
      <div class="pvc-revoked-stamp" aria-hidden="true"><span>REVOCADO</span></div>

      <header class="pvc-header">
        ${buildCrestSvg()}
        <div class="pvc-brand">
          <span class="pvc-kicker">Institución Educativa Pública</span>
          <strong class="pvc-school">${escapeHtml(schoolTitle)}</strong>
          <span class="pvc-doc-type">CARNET ESTUDIANTIL OFICIAL · ${escapeHtml(cfg.year || '2026')}</span>
        </div>
        <span class="pvc-shift-pill">${escapeHtml(cfg.shiftBadge || 'PADRÓN VIGENTE')}</span>
      </header>

      <div class="pvc-body">
        <div class="pvc-photo-col">
          <div class="pvc-photo-frame ${cfg.hasPhoto ? '' : 'is-missing'}">
            ${buildPhotoBlock(cfg.hasPhoto, cfg.photoUrl)}
          </div>
          <span class="pvc-status-chip ${stateCls}">${escapeHtml(chipLabel)}</span>
        </div>

        <div class="pvc-identity-col">
          <div>
            <span class="pvc-field-label">Estudiante</span>
            <h3 class="pvc-student-name">${escapeHtml(cfg.label)}</h3>
          </div>
          <span class="pvc-group-line">${escapeHtml(cfg.group)}</span>
          <div class="pvc-divider"></div>
          <div class="pvc-meta-grid">
            <div>
              <span class="pvc-field-label">Código</span>
              <span class="pvc-meta-val">${escapeHtml(cfg.code)}</span>
            </div>
            <div>
              <span class="pvc-field-label">Versión</span>
              <span class="pvc-meta-val">${escapeHtml(cfg.version || '—')}</span>
            </div>
          </div>
          <div class="pvc-dual-box">
            <div class="pvc-dual-item"><span class="pvc-dual-dot">✓</span><span>Control de ingreso en puerta</span></div>
            <div class="pvc-dual-item"><span class="pvc-dual-dot">✓</span><span>Asistencia diaria en aula</span></div>
          </div>
        </div>

        <div class="pvc-qr-col">
          <div class="pvc-qr-box">
            ${buildQrSvg(cfg.status === 'REVOKED')}
            <div class="pvc-laser" aria-hidden="true"></div>
            <div class="pvc-pending-sweep" aria-hidden="true"></div>
          </div>
          <span class="pvc-qr-caption">${escapeHtml(qrCaption)}</span>
        </div>
      </div>

      <footer class="pvc-footer">
        ${escapeHtml(schoolTitle.toUpperCase())} · CREDENCIAL INSTITUCIONAL ${escapeHtml(cfg.version ? `· ${cfg.version.toUpperCase()}` : '')}
      </footer>
    </article>`;
  }

  function attachPvcTilt(host) {
    const reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (!host || reduced) return () => {};
    let targetRx = 0;
    let targetRy = 0;
    let curRx = 0;
    let curRy = 0;
    let rafId = null;

    function step() {
      const card = host.querySelector('.pvc-card');
      if (!card) {
        rafId = null;
        return;
      }
      curRx += (targetRx - curRx) * 0.14;
      curRy += (targetRy - curRy) * 0.14;
      card.style.setProperty('--rx', `${curRx.toFixed(2)}deg`);
      card.style.setProperty('--ry', `${curRy.toFixed(2)}deg`);
      card.style.setProperty('--shadow-x', `${(-curRy * 1.4).toFixed(1)}px`);
      card.style.setProperty('--shadow-y', `${(18 + curRx * 1.2).toFixed(1)}px`);

      if (Math.abs(targetRx - curRx) > 0.03 || Math.abs(targetRy - curRy) > 0.03) {
        rafId = requestAnimationFrame(step);
      } else {
        rafId = null;
      }
    }

    function onMove(event) {
      const rect = host.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const x = (event.clientX - rect.left) / rect.width;
      const y = (event.clientY - rect.top) / rect.height;
      targetRy = (x - 0.5) * 20;
      targetRx = (0.5 - y) * 16;
      const card = host.querySelector('.pvc-card');
      if (card) {
        card.style.setProperty('--mx', `${(x * 100).toFixed(1)}%`);
        card.style.setProperty('--my', `${(y * 100).toFixed(1)}%`);
        card.style.setProperty('--glare-opacity', '1');
      }
      if (!rafId) rafId = requestAnimationFrame(step);
    }

    function onLeave() {
      targetRx = 0;
      targetRy = 0;
      const card = host.querySelector('.pvc-card');
      if (card) card.style.setProperty('--glare-opacity', '0');
      if (!rafId) rafId = requestAnimationFrame(step);
    }

    host.addEventListener('pointermove', onMove);
    host.addEventListener('pointerleave', onLeave);
    return () => {
      host.removeEventListener('pointermove', onMove);
      host.removeEventListener('pointerleave', onLeave);
      if (rafId) cancelAnimationFrame(rafId);
      rafId = null;
    };
  }

  function createClient(fetcher, schoolId) {
    async function requestJson(method, path, { params, body, signal, idempotencyKey } = {}) {
      const query = new URLSearchParams({ schoolId });
      if (params) {
        for (const [k, v] of Object.entries(params)) {
          if (v !== undefined && v !== null && v !== '') query.set(k, String(v));
        }
      }
      const headers = { Accept: 'application/json' };
      if (method !== 'GET') headers['Content-Type'] = 'application/json';
      if (idempotencyKey) headers['Idempotency-Key'] = idempotencyKey;

      let response;
      try {
        response = await fetcher(`${path}?${query}`, {
          method,
          credentials: 'same-origin',
          cache: 'no-store',
          headers,
          ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
          signal,
        });
      } catch (err) {
        throw failure(err && err.name === 'AbortError' ? 'cancelled' : 'offline', 'Sin conexión con el servicio institucional.');
      }

      if (response.status === 401) throw failure('expired', 'Tu sesión expiró.');
      if (response.status === 403) throw failure('forbidden', 'Acceso restringido a administración vigente.');

      let json;
      try {
        json = await response.json();
      } catch {
        throw failure('unavailable', 'El servicio devolvió una respuesta inesperada.');
      }

      if (!response.ok) {
        const errMsg = isObject(json) && isObject(json.error) ? String(json.error.message || '') : '';
        const errCode = isObject(json) && isObject(json.error) ? String(json.error.code || '') : '';
        if (response.status === 409) throw failure('conflict', errMsg || 'La credencial cambió en otro equipo.', errCode);
        if (response.status === 404) throw failure('not_found', errMsg || 'No se encontró el recurso solicitado.', errCode);
        if (response.status === 422 || response.status === 400) throw failure('validation', errMsg || 'Revisa los datos ingresados.', errCode);
        throw failure('unavailable', errMsg || 'Servicio de credenciales no disponible.', errCode);
      }
      return json;
    }

    async function downloadFile(path, fallbackFilename, signal, isDisposed, { params, body, zipPart } = {}) {
      const query = new URLSearchParams({ schoolId, ...params });
      let response;
      try {
        response = await fetcher(`${path}?${query}`, {
          method: body ? 'POST' : 'GET',
          credentials: 'same-origin',
          cache: 'no-store',
          headers: body ? { Accept: 'application/zip, application/json', 'Content-Type': 'application/json' }
            : { Accept: 'application/pdf, application/json' },
          ...(body ? { body: JSON.stringify(body) } : {}),
          signal,
        });
      } catch (err) {
        if (err && err.name === 'AbortError') throw failure('cancelled', '');
        throw failure('offline', 'Se perdió la conexión durante la descarga.');
      }
      if (isDisposed && isDisposed()) return;
      if (response.status === 401) throw failure('expired', 'Tu sesión expiró.');
      if (response.status === 403) throw failure('forbidden', 'No tienes permiso para descargar este archivo.');
      if (!response.ok) {
        let errMsg = 'El archivo no está disponible.';
        try {
          const j = await response.json();
          if (isObject(j) && isObject(j.error) && j.error.message) errMsg = String(j.error.message);
        } catch {
          // ignore
        }
        if (response.status === 409) throw failure('conflict', errMsg);
        if (response.status === 404) throw failure('not_found', errMsg);
        throw failure('unavailable', errMsg);
      }
      const blob = await response.blob();
      if (isDisposed && isDisposed()) return;
      const disp = response.headers.get('content-disposition') || '';
      const match = /filename="([^"]+)"/.exec(disp);
      const filename = match ? match[1] : fallbackFilename;
      const objUrl = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = objUrl;
      link.download = zipPart ? filename.replace(/\.zip$/i, `-parte-${zipPart}.zip`) : filename;
      link.rel = 'noopener';
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(objUrl), 4000);
    }

    async function loadCatalog(path, filters, signal) {
      const items = [];
      let cursor;
      do {
        const page = await requestJson('GET', path, { params: { ...filters, limit: 100, cursor }, signal });
        if (Array.isArray(page?.items)) items.push(...page.items);
        cursor = page?.nextCursor;
      } while (cursor);
      return items;
    }

    return {
      loadCatalogs(signal) {
        return Promise.all([
          loadCatalog('/api/v1/academic-years', {}, signal),
          loadCatalog('/api/v1/structure', { kind: 'LEVEL' }, signal),
          loadCatalog('/api/v1/structure', { kind: 'GRADE' }, signal),
          loadCatalog('/api/v1/structure', { kind: 'SECTION' }, signal),
          loadCatalog('/api/v1/structure', { kind: 'SHIFT' }, signal),
        ]).then(([years, levels, grades, sections, shifts]) => ({ years, levels, grades, sections, shifts }));
      },
      listCredentials(params, signal) {
        return requestJson('GET', '/api/v1/credentials', { params, signal });
      },
      loadPhotoUrl(studentId, signal) {
        return requestJson('GET', `/api/v1/students/${studentId}/photo`, { signal });
      },
      issueCredential(studentId, idempotencyKey) {
        return requestJson('POST', '/api/v1/credentials/issue', {
          body: { studentId },
          idempotencyKey,
        });
      },
      previewBatches(params, signal) {
        return requestJson('GET', '/api/v1/credentials/batches/preview', { params, signal });
      },
      createBatch(payload, idempotencyKey, signal) {
        return requestJson('POST', '/api/v1/credentials/batches', {
          body: payload,
          idempotencyKey,
          signal,
        });
      },
      reissueCredential(credentialId, payload, idempotencyKey) {
        return requestJson('POST', `/api/v1/credentials/${credentialId}/reissue`, {
          body: payload,
          idempotencyKey,
        });
      },
      revokeCredential(credentialId, payload, idempotencyKey) {
        return requestJson('POST', `/api/v1/credentials/${credentialId}/revoke`, {
          body: payload,
          idempotencyKey,
        });
      },
      downloadCardPdf(credentialId, code, signal, isDisposed) {
        return downloadFile(`/api/v1/credentials/${credentialId}/card`, `carnet-${code || 'estudiante'}.pdf`, signal, isDisposed);
      },
      downloadBatchPdf(batchId, signal, isDisposed, forPrint) {
        const filename = forPrint ? 'lote-carnets-pvc.pdf' : 'lote-carnets.pdf';
        return downloadFile(`/api/v1/credentials/batches/${batchId}/pdf`, filename, signal, isDisposed, { params: forPrint ? { format: 'pvc' } : {} });
      },
      downloadBatchArchive(batchIds, scope, format, signal, isDisposed, zipPart) {
        return downloadFile('/api/v1/credentials/batches/archive', 'carnets.zip', signal, isDisposed, { body: { batchIds, scope, format }, zipPart });
      },
    };
  }

  function mount(options) {
    const { root, schoolId, onAccessFailure } = options;
    const api = createClient(options.fetcher || window.fetch.bind(window), schoolId);
    const node = (id) => root.querySelector(`#${id}`);

    let disposed = false;
    let busy = false;
    let forbidden = false;
    let loadGen = 0;
    let photoGen = 0;
    let activeAbort = null;
    let photoAbort = null;
    let downloadAbort = null;
    let batchAbort = null;
    let historyAbort = null;
    let historyBatches = null;
    let batchDispatch = null;
    let batchStage = 'settings';
    let catalogs = { years: [], levels: [], grades: [], sections: [], shifts: [] };
    let schoolName = 'I.E.P. María Parado de Bellido';
    let items = [];
    let selectedStudentId = null;
    let selectedPhotoUrl = null;
    let pendingActionSnapshot = null;

    root.innerHTML = `<div class="school-credentials">
      <div class="cred-top-actions">
        <button class="button primary button-primary" type="button" id="credOpenBatchBtn" aria-haspopup="dialog">${icon('layers')}Emitir carnets</button>
        <button class="button secondary button-secondary" type="button" id="credOpenBatchHistory" aria-haspopup="dialog">Historial de lotes</button>
      </div>

      <div id="credStateBanner" class="cred-banner" role="alert" hidden>
        ${icon('alert')}
        <div class="cred-banner-copy">
          <strong id="credBannerTitle"></strong>
          <p id="credBannerDesc"></p>
        </div>
        <button class="button secondary button-secondary" type="button" id="credBannerAction" hidden>Actualizar vista</button>
      </div>

      <div class="cred-layout">
        <section class="cred-board" aria-labelledby="credListHeading">
          <header class="board-header">
            <div>
              <h2 id="credListHeading">Credenciales del padrón</h2>
              <p id="credListMeta" class="board-meta">Selecciona un estudiante para revisar su credencial y gestionar su archivo PDF.</p>
            </div>
            <span id="credCount" class="cred-count" aria-live="polite"></span>
          </header>

          <form id="credFilters" class="cred-filters" role="search" aria-label="Filtros de carnets y credenciales">
            <div class="cred-filter-grid">
              <label class="form-field">
                Año lectivo
                <select id="credFilterYear" name="academicYearId"><option value="">Seleccionar año</option></select>
              </label>
              <label class="form-field">
                Nivel
                <select id="credFilterLevel" name="levelId"><option value="">Todos</option></select>
              </label>
              <label class="form-field">
                Sección
                <select id="credFilterSection" name="sectionId"><option value="">Todas</option></select>
              </label>
              <label class="form-field">
                Estado
                <select id="credFilterStatus" name="status">
                  <option value="">Todos</option>
                  <option value="ACTIVE">Activa</option>
                  <option value="PENDING">Pendiente</option>
                  <option value="REVOKED">Revocada</option>
                  <option value="NONE">Sin emitir</option>
                </select>
              </label>
            </div>
            <div class="cred-search-row">
              <label class="search-field" for="credFilterQuery">
                ${icon('search')}
                <span class="sr-only">Buscar por estudiante o código</span>
                <input id="credFilterQuery" name="q" type="search" placeholder="Buscar por código o nombre del estudiante" autocomplete="off" maxlength="100">
              </label>
              <button class="button secondary button-secondary" type="submit" id="credSearchBtn">Buscar</button>
            </div>
          </form>

          <div class="table-scroll">
            <table class="cred-table" aria-label="Listado de estudiantes y estado de credencial QR">
              <thead>
                <tr>
                  <th scope="col">Estudiante</th>
                  <th scope="col">Sección</th>
                  <th scope="col">Credencial</th>
                  <th scope="col">Artefacto PDF</th>
                </tr>
              </thead>
              <tbody id="credTableBody"></tbody>
            </table>
          </div>

        </section>

        <aside class="cred-studio" aria-label="Vista previa del carnet oficial">
          <div class="studio-header">
            <h2>Carnet oficial PVC</h2>
            <button class="button-expand" type="button" id="credInspectBtn" title="Ver carnet a tamaño real">
              ${icon('expand')}<span>Ampliar</span>
            </button>
          </div>

          <div class="pvc-stage" id="credPvcStage">
            <div class="pvc-tilt" id="credPvcHost"></div>
          </div>

          <div id="credStudioNotice" class="studio-notice" role="status" hidden>
            ${icon('alert')}
            <div>
              <strong id="credStudioNoticeTitle"></strong>
              <p id="credStudioNoticeDesc"></p>
            </div>
          </div>

          <dl class="studio-fields">
            <div><dt>Estado credencial</dt><dd id="credDetailStatus">Sin seleccionar</dd></div>
            <div><dt>Versión</dt><dd id="credDetailVersion">—</dd></div>
            <div><dt>Emisión confirmada</dt><dd id="credDetailIssuedAt">—</dd></div>
            <div><dt>Artefacto PDF</dt><dd id="credDetailPdf">—</dd></div>
            <div id="credDetailRevRow" class="full-span" hidden><dt>Motivo de revocación</dt><dd id="credDetailRevocation">—</dd></div>
          </dl>

          <div class="studio-actions">
            <button class="button primary button-primary" type="button" id="credPrimaryActionBtn" disabled>
              ${icon('download')}<span id="credPrimaryActionLabel">Descargar PDF</span>
            </button>
            <div class="studio-secondary-row">
              <button class="button secondary button-secondary" type="button" id="credReissueBtn" disabled>
                ${icon('refresh')}Reponer
              </button>
              <button class="button-danger-quiet" type="button" id="credRevokeBtn" disabled>
                ${icon('ban')}Revocar
              </button>
            </div>
          </div>

          <p class="studio-security">
            ${icon('shield')}
            <span>Al reponer o revocar, el QR anterior queda bloqueado de inmediato en puerta y aula. Ningún token QR se expone en enlaces ni texto plano.</span>
          </p>
        </aside>
      </div>

      <dialog class="inspect-dialog" id="credInspectDialog" aria-labelledby="credInspectTitle">
        <div class="inspect-shell">
          <header class="inspect-header">
            <div>
              <span class="inspect-kicker">Inspección previa a impresión · Formato físico CR-80</span>
              <h2 id="credInspectTitle">Carnet estudiantil oficial</h2>
            </div>
            <button class="inspect-close" type="button" id="credCloseInspect1" aria-label="Cerrar inspección ampliada">
              ${icon('close')}
            </button>
          </header>
          <div class="inspect-stage">
            <div class="pvc-tilt pvc-tilt-large" id="credInspectHost"></div>
          </div>
          <footer class="inspect-footer">
            <span class="inspect-meta">Formato estándar CR-80 (85,6 × 54 mm) · Válido para ingreso en puerta y asistencia en aula.</span>
            <button class="button secondary button-secondary" type="button" id="credCloseInspect2">Cerrar</button>
          </footer>
        </div>
      </dialog>

      <dialog class="cred-dialog" id="credBatchDialog" aria-labelledby="credBatchTitle">
        <form id="credBatchForm" novalidate>
          <header class="dialog-header">
            <h2 id="credBatchTitle" tabindex="-1">Emitir carnets</h2>
            <p id="credBatchDesc"></p>
          </header>
          <div class="dialog-content">
          <div id="credBatchSettings">
            <label class="form-field">
              Alcance
              <select id="credBatchScope">
                <option value="section">Una sección</option>
                <option value="shift">Un turno</option>
                <option value="school">Todo el colegio</option>
              </select>
            </label>
            <label class="form-field" id="credBatchShiftField" hidden>
              Turno
              <select id="credBatchShift"></select>
            </label>
            <div id="credBatchSectionFields">
            <div class="cred-batch-filters">
              <label class="form-field">
                Nivel
                <select id="credBatchLevel"></select>
              </label>
              <label class="form-field">
                Grado
                <select id="credBatchGrade"></select>
              </label>
            </div>
            <label class="form-field">
              Sección destino
              <select id="credBatchSection" required><option value="">Seleccionar sección</option></select>
            </label>
            </div>
            <fieldset class="radio-fieldset">
              <legend>Carnets a emitir</legend>
              <label class="radio-option">
                <input type="radio" name="credBatchMode" value="missing" checked>
                <span><strong>Solo estudiantes sin carnet activo</strong><small>Conserva vigentes los carnets ya impresos y completa únicamente los faltantes.</small></span>
              </label>
              <label class="radio-option">
                <input type="radio" name="credBatchMode" value="reissue">
                <span><strong>Reemitir todos</strong><small>Los carnets vigentes de los grupos seleccionados dejarán de funcionar.</small></span>
              </label>
            </fieldset>
          </div>
          <div id="credBatchReview" hidden></div>
          <div id="credBatchResult" hidden></div>
          <p id="credBatchStatus" class="board-meta" role="status" hidden></p>
          <p class="field-error" id="credBatchError" role="alert" hidden></p>
          </div>
          <footer class="dialog-footer">
            <button class="button quiet" type="button" id="credBatchBack">Cancelar</button>
            <button class="button primary button-primary" type="submit" id="credConfirmBatchBtn">Revisar emisión</button>
          </footer>
        </form>
      </dialog>

      <dialog class="cred-dialog cred-history-dialog" id="credBatchHistory" aria-labelledby="credBatchHistoryTitle">
        <header class="dialog-header">
          <h2 id="credBatchHistoryTitle">Historial de lotes</h2>
          <p id="credBatchCountBadge"></p>
        </header>
        <div class="dialog-content">
          <label class="form-field">
            Sección
            <select id="credHistorySection"></select>
          </label>
          <p class="field-error" id="credHistoryError" role="alert" hidden></p>
          <div id="credBatchLedgerBody"></div>
        </div>
        <form method="dialog" class="dialog-footer">
          <button class="button secondary button-secondary" type="submit">Cerrar</button>
        </form>
      </dialog>

      <dialog class="cred-dialog" id="credActionDialog" aria-labelledby="credActionTitle" aria-describedby="credActionDesc">
        <form method="dialog" id="credActionForm" novalidate>
          <header class="dialog-header">
            <h2 id="credActionTitle">Reponer credencial</h2>
            <p id="credActionDesc"></p>
          </header>
          <div class="dialog-content">
            <dl class="review-list">
              <div><dt>Estudiante</dt><dd id="credActionStudent">—</dd></div>
              <div><dt>Estado actual</dt><dd id="credActionBefore">—</dd></div>
              <div><dt>Efecto al confirmar</dt><dd id="credActionAfter">—</dd></div>
            </dl>
            <label class="form-field action-reason-field">
              Motivo auditable
              <textarea id="credActionReason" rows="3" maxlength="300" placeholder="Ej.: Pérdida del carnet físico reportada a secretaría"></textarea>
              <span class="field-error" id="credActionReasonError" role="alert" hidden></span>
            </label>
          </div>
          <footer class="dialog-footer">
            <button class="button quiet" type="submit" value="cancel">Cancelar</button>
            <button class="button primary button-primary" type="submit" value="confirm" id="credConfirmActionBtn">Confirmar</button>
          </footer>
        </form>
      </dialog>
    </div>`;

    const yearSelect = node('credFilterYear');
    const levelSelect = node('credFilterLevel');
    const sectionSelect = node('credFilterSection');
    const statusSelect = node('credFilterStatus');
    const queryInput = node('credFilterQuery');
    const tableBody = node('credTableBody');
    const countEl = node('credCount');
    const bannerEl = node('credStateBanner');
    const bannerTitle = node('credBannerTitle');
    const bannerDesc = node('credBannerDesc');
    const bannerAction = node('credBannerAction');
    const pvcHost = node('credPvcHost');
    const inspectHost = node('credInspectHost');
    const inspectDialog = node('credInspectDialog');
    const batchDialog = node('credBatchDialog');
    const batchHistory = node('credBatchHistory');
    const actionDialog = node('credActionDialog');
    const openBatchBtn = node('credOpenBatchBtn');
    const primaryActionBtn = node('credPrimaryActionBtn');
    const primaryActionLabel = node('credPrimaryActionLabel');
    const reissueBtn = node('credReissueBtn');
    const revokeBtn = node('credRevokeBtn');

    const cleanupTiltMain = attachPvcTilt(pvcHost);
    const cleanupTiltLarge = attachPvcTilt(inspectHost);

    function showBanner(title, desc, tone = 'error', showReload = false) {
      bannerTitle.textContent = title;
      bannerDesc.textContent = desc;
      bannerEl.className = `cred-banner${tone !== 'error' ? ` is-${tone}` : ''}`;
      bannerAction.hidden = !showReload;
      bannerEl.hidden = false;
    }

    function hideBanner() {
      bannerEl.hidden = true;
    }

    function showStudioNotice(title, desc, isError = false) {
      node('credStudioNoticeTitle').textContent = title;
      node('credStudioNoticeDesc').textContent = desc;
      node('credStudioNotice').classList.toggle('is-error', isError);
      node('credStudioNotice').hidden = false;
    }

    function hideStudioNotice() {
      node('credStudioNotice').hidden = true;
    }

    function selectedRow() {
      return items.find((r) => r.studentId === selectedStudentId) || null;
    }

    function buildCardConfig(row) {
      if (!row) {
        return {
          schoolName,
          year: (catalogs.years.find((y) => y.id === yearSelect.value) || catalogs.years[0] || {}).name || '2026',
          shiftBadge: 'PADRÓN VIGENTE',
          label: 'Selecciona un estudiante',
          code: 'EST-XXXX-XXXX',
          group: 'Grado · Sección · Turno',
          hasPhoto: true,
          photoUrl: null,
          status: 'NONE',
          version: '',
        };
      }
      const cred = row.credential;
      const shiftBadge = [row.levelName, row.shiftName].filter(Boolean).join(' · ').toUpperCase() || 'PADRÓN VIGENTE';
      const group = [row.gradeName, row.sectionName ? `Sección ${row.sectionName}` : ''].filter(Boolean).join(' · ') || 'Sin sección asignada';
      return {
        schoolName,
        year: row.academicYearName || '2026',
        shiftBadge,
        label: `${row.givenNames} ${row.familyNames}`.trim(),
        code: row.studentCode,
        group,
        hasPhoto: row.photoAvailable,
        photoUrl: selectedPhotoUrl,
        status: cred ? cred.status : 'NONE',
        version: cred ? `v${cred.version}` : '',
      };
    }

    function renderStudio() {
      const row = selectedRow();
      const cfg = buildCardConfig(row);
      const html = renderPvcCardHtml(cfg);
      pvcHost.innerHTML = html;
      if (inspectDialog.open) inspectHost.innerHTML = html;

      hideStudioNotice();

      if (!row) {
        node('credDetailStatus').textContent = 'Sin seleccionar';
        node('credDetailVersion').textContent = '—';
        node('credDetailIssuedAt').textContent = '—';
        node('credDetailPdf').textContent = '—';
        node('credDetailRevRow').hidden = true;
        primaryActionLabel.textContent = 'Descargar PDF';
        primaryActionBtn.disabled = true;
        reissueBtn.disabled = true;
        revokeBtn.disabled = true;
        return;
      }

      const cred = row.credential;
      const isInactiveStudent = row.studentStatus !== 'ACTIVE';

      if (!row.photoAvailable && !isInactiveStudent) {
        showStudioNotice(
          'Estudiante sin fotografía privada',
          'Puedes emitir el carnet QR, aunque se recomienda cargar su fotografía en Listado y fichas para verificación visual en puerta.'
        );
      }

      if (isInactiveStudent) {
        showStudioNotice(
          'Estudiante inactivo en el padrón',
          'No se emiten nuevas credenciales para registros desactivados.',
          true
        );
      }

      if (!cred) {
        node('credDetailStatus').textContent = 'Sin emitir';
        node('credDetailVersion').textContent = '—';
        node('credDetailIssuedAt').textContent = '—';
        node('credDetailPdf').textContent = 'Sin archivo generado';
        node('credDetailRevRow').hidden = true;
        primaryActionLabel.textContent = busy ? 'Emitiendo…' : 'Emitir carnet';
        primaryActionBtn.disabled = busy || isInactiveStudent;
        reissueBtn.disabled = true;
        revokeBtn.disabled = true;
      } else if (cred.status === 'ACTIVE') {
        node('credDetailStatus').textContent = 'Activa';
        node('credDetailVersion').textContent = `v${cred.version}`;
        node('credDetailIssuedAt').textContent = formatDateTime(cred.issuedAt);
        node('credDetailPdf').textContent = cred.pdfAvailable ? 'PDF listo (verificado)' : 'PDF no disponible';
        node('credDetailRevRow').hidden = true;
        if (!cred.pdfAvailable) {
          showStudioNotice(
            'Artefacto PDF no disponible',
            'La credencial figura activa pero su PDF no está disponible; puedes reponer el carnet para regenerarlo.',
            true
          );
        }
        primaryActionLabel.textContent = busy ? 'Descargando…' : 'Descargar PDF';
        primaryActionBtn.disabled = busy || !cred.pdfAvailable;
        reissueBtn.disabled = busy || isInactiveStudent;
        revokeBtn.disabled = busy;
      } else if (cred.status === 'PENDING') {
        node('credDetailStatus').textContent = 'Pendiente (PENDING)';
        node('credDetailVersion').textContent = `v${cred.version}`;
        node('credDetailIssuedAt').textContent = 'Esperando artefacto';
        node('credDetailPdf').textContent = 'Generación pendiente o fallida';
        node('credDetailRevRow').hidden = true;
        showStudioNotice(
          'Credencial pendiente de confirmación PDF',
          'No se activará hasta completar el archivo PDF en el servidor. Puedes reintentar la emisión.',
          true
        );
        primaryActionLabel.textContent = busy ? 'Reintentando…' : 'Reintentar emisión PDF';
        primaryActionBtn.disabled = busy || isInactiveStudent;
        reissueBtn.disabled = true;
        revokeBtn.disabled = busy;
      } else {
        node('credDetailStatus').textContent = 'Revocada';
        node('credDetailVersion').textContent = `v${cred.version}`;
        node('credDetailIssuedAt').textContent = formatDateTime(cred.revokedAt || cred.issuedAt);
        node('credDetailPdf').textContent = 'No vigente para impresión';
        node('credDetailRevocation').textContent = cred.revocationReason || 'Revocada por administración';
        node('credDetailRevRow').hidden = false;
        primaryActionLabel.textContent = busy ? 'Emitiendo…' : 'Emitir nueva credencial';
        primaryActionBtn.disabled = busy || isInactiveStudent;
        reissueBtn.disabled = true;
        revokeBtn.disabled = true;
      }
    }

    async function loadSelectedPhoto() {
      const row = selectedRow();
      selectedPhotoUrl = null;
      if (photoAbort) photoAbort.abort();
      const myGen = ++photoGen;
      if (!row || !row.photoAvailable) return;
      photoAbort = new AbortController();
      try {
        const res = await api.loadPhotoUrl(row.studentId, photoAbort.signal);
        if (disposed || myGen !== photoGen) return;
        if (res && isSafePhotoUrl(res.url)) {
          selectedPhotoUrl = res.url;
          renderStudio();
        }
      } catch {
        // Silent fallback to silhouette if photo expired or unavailable
      }
    }

    function renderTable() {
      countEl.textContent = items.length ? `${items.length} ${items.length === 1 ? 'estudiante' : 'estudiantes'}` : '';
      if (!items.length) {
        tableBody.innerHTML = `<tr><td colspan="4"><div class="cred-empty" role="status">
          <span class="empty-icon">${icon('card')}</span>
          <h3>Sin estudiantes para los filtros seleccionados</h3>
          <p>Verifica el año lectivo o los filtros elegidos, o importa el padrón del año en la pestaña correspondiente.</p>
        </div></td></tr>`;
        return;
      }

      tableBody.innerHTML = items
        .map((row) => {
          const cred = row.credential;
          const isSel = row.studentId === selectedStudentId;
          const status = cred ? cred.status : 'NONE';
          const statusCls =
            status === 'ACTIVE'
              ? 'is-active'
              : status === 'PENDING'
                ? 'is-pending'
                : status === 'REVOKED'
                  ? 'is-revoked'
                  : 'is-none';
          const statusLabel =
            status === 'ACTIVE'
              ? `Activa · v${cred.version}`
              : status === 'PENDING'
                ? 'Pendiente'
                : status === 'REVOKED'
                  ? 'Revocada'
                  : 'Sin emitir';
          const pdfLabel =
            cred && cred.status === 'ACTIVE' && cred.pdfAvailable
              ? '<span class="pdf-flag is-ready">PDF listo</span>'
              : cred && cred.status === 'PENDING'
                ? '<span class="pdf-flag">Pendiente</span>'
                : cred && cred.status === 'REVOKED'
                  ? '<span class="pdf-flag">No vigente</span>'
                  : '<span class="pdf-flag">Sin generar</span>';
          const sectionText = [row.gradeName, row.sectionName].filter(Boolean).join(' · ') || 'Sin sección';
          const shiftText = [row.levelName, row.shiftName].filter(Boolean).join(' · ');

          return `<tr class="cred-row${isSel ? ' is-selected' : ''}" data-student-id="${escapeHtml(row.studentId)}">
            <td>
              <button class="cred-row-btn" type="button" data-select-student="${escapeHtml(row.studentId)}" aria-pressed="${isSel}">
                <span class="cred-row-name">${escapeHtml(`${row.givenNames} ${row.familyNames}`.trim())}</span>
                <span class="cred-row-code">${escapeHtml(row.studentCode)}${row.photoAvailable ? '' : ' · Sin foto'}</span>
              </button>
            </td>
            <td>
              <span class="cred-row-section">${escapeHtml(sectionText)}</span>
              ${shiftText ? `<span class="cred-row-shift">${escapeHtml(shiftText)}</span>` : ''}
            </td>
            <td><span class="status-pill ${statusCls}">${escapeHtml(statusLabel)}</span></td>
            <td>${pdfLabel}</td>
          </tr>`;
        })
        .join('');
    }

    function renderBatches() {
      if (!batchHistory.open) return;
      const body = node('credBatchLedgerBody');
      if (historyBatches === null) {
        node('credBatchCountBadge').textContent = '';
        body.innerHTML = '<p class="app-loading-caption" role="status"><span class="app-loading-dots" aria-hidden="true"><i></i></span>Consultando lotes…</p>';
        return;
      }
      node('credBatchCountBadge').textContent = historyBatches.length === 20 ? '20 lotes más recientes' : `${historyBatches.length} ${historyBatches.length === 1 ? 'lote' : 'lotes'}`;
      if (!historyBatches.length) {
        body.innerHTML = '<p class="board-meta" role="status">No hay lotes para esta selección.</p>';
        return;
      }
      body.innerHTML = historyBatches
        .map(
          (b) => `<div class="batch-item">
            <div>
              <strong>${escapeHtml(b.sectionLabel)} · ${escapeHtml(String(b.totalStudents))} estudiantes</strong>
              <span>${escapeHtml(formatDateTime(b.createdAt))}${b.status === 'COMPLETED' ? '' : ' · PDF no disponible'}</span>
            </div>
            <div class="batch-actions">
              <button class="button secondary button-secondary" type="button" data-download-batch="${escapeHtml(b.id)}" ${
                b.pdfAvailable && !busy ? '' : 'disabled'
              }>Descargar PDF A4</button>
              <button class="button secondary button-secondary" type="button" data-download-batch="${escapeHtml(b.id)}" data-print ${
                b.status === 'COMPLETED' && !busy ? '' : 'disabled'
              }>Descargar para imprenta</button>
            </div>
          </div>`
        )
        .join('');
    }

    function populateFilterSelects() {
      const prevYear = yearSelect.value;
      const prevLevel = levelSelect.value;
      const prevSection = sectionSelect.value;

      yearSelect.innerHTML =
        '<option value="">Seleccionar año</option>' +
        catalogs.years
          .map((y) => `<option value="${escapeHtml(y.id)}">${escapeHtml(y.name)}${y.status === 'CLOSED' ? ' (Cerrado)' : ''}</option>`)
          .join('');
      if (prevYear && catalogs.years.some((y) => y.id === prevYear)) {
        yearSelect.value = prevYear;
      } else {
        const openYear = catalogs.years.find((y) => y.status === 'OPEN') || catalogs.years[0];
        if (openYear) yearSelect.value = openYear.id;
      }

      levelSelect.innerHTML =
        '<option value="">Todos</option>' +
        catalogs.levels.map((l) => `<option value="${escapeHtml(l.id)}">${escapeHtml(l.name)}</option>`).join('');
      if (prevLevel && catalogs.levels.some((l) => l.id === prevLevel)) levelSelect.value = prevLevel;

      refreshSectionOptions(prevSection);
    }

    function refreshSectionOptions(preferredSection) {
      const yId = yearSelect.value;
      const lId = levelSelect.value;
      const gradeById = new Map(catalogs.grades.map((g) => [g.id, g]));
      const levelById = new Map(catalogs.levels.map((l) => [l.id, l]));

      const sectionOptions = catalogs.sections.flatMap((section) => {
        if (section.academicYearId !== yId) return [];
        const grade = gradeById.get(section.parentId);
        if (!grade || (lId && grade.parentId !== lId)) return [];

        const level = levelById.get(grade.parentId);
        const label = [section.name, grade.name, !lId && level?.name].filter(Boolean).join(' · ');
        return [{ id: section.id, label }];
      });

      const optsHtml = sectionOptions
        .map(({ id, label }) => `<option value="${escapeHtml(id)}">${escapeHtml(label)}</option>`)
        .join('');

      sectionSelect.innerHTML = '<option value="">Todas</option>' + optsHtml;
      if (preferredSection && sectionOptions.some((section) => section.id === preferredSection)) {
        sectionSelect.value = preferredSection;
      }

    }

    function refreshBatchFilters(selection = {}) {
      const level = node('credBatchLevel');
      const grade = node('credBatchGrade');
      const section = node('credBatchSection');
      const yearSections = catalogs.sections.filter((item) => item.academicYearId === yearSelect.value && item.active !== false);
      const usedGrades = new Set(yearSections.map((item) => item.parentId));
      const yearGrades = catalogs.grades.filter((item) => usedGrades.has(item.id));
      const usedLevels = new Set(yearGrades.map((item) => item.parentId));
      const levels = catalogs.levels.filter((item) => usedLevels.has(item.id));
      const previousLevel = selection.levelId ?? level.value;
      const previousGrade = selection.gradeId ?? grade.value;
      const previousSection = selection.sectionId ?? section.value;
      const option = (item) => `<option value="${escapeHtml(item.id)}">${escapeHtml(item.name)}</option>`;

      level.innerHTML = '<option value="">Todos los niveles</option>' + levels.map(option).join('');
      if (levels.some((item) => item.id === previousLevel)) level.value = previousLevel;
      const grades = yearGrades.filter((item) => !level.value || item.parentId === level.value);
      grade.innerHTML = '<option value="">Todos los grados</option>' + grades.map((item) => {
        const levelName = !level.value && levels.find((entry) => entry.id === item.parentId)?.name;
        return option({ ...item, name: [item.name, levelName].filter(Boolean).join(' · ') });
      }).join('');
      if (grades.some((item) => item.id === previousGrade)) grade.value = previousGrade;
      const gradeById = new Map(grades.map((item) => [item.id, item]));
      const sections = yearSections.filter((item) => gradeById.has(item.parentId) && (!grade.value || item.parentId === grade.value));
      section.innerHTML = `<option value="">${sections.length ? 'Seleccionar sección' : 'Sin secciones disponibles'}</option>` + sections.map((item) => {
        const parentGrade = gradeById.get(item.parentId);
        const levelName = !level.value && levels.find((entry) => entry.id === parentGrade.parentId)?.name;
        return option({ ...item, name: [item.name, !grade.value && parentGrade.name, levelName].filter(Boolean).join(' · ') });
      }).join('');
      if (sections.some((item) => item.id === previousSection)) section.value = previousSection;
      section.disabled = sections.length === 0;
      node('credConfirmBatchBtn').disabled = section.disabled;
      node('credBatchError').hidden = true;
    }

    function handleError(err, fallbackTitle) {
      if (disposed || (err && err.state === 'cancelled')) return;
      if (err && err.state === 'expired') {
        if (onAccessFailure) onAccessFailure('expired');
        return;
      }
      if (err && err.state === 'forbidden') {
        forbidden = true;
        openBatchBtn.disabled = true;
        primaryActionBtn.disabled = true;
        reissueBtn.disabled = true;
        revokeBtn.disabled = true;
        showBanner('Acceso restringido', err.message || 'Esta operación está reservada al perfil de administración vigente.');
        return;
      }
      if (err && err.state === 'conflict') {
        showBanner('La credencial cambió en otro equipo', err.message || 'Actualiza la vista antes de volver a intentar.', 'error', true);
        return;
      }
      if (err && err.state === 'offline') {
        showBanner('Sin conexión', 'Comprueba tu conexión a internet e intenta nuevamente.', 'error', true);
        return;
      }
      showBanner(fallbackTitle || 'No se pudo completar la operación', (err && err.message) || 'El servicio no está disponible en este momento.', 'error', true);
    }

    async function loadList(keepBanner = false) {
      if (activeAbort) activeAbort.abort();
      const myGen = ++loadGen;
      activeAbort = new AbortController();
      if (!keepBanner) hideBanner();

      tableBody.innerHTML = '<tr><td colspan="4"><div class="cred-empty"><span class="app-loading-caption" role="status"><span class="app-loading-dots" aria-hidden="true"><i></i></span>Consultando credenciales del padrón…</span></div></td></tr>';
      try {
        const res = await api.listCredentials(
          {
            academicYearId: yearSelect.value || undefined,
            levelId: levelSelect.value || undefined,
            sectionId: sectionSelect.value || undefined,
            status: statusSelect.value || undefined,
            q: queryInput.value.trim() || undefined,
          },
          activeAbort.signal
        );
        if (disposed || myGen !== loadGen) return;
        schoolName = (res && res.schoolName) || schoolName;
        items = Array.isArray(res && res.items) ? res.items : [];
        if (selectedStudentId && !items.some((r) => r.studentId === selectedStudentId)) {
          selectedStudentId = items[0] ? items[0].studentId : null;
        } else if (!selectedStudentId && items[0]) {
          selectedStudentId = items[0].studentId;
        }
        renderTable();
        renderBatches();
        renderStudio();
        await loadSelectedPhoto();
      } catch (err) {
        if (disposed || myGen !== loadGen) return;
        items = [];
        renderTable();
        renderStudio();
        handleError(err, 'No pudimos consultar las credenciales');
      }
    }

    async function initialize() {
      if (activeAbort) activeAbort.abort();
      const myGen = ++loadGen;
      activeAbort = new AbortController();
      try {
        catalogs = await api.loadCatalogs(activeAbort.signal);
        if (disposed || myGen !== loadGen) return;
        populateFilterSelects();
        await loadList();
      } catch (err) {
        if (disposed || myGen !== loadGen) return;
        handleError(err, 'No pudimos cargar los catálogos del colegio');
      }
    }

    function setBusy(nextBusy) {
      busy = nextBusy;
      openBatchBtn.disabled = busy || forbidden;
      node('credOpenBatchHistory').disabled = busy || forbidden;
      node('credSearchBtn').disabled = busy || forbidden;
      renderStudio();
      if (forbidden) {
        primaryActionBtn.disabled = true;
        reissueBtn.disabled = true;
        revokeBtn.disabled = true;
      }
      renderBatches();
    }

    // Event wiring
    node('credFilters').addEventListener('submit', (e) => {
      e.preventDefault();
      if (busy) return;
      loadList();
    });

    yearSelect.addEventListener('change', () => {
      if (busy) return;
      refreshSectionOptions('');
      loadList();
    });
    levelSelect.addEventListener('change', () => {
      if (busy) return;
      refreshSectionOptions('');
      loadList();
    });
    sectionSelect.addEventListener('change', () => {
      if (busy) return;
      loadList();
    });
    statusSelect.addEventListener('change', () => {
      if (busy) return;
      loadList();
    });
    bannerAction.addEventListener('click', () => {
      if (busy) return;
      loadList();
    });

    tableBody.addEventListener('click', (event) => {
      if (busy) return;
      const target = event.target.closest('[data-select-student], .cred-row');
      if (!target) return;
      const sid = target.dataset.selectStudent || target.dataset.studentId;
      if (!sid || sid === selectedStudentId) return;
      selectedStudentId = sid;
      selectedPhotoUrl = null;
      renderTable();
      renderStudio();
      loadSelectedPhoto();
    });

    node('credBatchLedgerBody').addEventListener('click', async (event) => {
      const btn = event.target.closest('[data-download-batch]');
      if (!btn || busy || forbidden) return;
      const bid = btn.dataset.downloadBatch;
      const forPrint = btn.hasAttribute('data-print');
      const error = node('credHistoryError');
      error.hidden = true;
      if (downloadAbort) downloadAbort.abort();
      downloadAbort = new AbortController();
      setBusy(true);
      try {
        await api.downloadBatchPdf(bid, downloadAbort.signal, () => disposed, forPrint);
      } catch (err) {
        if (disposed || err?.state === 'cancelled') return;
        error.textContent = err?.message || 'No se pudo descargar el lote de carnets.';
        error.hidden = false;
        if (err?.state === 'expired' || err?.state === 'forbidden') handleError(err);
      } finally {
        if (!disposed) setBusy(false);
      }
    });

    function openInspect() {
      const row = selectedRow();
      inspectHost.innerHTML = renderPvcCardHtml(buildCardConfig(row));
      inspectDialog.returnValue = '';
      inspectDialog.showModal();
    }
    node('credInspectBtn').addEventListener('click', openInspect);
    pvcHost.addEventListener('click', openInspect);
    node('credCloseInspect1').addEventListener('click', () => inspectDialog.close());
    node('credCloseInspect2').addEventListener('click', () => inspectDialog.close());

    primaryActionBtn.addEventListener('click', async () => {
      const row = selectedRow();
      if (!row || busy || forbidden) return;
      const cred = row.credential;
      setBusy(true);
      hideBanner();
      try {
        if (cred && cred.status === 'ACTIVE' && cred.pdfAvailable) {
          if (downloadAbort) downloadAbort.abort();
          downloadAbort = new AbortController();
          await api.downloadCardPdf(cred.id, row.studentCode, downloadAbort.signal, () => disposed);
        } else {
          await api.issueCredential(row.studentId, newUuid());
          if (disposed) return;
          showBanner('Credencial emitida y PDF generado', `El carnet QR de ${row.studentCode} quedó activo y listo para descargar.`, 'success');
          await loadList(true);
        }
      } catch (err) {
        handleError(err, cred && cred.status === 'ACTIVE' ? 'No se pudo descargar el PDF' : 'No se pudo emitir la credencial');
      } finally {
        if (!disposed) setBusy(false);
      }
    });

    function openActionModal(mode) {
      const row = selectedRow();
      if (!row || !row.credential || busy || forbidden) return;
      pendingActionSnapshot = {
        mode,
        studentId: row.studentId,
        studentCode: row.studentCode,
        credentialId: row.credential.id,
        credentialVersion: row.credential.version,
      };
      const isRevoke = mode === 'revoke';
      node('credActionReasonError').hidden = true;
      node('credActionReason').value = '';
      node('credActionTitle').textContent = isRevoke ? 'Revocar credencial vigente' : 'Reponer carnet QR';
      node('credActionDesc').textContent = isRevoke
        ? 'El código QR actual dejará de aceptarse de inmediato en puerta y aula hasta que se emita una nueva credencial.'
        : 'Se revocará el código QR actual y se emitirá una nueva versión con archivo PDF listo para reimpresión.';
      node('credActionStudent').textContent = `${row.givenNames} ${row.familyNames} (${row.studentCode})`;
      node('credActionBefore').textContent = `${row.credential.status === 'ACTIVE' ? 'Activa' : row.credential.status} · v${row.credential.version}`;
      node('credActionAfter').textContent = isRevoke ? 'Revocada (sin QR activo)' : 'Nueva versión activa y PDF regenerado';
      node('credConfirmActionBtn').textContent = isRevoke ? 'Revocar credencial' : 'Reponer carnet';
      actionDialog.returnValue = '';
      actionDialog.showModal();
    }

    reissueBtn.addEventListener('click', () => openActionModal('reissue'));
    revokeBtn.addEventListener('click', () => openActionModal('revoke'));

    node('credActionForm').addEventListener('submit', (event) => {
      if (event.submitter && event.submitter.value !== 'confirm') return;
      const reason = node('credActionReason').value.trim();
      if (reason.length < 10) {
        event.preventDefault();
        node('credActionReasonError').textContent = 'El motivo auditable debe tener al menos 10 caracteres.';
        node('credActionReasonError').hidden = false;
      }
    });

    actionDialog.addEventListener('close', async () => {
      const snap = pendingActionSnapshot;
      pendingActionSnapshot = null;
      if (actionDialog.returnValue !== 'confirm' || !snap || disposed || forbidden) return;
      const reason = node('credActionReason').value.trim();
      if (reason.length < 10) return;
      setBusy(true);
      hideBanner();
      try {
        if (snap.mode === 'revoke') {
          await api.revokeCredential(
            snap.credentialId,
            { reason, expectedVersion: snap.credentialVersion },
            newUuid()
          );
          if (disposed) return;
          showBanner('Credencial revocada', `El QR de ${snap.studentCode} fue invalidado de inmediato en puerta y aula.`, 'warning');
        } else {
          await api.reissueCredential(
            snap.credentialId,
            { studentId: snap.studentId, reason, expectedVersion: snap.credentialVersion },
            newUuid()
          );
          if (disposed) return;
          showBanner('Carnet repuesto con nueva versión', `Se revocó el QR anterior y se generó el nuevo PDF para ${snap.studentCode}.`, 'success');
        }
        await loadList(true);
      } catch (err) {
        handleError(err, snap.mode === 'revoke' ? 'No se pudo revocar la credencial' : 'No se pudo reponer el carnet');
      } finally {
        if (!disposed) setBusy(false);
      }
    });

    function batchMessage(id, text = '') {
      const element = node(id);
      element.textContent = text;
      element.hidden = !text;
    }

    function batchGroup(section) {
      return [section.levelName, section.gradeName, section.sectionName].filter(Boolean).join(' · ');
    }

    function setBatchStage(stage) {
      batchStage = stage;
      node('credBatchSettings').hidden = stage !== 'settings';
      node('credBatchReview').hidden = stage !== 'review';
      node('credBatchResult').hidden = stage !== 'result';
      const submit = node('credConfirmBatchBtn');
      submit.hidden = stage === 'working' || stage === 'result';
      submit.disabled = false;
      const back = node('credBatchBack');
      back.textContent = stage === 'review' ? 'Volver' : stage === 'result' ? 'Cerrar' : 'Cancelar';
      back.disabled = stage === 'working';
      node('credBatchTitle').textContent = {
        settings: 'Emitir carnets', review: 'Revisar emisión', working: 'Generando carnets', result: 'Resultado de emisión',
      }[stage];
      if (stage === 'settings') submit.textContent = 'Revisar emisión';
      if (stage === 'review') submit.textContent = batchDispatch.forceReissue ? 'Confirmar reemisión' : 'Generar carnets';
      if (batchDialog.open) node('credBatchTitle').focus();
    }

    function updateBatchScope() {
      const scope = node('credBatchScope').value;
      node('credBatchSectionFields').hidden = scope !== 'section';
      node('credBatchShiftField').hidden = scope !== 'shift';
      node('credConfirmBatchBtn').disabled = scope === 'section' && node('credBatchSection').disabled;
      batchMessage('credBatchError');
    }

    openBatchBtn.addEventListener('click', () => {
      if (busy || forbidden) return;
      batchDispatch = null;
      const selectedSection = catalogs.sections.find((item) => item.id === sectionSelect.value);
      const selectedGrade = catalogs.grades.find((item) => item.id === selectedSection?.parentId);
      refreshBatchFilters({ levelId: selectedGrade?.parentId || levelSelect.value, gradeId: selectedGrade?.id || '', sectionId: selectedSection?.id || '' });
      const shiftIds = new Set(catalogs.sections.filter((item) => item.academicYearId === yearSelect.value && item.active !== false).map((item) => item.shiftId));
      const shifts = catalogs.shifts.filter((item) => item.active !== false && shiftIds.has(item.id));
      node('credBatchShift').innerHTML = '<option value="">Seleccionar turno</option>' + shifts.map((item) => {
        const levelName = catalogs.levels.find((level) => level.id === item.parentId)?.name;
        return `<option value="${escapeHtml(item.id)}">${escapeHtml([levelName, item.name].filter(Boolean).join(' · '))}</option>`;
      }).join('');
      node('credBatchScope').value = 'section';
      node('credBatchShift').value = selectedSection?.shiftId || '';
      root.querySelector('input[name="credBatchMode"][value="missing"]').checked = true;
      batchMessage('credBatchDesc', yearSelect.selectedOptions[0]?.textContent || '');
      batchMessage('credBatchStatus');
      setBatchStage('settings');
      updateBatchScope();
      batchDialog.showModal();
    });

    async function loadBatchHistory() {
      if (historyAbort) historyAbort.abort();
      const controller = new AbortController();
      historyAbort = controller;
      historyBatches = null;
      batchMessage('credHistoryError');
      renderBatches();
      try {
        const data = await api.listCredentials({ academicYearId: yearSelect.value, sectionId: node('credHistorySection').value, limit: 1 }, controller.signal);
        if (disposed || historyAbort !== controller) return;
        historyBatches = Array.isArray(data?.batches) ? data.batches : [];
        renderBatches();
      } catch (err) {
        if (disposed || err?.state === 'cancelled' || historyAbort !== controller) return;
        node('credBatchLedgerBody').replaceChildren();
        batchMessage('credHistoryError', err?.message || 'No se pudo consultar el historial.');
        if (err?.state === 'expired' || err?.state === 'forbidden') handleError(err);
      }
    }

    node('credOpenBatchHistory').addEventListener('click', () => {
      if (busy || forbidden) return;
      const yearsSections = catalogs.sections.filter((item) => item.academicYearId === yearSelect.value);
      const grades = new Map(catalogs.grades.map((item) => [item.id, item]));
      const levels = new Map(catalogs.levels.map((item) => [item.id, item.name]));
      const select = node('credHistorySection');
      select.innerHTML = '<option value="">Todas las secciones</option>' + yearsSections.map((item) => {
        const grade = grades.get(item.parentId);
        const label = [levels.get(grade?.parentId), grade?.name, item.name].filter(Boolean).join(' · ');
        return `<option value="${escapeHtml(item.id)}">${escapeHtml(label)}</option>`;
      }).join('');
      select.value = sectionSelect.value;
      batchHistory.showModal();
      void loadBatchHistory();
    });
    node('credHistorySection').addEventListener('change', () => { void loadBatchHistory(); });
    batchHistory.addEventListener('close', () => { historyAbort?.abort(); });
    node('credBatchScope').addEventListener('change', updateBatchScope);
    node('credBatchLevel').addEventListener('change', () => refreshBatchFilters());
    node('credBatchGrade').addEventListener('change', () => refreshBatchFilters());
    node('credBatchSection').addEventListener('change', () => batchMessage('credBatchError'));
    node('credBatchShift').addEventListener('change', () => batchMessage('credBatchError'));

    node('credBatchBack').addEventListener('click', () => {
      if (busy || batchStage === 'working') return;
      if (batchStage === 'review') {
        batchMessage('credBatchError');
        setBatchStage('settings');
      } else {
        batchDialog.close();
      }
    });
    batchDialog.addEventListener('cancel', (event) => {
      if (busy || batchStage === 'working') event.preventDefault();
    });

    async function reviewBatch() {
      const scope = node('credBatchScope').value;
      const sectionId = scope === 'section' ? node('credBatchSection').value : undefined;
      const shiftId = scope === 'shift' ? node('credBatchShift').value : undefined;
      const forceReissue = root.querySelector('input[name="credBatchMode"]:checked')?.value === 'reissue';
      if (!yearSelect.value || (scope === 'section' && !sectionId) || (scope === 'shift' && !shiftId)) {
        batchMessage('credBatchError', !yearSelect.value ? 'Selecciona un año lectivo.' : scope === 'section' ? 'Selecciona una sección.' : 'Selecciona un turno.');
        return;
      }
      const target = scope === 'school' ? 'Todo el colegio' : scope === 'shift' ? node('credBatchShift').selectedOptions[0]?.textContent : node('credBatchSection').selectedOptions[0]?.textContent;
      setBusy(true);
      node('credBatchSettings').inert = true;
      node('credConfirmBatchBtn').disabled = true;
      batchMessage('credBatchStatus', 'Calculando la emisión…');
      batchAbort = new AbortController();
      try {
        const preview = await api.previewBatches({ academicYearId: yearSelect.value, scope, sectionId, shiftId, forceReissue }, batchAbort.signal);
        if (disposed) return;
        if (!preview.sections.length) {
          batchMessage('credBatchError', forceReissue ? 'El alcance elegido no tiene estudiantes activos.' : 'No hay carnets pendientes de emitir en el alcance elegido.');
          return;
        }
        if (!Number.isInteger(preview.archiveBatchLimit) || preview.archiveBatchLimit < 1) throw failure('unavailable', 'No se pudo confirmar el tamaño de los paquetes.');
        batchDispatch = { scope, forceReissue, target, archiveBatchLimit: preview.archiveBatchLimit, jobs: preview.sections.map((section) => ({ section, key: newUuid(), result: null, error: '' })) };
        node('credBatchReview').innerHTML = `<p class="cred-batch-summary"><strong>${escapeHtml(target)}</strong><span>${preview.sections.length} ${preview.sections.length === 1 ? 'sección' : 'secciones'} · ${preview.totalStudents} ${preview.totalStudents === 1 ? 'estudiante' : 'estudiantes'}</span></p>
          ${forceReissue ? '<p class="impact-note">Los carnets vigentes de estos grupos quedarán revocados al reemitir.</p>' : '<p class="board-meta">Se emitirán los carnets faltantes de los estudiantes activos.</p>'}`;
        setBatchStage('review');
      } catch (err) {
        if (disposed || err?.state === 'cancelled') return;
        batchMessage('credBatchError', err?.message || 'No se pudo calcular la emisión.');
        if (err?.state === 'expired' || err?.state === 'forbidden') handleError(err);
      } finally {
        batchAbort = null;
        if (!disposed) {
          node('credBatchSettings').inert = false;
          node('credConfirmBatchBtn').disabled = false;
          batchMessage('credBatchStatus');
          setBusy(false);
        }
      }
    }

    function renderBatchResult() {
      const completed = batchDispatch.jobs.filter((job) => job.result);
      const pending = batchDispatch.jobs.filter((job) => !job.result);
      const total = completed.reduce((sum, job) => sum + job.result.totalStudents, 0);
      const single = batchDispatch.scope === 'section';
      const parts = [];
      for (let start = 0; start < completed.length; start += batchDispatch.archiveBatchLimit) {
        parts.push(completed.slice(start, start + batchDispatch.archiveBatchLimit).map((job) => job.result.batchId));
      }
      batchDispatch.parts = parts;
      const label = pending.length ? (completed.length ? 'Emisión parcial' : 'Emisión pendiente') : (single ? 'Lote listo' : 'Carnets listos');
      node('credBatchResult').innerHTML = `<p class="cred-batch-summary"><strong>${escapeHtml(batchDispatch.target)}</strong><span>${completed.length} ${completed.length === 1 ? 'sección lista' : 'secciones listas'} · ${total} ${total === 1 ? 'estudiante' : 'estudiantes'}</span></p>
        ${parts.map((ids, index) => `<div class="cred-batch-downloads">
          ${parts.length > 1 ? `<span class="board-meta">Parte ${index + 1} de ${parts.length} · ${ids.length} secciones</span>` : ''}
          <button class="button primary button-primary" type="button" data-batch-format="a4" data-batch-part="${index}">${single ? 'Descargar PDF A4' : 'Descargar ZIP A4'}</button>
          <button class="button secondary button-secondary" type="button" data-batch-format="pvc" data-batch-part="${index}">${single ? 'Descargar para imprenta' : 'Descargar ZIP para imprenta'}</button>
        </div>`).join('')}
        ${!single && completed.length ? `<details class="cred-batch-pending"><summary>Descargar PDF por sección</summary>
          ${completed.map((job) => `<div class="batch-item"><strong>${escapeHtml(batchGroup(job.section))}</strong><div class="batch-actions">
            <button class="button secondary button-secondary" type="button" data-batch-format="a4" data-batch-id="${escapeHtml(job.result.batchId)}">Descargar PDF A4</button>
            <button class="button secondary button-secondary" type="button" data-batch-format="pvc" data-batch-id="${escapeHtml(job.result.batchId)}">Descargar para imprenta</button>
          </div></div>`).join('')}
        </details>` : ''}
        ${pending.length ? `<details class="cred-batch-pending"><summary>${pending.length} ${pending.length === 1 ? 'sección pendiente' : 'secciones pendientes'}</summary>
          <ul>${pending.map((job) => `<li><strong>${escapeHtml(batchGroup(job.section))}</strong>${job.error ? `<span>${escapeHtml(job.error)}</span>` : ''}</li>`).join('')}</ul>
        </details><button class="button secondary button-secondary" type="button" id="credRetryBatch">Reintentar pendientes</button>` : ''}`;
      setBatchStage('result');
      node('credBatchTitle').textContent = label;
    }

    async function issueBatches() {
      if (!batchDispatch || busy) return;
      const { jobs, forceReissue } = batchDispatch;
      const pending = jobs.filter((job) => !job.result);
      setBusy(true);
      setBatchStage('working');
      batchMessage('credBatchError');
      batchAbort = new AbortController();
      try {
        for (const [index, job] of pending.entries()) {
          if (disposed) return;
          batchMessage('credBatchStatus', `${index + 1} de ${pending.length} · ${batchGroup(job.section)}`);
          try {
            const result = await api.createBatch({ sectionId: job.section.sectionId, forceReissue, ...(forceReissue ? {} : { missingOnly: true }) }, job.key, batchAbort.signal);
            if (!result?.batchId) throw failure('unavailable', 'No se confirmó la generación del lote.');
            job.result = result;
            job.error = '';
          } catch (err) {
            if (disposed || err?.state === 'cancelled') return;
            job.error = err?.message || 'No se pudo generar el lote de esta sección.';
            if (['expired', 'forbidden', 'offline', 'unavailable'].includes(err?.state)) {
              if (err?.state === 'expired' || err?.state === 'forbidden') handleError(err);
              break;
            }
          }
        }
        if (disposed) return;
        batchMessage('credBatchStatus');
        renderBatchResult();
        if (jobs.some((job) => job.result)) void loadList(true);
      } finally {
        batchAbort = null;
        if (!disposed) setBusy(false);
      }
    }

    node('credBatchForm').addEventListener('submit', (event) => {
      event.preventDefault();
      if (busy) return;
      batchMessage('credBatchError');
      if (batchStage === 'settings') void reviewBatch();
      if (batchStage === 'review') void issueBatches();
    });

    node('credBatchResult').addEventListener('click', async (event) => {
      if (busy || !batchDispatch) return;
      if (event.target.closest('#credRetryBatch')) {
        await issueBatches();
        return;
      }
      const button = event.target.closest('[data-batch-format]');
      if (!button) return;
      const format = button.dataset.batchFormat;
      const partIndex = Number(button.dataset.batchPart);
      const batchIds = batchDispatch.parts[partIndex];
      const pdfId = button.dataset.batchId || (batchDispatch.scope === 'section' ? batchIds?.[0] : null);
      if (!pdfId && !batchIds?.length) return;
      setBusy(true);
      batchMessage('credBatchError');
      batchMessage('credBatchStatus', pdfId ? 'Preparando PDF…' : 'Preparando ZIP…');
      downloadAbort = new AbortController();
      try {
        if (pdfId) {
          await api.downloadBatchPdf(pdfId, downloadAbort.signal, () => disposed, format === 'pvc');
        } else {
          await api.downloadBatchArchive(batchIds, batchDispatch.scope, format, downloadAbort.signal, () => disposed, batchDispatch.parts.length > 1 ? partIndex + 1 : undefined);
        }
      } catch (err) {
        if (disposed || err?.state === 'cancelled') return;
        batchMessage('credBatchError', err?.message || 'No se pudo descargar el archivo.');
        if (err?.state === 'expired' || err?.state === 'forbidden') handleError(err);
      } finally {
        if (!disposed) {
          batchMessage('credBatchStatus');
          setBusy(false);
        }
      }
    });

    renderStudio();
    initialize();

    return {
      reload: () => loadList(),
      dispose() {
        disposed = true;
        if (activeAbort) activeAbort.abort();
        if (photoAbort) photoAbort.abort();
        if (downloadAbort) downloadAbort.abort();
        if (batchAbort) batchAbort.abort();
        if (historyAbort) historyAbort.abort();
        cleanupTiltMain();
        cleanupTiltLarge();
        if (inspectDialog.open) inspectDialog.close();
        if (batchDialog.open) batchDialog.close();
        if (batchHistory.open) batchHistory.close();
        if (actionDialog.open) actionDialog.close();
        root.replaceChildren();
      },
    };
  }

  return { mount, createClient };
})();
