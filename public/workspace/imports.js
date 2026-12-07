/* Attendance roster import & row-by-row review (ST-07 revision 01) connected to authenticated school APIs. */
var SchoolImports = (function () {
  'use strict';

  const escape = value => String(value == null ? '' : value).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  const object = value => value && typeof value === 'object' && !Array.isArray(value);
  const failure = (state, extra) => Object.assign(new Error(state), { state }, extra || {});

  const MAX_BYTES = 10 * 1024 * 1024;
  const ALLOWED_EXT = /\.(csv|xlsx)$/i;
  const MACRO_EXT = /\.(xlsm|xlsb|xltm|xlam|docm|dotm|pptm|vbs|js|exe|bat|cmd)$/i;

  const TARGET_FIELDS = [
    { key: 'student_code', label: 'Código del estudiante', desc: 'Identificador único institucional tratado como texto', required: true, aliases: ['student_code', 'codigo', 'código', 'cod_estudiante', 'codigo_estudiante', 'id_estudiante', 'code', 'cod_matricula', 'codigo_matricula', 'cod_alumno'], smartMatch: (t) => /\b(cod|codigo|matricula|id)\b/.test(t) && !/\b(doc|dni|secc|grado|aula)\b/.test(t) },
    { key: 'given_names', label: 'Nombres', desc: 'Conserva acentos y formato original', required: true, aliases: ['given_names', 'nombres', 'nombre', 'first_name', 'nombre_del_escolar', 'nombres_estudiante', 'nombres_alumno'], smartMatch: (t) => /\b(nombre|nombres)\b/.test(t) && !/\b(apellido|apoderado|familiar|seccion|grado)\b/.test(t) },
    { key: 'family_names', label: 'Apellidos', desc: 'Apellidos completos del estudiante', required: true, aliases: ['family_names', 'apellidos', 'apellido', 'last_name', 'apellidos_completos', 'apellidos_estudiante', 'apellidos_alumno'], smartMatch: (t) => /\b(apellido|apellidos)\b/.test(t) && !/\b(apoderado|familiar)\b/.test(t) },
    { key: 'level', label: 'Nivel', desc: 'Primaria o Secundaria según catálogo', required: true, aliases: ['level', 'nivel', 'nivel_educativo', 'nivel_educ'], smartMatch: (t) => /\b(nivel|educ|modalidad)\b/.test(t) },
    { key: 'grade', label: 'Grado', desc: 'Grado escolar (acepta 1ro, 1°, Primero, etc.)', required: true, aliases: ['grade', 'grado', 'grado_escolar'], smartMatch: (t) => /\b(grado)\b/.test(t) },
    { key: 'section', label: 'Sección', desc: 'Sección anual; se crea automáticamente si es nueva', required: true, aliases: ['section', 'seccion', 'sección', 'aula', 'aula_letra', 'letra', 'salon'], smartMatch: (t) => /\b(seccion|secc|aula|salon|letra)\b/.test(t) },
    { key: 'document_number', label: 'Documento (DNI)', desc: 'Dato opcional de identificación', required: false, aliases: ['document_number', 'dni', 'documento', 'nro_documento', 'num_documento', 'nro_doc', 'num_doc', 'doc_identidad'], smartMatch: (t) => /\b(dni|doc|documento|identidad)\b/.test(t) && !/\b(tipo)\b/.test(t) },
    { key: 'document_type', label: 'Tipo de documento', desc: 'Opcional; conserva el tipo actual si se omite', required: false, aliases: ['document_type', 'tipo_documento', 'tipo_doc'], smartMatch: (t) => /\b(tipo)\b/.test(t) && /\b(doc|documento)\b/.test(t) },
    { key: 'shift', label: 'Turno (verificación)', desc: 'Opcional; se valida contra el nivel y turno del colegio', required: false, aliases: ['shift', 'turno', 'turno_escolar', 'jornada'], smartMatch: (t) => /\b(turno|jornada|horario)\b/.test(t) },
    { key: 'academic_year', label: 'Año lectivo (verificación)', desc: 'Opcional; verifica que coincida con el año elegido', required: false, aliases: ['academic_year', 'anio', 'año', 'ano', 'periodo', 'anio_lectivo'], smartMatch: (t) => /\b(anio|ano|periodo|lectivo)\b/.test(t) },
  ];

  const icon = name => `<svg class="icon" viewBox="0 0 24 24" aria-hidden="true">${{
    back: '<path d="M19 12H5m6-6-6 6 6 6"/>',
    upload: '<path d="M12 16V4m-5 5 5-5 5 5M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3"/>',
    sheet: '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5M8 13h8M8 17h8M11 13v4"/>',
    check: '<path d="m5 12.5 4.5 4.5L19 7.5"/>',
    alert: '<circle cx="12" cy="12" r="9"/><path d="M12 8v5M12 16.5h.01"/>',
    close: '<path d="m18 6-12 12M6 6l12 12"/>',
    download: '<path d="M12 4v12m-5-5 5 5 5-5M4 18v1a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-1"/>',
    shield: '<path d="m12 3 7 3v6c0 4.5-3 7.5-7 9-4-1.5-7-4.5-7-9V6z"/><path d="m9.5 12.2 1.8 1.8 3.6-4"/>',
  }[name] || ''}</svg>`;

  function normalizeHeader(value) {
    return String(value || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[\s\-]+/g, '_')
      .trim()
      .toLowerCase();
  }

  function formatBytes(bytes) {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  }

  function newUuid() {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return crypto.randomUUID();
    }
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => {
      const r = (Math.random() * 16) | 0;
      return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
    });
  }

  function csvSafeCell(value) {
    const str = String(value == null ? '' : value);
    const neutralized = /^[\s\u0000-\u001F\uFEFF]*[=+\-@|%]/.test(str) ? `'${str}` : str;
    return `"${neutralized.replace(/"/g, '""')}"`;
  }

  function createClient(fetcher, schoolId) {
    async function parseResponse(response) {
      if (response.status === 401) throw failure('expired');
      if (response.status === 403) throw failure('forbidden');
      let body = null;
      try {
        body = await response.json();
      } catch {
        throw failure('unavailable');
      }
      if (!response.ok) {
        const message = object(body) && object(body.error) ? String(body.error.message || '') : '';
        const code = object(body) && object(body.error) ? String(body.error.code || '') : '';
        if (response.status === 409) throw failure('conflict', { message, code });
        if (response.status === 422 || response.status === 400) throw failure('validation', { message, code });
        if (response.status === 404) throw failure('not_found', { message, code });
        throw failure('unavailable', { message, code });
      }
      return body;
    }

    async function send(url, init) {
      let response;
      try {
        response = await fetcher(url, { credentials: 'same-origin', cache: 'no-store', ...init });
      } catch (error) {
        throw failure(error && error.name === 'AbortError' ? 'cancelled' : 'offline');
      }
      return parseResponse(response);
    }

    return {
      loadYears(signal) {
        return send(`/api/v1/academic-years?${new URLSearchParams({ schoolId, limit: '100' })}`, {
          method: 'GET',
          headers: { Accept: 'application/json' },
          signal,
        }).then(data => (Array.isArray(data && data.items) ? data.items : []));
      },
      inspectFile(file, signal) {
        const form = new FormData();
        form.append('file', file);
        return send(`/api/v1/imports/inspect?${new URLSearchParams({ schoolId })}`, {
          method: 'POST',
          headers: { Accept: 'application/json' },
          body: form,
          signal,
        });
      },
      previewImport({ file, academicYearId, effectiveDate, columnMapping }, signal) {
        const form = new FormData();
        form.append('file', file);
        form.append('academicYearId', academicYearId);
        if (effectiveDate) form.append('effectiveDate', effectiveDate);
        if (columnMapping && Object.keys(columnMapping).length) {
          form.append('columnMapping', JSON.stringify(columnMapping));
        }
        return send(`/api/v1/imports/preview?${new URLSearchParams({ schoolId })}`, {
          method: 'POST',
          headers: { Accept: 'application/json' },
          body: form,
          signal,
        });
      },
      commitImport(jobId, selectedRowKeys, idempotencyKey, signal) {
        const payload = selectedRowKeys ? { selectedRowKeys } : {};
        return send(`/api/v1/imports/${encodeURIComponent(jobId)}/commit?${new URLSearchParams({ schoolId })}`, {
          method: 'POST',
          headers: {
            Accept: 'application/json',
            'Content-Type': 'application/json',
            'Idempotency-Key': idempotencyKey,
          },
          body: JSON.stringify(payload),
          signal,
        });
      },
    };
  }

  function mount(options) {
    const { root, schoolId, initialYearId, onAccessFailure, onBackToRoster } = options;
    const api = createClient(options.fetcher || window.fetch.bind(window), schoolId);
    const node = id => root.querySelector(`#${id}`);

    let disposed = false;
    let blocked = false;
    let busy = false;
    let generation = 0;
    let controller = null;
    let years = [];
    let selectedFile = null;
    let detectedHeaders = [];
    let detectedSamples = {};
    let inspectedRowCount = 0;
    let currentStep = 1;
    let previewData = null;
    let commitData = null;
    let committedYearId = '';
    let currentFilter = 'all';
    let selectedKeys = new Set();
    let pendingCommitKey = null;
    let bannerActionHandler = null;
    let activeLoader = null;
    const mappingStorageKey = `asistencia_v3_roster_map_${schoolId}`;

    function clearLoader() {
      if (activeLoader) { activeLoader.stop(); activeLoader = null; }
      const slot = node('impLoaderSlot');
      if (slot) { slot.innerHTML = ''; slot.hidden = true; }
    }

    function showLoader(opts) {
      clearLoader();
      const slot = node('impLoaderSlot');
      if (!slot || typeof ImportKit === 'undefined') return;
      slot.hidden = false;
      activeLoader = ImportKit.createLoader(slot, opts);
    }

    root.innerHTML = `<div class="school-imports">
      <div class="import-topbar">
        <button class="button button-secondary" type="button" id="impBackToRoster">${icon('back')}Volver al padrón</button>
      </div>
      <div id="impBanner" class="import-banner" role="alert" hidden>
        ${icon('alert')}
        <div class="import-banner-copy">
          <strong id="impBannerTitle"></strong>
          <p id="impBannerDesc"></p>
        </div>
        <button class="button button-secondary" type="button" id="impBannerAction" hidden></button>
      </div>
      <section class="import-board" aria-label="Flujo de importación de padrón">
        <ol class="step-rail" aria-label="Pasos de importación">
          <li class="step-item is-current" id="impStep1" aria-current="step">
            <span class="step-marker" aria-hidden="true">1</span>
            <span class="step-copy"><strong>Archivo y año</strong></span>
          </li>
          <li class="step-item" id="impStep2">
            <span class="step-marker" aria-hidden="true">2</span>
            <span class="step-copy"><strong>Mapeo de columnas</strong><small>Equivalencia de campos</small></span>
          </li>
          <li class="step-item" id="impStep3">
            <span class="step-marker" aria-hidden="true">3</span>
            <span class="step-copy"><strong>Revisión y confirmación</strong><small>Diagnóstico por fila</small></span>
          </li>
        </ol>
        <div class="import-layout">
          <div class="import-main">
            <div id="impLoaderSlot" hidden></div>
            <section id="impPanel1" class="step-panel" aria-labelledby="impUploadHeading">
              <header class="panel-heading">
                <h2 id="impUploadHeading">Seleccionar año y archivo</h2>
                <p>Selecciona el año lectivo y sube el archivo del padrón.</p>
              </header>
              <form id="impUploadForm" novalidate>
                <div class="import-year-field">
                  <label class="form-field">
                    Año lectivo
                    <select id="impYear" name="academicYearId" required>
                      <option value="">Cargando años lectivos...</option>
                    </select>
                    <span class="field-hint">Solo se habilita la carga para años lectivos abiertos.</span>
                    <span class="field-error" id="impErrorYear" role="alert" hidden></span>
                  </label>
                </div>
                <div class="upload-section">
                  <div class="ik-template-row">
                    <span class="upload-label">Archivo del padrón</span>
                    <button class="button button-secondary" type="button" id="impDownloadTemplateBtn">${icon('download')}Descargar plantilla Excel (.xlsx)</button>
                  </div>
                  <div id="impDropZone" class="upload-zone" tabindex="0" role="region" aria-label="Área para cargar archivo del padrón">
                    <input id="impFileInput" class="sr-only" type="file" accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet">
                    <span class="upload-icon">${icon('sheet')}</span>
                    <div class="upload-copy">
                      <h3>Arrastra el archivo aquí o selecciónalo desde tu equipo</h3>
                      <p>Formatos admitidos: CSV UTF-8 o Excel (.xlsx) sin macros ni fórmulas. Hasta 10 MB y 5 000 filas.</p>
                    </div>
                    <button class="button button-secondary" type="button" id="impPickFileBtn">${icon('upload')}Seleccionar archivo</button>
                  </div>
                  <div id="impFileCard" class="selected-file" hidden>
                    <span class="selected-file-icon">${icon('sheet')}</span>
                    <div class="selected-file-meta">
                      <strong id="impFileName"></strong>
                      <span id="impFileInfo"></span>
                    </div>
                    <button class="icon-button" type="button" id="impRemoveFileBtn" aria-label="Quitar archivo seleccionado">${icon('close')}</button>
                  </div>
                  <p class="field-error" id="impErrorFile" role="alert" hidden></p>
                </div>
                <footer class="step-footer">
                  <button class="button button-quiet" type="button" id="impCancelBtn">Cancelar</button>
                  <button class="button button-primary" type="submit" id="impToMappingBtn" disabled>Continuar al mapeo</button>
                </footer>
              </form>
            </section>

            <section id="impPanel2" class="step-panel" aria-labelledby="impMappingHeading" hidden>
              <header class="panel-heading">
                <h2 id="impMappingHeading">Mapeo de columnas</h2>
                <p>El sistema detecta automáticamente las columnas compatibles y muestra ejemplos reales de tu archivo. Solo corrige si hace falta.</p>
              </header>
              <div id="impAutoMatchBanner" class="ik-auto-banner" hidden></div>
              <form id="impMappingForm" novalidate>
                <table class="mapping-table" aria-label="Correspondencia entre campos del padrón y columnas del archivo">
                  <thead>
                    <tr>
                      <th scope="col">Campo del sistema</th>
                      <th scope="col">Requisito</th>
                      <th scope="col">Columna del archivo</th>
                    </tr>
                  </thead>
                  <tbody id="impMappingBody"></tbody>
                </table>
                <p class="field-error" id="impErrorMapping" role="alert" hidden></p>
                <p class="mapping-note">Si tu archivo incluye turno o año lectivo, se verificará que coincidan con el catálogo del colegio antes de guardar.</p>
                <footer class="step-footer">
                  <button class="button button-secondary" type="button" id="impBackToUploadBtn">Volver al archivo</button>
                  <button class="button button-primary" type="submit" id="impToReviewBtn">Validar y revisar filas</button>
                </footer>
              </form>
            </section>

            <section id="impPanel3" class="step-panel" aria-labelledby="impReviewHeading" hidden>
              <header class="panel-heading">
                <h2 id="impReviewHeading">Revisión por fila antes de confirmar</h2>
                <p>Todavía no se ha guardado ningún cambio. Revisa altas, coincidencias, diferencias de sección y rechazos.</p>
              </header>
              <div class="ik-review-tools">
                <div class="classification-bar" role="tablist" aria-label="Filtrar diagnóstico por tipo de resultado">
                  <button class="class-tab is-active" type="button" role="tab" aria-selected="true" data-filter="all">Todas <span class="tab-count" id="impCountAll">0</span></button>
                  <button class="class-tab" type="button" role="tab" aria-selected="false" data-filter="CREATE">Altas <span class="tab-count" id="impCountCreate">0</span></button>
                  <button class="class-tab" type="button" role="tab" aria-selected="false" data-filter="MATCH">Coincidencias <span class="tab-count" id="impCountMatch">0</span></button>
                  <button class="class-tab" type="button" role="tab" aria-selected="false" data-filter="DIFF">Diferencias <span class="tab-count" id="impCountDiff">0</span></button>
                  <button class="class-tab" type="button" role="tab" aria-selected="false" data-filter="REJECT">Rechazadas <span class="tab-count" id="impCountReject">0</span></button>
                </div>
                <button class="button button-secondary" type="button" id="impDownloadRejectedBtn" hidden>${icon('download')}Descargar rechazadas (.xlsx)</button>
              </div>
              <details class="section-totals" id="impSectionTotals">
                <summary>Totales por sección resuelta</summary>
                <div class="section-totals-body" id="impSectionTotalsBody"></div>
              </details>
              <div class="table-scroll">
                <table class="review-table" aria-label="Diagnóstico fila por fila del padrón">
                  <thead>
                    <tr>
                      <th scope="col" class="col-check"><input type="checkbox" id="impSelectAllRows" aria-label="Seleccionar todas las filas válidas" disabled></th>
                      <th scope="col" class="col-num">Fila</th>
                      <th scope="col">Código e identidad</th>
                      <th scope="col">Sección resuelta</th>
                      <th scope="col">Diagnóstico</th>
                    </tr>
                  </thead>
                  <tbody id="impReviewBody"></tbody>
                </table>
              </div>
              <footer class="step-footer step-footer-review">
                <button class="button button-secondary" type="button" id="impBackToMappingBtn">Volver al mapeo</button>
                <div class="confirm-group">
                  <label class="partial-option"><input type="checkbox" id="impPartialToggle">Confirmar solo filas válidas seleccionadas</label>
                  <button class="button button-primary" type="button" id="impOpenConfirmBtn" disabled>Confirmar importación</button>
                </div>
              </footer>
            </section>

            <section id="impPanel4" class="step-panel" aria-labelledby="impResultHeading" hidden>
              <div class="result-header">
                <span class="result-check">${icon('check')}</span>
                <div>
                  <h2 id="impResultHeading">Importación confirmada</h2>
                  <p id="impResultCopy">El servidor confirmó el lote y registró el informe auditable. Los estudiantes no incluidos en el archivo conservan su estado actual.</p>
                </div>
              </div>
              <dl class="result-ledger" aria-label="Resumen confirmado del lote">
                <div><dt>Creados</dt><dd id="impResCreated">0</dd></div>
                <div><dt>Actualizados</dt><dd id="impResUpdated">0</dd></div>
                <div><dt>Sin cambios</dt><dd id="impResMatched">0</dd></div>
                <div><dt>Omitidos</dt><dd id="impResSkipped">0</dd></div>
                <div><dt>Rechazados</dt><dd id="impResRejected">0</dd></div>
              </dl>
              <footer class="step-footer">
                <button class="button button-secondary" type="button" id="impDownloadReportBtn">${icon('download')}Descargar informe</button>
                <button class="button button-primary" type="button" id="impGoRosterBtn">Ver padrón actualizado</button>
              </footer>
            </section>
          </div>

        </div>
      </section>
      <dialog class="import-confirm-dialog" id="impConfirmDialog" aria-labelledby="impConfirmTitle" aria-describedby="impConfirmDesc">
        <form method="dialog">
          <header class="dialog-header">
            <h2 id="impConfirmTitle">Confirmar importación del padrón</h2>
            <p id="impConfirmDesc">Se aplicarán únicamente las filas válidas seleccionadas dentro del año lectivo elegido. Las filas rechazadas quedarán registradas en el informe sin modificar el padrón.</p>
          </header>
          <div class="dialog-content">
            <dl class="review-list">
              <div><dt>Año lectivo</dt><dd id="impDlgYear">—</dd></div>
              <div><dt>Archivo</dt><dd id="impDlgFile">—</dd></div>
              <div><dt>Alcance</dt><dd id="impDlgScope">—</dd></div>
            </dl>
          </div>
          <footer class="dialog-footer">
            <button class="button button-quiet" type="submit" value="cancel">Revisar de nuevo</button>
            <button class="button button-primary" type="submit" value="confirm" id="impDlgConfirmBtn">Aplicar cambios</button>
          </footer>
        </form>
      </dialog>
    </div>`;

    const yearSelect = node('impYear');
    const dropZone = node('impDropZone');
    const fileInput = node('impFileInput');
    const pickFileBtn = node('impPickFileBtn');
    const fileCard = node('impFileCard');
    const fileNameEl = node('impFileName');
    const fileInfoEl = node('impFileInfo');
    const removeFileBtn = node('impRemoveFileBtn');
    const errorYear = node('impErrorYear');
    const errorFile = node('impErrorFile');
    const errorMapping = node('impErrorMapping');
    const toMappingBtn = node('impToMappingBtn');
    const toReviewBtn = node('impToReviewBtn');
    const mappingBody = node('impMappingBody');
    const reviewBody = node('impReviewBody');
    const totalsBody = node('impSectionTotalsBody');
    const selectAllRows = node('impSelectAllRows');
    const partialToggle = node('impPartialToggle');
    const openConfirmBtn = node('impOpenConfirmBtn');
    const confirmDialog = node('impConfirmDialog');
    const banner = node('impBanner');
    const bannerTitle = node('impBannerTitle');
    const bannerDesc = node('impBannerDesc');
    const bannerAction = node('impBannerAction');

    function selectedYearObject() {
      return years.find(y => y.id === yearSelect.value) || null;
    }

    function isSelectedYearClosed() {
      const y = selectedYearObject();
      return Boolean(y && y.status === 'CLOSED');
    }

    function showBanner(title, desc, opts = {}) {
      bannerTitle.textContent = title;
      bannerDesc.textContent = desc;
      banner.classList.toggle('is-neutral', Boolean(opts.neutral));
      bannerActionHandler = opts.onAction || null;
      if (opts.actionLabel && bannerActionHandler) {
        bannerAction.textContent = opts.actionLabel;
        bannerAction.hidden = false;
      } else {
        bannerAction.hidden = true;
      }
      banner.hidden = false;
    }

    function hideBanner() {
      banner.hidden = true;
      bannerActionHandler = null;
    }

    function setStep(step) {
      currentStep = step;
      for (const n of [1, 2, 3, 4]) {
        node(`impPanel${n}`).hidden = n !== step;
      }
      [1, 2, 3].forEach(num => {
        const el = node(`impStep${num}`);
        el.classList.toggle('is-current', num === step);
        el.classList.toggle('is-done', num < step || step === 4);
        if (num === step) el.setAttribute('aria-current', 'step');
        else el.removeAttribute('aria-current');
      });
    }

    function updateUploadControls() {
      const closed = isSelectedYearClosed();
      pickFileBtn.disabled = blocked || busy || closed || !years.length;
      toMappingBtn.disabled = blocked || busy || closed || !selectedFile || !yearSelect.value;
    }

    function handleAccessOrNetworkError(err, fallbackTitle, retryAction) {
      if (disposed || err.state === 'cancelled') return;
      if (err.state === 'expired' || err.state === 'forbidden') {
        blocked = true;
        updateUploadControls();
        if (onAccessFailure) onAccessFailure(err.state);
        return;
      }
      if (err.state === 'offline') {
        showBanner('Sin conexión', 'Restablece la conexión a internet para continuar con la importación.', {
          actionLabel: retryAction ? 'Reintentar' : '',
          onAction: retryAction,
        });
        return;
      }
      showBanner(fallbackTitle, err.message || 'El servidor no pudo completar la operación. Intenta nuevamente.', {
        actionLabel: retryAction ? 'Reintentar' : '',
        onAction: retryAction,
      });
    }

    function updateMappingBannerAndHints() {
      let missingReq = 0;
      let matchedCount = 0;
      for (const field of TARGET_FIELDS) {
        const select = mappingBody.querySelector(`select[name="map_${field.key}"]`);
        const val = select ? select.value.trim() : '';
        if (val) matchedCount++;
        else if (field.required) missingReq++;
        const hintEl = mappingBody.querySelector(`[data-sample-for="${field.key}"]`);
        if (hintEl) {
          const hint = typeof ImportKit !== 'undefined' ? ImportKit.formatSampleHint(detectedSamples, val) : '';
          hintEl.textContent = hint;
          hintEl.hidden = !hint;
        }
      }
      const bannerEl = node('impAutoMatchBanner');
      if (!bannerEl) return;
      if (missingReq === 0) {
        bannerEl.className = 'ik-auto-banner';
        bannerEl.textContent = `Listo: se asignaron ${matchedCount} columnas automáticamente (todos los campos obligatorios cubiertos). Revisa las muestras y pulsa «Validar y revisar filas».`;
        bannerEl.hidden = false;
      } else {
        bannerEl.className = 'ik-auto-banner is-partial';
        bannerEl.textContent = `Se detectaron ${matchedCount} columnas automáticamente. Faltan ${missingReq} ${missingReq === 1 ? 'campo obligatorio' : 'campos obligatorios'} por elegir.`;
        bannerEl.hidden = false;
      }
    }

    function renderMappingTable() {
      let matched = { mapping: {}, sources: {} };
      if (typeof ImportKit !== 'undefined') {
        const saved = ImportKit.loadSavedMapping(mappingStorageKey, detectedHeaders);
        matched = ImportKit.autoMatchHeaders(detectedHeaders, TARGET_FIELDS, saved);
      } else {
        const normalizedHeaders = detectedHeaders.map(h => ({ raw: h, norm: normalizeHeader(h) }));
        for (const field of TARGET_FIELDS) {
          const auto = normalizedHeaders.find(h => field.aliases.includes(h.norm));
          if (auto) { matched.mapping[field.key] = auto.raw; matched.sources[field.key] = 'auto'; }
        }
      }

      mappingBody.innerHTML = TARGET_FIELDS.map(field => {
        const selectedCol = matched.mapping[field.key] || '';
        const source = matched.sources[field.key] || '';
        const pillHtml = source === 'saved'
          ? '<span class="ik-match-pill is-saved">Recordado</span>'
          : source === 'auto'
            ? '<span class="ik-match-pill is-auto">Detectado</span>'
            : field.required
              ? '<span class="ik-match-pill is-missing">Elegir</span>'
              : '';
        const optionsHtml = ['<option value="">No mapear / seleccionar columna</option>']
          .concat(detectedHeaders.map(h => `<option value="${escape(h)}"${selectedCol === h ? ' selected' : ''}>${escape(h)}</option>`))
          .join('');
        const sampleText = typeof ImportKit !== 'undefined' ? ImportKit.formatSampleHint(detectedSamples, selectedCol) : '';
        return `<tr>
          <td>
            <span class="mapping-field-name">${escape(field.label)}${pillHtml}</span>
            <span class="mapping-field-desc">${escape(field.desc)}</span>
          </td>
          <td><span class="mapping-req ${field.required ? 'is-required' : 'is-optional'}">${field.required ? 'Obligatorio' : 'Opcional'}</span></td>
          <td>
            <select class="mapping-select" name="map_${escape(field.key)}" aria-label="Columna del archivo para ${escape(field.label)}">${optionsHtml}</select>
            <span class="ik-sample-hint" data-sample-for="${escape(field.key)}"${sampleText ? '' : ' hidden'}>${escape(sampleText)}</span>
          </td>
        </tr>`;
      }).join('');
      updateMappingBannerAndHints();
    }

    function collectColumnMapping() {
      const mapping = {};
      const missing = [];
      for (const field of TARGET_FIELDS) {
        const select = mappingBody.querySelector(`select[name="map_${field.key}"]`);
        const val = select ? select.value.trim() : '';
        if (val) mapping[field.key] = val;
        else if (field.required) missing.push(field.label);
      }
      return { mapping, missing };
    }

    function validPreviewRows() {
      if (!previewData || !Array.isArray(previewData.rows)) return [];
      return previewData.rows.filter(r => r.action !== 'REJECT');
    }

    function updateConfirmButtonState() {
      const valid = validPreviewRows();
      const partial = partialToggle.checked;
      const count = partial ? selectedKeys.size : valid.length;
      openConfirmBtn.disabled = blocked || busy || !previewData || count === 0;
      selectAllRows.disabled = blocked || busy || valid.length === 0;
      selectAllRows.checked = valid.length > 0 && selectedKeys.size === valid.length;
      selectAllRows.indeterminate = selectedKeys.size > 0 && selectedKeys.size < valid.length;
    }

    function describeRowDiagnosis(row) {
      const d = row.details || {};
      if (row.action === 'CREATE') {
        return {
          cls: 'is-create',
          badge: 'Alta',
          detail: d.studentAction === 'CREATE'
            ? `Nuevo estudiante y asignación en ${d.sectionName || 'sección'}`
            : `Asignación nueva en ${d.sectionName || 'sección'} para estudiante existente`,
        };
      }
      if (row.action === 'MATCH') {
        return { cls: 'is-match', badge: 'Coincide', detail: 'Sin cambios en identidad ni sección' };
      }
      if (row.action === 'DIFF') {
        if (d.changeKind === 'SECTION_DIFF') {
          return {
            cls: 'is-diff',
            badge: 'Cambio de sección',
            detail: `${d.previousSectionName || 'Sección previa'} → ${d.sectionName || 'Nueva sección'} desde ${d.effectiveDate || previewData.effectiveDate || ''}`,
          };
        }
        if (d.changeKind === 'BOTH') {
          return {
            cls: 'is-diff',
            badge: 'Datos y sección',
            detail: `Actualiza datos y cambia ${d.previousSectionName || ''} → ${d.sectionName || ''} desde ${d.effectiveDate || previewData.effectiveDate || ''}`,
          };
        }
        return { cls: 'is-diff', badge: 'Actualización', detail: 'Actualiza datos de identidad en la misma sección' };
      }
      return { cls: 'is-reject', badge: 'Rechazada', detail: row.validationError || 'Fila inválida' };
    }

    function renderReviewRows() {
      if (!previewData) return;
      const rows = Array.isArray(previewData.rows) ? previewData.rows : [];
      const filtered = currentFilter === 'all' ? rows : rows.filter(r => r.action === currentFilter);

      if (!filtered.length) {
        reviewBody.innerHTML = `<tr><td colspan="5"><div class="review-empty" role="status">
          <h3>Sin filas en esta categoría</h3>
          <p>No se encontraron filas clasificadas con el filtro seleccionado.</p>
        </div></td></tr>`;
        updateConfirmButtonState();
        return;
      }

      reviewBody.innerHTML = filtered.map(row => {
        const raw = row.rawData || {};
        const d = row.details || {};
        const isReject = row.action === 'REJECT';
        const checked = !isReject && selectedKeys.has(row.rowKey);
        const fullName = [raw.family_names, raw.given_names].filter(Boolean).join(', ') || 'Sin nombre';
        const codeMeta = [raw.student_code || row.rowKey, raw.document_number ? `${raw.document_type || 'DNI'} ${raw.document_number}` : ''].filter(Boolean).join(' · ');
        const secMain = d.sectionName ? `${d.gradeName || ''} · ${d.sectionName}` : [raw.level, raw.grade, raw.section].filter(Boolean).join(' / ') || '—';
        const secSub = [d.shiftName ? `${d.levelName || ''} · Turno ${d.shiftName}` : '', d.willCreateSection ? 'Sección nueva' : ''].filter(Boolean).join(' · ');
        const diag = describeRowDiagnosis(row);

        return `<tr>
          <td class="col-check">
            <input type="checkbox" data-row-key="${escape(row.rowKey)}" ${checked ? 'checked' : ''} ${isReject ? 'disabled' : ''} aria-label="Seleccionar fila ${escape(row.rowIndex)}">
          </td>
          <td class="col-num">${escape(row.rowIndex)}</td>
          <td>
            <span class="row-student-name">${escape(fullName)}</span>
            <span class="row-student-code">${escape(codeMeta)}</span>
          </td>
          <td>
            <span class="row-section-main">${escape(secMain)}</span>
            ${secSub ? `<span class="row-section-sub">${escape(secSub)}</span>` : ''}
          </td>
          <td>
            <span class="diag-badge ${diag.cls}">${escape(diag.badge)}</span>
            <span class="diag-detail">${escape(diag.detail)}</span>
          </td>
        </tr>`;
      }).join('');

      updateConfirmButtonState();
    }

    function renderPreview(data) {
      previewData = data;
      commitData = null;
      committedYearId = '';
      pendingCommitKey = newUuid();
      currentFilter = 'all';
      selectedKeys = new Set(validPreviewRows().map(r => r.rowKey));
      partialToggle.checked = false;

      node('impCountAll').textContent = String(data.totalRows ?? 0);
      node('impCountCreate').textContent = String(data.createdRows ?? 0);
      node('impCountMatch').textContent = String(data.matchedRows ?? 0);
      node('impCountDiff').textContent = String(data.diffRows ?? 0);
      node('impCountReject').textContent = String(data.rejectedRows ?? 0);
      const dlRejectBtn = node('impDownloadRejectedBtn');
      if (dlRejectBtn) dlRejectBtn.hidden = !(Number(data.rejectedRows || 0) > 0);

      for (const tab of root.querySelectorAll('.class-tab')) {
        const active = tab.dataset.filter === 'all';
        tab.classList.toggle('is-active', active);
        tab.setAttribute('aria-selected', String(active));
      }

      const totals = Array.isArray(data.sectionTotals) ? data.sectionTotals : [];
      const newSectionsCount = totals.filter(t => t.willCreate).length;
      const totalsEl = node('impSectionTotals');
      if (totalsEl) {
        const summaryEl = totalsEl.querySelector('summary');
        if (summaryEl) {
          summaryEl.textContent = newSectionsCount > 0
            ? `Totales por sección resuelta (${newSectionsCount} ${newSectionsCount === 1 ? 'sección nueva se creará' : 'secciones nuevas se crearán'} al confirmar)`
            : 'Totales por sección resuelta';
        }
        totalsEl.open = newSectionsCount > 0;
      }
      if (!totals.length) {
        totalsBody.innerHTML = '<p class="mapping-note">No hay filas válidas asignables a secciones en este archivo.</p>';
      } else {
        totalsBody.innerHTML = `${newSectionsCount > 0 ? `<p class="mapping-note">Las secciones marcadas como <strong>Sección nueva</strong> no existen todavía en el colegio y se crearán automáticamente de forma ordenada al confirmar.</p>` : ''}<table class="totals-table">
          <thead>
            <tr>
              <th scope="col">Sección</th>
              <th scope="col">Turno</th>
              <th scope="col">Altas</th>
              <th scope="col">Coinciden</th>
              <th scope="col">Diferencias</th>
              <th scope="col">Total</th>
            </tr>
          </thead>
          <tbody>
            ${totals.map(t => `<tr>
              <td>${escape(`${t.levelName} · ${t.gradeName} · ${t.sectionName}`)}${t.willCreate ? ' <span class="diag-badge is-create">Sección nueva</span>' : ''}</td>
              <td>${escape(t.shiftName)}</td>
              <td>${escape(t.createCount)}</td>
              <td>${escape(t.matchCount)}</td>
              <td>${escape(t.diffCount)}</td>
              <td><strong>${escape(t.total)}</strong></td>
            </tr>`).join('')}
          </tbody>
        </table>`;
      }

      renderReviewRows();
      setStep(3);
      if (data.rejectedRows > 0 && validPreviewRows().length === 0) {
        showBanner('Todas las filas fueron rechazadas', 'Corrige el archivo o el mapeo de columnas antes de continuar. No hay filas válidas para confirmar.', {
          actionLabel: 'Volver al mapeo',
          onAction: () => { hideBanner(); setStep(2); },
        });
      }
    }

    function renderCommitResult(result) {
      commitData = result;
      node('impResCreated').textContent = String(result.createdCount ?? 0);
      node('impResUpdated').textContent = String(result.updatedCount ?? 0);
      node('impResMatched').textContent = String(result.matchedCount ?? 0);
      node('impResSkipped').textContent = String(result.skippedCount ?? 0);
      node('impResRejected').textContent = String(result.rejectedCount ?? 0);
      const copyEl = node('impResultCopy');
      if (copyEl) {
        const extra = Number(result.createdSectionsCount || 0) > 0
          ? ` Se crearon automáticamente ${result.createdSectionsCount} ${result.createdSectionsCount === 1 ? 'sección nueva' : 'secciones nuevas'}.`
          : '';
        copyEl.textContent = `El servidor confirmó el lote y registró el informe auditable.${extra} Los estudiantes no incluidos en el archivo conservan su estado actual.`;
      }
      hideBanner();
      setStep(4);
    }

    function acceptFile(file) {
      errorFile.hidden = true;
      hideBanner();
      if (!file) return;

      if (MACRO_EXT.test(file.name)) {
        selectedFile = null;
        fileCard.hidden = true;
        errorFile.textContent = 'Archivo bloqueado por seguridad: no se admiten archivos con macros o ejecutables.';
        errorFile.hidden = false;
        updateUploadControls();
        return;
      }
      if (!ALLOWED_EXT.test(file.name)) {
        selectedFile = null;
        fileCard.hidden = true;
        errorFile.textContent = 'Formato no permitido. Selecciona un archivo CSV UTF-8 (.csv) o Excel (.xlsx) sin macros.';
        errorFile.hidden = false;
        updateUploadControls();
        return;
      }
      if (file.size === 0 || file.size > MAX_BYTES) {
        selectedFile = null;
        fileCard.hidden = true;
        errorFile.textContent = 'El archivo está vacío o excede el límite máximo de 10 MB.';
        errorFile.hidden = false;
        updateUploadControls();
        return;
      }

      selectedFile = file;
      detectedHeaders = [];
      inspectedRowCount = 0;
      fileNameEl.textContent = file.name;
      fileInfoEl.textContent = formatBytes(file.size);
      fileCard.hidden = false;
      updateUploadControls();
    }

    function setBusy(nextBusy) {
      busy = nextBusy;
      if (disposed) return;
      const backUpload = node('impBackToUploadBtn');
      const backMapping = node('impBackToMappingBtn');
      if (backUpload) backUpload.disabled = busy;
      if (backMapping) backMapping.disabled = busy;
      if (removeFileBtn) removeFileBtn.disabled = busy;
      updateUploadControls();
      updateConfirmButtonState();
    }

    async function runInspectAndGoMapping() {
      if (disposed || busy || blocked || !selectedFile) return;
      errorYear.hidden = true;
      errorFile.hidden = true;
      hideBanner();

      if (!yearSelect.value) {
        errorYear.textContent = 'Selecciona un año lectivo abierto antes de continuar.';
        errorYear.hidden = false;
        return;
      }
      if (isSelectedYearClosed()) {
        showBanner('Año lectivo cerrado', 'No es posible importar ni modificar el padrón de un año cerrado. Selecciona un año abierto.', { neutral: true });
        return;
      }

      const version = ++generation;
      setBusy(true);
      showLoader({
        title: 'Analizando tu archivo Excel',
        fileName: selectedFile.name,
      });
      if (controller) controller.abort();
      controller = new AbortController();

      try {
        const inspected = await api.inspectFile(selectedFile, controller.signal);
        if (disposed || version !== generation) return;
        detectedHeaders = Array.isArray(inspected.headers) ? inspected.headers : [];
        detectedSamples = inspected && typeof inspected.samples === 'object' && inspected.samples ? inspected.samples : {};
        inspectedRowCount = Number(inspected.rowCount || 0);
        fileInfoEl.textContent = `${formatBytes(selectedFile.size)} · ${inspectedRowCount} ${inspectedRowCount === 1 ? 'fila' : 'filas'}`;
        clearLoader();
        renderMappingTable();
        setStep(2);
      } catch (err) {
        clearLoader();
        if (disposed || version !== generation || err.state === 'cancelled') return;
        if (err.state === 'validation') {
          errorFile.textContent = err.message || 'El archivo contiene fórmulas, macros o un formato inválido.';
          errorFile.hidden = false;
          showBanner('Archivo rechazado', err.message || 'Por seguridad, se bloquean archivos con fórmulas, macros o estructura dañada.');
        } else {
          handleAccessOrNetworkError(err, 'No se pudo leer el archivo', runInspectAndGoMapping);
        }
      } finally {
        clearLoader();
        if (!disposed && version === generation) setBusy(false);
      }
    }

    async function runPreview() {
      if (disposed || busy || blocked || !selectedFile) return;
      errorMapping.hidden = true;
      hideBanner();

      const { mapping, missing } = collectColumnMapping();
      if (missing.length > 0) {
        errorMapping.textContent = `Faltan mapear campos obligatorios: ${missing.join(', ')}.`;
        errorMapping.hidden = false;
        return;
      }
      if (typeof ImportKit !== 'undefined') {
        ImportKit.saveMapping(mappingStorageKey, mapping);
      }

      const version = ++generation;
      setBusy(true);
      toReviewBtn.disabled = true;
      setStep(3);
      showLoader({
        title: 'Validando filas y secciones',
        fileName: selectedFile.name,
        rowCount: inspectedRowCount,
      });
      reviewBody.innerHTML = '';
      totalsBody.innerHTML = '';

      if (controller) controller.abort();
      controller = new AbortController();

      try {
        const data = await api.previewImport(
          {
            file: selectedFile,
            academicYearId: yearSelect.value,
            columnMapping: mapping,
          },
          controller.signal
        );
        if (disposed || version !== generation) return;
        clearLoader();
        renderPreview(data);
      } catch (err) {
        clearLoader();
        if (disposed || version !== generation || err.state === 'cancelled') return;
        setStep(2);
        if (err.state === 'validation' || err.state === 'conflict') {
          showBanner('No se pudo generar la vista previa', err.message || 'Verifica los datos del archivo y el mapeo de columnas.');
        } else {
          handleAccessOrNetworkError(err, 'No se pudo validar el archivo', runPreview);
        }
      } finally {
        clearLoader();
        if (!disposed && version === generation) {
          toReviewBtn.disabled = false;
          setBusy(false);
        }
      }
    }

    async function runCommit() {
      if (disposed || busy || blocked || !previewData) return;
      hideBanner();

      const academicYearId = yearSelect.value;
      const partial = partialToggle.checked;
      const keysToSend = partial ? [...selectedKeys] : undefined;
      if (!pendingCommitKey) pendingCommitKey = newUuid();

      const version = ++generation;
      setBusy(true);
      showLoader({
        title: 'Confirmando importación en el colegio',
        fileName: selectedFile ? selectedFile.name : '',
        rowCount: partial ? selectedKeys.size : validPreviewRows().length,
      });
      if (controller) controller.abort();
      controller = new AbortController();

      try {
        const result = await api.commitImport(previewData.id, keysToSend, pendingCommitKey, controller.signal);
        if (disposed || version !== generation) return;
        clearLoader();
        committedYearId = academicYearId;
        renderCommitResult(result);
      } catch (err) {
        clearLoader();
        if (disposed || version !== generation || err.state === 'cancelled') return;
        if (err.state === 'conflict') {
          showBanner(
            'El padrón cambió desde la vista previa',
            err.message || 'Uno o más registros fueron modificados después de validar el archivo. Vuelve a generar la vista previa antes de confirmar.',
            { actionLabel: 'Volver a validar', onAction: runPreview }
          );
        } else if (err.state === 'offline' || err.state === 'unavailable') {
          showBanner(
            'Confirmación interrumpida',
            'No se recibió respuesta del servidor. Puedes reintentar de forma segura sin duplicar estudiantes ni asignaciones.',
            { actionLabel: 'Reintentar confirmación', onAction: runCommit }
          );
        } else if (err.state === 'validation') {
          showBanner('No se pudo confirmar el lote', err.message || 'Revisa la selección de filas e intenta nuevamente.');
        } else {
          handleAccessOrNetworkError(err, 'No se pudo confirmar el lote', runCommit);
        }
      } finally {
        clearLoader();
        if (!disposed && version === generation) setBusy(false);
      }
    }

    function downloadRosterTemplateXlsx() {
      if (typeof ImportKit === 'undefined') return;
      const headers = ['codigo_estudiante', 'nombres', 'apellidos', 'dni', 'nivel', 'grado', 'seccion', 'turno'];
      const rows = [
        ['EST-2026-001', 'Lucía', 'Paredes Soto', '71223344', 'Primaria', '3.°', 'A', 'Mañana'],
        ['EST-2026-002', 'Mateo', 'Quispe Huamán', '72334455', 'Secundaria', '1.°', 'B', 'Tarde'],
      ];
      ImportKit.downloadXlsx(document, 'plantilla_padron_estudiantes_2026.xlsx', 'Padron2026', headers, rows);
    }

    function downloadRejectedRowsXlsx() {
      if (!previewData || typeof ImportKit === 'undefined') return;
      const rejected = (previewData.rows || []).filter(r => r.action === 'REJECT');
      if (!rejected.length) return;
      const headers = ['fila', 'codigo_estudiante', 'nombres', 'apellidos', 'dni', 'nivel', 'grado', 'seccion', 'turno', 'motivo_rechazo'];
      const rows = rejected.map(r => {
        const raw = r.rawData || {};
        return [
          String(r.rowIndex),
          raw.student_code || '',
          raw.given_names || '',
          raw.family_names || '',
          raw.document_number || '',
          raw.level || '',
          raw.grade || '',
          raw.section || '',
          raw.shift || '',
          r.validationError || 'Fila inválida',
        ];
      });
      ImportKit.downloadXlsx(document, 'filas_rechazadas_padron.xlsx', 'Rechazadas', headers, rows);
    }

    function downloadConfirmedCsvReport() {
      if (!commitData) return;
      const previewByIdx = new Map();
      if (previewData && Array.isArray(previewData.rows)) {
        for (const r of previewData.rows) previewByIdx.set(r.rowIndex, r);
      }
      const headers = ['fila', 'codigo', 'nombres', 'apellidos', 'accion_preview', 'estado_confirmacion', 'detalle'];
      const lines = [headers.map(csvSafeCell).join(',')];
      for (const row of commitData.rows || []) {
        const orig = previewByIdx.get(row.rowIndex);
        const raw = (orig && orig.rawData) || {};
        const detail = row.validationError || (orig && orig.details && orig.details.sectionName ? `Seccion: ${orig.details.sectionName}` : '');
        lines.push([
          row.rowIndex,
          row.rowKey,
          raw.given_names || '',
          raw.family_names || '',
          row.action,
          row.status,
          detail,
        ].map(csvSafeCell).join(','));
      }
      const blob = new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `informe-importacion-${commitData.jobId.slice(0, 8)}.csv`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    }

    async function loadYears() {
      if (disposed || blocked || busy || currentStep > 1) return;
      const version = ++generation;
      if (controller) controller.abort();
      controller = new AbortController();
      try {
        years = await api.loadYears(controller.signal);
        if (disposed || version !== generation) return;
        yearSelect.innerHTML = '<option value="">Seleccionar año</option>' + years.map(y =>
          `<option value="${escape(y.id)}">${escape(y.name)}${y.status === 'CLOSED' ? ' (Cerrado)' : ''}</option>`
        ).join('');
        const openYears = years.filter(y => y.status !== 'CLOSED');
        const preferred =
          (initialYearId && years.find(y => y.id === initialYearId && y.status !== 'CLOSED')) ||
          openYears[0] ||
          years[0] ||
          null;
        if (preferred) {
          yearSelect.value = preferred.id;
        }
        if (isSelectedYearClosed()) {
          showBanner('Año lectivo cerrado', 'No es posible importar ni modificar el padrón de un año cerrado. Abre o selecciona un año lectivo activo.', { neutral: true });
        } else if (!years.length) {
          showBanner('Sin años lectivos configurados', 'Crea el año lectivo en Horarios y calendario → Administrar años. El padrón creará las secciones al confirmar la importación.', { neutral: true });
        }
        updateUploadControls();
      } catch (err) {
        handleAccessOrNetworkError(err, 'No se pudieron cargar los años lectivos', loadYears);
      }
    }

    // Event bindings
    const returnToRoster = () => onBackToRoster?.(Boolean(commitData), committedYearId || undefined);
    node('impBackToRoster').addEventListener('click', returnToRoster);
    node('impCancelBtn').addEventListener('click', () => { if (onBackToRoster) onBackToRoster(false); });
    node('impGoRosterBtn').addEventListener('click', returnToRoster);
    bannerAction.addEventListener('click', () => { if (bannerActionHandler) bannerActionHandler(); });

    yearSelect.addEventListener('change', () => {
      errorYear.hidden = true;
      hideBanner();
      if (isSelectedYearClosed()) {
        showBanner('Año lectivo cerrado', 'No es posible importar ni modificar el padrón de un año cerrado. Selecciona un año abierto.', { neutral: true });
      }
      updateUploadControls();
    });


    pickFileBtn.addEventListener('click', () => { if (!pickFileBtn.disabled) fileInput.click(); });
    fileInput.addEventListener('change', () => acceptFile(fileInput.files && fileInput.files[0]));
    dropZone.addEventListener('dragover', event => { event.preventDefault(); dropZone.classList.add('is-dragover'); });
    dropZone.addEventListener('dragleave', () => dropZone.classList.remove('is-dragover'));
    dropZone.addEventListener('drop', event => {
      event.preventDefault();
      dropZone.classList.remove('is-dragover');
      if (!pickFileBtn.disabled) acceptFile(event.dataTransfer && event.dataTransfer.files && event.dataTransfer.files[0]);
    });
    dropZone.addEventListener('keydown', event => {
      if ((event.key === 'Enter' || event.key === ' ') && !pickFileBtn.disabled) {
        event.preventDefault();
        fileInput.click();
      }
    });

    removeFileBtn.addEventListener('click', () => {
      if (busy) return;
      selectedFile = null;
      detectedHeaders = [];
      inspectedRowCount = 0;
      fileInput.value = '';
      fileCard.hidden = true;
      errorFile.hidden = true;
      hideBanner();
      updateUploadControls();
      setStep(1);
    });

    node('impUploadForm').addEventListener('submit', event => {
      event.preventDefault();
      runInspectAndGoMapping();
    });

    node('impBackToUploadBtn').addEventListener('click', () => { if (busy) return; hideBanner(); setStep(1); });
    node('impMappingForm').addEventListener('submit', event => {
      event.preventDefault();
      runPreview();
    });

    node('impBackToMappingBtn').addEventListener('click', () => { if (busy) return; hideBanner(); setStep(2); });

    root.querySelector('.classification-bar').addEventListener('click', event => {
      const tab = event.target.closest('.class-tab');
      if (!tab) return;
      currentFilter = tab.dataset.filter || 'all';
      for (const item of root.querySelectorAll('.class-tab')) {
        const active = item === tab;
        item.classList.toggle('is-active', active);
        item.setAttribute('aria-selected', String(active));
      }
      renderReviewRows();
    });

    selectAllRows.addEventListener('change', () => {
      const valid = validPreviewRows();
      if (selectAllRows.checked) selectedKeys = new Set(valid.map(r => r.rowKey));
      else selectedKeys = new Set();
      renderReviewRows();
    });

    reviewBody.addEventListener('change', event => {
      const cb = event.target.closest('input[type="checkbox"][data-row-key]');
      if (!cb) return;
      const key = cb.dataset.rowKey;
      if (cb.checked) selectedKeys.add(key);
      else selectedKeys.delete(key);
      updateConfirmButtonState();
    });

    partialToggle.addEventListener('change', updateConfirmButtonState);

    openConfirmBtn.addEventListener('click', () => {
      if (openConfirmBtn.disabled) return;
      const y = selectedYearObject();
      const partial = partialToggle.checked;
      const count = partial ? selectedKeys.size : validPreviewRows().length;
      node('impDlgYear').textContent = y ? y.name : '—';
      node('impDlgFile').textContent = selectedFile ? selectedFile.name : '—';
      node('impDlgScope').textContent = partial
        ? `Solo ${count} ${count === 1 ? 'fila válida seleccionada' : 'filas válidas seleccionadas'}`
        : `Todas las filas válidas del lote (${count})`;
      if (typeof confirmDialog.showModal === 'function') {
        confirmDialog.returnValue = '';
        confirmDialog.showModal();
      } else {
        runCommit();
      }
    });

    confirmDialog.addEventListener('close', () => {
      if (disposed) return;
      if (confirmDialog.returnValue === 'confirm') {
        runCommit();
      }
    });

    node('impDownloadReportBtn').addEventListener('click', downloadConfirmedCsvReport);
    node('impDownloadTemplateBtn')?.addEventListener('click', downloadRosterTemplateXlsx);
    node('impDownloadRejectedBtn')?.addEventListener('click', downloadRejectedRowsXlsx);
    mappingBody.addEventListener('change', (event) => {
      if (event.target && event.target.matches('select.mapping-select')) {
        updateMappingBannerAndHints();
      }
    });

    loadYears();

    return {
      reload: () => loadYears(),
      dispose() {
        disposed = true;
        ++generation;
        clearLoader();
        if (controller) controller.abort();
        if (confirmDialog && confirmDialog.open) confirmDialog.close('cancel');
        root.innerHTML = '';
      },
    };
  }

  return { createClient, mount };
})();
