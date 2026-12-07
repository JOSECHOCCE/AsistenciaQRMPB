/* ST-08 · Personal del colegio integrado en /workspace (DEC-20 + DEC-21 + DEC-22) */
var SchoolStaff = (function () {
  'use strict';

  const ROLE_LABELS = {
    ADMIN: 'Administrador',
    TEACHER: 'Docente',
    CONTROL_STAFF: 'Control de puerta',
    GUARDIAN: 'Apoderado',
  };

  function escapeHtml(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, (ch) => ({
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;',
    }[ch]));
  }

  function newUuid() {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return crypto.randomUUID();
    }
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
      const r = (Math.random() * 16) | 0;
      return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
    });
  }

  function initialsOf(name) {
    const parts = String(name || '').trim().split(/\s+/).filter(Boolean);
    if (!parts.length) return 'PS';
    if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
    return (parts[0][0] + parts[1][0]).toUpperCase();
  }

  function roleClass(role) {
    if (role === 'ADMIN') return 'is-admin';
    if (role === 'TEACHER') return 'is-teacher';
    if (role === 'CONTROL_STAFF') return 'is-gate';
    return 'is-guardian';
  }

  function formatHoursLeft(expiresAt) {
    const diffMs = Date.parse(expiresAt) - Date.now();
    if (!Number.isFinite(diffMs) || diffMs <= 0) return 'por vencer';
    const hrs = Math.max(1, Math.round(diffMs / 3_600_000));
    return `vence en ${hrs} h`;
  }

  function describeCapabilities(acc) {
    if (!acc.active) {
      return [
        'Cuenta suspendida: sesiones cerradas de inmediato; no puede registrar en puerta ni en aula.',
      ];
    }
    const lines = [];
    if (acc.roles.includes('ADMIN')) {
      lines.push(
        'Configura colegio, horarios, padrón y personal; supervisa Puerta y Aula en vivo, aprueba justificaciones y descarga reportes Excel/PDF.'
      );
    }
    if (acc.roles.includes('TEACHER')) {
      lines.push(
        'Asistencia en aula: al ingresar ve automáticamente los salones disponibles del día y pulsa Iniciar (máximo 1 lista abierta a la vez).'
      );
    }
    if (acc.roles.includes('CONTROL_STAFF')) {
      lines.push(
        'Control de puerta: al ingresar ve automáticamente la puerta del día configurada por el colegio y pulsa Iniciar para escanear.'
      );
    }
    if (!lines.length) lines.push('Sin roles operativos de personal activos en esta institución.');
    return lines;
  }

  function mount(options) {
    const { root, doc, schoolId, fetcher, onAccessFailure } = options;
    let disposed = false;
    let busy = false;
    let loadSeq = 0;
    const abortCtrl = new AbortController();

    const state = {
      loading: true,
      error: '',
      banner: null,
      schoolDay: '',
      currentAccountId: '',
      mfaVerified: false,
      items: [],
      invitations: [],
      selectedId: '',
      roleFilter: 'ALL',
      statusFilter: 'ALL',
      search: '',
      pendingInviteKey: null,
      pendingEditKey: null,
      lastInviteUrl: '',
      deferredRender: false,
    };

    async function api(path, opts) {
      const init = {
        method: opts && opts.method ? opts.method : 'GET',
        credentials: 'same-origin',
        cache: 'no-store',
        signal: abortCtrl.signal,
        headers: {
          Accept: 'application/json',
          ...(opts && opts.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
          ...(opts && opts.idempotencyKey ? { 'Idempotency-Key': opts.idempotencyKey } : {}),
        },
        ...(opts && opts.body !== undefined ? { body: JSON.stringify(opts.body) } : {}),
      };
      let response;
      try {
        response = await fetcher(path, init);
      } catch (err) {
        if (err && err.name === 'AbortError') return { aborted: true };
        return { ok: false, status: 0, message: 'No pudimos conectar con el servidor. Verifica tu conexión.' };
      }
      let payload = null;
      try {
        payload = await response.json();
      } catch {
        payload = null;
      }
      if (response.status === 401) {
        if (!disposed && onAccessFailure) onAccessFailure('expired');
        return { ok: false, status: 401, message: 'Tu sesión expiró.' };
      }
      if (!response.ok) {
        const msg =
          (payload && payload.error && payload.error.message) ||
          (response.status === 403
            ? 'No tienes permisos o falta verificación MFA para esta acción.'
            : 'No pudimos completar la solicitud.');
        return { ok: false, status: response.status, code: payload?.error?.code || '', message: msg };
      }
      return { ok: true, status: response.status, data: payload };
    }

    function safeRender() {
      if (disposed) return;
      if (root.querySelector('dialog[open]')) {
        state.deferredRender = true;
        return;
      }
      state.deferredRender = false;
      render();
    }

    async function loadDirectory() {
      const seq = ++loadSeq;
      state.loading = true;
      state.error = '';
      if (!state.items.length) safeRender();
      const res = await api(`/api/v1/staff?schoolId=${encodeURIComponent(schoolId)}`);
      if (disposed || res.aborted || seq !== loadSeq) return;
      state.loading = false;
      if (!res.ok) {
        if (res.status === 403 && onAccessFailure) {
          onAccessFailure('forbidden');
          return;
        }
        state.error = res.message || 'No pudimos cargar el personal del colegio.';
        if (state.items.length) {
          state.banner = {
            kind: 'warning',
            title: 'No se pudo actualizar el listado',
            desc: state.error,
          };
        }
        safeRender();
        return;
      }
      const d = res.data;
      state.schoolDay = d.schoolDay || '';
      state.currentAccountId = d.currentAccountId || '';
      state.mfaVerified = Boolean(d.mfaVerified);
      state.items = Array.isArray(d.items) ? d.items : [];
      state.invitations = Array.isArray(d.invitations) ? d.invitations : [];
      if (!state.items.some((i) => i.id === state.selectedId)) {
        state.selectedId = state.items[0] ? state.items[0].id : '';
      }
      safeRender();
    }

    function filteredAccounts() {
      const q = state.search.trim().toLowerCase();
      return state.items.filter((acc) => {
        if (state.roleFilter !== 'ALL' && !acc.roles.includes(state.roleFilter)) return false;
        if (state.statusFilter === 'ACTIVE' && !acc.active) return false;
        if (state.statusFilter === 'SUSPENDED' && acc.active) return false;
        if (q) {
          const hay = `${acc.displayName} ${acc.email}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      });
    }

    function openInviteModal() {
      const dlg = root.querySelector('#st-staff-invite-dialog');
      if (!dlg) return;
      state.pendingInviteKey = newUuid();
      state.lastInviteUrl = '';
      const form = dlg.querySelector('#st-staff-invite-form');
      if (form) form.reset();
      const alertBox = dlg.querySelector('#st-invite-alert');
      if (alertBox) alertBox.hidden = true;
      const resultBox = dlg.querySelector('#st-invite-result');
      if (resultBox) resultBox.hidden = true;
      const submitBtn = dlg.querySelector('#st-invite-submit');
      if (submitBtn) submitBtn.disabled = false;
      dlg.showModal();
    }

    function openEditModal(accountId, presetActive) {
      const acc = state.items.find((i) => i.id === (accountId || state.selectedId));
      const dlg = root.querySelector('#st-staff-edit-dialog');
      if (!acc || !dlg) return;
      state.pendingEditKey = newUuid();
      const isSelf = acc.id === state.currentAccountId;
      dlg.dataset.accountId = acc.id;
      dlg.querySelector('#st-edit-subtitle').textContent = `${acc.displayName} (${acc.email})`;
      dlg.querySelector('#st-edit-version').textContent = `Versión: v${acc.version}`;
      const activeSelect = dlg.querySelector('#st-edit-active');
      const targetActive = typeof presetActive === 'boolean' ? presetActive : acc.active;
      activeSelect.value = String(targetActive);
      activeSelect.disabled = isSelf;
      dlg.querySelector('#st-edit-suspend-hint').hidden = targetActive;
      dlg.querySelector('#st-edit-reason').value = '';
      dlg.querySelector('#st-edit-counter').textContent = '0 / 10 caracteres mínimos';

      for (const cb of dlg.querySelectorAll('input[name="stEditRole"]')) {
        cb.checked = acc.roles.includes(cb.value);
        cb.disabled = isSelf && cb.value === 'ADMIN';
      }

      const alertBox = dlg.querySelector('#st-edit-alert');
      const submitBtn = dlg.querySelector('#st-edit-submit');
      if (!state.mfaVerified) {
        alertBox.textContent = 'Requiere verificación de segundo factor (MFA) activa en tu sesión.';
        alertBox.hidden = false;
        submitBtn.disabled = true;
      } else {
        alertBox.hidden = true;
        submitBtn.disabled = false;
      }
      dlg.showModal();
    }

    function render() {
      if (disposed) return;

      if (state.loading && !state.items.length && !state.error) {
        root.innerHTML =
          '<section class="state-panel"><h2 class="app-loading-caption" role="status"><span class="app-loading-dots" aria-hidden="true"><i></i></span>Cargando personal del colegio…</h2><p>Obteniendo cuentas e invitaciones vigentes.</p></section>';
        return;
      }

      if (state.error && !state.items.length) {
        root.innerHTML = `<section class="state-panel" role="alert"><h2>No pudimos cargar el personal</h2><p>${escapeHtml(state.error)}</p><button class="button primary" type="button" data-staff-action="reload">Volver a intentar</button></section>`;
        return;
      }

      const activeItems = state.items.filter((a) => a.active);
      const countTeachers = activeItems.filter((a) => a.roles.includes('TEACHER')).length;
      const countGate = activeItems.filter((a) => a.roles.includes('CONTROL_STAFF')).length;
      const countAdmins = activeItems.filter((a) => a.roles.includes('ADMIN')).length;

      const list = filteredAccounts();
      if (list.length && !list.some((a) => a.id === state.selectedId)) {
        state.selectedId = list[0].id;
      }
      const selected = state.items.find((a) => a.id === state.selectedId) || null;
      const isSelf = selected && selected.id === state.currentAccountId;

      const bannerHtml = state.banner
        ? `<div class="st-staff-banner is-${escapeHtml(state.banner.kind || 'warning')}" role="alert"><div class="st-staff-banner-copy"><strong>${escapeHtml(state.banner.title)}</strong><p>${escapeHtml(state.banner.desc)}</p></div><button class="button secondary" type="button" data-staff-action="dismiss-banner">Entendido</button></div>`
        : '';

      const rowsHtml = list
        .map((acc) => {
          const isSel = selected && acc.id === selected.id;
          const avCls = !acc.active
            ? 'is-suspended'
            : acc.roles.includes('ADMIN')
              ? 'is-admin'
              : acc.roles.includes('CONTROL_STAFF') && !acc.roles.includes('TEACHER')
                ? 'is-gate'
                : '';
          const rolesHtml = acc.roles
            .map((r) => `<span class="st-role-tag ${roleClass(r)}">${escapeHtml(ROLE_LABELS[r] || r)}</span>`)
            .join('');
          const mfaHtml = acc.mfaEnabled
            ? '<span class="st-mfa-micro">MFA activo</span>'
            : acc.roles.includes('ADMIN')
              ? '<span class="st-mfa-micro is-warn">MFA requerido</span>'
              : '';
          return `<li>
            <button class="st-staff-row${isSel ? ' is-selected' : ''}" type="button" data-staff-select="${escapeHtml(acc.id)}" aria-pressed="${isSel ? 'true' : 'false'}">
              <span class="st-staff-person">
                <span class="st-staff-avatar ${avCls}" aria-hidden="true">${escapeHtml(initialsOf(acc.displayName))}</span>
                <span class="st-staff-person-copy">
                  <span class="st-staff-name">${escapeHtml(acc.displayName)}</span>
                  <span class="st-staff-email">${escapeHtml(acc.email)}</span>
                </span>
              </span>
              <span class="st-staff-roles">${rolesHtml}</span>
              <span class="st-staff-status-col">
                <span class="st-status-pill ${acc.active ? 'is-active' : 'is-suspended'}">${acc.active ? 'Activa' : 'Suspendida'}</span>
                ${mfaHtml}
              </span>
              <span aria-hidden="true">›</span>
            </button>
          </li>`;
        })
        .join('');

      const invitesHtml = state.invitations
        .map((inv) => {
          const rolesHtml = inv.roles
            .map((r) => `<span class="st-role-tag ${roleClass(r)}">${escapeHtml(ROLE_LABELS[r] || r)}</span>`)
            .join('');
          return `<li class="st-invite-row">
            <div class="st-invite-meta">
              <strong>${escapeHtml(inv.displayName)} · ${escapeHtml(inv.email)}</strong>
              <span>${escapeHtml(formatHoursLeft(inv.expiresAt))} · un solo uso</span>
            </div>
            <div class="st-staff-roles">${rolesHtml}</div>
            <div>
              <button class="button quiet" type="button" data-staff-cancel-invite="${escapeHtml(inv.id)}">Anular</button>
            </div>
          </li>`;
        })
        .join('');

      const inspectorHtml = selected
        ? `
          <div class="st-inspector-top">
            <div class="st-inspector-id">
              <span class="st-staff-avatar is-large ${!selected.active ? 'is-suspended' : selected.roles.includes('ADMIN') ? 'is-admin' : selected.roles.includes('CONTROL_STAFF') && !selected.roles.includes('TEACHER') ? 'is-gate' : ''}" aria-hidden="true">${escapeHtml(initialsOf(selected.displayName))}</span>
              <div>
                <h3>${escapeHtml(selected.displayName)}</h3>
                <p>${escapeHtml(selected.email)}</p>
              </div>
            </div>
            <div class="st-inspector-pills">
              <span class="st-status-pill ${selected.active ? 'is-active' : 'is-suspended'}">${selected.active ? 'Activa' : 'Suspendida'}</span>
              <span class="st-mfa-pill ${selected.mfaEnabled ? '' : selected.roles.includes('ADMIN') ? 'is-pending' : 'is-neutral'}">${selected.mfaEnabled ? 'MFA activo' : selected.roles.includes('ADMIN') ? 'MFA obligatorio pendiente' : 'Sin MFA'}</span>
            </div>
          </div>

          <div class="st-inspector-actions">
            <button class="button primary" type="button" data-staff-action="edit">Editar rol o estado</button>
            <button class="button secondary" type="button" data-staff-action="quick-suspend" ${isSelf ? 'disabled title="No puedes suspender tu propia cuenta"' : ''}>${selected.active ? 'Suspender acceso' : 'Reactivar cuenta'}</button>
          </div>

          <section class="st-effective-box">
            <h4>Qué puede hacer al ingresar</h4>
            <ul>${describeCapabilities(selected).map((l) => `<li>${escapeHtml(l)}</li>`).join('')}</ul>
          </section>

          <section class="st-inspector-section">
            <div class="st-inspector-section-head">
              <h4>Roles activos</h4>
              <span class="st-staff-count">v${selected.version}</span>
            </div>
            <div class="st-staff-roles">${selected.roles.map((r) => `<span class="st-role-tag ${roleClass(r)}">${escapeHtml(ROLE_LABELS[r] || r)}</span>`).join('')}</div>
            ${selected.roles.includes('GUARDIAN') ? '<p class="st-guardian-note">También figura como <strong>Apoderado</strong>. Sus vínculos con hijos se gestionan aparte en <em>Apoderados y vínculos</em>.</p>' : ''}
          </section>

          <section class="st-inspector-section">
            <div class="st-inspector-section-head"><h4>Seguridad de acceso</h4></div>
            <p class="st-inspector-muted">${selected.roles.includes('ADMIN') ? 'El rol Administrador exige segundo factor (MFA) verificado. Suspender la cuenta cierra sus sesiones al instante.' : 'Al retirar un rol o suspender la cuenta, el servidor corta el acceso a puerta y aula de inmediato.'}</p>
          </section>
        `
        : '<div class="st-empty-panel"><h3>Selecciona una cuenta</h3><p>Elige una persona del listado para ver sus permisos efectivos, cambiar su rol o suspender su acceso.</p></div>';

      const showOnlyInvites = state.statusFilter === 'INVITES';

      root.innerHTML = `
        <div class="st-staff-shell">
          ${bannerHtml}
          <div class="st-staff-subbar">
            <div class="st-staff-summary" aria-label="Resumen de personal">
              <div class="st-staff-summary-item"><span>Activos</span><strong>${activeItems.length}</strong></div>
              <div class="st-staff-summary-item"><span>Docentes</span><strong>${countTeachers}</strong></div>
              <div class="st-staff-summary-item"><span>Control de puerta</span><strong>${countGate}</strong></div>
              <div class="st-staff-summary-item"><span>Administración</span><strong>${countAdmins}</strong></div>
              <div class="st-staff-summary-item"><span>Invitaciones (72 h)</span><strong>${state.invitations.length}</strong></div>
            </div>
            <button class="button primary" type="button" data-staff-action="open-invite">+ Invitar personal</button>
          </div>

          <div class="st-staff-directory">
            <div class="st-staff-main">
              <div class="st-staff-main-head">
                <div>
                  <h2>Cuentas del personal</h2>
                  <p>Cada persona usa su propia cuenta. Los apoderados y sus vínculos con estudiantes se gestionan aparte.</p>
                </div>
                <span class="st-staff-count">${showOnlyInvites ? `${state.invitations.length} invitaciones` : `${list.length} ${list.length === 1 ? 'cuenta' : 'cuentas'}`}</span>
              </div>

              <div class="st-staff-filters">
                <label class="st-staff-search">
                  <span class="sr-only">Buscar por nombre o correo</span>
                  <input id="st-staff-search-input" type="search" placeholder="Buscar por nombre o correo" value="${escapeHtml(state.search)}" maxlength="80">
                </label>
                <div class="st-staff-chips" role="group" aria-label="Filtrar por rol">
                  ${[
                    ['ALL', 'Todos'],
                    ['ADMIN', 'Administrador'],
                    ['TEACHER', 'Docente'],
                    ['CONTROL_STAFF', 'Control de puerta'],
                  ]
                    .map(
                      ([val, lbl]) =>
                        `<button class="st-staff-chip${state.roleFilter === val ? ' is-active' : ''}" type="button" data-staff-role-filter="${val}">${lbl}</button>`
                    )
                    .join('')}
                </div>
                <label class="st-staff-status-select">
                  <span>Estado</span>
                  <select id="st-staff-status-filter" data-select-status>
                    <option value="ALL"${state.statusFilter === 'ALL' ? ' selected' : ''}>Todas</option>
                    <option value="ACTIVE"${state.statusFilter === 'ACTIVE' ? ' selected' : ''}>Activas</option>
                    <option value="SUSPENDED"${state.statusFilter === 'SUSPENDED' ? ' selected' : ''}>Suspendidas</option>
                    <option value="INVITES"${state.statusFilter === 'INVITES' ? ' selected' : ''}>Invitaciones</option>
                  </select>
                </label>
              </div>

              ${
                showOnlyInvites
                  ? ''
                  : list.length
                    ? `<div class="st-staff-list-head" aria-hidden="true"><span>Persona</span><span>Rol</span><span>Estado</span><span></span></div><ul class="st-staff-list">${rowsHtml}</ul>`
                    : `<div class="st-empty-panel"><h3>Sin coincidencias</h3><p>No hay cuentas de personal para este filtro.</p><button class="button secondary" type="button" data-staff-action="reset-filters">Restablecer filtros</button></div>`
              }

              ${
                state.invitations.length || showOnlyInvites
                  ? `<div class="st-invitations-block">
                      <div class="st-invitations-head">
                        <div><h3>Invitaciones pendientes</h3><p>Enlace de un solo uso válido por 72 horas para activar la cuenta.</p></div>
                        <span class="st-staff-count">${state.invitations.length} pendientes</span>
                      </div>
                      <ul class="st-invitations-list">${invitesHtml || '<li class="st-inspector-muted">No hay invitaciones pendientes.</li>'}</ul>
                    </div>`
                  : ''
              }
            </div>

            <aside class="st-staff-inspector" aria-label="Detalle de cuenta seleccionada">${inspectorHtml}</aside>
          </div>

          <div class="st-staff-note">
            <strong>Operación diaria automática:</strong>
            <span>Cuando un Docente o personal de Control de puerta inicia sesión, el sistema carga automáticamente la jornada de hoy lista para pulsar Iniciar.</span>
          </div>

          <dialog id="st-staff-invite-dialog" class="st-staff-dialog" aria-labelledby="st-invite-title">
            <header class="st-dlg-header">
              <div>
                <h2 id="st-invite-title">Invitar personal</h2>
                <p>Emite un enlace de un solo uso (válido 72 h) para que la persona active su cuenta con contraseña propia.</p>
              </div>
              <button class="icon-button" type="button" data-staff-close="st-staff-invite-dialog" aria-label="Cerrar">✕</button>
            </header>
            <form id="st-staff-invite-form" novalidate>
              <div class="st-dlg-body">
                <div id="st-invite-alert" class="st-dlg-alert" hidden></div>
                <div class="st-form-grid">
                  <label class="st-field full"><span>Correo electrónico</span><input id="st-invite-email" type="email" required maxlength="255" autocomplete="off" placeholder="nombre.apellido@colegio.edu.pe"></label>
                  <label class="st-field"><span>Nombres</span><input id="st-invite-given" type="text" required maxlength="100"></label>
                  <label class="st-field"><span>Apellidos</span><input id="st-invite-family" type="text" required maxlength="100"></label>
                </div>
                <div style="margin-top:16px">
                  <strong style="font-size:12.5px">Rol en el colegio</strong>
                  <div class="st-role-checklist">
                    <label class="st-role-check"><input type="checkbox" name="stInviteRole" value="TEACHER" checked><div><strong>Docente</strong><span>Opera asistencia en aula con las secciones disponibles del día (máx. 1 abierta).</span></div></label>
                    <label class="st-role-check"><input type="checkbox" name="stInviteRole" value="CONTROL_STAFF"><div><strong>Control de puerta</strong><span>Opera escaneo y confirmación en la puerta del día configurada por el colegio.</span></div></label>
                    <label class="st-role-check"><input type="checkbox" name="stInviteRole" value="ADMIN"><div><strong>Administrador · exige MFA</strong><span>Configura colegio, supervisa en vivo, aprueba justificaciones y descarga reportes.</span></div></label>
                  </div>
                </div>
                <div id="st-invite-result" class="st-invite-box" hidden>
                  <strong>Invitación emitida (vigencia 72 h · un solo uso)</strong>
                  <div class="st-invite-link-row">
                    <code id="st-invite-url"></code>
                    <button class="button secondary" type="button" data-staff-action="copy-invite">Copiar</button>
                  </div>
                </div>
              </div>
              <footer class="st-dlg-footer">
                <button class="button quiet" type="button" data-staff-close="st-staff-invite-dialog">Cerrar</button>
                <button class="button primary" type="submit" id="st-invite-submit">Emitir invitación</button>
              </footer>
            </form>
          </dialog>

          <dialog id="st-staff-edit-dialog" class="st-staff-dialog" aria-labelledby="st-edit-title">
            <header class="st-dlg-header">
              <div>
                <h2 id="st-edit-title">Editar rol y estado</h2>
                <p id="st-edit-subtitle"></p>
              </div>
              <button class="icon-button" type="button" data-staff-close="st-staff-edit-dialog" aria-label="Cerrar">✕</button>
            </header>
            <form id="st-staff-edit-form" novalidate>
              <div class="st-dlg-body">
                <div id="st-edit-alert" class="st-dlg-alert" hidden></div>
                <strong style="font-size:12.5px">Roles asignados</strong>
                <div class="st-role-checklist">
                  <label class="st-role-check"><input type="checkbox" name="stEditRole" value="TEACHER"><div><strong>Docente</strong><span>Opera asistencia en aula con las secciones del día.</span></div></label>
                  <label class="st-role-check"><input type="checkbox" name="stEditRole" value="CONTROL_STAFF"><div><strong>Control de puerta</strong><span>Opera escaneo y confirmación en puerta.</span></div></label>
                  <label class="st-role-check"><input type="checkbox" name="stEditRole" value="ADMIN"><div><strong>Administrador · exige MFA</strong><span>Administración completa, justificaciones y reportes.</span></div></label>
                </div>
                <div class="st-form-grid" style="margin-top:16px">
                  <label class="st-field full">
                    <span>Estado de la cuenta</span>
                    <select id="st-edit-active">
                      <option value="true">Activa — puede ingresar según su rol</option>
                      <option value="false">Suspendida — cierra sesiones al instante</option>
                    </select>
                    <span id="st-edit-suspend-hint" class="st-hint" hidden>Al suspender la cuenta, el servidor cierra de inmediato todas sus sesiones activas.</span>
                  </label>
                  <label class="st-field full">
                    <span>Motivo del cambio (mínimo 10 caracteres)</span>
                    <textarea id="st-edit-reason" rows="3" required minlength="10" maxlength="500" placeholder="Ej. Cambio de funciones autorizado por dirección."></textarea>
                    <span id="st-edit-counter" class="st-hint">0 / 10 caracteres mínimos</span>
                  </label>
                </div>
              </div>
              <footer class="st-dlg-footer">
                <span id="st-edit-version" class="st-staff-count" style="margin-right:auto"></span>
                <button class="button secondary" type="button" data-staff-close="st-staff-edit-dialog">Cancelar</button>
                <button class="button primary" type="submit" id="st-edit-submit">Guardar cambios</button>
              </footer>
            </form>
          </dialog>
        </div>
      `;

      bindRenderedEvents();
    }

    function bindRenderedEvents() {
      const searchInput = root.querySelector('#st-staff-search-input');
      if (searchInput) {
        searchInput.addEventListener('input', (e) => {
          state.search = e.target.value;
          const pos = e.target.selectionStart;
          render();
          const next = root.querySelector('#st-staff-search-input');
          if (next) {
            next.focus();
            if (typeof pos === 'number') next.setSelectionRange(pos, pos);
          }
        });
      }

      const statusSel = root.querySelector('#st-staff-status-filter');
      if (statusSel) {
        statusSel.addEventListener('change', (e) => {
          state.statusFilter = e.target.value;
          render();
        });
      }

      const editActive = root.querySelector('#st-edit-active');
      if (editActive) {
        editActive.addEventListener('change', (e) => {
          const hint = root.querySelector('#st-edit-suspend-hint');
          if (hint) hint.hidden = e.target.value === 'true';
        });
      }

      const editReason = root.querySelector('#st-edit-reason');
      if (editReason) {
        editReason.addEventListener('input', (e) => {
          const counter = root.querySelector('#st-edit-counter');
          if (counter) counter.textContent = `${e.target.value.trim().length} / 10 caracteres mínimos`;
        });
      }

      const inviteForm = root.querySelector('#st-staff-invite-form');
      if (inviteForm) {
        inviteForm.addEventListener('submit', async (e) => {
          e.preventDefault();
          if (busy) return;
          const email = root.querySelector('#st-invite-email').value.trim().toLowerCase();
          const givenNames = root.querySelector('#st-invite-given').value.trim();
          const familyNames = root.querySelector('#st-invite-family').value.trim();
          const roles = Array.from(root.querySelectorAll('input[name="stInviteRole"]:checked')).map((c) => c.value);
          const alertBox = root.querySelector('#st-invite-alert');

          if (!email || !email.includes('@') || !givenNames || !familyNames || !roles.length) {
            alertBox.textContent = 'Completa correo, nombres, apellidos y selecciona al menos un rol.';
            alertBox.hidden = false;
            return;
          }

          alertBox.hidden = true;
          busy = true;
          const submitBtn = root.querySelector('#st-invite-submit');
          submitBtn.disabled = true;
          const res = await api(`/api/v1/staff/invitations?schoolId=${encodeURIComponent(schoolId)}`, {
            method: 'POST',
            idempotencyKey: state.pendingInviteKey || newUuid(),
            body: { email, givenNames, familyNames, roles },
          });
          busy = false;
          if (disposed || res.aborted) return;

          if (!res.ok) {
            alertBox.textContent = res.message;
            alertBox.hidden = false;
            submitBtn.disabled = false;
            return;
          }

          state.lastInviteUrl = res.data.activationUrl || '';
          const urlEl = root.querySelector('#st-invite-url');
          const resultBox = root.querySelector('#st-invite-result');
          if (urlEl && resultBox) {
            urlEl.textContent =
              state.lastInviteUrl || 'Invitación ya emitida previamente; emite una nueva si necesitas otro enlace.';
            resultBox.hidden = false;
          }
          // Actualizar lista en segundo plano sin cerrar el diálogo (para poder copiar el enlace)
          state.deferredRender = true;
          const refreshed = await api(`/api/v1/staff?schoolId=${encodeURIComponent(schoolId)}`);
          if (!disposed && refreshed.ok) {
            state.items = refreshed.data.items || state.items;
            state.invitations = refreshed.data.invitations || state.invitations;
          }
        });
      }

      const inviteDlg = root.querySelector('#st-staff-invite-dialog');
      if (inviteDlg) {
        inviteDlg.addEventListener('close', () => {
          if (state.deferredRender || state.lastInviteUrl) {
            state.deferredRender = false;
            render();
          }
        });
      }

      const editDlg = root.querySelector('#st-staff-edit-dialog');
      if (editDlg) {
        editDlg.addEventListener('close', () => {
          if (state.deferredRender) {
            state.deferredRender = false;
            render();
          }
        });
      }

      const editForm = root.querySelector('#st-staff-edit-form');
      if (editForm) {
        editForm.addEventListener('submit', async (e) => {
          e.preventDefault();
          if (busy) return;
          const dlg = root.querySelector('#st-staff-edit-dialog');
          const acc = state.items.find((i) => i.id === dlg.dataset.accountId);
          if (!acc) return;
          const roles = Array.from(root.querySelectorAll('input[name="stEditRole"]:checked')).map((c) => c.value);
          const active = root.querySelector('#st-edit-active').value === 'true';
          const reason = root.querySelector('#st-edit-reason').value.trim();
          const alertBox = root.querySelector('#st-edit-alert');

          if (!roles.length) {
            alertBox.textContent = 'La cuenta debe conservar al menos un rol de personal.';
            alertBox.hidden = false;
            return;
          }
          if (reason.length < 10) {
            alertBox.textContent = 'Escribe un motivo de al menos 10 caracteres.';
            alertBox.hidden = false;
            return;
          }

          alertBox.hidden = true;
          busy = true;
          const submitBtn = root.querySelector('#st-edit-submit');
          submitBtn.disabled = true;

          const res = await api(
            `/api/v1/staff/${encodeURIComponent(acc.id)}?schoolId=${encodeURIComponent(schoolId)}`,
            {
              method: 'PATCH',
              idempotencyKey: state.pendingEditKey || newUuid(),
              body: { roles, active, expectedVersion: acc.version, reason },
            }
          );
          busy = false;
          if (disposed || res.aborted) return;

          if (!res.ok) {
            alertBox.textContent = res.message;
            alertBox.hidden = false;
            submitBtn.disabled = false;
            if (res.status === 409) {
              state.pendingEditKey = newUuid();
              const latest = await api(`/api/v1/staff?schoolId=${encodeURIComponent(schoolId)}`);
              if (!disposed && latest.ok && Array.isArray(latest.data.items)) {
                state.items = latest.data.items;
                state.invitations = latest.data.invitations || state.invitations;
                state.deferredRender = true;
                const refreshedAcc = state.items.find((i) => i.id === acc.id);
                if (refreshedAcc) {
                  dlg.querySelector('#st-edit-version').textContent = `Versión actualizada: v${refreshedAcc.version}`;
                  dlg.querySelector('#st-edit-active').value = String(refreshedAcc.active);
                  for (const cb of dlg.querySelectorAll('input[name="stEditRole"]')) {
                    cb.checked = refreshedAcc.roles.includes(cb.value);
                  }
                }
              }
            }
            return;
          }

          dlg.close();
          state.banner = {
            kind: 'success',
            title: active ? 'Cuenta actualizada' : 'Cuenta suspendida',
            desc: active
              ? `${res.data.displayName} quedó actualizado (v${res.data.version}).`
              : `${res.data.displayName} quedó suspendido y sus sesiones activas fueron cerradas.`,
          };
          await loadDirectory();
        });
      }
    }

    function onClick(e) {
      if (disposed) return;

      const selectBtn = e.target.closest('[data-staff-select]');
      if (selectBtn) {
        state.selectedId = selectBtn.dataset.staffSelect;
        render();
        return;
      }

      const roleBtn = e.target.closest('[data-staff-role-filter]');
      if (roleBtn) {
        state.roleFilter = roleBtn.dataset.staffRoleFilter;
        render();
        return;
      }

      const closeBtn = e.target.closest('[data-staff-close]');
      if (closeBtn) {
        const dlg = root.querySelector(`#${closeBtn.dataset.staffClose}`);
        if (dlg && dlg.open) dlg.close();
        if (closeBtn.dataset.staffClose === 'st-staff-invite-dialog') render();
        return;
      }

      const cancelInvBtn = e.target.closest('[data-staff-cancel-invite]');
      if (cancelInvBtn) {
        const invId = cancelInvBtn.dataset.staffCancelInvite;
        if (busy) return;
        busy = true;
        cancelInvBtn.disabled = true;
        api(`/api/v1/staff/invitations/${encodeURIComponent(invId)}/cancel?schoolId=${encodeURIComponent(schoolId)}`, {
          method: 'POST',
          idempotencyKey: newUuid(),
          body: {},
        }).then(async (res) => {
          busy = false;
          if (disposed || res.aborted) return;
          if (!res.ok) {
            state.banner = { kind: 'warning', title: 'No se pudo anular la invitación', desc: res.message };
            render();
            return;
          }
          state.banner = { kind: 'success', title: 'Invitación anulada', desc: 'El enlace dejó de ser válido de inmediato.' };
          await loadDirectory();
        });
        return;
      }

      const actionBtn = e.target.closest('[data-staff-action]');
      if (!actionBtn) return;
      const action = actionBtn.dataset.staffAction;

      if (action === 'reload') loadDirectory();
      else if (action === 'dismiss-banner') {
        state.banner = null;
        render();
      } else if (action === 'reset-filters') {
        state.roleFilter = 'ALL';
        state.statusFilter = 'ALL';
        state.search = '';
        render();
      } else if (action === 'open-invite') openInviteModal();
      else if (action === 'edit') openEditModal();
      else if (action === 'quick-suspend') {
        const selected = state.items.find((a) => a.id === state.selectedId);
        if (selected) openEditModal(selected.id, !selected.active);
      } else if (action === 'copy-invite') {
        if (state.lastInviteUrl && navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(state.lastInviteUrl).catch(() => {});
          actionBtn.textContent = 'Copiado';
        }
      }
    }

    root.addEventListener('click', onClick);
    loadDirectory();

    return {
      reload: loadDirectory,
      dispose() {
        disposed = true;
        abortCtrl.abort();
        root.removeEventListener('click', onClick);
      },
    };
  }

  return { mount };
})();
