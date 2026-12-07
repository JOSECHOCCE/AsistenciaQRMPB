/* Centro de Control Institucional (Rol ADMIN · Mi espacio)
   Consume exclusivamente endpoints existentes autenticados (/api/v1/supervision/dashboard). */
var SchoolAdminHome = (function () {
  'use strict';

  const escape = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[c]);

  const gateLabels = {
    NOT_STARTED: { text: 'Por abrir', tone: 'neutral' },
    OPEN: { text: 'Abierto', tone: 'ok' },
    CLOSING: { text: 'En cierre', tone: 'warn' },
    CLOSED: { text: 'Cerrado', tone: 'wine' },
    NON_SCHOOL_DAY: { text: 'Sin clases', tone: 'neutral' },
    CANCELLED: { text: 'Cancelado', tone: 'err' },
  };

  const classLabels = {
    PLANNED: { text: 'Pendiente', tone: 'neutral' },
    OPEN: { text: 'En curso', tone: 'warn' },
    CLOSING: { text: 'En cierre', tone: 'warn' },
    CLOSED: { text: 'Cerrada', tone: 'ok' },
  };

  function formatDayLong(iso) {
    if (!iso) return '';
    const d = new Date(`${iso}T12:00:00Z`);
    if (Number.isNaN(d.getTime())) return iso;
    const raw = new Intl.DateTimeFormat('es-PE', {
      weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC',
    }).format(d);
    return raw.charAt(0).toUpperCase() + raw.slice(1);
  }

  function formatTime(iso, tz) {
    if (!iso) return '—';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '—';
    return new Intl.DateTimeFormat('es-PE', {
      hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: tz || 'America/Lima',
    }).format(d);
  }

  function previousWeekday(iso) {
    const d = new Date(`${iso}T12:00:00Z`);
    if (Number.isNaN(d.getTime())) return iso;
    do {
      d.setUTCDate(d.getUTCDate() - 1);
    } while (d.getUTCDay() === 0 || d.getUTCDay() === 6);
    return d.toISOString().slice(0, 10);
  }

  function mount({ root, school, contexts, fetcher, onNavigate, onAccessFailure }) {
    let disposed = false;
    let activeAbort = null;
    let selectedMode = 'today'; // 'today' | 'previous'
    let snapshot = null;

    const todayIso = school.day;
    const prevIso = previousWeekday(todayIso);

    async function fetchChannelAllLevels(channel, dayIso, signal) {
      const base = (extra = {}) => {
        const params = new URLSearchParams({ schoolId: school.id, channel, schoolDay: dayIso, ...extra });
        return `/api/v1/supervision/dashboard?${params}`;
      };
      const firstRes = await fetcher(base(), { credentials: 'same-origin', cache: 'no-store', signal });
      if (firstRes.status === 401 || firstRes.status === 403) {
        onAccessFailure(firstRes.status === 401 ? 'expired' : 'forbidden');
        return null;
      }
      if (!firstRes.ok) throw new Error('No se pudo consultar la supervisión diaria.');
      const first = await firstRes.json();
      const levels = Array.isArray(first.levels) ? first.levels : [];
      const otherLevels = levels.filter((lvl) => lvl.id !== first.levelId);
      const mergedSections = [...(first.sections || [])];
      const mergedRecent = [...(first.recent || [])];
      const mergedPrevious = [...(first.previous || [])];
      const mergedRequests = [...(first.requests || [])];

      if (otherLevels.length > 0) {
        const rest = await Promise.all(
          otherLevels.map(async (lvl) => {
            const res = await fetcher(base({ levelId: lvl.id }), { credentials: 'same-origin', cache: 'no-store', signal });
            if (!res.ok) return null;
            return res.json();
          })
        );
        for (const chunk of rest) {
          if (!chunk) continue;
          if (Array.isArray(chunk.sections)) mergedSections.push(...chunk.sections);
          if (Array.isArray(chunk.recent)) mergedRecent.push(...chunk.recent);
          if (Array.isArray(chunk.previous)) mergedPrevious.push(...chunk.previous);
          if (Array.isArray(chunk.requests)) mergedRequests.push(...chunk.requests);
        }
      }

      const uniqueById = (arr, keyFn) => {
        const seen = new Set();
        return arr.filter((item) => {
          const k = keyFn(item);
          if (seen.has(k)) return false;
          seen.add(k);
          return true;
        });
      };

      return {
        timezone: first.timezone || 'America/Lima',
        day: dayIso,
        sections: uniqueById(mergedSections, (s) => `${s.sectionId || s.sessionId || s.label}`),
        recent: mergedRecent.sort((a, b) => Date.parse(b.arrivalAt || 0) - Date.parse(a.arrivalAt || 0)).slice(0, 6),
        previous: uniqueById(mergedPrevious, (p) => p.id),
        requests: uniqueById(mergedRequests, (r) => r.id),
      };
    }

    function renderSkeleton() {
      root.innerHTML = `
        <div class="admin-home" aria-busy="true">
          <div class="ah-pulse-band">
            <div class="ah-pulse-cell"><span class="ds-skeleton" style="width:90px;height:12px"></span><span class="ds-skeleton" style="width:120px;height:38px;margin-top:10px"></span><span class="ds-skeleton" style="width:70%;height:12px;margin-top:12px"></span></div>
            <div class="ah-pulse-cell"><span class="ds-skeleton" style="width:90px;height:12px"></span><span class="ds-skeleton" style="width:120px;height:38px;margin-top:10px"></span><span class="ds-skeleton" style="width:70%;height:12px;margin-top:12px"></span></div>
            <div class="ah-pulse-cell"><span class="ds-skeleton" style="width:90px;height:12px"></span><span class="ds-skeleton" style="width:120px;height:38px;margin-top:10px"></span><span class="ds-skeleton" style="width:70%;height:12px;margin-top:12px"></span></div>
          </div>
          <div class="ah-main-grid">
            <div class="ah-sheet" style="padding:24px"><span class="ds-skeleton" style="width:220px;height:20px"></span><span class="ds-skeleton" style="width:100%;height:48px;margin-top:18px"></span><span class="ds-skeleton" style="width:100%;height:48px;margin-top:10px"></span><span class="ds-skeleton" style="width:100%;height:48px;margin-top:10px"></span></div>
            <div class="ah-sheet" style="padding:24px"><span class="ds-skeleton" style="width:170px;height:20px"></span><span class="ds-skeleton" style="width:100%;height:42px;margin-top:18px"></span><span class="ds-skeleton" style="width:100%;height:42px;margin-top:10px"></span></div>
          </div>
        </div>`;
    }

    function renderEmptySchool() {
      root.innerHTML = `
        <section class="ah-empty-board">
          <div class="ah-empty-copy">
            <h2>Colegio listo para iniciar el año lectivo</h2>
            <p>Aún no hay secciones registradas en <strong>${escape(school.name)}</strong>. Sube el padrón de estudiantes para crearlas automáticamente.</p>
            <div class="ah-empty-actions">
              <button class="button primary" type="button" data-ah-nav="import">Importar padrón Excel</button>
              <button class="button secondary" type="button" data-ah-nav="horarios">Horarios y calendario</button>
              <button class="button secondary" type="button" data-ah-nav="personal">Ver Personal del colegio</button>
            </div>
          </div>
        </section>`;
    }

    function renderError(message) {
      root.innerHTML = `
        <section class="state-panel" role="alert">
          <h2>No pudimos actualizar el resumen</h2>
          <p>${escape(message || 'Ocurrió un problema al consultar el estado del colegio.')}</p>
          <div class="state-panel-actions">
            <button class="button primary" type="button" data-ah-retry>Reintentar</button>
            <button class="button secondary" type="button" data-ah-nav="supervision">Abrir Supervisión</button>
          </div>
        </section>`;
    }

    function renderContent() {
      if (!snapshot) return;
      const { gate, classroom, dayIso } = snapshot;
      const gateRows = gate?.sections || [];
      const classRows = classroom?.sections || [];

      if (gateRows.length === 0 && classRows.length === 0 && contexts.length === 0) {
        renderEmptySchool();
        return;
      }

      // Gate KPI totals
      const totalExpected = gateRows.reduce((acc, r) => acc + (Number(r.expected) || 0), 0);
      const totalEntries = gateRows.reduce((acc, r) => acc + (Number(r.entries) || 0), 0);
      const gatePct = totalExpected > 0 ? Math.round((totalEntries / totalExpected) * 100) : 0;
      const gateStates = new Set(gateRows.map((r) => r.state));
      const gatePrimaryState = gateStates.has('OPEN')
        ? 'OPEN'
        : gateStates.has('CLOSING')
          ? 'CLOSING'
          : gateStates.has('CLOSED')
            ? 'CLOSED'
            : gateStates.has('NON_SCHOOL_DAY')
              ? 'NON_SCHOOL_DAY'
              : 'NOT_STARTED';
      const gateBadge = gateLabels[gatePrimaryState] || gateLabels.NOT_STARTED;

      // Classroom KPI totals
      const totalSections = classRows.length || gateRows.length || contexts.length;
      const closedClasses = classRows.filter((r) => r.state === 'CLOSED').length;
      const openClasses = classRows.filter((r) => r.state === 'OPEN' || r.state === 'CLOSING').length;
      const pendingClasses = Math.max(0, totalSections - closedClasses - openClasses);
      const classTone = closedClasses === totalSections && totalSections > 0
        ? { text: 'Jornada completa', tone: 'ok' }
        : openClasses > 0
          ? { text: `${openClasses} en curso`, tone: 'warn' }
          : { text: 'Pendiente de inicio', tone: 'neutral' };

      // Attention items
      const gateIncidents = gateRows.reduce((acc, r) => acc + (Number(r.incidents) || 0), 0);
      const classReview = classRows.filter((r) => r.qualityStatus === 'REQUIRES_REVIEW').length;
      const openPrev = classroom?.previous?.length || 0;
      const pendingRequests = classroom?.requests?.length || 0;
      const attentionTotal = gateIncidents + classReview + openPrev + pendingRequests;

      // Merge sections by sectionId for a unified daily table
      const bySection = new Map();
      for (const g of gateRows) {
        bySection.set(g.sectionId, {
          sectionId: g.sectionId,
          label: g.label || `${g.gradeName || ''} ${g.sectionName || ''}`.trim(),
          shiftName: g.shiftName || 'Turno configurado',
          expected: Number(g.expected) || 0,
          gateEntries: Number(g.entries) || 0,
          gateState: g.state || 'NOT_STARTED',
          gateIncidents: Number(g.incidents) || 0,
          classState: 'PLANNED',
          classPresent: 0,
          classNotReg: 0,
          classReview: false,
        });
      }
      for (const c of classRows) {
        const existing = bySection.get(c.sectionId) || {
          sectionId: c.sectionId,
          label: c.label || `${c.gradeName || ''} ${c.sectionName || ''}`.trim(),
          shiftName: c.shiftName || 'Turno configurado',
          expected: Number(c.expectedCount) || 0,
          gateEntries: 0,
          gateState: 'NOT_STARTED',
          gateIncidents: 0,
        };
        existing.classState = c.state || 'PLANNED';
        existing.classPresent = Number(c.presentCount) || 0;
        existing.classNotReg = Number(c.notRegisteredCount) || 0;
        existing.classReview = c.qualityStatus === 'REQUIRES_REVIEW';
        if (!existing.expected && c.expectedCount) existing.expected = Number(c.expectedCount);
        bySection.set(c.sectionId, existing);
      }

      const unifiedSections = Array.from(bySection.values());
      const recentList = gate?.recent || [];
      const tz = gate?.timezone || classroom?.timezone || 'America/Lima';

      root.innerHTML = `
        <div class="admin-home">
          <div class="ah-toolbar">
            <div class="ah-day-meta">
              <strong>${escape(formatDayLong(dayIso))}</strong>
              <span>${selectedMode === 'today' ? 'Jornada actual del colegio' : 'Última jornada lectiva cerrada'}</span>
            </div>
            <div class="ds-segmented" role="group" aria-label="Jornada visible">
              <button class="ds-segmented-btn${selectedMode === 'today' ? ' is-active' : ''}" type="button" data-ah-mode="today">Hoy</button>
              <button class="ds-segmented-btn${selectedMode === 'previous' ? ' is-active' : ''}" type="button" data-ah-mode="previous">Último día lectivo</button>
            </div>
          </div>

          <section class="ah-pulse-band" aria-label="Estado operativo de la jornada">
            <article class="ah-pulse-cell">
              <div class="ah-pulse-head">
                <span class="ah-pulse-label">Control de puerta</span>
                <span class="ds-pill ds-pill--${gateBadge.tone}">${escape(gateBadge.text)}</span>
              </div>
              <div class="ah-pulse-metric">
                <strong class="ds-num">${totalEntries}</strong>
                <span>de ${totalExpected} esperados (${gatePct}%)</span>
              </div>
              <div class="ah-meter" aria-hidden="true"><span style="width:${Math.min(100, gatePct)}%"></span></div>
              <button class="ah-pulse-link" type="button" data-ah-nav="gate">Abrir control de puerta →</button>
            </article>

            <article class="ah-pulse-cell">
              <div class="ah-pulse-head">
                <span class="ah-pulse-label">Asistencia en aula</span>
                <span class="ds-pill ds-pill--${classTone.tone}">${escape(classTone.text)}</span>
              </div>
              <div class="ah-pulse-metric">
                <strong class="ds-num">${closedClasses}/${totalSections}</strong>
                <span>secciones cerradas · ${pendingClasses} pendientes</span>
              </div>
              <p class="ah-pulse-note">Una lista sin iniciar permanece pendiente y nunca genera faltas automáticas.</p>
              <button class="ah-pulse-link" type="button" data-ah-nav="classroom">Abrir monitor de aulas →</button>
            </article>

            <article class="ah-pulse-cell">
              <div class="ah-pulse-head">
                <span class="ah-pulse-label">Atención y revisión</span>
                <span class="ds-pill ds-pill--${attentionTotal > 0 ? 'warn' : 'ok'}">${attentionTotal > 0 ? `${attentionTotal} por revisar` : 'Sin alertas'}</span>
              </div>
              <div class="ah-pulse-metric">
                <strong class="ds-num">${attentionTotal}</strong>
                <span>${attentionTotal > 0 ? 'incidencias, sesiones o solicitudes abiertas' : 'operación consistente en esta fecha'}</span>
              </div>
              <p class="ah-pulse-note">${gateIncidents} incidencias en puerta · ${pendingRequests + openPrev + classReview} en aula</p>
              <button class="ah-pulse-link" type="button" data-ah-nav="supervision">Ir a supervisión y reportes →</button>
            </article>
          </section>

          <div class="ah-main-grid">
            <section class="ah-sheet" aria-labelledby="ah-sections-title">
              <div class="ah-sheet-head">
                <div>
                  <h2 id="ah-sections-title">Secciones del año lectivo</h2>
                  <p>Puerta y aula se muestran de forma independiente para cada sección.</p>
                </div>
                <span class="ah-count ds-num">${unifiedSections.length} secciones · ${totalExpected} estudiantes</span>
              </div>
              <div class="ah-table-wrap">
                <table class="ah-table">
                  <thead>
                    <tr>
                      <th scope="col">Sección</th>
                      <th scope="col">Turno</th>
                      <th scope="col">Puerta</th>
                      <th scope="col">Aula</th>
                    </tr>
                  </thead>
                  <tbody>
                    ${unifiedSections.map((row) => {
                      const gInfo = gateLabels[row.gateState] || gateLabels.NOT_STARTED;
                      const cInfo = row.classReview
                        ? { text: 'En revisión', tone: 'warn' }
                        : (classLabels[row.classState] || classLabels.PLANNED);
                      const classDetail = row.classState === 'CLOSED'
                        ? `${row.classPresent} presentes · ${row.classNotReg} sin registro`
                        : row.classState === 'PLANNED'
                          ? 'Sin iniciar'
                          : `${row.classPresent}/${row.expected} marcados`;
                      return `<tr>
                        <td><strong>${escape(row.label)}</strong><small>${row.expected} estudiantes</small></td>
                        <td><span class="ah-shift-tag">${escape(row.shiftName)}</span></td>
                        <td>
                          <span class="ds-pill ds-pill--${gInfo.tone}">${escape(gInfo.text)}</span>
                          <small class="ds-num">${row.gateEntries}/${row.expected} ingresos${row.gateIncidents ? ` · ${row.gateIncidents} inc.` : ''}</small>
                        </td>
                        <td>
                          <span class="ds-pill ds-pill--${cInfo.tone}">${escape(cInfo.text)}</span>
                          <small class="ds-num">${escape(classDetail)}</small>
                        </td>
                      </tr>`;
                    }).join('')}
                  </tbody>
                </table>
              </div>
            </section>

            <aside class="ah-rail">
              <section class="ah-sheet" aria-labelledby="ah-shortcuts-title">
                <div class="ah-sheet-head">
                  <div>
                    <h2 id="ah-shortcuts-title">Accesos directos</h2>
                    <p>Operación institucional frecuente.</p>
                  </div>
                </div>
                <div class="ah-shortcut-list">
                  <button type="button" class="ah-shortcut" data-ah-nav="gate">
                    <span class="ah-shortcut-icon"><svg viewBox="0 0 24 24"><path d="M4 21h16M7 21V3h10v18M13 12h1"/></svg></span>
                    <span><strong>Control de puerta</strong><small>Abrir turno, escáner QR e ingresos</small></span>
                    <span class="ah-arrow" aria-hidden="true">→</span>
                  </button>
                  <button type="button" class="ah-shortcut" data-ah-nav="students">
                    <span class="ah-shortcut-icon"><svg viewBox="0 0 24 24"><circle cx="9" cy="7" r="3"/><path d="M3 21v-3a6 6 0 0 1 12 0v3M17 4a3 3 0 0 1 0 6M21 21v-3a6 6 0 0 0-3-5"/></svg></span>
                    <span><strong>Estudiantes y carnets QR</strong><small>Fichas, fotografías y credenciales</small></span>
                    <span class="ah-arrow" aria-hidden="true">→</span>
                  </button>
                  <button type="button" class="ah-shortcut" data-ah-nav="import">
                    <span class="ah-shortcut-icon"><svg viewBox="0 0 24 24"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><path d="M12 18v-6M9 15l3-3 3 3"/></svg></span>
                    <span><strong>Importar padrón Excel</strong><small>Actualización anual y secciones</small></span>
                    <span class="ah-arrow" aria-hidden="true">→</span>
                  </button>
                  <button type="button" class="ah-shortcut" data-ah-nav="families">
                    <span class="ah-shortcut-icon"><svg viewBox="0 0 24 24"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75"/></svg></span>
                    <span><strong>Apoderados y vínculos</strong><small>Volantes QR, Excel y portal familiar</small></span>
                    <span class="ah-arrow" aria-hidden="true">→</span>
                  </button>
                  <button type="button" class="ah-shortcut" data-ah-nav="personal">
                    <span class="ah-shortcut-icon"><svg viewBox="0 0 24 24"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg></span>
                    <span><strong>Personal y horarios</strong><small>Roles, turnos y calendario escolar</small></span>
                    <span class="ah-arrow" aria-hidden="true">→</span>
                  </button>
                </div>
              </section>

              <section class="ah-sheet" aria-labelledby="ah-recent-title">
                <div class="ah-sheet-head">
                  <div>
                    <h2 id="ah-recent-title">Últimos ingresos en puerta</h2>
                    <p>${selectedMode === 'today' ? 'Confirmaciones de hoy' : 'Últimos registros de la jornada'}</p>
                  </div>
                </div>
                ${recentList.length > 0
                  ? `<ul class="ah-recent-list">${recentList.map((item) => `
                      <li>
                        <time class="ds-mono">${escape(formatTime(item.arrivalAt, tz))}</time>
                        <div><strong>${escape(item.studentName)}</strong><small>${escape(item.section)}</small></div>
                      </li>`).join('')}</ul>`
                  : `<p class="ah-empty-recent">Todavía no hay ingresos confirmados en esta fecha. Cuando el puesto de puerta registre llegadas aparecerán aquí.</p>`}
              </section>
            </aside>
          </div>
        </div>`;
    }

    async function load() {
      if (disposed) return;
      if (activeAbort) activeAbort.abort();
      activeAbort = new AbortController();
      const { signal } = activeAbort;
      const targetDay = selectedMode === 'today' ? todayIso : prevIso;
      renderSkeleton();
      try {
        const [gate, classroom] = await Promise.all([
          school.gateEnabled !== false ? fetchChannelAllLevels('GATE', targetDay, signal) : Promise.resolve(null),
          school.classEnabled !== false ? fetchChannelAllLevels('CLASS', targetDay, signal) : Promise.resolve(null),
        ]);
        if (disposed || signal.aborted) return;
        snapshot = { gate, classroom, dayIso: targetDay };
        renderContent();
      } catch (err) {
        if (disposed || signal.aborted) return;
        renderError(err && err.message);
      }
    }

    function onClick(event) {
      const modeBtn = event.target.closest('[data-ah-mode]');
      if (modeBtn) {
        const nextMode = modeBtn.dataset.ahMode;
        if (nextMode && nextMode !== selectedMode) {
          selectedMode = nextMode;
          void load();
        }
        return;
      }
      if (event.target.closest('[data-ah-retry]')) {
        void load();
        return;
      }
      const navBtn = event.target.closest('[data-ah-nav]');
      if (navBtn && onNavigate) {
        onNavigate(navBtn.dataset.ahNav);
      }
    }

    root.addEventListener('click', onClick);
    void load();

    return {
      reload: load,
      dispose() {
        disposed = true;
        if (activeAbort) activeAbort.abort();
        root.removeEventListener('click', onClick);
      },
    };
  }

  return { mount };
})();
