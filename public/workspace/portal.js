/* ST-26 · Portal familiar integrado (DEC-20 + DEC-23, solo lectura) */
var SchoolPortal = (function () {
  'use strict';

  const WEEKDAYS_SHORT = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'];
  const WEEKDAYS_LONG = ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'];
  const MONTH_NAMES = [
    'enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio',
    'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre',
  ];
  const MONTH_SHORT = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];

  const RELATIONSHIP_LABELS = {
    MOTHER: 'Madre',
    FATHER: 'Padre',
    LEGAL_GUARDIAN: 'Apoderado legal',
    GRANDPARENT: 'Abuelo / Abuela',
    SIBLING: 'Hermano / Hermana mayor',
    OTHER: 'Apoderado autorizado',
  };

  const SVG = {
    puerta: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M13 4h5a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-5"/><polyline points="8 17 13 12 8 7"/><line x1="3" y1="12" x2="13" y2="12"/></svg>',
    aula: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 11l3 3L22 4"/><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"/></svg>',
    clock: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><polyline points="12 7 12 12 15.5 14"/></svg>',
    missing: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><line x1="15" y1="9" x2="9" y2="15"/><line x1="9" y1="9" x2="15" y2="15"/></svg>',
    noclass: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="17" rx="2"/><line x1="8" y1="13" x2="16" y2="13"/></svg>',
    nodata: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9" stroke-dasharray="3 3"/></svg>',
    exempt: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m12 3 8 4v5c0 5-8 9-8 9s-8-4-8-9V7Z"/><path d="m9 12 2 2 4-4"/></svg>',
  };

  function escapeHtml(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function parseIso(iso) {
    const parts = String(iso || '').split('-').map(Number);
    return new Date(Date.UTC(parts[0] || 2026, (parts[1] || 1) - 1, parts[2] || 1));
  }

  function formatLongDate(iso) {
    const dt = parseIso(iso);
    return `${WEEKDAYS_LONG[dt.getUTCDay()]} ${dt.getUTCDate()} de ${MONTH_NAMES[dt.getUTCMonth()]} de ${dt.getUTCFullYear()}`;
  }

  function formatShortDate(iso) {
    const dt = parseIso(iso);
    const dow = (dt.getUTCDay() + 6) % 7;
    return `${WEEKDAYS_SHORT[dow]} ${dt.getUTCDate()} ${MONTH_SHORT[dt.getUTCMonth()].toLowerCase()} ${dt.getUTCFullYear()}`;
  }

  function formatClock(isoTimestamp, timezone) {
    if (!isoTimestamp) return '';
    const dt = new Date(isoTimestamp);
    if (Number.isNaN(dt.getTime())) return '';
    try {
      return new Intl.DateTimeFormat('es-PE', {
        timeZone: timezone || 'America/Lima',
        hour: 'numeric',
        minute: '2-digit',
        hour12: true,
      }).format(dt);
    } catch {
      return dt.toLocaleTimeString('es-PE', { hour: 'numeric', minute: '2-digit', hour12: true });
    }
  }

  function compactTime(localTime) {
    if (!localTime) return '';
    return String(localTime).replace(/\s*[ap]\.\s*m\.?/i, '').trim();
  }

  function initialLetter(name) {
    const clean = String(name || '').trim();
    return clean ? clean[0].toUpperCase() : 'E';
  }

  function gateVisual(gate) {
    if (!gate || gate.state === 'DISABLED') {
      return { sig: 'st-por-sig-nodata', sym: '·', bg: '#F7F2F4', fg: '#7E646C', dot: '#C9BBC0', tone: 'tone-neutral', icon: SVG.nodata };
    }
    if (gate.state === 'ENTRY') {
      if (gate.punctuality === 'LATE') {
        return { sig: 'st-por-sig-puerta-late', sym: '◷', bg: 'var(--por-amber-bg)', fg: 'var(--por-amber)', dot: '#E08212', tone: 'tone-pending', icon: SVG.clock };
      }
      return { sig: 'st-por-sig-puerta-ok', sym: '↳', bg: 'var(--por-puerta-bg)', fg: 'var(--por-puerta)', dot: '#1B7A54', tone: 'tone-puerta', icon: SVG.puerta };
    }
    if (gate.state === 'PENDING' || gate.state === 'REQUIRES_REVIEW') {
      return { sig: 'st-por-sig-pending', sym: '◌', bg: 'var(--por-amber-bg)', fg: 'var(--por-amber)', dot: '#E08212', tone: 'tone-pending', icon: SVG.clock };
    }
    if (gate.state === 'NO_ENTRY') {
      return { sig: 'st-por-sig-missing', sym: '✕', bg: 'var(--por-crimson-bg)', fg: 'var(--por-crimson)', dot: '#B4233C', tone: 'tone-missing', icon: SVG.missing };
    }
    if (gate.state === 'EXEMPT') {
      return { sig: 'st-por-sig-exempt', sym: '✦', bg: 'var(--por-violet-bg)', fg: 'var(--por-violet)', dot: '#6D3FA6', tone: 'tone-neutral', icon: SVG.exempt };
    }
    if (gate.state === 'NOT_APPLICABLE') {
      return { sig: 'st-por-sig-noclass', sym: '—', bg: 'var(--por-noclass-bg)', fg: 'var(--por-noclass)', dot: '#BDB0B4', tone: 'tone-neutral', icon: SVG.noclass };
    }
    return { sig: 'st-por-sig-nodata', sym: '·', bg: '#F7F2F4', fg: '#928086', dot: '#D9CBD0', tone: 'tone-neutral', icon: SVG.nodata };
  }

  function classVisual(classroom) {
    if (!classroom || classroom.state === 'DISABLED') {
      return { sig: 'st-por-sig-nodata', sym: '·', bg: '#F7F2F4', fg: '#7E646C', dot: '#C9BBC0', tone: 'tone-neutral', icon: SVG.nodata };
    }
    if (classroom.state === 'PRESENT') {
      if (classroom.punctuality === 'LATE') {
        return { sig: 'st-por-sig-puerta-late', sym: '◷', bg: 'var(--por-amber-bg)', fg: 'var(--por-amber)', dot: '#E08212', tone: 'tone-pending', icon: SVG.clock };
      }
      return { sig: 'st-por-sig-aula-ok', sym: '✓', bg: 'var(--por-aula-bg)', fg: 'var(--por-aula)', dot: '#245B9E', tone: 'tone-aula', icon: SVG.aula };
    }
    if (classroom.state === 'PENDING' || classroom.state === 'REQUIRES_REVIEW') {
      return { sig: 'st-por-sig-pending', sym: '◌', bg: 'var(--por-amber-bg)', fg: 'var(--por-amber)', dot: '#E08212', tone: 'tone-pending', icon: SVG.clock };
    }
    if (classroom.state === 'ABSENT') {
      return { sig: 'st-por-sig-missing', sym: '✕', bg: 'var(--por-crimson-bg)', fg: 'var(--por-crimson)', dot: '#B4233C', tone: 'tone-missing', icon: SVG.missing };
    }
    if (classroom.state === 'EXEMPT') {
      return { sig: 'st-por-sig-exempt', sym: '✦', bg: 'var(--por-violet-bg)', fg: 'var(--por-violet)', dot: '#6D3FA6', tone: 'tone-neutral', icon: SVG.exempt };
    }
    if (classroom.state === 'NOT_APPLICABLE') {
      return { sig: 'st-por-sig-noclass', sym: '—', bg: 'var(--por-noclass-bg)', fg: 'var(--por-noclass)', dot: '#BDB0B4', tone: 'tone-neutral', icon: SVG.noclass };
    }
    return { sig: 'st-por-sig-nodata', sym: '·', bg: '#F7F2F4', fg: '#928086', dot: '#D9CBD0', tone: 'tone-neutral', icon: SVG.nodata };
  }

  function normalizeView(page) {
    if (page === 'calendario') return 'calendario';
    if (page === 'historial') return 'historial';
    if (page === 'perfil') return 'perfil';
    return 'hoy';
  }

  function mount(options) {
    const {
      root,
      doc,
      schoolId,
      initialView,
      initialStudentId,
      fetcher,
      onAccessFailure,
      onNavigatePage,
      onPendingBadge,
      onStudentChange,
    } = options;

    let disposed = false;
    let loadSeq = 0;
    let abortController = null;

    const state = {
      view: normalizeView(initialView),
      loadingProfile: true,
      loadingOverview: false,
      error: null,
      profile: null,
      studentId: initialStudentId || '',
      month: '',
      overview: null,
      hoyWeekIso: '',
      selectedIso: '',
      pendingOnly: false,
      legendHighlight: null,
      histFilter: 'todos',
    };

    function isNativeView(view = state.view) {
      return typeof onStudentChange === 'function' && (view === 'hoy' || view === 'calendario' || view === 'historial');
    }

    function prefersReducedMotion() {
      return Boolean(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    }

    async function apiGet(url, signal) {
      let res;
      try {
        res = await fetcher(url, {
          method: 'GET',
          credentials: 'same-origin',
          cache: 'no-store',
          headers: { Accept: 'application/json' },
          signal,
        });
      } catch (err) {
        if (err && err.name === 'AbortError') return { aborted: true };
        return { error: 'offline', message: 'La conexión se interrumpió. Comprueba tu red e inténtalo nuevamente.' };
      }
      if (res.status === 401) {
        if (onAccessFailure) onAccessFailure('expired');
        return { aborted: true };
      }
      let body = null;
      try {
        body = await res.json();
      } catch {
        body = null;
      }
      if (!res.ok) {
        return {
          status: res.status,
          error: res.status === 403 ? 'forbidden' : 'unavailable',
          message: (body && body.error && body.error.message) || 'No pudimos cargar la consulta familiar.',
        };
      }
      return { ok: true, data: body };
    }

    function cancelPending() {
      if (abortController) {
        try { abortController.abort(); } catch { /* noop */ }
      }
      abortController = new AbortController();
      return abortController.signal;
    }

    async function loadOverview(targetStudentId, targetMonth, desiredSelectedIso) {
      if (!targetStudentId) {
        state.overview = null;
        state.loadingOverview = false;
        render();
        return;
      }
      const seq = ++loadSeq;
      const signal = cancelPending();
      state.loadingOverview = true;
      state.error = null;
      if (state.overview && state.overview.student.id !== targetStudentId) state.overview = null;
      render();

      const params = new URLSearchParams({ schoolId });
      if (targetMonth) params.set('month', targetMonth);
      const res = await apiGet(`/api/v1/portal/students/${encodeURIComponent(targetStudentId)}/overview?${params.toString()}`, signal);
      if (disposed || seq !== loadSeq || res.aborted) return;

      state.loadingOverview = false;
      if (!res.ok) {
        if (res.status === 403) {
          state.overview = null;
          state.error = res.message || 'El vínculo con este estudiante ya no se encuentra vigente.';
        } else {
          state.error = res.message;
        }
        render();
        return;
      }

      const ov = res.data;
      state.overview = ov;
      state.studentId = ov.student.id;
      state.month = ov.month;

      // Resolver fecha activa en la semana de Hoy
      const todayIso = ov.school.today;
      if (!state.hoyWeekIso || !ov.weekStrip.some((d) => d.date === state.hoyWeekIso)) {
        state.hoyWeekIso = todayIso;
      }

      // Resolver fecha seleccionada en el calendario del mes
      if (desiredSelectedIso && ov.calendarDays.some((d) => d.date === desiredSelectedIso)) {
        state.selectedIso = desiredSelectedIso;
      } else if (!state.selectedIso || !ov.calendarDays.some((d) => d.date === state.selectedIso)) {
        const hasToday = ov.calendarDays.find((d) => d.date === todayIso);
        if (hasToday) {
          state.selectedIso = todayIso;
        } else {
          const latestSchool = [...ov.calendarDays].reverse().find((d) => !d.isFuture && d.isSchoolDay);
          state.selectedIso = (latestSchool && latestSchool.date) || (ov.calendarDays[0] && ov.calendarDays[0].date) || todayIso;
        }
      }

      if (onPendingBadge) {
        onPendingBadge(ov.school.classEnabled ? ov.monthSummary.pendingCount : 0);
      }

      render();
    }

    async function loadProfile() {
      const seq = ++loadSeq;
      const signal = cancelPending();
      state.loadingProfile = true;
      state.error = null;
      render();

      const res = await apiGet(`/api/v1/portal/profile?schoolId=${encodeURIComponent(schoolId)}`, signal);
      if (disposed || seq !== loadSeq || res.aborted) return;

      state.loadingProfile = false;
      if (!res.ok) {
        if (res.status === 403 && onAccessFailure) {
          onAccessFailure('forbidden');
          return;
        }
        state.error = res.message;
        render();
        return;
      }

      state.profile = res.data;
      const students = state.profile.students || [];
      if (!students.length) {
        state.studentId = '';
        state.overview = null;
        if (onPendingBadge) onPendingBadge(0);
        render();
        return;
      }

      const chosen = students.find((s) => s.id === state.studentId) || students[0];
      state.studentId = chosen.id;
      await loadOverview(chosen.id, state.month || state.profile.school.today.slice(0, 7));
    }

    function matchesFilter(day, filterKey, school) {
      if (!filterKey || filterKey === 'todos') return true;
      if (filterKey === 'pendientes') return school.classEnabled && (day.classroom.state === 'PENDING' || day.classroom.state === 'REQUIRES_REVIEW');
      if (filterKey === 'justificados') return day.publicNotices.length > 0;
      if (filterKey === 'feriados') return Boolean(day.holidayName);
      if (filterKey === 'puerta_ok') return school.gateEnabled && day.gate.state === 'ENTRY';
      if (filterKey === 'aula_ok') return school.classEnabled && day.classroom.state === 'PRESENT';
      if (filterKey === 'no_registrado') {
        return (school.gateEnabled && day.gate.state === 'NO_ENTRY') ||
          (school.classEnabled && day.classroom.state === 'ABSENT');
      }
      if (filterKey === 'sin_clases') return !day.isSchoolDay && !day.holidayName && !day.isFuture;
      return true;
    }

    function buildHeaderHtml() {
      if (!state.profile) return '';
      const school = state.profile.school;
      const students = state.profile.students || [];
      const activeStudent = students.find((s) => s.id === state.studentId) || students[0];
      const profileOpen = state.view === 'perfil';

      const firstName = activeStudent ? activeStudent.givenNames.split(/\s+/)[0] : '';
      const titleMap = {
        hoy: firstName ? `Hoy de ${firstName}` : 'Hoy',
        calendario: firstName ? `Calendario de ${firstName}` : 'Calendario',
        historial: firstName ? `Historial de ${firstName}` : 'Historial',
        perfil: 'Mis datos',
      };

      const modeLabel = school.gateEnabled && school.classEnabled
        ? 'Puerta y Aula activos'
        : school.gateEnabled
          ? 'Control del colegio: Solo Puerta'
          : school.classEnabled
            ? 'Control del colegio: Solo Aula'
            : 'Controles inactivos';

      const switcherHtml = !profileOpen && students.length > 0
        ? `<div class="st-por-switcher" role="group" aria-label="Alternar entre estudiantes vinculados">${students.map((st) => {
            const active = st.id === state.studentId;
            const shortName = st.givenNames.split(/\s+/)[0] || st.fullName;
            return `<button type="button" class="st-por-student-btn ${active ? 'is-active' : ''}" data-por-student="${escapeHtml(st.id)}" aria-pressed="${active}">
              <span class="st-por-avatar" aria-hidden="true">${escapeHtml(initialLetter(shortName))}</span>
              <span class="st-por-student-info"><strong>${escapeHtml(shortName)}</strong><small>${escapeHtml(st.sectionLabel)}</small></span>
            </button>`;
          }).join('')}</div>`
        : '';

      const metaHtml = !profileOpen && activeStudent
        ? `<div class="st-por-meta">
            <span class="st-por-section-pill">${escapeHtml(activeStudent.sectionLabel)}</span>
            <span class="st-por-date-pill">${escapeHtml(formatLongDate(school.today))}</span>
            <span class="st-por-mode-pill">${escapeHtml(modeLabel)}</span>
          </div>`
        : '';

      return `<header class="st-por-header">
        <div class="st-por-header-left">
          <h2>${escapeHtml(titleMap[state.view] || 'Portal familiar')}</h2>
          ${metaHtml}
        </div>
        ${switcherHtml}
      </header>`;
    }

    function buildHoyHtml(ov) {
      const school = ov.school;
      const st = ov.student;
      const firstName = st.givenNames.split(/\s+/)[0] || st.fullName;
      const activeDay = ov.weekStrip.find((d) => d.date === state.hoyWeekIso) || ov.todayRecord;
      const isActualToday = activeDay.date === school.today;

      const cards = [];

      if (school.gateEnabled) {
        const gm = gateVisual(activeDay.gate);
        let headline = activeDay.gate.label;
        let desc = '';
        if (activeDay.gate.state === 'ENTRY') {
          headline = activeDay.gate.localTime ? `Ingresó a las ${activeDay.gate.localTime}` : activeDay.gate.label;
          desc = activeDay.gate.punctuality === 'LATE'
            ? 'Ingreso registrado en portería fuera de la tolerancia configurada.'
            : 'Marcación validada en portería principal al ingreso escolar.';
        } else if (activeDay.gate.state === 'PENDING') {
          desc = 'La jornada de puerta sigue en curso o aún no se registra marcación.';
        } else if (activeDay.gate.state === 'REQUIRES_REVIEW') {
          desc = 'La jornada de puerta figura en revisión institucional.';
        } else if (activeDay.gate.state === 'NO_ENTRY') {
          desc = 'La jornada de puerta cerró sin registro de entrada.';
        } else if (activeDay.gate.state === 'EXEMPT') {
          desc = 'Exoneración institucional vigente para el control de ingreso.';
        } else if (activeDay.gate.state === 'FUTURE') {
          desc = 'Esta jornada todavía no ha iniciado.';
        } else {
          desc = activeDay.holidayName ? `${activeDay.holidayName} · día sin actividades lectivas.` : 'Día sin actividades lectivas.';
        }

        cards.push(`<article class="st-por-journey-card ${gm.tone}">
          <div class="st-por-journey-top">
            <div class="st-por-journey-channel">
              <div class="st-por-journey-icon" style="background:${gm.bg};color:${gm.fg};">${gm.icon}</div>
              <div>
                <span class="st-por-journey-question">¿${escapeHtml(firstName)} ya llegó?</span>
                <span class="st-por-journey-label">Control de Puerta</span>
              </div>
            </div>
            <span class="st-por-journey-pill" style="background:${gm.bg};color:${gm.fg};">${escapeHtml(activeDay.gate.label)}</span>
          </div>
          <h4 class="st-por-journey-value">${escapeHtml(headline)}</h4>
          <p class="st-por-journey-desc">${escapeHtml(desc)}</p>
        </article>`);
      }

      if (school.classEnabled) {
        const am = classVisual(activeDay.classroom);
        let headline = activeDay.classroom.label;
        let desc = '';
        if (activeDay.classroom.state === 'PRESENT') {
          headline = activeDay.classroom.localTime ? `Presente · ${activeDay.classroom.localTime}` : 'Presente en aula';
          desc = `Asistencia confirmada en la lista oficial de ${activeDay.sectionLabel}.`;
        } else if (activeDay.classroom.state === 'PENDING') {
          desc = `La lista de ${activeDay.sectionLabel.split(' · ')[0]} sigue abierta o pendiente de cierre. Nunca se marca como falta.`;
        } else if (activeDay.classroom.state === 'REQUIRES_REVIEW') {
          desc = 'La sesión de aula se encuentra en reconciliación institucional.';
        } else if (activeDay.classroom.state === 'ABSENT') {
          desc = activeDay.classroom.justification === 'JUSTIFIED'
            ? 'Ausencia en aula con justificación aprobada por el colegio.'
            : 'No se registró presencia en la lista cerrada del salón.';
        } else if (activeDay.classroom.state === 'EXEMPT') {
          desc = 'Exoneración institucional vigente para asistencia en aula.';
        } else if (activeDay.classroom.state === 'FUTURE') {
          desc = 'La lista de aula se abrirá al iniciar la jornada escolar.';
        } else {
          desc = activeDay.holidayName ? `${activeDay.holidayName} · no corresponde pase de lista.` : 'No corresponde pase de lista de aula.';
        }

        const pulse = activeDay.classroom.state === 'PENDING' ? '<span class="st-por-pulse-dot" aria-hidden="true"></span>' : '';
        cards.push(`<article class="st-por-journey-card ${am.tone}">
          <div class="st-por-journey-top">
            <div class="st-por-journey-channel">
              <div class="st-por-journey-icon" style="background:${am.bg};color:${am.fg};">${am.icon}</div>
              <div>
                <span class="st-por-journey-question">¿Ya pasaron lista?</span>
                <span class="st-por-journey-label">Control de Aula</span>
              </div>
            </div>
            <span class="st-por-journey-pill" style="background:${am.bg};color:${am.fg};">${pulse}${escapeHtml(activeDay.classroom.label)}</span>
          </div>
          <h4 class="st-por-journey-value">${escapeHtml(headline)}</h4>
          <p class="st-por-journey-desc">${escapeHtml(desc)}</p>
        </article>`);
      }

      const todayShort = parseIso(school.today);
      const returnBtn = !isActualToday
        ? `<button type="button" class="st-por-btn-outline" data-por-week-iso="${escapeHtml(school.today)}">Volver a hoy (${todayShort.getUTCDate()} ${MONTH_SHORT[todayShort.getUTCMonth()].toLowerCase()})</button>`
        : '';

      const weekFirst = ov.weekStrip[0];
      const weekLast = ov.weekStrip[ov.weekStrip.length - 1];
      const weekTitle = weekFirst && weekLast
        ? `Esta semana · ${parseIso(weekFirst.date).getUTCDate()} ${MONTH_SHORT[parseIso(weekFirst.date).getUTCMonth()].toLowerCase()} al ${parseIso(weekLast.date).getUTCDate()} ${MONTH_SHORT[parseIso(weekLast.date).getUTCMonth()].toLowerCase()}`
        : 'Esta semana';

      const weekPillsHtml = ov.weekStrip.map((day, idx) => {
        const dt = parseIso(day.date);
        const isActive = day.date === activeDay.date;
        const isToday = day.date === school.today;
        const isNoClass = !day.isSchoolDay && !day.isFuture;
        const dots = [];
        if (day.isSchoolDay && !day.isFuture) {
          if (school.gateEnabled) dots.push(`<span class="st-por-wp-dot" style="background:${gateVisual(day.gate).dot};" title="Puerta: ${escapeHtml(day.gate.label)}"></span>`);
          if (school.classEnabled) dots.push(`<span class="st-por-wp-dot" style="background:${classVisual(day.classroom).dot};" title="Aula: ${escapeHtml(day.classroom.label)}"></span>`);
        } else if (isNoClass) {
          dots.push('<span class="st-por-wp-dot" style="background:#C9BBC0;width:14px;height:4px;border-radius:3px;"></span>');
        } else {
          dots.push('<span class="st-por-wp-dot" style="background:#DFD2D6;"></span>');
        }
        return `<button type="button" class="st-por-week-pill ${isActive ? 'is-active' : ''} ${isNoClass ? 'is-noclass' : ''}" data-por-week-iso="${escapeHtml(day.date)}" aria-pressed="${isActive}">
          <span class="st-por-wp-day">${WEEKDAYS_SHORT[idx] || ''}</span>
          <span class="st-por-wp-num">${dt.getUTCDate()}</span>
          <span class="st-por-wp-dots">${dots.join('')}</span>
          ${isToday ? '<span class="st-por-wp-tag">Hoy</span>' : ''}
        </button>`;
      }).join('');

      const recentHtml = ov.recentRecords.length
        ? ov.recentRecords.map((day) => {
            const gm = gateVisual(day.gate);
            const am = classVisual(day.classroom);
            const noticeBadge = day.publicNotices.length ? '<span class="st-por-badge-justif">✦ Nota</span>' : '';
            const pCol = school.gateEnabled
              ? `<span class="st-por-status-chip" style="background:${gm.bg};color:${gm.fg};">${gm.sym} Puerta: ${escapeHtml(day.gate.localTime || day.gate.label)}</span>`
              : '<span style="font-size:12px;color:var(--por-ink-muted);">Puerta desactivada</span>';
            const aCol = school.classEnabled
              ? `<span class="st-por-status-chip" style="background:${am.bg};color:${am.fg};">${am.sym} Aula: ${escapeHtml(day.classroom.label)}${day.classroom.localTime ? ' · ' + escapeHtml(day.classroom.localTime) : ''}</span>`
              : '<span style="font-size:12px;color:var(--por-ink-muted);">Aula desactivada</span>';
            return `<button type="button" class="st-por-record-row" data-por-jump-iso="${escapeHtml(day.date)}">
              <div class="st-por-rec-date">
                <strong>${escapeHtml(formatShortDate(day.date))}</strong>
                <span>${day.isHistoricalSection ? 'Histórico · ' : ''}${escapeHtml(day.sectionLabel)} ${noticeBadge}</span>
              </div>
              <div>${pCol}</div>
              <div>${aCol}</div>
              <span style="color:var(--por-burgundy-active);font-weight:700;font-size:13px;">Ver ficha →</span>
            </button>`;
          }).join('')
        : '<div style="padding:20px;color:var(--por-ink-muted);">Aún no hay jornadas lectivas recientes registradas para este estudiante.</div>';

      const syncTime = formatClock(ov.computedAt, school.timezone);

      return `<section class="st-por-hoy-board">
          <div class="st-por-hoy-head">
            <div class="st-por-hoy-title">
              <h3>${isActualToday ? 'Estado de la jornada' : 'Resumen del día seleccionado'}</h3>
              <span class="st-por-date-tag">${escapeHtml(formatLongDate(activeDay.date))}</span>
              ${returnBtn}
            </div>
            <div class="st-por-sync-seal"><span class="st-por-sync-dot" aria-hidden="true"></span>Última consulta · ${escapeHtml(syncTime || 'al día')}</div>
          </div>
          <div class="st-por-journey-grid ${cards.length === 1 ? 'is-single' : ''}">${cards.join('')}</div>
        </section>
        <section class="st-por-week-card">
          <div class="st-por-week-head">
            <h3>${escapeHtml(weekTitle)}</h3>
            <div class="st-por-week-actions">
              <button type="button" class="st-por-btn-solid" data-por-goto="calendario">Ver mes completo</button>
              <button type="button" class="st-por-btn-outline" data-por-goto="historial">Consultar meses anteriores</button>
            </div>
          </div>
          <div class="st-por-week-pills">${weekPillsHtml}</div>
        </section>
        <section>
          <div class="st-por-section-head">
            <h3>Últimos registros</h3>
            <button type="button" class="st-por-btn-outline" data-por-goto="calendario">Abrir en Calendario →</button>
          </div>
          <div class="st-por-card"><div class="st-por-records-list">${recentHtml}</div></div>
        </section>`;
    }

    function buildMonthSummaryHtml(ov) {
      const mInfo = ov.availableMonths.find((m) => m.ym === ov.month);
      const monthLabel = mInfo ? mInfo.label : ov.month;
      const sum = ov.monthSummary;
      const pills = [];

      if (sum.gate) {
        pills.push(`<span class="st-por-metric-pill is-puerta">↳ Ingresos puerta: ${sum.gate.entries}</span>`);
        if (sum.gate.late > 0) pills.push(`<span class="st-por-metric-pill is-amber">◷ Tardanzas puerta: ${sum.gate.late}</span>`);
        if (sum.gate.noEntry > 0) pills.push(`<span class="st-por-metric-pill is-crimson">✕ Sin ingreso: ${sum.gate.noEntry}</span>`);
        if (sum.gate.pending > 0) pills.push(`<span class="st-por-metric-pill is-amber">◌ Puerta en curso: ${sum.gate.pending}</span>`);
      }
      if (sum.classroom) {
        pills.push(`<span class="st-por-metric-pill is-aula">✓ Presente aula: ${sum.classroom.present}</span>`);
        if (sum.classroom.pending > 0) pills.push(`<span class="st-por-metric-pill is-amber">◌ Listas pendientes: ${sum.classroom.pending}</span>`);
        if (sum.classroom.absent > 0) {
          const jLabel = sum.classroom.absentJustified > 0 ? ` (${sum.classroom.absentJustified} justif.)` : '';
          pills.push(`<span class="st-por-metric-pill is-crimson">✕ Faltas aula: ${sum.classroom.absent}${jLabel}</span>`);
        }
      }
      if (sum.noticesCount > 0) pills.push(`<span class="st-por-metric-pill is-violet">✦ Notas colegio: ${sum.noticesCount}</span>`);
      if (sum.holidaysCount > 0) pills.push(`<span class="st-por-metric-pill is-holiday">★ Feriados: ${sum.holidaysCount}</span>`);

      if (!pills.length) {
        pills.push('<span class="st-por-metric-pill">Sin jornadas lectivas transcurridas en este mes</span>');
      }

      return `<section class="st-por-month-summary" aria-label="Resumen del mes">
        <div class="st-por-summary-label">
          Resumen de ${escapeHtml(monthLabel)}
          <small>${sum.schoolDaysElapsed} día(s) lectivo(s) transcurrido(s) hasta hoy</small>
        </div>
        <div class="st-por-summary-metrics">${pills.join('')}</div>
      </section>`;
    }

    function buildCalendarHtml(ov, contextKey) {
      const school = ov.school;
      const mIdx = ov.availableMonths.findIndex((m) => m.ym === ov.month);
      const mObj = ov.availableMonths[mIdx] || { ym: ov.month, label: ov.month, shortLabel: ov.month };
      const firstDay = parseIso(`${ov.month}-01`);
      const startOffset = (firstDay.getUTCDay() + 6) % 7;
      const daysInMonth = ov.calendarDays.length;
      const prevMonthLast = new Date(Date.UTC(firstDay.getUTCFullYear(), firstDay.getUTCMonth(), 0)).getUTCDate();

      let activeFilter = null;
      if (state.legendHighlight) activeFilter = state.legendHighlight;
      else if (contextKey === 'historial' && state.histFilter !== 'todos') activeFilter = state.histFilter;
      else if (state.pendingOnly && school.classEnabled) activeFilter = 'pendientes';

      let cellsHtml = '';
      for (let i = startOffset - 1; i >= 0; i--) {
        cellsHtml += `<div class="st-por-cal-cell is-outside" aria-hidden="true"><span class="st-por-day-num">${prevMonthLast - i}</span></div>`;
      }

      for (const day of ov.calendarDays) {
        const dt = parseIso(day.date);
        const dayNum = dt.getUTCDate();
        const isSelected = day.date === state.selectedIso;
        const isToday = day.date === school.today;
        const isHoliday = Boolean(day.holidayName);
        const isNoClass = !day.isSchoolDay && !day.isFuture && !isHoliday;
        const isNoData = day.isFuture;
        const isPending = school.classEnabled && (day.classroom.state === 'PENDING' || day.classroom.state === 'REQUIRES_REVIEW');
        const match = matchesFilter(day, activeFilter, school);

        const cls = ['st-por-cal-cell'];
        if (isSelected) cls.push('is-selected');
        if (isToday) cls.push('is-today');
        if (isHoliday) cls.push('is-holiday');
        else if (isNoClass) cls.push('is-noclass');
        else if (isNoData) cls.push('is-nodata');
        if (activeFilter) {
          if (!match) cls.push('is-dimmed');
          else if (activeFilter === 'pendientes' && isPending) cls.push('is-pending-hl');
          else if (state.legendHighlight) cls.push('is-legend-hl');
        }

        const badges = [];
        if (isHoliday) badges.push(`<span class="st-por-badge-star" title="${escapeHtml(day.holidayName)}">★</span>`);
        if (day.publicNotices.length > 0) badges.push(`<span class="st-por-badge-justif" title="${escapeHtml(day.publicNotices[0].title)}">✦ Nota</span>`);
        if (day.isHistoricalSection && day.isSchoolDay && !day.isFuture && !day.publicNotices.length) {
          badges.push(`<span class="st-por-badge-hist" title="Sección histórica: ${escapeHtml(day.sectionLabel)}">${escapeHtml(day.sectionLabel.split(' · ')[0])}</span>`);
        }

        let bodyHtml = '';
        if (isHoliday) {
          bodyHtml = `<div class="st-por-cell-holiday-name">${escapeHtml(day.holidayName)}</div>`;
        } else if (day.dayType === 'NOT_ENROLLED') {
          bodyHtml = '<div class="st-por-cal-signals"><div class="st-por-sig-noclass">Sin matrícula</div></div>';
        } else if (isNoClass) {
          bodyHtml = '<div class="st-por-cal-signals"><div class="st-por-sig-noclass">Sin clases</div></div>';
        } else if (isNoData) {
          bodyHtml = '<div class="st-por-cal-signals"><div class="st-por-sig-nodata">Sin datos</div></div>';
        } else {
          const sigs = [];
          if (school.gateEnabled) {
            const gm = gateVisual(day.gate);
            const pTxt = day.gate.state === 'ENTRY'
              ? (compactTime(day.gate.localTime) || 'Ingreso')
              : day.gate.state === 'PENDING'
                ? 'En curso'
                : day.gate.state === 'NO_ENTRY'
                  ? 'No reg.'
                  : day.gate.label;
            sigs.push(`<div class="st-por-sig-pill ${gm.sig}"><span class="st-por-sig-channel">P</span><span>${gm.sym}</span><span>${escapeHtml(pTxt)}</span></div>`);
          }
          if (school.classEnabled) {
            const am = classVisual(day.classroom);
            const aTxt = day.classroom.state === 'PRESENT'
              ? 'Presente'
              : day.classroom.state === 'PENDING'
                ? 'En curso'
                : day.classroom.state === 'ABSENT'
                  ? (day.classroom.justification === 'JUSTIFIED' ? 'Justif.' : 'No reg.')
                  : day.classroom.label;
            sigs.push(`<div class="st-por-sig-pill ${am.sig}"><span class="st-por-sig-channel">A</span><span>${am.sym}</span><span>${escapeHtml(aTxt)}</span></div>`);
          }
          bodyHtml = `<div class="st-por-cal-signals">${sigs.join('')}</div>`;
        }

        const ariaParts = [formatLongDate(day.date)];
        if (isHoliday) ariaParts.push(day.holidayName);
        else if (isNoClass) ariaParts.push('Día sin clases');
        else if (isNoData) ariaParts.push('Sin datos');
        else {
          if (school.gateEnabled) ariaParts.push(`Puerta: ${day.gate.label}`);
          if (school.classEnabled) ariaParts.push(`Aula: ${day.classroom.label}`);
        }

        cellsHtml += `<button type="button" class="${cls.join(' ')}" data-por-iso="${escapeHtml(day.date)}" aria-label="${escapeHtml(ariaParts.join('. '))}" aria-pressed="${isSelected}">
          <div class="st-por-cal-cell-top">
            <span class="st-por-day-num">${dayNum}</span>
            <span class="st-por-cell-badges">${badges.join('')}</span>
          </div>
          ${bodyHtml}
        </button>`;
      }

      const tail = (7 - ((startOffset + daysInMonth) % 7)) % 7;
      for (let t = 1; t <= tail; t++) {
        cellsHtml += `<div class="st-por-cal-cell is-outside" aria-hidden="true"><span class="st-por-day-num">${t}</span></div>`;
      }

      const monthHolidays = ov.calendarDays.filter((d) => Boolean(d.holidayName));
      const holidayContent = monthHolidays.length
        ? `<div class="st-por-holiday-chips">${monthHolidays.map((h) => {
            const dNum = parseIso(h.date).getUTCDate();
            const isSel = h.date === state.selectedIso ? 'is-selected' : '';
            return `<button type="button" class="st-por-holiday-chip ${isSel}" data-por-iso="${escapeHtml(h.date)}">★ ${dNum} ${escapeHtml(mObj.shortLabel.toLowerCase())} · ${escapeHtml(h.holidayName)}</button>`;
          }).join('')}</div>`
        : `<span class="st-por-holiday-empty">Sin feriados ni suspensiones registrados en ${escapeHtml(mObj.label)}</span>`;

      const legendItems = [];
      if (school.gateEnabled) legendItems.push({ key: 'puerta_ok', bg: 'var(--por-puerta-bg)', fg: 'var(--por-puerta)', sym: '↳', label: 'Puerta' });
      if (school.classEnabled) {
        legendItems.push({ key: 'aula_ok', bg: 'var(--por-aula-bg)', fg: 'var(--por-aula)', sym: '✓', label: 'Aula' });
        legendItems.push({ key: 'pendientes', bg: 'var(--por-amber-bg)', fg: 'var(--por-amber)', sym: '◌', label: 'Lista en curso' });
      }
      legendItems.push({ key: 'no_registrado', bg: 'var(--por-crimson-bg)', fg: 'var(--por-crimson)', sym: '✕', label: 'No registrado' });
      legendItems.push({ key: 'feriados', bg: 'var(--por-holiday-bg-2)', fg: 'var(--por-holiday)', sym: '★', label: 'Feriado' });
      legendItems.push({ key: 'justificados', bg: 'var(--por-violet-bg)', fg: 'var(--por-violet)', sym: '✦', label: 'Nota colegio' });
      legendItems.push({ key: 'sin_clases', bg: 'var(--por-noclass-bg)', fg: 'var(--por-noclass)', sym: '—', label: 'Sin clases' });

      const pendingBtn = school.classEnabled
        ? `<button type="button" class="st-por-pending-chip ${state.pendingOnly ? 'is-active' : ''}" data-por-action="toggle-pending">
            <span class="st-por-pulse-dot" aria-hidden="true"></span>
            Listas pendientes (${ov.monthSummary.pendingCount})
          </button>`
        : '';

      const canPrev = mIdx > 0;
      const canNext = mIdx >= 0 && mIdx < ov.availableMonths.length - 1;

      return `<div class="st-por-cal-card">
        <div class="st-por-cal-header">
          <div class="st-por-cal-nav">
            <div class="st-por-cal-arrows">
              <button type="button" class="st-por-arrow-btn" data-por-action="prev-month" ${canPrev ? '' : 'disabled'} aria-label="Mes anterior">‹</button>
              <button type="button" class="st-por-arrow-btn" data-por-action="next-month" ${canNext ? '' : 'disabled'} aria-label="Mes siguiente">›</button>
            </div>
            <h3 class="st-por-cal-title">${escapeHtml(mObj.label)}</h3>
          </div>
          <div>${pendingBtn}</div>
        </div>
        <div class="st-por-holiday-ribbon">
          <span class="st-por-holiday-ribbon-label">★ Feriados del mes</span>
          ${holidayContent}
        </div>
        <div class="st-por-cal-weekdays">${WEEKDAYS_SHORT.map((w) => `<span>${w}</span>`).join('')}</div>
        <div class="st-por-cal-days">${cellsHtml}</div>
        <div class="st-por-cal-legend" aria-label="Leyenda interactiva">${legendItems.map((it) =>
          `<button type="button" class="st-por-legend-btn ${state.legendHighlight === it.key ? 'is-active' : ''}" data-por-legend="${it.key}">
            <span class="st-por-legend-swatch" style="background:${it.bg};color:${it.fg};">${it.sym}</span>${escapeHtml(it.label)}
          </button>`
        ).join('')}</div>
      </div>`;
    }

    function buildDayCardHtml(ov) {
      const school = ov.school;
      const day = ov.calendarDays.find((d) => d.date === state.selectedIso) || ov.calendarDays[0] || ov.todayRecord;
      const dt = parseIso(day.date);
      const dayNum = dt.getUTCDate();
      const weekday = WEEKDAYS_LONG[dt.getUTCDay()];
      const monthYear = `${MONTH_NAMES[dt.getUTCMonth()]} de ${dt.getUTCFullYear()}`;

      const rows = [];
      if (school.gateEnabled) {
        const gm = gateVisual(day.gate);
        const hint = day.gate.state === 'ENTRY'
          ? (day.gate.punctuality === 'LATE' ? 'Ingreso registrado posterior a la tolerancia' : 'Ingreso validado en portería escolar')
          : day.gate.state === 'PENDING'
            ? 'Jornada abierta o sin marcación consolidada'
            : day.gate.state === 'REQUIRES_REVIEW'
              ? 'La jornada de puerta figura en revisión institucional'
              : day.gate.state === 'EXEMPT'
                ? 'Exoneración institucional vigente para el control de ingreso'
                : day.gate.state === 'NO_ENTRY'
                  ? 'Jornada cerrada sin marcación en puerta'
                  : day.gate.state === 'FUTURE'
                    ? 'Jornada aún no iniciada'
                    : 'No corresponde control de ingreso';
        const badgeCls = day.gate.localTime ? '' : (day.gate.state === 'PENDING' ? 'is-pending' : 'is-muted');
        const badgeTxt = day.gate.localTime || (day.gate.state === 'PENDING' ? 'En curso' : 'Sin hora');

        rows.push(`<div class="st-por-control-row">
          <div class="st-por-control-left">
            <div class="st-por-control-icon" style="background:${gm.bg};color:${gm.fg};">${gm.icon}</div>
            <div class="st-por-control-text">
              <small>Puerta</small>
              <strong>${escapeHtml(day.gate.label)}</strong>
              <span>${escapeHtml(hint)}</span>
            </div>
          </div>
          <span class="st-por-time-badge ${badgeCls}">${escapeHtml(badgeTxt)}</span>
        </div>`);
      }

      if (school.classEnabled) {
        const am = classVisual(day.classroom);
        const hint = day.classroom.state === 'PRESENT'
          ? `Asistencia confirmada en ${day.sectionLabel}`
          : day.classroom.state === 'PENDING'
            ? 'La lista del salón aún no está cerrada; nunca se marca falta automática'
            : day.classroom.state === 'REQUIRES_REVIEW'
              ? 'La sesión de aula se encuentra en reconciliación institucional'
              : day.classroom.state === 'EXEMPT'
                ? 'Exoneración institucional vigente para asistencia en aula'
                : day.classroom.state === 'ABSENT'
                  ? (day.classroom.justification === 'JUSTIFIED' ? 'Ausencia con justificación aprobada por el colegio' : 'Ausencia registrada en lista cerrada de aula')
                  : day.classroom.state === 'FUTURE'
                    ? 'Jornada aún no iniciada'
                    : 'No corresponde pase de lista en aula';
        const badgeCls = day.classroom.localTime ? '' : (day.classroom.state === 'PENDING' ? 'is-pending' : 'is-muted');
        const badgeTxt = day.classroom.localTime || (day.classroom.state === 'PENDING' ? 'En curso' : 'Sin hora');

        rows.push(`<div class="st-por-control-row">
          <div class="st-por-control-left">
            <div class="st-por-control-icon" style="background:${am.bg};color:${am.fg};">${am.icon}</div>
            <div class="st-por-control-text">
              <small>Aula</small>
              <strong>${escapeHtml(day.classroom.label)}</strong>
              <span>${escapeHtml(hint)}</span>
            </div>
          </div>
          <span class="st-por-time-badge ${badgeCls}">${escapeHtml(badgeTxt)}</span>
        </div>`);
      }

      const holidayBlock = day.holidayName
        ? `<div class="st-por-day-holiday-banner">
            <span aria-hidden="true">★</span>
            <div><strong>${escapeHtml(day.holidayName)}</strong><span>${escapeHtml(day.dayTypeLabel)}</span></div>
          </div>`
        : '';

      const noticesHtml = day.publicNotices.map((n) => {
        const ctxLabel = n.context === 'GATE' ? 'Puerta' : 'Aula';
        const applied = n.appliedAt ? ` · Actualizado ${formatShortDate(n.appliedAt.slice(0, 10))}` : '';
        return `<div class="st-por-notice-card">
          <strong>✦ ${escapeHtml(n.kind === 'JUSTIFICATION' ? 'Justificación aprobada' : 'Corrección institucional')} · ${ctxLabel}</strong>
          <div>${escapeHtml(n.title)}${escapeHtml(applied)}</div>
        </div>`;
      }).join('');

      let contextNote = '';
      if (day.isHistoricalSection) {
        contextNote = `En esta fecha el estudiante pertenecía a la sección histórica ${day.sectionLabel}.`;
      } else if (day.dayType === 'NOT_ENROLLED') {
        contextNote = 'Fecha anterior al inicio de la matrícula escolar vigente.';
      } else if (day.isFuture) {
        contextNote = 'Fecha por transcurrir. Los registros aparecerán al iniciar la jornada.';
      } else if (!day.isSchoolDay && !day.holidayName) {
        contextNote = 'Fin de semana o día sin actividades escolares programadas.';
      } else if (school.gateEnabled && school.classEnabled) {
        contextNote = 'Puerta y Aula son controles independientes: ninguno deduce ni reemplaza el registro del otro.';
      }

      return `<aside class="st-por-day-card" aria-label="Ficha del día seleccionado">
        <div class="st-por-day-header">
          <div class="st-por-day-header-top">
            <span class="st-por-day-weekday">${escapeHtml(weekday)}</span>
            <span class="st-por-day-section-badge ${day.isHistoricalSection ? 'is-historical' : ''}">
              ${day.isHistoricalSection ? 'Sección histórica · ' : ''}${escapeHtml(day.sectionLabel)}
            </span>
          </div>
          <div class="st-por-day-hero">
            <div class="st-por-day-big-num" data-por-day-target>${dayNum}</div>
            <div class="st-por-day-hero-info">
              <span class="st-por-day-hero-month">${escapeHtml(monthYear)}</span>
              <span class="st-por-day-hero-student">${escapeHtml(ov.student.fullName)}</span>
            </div>
          </div>
          ${holidayBlock}
        </div>
        <div class="st-por-day-body">
          ${rows.join('')}
          ${noticesHtml}
          ${contextNote ? `<div class="st-por-day-note">${escapeHtml(contextNote)}</div>` : ''}
        </div>
      </aside>`;
    }

    function buildHistoryExplorerHtml(ov) {
      const school = ov.school;
      const yearLabel = ov.student.academicYearName ? `Año escolar ${ov.student.academicYearName}` : `Año ${ov.month.slice(0, 4)}`;

      const monthTabs = ov.availableMonths.map((m) => {
        const active = m.ym === ov.month;
        return `<button type="button" class="st-por-month-tab ${active ? 'is-active' : ''}" data-por-month="${escapeHtml(m.ym)}" aria-pressed="${active}">
          <strong>${escapeHtml(m.shortLabel)}</strong>
          <small>${m.year}</small>
        </button>`;
      }).join('');

      const filters = [
        { key: 'todos', label: 'Todos' },
        ...(school.classEnabled ? [{ key: 'pendientes', label: 'Listas pendientes' }] : []),
        { key: 'justificados', label: 'Justificaciones / correcciones' },
        { key: 'feriados', label: 'Feriados' },
        { key: 'no_registrado', label: 'No registrado' },
      ];

      const milestonesHtml = ov.milestones.length
        ? `<div class="st-por-milestones-bar">
            <span class="st-por-filter-label">Hitos y novedades:</span>
            ${ov.milestones.map((ms) => `<button type="button" class="st-por-milestone-chip" data-por-milestone-iso="${escapeHtml(ms.date)}">✦ ${escapeHtml(ms.label)}</button>`).join('')}
          </div>`
        : '';

      return `<section class="st-por-history-explorer">
        <div class="st-por-history-top">
          <div class="st-por-year-box">${escapeHtml(yearLabel)}</div>
          <div class="st-por-month-strip" role="group" aria-label="Meses del año escolar">${monthTabs}</div>
        </div>
        <div class="st-por-filter-bar" role="group" aria-label="Filtrar días del mes">
          <span class="st-por-filter-label">Filtrar días:</span>
          ${filters.map((f) => `<button type="button" class="st-por-filter-pill ${state.histFilter === f.key ? 'is-active' : ''}" data-por-hfilter="${f.key}" aria-pressed="${state.histFilter === f.key}">${escapeHtml(f.label)}</button>`).join('')}
        </div>
        ${milestonesHtml}
      </section>`;
    }

    function buildProfileHtml(profile) {
      const g = profile.guardian;
      const students = profile.students || [];
      const supportText = profile.school.supportContact
        ? `Si cambió tu teléfono o correo, o falta vincular un estudiante a tu cuenta, comunícate con Administración del colegio (${profile.school.supportContact}).`
        : 'Si cambió tu teléfono o correo, o falta vincular un estudiante a tu cuenta, comunícate con Administración del colegio.';

      const childrenHtml = students.length
        ? students.map((st) => {
            const rel = RELATIONSHIP_LABELS[st.relationship] || st.relationship || 'Apoderado';
            return `<div class="st-por-linked-student">
              <div class="st-por-linked-left">
                <span class="st-por-linked-avatar" aria-hidden="true">${escapeHtml(initialLetter(st.givenNames))}</span>
                <div class="st-por-linked-text">
                  <strong>${escapeHtml(st.fullName)}</strong>
                  <span>${escapeHtml(st.sectionLabel)}${st.shiftName ? ' · ' + escapeHtml(st.shiftName) : ''} · ${escapeHtml(rel)}</span>
                  <div class="st-por-linked-tags">
                    <span class="st-por-badge-ok">Vínculo vigente</span>
                    ${st.isPrimaryContact ? '<span class="st-por-badge-neutral">Contacto principal</span>' : ''}
                  </div>
                </div>
              </div>
              <button type="button" class="st-por-btn-outline" data-por-profile-jump="${escapeHtml(st.id)}">Ver su jornada</button>
            </div>`;
          }).join('')
        : '<p style="margin:0;color:var(--por-ink-muted);">No hay estudiantes vinculados vigentes en este colegio.</p>';

      return `<section class="st-por-profile-intro">
          <div class="st-por-profile-monogram" aria-hidden="true">${escapeHtml(initialLetter(g.fullName))}</div>
          <div>
            <h3>${escapeHtml(g.fullName)}</h3>
            <p>Apoderado · ${escapeHtml(profile.school.name)}</p>
          </div>
        </section>
        <div class="st-por-profile-grid">
          <section class="st-por-card st-por-profile-card">
            <h3>Datos de contacto</h3>
            <dl class="st-por-contact-list">
              <div class="st-por-contact-item">
                <dt>Correo de acceso</dt>
                <dd>${escapeHtml(g.email || 'No registrado')}</dd>
              </div>
              <div class="st-por-contact-item">
                <dt>Celular registrado</dt>
                <dd>${escapeHtml(g.phone || 'No registrado')}</dd>
              </div>
              <div class="st-por-contact-item">
                <dt>Prioridad de contacto</dt>
                <dd>${g.isPrimaryContactAny ? '<span class="st-por-badge-ok">Contacto principal</span>' : '<span class="st-por-badge-neutral">Contacto vinculado</span>'}</dd>
              </div>
            </dl>
          </section>
          <section class="st-por-card st-por-profile-card">
            <h3>Estudiantes vinculados</h3>
            ${childrenHtml}
          </section>
        </div>
        <section class="st-por-profile-help">
          <h3>Actualiza tus datos con Administración</h3>
          <p>${escapeHtml(supportText)}</p>
        </section>`;
    }

    function animateFlight(originRect, dayNum) {
      if (!originRect || prefersReducedMotion() || !Element.prototype.animate) return;
      const targetEl = root.querySelector('[data-por-day-target]');
      if (!targetEl) return;
      const dst = targetEl.getBoundingClientRect();
      if (!originRect.width || !dst.width) return;

      targetEl.classList.add('is-flying');
      const flyer = doc.createElement('div');
      flyer.className = 'st-por-flying-num';
      flyer.textContent = String(dayNum);
      const startX = originRect.left + originRect.width / 2 - 12;
      const startY = originRect.top;
      flyer.style.left = `${startX}px`;
      flyer.style.top = `${startY}px`;
      flyer.style.fontSize = '18px';
      doc.body.appendChild(flyer);

      const dx = dst.left - startX;
      const dy = dst.top - startY;
      const anim = flyer.animate([
        { transform: 'translate(0px, 0px) scale(1)', fontSize: '18px', opacity: 0.95 },
        { transform: `translate(${dx * 0.52}px, ${dy * 0.42 - 18}px) scale(1.1)`, fontSize: '42px', opacity: 1, offset: 0.55 },
        { transform: `translate(${dx}px, ${dy}px) scale(1)`, fontSize: '64px', opacity: 1 },
      ], { duration: 360, easing: 'cubic-bezier(0.22, 1, 0.36, 1)', fill: 'forwards' });

      anim.onfinish = function () {
        targetEl.classList.remove('is-flying');
        flyer.remove();
      };
    }

    function render(flight) {
      if (disposed) return;

      if (state.loadingProfile) {
        root.innerHTML = `<div class="st-por"><section class="st-por-banner-state"><h3 class="app-loading-caption" role="status"><span class="app-loading-dots" aria-hidden="true"><i></i></span>Cargando portal familiar…</h3><p>Verificando tus vínculos vigentes y la configuración del colegio.</p></section></div>`;
        return;
      }

      if (state.error && !state.profile) {
        root.innerHTML = `<div class="st-por"><section class="st-por-banner-state" role="alert"><h3>No pudimos cargar el portal familiar</h3><p>${escapeHtml(state.error)}</p><button type="button" class="st-por-btn-solid" data-por-action="retry">Volver a intentar</button></section></div>`;
        return;
      }

      let bodyHtml = '';
      if (state.view === 'perfil') {
        bodyHtml = buildProfileHtml(state.profile);
      } else if (!state.profile.students.length) {
        bodyHtml = `<section class="st-por-banner-state">
          <h3>Sin estudiantes vinculados vigentes</h3>
          <p>Actualmente no tienes estudiantes con vínculo activo en este colegio. Si crees que falta vincular a tu hijo, comunícate con Administración.</p>
          <button type="button" class="st-por-btn-outline" data-por-goto="perfil">Ver mis datos</button>
        </section>`;
      } else if (state.loadingOverview && !state.overview) {
        bodyHtml = `<section class="st-por-banner-state"><h3 class="app-loading-caption" role="status"><span class="app-loading-dots" aria-hidden="true"><i></i></span>Consultando asistencia…</h3><p>Obteniendo registros vigentes de Puerta y Aula desde el servidor.</p></section>`;
      } else if (state.error && !state.overview) {
        bodyHtml = `<section class="st-por-banner-state" role="alert"><h3>No pudimos consultar al estudiante</h3><p>${escapeHtml(state.error)}</p><button type="button" class="st-por-btn-solid" data-por-action="retry">Volver a intentar</button></section>`;
      } else if (state.overview) {
        const loadingBanner = state.loadingOverview
          ? '<p style="margin:0 0 10px;font-size:12.5px;color:var(--por-ink-muted);">Actualizando mes consultado…</p>'
          : '';
        if (state.view === 'hoy') {
          bodyHtml = loadingBanner + buildHoyHtml(state.overview);
        } else if (state.view === 'calendario') {
          bodyHtml = loadingBanner + buildMonthSummaryHtml(state.overview) +
            `<div class="st-por-split">${buildCalendarHtml(state.overview, 'calendario')}${buildDayCardHtml(state.overview)}</div>`;
        } else if (state.view === 'historial') {
          bodyHtml = loadingBanner + buildHistoryExplorerHtml(state.overview) + buildMonthSummaryHtml(state.overview) +
            `<div class="st-por-split">${buildCalendarHtml(state.overview, 'historial')}${buildDayCardHtml(state.overview)}</div>`;
        }
      }

      root.innerHTML = `<div class="st-por">${buildHeaderHtml()}${bodyHtml}</div>`;

      if (flight && flight.origin && (state.view === 'calendario' || state.view === 'historial')) {
        animateFlight(flight.origin, flight.dayNum);
      }
    }

    function gotoView(nextView) {
      const view = normalizeView(nextView);
      if (isNativeView(view) && onNavigatePage) {
        onNavigatePage(view);
        return;
      }
      state.view = view;
      if (onNavigatePage) onNavigatePage(state.view);
      render();
    }

    function handleClick(event) {
      const target = event.target;
      if (!target || !target.closest) return;

      const retry = target.closest('[data-por-action="retry"]');
      if (retry) {
        if (!state.profile) loadProfile();
        else loadOverview(state.studentId, state.month);
        return;
      }

      const studentBtn = target.closest('[data-por-student]');
      if (studentBtn) {
        const nextId = studentBtn.dataset.porStudent;
        if (nextId && nextId !== state.studentId && state.profile?.students?.some(student => student.id === nextId)) {
          state.studentId = nextId;
          state.hoyWeekIso = '';
          state.selectedIso = '';
          state.legendHighlight = null;
          onStudentChange?.(nextId);
          loadOverview(nextId, state.month || (state.profile && state.profile.school.today.slice(0, 7)));
        }
        return;
      }

      const profileJump = target.closest('[data-por-profile-jump]');
      if (profileJump) {
        const nextId = profileJump.dataset.porProfileJump;
        if (isNativeView('hoy') && onNavigatePage) {
          if (state.profile?.students?.some(student => student.id === nextId)) onStudentChange(nextId);
          gotoView('hoy');
          return;
        }
        state.view = 'hoy';
        if (onNavigatePage) onNavigatePage('hoy');
        if (nextId && nextId !== state.studentId) {
          state.studentId = nextId;
          state.hoyWeekIso = '';
          state.selectedIso = '';
          loadOverview(nextId, state.profile ? state.profile.school.today.slice(0, 7) : '');
        } else {
          render();
        }
        return;
      }

      const gotoBtn = target.closest('[data-por-goto]');
      if (gotoBtn) {
        gotoView(gotoBtn.dataset.porGoto);
        return;
      }

      const weekBtn = target.closest('[data-por-week-iso]');
      if (weekBtn) {
        state.hoyWeekIso = weekBtn.dataset.porWeekIso;
        render();
        return;
      }

      const jumpIsoBtn = target.closest('[data-por-jump-iso]');
      if (jumpIsoBtn) {
        const iso = jumpIsoBtn.dataset.porJumpIso;
        const ym = iso.slice(0, 7);
        state.view = 'calendario';
        state.legendHighlight = null;
        if (onNavigatePage) onNavigatePage('calendario');
        if (state.overview && state.overview.month === ym) {
          state.selectedIso = iso;
          render();
        } else {
          loadOverview(state.studentId, ym, iso);
        }
        return;
      }

      const milestoneBtn = target.closest('[data-por-milestone-iso]');
      if (milestoneBtn) {
        const iso = milestoneBtn.dataset.porMilestoneIso;
        const ym = iso.slice(0, 7);
        state.histFilter = 'todos';
        state.legendHighlight = null;
        if (state.overview && state.overview.month === ym) {
          state.selectedIso = iso;
          render();
        } else {
          loadOverview(state.studentId, ym, iso);
        }
        return;
      }

      const monthBtn = target.closest('[data-por-month]');
      if (monthBtn) {
        const ym = monthBtn.dataset.porMonth;
        if (ym && ym !== state.month) {
          state.legendHighlight = null;
          loadOverview(state.studentId, ym);
        }
        return;
      }

      const arrowBtn = target.closest('[data-por-action="prev-month"], [data-por-action="next-month"]');
      if (arrowBtn && state.overview) {
        const months = state.overview.availableMonths || [];
        const idx = months.findIndex((m) => m.ym === state.overview.month);
        const nextIdx = arrowBtn.dataset.porAction === 'prev-month' ? idx - 1 : idx + 1;
        if (nextIdx >= 0 && nextIdx < months.length) {
          state.legendHighlight = null;
          loadOverview(state.studentId, months[nextIdx].ym);
        }
        return;
      }

      const togglePending = target.closest('[data-por-action="toggle-pending"]');
      if (togglePending) {
        state.pendingOnly = !state.pendingOnly;
        state.legendHighlight = null;
        if (state.pendingOnly) state.histFilter = 'pendientes';
        else if (state.histFilter === 'pendientes') state.histFilter = 'todos';
        render();
        return;
      }

      const legendBtn = target.closest('[data-por-legend]');
      if (legendBtn) {
        const key = legendBtn.dataset.porLegend;
        state.legendHighlight = state.legendHighlight === key ? null : key;
        render();
        return;
      }

      const hFilterBtn = target.closest('[data-por-hfilter]');
      if (hFilterBtn) {
        state.histFilter = hFilterBtn.dataset.porHfilter;
        state.legendHighlight = null;
        state.pendingOnly = state.histFilter === 'pendientes';
        render();
        return;
      }

      const cellBtn = target.closest('[data-por-iso]');
      if (cellBtn) {
        const iso = cellBtn.dataset.porIso;
        if (iso && iso !== state.selectedIso) {
          const rect = cellBtn.getBoundingClientRect ? cellBtn.getBoundingClientRect() : null;
          state.selectedIso = iso;
          render(rect ? { origin: rect, dayNum: parseIso(iso).getUTCDate() } : null);
        }
      }
    }

    root.addEventListener('click', handleClick);
    if (!isNativeView()) loadProfile();

    return {
      setView(nextPage, preferredStudentId) {
        const nextView = normalizeView(nextPage);
        if (nextView === state.view) return;
        const wasNative = isNativeView();
        state.view = nextView;
        if (isNativeView()) {
          if (wasNative) return;
          ++loadSeq;
          abortController?.abort();
          state.profile = null;
          state.overview = null;
          root.replaceChildren();
          return;
        }
        if (wasNative) {
          if (preferredStudentId && preferredStudentId !== state.studentId) {
            state.studentId = preferredStudentId;
            state.selectedIso = '';
            state.legendHighlight = null;
          }
          void loadProfile();
          return;
        }
        render();
      },
      reload() {
        return isNativeView() ? Promise.resolve() : loadProfile();
      },
      dispose() {
        disposed = true;
        if (abortController) {
          try { abortController.abort(); } catch { /* noop */ }
        }
        root.removeEventListener('click', handleClick);
        root.replaceChildren();
      },
    };
  }

  return { mount };
})();
