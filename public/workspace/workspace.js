/* Private context comes exclusively from the authenticated self-read endpoint. */
var SchoolWorkspace = (function () {
  'use strict';
  const roles = { ADMIN:'Administrador', TEACHER:'Docente', CONTROL_STAFF:'Personal de control', GUARDIAN:'Apoderado' };
  const labels = { inicio:'Mi espacio', asistencia:'Asistencia', secciones:'Mis secciones', operaciones:'Mis operaciones', estudiantes:'Mis estudiantes', puerta:'Control de puerta', aula:'Asistencia en aula', supervision:'Supervisión', comunidad:'Comunidad', reportes:'Reportes', horarios:'Horarios y calendario', personal:'Personal del colegio', solicitudes:'Mis solicitudes', tutoria:'Tutoría de sección', hoy:'Hoy', resumen:'Resumen', calendario:'Calendario', historial:'Historial', perfil:'Mi perfil' };
  const homes = { ADMIN:'inicio', TEACHER:'aula', CONTROL_STAFF:'operaciones', GUARDIAN:'estudiantes' };
  const navIcons = {
    inicio:'<path d="m3 10 9-7 9 7v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><path d="M9 21v-7h6v7"/>',
    asistencia:'<rect x="4" y="4" width="16" height="17" rx="2"/><path d="M9 4V2h6v2M8 11l2 2 5-5M8 17h8"/>',
    configuracion:'<circle cx="12" cy="12" r="3"/><path d="M19 12a7 7 0 0 0-.1-1l2-1.5-2-3.5-2.3.9a7 7 0 0 0-1.8-1L14.5 3h-5l-.3 2.9a7 7 0 0 0-1.8 1L5.1 6l-2 3.5L5.1 11a7 7 0 0 0 0 2l-2 1.5 2 3.5 2.3-.9a7 7 0 0 0 1.8 1L9.5 21h5l.3-2.9a7 7 0 0 0 1.8-1l2.3.9 2-3.5-2-1.5a7 7 0 0 0 .1-1Z"/>',
    secciones:'<rect x="4" y="3" width="16" height="18" rx="2"/><path d="M8 8h8M8 12h8M8 16h5"/>',
    operaciones:'<path d="M9 6h11M9 12h11M9 18h11M3 6h1M3 12h1M3 18h1"/>',
    puerta:'<path d="M4 21h16M7 21V3h10v18M13 12h1"/>',
    aula:'<rect x="3" y="4" width="18" height="12" rx="1"/><path d="M8 21l4-5 4 5M7 8h10M7 12h6"/>',
    supervision:'<path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/>',
    comunidad:'<circle cx="9" cy="7" r="3"/><path d="M3 21v-3a6 6 0 0 1 12 0v3M17 4a3 3 0 0 1 0 6M21 21v-3a6 6 0 0 0-3-5"/>',
    reportes:'<path d="M4 3v18h17M8 16v-5M13 16V7M18 16v-8"/>',
    horarios:'<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M7 3v4M17 3v4M3 11h18M8 15h2M14 15h2"/>',
    solicitudes:'<rect x="4" y="3" width="16" height="18" rx="2"/><path d="M8 8h8M8 12h8M8 16h4"/>',
    tutoria:'<path d="m12 3 8 4v5c0 5-8 9-8 9s-8-4-8-9V7Z"/><path d="m8 12 3 3 5-6"/>',
    hoy:'<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
    resumen:'<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>',
    historial:'<path d="M3 12a9 9 0 1 0 3-6.7L3 8M3 3v5h5M12 7v5l3 2"/>',
    perfil:'<circle cx="12" cy="7" r="4"/><path d="M4 21v-2a8 8 0 0 1 16 0v2"/>',
  };
  const navIconAliases = { estudiantes:'comunidad', calendario:'horarios', personal:'comunidad' };
  const adminGroups = [
    { id:'configuracion', label:'Configuración', pages:['horarios','personal'] },
  ];
  const uuid = value => typeof value === 'string' && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(value);
  function isWorkspace(value) {
    return value && uuid(value.accountId) && typeof value.displayName === 'string' && Date.parse(value.expiresAt) > Date.now() &&
      Array.isArray(value.schools) && value.schools.every(school => uuid(school.id) && typeof school.name === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(school.day) &&
        (school.gateEnabled === undefined || typeof school.gateEnabled === 'boolean') && (school.classEnabled === undefined || typeof school.classEnabled === 'boolean') &&
        Array.isArray(school.roles) && school.roles.every(role => Object.hasOwn(roles,role)) && Array.isArray(school.contexts) && school.contexts.every(item =>
          uuid(item.id) && school.roles.includes(item.role) && ['SECTION','GATE_SHIFT','STUDENT'].includes(item.kind) && typeof item.label === 'string' && typeof item.detail === 'string' && typeof item.tutor === 'boolean' &&
          Array.isArray(item.capabilities) && item.capabilities.every(capability => ['classroom','gate','tutoring','reports','corrections'].includes(capability))));
  }
  function createClient(fetcher) {
    async function request(logout) {
      let response;
      try { response = await fetcher(logout ? '/api/v1/auth/logout' : '/api/v1/workspace', {
        method:logout ? 'POST' : 'GET', credentials:'same-origin', cache:'no-store',
        headers:logout ? { Accept:'application/json','Content-Type':'application/json' } : { Accept:'application/json' },
        ...(logout ? { body:'{}' } : {}),
      }); } catch { return { state:'offline' }; }
      if (response.status === 401) return { state:'expired' };
      if (response.status === 403) return { state:'forbidden' };
      if (!response.ok) return { state:'unavailable' };
      let body;
      try { body = await response.json(); } catch { return { state:'unavailable' }; }
      if (logout) return { state:body && body.status === 'OK' ? 'expired' : 'unavailable' };
      if (body && typeof body.expiresAt === 'string' && Date.parse(body.expiresAt) <= Date.now()) return { state:'expired' };
      return isWorkspace(body) ? { state:'ready',data:body } : { state:'unavailable' };
    }
    return { load:() => request(false), logout:() => request(true) };
  }
  function navigation(school, role, channelOverride) {
    if (!school || !school.roles.includes(role)) return [];
    const gateEnabled = channelOverride ? channelOverride.gateEnabled !== false : school.gateEnabled !== false;
    const classEnabled = channelOverride ? channelOverride.classEnabled !== false : school.classEnabled !== false;
    const contexts = school.contexts.filter(item => item.role === role);
    const capable = capability => contexts.some(item => item.capabilities.includes(capability));
    let ids;
    if (role === 'ADMIN') ids = ['inicio','asistencia','estudiantes','puerta',...(classEnabled ? ['aula'] : []),'supervision','comunidad','reportes','horarios','personal'];
    else if (role === 'GUARDIAN') ids = ['estudiantes','hoy','resumen','calendario','historial','perfil'];
    else if (role === 'TEACHER') {
      // DEC-21: barra exclusiva para docente (Mi espacio, Asistencia en aula, Mis solicitudes/Tutoría)
      ids = ['inicio'];
      if (classEnabled) ids.push('aula');
      if (capable('gate') && gateEnabled) ids.push('puerta');
      if (capable('corrections')) ids.push('solicitudes');
      if (capable('tutoring')) ids.push('tutoria');
      if (capable('reports')) ids.push('reportes');
    } else {
      ids = [homes[role]];
      if (capable('gate') && gateEnabled) ids.push('puerta');
      if (capable('classroom') && classEnabled) ids.push('aula');
      if (capable('corrections')) ids.push('solicitudes');
      if (capable('tutoring')) ids.push('tutoria');
      if (capable('reports')) ids.push('reportes');
    }
    return ids.map(id => ({ id,label:labels[id] }));
  }
  function select(data, previous = {}, changes = {}, channelOverrides = {}) {
    const school = data.schools.find(item => item.id === (changes.schoolId || previous.schoolId)) || data.schools[0];
    const desiredRole = changes.role || previous.role;
    const role = school && (school.roles.includes(desiredRole) ? desiredRole : school.roles[0]) || '';
    const nav = navigation(school, role, school ? channelOverrides[school.id] : undefined);
    const home =
      role === 'CONTROL_STAFF' && nav.some(item => item.id === 'puerta')
        ? 'puerta'
        : role === 'TEACHER'
          ? (nav.some(item => item.id === 'aula') ? 'aula' : 'inicio')
          : homes[role] || '';
    const desiredPage = changes.role && changes.role !== previous.role ? home : changes.page || previous.page;
    const page = nav.some(item => item.id === desiredPage) ? desiredPage : home;
    const contexts = school ? school.contexts.filter(item => item.role === role && (page === 'puerta' ? item.kind === 'GATE_SHIFT' : item.kind !== 'GATE_SHIFT')) : [];
    const contextMemory = { ...(previous.contextMemory || {}) };
    const memoryKey = `${school ? school.id : ''}:${role}:${page === 'puerta' ? 'gate' : 'section'}`;
    const sameKind = (page === 'puerta') === (previous.page === 'puerta');
    const desiredContext = changes.contextId || (sameKind ? previous.contextId : contextMemory[memoryKey]);
    const context = contexts.find(item => item.id === desiredContext) || contexts.find(item => item.id === contextMemory[memoryKey]) || contexts[0];
    if (context) contextMemory[memoryKey] = context.id;
    return { schoolId:school ? school.id : '', role, page, contextId:context ? context.id : '', contextMemory };
  }
  function init(doc) {
    const api = createClient(window.fetch.bind(window));
    const element = id => doc.getElementById(id);
    const escape = value => String(value).replace(/[&<>"']/g, char => ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' }[char]));
    let data = null;
    let state = {};
    let generation = 0;
    let timer;
    let signingOut = false;
    let calendar;
    let students;
    let roster;
    let imports;
    let credentials;
    let gate;
    let classroom;
    let supervision;
    let staff;
    let families;
    let portal;
    let adminHome;
    let portalPendingCount = 0;
    let studentsSubView = 'directory';
    let attendanceSubView = 'gate';
    let requestedSupervision = new URLSearchParams(window.location.search).get('tab') === 'supervision';
    let pendingStudentSearch = '';
    let pendingImportYearId = '';
    const schoolChannels = {};
    const expandedGroups = new Set(['configuracion']);
    function navSymbol(id) {
      return `<span class="nav-symbol"><svg viewBox="0 0 24 24" aria-hidden="true">${navIcons[navIconAliases[id] || id] || navIcons.inicio}</svg></span>`;
    }
    function pageButton(item, className = '', label = item.label) {
      return `<button class="nav-item${className}" type="button" data-page="${item.id}" ${item.id === state.page ? 'aria-current="page"' : ''}>${navSymbol(item.id)}<span>${label}</span></button>`;
    }
    function renderNavigation(nav) {
      if (state.role === 'GUARDIAN') {
        const activeView = state.page === 'calendario' || state.page === 'historial' || state.page === 'perfil' ? state.page : 'hoy';
        const familyItems = [
          { id: 'hoy', label: 'Hoy' },
          { id: 'calendario', label: 'Calendario', badge: portalPendingCount > 0 ? portalPendingCount : 0 },
          { id: 'historial', label: 'Historial' },
          { id: 'perfil', label: 'Mis datos' },
        ];
        return familyItems.map(item => {
          const badgeHtml = item.badge ? `<span class="nav-badge" style="margin-left:auto;font-size:11px;font-weight:700;padding:2px 7px;border-radius:999px;background:rgba(254,244,222,0.22);color:#FDE68A;">${item.badge}</span>` : '';
          return `<button class="nav-item" type="button" data-page="${item.id}" ${item.id === activeView ? 'aria-current="page"' : ''}>${navSymbol(item.id)}<span>${item.label}</span>${badgeHtml}</button>`;
        }).join('');
      }
      if (state.role !== 'ADMIN') return nav.map(item => pageButton(item)).join('');
      const item = id => nav.find(entry => entry.id === id);
      const group = id => {
        const definition = adminGroups.find(entry => entry.id === id);
        const children = definition.pages.map(item).filter(Boolean);
        if (!children.length) return '';
        const open = expandedGroups.has(id);
        const current = children.some(child => child.id === state.page);
        return `<div class="nav-group"><button class="nav-item nav-primary nav-group-toggle${current ? ' nav-group-current' : ''}" type="button" data-nav-group="${id}" aria-expanded="${open}" aria-controls="nav-group-${id}">${navSymbol(id)}<span>${definition.label}</span><span class="nav-chevron" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="m6 9 6 6 6-6"/></svg></span></button><div class="nav-submenu" id="nav-group-${id}"${open ? '' : ' hidden'}>${children.map(child => pageButton(child,' nav-child')).join('')}</div></div>`;
      };
      return [item('inicio') && pageButton(item('inicio'),' nav-primary','Mi espacio'), item('asistencia') && pageButton(item('asistencia'),' nav-primary'), item('estudiantes') && pageButton(item('estudiantes'),' nav-primary','Estudiantes'), group('configuracion')].filter(Boolean).join('');
    }
    function disposeCalendar() {
      if (calendar) calendar.controller.dispose();
      calendar = undefined;
    }
    function disposeStudents() {
      if (students) students.controller.dispose();
      students = undefined;
    }
    function disposeRoster() {
      if (roster) roster.controller.dispose();
      roster = undefined;
    }
    function disposeImports() {
      if (imports) imports.controller.dispose();
      imports = undefined;
    }
    function disposeCredentials() {
      if (credentials) credentials.controller.dispose();
      credentials = undefined;
    }
    function disposeGate() {
      if (gate) gate.controller.dispose();
      gate = undefined;
    }
    function disposeClassroom() {
      if (classroom) classroom.controller.dispose();
      classroom = undefined;
    }
    function disposeSupervision() {
      if (supervision) supervision.controller.dispose();
      supervision = undefined;
    }
    function disposeStaff() {
      if (staff) staff.controller.dispose();
      staff = undefined;
    }
    function disposeFamilies() {
      if (families) families.controller.dispose();
      families = undefined;
    }
    function disposePortal() {
      if (portal) portal.controller.dispose();
      portal = undefined;
      portalPendingCount = 0;
    }
    function disposeAdminHome() {
      if (adminHome) adminHome.controller.dispose();
      adminHome = undefined;
    }
    function closeMenu() {
      doc.querySelector('.workspace').classList.remove('menu-open');
      element('menu-toggle').setAttribute('aria-expanded','false');
      element('menu-toggle').setAttribute('aria-label','Abrir navegación');
    }
    function clearContext(status) {
      disposeCalendar();
      disposeStudents();
      disposeRoster();
      disposeImports();
      disposeCredentials();
      disposeGate();
      disposeClassroom();
      disposeSupervision();
      disposeStaff();
      disposeFamilies();
      disposePortal();
      disposeAdminHome();
      if (element('sidebar-family-session')) element('sidebar-family-session').hidden = true;
      if (element('sidebar-family-name')) element('sidebar-family-name').textContent = '';
      if (element('sidebar-role-badge')) element('sidebar-role-badge').hidden = true;
      if (element('topbar-day-pill')) element('topbar-day-pill').hidden = true;
      data = null;
      window.clearTimeout(timer);
      element('workspace-content').hidden = true;
      element('account').hidden = true;
      ['account-name','active-role','avatar','school-name'].forEach(id => { element(id).textContent = ''; });
      ['navigation','view-content','school','role','context'].forEach(id => { element(id).replaceChildren(); });
      element('date').value = '';
      element('breadcrumb').textContent = 'Inicio';
      element('workspace-state').hidden = false;
      element('workspace-state').setAttribute('aria-busy',String(status === 'loading'));
      const messages = {
        loading:['Cargando tu espacio','Estamos verificando tu sesión y tus asignaciones.'],
        expired:['Tu sesión ha terminado','Vuelve a iniciar sesión para acceder a tu espacio.'],
        forbidden:['Acceso pendiente','Tu cuenta no tiene acceso a este espacio o necesita completar la verificación adicional.'],
        unavailable:['No pudimos cargar tu espacio','El servicio no está disponible temporalmente. Inténtalo nuevamente.'],
        offline:['La conexión se interrumpió','Comprueba tu conexión y vuelve a intentarlo.'],
      };
      const message = messages[status] || messages.unavailable;
      element('state-title').textContent = message[0];
      element('state-description').textContent = message[1];
      element('retry').hidden = !['offline','unavailable'].includes(status);
      element('sign-in').hidden = !['expired','forbidden'].includes(status);
      closeMenu();
    }
    function render() {
      const school = data.schools.find(item => item.id === state.schoolId);
      const workspaceEl = doc.querySelector('.workspace');
      if (workspaceEl) {
        workspaceEl.dataset.role = state.role || '';
        workspaceEl.dataset.page = state.page || '';
      }
      const roleBadge = element('sidebar-role-badge');
      const roleBadgeLabel = element('sidebar-role-label');
      if (roleBadge && roleBadgeLabel) {
        const showRoleBadge = Boolean(state.role && state.role !== 'GUARDIAN');
        roleBadge.hidden = !showRoleBadge;
        roleBadgeLabel.textContent = roles[state.role] || '';
      }
      const dayPill = element('topbar-day-pill');
      const dayText = element('topbar-day-text');
      if (dayPill && dayText) {
        if (school && school.day) {
          dayPill.hidden = false;
          const parsed = new Date(`${school.day}T12:00:00`);
          dayText.textContent = Number.isNaN(parsed.getTime())
            ? school.day
            : new Intl.DateTimeFormat('es-PE', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }).format(parsed);
          dayText.setAttribute('datetime', school.day);
        } else {
          dayPill.hidden = true;
        }
      }
      const contexts = school ? school.contexts.filter(item => item.role === state.role && (state.page === 'puerta' ? item.kind === 'GATE_SHIFT' : item.kind !== 'GATE_SHIFT')) : [];
      const current = contexts.find(item => item.id === state.contextId);
      const showCalendar = school && state.role === 'ADMIN' && state.page === 'horarios';
      const showStaff = school && state.role === 'ADMIN' && state.page === 'personal';
      const showStudentsSection = school && state.role === 'ADMIN' && state.page === 'estudiantes';
      const showStudents = showStudentsSection && studentsSubView === 'directory';
      const showRoster = showStudentsSection && studentsSubView === 'roster';
      const showImports = showStudentsSection && studentsSubView === 'import';
      const showCredentials = showStudentsSection && studentsSubView === 'credentials';
      const showFamilies = showStudentsSection && studentsSubView === 'guardians';
      const attendanceFlags = school && (schoolChannels[school.id] || school);
      const gateEnabled = attendanceFlags?.gateEnabled !== false;
      const classEnabled = attendanceFlags?.classEnabled !== false;
      const showAttendanceSection = school && state.role === 'ADMIN' &&
        ['asistencia', 'puerta', 'aula', 'supervision', 'reportes'].includes(state.page);
      if (showAttendanceSection) {
        if (state.page === 'aula') attendanceSubView = 'classroom';
        else if (state.page === 'puerta') attendanceSubView = 'gate';
        else if (state.page === 'supervision' || state.page === 'reportes') attendanceSubView = 'supervision';
        if (attendanceSubView === 'gate' && !gateEnabled) attendanceSubView = classEnabled ? 'classroom' : 'supervision';
        if (attendanceSubView === 'classroom' && !classEnabled) attendanceSubView = gateEnabled ? 'gate' : 'supervision';
      }
      const showGate = school && ((showAttendanceSection && attendanceSubView === 'gate') || (state.role !== 'ADMIN' && state.page === 'puerta'));
      const showClassroom = school && classEnabled && ((showAttendanceSection && attendanceSubView === 'classroom') || (state.role !== 'ADMIN' && state.page === 'aula'));
      const showSupervision = showAttendanceSection && attendanceSubView === 'supervision';
      const showPortal = Boolean(school && state.role === 'GUARDIAN' && typeof SchoolPortal !== 'undefined');
      const showAdminHome = Boolean(school && state.role === 'ADMIN' && state.page === 'inicio' && typeof SchoolAdminHome !== 'undefined');
      if (!showCalendar || calendar && calendar.schoolId !== school.id) disposeCalendar();
      if (!showStudents || students && (students.schoolId !== school.id || students.contextId !== state.contextId)) disposeStudents();
      if (!showRoster || roster && roster.schoolId !== school.id) disposeRoster();
      if (!showImports || imports && imports.schoolId !== school.id) disposeImports();
      if (!showCredentials || credentials && credentials.schoolId !== school.id) disposeCredentials();
      if (!showFamilies || families && families.schoolId !== school.id) disposeFamilies();
      if (!showGate || gate && (gate.schoolId !== school.id || gate.role !== state.role)) disposeGate();
      if (!showClassroom || classroom && (classroom.schoolId !== school.id || classroom.role !== state.role)) disposeClassroom();
      if (!showSupervision || supervision && supervision.schoolId !== school.id) disposeSupervision();
      if (!showStaff || staff && staff.schoolId !== school.id) disposeStaff();
      if (!showPortal || portal && portal.schoolId !== school.id) disposePortal();
      if (!showAdminHome || adminHome && adminHome.schoolId !== school.id) disposeAdminHome();
      if (element('sidebar-family-session')) {
        element('sidebar-family-session').hidden = !showPortal;
        if (element('sidebar-family-name')) element('sidebar-family-name').textContent = showPortal ? data.displayName : '';
      }
      element('workspace-state').hidden = true;
      element('workspace-content').hidden = false;
      element('account').hidden = false;
      element('account-name').textContent = data.displayName;
      element('active-role').textContent = roles[state.role] || 'Sin perfil asignado';
      element('avatar').textContent = data.displayName.split(/\s+/).filter(Boolean).slice(0,2).map(part => part[0]).join('').toUpperCase();
      element('school-field').hidden = data.schools.length < 2;
      element('school').innerHTML = data.schools.map(item => `<option value="${item.id}">${escape(item.name)}</option>`).join('');
      element('school').value = state.schoolId;
      element('role').innerHTML = (school ? school.roles : []).map(role => `<option value="${role}">${roles[role]}</option>`).join('');
      element('role').value = state.role;
      element('role').disabled = !school || school.roles.length < 2;
      element('date').value = school ? school.day : '';
      element('school-name').textContent = school ? school.name : 'Sin colegio asignado';
      element('context').innerHTML = contexts.length ? contexts.map(item => `<option value="${item.id}">${escape(item.label)}</option>`).join('') : '<option value="">Sin contexto asignado</option>';
      element('context').value = state.contextId;
      element('context').disabled = !contexts.length;
      element('context-field').firstChild.textContent = state.role === 'GUARDIAN' ? 'Estudiante' : state.page === 'puerta' ? 'Turno de puerta' : 'Sección';
      const nav = navigation(school, state.role, school ? schoolChannels[school.id] : undefined);
      element('navigation').innerHTML = renderNavigation(nav);
      const pageLabel = showImports
        ? 'Importar padrón'
        : showCredentials
          ? 'Carnets y credenciales'
          : showFamilies
            ? 'Apoderados y vínculos'
            : showRoster
              ? 'Padrón de estudiantes'
              : showGate
                ? 'Control de puerta'
                : showClassroom
                  ? (state.role === 'ADMIN' ? 'Monitor de aulas' : 'Asistencia en aula')
                  : showSupervision ? 'Supervisión y reportes'
                    : (state.role === 'ADMIN' && state.page === 'estudiantes' ? 'Estudiantes' : labels[state.page]);
      element('page-title').textContent = pageLabel || 'Mi espacio';
      element('breadcrumb').textContent = showImports
        ? 'Estudiantes / Padrón / Importar padrón'
        : showCredentials
          ? 'Estudiantes / Carnets y credenciales'
          : showFamilies
            ? 'Estudiantes / Apoderados y vínculos'
            : showRoster
              ? 'Estudiantes / Padrón'
              : showGate
                ? (state.role === 'ADMIN' ? 'Asistencia / Control de puerta' : 'Control de puerta')
                : showClassroom
                  ? (state.role === 'ADMIN' ? 'Asistencia / Monitor de aulas' : 'Asistencia en aula')
                  : showSupervision ? 'Asistencia / Supervisión y reportes' : (pageLabel || 'Inicio');
      element('page-description').textContent = 'Tu contexto autorizado, antes de cada acción.';
      const hideJourneyFields = !!(showCalendar || showStaff || showStudentsSection || showGate || showClassroom || showSupervision || showPortal || showAdminHome);
      const hasContextSwitcher = data.schools.length >= 2 || school.roles.length >= 2;
      element('workspace-context').hidden = hideJourneyFields && !hasContextSwitcher;
      element('context-heading').textContent = 'Institución';
      element('date-field').hidden = hideJourneyFields;
      element('context-field').hidden = hideJourneyFields;
      element('workspace-notes').hidden = hideJourneyFields;
      if (showPortal) {
        const portalView = state.page === 'calendario' || state.page === 'historial' || state.page === 'perfil' ? state.page : 'hoy';
        const portalBreadcrumbs = { hoy: 'Portal familiar / Hoy', calendario: 'Portal familiar / Calendario', historial: 'Portal familiar / Historial', perfil: 'Portal familiar / Mis datos' };
        element('page-title').textContent = 'Portal familiar';
        element('breadcrumb').textContent = portalBreadcrumbs[portalView];
        element('page-description').textContent = 'Consulta en solo lectura de Puerta, Aula, calendario, historial y datos vinculados.';
        if (!portal) {
          portal = {
            schoolId: school.id,
            controller: SchoolPortal.mount({
              root: element('view-content'),
              doc,
              schoolId: school.id,
              initialView: portalView,
              initialStudentId: state.contextId,
              fetcher: window.fetch.bind(window),
              onAccessFailure(status) { ++generation; clearContext(status); },
              onNavigatePage(nextView) {
                state = select(data, state, { page: nextView }, schoolChannels);
                const nextNav = navigation(school, state.role, schoolChannels[school.id]);
                element('navigation').innerHTML = renderNavigation(nextNav);
                element('breadcrumb').textContent = portalBreadcrumbs[nextView] || 'Portal familiar';
                window.scrollTo(0, 0);
              },
              onPendingBadge(count) {
                if (portalPendingCount !== count) {
                  portalPendingCount = count;
                  const nextNav = navigation(school, state.role, schoolChannels[school.id]);
                  element('navigation').innerHTML = renderNavigation(nextNav);
                }
              },
            }),
          };
        } else {
          portal.controller.setView(portalView);
        }
      } else if (showStudentsSection) {
        element('page-description').textContent = showImports
          ? 'Carga el archivo anual del colegio, verifica las columnas y revisa cada fila antes de confirmar.'
          : showCredentials
            ? 'Emite, inspecciona, descarga, repone y revoca carnets QR institucionales con control por versión.'
            : showFamilies
              ? 'Vincula familias mediante volantes QR por sección, importación Excel con agrupación de hermanos o alta puntual.'
              : showRoster
                ? 'Consulta qué estudiantes están habilitados para registrar asistencia por QR.'
                : 'Consulta y administra los datos y la fotografía de cada estudiante.';
        let container = element('view-content').querySelector('#students-subview-root');
        if (!container) {
          element('view-content').innerHTML = `<div class="students-view-tabs" role="tablist" aria-label="Vistas de estudiantes"><button class="students-view-tab" type="button" role="tab" data-students-tab="directory">Listado y fichas</button><button class="students-view-tab" type="button" role="tab" data-students-tab="roster">Padrón de estudiantes</button><button class="students-view-tab" type="button" role="tab" data-students-tab="credentials">Carnets y credenciales</button><button class="students-view-tab" type="button" role="tab" data-students-tab="guardians">Apoderados y vínculos</button></div><div id="students-subview-root"></div>`;
          container = element('view-content').querySelector('#students-subview-root');
        }
        const activeTabKey = showImports ? 'roster' : studentsSubView;
        for (const tab of element('view-content').querySelectorAll('[data-students-tab]')) {
          const active = tab.dataset.studentsTab === activeTabKey;
          tab.classList.toggle('is-active', active);
          tab.setAttribute('aria-selected', String(active));
        }
        if (showStudents && !students) {
          const initialSearch = pendingStudentSearch;
          pendingStudentSearch = '';
          if (typeof SchoolStudents === 'undefined') container.innerHTML = '<section class="state-panel" role="alert"><h2>No pudimos cargar el módulo</h2><p>Vuelve a cargar la página para intentar nuevamente.</p></section>';
          else students = {schoolId:school.id,contextId:state.contextId,controller:SchoolStudents.mount({root:container,doc,schoolId:school.id,initialSearch,fetcher:window.fetch.bind(window),onAccessFailure(status) {++generation;clearContext(status);}})};
        } else if (showRoster && !roster) {
          if (typeof SchoolRoster === 'undefined') container.innerHTML = '<section class="state-panel" role="alert"><h2>No pudimos cargar el módulo</h2><p>Vuelve a cargar la página para intentar nuevamente.</p></section>';
          else roster = {schoolId:school.id,controller:SchoolRoster.mount({root:container,doc,schoolId:school.id,fetcher:window.fetch.bind(window),onAccessFailure(status) {++generation;clearContext(status);},onOpenStudent(code) {pendingStudentSearch = code;studentsSubView = 'directory';render();},onOpenImport(yearId) {pendingImportYearId = yearId || '';studentsSubView = 'import';render();}})};
        } else if (showImports && !imports) {
          const initialYearId = pendingImportYearId;
          pendingImportYearId = '';
          if (typeof SchoolImports === 'undefined') container.innerHTML = '<section class="state-panel" role="alert"><h2>No pudimos cargar el módulo</h2><p>Vuelve a cargar la página para intentar nuevamente.</p></section>';
          else imports = {schoolId:school.id,controller:SchoolImports.mount({root:container,doc,schoolId:school.id,initialYearId,fetcher:window.fetch.bind(window),onAccessFailure(status) {++generation;clearContext(status);},onBackToRoster() {studentsSubView = 'roster';render();}})};
        } else if (showCredentials && !credentials) {
          if (typeof SchoolCredentials === 'undefined') container.innerHTML = '<section class="state-panel" role="alert"><h2>No pudimos cargar el módulo</h2><p>Vuelve a cargar la página para intentar nuevamente.</p></section>';
          else credentials = {schoolId:school.id,controller:SchoolCredentials.mount({root:container,doc,schoolId:school.id,fetcher:window.fetch.bind(window),onAccessFailure(status) {++generation;clearContext(status);}})};
        } else if (showFamilies && !families) {
          if (typeof SchoolFamilies === 'undefined') container.innerHTML = '<section class="state-panel" role="alert"><h2>No pudimos cargar el módulo</h2><p>Vuelve a cargar la página para intentar nuevamente.</p></section>';
          else families = {schoolId:school.id,controller:SchoolFamilies.mount({root:container,doc,schoolId:school.id,fetcher:window.fetch.bind(window),onAccessFailure(status) {++generation;clearContext(status);}})};
        }
      } else if (showCalendar) {
        element('page-description').textContent = 'Organiza los días de clases y los horarios de ingreso al colegio y asistencia en aula.';
        if (!calendar) {
          if (typeof SchoolCalendar === 'undefined') element('view-content').innerHTML = '<section class="state-panel" role="alert"><h2>No pudimos cargar el módulo</h2><p>Vuelve a cargar la página para intentar nuevamente.</p></section>';
          else {
            element('view-content').innerHTML = `<div class="state-panel-actions"><a class="button secondary" href="/workspace?tab=horarios&amp;schoolId=${encodeURIComponent(school.id)}">Administrar años</a></div><div id="legacy-calendar-content"></div>`;
            calendar = {schoolId:school.id,controller:SchoolCalendar.mount({root:element('legacy-calendar-content'),doc,schoolId:school.id,day:school.day,fetcher:window.fetch.bind(window),onAccessFailure(status) {++generation;clearContext(status);}})};
          }
        } else if (calendar.controller.updateContext) calendar.controller.updateContext(school.day);
      } else if (showStaff) {
        element('page-description').textContent = 'Invita cuentas individuales y asigna su rol. Al ingresar, el sistema entrega automáticamente la puerta o los salones del día listos para iniciar.';
        if (!staff) {
          if (typeof SchoolStaff === 'undefined') element('view-content').innerHTML = '<section class="state-panel" role="alert"><h2>No pudimos cargar el módulo</h2><p>Vuelve a cargar la página para intentar nuevamente.</p></section>';
          else staff = {schoolId:school.id,controller:SchoolStaff.mount({root:element('view-content'),doc,schoolId:school.id,fetcher:window.fetch.bind(window),onAccessFailure(status) {++generation;clearContext(status);}})};
        }
      } else if (showGate || showClassroom || showSupervision) {
        const updateChannels = ch => {
          schoolChannels[school.id] = ch;
          if (data) {
            const targetSchool = data.schools.find(s => s.id === school.id);
            if (targetSchool) {
              targetSchool.gateEnabled = ch.gateEnabled !== false;
              targetSchool.classEnabled = ch.classEnabled !== false;
            }
            state = select(data, state, {}, schoolChannels);
            render();
          }
        };
        element('page-description').textContent = showGate
          ? 'Registra la llegada al colegio por turno con verificación fotográfica y confirmación del servidor, independiente del aula.'
          : showSupervision ? 'Consulta Puerta y Aula según los controles activos del colegio.'
            : (state.role === 'ADMIN'
              ? 'Supervisa en tiempo real qué secciones están tomando lista, su avance, alertas abiertas y acciones administrativas auditadas.'
              : 'Una sola lista diaria por sección anual, independiente de puerta. Solo puedes mantener una lista abierta a la vez; sin tardanzas ni faltas automáticas.');
        let targetRoot = element('view-content');
        if (showAttendanceSection) {
          let container = element('view-content').querySelector('#attendance-subview-root');
          if (!container) {
            element('view-content').innerHTML = `<div class="students-view-tabs" role="tablist" aria-label="Vistas de asistencia"><button class="students-view-tab" type="button" role="tab" data-attendance-tab="gate">Control de puerta</button><button class="students-view-tab" type="button" role="tab" data-attendance-tab="classroom">Monitor de aulas</button><button class="students-view-tab" type="button" role="tab" data-attendance-tab="supervision">Supervisión y reportes</button></div><div id="attendance-subview-root"></div>`;
            container = element('view-content').querySelector('#attendance-subview-root');
          }
          for (const tab of element('view-content').querySelectorAll('[data-attendance-tab]')) {
            const active = tab.dataset.attendanceTab === attendanceSubView;
            tab.hidden = tab.dataset.attendanceTab === 'gate' && !gateEnabled ||
              tab.dataset.attendanceTab === 'classroom' && !classEnabled;
            tab.classList.toggle('is-active', active);
            tab.setAttribute('aria-selected', String(active));
          }
          targetRoot = container;
        }
        if (showSupervision) {
          const selectedSchool = { ...school, gateEnabled, classEnabled };
          if (supervision) supervision.controller.updateSchool(selectedSchool);
          else if (typeof SchoolSupervision !== 'undefined') {
            supervision = { schoolId: school.id, controller: SchoolSupervision.mount({
              root: targetRoot, doc, school: selectedSchool, fetcher: window.fetch.bind(window),
              onAccessFailure(status) { ++generation; clearContext(status); },
            }) };
          } else {
            targetRoot.innerHTML = '<section class="state-panel" role="alert"><h2>No pudimos cargar Supervisión y reportes</h2><p>Vuelve a cargar la página para intentar nuevamente.</p></section>';
          }
        } else if (showGate && !gate) {
          targetRoot.replaceChildren();
          if (typeof SchoolGate === 'undefined') {
            targetRoot.innerHTML = '<section class="state-panel" role="alert"><h2>No pudimos cargar el módulo</h2><p>Vuelve a cargar la página para intentar nuevamente.</p></section>';
          } else {
            gate = {
              schoolId: school.id,
              role: state.role,
              controller: SchoolGate.mount({
                root: targetRoot,
                doc,
                schoolId: school.id,
                fetcher: window.fetch.bind(window),
                onAccessFailure(status) { ++generation; clearContext(status); },
                onChannelsUpdated: updateChannels,
              }),
            };
          }
        } else if (showClassroom && !classroom) {
          targetRoot.replaceChildren();
          if (typeof SchoolClassroom === 'undefined') {
            targetRoot.innerHTML = '<section class="state-panel" role="alert"><h2>No pudimos cargar el módulo</h2><p>Vuelve a cargar la página para intentar nuevamente.</p></section>';
          } else {
            classroom = {
              schoolId: school.id,
              role: state.role,
              controller: SchoolClassroom.mount({
                root: targetRoot,
                doc,
                schoolId: school.id,
                role: state.role,
                day: school.day,
                fetcher: window.fetch.bind(window),
                onAccessFailure(status) { ++generation; clearContext(status); },
                onChannelsUpdated: updateChannels,
              }),
            };
          }
        }
      } else if (showAdminHome) {
        element('page-title').textContent = 'Panel institucional';
        element('breadcrumb').textContent = 'Panel institucional';
        element('page-description').textContent = `Estado en vivo de Puerta y Aula en ${school.name}.`;
        if (!adminHome) {
          adminHome = {
            schoolId: school.id,
            controller: SchoolAdminHome.mount({
              root: element('view-content'),
              school: { ...school, gateEnabled, classEnabled },
              contexts,
              fetcher: window.fetch.bind(window),
              onAccessFailure(status) { ++generation; clearContext(status); },
              onNavigate(target) {
                if (target === 'gate') { attendanceSubView = 'gate'; navigate({ page: 'asistencia' }); }
                else if (target === 'classroom') { attendanceSubView = 'classroom'; navigate({ page: 'asistencia' }); }
                else if (target === 'supervision') { attendanceSubView = 'supervision'; navigate({ page: 'asistencia' }); }
                else if (target === 'students') { studentsSubView = 'directory'; navigate({ page: 'estudiantes' }); }
                else if (target === 'import') { studentsSubView = 'import'; navigate({ page: 'estudiantes' }); }
                else if (target === 'families') { studentsSubView = 'guardians'; navigate({ page: 'estudiantes' }); }
                else if (target === 'personal' || target === 'horarios') { navigate({ page: target }); }
              },
            }),
          };
        }
      } else if (!school || !contexts.length) {
        if (school && state.role === 'ADMIN') {
          element('view-content').innerHTML = '<section class="state-panel"><h2>Colegio listo para iniciar</h2><p>Sube el padrón de estudiantes para crear las secciones automáticamente.</p><div class="state-panel-actions"><button class="button primary" type="button" data-quick-import="roster">Importar padrón de estudiantes</button><button class="button secondary" type="button" data-page="horarios">Horarios y calendario</button></div></section>';
        } else {
          element('view-content').innerHTML = '<section class="state-panel"><h2>Sin contexto asignado</h2><p>No tienes asignaciones o vínculos vigentes para este perfil. Consulta con la institución.</p></section>';
        }
      } else if (state.page !== homes[state.role]) {
        element('view-content').innerHTML = `<section class="state-panel"><h2>${labels[state.page]}</h2><p>Este módulo todavía no está habilitado.</p><p>Tu contexto seleccionado: ${escape(current.label)}.</p><button class="button secondary" type="button" data-page="${homes[state.role]}">Volver al inicio</button></section>`;
      } else {
        element('view-content').innerHTML = `<section class="workboard" aria-labelledby="workboard-title"><div class="workboard-heading"><div><h2 id="workboard-title">Tu espacio de trabajo</h2><p>Asignaciones y vínculos vigentes de tu cuenta.</p></div></div><table class="workspace-table"><caption class="sr-only">Contextos autorizados. Esta lista no representa un estado de asistencia.</caption><thead><tr><th scope="col">${state.role === 'GUARDIAN' ? 'Estudiante' : 'Sección autorizada'}</th><th scope="col">Detalle</th><th scope="col">Asignación</th><th scope="col"><span class="sr-only">Seleccionar contexto</span></th></tr></thead><tbody>${contexts.map(item => `<tr class="context-row" ${item.id === state.contextId ? 'data-selected="true"' : ''}><td><strong>${escape(item.label)}</strong></td><td data-label="Detalle">${escape(item.detail)}</td><td data-label="Asignación">${item.tutor ? 'Tutor de sección' : roles[item.role]}</td><td class="row-action"><button class="button secondary" type="button" data-context="${item.id}" ${item.id === state.contextId ? 'disabled' : ''}>${item.id === state.contextId ? 'Seleccionado' : 'Seleccionar'}</button></td></tr>`).join('')}</tbody></table></section>`;
      }
    }
    async function refresh() {
      if (signingOut) return;
      const version = ++generation;
      window.clearTimeout(timer);
      if (!data) clearContext('loading');
      element('refresh').disabled = true;
      element('refresh').classList.add('is-spinning');
      const result = await api.load();
      if (version !== generation) return;
      element('refresh').disabled = false;
      element('refresh').classList.remove('is-spinning');
      if (result.state !== 'ready') { clearContext(result.state); return; }
      data = result.data;
      state = select(data, state, {}, schoolChannels);
      if (requestedSupervision && state.role === 'ADMIN') {
        state = select(data, state, { page: 'asistencia' }, schoolChannels);
        attendanceSubView = 'supervision';
      }
      requestedSupervision = false;
      render();
      timer = window.setTimeout(refresh,Math.max(0,Math.min(60000,Date.parse(data.expiresAt) - Date.now())));
    }
    function navigate(changes) {
      if (!data) return;
      state = select(data, state, changes, schoolChannels);
      if (state.role === 'ADMIN' && changes.page) {
        const group = adminGroups.find(entry => entry.pages.includes(state.page));
        if (group) expandedGroups.add(group.id);
      }
      render();
      closeMenu();
      window.scrollTo({ top: 0, left: 0, behavior: 'auto' });
      element('main').focus({ preventScroll: true });
    }
    element('school').addEventListener('change',event => navigate({ schoolId:event.target.value }));
    element('role').addEventListener('change',event => navigate({ role:event.target.value }));
    element('context').addEventListener('change',event => navigate({ contextId:event.target.value }));
    for (const id of ['navigation','view-content']) element(id).addEventListener('click',event => {
      const toggle = event.target.closest('[data-nav-group]');
      if (toggle && state.role === 'ADMIN' && adminGroups.some(group => group.id === toggle.dataset.navGroup)) {
        const open = toggle.getAttribute('aria-expanded') !== 'true';
        if (open) expandedGroups.add(toggle.dataset.navGroup); else expandedGroups.delete(toggle.dataset.navGroup);
        toggle.setAttribute('aria-expanded',String(open));
        const submenu = toggle.parentElement.querySelector('.nav-submenu');
        if (submenu) submenu.hidden = !open;
        return;
      }
      const quickImport = event.target.closest('[data-quick-import]');
      if (quickImport && state.role === 'ADMIN') {
        studentsSubView = 'import';
        navigate({ page: 'estudiantes' });
        return;
      }
      const tab = event.target.closest('[data-students-tab]');
      if (tab && state.role === 'ADMIN' && state.page === 'estudiantes') {
        const nextView =
          tab.dataset.studentsTab === 'roster'
            ? 'roster'
            : tab.dataset.studentsTab === 'credentials'
              ? 'credentials'
              : tab.dataset.studentsTab === 'guardians'
                ? 'guardians'
                : 'directory';
        if (nextView !== studentsSubView) {
          studentsSubView = nextView;
          render();
          window.scrollTo({ top: 0, left: 0, behavior: 'auto' });
        }
        return;
      }
      const attendanceTab = event.target.closest('[data-attendance-tab]');
      if (attendanceTab && state.role === 'ADMIN' && ['asistencia', 'puerta', 'aula', 'supervision', 'reportes'].includes(state.page)) {
        const nextView = attendanceTab.dataset.attendanceTab;
        if (!['gate', 'classroom', 'supervision'].includes(nextView)) return;
        if (nextView !== attendanceSubView) {
          attendanceSubView = nextView;
          state.page = 'asistencia';
          render();
          window.scrollTo({ top: 0, left: 0, behavior: 'auto' });
        }
        return;
      }
      const page = event.target.closest('[data-page]');
      const context = event.target.closest('[data-context]');
      if (page) navigate({ page:page.dataset.page });
      else if (context) navigate({ contextId:context.dataset.context });
    });
    element('retry').addEventListener('click',refresh);
    element('refresh').addEventListener('click',async () => {
      await refresh();
      if (calendar && calendar.controller.reload) await calendar.controller.reload();
      if (students && students.controller.reload) await students.controller.reload();
      if (roster && roster.controller.reload) await roster.controller.reload();
      if (imports && imports.controller.reload) await imports.controller.reload();
      if (credentials && credentials.controller.reload) await credentials.controller.reload();
      if (gate && gate.controller.reload) await gate.controller.reload();
      if (classroom && classroom.controller.reload) await classroom.controller.reload();
      if (supervision) await supervision.controller.reload();
      if (staff && staff.controller.reload) await staff.controller.reload();
      if (families && families.controller.reload) await families.controller.reload();
      if (portal && portal.controller.reload) await portal.controller.reload();
      if (adminHome && adminHome.controller.reload) await adminHome.controller.reload();
    });
    element('menu-toggle').addEventListener('click',() => {
      const open = doc.querySelector('.workspace').classList.toggle('menu-open');
      element('menu-toggle').setAttribute('aria-expanded',String(open));
      element('menu-toggle').setAttribute('aria-label',open ? 'Cerrar navegación' : 'Abrir navegación');
    });
    doc.addEventListener('keydown',event => { if (event.key === 'Escape' && !(event.target && event.target.closest && event.target.closest('dialog[open]'))) { closeMenu(); element('menu-toggle').focus(); } });
    doc.addEventListener('visibilitychange',() => { if (doc.visibilityState === 'visible') refresh(); });
    async function performLogout() {
      if (signingOut) return;
      signingOut = true; ++generation; clearContext('loading');
      const result = await api.logout();
      signingOut = false;
      if (result.state === 'expired') window.location.replace('/login');
      else { clearContext(result.state); element('state-description').textContent = 'No pudimos confirmar el cierre de sesión. Vuelve a intentar antes de dejar este equipo.'; element('account').hidden = false; element('account-name').textContent = ''; }
    }
    element('logout').addEventListener('click', performLogout);
    if (element('sidebar-logout')) element('sidebar-logout').addEventListener('click', performLogout);
    refresh();
    return { refresh };
  }
  return { createClient,navigation,select,init };
})();
if (typeof document !== 'undefined' && document) SchoolWorkspace.init(document);
