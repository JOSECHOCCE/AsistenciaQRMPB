/* ST-23: authenticated supervision for the selected institution. */
var SchoolSupervision = (function () {
  'use strict';

  const gateStates = { NOT_STARTED: 'Sin iniciar', OPEN: 'Abierto', CLOSING: 'En cierre', CLOSED: 'Cerrado', NON_SCHOOL_DAY: 'Sin clases', CANCELLED: 'Cancelado' };
  const classStates = { PLANNED: 'Sin iniciar', OPEN: 'En curso', CLOSING: 'En cierre', CLOSED: 'Cerrada' };
  const presence = { PRESENT: 'Registrado', ABSENT: 'Ausente histórico', EXEMPT: 'Exención histórica', PENDING: 'Pendiente' };
  const justification = { JUSTIFIED: 'Justificada', REJECTED: 'Rechazada', NONE: 'Sin justificar' };
  const escape = (value) => String(value ?? '').replace(/[&<>"']/g, (character) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[character]);
  const todayLabel = new Intl.DateTimeFormat('es-PE', { dateStyle: 'full', timeZone: 'UTC' });
  const pollDelayMs = 15000;

  function facts(pairs) {
    return `<dl class="supervision-facts">${pairs.map(([name, value]) =>
      `<div><dt>${escape(name)}</dt><dd>${escape(value ?? '—')}</dd></div>`).join('')}</dl>`;
  }

  function action(name, label, id = '', variant = 'secondary') {
    return `<button type="button" class="button ${variant}" data-supervision-action="${name}" data-id="${escape(id)}">${escape(label)}</button>`;
  }

  function mount({ root, doc, school: initialSchool, fetcher, onAccessFailure, supervisionEntry, onSupervisionClose }) {
    let school = initialSchool;
    const exportOnly = supervisionEntry?.view === 'export';
    let today = supervisionEntry?.today || school.day;
    let date = supervisionEntry?.schoolDay || today;
    let channel = supervisionEntry?.channel || (school.gateEnabled !== false ? 'GATE' : 'CLASS');
    let levelId = supervisionEntry?.levelId || '';
    let sectionId = supervisionEntry?.sectionId || '';
    let onlyPending = false;
    let payload = null;
    let levels = [];
    let sectionOptions = [];
    let timezone = 'America/Lima';
    let timer;
    let loading;
    let detailRequest;
    let disposed = false;
    let confirmedDecision;
    let reportReceipt;
    let exportDraft;
    let mutating = false;

    root.innerHTML = `
      <section class="supervision-dashboard" aria-label="Supervisión y reportes">
        ${exportOnly ? '' : `
        <div class="supervision-heading"><div><h2>Supervisión diaria</h2><p data-part="day"></p></div>
          <div class="supervision-actions">${action('reload', 'Actualizar')}${action('export', 'Exportar reporte', '', 'primary')}</div>
        </div>
        <nav class="supervision-controls" data-part="channels" aria-label="Controles de asistencia"></nav>
        <div class="supervision-filters">
          <div class="supervision-date"><label>Fecha<input data-field="date" type="date" required></label>${action('today', 'Hoy')}</div>
          <label>Nivel<select data-field="level"></select></label>
          <label>Sección<select data-field="section"></select></label>
          <label class="supervision-check"><input data-field="pending" type="checkbox"> Solo secciones pendientes</label>
        </div>
        <p class="supervision-notice" role="status" data-part="notice" hidden></p>
        <div data-part="board"></div>`}
        <dialog class="supervision-detail" aria-labelledby="supervision-detail-title">
          <header><div><h2 id="supervision-detail-title"></h2><p data-part="subtitle"></p></div>${action('close', 'Cerrar')}</header>
          <div data-part="detail"></div>
          <p class="supervision-detail-message" role="status" data-part="detail-message"></p>
        </dialog>
      </section>`;

    const part = (name) => root.querySelector(`[data-part="${name}"]`);
    const field = (name) => root.querySelector(`[data-field="${name}"]`);
    const board = part('board');
    const dialog = root.querySelector('dialog');
    const details = part('detail');
    const detailMessage = part('detail-message');

    function localTime(value) {
      const time = new Date(value ?? '');
      return Number.isNaN(time.getTime()) ? '—' :
        new Intl.DateTimeFormat('es-PE', { timeStyle: 'short', timeZone: timezone, hourCycle: 'h23' }).format(time);
    }

    function schoolDate(value) {
      const day = new Date(`${value}T12:00:00Z`);
      return Number.isNaN(day.getTime()) ? '—' : todayLabel.format(day);
    }

    function resource(path, filters = {}) {
      const params = new URLSearchParams({ schoolId: school.id, ...filters });
      return `/api/v1/${path}?${params}`;
    }

    async function request(url, options = {}) {
      const response = await fetcher(url, { credentials: 'same-origin', cache: 'no-store', ...options });
      if (!response.ok) {
        const data = await response.json().catch(() => null);
        const error = new Error(data?.error?.message || 'No se pudo completar la consulta.');
        error.status = response.status;
        throw error;
      }
      return response;
    }

    function notice(message = '') {
      part('notice').textContent = message;
      part('notice').hidden = !message;
    }

    function renderFilters() {
      const both = school.gateEnabled !== false && school.classEnabled !== false;
      part('channels').hidden = !both;
      if (both && !part('channels').children.length) {
        part('channels').innerHTML = action('channel', 'Puerta', 'GATE') + action('channel', 'Aula', 'CLASS');
      }
      for (const button of part('channels').children) {
        button.setAttribute('aria-pressed', String(button.dataset.id === channel));
      }
      const shifts = [...new Set((payload?.sections || []).map((row) => row.shiftName).filter(Boolean))];
      part('day').textContent = [schoolDate(date), ...shifts].join(' · ');
      field('date').value = date;
      field('date').max = today;
      root.querySelector('[data-supervision-action="today"]').disabled = date === today;
      field('level').innerHTML = levels.length ? levels.map((level) =>
        `<option value="${escape(level.id)}">${escape(level.name)}</option>`).join('') : '<option value="">Sin niveles</option>';
      field('level').value = levelId;
      field('level').disabled = !levels.length;
      field('section').innerHTML = '<option value="">Todas</option>' + sectionOptions.map((section) =>
        `<option value="${escape(section.sectionId)}">${escape(section.label)}</option>`).join('');
      field('section').value = sectionId;
      field('section').disabled = !sectionOptions.length;
      root.querySelector('[data-supervision-action="export"]').disabled = !payload?.sections.length;
    }

    function showState(title, message, retry = false) {
      board.innerHTML = `<section class="supervision-state"><h3>${escape(title)}</h3><p>${escape(message)}</p>${retry ? action('reload', 'Reintentar') : ''}</section>`;
    }

    function gateOverview(rows) {
      const expected = rows.reduce((total, row) => total + row.expected, 0);
      const entries = rows.reduce((total, row) => total + row.entries, 0);
      const pending = rows.reduce((total, row) => total + (row.pending ?? 0), 0);
      const exempt = rows.reduce((total, row) => total + row.enrolledExempt, 0);
      const incomplete = rows.some((row) => row.pending === null);
      const closed = rows.filter((row) => row.state !== 'NON_SCHOOL_DAY').every((row) => row.state === 'CLOSED');
      const closes = [...new Set(rows.filter((row) => row.state === 'OPEN' && row.closeTime).map((row) => row.closeTime))];
      const status = closes.length === 1 ? `Ingreso abierto hasta las ${closes[0]}` : closed ? 'Turno cerrado' : '';
      const recent = payload.recent.length ? `<ul class="supervision-recent">${payload.recent.map((item) => `<li>
        <time datetime="${escape(item.arrivalAt)}">${localTime(item.arrivalAt)}</time>
        <div><strong>${escape(item.studentName)}</strong><small>${escape(item.section)}</small></div>
      </li>`).join('')}</ul>` : '<p class="muted">Todavía no hay ingresos confirmados.</p>';
      return `<section class="supervision-overview">
        <div class="supervision-progress-panel">
          <h3>Avance de ingresos</h3><p class="muted">${escape(status)}</p>
          ${incomplete
            ? `<p class="supervision-summary-message"><strong>${expected} esperados.</strong> Consulta el estado de las secciones con pendientes sin confirmar.</p>`
            : `<div class="supervision-figures">
                <div><strong>${entries}</strong><span>Ingresos confirmados</span></div>
                <div><strong>${pending}</strong><span>${closed ? 'Sin ingreso registrado' : 'Por ingresar'}</span></div>
              </div>
              <progress value="${entries}" max="${Math.max(1, expected)}" aria-label="Ingresos confirmados"></progress>
              <p class="supervision-meter-note"><span>${expected} estudiantes esperados</span>${exempt ? `<span>${exempt} exenciones históricas</span>` : ''}</p>`}
        </div>
        <section class="supervision-activity"><h3>Últimos ingresos</h3>${recent}</section>
      </section>`;
    }

    function classOverview(rows) {
      const counts = [
        ['Cerradas', rows.filter((row) => row.state === 'CLOSED' && row.qualityStatus !== 'REQUIRES_REVIEW').length],
        ['En curso', rows.filter((row) => row.state === 'OPEN' || row.state === 'CLOSING').length],
        ['Sin iniciar', rows.filter((row) => row.state === 'PLANNED').length],
        ['En revisión', rows.filter((row) => row.qualityStatus === 'REQUIRES_REVIEW').length],
      ];
      const cases = [
        ...payload.previous.map((item) => ({
          title: 'Sesión del día anterior abierta', note: schoolDate(item.schoolDay), id: item.id, action: 'session',
        })),
        ...payload.requests.map((item) => ({
          title: item.type === 'JUSTIFICATION' ? 'Justificación por revisar' : 'Corrección por revisar',
          note: item.studentName, id: item.id, action: 'decision',
        })),
      ];
      return `<div class="supervision-class-status">${counts.map(([label, count]) => `<p><strong>${count}</strong> ${label}</p>`).join('')}</div>
        ${cases.length ? `<section class="supervision-attention"><h3>Requieren atención</h3><ul>${cases.map((item) => `<li>
          <div><strong>${item.title}</strong><small>${escape(item.note)}</small></div>
          ${action(item.action, 'Revisar', item.id)}
        </li>`).join('')}</ul></section>` : ''}`;
    }

    function renderSection(row) {
      const label = escape(row.label || `${row.gradeName} ${row.sectionName}`);
      if (channel === 'GATE') {
        const state = row.quality === 'REQUIRES_REVIEW' ? 'En revisión' : gateStates[row.state] || 'Estado pendiente';
        const pendingLabel = row.state === 'CLOSED' ? 'Sin ingreso' : 'Por ingresar';
        return `<tr><th scope="row">${label}<small>${escape(state)}</small></th>
          <td data-label="Esperados">${row.expected}</td><td data-label="Ingresos">${row.entries}
            ${row.lastEntry ? `<small>Último ingreso ${localTime(row.lastEntry)}</small>` : ''}</td>
          <td data-label="${pendingLabel}">${row.pending ?? '—'}</td>
          <td class="supervision-row-actions">${row.pending > 0 ? action('pending', 'Ver pendientes', row.sectionId) : ''}
            ${row.incidents ? action('incident', 'Ver incidencias', row.sectionId) : ''}</td></tr>`;
      }
      const inReview = row.qualityStatus === 'REQUIRES_REVIEW';
      const coverage = inReview ? 'Reconciliación pendiente' : row.state === 'CLOSED'
        ? `${row.presentCount} registrados · ${row.notRegisteredCount} no registrados`
        : row.state === 'PLANNED' ? 'Pendiente de inicio' : `${row.presentCount} de ${row.expectedCount} registrados`;
      return `<tr><th scope="row">${label}<small>${row.expectedCount} esperados</small></th>
        <td data-label="Lista"><strong>${escape(classStates[row.state] || row.state)}</strong><small>${escape(coverage)}</small></td>
        <td class="supervision-row-actions">${action('session', 'Ver sesión', row.sessionId)}</td></tr>`;
    }

    function renderBoard() {
      renderFilters();
      if (!payload.sections.length) {
        showState('Sin secciones para esta fecha', 'Elige otro día, nivel o sección para volver a consultar.');
        return;
      }
      if (channel === 'CLASS' && payload.isSchoolDay === false ||
          channel === 'GATE' && payload.sections.every((row) => row.state === 'NON_SCHOOL_DAY')) {
        showState('Día sin clases', 'Consulta otra jornada desde el calendario.');
        return;
      }
      const gate = channel === 'GATE';
      const available = payload.sections;
      const rows = onlyPending ? available.filter((row) => gate
        ? row.pending === null || row.pending > 0 || row.incidents > 0
        : row.state !== 'CLOSED' || row.qualityStatus === 'REQUIRES_REVIEW' ||
          payload.requests.some((item) => item.sectionId === row.sectionId)) : available;
      const headings = gate
        ? ['Sección', 'Esperados', 'Ingresos', available.every((row) => row.state === 'CLOSED') ? 'Sin ingreso' : 'Por ingresar', 'Acción']
        : ['Sección', 'Lista de Aula', 'Acción'];
      board.innerHTML = `${gate ? gateOverview(available) : classOverview(available)}
        <div class="supervision-section-heading"><h3>${gate ? 'Ingresos por sección' : 'Listas por sección'}</h3>
          <small>Última consulta ${localTime(payload.updatedAt)}</small></div>
        ${rows.length ? `<div class="supervision-table-wrap"><table class="supervision-table">
          <caption class="sr-only">Asistencia por sección</caption><thead><tr>${headings.map((title) => `<th scope="col">${title}</th>`).join('')}</tr></thead>
          <tbody>${rows.map(renderSection).join('')}</tbody>
        </table></div>` : '<p class="supervision-state">No hay secciones pendientes para estos filtros.</p>'}`;
    }

    function schedule() {
      window.clearTimeout(timer);
      if (disposed || doc.hidden || channel !== 'GATE' || date !== today || dialog.open || !payload ||
          !payload.sections.some((row) => ['OPEN', 'CLOSING', 'NOT_STARTED'].includes(row.state))) return;
      timer = window.setTimeout(() => {
        if (board.contains(doc.activeElement)) schedule();
        else void load(true);
      }, pollDelayMs);
    }

    async function load(background = false) {
      if (disposed) return;
      window.clearTimeout(timer);
      loading?.abort();
      const query = new AbortController();
      loading = query;
      if (!background) {
        payload = null;
        notice();
        renderFilters();
        board.innerHTML = `<section class="supervision-state"><h3 class="app-loading-caption" role="status"><span class="app-loading-dots" aria-hidden="true"><i></i></span>Consultando asistencia de ${channel === 'GATE' ? 'Puerta' : 'Aula'}…</h3></section>`;
      }
      try {
        const response = await request(resource('supervision/dashboard', {
          channel, schoolDay: date, ...(levelId ? { levelId } : {}), ...(sectionId ? { sectionId } : {}),
        }), { signal: query.signal });
        const result = await response.json();
        if (disposed || query.signal.aborted) return;
        payload = result;
        timezone = result.timezone;
        today = result.today;
        levels = result.levels;
        levelId = result.levelId || '';
        sectionOptions = result.sectionOptions;
        if (!sectionOptions.some((section) => section.sectionId === sectionId)) sectionId = '';
        notice();
        renderBoard();
      } catch (error) {
        if (disposed || query.signal.aborted) return;
        if (error.status === 401 || error.status === 403) {
          onAccessFailure(error.status === 401 ? 'expired' : 'forbidden');
          return;
        }
        if (background && payload) notice(`Consulta interrumpida. Los datos visibles corresponden a las ${localTime(payload.updatedAt)}.`);
        else showState('Consulta no disponible', error.message, true);
      } finally {
        if (loading === query) {
          loading = undefined;
          schedule();
        }
      }
    }

    function open(title, subtitle, markup) {
      detailRequest?.abort();
      window.clearTimeout(timer);
      confirmedDecision = undefined;
      reportReceipt = undefined;
      exportDraft = undefined;
      root.querySelector('#supervision-detail-title').textContent = title;
      part('subtitle').textContent = subtitle;
      details.innerHTML = markup;
      detailMessage.textContent = '';
      if (!dialog.open) dialog.showModal();
    }

    async function showDetail(title, url, render) {
      open(title, schoolDate(date), '<p>Consultando detalle…</p>');
      const query = new AbortController();
      detailRequest = query;
      try {
        const response = await request(url, { signal: query.signal });
        const data = await response.json();
        if (!disposed && !query.signal.aborted) details.innerHTML = render(data);
      } catch (error) {
        if (!disposed && !query.signal.aborted) details.textContent = error.message;
      }
    }

    function showPending(id) {
      return showDetail('Estudiantes sin ingreso', resource('supervision/dashboard', {
        channel: 'GATE', schoolDay: date, sectionId: id, detail: 'pending',
      }), (data) => facts([['Sección', data.label], ['Esperados', data.expected], ['Ingresos', data.entries],
        [data.state === 'CLOSED' ? 'Sin ingreso registrado' : 'Por ingresar', data.pending]]) +
        `<ul class="supervision-students">${data.students.map((student) =>
          `<li><strong>${escape(student.name)}</strong><small>${escape(student.code)}</small></li>`).join('')}</ul>`);
    }

    function showIncident(id) {
      return showDetail('Incidencias de Puerta', resource('supervision/dashboard', {
        channel: 'GATE', schoolDay: date, sectionId: id, detail: 'incident',
      }), (data) => `<h3>${escape(data.label)}</h3>` + (data.incidents.length ? data.incidents.map((item) =>
        facts([['Estado', item.status === 'ACTIVE' ? 'Activa' : 'Resuelta'], ['Motivo', item.reason],
          ['Inicio', localTime(item.started_at)], ['Fin', localTime(item.ended_at)]])).join('') : '<p>Sin incidencias.</p>'));
    }

    function showSession(id) {
      const item = [...payload.sections, ...payload.previous].find((row) => (row.sessionId || row.id) === id);
      const label = item?.label || sectionOptions.find((section) => section.sectionId === item?.sectionId)?.label;
      return showDetail('Sesión de Aula', resource(`classroom/sessions/${encodeURIComponent(id)}/detail`), (data) => {
        const session = data.session;
        return facts([
          ['Sección', label], ['Fecha', schoolDate(session.schoolDay)], ['Estado', classStates[session.state] || session.state],
          ['Responsable', session.ownerName || session.owner?.displayName || item?.ownerName || 'Pendiente de asignar'],
          ['Inicio', localTime(session.openedAt)], ['Cierre', localTime(session.closedAt)],
          ['Estudiantes en lista', data.roster.length],
        ]) + '<p>La operación del registro se realiza en Monitor de aulas.</p>';
      });
    }

    function showDecision(id) {
      const item = payload?.requests.find((entry) => entry.id === id);
      if (!item) return;
      const isJustification = item.type === 'JUSTIFICATION';
      const isSubstitution = item.type === 'WRONG_STUDENT';
      const change = item.requestedChange || {};
      const current = isJustification ? justification[item.currentJustification || 'NONE'] :
        presence[item.currentPresence] || (item.sessionState === 'CLOSED' ? 'No registrado' : 'Pendiente');
      let proposed = isJustification ? (item.currentPresence ? 'Justificada' : 'Justificación aprobada en la solicitud') :
        presence[change.presence] || (item.type === 'MISSING_RECORD' ? 'Registrado' : 'Revisar solicitud');
      let canApprove = true;
      if (isSubstitution) {
        proposed = `Anular el registro de ${item.studentName}.`;
        canApprove = Boolean(item.currentPresence);
        if (change.replacementStudentId) {
          if (item.replacementName) {
            proposed += item.replacementPresence === 'PRESENT'
              ? ` Se conserva el registro de ${item.replacementName}.`
              : ` Registrar a ${item.replacementName}.`;
            canApprove = canApprove && (!item.replacementPresence || item.replacementPresence === 'PRESENT');
          } else {
            proposed += ' El estudiante de reemplazo requiere verificación.';
            canApprove = false;
          }
        }
      }
      open(isJustification ? 'Justificación familiar' : 'Corrección de asistencia', schoolDate(item.schoolDay), `
        ${facts([['Estudiante', item.studentName], ['Solicitó', item.requesterName], ['Motivo', item.reason]])}
        <dl class="supervision-comparison"><div><dt>Registro actual</dt><dd>${escape(current)}</dd></div>
        <div><dt>Cambio solicitado</dt><dd>${escape(proposed)}</dd></div></dl>
        ${isJustification ? `<p class="muted">${item.currentPresence
          ? 'La decisión se aplica a la justificación del registro.' : 'La decisión queda registrada en la solicitud.'}</p>` : ''}
        ${item.hasEvidence ? '<p class="muted">La solicitud tiene respaldo registrado.</p>' : ''}
        ${canApprove ? '' : '<p class="muted">Revisa el padrón y los registros de la sesión antes de aprobar.</p>'}
        <form data-supervision-form="decision" data-id="${escape(id)}">
          <label>Motivo de la decisión<textarea name="reason" rows="3" minlength="10" maxlength="1000" required></textarea></label>
          <div class="supervision-actions"><button class="button secondary" type="submit" value="REJECTED">Rechazar</button>
          <button class="button primary" type="submit" value="APPROVED" ${canApprove ? '' : 'disabled'}>Aprobar</button></div>
          <div class="supervision-confirmation" data-confirmation hidden>
            <p data-confirmation-copy></p><div class="supervision-actions">${action('commit', 'Confirmar decisión', id, 'primary')}</div>
          </div>
        </form>`);
    }

    function showExport() {
      if (!exportOnly && !payload?.sections.length) return;
      const filters = exportOnly
        ? [['Nivel', supervisionEntry.levelName], ['Sección', supervisionEntry.sectionLabel || 'Todas']]
        : [['Nivel', levels.find((level) => level.id === levelId)?.name],
           ['Sección', sectionOptions.find((section) => section.sectionId === sectionId)?.label || 'Todas']];
      open('Exportar reporte', channel === 'GATE' ? 'Puerta' : 'Aula', `
        ${facts(filters)}
        <form data-supervision-form="export">
          <div class="supervision-report-dates">
            <label>Desde<input name="from" type="date" max="${escape(today)}" value="${escape(date)}" required></label>
            <label>Hasta<input name="to" type="date" max="${escape(today)}" value="${escape(date)}" required></label>
          </div>
          <label>Formato<select name="format"><option value="CSV">CSV</option><option value="PDF">PDF</option></select></label>
          <div class="supervision-actions"><button class="button primary" type="submit">Generar reporte</button></div>
        </form>`);
    }

    async function submitWrite(path, input, key) {
      const response = await request(resource(path), {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'Idempotency-Key': key }, body: JSON.stringify(input),
      });
      return response.json();
    }

    async function perform(work) {
      if (mutating) return;
      mutating = true;
      const busyButtons = [...dialog.querySelectorAll('button:not([disabled])')].filter((button) =>
        button.dataset.supervisionAction !== 'close');
      busyButtons.forEach((button) => { button.disabled = true; });
      detailMessage.textContent = '';
      try { await work(); }
      catch (error) {
        if (!disposed && dialog.open) detailMessage.textContent = error.message;
      } finally {
        busyButtons.forEach((button) => { button.disabled = false; });
        mutating = false;
      }
    }

    function handleSubmit(event) {
      const form = event.target.closest('[data-supervision-form]');
      if (!form) return;
      event.preventDefault();
      if (mutating) return;
      const values = Object.fromEntries(new FormData(form));
      if (form.dataset.supervisionForm === 'decision') {
        const item = payload.requests.find((entry) => entry.id === form.dataset.id);
        const reason = values.reason.trim();
        if (!item || reason.length < 10) {
          detailMessage.textContent = 'Escribe un motivo de al menos 10 caracteres.';
          return;
        }
        const decision = event.submitter?.value;
        if (!['APPROVED', 'REJECTED'].includes(decision)) return;
        const input = { reason, decision, expectedVersion: Number(item.version) };
        const signature = JSON.stringify(input);
        if (confirmedDecision?.signature !== signature) {
          confirmedDecision = { id: item.id, input, signature, key: crypto.randomUUID() };
        }
        form.querySelector('[data-confirmation]').hidden = false;
        form.querySelector('[data-confirmation-copy]').textContent =
          `${decision === 'APPROVED' ? 'Aprobar' : 'Rechazar'} esta solicitud con el motivo indicado.`;
        form.querySelector('[data-supervision-action="commit"]').focus();
      } else {
        const input = { ...values, levelId, ...(sectionId ? { sectionId } : {}), context: channel === 'GATE' ? 'GATE' : 'CLASSROOM' };
        const signature = JSON.stringify(input);
        if (exportDraft?.signature !== signature) exportDraft = { signature, key: crypto.randomUUID() };
        void perform(async () => {
          const receipt = await submitWrite('exports', input, exportDraft.key);
          if (disposed || !dialog.open) return;
          reportReceipt = receipt;
          details.innerHTML = facts([['Archivo', receipt.fileName], ['Formato', receipt.format]]) +
            `<div class="supervision-actions">${action('download', 'Descargar reporte', '', 'primary')}</div>`;
          details.querySelector('button').focus();
        });
      }
    }

    function handleClick(event) {
      const button = event.target.closest('[data-supervision-action]');
      if (!button) return;
      const id = button.dataset.id;
      switch (button.dataset.supervisionAction) {
        case 'channel':
          if (channel !== id) { channel = id; void load(); }
          break;
        case 'today':
          date = today; levelId = ''; sectionId = ''; void load();
          break;
        case 'reload': void load(); break;
        case 'pending': void showPending(id); break;
        case 'incident': void showIncident(id); break;
        case 'session': void showSession(id); break;
        case 'decision': showDecision(id); break;
        case 'export': showExport(); break;
        case 'close': if (!mutating) dialog.close(); break;
        case 'commit':
          if (confirmedDecision) {
            const review = confirmedDecision;
            void perform(async () => {
              await submitWrite(`corrections/${encodeURIComponent(review.id)}/decision`, review.input, review.key);
              if (!disposed) {
                dialog.close();
                await load();
                notice('Decisión registrada.');
              }
            });
          }
          break;
        case 'download':
          if (reportReceipt) {
            void perform(async () => {
              const receipt = reportReceipt;
              const response = await request(resource(`exports/${encodeURIComponent(receipt.exportId)}/file`));
              const blob = await response.blob();
              if (disposed || !dialog.open) return;
              const url = URL.createObjectURL(blob);
              const link = doc.createElement('a');
              link.href = url;
              link.download = receipt.fileName;
              link.click();
              window.setTimeout(() => URL.revokeObjectURL(url), 1000);
            });
          }
          break;
      }
    }

    function handleChange(event) {
      switch (event.target.dataset.field) {
        case 'date':
          if (!event.target.reportValidity()) return;
          date = event.target.value; levelId = ''; sectionId = ''; void load();
          break;
        case 'level': levelId = event.target.value; sectionId = ''; void load(); break;
        case 'section': sectionId = event.target.value; void load(); break;
        case 'pending': onlyPending = event.target.checked; if (payload) renderBoard(); break;
      }
    }

    function handleInput(event) {
      if (event.target.name !== 'reason' || !confirmedDecision) return;
      const confirmation = details.querySelector('[data-confirmation]');
      if (confirmation) confirmation.hidden = true;
    }

    function dismiss() {
      detailRequest?.abort();
      details.replaceChildren();
      confirmedDecision = undefined;
      reportReceipt = undefined;
      exportDraft = undefined;
      if (exportOnly) onSupervisionClose?.();
      else schedule();
    }

    function keepOpen(event) { if (mutating) event.preventDefault(); }

    root.addEventListener('click', handleClick);
    root.addEventListener('change', handleChange);
    root.addEventListener('input', handleInput);
    root.addEventListener('submit', handleSubmit);
    dialog.addEventListener('close', dismiss);
    dialog.addEventListener('cancel', keepOpen);
    if (exportOnly) showExport();
    else {
      doc.addEventListener('visibilitychange', schedule);
      void load();
    }

    return {
      reload: () => exportOnly ? Promise.resolve() : load(),
      updateSchool(next) {
        if (exportOnly) return;
        const wasToday = today === date;
        const flagsChanged = school.gateEnabled !== next.gateEnabled || school.classEnabled !== next.classEnabled;
        const changedDay = today !== next.day;
        school = next;
        today = next.day;
        if (changedDay && wasToday) { date = today; sectionId = ''; }
        if (channel === 'GATE' && school.gateEnabled === false) channel = 'CLASS';
        if (channel === 'CLASS' && school.classEnabled === false) channel = 'GATE';
        if (flagsChanged || changedDay) void load();
      },
      dispose() {
        disposed = true;
        window.clearTimeout(timer);
        loading?.abort();
        detailRequest?.abort();
        root.removeEventListener('click', handleClick);
        root.removeEventListener('change', handleChange);
        root.removeEventListener('input', handleInput);
        root.removeEventListener('submit', handleSubmit);
        doc.removeEventListener('visibilitychange', schedule);
        dialog.removeEventListener('close', dismiss);
        if (dialog.open) dialog.close();
        root.replaceChildren();
      },
    };
  }

  return { mount };
})();
