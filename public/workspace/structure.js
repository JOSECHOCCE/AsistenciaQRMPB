/* School structure has no browser-persisted identity or demonstration records. */
var SchoolStructure = (function () {
  'use strict';
  const kinds = ['LEVEL','GRADE','SHIFT','SECTION','ROOM','GATE_POINT'];
  const kindLabels = { LEVEL:'Niveles',GRADE:'Grados',SHIFT:'Turnos',SECTION:'Secciones',ROOM:'Salones',GATE_POINT:'Puntos de ingreso' };
  const statuses = { DRAFT:'Borrador',OPEN:'Abierto',ACTIVE:'En curso',INACTIVE:'Inactivo',CLOSED:'Cerrado' };
  const escape = value => String(value == null ? '' : value).replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
  const validObject = value => value && typeof value === 'object' && !Array.isArray(value);
  const versioned = value => validObject(value) && Number.isInteger(value.version) && value.version > 0;
  const named = value => versioned(value) && typeof value.id === 'string' && typeof value.name === 'string';
  const validYear = value => named(value) && typeof value.startDate === 'string' && typeof value.endDate === 'string' && Object.hasOwn(statuses,value.status);
  const validConfig = value => versioned(value) && typeof value.name === 'string' && typeof value.supportContact === 'string' && value.timezone === 'America/Lima';
  const validItem = value => named(value) && kinds.includes(value.kind) && (value.parentId === null || typeof value.parentId === 'string') &&
    (value.active === undefined || typeof value.active === 'boolean') && (value.academicYearId === undefined || typeof value.academicYearId === 'string') && (value.shiftId === undefined || typeof value.shiftId === 'string') &&
    (value.kind !== 'SECTION' || typeof value.academicYearId === 'string' && typeof value.shiftId === 'string');
  const validAssignment = value => versioned(value) && ['id','sectionId','roomId','shiftId','validFrom'].every(key => typeof value[key] === 'string') &&
    (value.validTo === null || typeof value.validTo === 'string') && (value.endedAt == null || typeof value.endedAt === 'string');
  function failure(state, extra) { return Object.assign(new Error(state), {state}, extra || {}); }
  function message(error) {
    const codes = {
      STRUCTURE_DUPLICATE:'Ya existe un registro con estos datos. Revisa el nombre, el código y el grupo del año.',
      ROOM_OCCUPIED:'El salón está ocupado en ese turno y esas fechas. Elige otro salón o ajusta la vigencia.',
      YEAR_CLOSED:'El año escolar está cerrado. Su historial se conserva y no admite este cambio.',
      VERSION_CONFLICT:'Otra persona modificó el registro. Cierra el formulario, actualiza y revisa la versión vigente.',
      IDEMPOTENCY_CONFLICT:'La clave de esta operación corresponde a otros datos. Actualiza antes de iniciar una nueva operación.',
      DATA_IN_USE:'El registro tiene historial. Desactivarlo conserva sus relaciones; no se elimina.',
      VALIDATION_ERROR:'Revisa los datos del formulario y sus relaciones antes de continuar.',
      INVALID_REQUEST:'Revisa los datos del formulario antes de continuar.',
    };
    if (error && codes[error.code]) return codes[error.code];
    if (error && error.ambiguous) return 'No pudimos confirmar el resultado. Reintenta la misma operación para recuperar su resultado sin duplicarla.';
    return {
      expired:'Tu sesión terminó. Vuelve a iniciar sesión para continuar.',
      forbidden:'No tienes permiso o falta completar la verificación adicional. Revisa tu acceso antes de continuar.',
      offline:'La conexión se interrumpió. Comprueba tu conexión y vuelve a intentar.',
      conflict:'Los datos entraron en conflicto. Actualiza y revisa el registro antes de intentar nuevamente.',
      invalid:'Revisa los datos y completa todos los campos obligatorios.',
      unavailable:'No pudimos cargar o confirmar los datos. Vuelve a intentar.',
    }[error && error.state] || 'No pudimos completar la operación. Vuelve a intentar.';
  }
  function createClient(fetcher, schoolId, keyFactory) {
    const uuid = keyFactory || (() => crypto.randomUUID());
    function url(path, query) {
      const params = new URLSearchParams({schoolId});
      Object.entries(query || {}).forEach(([key,value]) => { if (value != null && value !== '') params.set(key,String(value)); });
      return `/api/v1${path}?${params}`;
    }
    async function request(path, query, options, business) {
      let response;
      try { response = await fetcher(url(path,query),{method:'GET',credentials:'same-origin',cache:'no-store',headers:{Accept:'application/json'},...options}); }
      catch (error) { throw failure(error && error.name === 'AbortError' ? 'cancelled' : 'offline',{ambiguous:!!business}); }
      if (response.status === 401 || response.status === 403) throw failure(response.status === 401 ? 'expired' : 'forbidden');
      let body;
      try { body = await response.json(); } catch { throw failure('unavailable',{ambiguous:!!business && (response.ok || response.status >= 500)}); }
      if (!response.ok) {
        const state = response.status === 401 ? 'expired' : response.status === 403 ? 'forbidden' : response.status === 409 ? 'conflict' : response.status === 400 || response.status === 422 ? 'invalid' : 'unavailable';
        throw failure(state,{code:validObject(body.error) && typeof body.error.code === 'string' ? body.error.code : '',ambiguous:!!business && response.status >= 500});
      }
      if (!validObject(body)) throw failure('unavailable',{ambiguous:!!business});
      return body;
    }
    async function pages(path, query, validate, signal) {
      const items = [];
      const seen = new Set();
      let cursor;
      do {
        const page = await request(path,{...query,limit:100,cursor},{signal});
        if (!Array.isArray(page.items) || !page.items.every(validate) || (page.nextCursor !== null && typeof page.nextCursor !== 'string')) throw failure('unavailable');
        items.push(...page.items);
        cursor = page.nextCursor;
        if (cursor && seen.has(cursor)) throw failure('unavailable');
        seen.add(cursor);
      } while (cursor);
      return items;
    }
    return {
      async load(signal) {
        const [config,years,...lists] = await Promise.all([
          request('/school/config',{}, {signal}),
          pages('/academic-years',{},validYear,signal),
          ...kinds.map(kind => pages('/structure',{kind},item => validItem(item) && item.kind === kind,signal)),
        ]);
        if (!validConfig(config)) throw failure('unavailable');
        return {config,years,catalogs:Object.fromEntries(kinds.map((kind,index) => [kind,lists[index]]))};
      },
      assignments:(academicYearId,signal) => pages('/room-assignments',{academicYearId},validAssignment,signal),
      operation(method,path,body,query) {
        const encoded = JSON.stringify(body);
        const key = uuid();
        return { async run() {
          const result = await request(path,query,{method,headers:{Accept:'application/json','Content-Type':'application/json','Idempotency-Key':key},body:encoded},true);
          const valid = path.startsWith('/room-assignments') ? result.status === 'OK' : path.startsWith('/academic-years') ? validYear(result) : path === '/school/config' ? validConfig(result) : path.startsWith('/structure') ? validItem(result) : false;
          if (!valid) throw failure('unavailable',{ambiguous:true});
          return result;
        } };
      },
    };
  }
  function currentAssignment(items, sectionId, day) {
    return items.filter(item => item.sectionId === sectionId && !item.endedAt && item.validFrom <= day && (!item.validTo || item.validTo >= day))
      .sort((a,b) => b.validFrom.localeCompare(a.validFrom))[0];
  }
  function mount(options) {
    const {root,doc,schoolId} = options;
    let day = options.day;
    const api = createClient(options.fetcher || window.fetch.bind(window),schoolId);
    const node = id => root.querySelector(`#${id}`);
    let data;
    let yearId = '';
    let assignments = [];
    let generation = 0;
    let disposed = false;
    let reads;
    let editor;
    let restoreFocus;
    let busy = false;
    let pending;
    const active = item => item.active !== false;
    const button = (action,label,id,style = 'secondary',disabled = false) => `<button type="button" class="button ${style}" data-action="${action}"${id ? ` data-id="${escape(id)}"` : ''}${disabled ? ' disabled' : ''}>${label}</button>`;
    function find(id) { return Object.values(data.catalogs).flat().find(item => item.id === id); }
    function name(id) { const item = find(id); return item ? item.name : 'Registro no disponible'; }
    function year() { return data && data.years.find(item => item.id === yearId); }
    function sections() { return data.catalogs.SECTION.filter(item => item.academicYearId === yearId); }
    function notice(text, status = 'error',recover = false) {
      node('st-notice').hidden = false;
      node('st-notice').setAttribute('role',status === 'error' ? 'alert' : 'status');
      node('st-notice').innerHTML = `<p>${escape(text)}</p>${recover ? button('recover','Reintentar la misma operación') : ''}`;
    }
    function report(error) {
      notice(message(error),'error',!!pending);
      if (['expired','forbidden'].includes(error.state)) {
        data = undefined; assignments = [];
        closeDialog();
        node('st-table').innerHTML = '';
        node('st-controls').hidden = true;
        node('st-notice').innerHTML += '<a class="button primary" href="/login">Ir a inicio de sesión</a>';
        if (options.onAccessFailure) options.onAccessFailure(error.state);
      }
    }
    root.innerHTML = `<div class="school-structure"><div id="st-notice" class="structure-notice" role="status" hidden></div>
      <div id="st-controls"><section class="structure-year" aria-label="Contexto del año escolar"><div><label for="st-year">Año escolar</label><select id="st-year" disabled><option value="">Cargando años…</option></select><p id="st-year-description">Las fechas y horarios se configuran para cada institución.</p></div><div class="structure-actions">${button('catalogs','Administrar catálogos',null,'text-button')}${button('create-section','Crear sección',null,'primary',true)}</div></section>
      <section class="structure-sections" aria-labelledby="st-title"><div class="structure-section-heading"><div><h2 id="st-title">Secciones del año</h2><p>El grupo conserva su identidad aunque cambie de salón.</p></div><div class="structure-filters"><label>Nivel<select id="st-level" disabled><option value="">Todos los niveles</option></select></label><label>Grado<select id="st-grade" disabled><option value="">Todos los grados</option></select></label></div></div><div id="st-table" class="structure-table-wrap" aria-busy="true"><p class="structure-empty">Cargando estructura escolar…</p></div></section>
      <section class="structure-explanation"><h2>Una sección, distintos espacios</h2><p>El salón es una asignación física, no el nombre del grupo. Puede utilizarse en otro turno si sus fechas no se cruzan.</p></section></div>
      <dialog id="st-dialog" class="structure-dialog" aria-labelledby="st-dialog-title"></dialog></div>`;
    const dialog = node('st-dialog');
    function renderTable() {
      if (!data || disposed) return;
      const levelId = node('st-level').value;
      const gradeId = node('st-grade').value;
      const selected = sections().filter(item => {
        const grade = find(item.parentId);
        return (!gradeId || item.parentId === gradeId) && (!levelId || grade && grade.parentId === levelId);
      });
      node('st-table').setAttribute('aria-busy','false');
      if (!selected.length) {
        node('st-table').innerHTML = `<div class="structure-empty"><h3>${sections().length ? 'No hay secciones para estos filtros' : 'Aún no hay secciones'}</h3><p>${year() ? 'Organiza tus catálogos y luego crea una sección para este año.' : 'Crea un año escolar desde Administrar catálogos para comenzar.'}</p></div>`;
        return;
      }
      node('st-table').innerHTML = `<table class="structure-table"><caption class="sr-only">Secciones anuales y asignaciones de salón vigentes al ${escape(day)}. Las asignaciones anteriores se conservan en el historial.</caption><thead><tr><th scope="col">Sección</th><th scope="col">Nivel y grado</th><th scope="col">Turno</th><th scope="col">Salón asignado</th><th scope="col">Vigencia</th><th scope="col"><span class="sr-only">Acciones</span></th></tr></thead><tbody>${selected.map(item => {
        const grade = find(item.parentId);
        const room = currentAssignment(assignments,item.id,day);
        return `<tr><td><strong>${escape(item.name)}</strong><small>${active(item) ? 'Grupo académico' : 'Inactiva · historial conservado'}</small></td><td>${escape(grade ? name(grade.parentId) : 'Nivel no disponible')}<small>${escape(grade ? grade.name : 'Grado no disponible')}</small></td><td>${escape(name(item.shiftId))}</td><td>${room ? escape(name(room.roomId)) : 'Sin salón vigente'}</td><td>${room ? `${escape(room.validFrom)}<small>${room.validTo ? `Hasta ${escape(room.validTo)}` : 'Sin fecha de fin'}</small>` : 'Sin asignación'}</td><td class="structure-row-actions">${button('room','Ver asignación',item.id,'text-button')}${button('edit-section','Editar',item.id,'text-button')}${button('deactivate',active(item) ? 'Desactivar' : 'Reactivar',item.id,'text-button',year().status === 'CLOSED')}</td></tr>`;
      }).join('')}</tbody></table>`;
    }
    function optionsFor(items,selected,empty = 'Selecciona una opción') {
      return `<option value="">${empty}</option>${items.map(item => `<option value="${escape(item.id)}"${item.id === selected ? ' selected' : ''}>${escape(item.name)}${active(item) ? '' : ' · Inactivo'}</option>`).join('')}`;
    }
    function renderData() {
      node('st-year').innerHTML = optionsFor(data.years,yearId,'Sin años escolares');
      node('st-year').value = yearId;
      node('st-year').disabled = !data.years.length;
      node('st-year-description').textContent = year() ? `${statuses[year().status]} · ${year().startDate} al ${year().endDate} · Las fechas y horarios son configurables.` : 'Crea un año escolar para organizar las secciones.';
      node('st-level').innerHTML = optionsFor(data.catalogs.LEVEL,'','Todos los niveles');
      node('st-grade').innerHTML = optionsFor(data.catalogs.GRADE,'','Todos los grados');
      node('st-level').disabled = false; node('st-grade').disabled = false;
      const create = root.querySelector('[data-action="create-section"]');
      if (create) create.disabled = !year() || year().status === 'CLOSED';
      renderTable();
    }
    async function reload() {
      const version = ++generation;
      if (reads) reads.abort();
      reads = new AbortController();
      try {
        const loaded = await api.load(reads.signal);
        if (disposed || version !== generation) return;
        const selected = loaded.years.find(item => item.id === yearId) || loaded.years.find(item => ['OPEN','ACTIVE'].includes(item.status)) || loaded.years[0];
        const rooms = selected ? await api.assignments(selected.id,reads.signal) : [];
        if (disposed || version !== generation) return;
        data = loaded; yearId = selected ? selected.id : ''; assignments = rooms;
        renderData();
      } catch (error) {
        if (disposed || version !== generation || error.state === 'cancelled') return;
        data = undefined; assignments = [];
        node('st-table').innerHTML = '';
        node('st-table').setAttribute('aria-busy','false');
        report(error);
        if (!['expired','forbidden'].includes(error.state)) node('st-notice').innerHTML += button('reload','Volver a intentar');
      }
    }
    function field(name,label,value = '',type = 'text',extra = '') {
      return `<label for="st-field-${name}">${label}<input id="st-field-${name}" name="${name}" type="${type}" value="${escape(value)}" ${extra}></label>`;
    }
    function selectField(key,label,items,selected,extra = '') {
      return `<label for="st-field-${key}">${label}<select id="st-field-${key}" name="${key}" ${extra}>${optionsFor(items,selected)}</select></label>`;
    }
    function value(key) { const input = node(`st-field-${key}`); return input ? input.value.trim() : ''; }
    function closeDialog() {
      if (busy) return;
      dialog.close();editor = undefined;
      if (restoreFocus && restoreFocus.focus) restoreFocus.focus();
    }
    function dialogBody(title,description,content,actions = '') {
      dialog.innerHTML = `<div class="structure-dialog-top"><div><h2 id="st-dialog-title">${escape(title)}</h2><p>${escape(description)}</p></div>${button('close-dialog','Cerrar',null,'quiet')}</div>${content}${actions}`;
    }
    function showDialog() {
      if (!dialog.open) { restoreFocus = doc.activeElement; dialog.showModal(); }
      const first = dialog.querySelector('input,select,button');
      if (first) first.focus();
    }
    function catalogs() {
      if (!data || busy) return;
      editor = undefined;
      const group = (kind,title,items) => `<section class="structure-catalog-group"><div><h3>${title}</h3>${button(`new-${kind}`,'Agregar',null,'text-button')}</div><ul>${items.map(item => `<li><span><strong>${escape(item.name)}</strong><small>${kind === 'year' ? `${escape(item.startDate)} al ${escape(item.endDate)} · ${statuses[item.status]}` : `${item.parentId ? `${escape(name(item.parentId))} · ` : ''}${active(item) ? 'Activo' : 'Inactivo · historial conservado'}`}</small></span><div>${button(kind === 'year' ? 'edit-year' : 'edit-catalog','Editar',item.id,'text-button',kind === 'year' && item.status === 'CLOSED')}${kind === 'year' ? '' : button('deactivate',active(item) ? 'Desactivar' : 'Reactivar',item.id,'text-button')}</div></li>`).join('') || '<li>Sin registros</li>'}</ul></section>`;
      dialogBody('Catálogos escolares','Datos que se usan para organizar el año escolar.',`<div class="structure-catalogs"><section class="structure-catalog-group"><div><h3>Institución</h3>${button('config','Editar',null,'text-button')}</div><p>${escape(data.config.name)}</p><small>Zona horaria: ${escape(data.config.timezone)}</small></section>${group('year','Años escolares',data.years)}${kinds.filter(kind => kind !== 'SECTION').map(kind => group(kind,kindLabels[kind],data.catalogs[kind])).join('')}</div><p class="structure-dialog-note">Desactivar un elemento conserva sus relaciones y su historial. Los turnos son configurables; sus horarios se gestionan en la capacidad de jornada.</p>`);
      showDialog();
    }
    function history(sectionId) {
      const rows = assignments.filter(item => item.sectionId === sectionId).sort((a,b) => b.validFrom.localeCompare(a.validFrom));
      return `<section class="structure-history"><h3>Historial de salones</h3>${rows.length ? `<ul>${rows.map(item => `<li><div><strong>${escape(name(item.roomId))}</strong><small>${escape(name(item.shiftId))} · Desde ${escape(item.validFrom)}${item.validTo ? ` hasta ${escape(item.validTo)}` : ' · Sin fecha de fin'} · ${item.endedAt ? 'Finalizada' : item.validFrom > day ? 'Programada' : item.validTo && item.validTo < day ? 'Vigencia terminada' : 'Vigente'}</small></div>${!item.endedAt && year().status !== 'CLOSED' ? button('end-assignment','Finalizar',item.id,'text-button') : ''}</li>`).join('')}</ul>` : '<p>Esta sección aún no tiene asignaciones.</p>'}</section>`;
    }
    function openEditor(type,id) {
      if (!data || busy) return;
      if (pending) { notice('Hay una operación sin confirmar. Recupera primero su resultado.','error',true);return; }
      if (type === 'catalogs') { catalogs();return; }
      const item = id && (find(id) || data.years.find(entry => entry.id === id) || assignments.find(entry => entry.id === id));
      const changingSection = ['create-section','edit-section','room','end-assignment'].includes(type) || type === 'deactivate' && item && item.kind === 'SECTION';
      if (changingSection && (!year() || year().status === 'CLOSED')) { report(failure('conflict',{code:'YEAR_CLOSED'}));return; }
      editor = {type,item};
      let title = '';
      let description = 'Revisa los datos antes de confirmar. Los cambios se guardan en el servidor.';
      let fields = '';
      let note = '';
      const reason = () => field('reason','Motivo del cambio','', 'text','required minlength="10" maxlength="1000" aria-describedby="st-field-error"');
      if (type === 'create-section' || type === 'edit-section') {
        title = item ? 'Editar sección' : 'Crear sección';
        description = 'Define primero el grupo académico. El salón se asigna por separado.';
        if (item) fields = field('name','Sección',item.name,'text','required maxlength="100"') + reason();
        else fields = `<p class="structure-wide">Año escolar: <strong>${escape(year().name)}</strong></p>` + selectField('levelId','Nivel',data.catalogs.LEVEL.filter(active),'','required') + selectField('gradeId','Grado',data.catalogs.GRADE.filter(active),'','required') + field('name','Sección','','text','required maxlength="100"') + selectField('shiftId','Turno',data.catalogs.SHIFT.filter(active),'','required');
        note = 'La identidad de la sección pertenece al año escolar. Editar su nombre conserva sus relaciones.';
      } else if (type === 'room') {
        title = 'Asignación de salón';
        fields = `<p class="structure-wide">Sección: <strong>${escape(item.name)}</strong></p>` + selectField('roomId','Salón',data.catalogs.ROOM.filter(active),'','required') + selectField('shiftId','Turno',data.catalogs.SHIFT.filter(entry => active(entry) && entry.id === item.shiftId),item.shiftId,'required') + field('validFrom','Desde',day,'date','required') + field('validTo','Hasta (opcional)','','date');
        note = 'La disponibilidad depende del turno y de las fechas. Cambiar de salón no cambia la sección. Finaliza una asignación anterior si las vigencias se cruzan.';
      } else if (type === 'end-assignment') {
        title = 'Finalizar asignación';
        fields = `<p class="structure-wide">${escape(name(item.roomId))} · ${escape(name(item.sectionId))}</p>` + reason();
        note = 'La finalización se registra con el reloj del servidor y conserva el historial.';
      } else if (type === 'deactivate') {
        title = active(item) ? 'Desactivar registro' : 'Reactivar registro';
        fields = `<p class="structure-wide"><strong>${escape(item.name)}</strong></p>` + reason();
        note = 'Sus relaciones y su historial se conservan. La desactivación no elimina registros.';
      } else if (type === 'config') {
        title = 'Configuración institucional';
        fields = field('name','Nombre de la institución',data.config.name,'text','required maxlength="150"') + field('supportContact','Contacto de soporte',data.config.supportContact,'text','maxlength="250"') + reason();
        note = 'Zona horaria: America/Lima. Esta escritura requiere verificación adicional (MFA).';
      } else if (type === 'new-year' || type === 'edit-year') {
        title = item ? 'Editar año escolar' : 'Crear año escolar';
        if (item && item.status === 'CLOSED') {report(failure('conflict',{code:'YEAR_CLOSED'}));return;}
        fields = field('name','Nombre',item ? item.name : '','text','required maxlength="50"') + field('startDate','Fecha de inicio',item ? item.startDate : '','date','required') + field('endDate','Fecha de fin',item ? item.endDate : '','date','required');
        if (item) fields += `<label for="st-field-status">Estado<select id="st-field-status" name="status">${['DRAFT','OPEN','INACTIVE'].map(status => `<option value="${status}"${(item.status === 'ACTIVE' ? 'OPEN' : item.status) === status ? ' selected' : ''}>${statuses[status]}</option>`).join('')}</select></label>` + reason();
        note = 'El cierre del año escolar se realiza en el proceso de promoción; no se ejecuta desde este formulario.';
      } else {
        const kind = item ? item.kind : type.replace('new-','');
        if (!kinds.includes(kind) || kind === 'SECTION') return;
        editor.kind = kind;
        title = `${item ? 'Editar' : 'Agregar'} · ${kindLabels[kind]}`;
        fields = field('name','Nombre',item ? item.name : '','text','required maxlength="100"');
        if (item) fields += reason();
        else {
          fields += field('code','Código (opcional)','','text','maxlength="50"');
          if (['GRADE','SHIFT'].includes(kind)) fields += selectField('levelId','Nivel',data.catalogs.LEVEL.filter(active),'','required');
        }
        note = 'Los registros se desactivan sin eliminar sus relaciones ni su historial.';
      }
      dialogBody(title,description,`<form id="st-form"><div class="structure-form-grid">${fields}</div><p id="st-field-error" class="field-error" role="alert" tabindex="-1"></p><p class="structure-dialog-note">${note}</p>${type === 'room' ? history(item.id) : ''}<div class="structure-dialog-actions">${button('close-dialog','Cancelar',null,'secondary')}<button class="button primary" type="submit">Revisar datos</button></div></form>`);
      node('st-form').addEventListener('submit',review);
      showDialog();
    }
    function markInvalid(key,text) {
      const input = node(`st-field-${key}`);
      if (input) {input.setAttribute('aria-invalid','true');input.setAttribute('aria-describedby','st-field-error');input.focus();}
      node('st-field-error').textContent = text;
    }
    function review(event) {
      event.preventDefault();
      if (!data) {notice('Actualiza los datos del servidor antes de revisar este cambio.');return;}
      if (!editor || busy || !node('st-form').checkValidity()) {if (node('st-form')) node('st-form').reportValidity();return;}
      const {type,item} = editor;
      let method = 'POST';
      let path = '/structure';
      let query;
      let body;
      const isPatch = item && type !== 'room';
      if (isPatch && value('reason').length < 10) {markInvalid('reason','Escribe un motivo de al menos 10 caracteres.');return;}
      const version = isPatch ? {expectedVersion:item.version,reason:value('reason')} : {};
      if (type === 'create-section') {
        if (!value('name') || !value('gradeId') || !value('shiftId')) {markInvalid('name','Completa la sección, el grado y el turno.');return;}
        body = {kind:'SECTION',name:value('name'),academicYearId:yearId,gradeId:value('gradeId'),shiftId:value('shiftId')};
      } else if (type === 'edit-section' || type === 'edit-catalog' || type === 'deactivate') {
        method = 'PATCH'; path += `/${encodeURIComponent(item.id)}`; query = {kind:item.kind};
        body = {...version,...(type === 'deactivate' ? {active:!active(item)} : {name:value('name')})};
      } else if (type === 'room') {
        path = '/room-assignments';
        if (!value('roomId') || !value('shiftId') || !value('validFrom')) {markInvalid('roomId','Completa el salón, el turno y la fecha de inicio.');return;}
        body = {sectionId:item.id,roomId:value('roomId'),shiftId:value('shiftId'),validFrom:value('validFrom'),validTo:value('validTo') || null};
        if (body.validTo && body.validFrom > body.validTo) {markInvalid('validTo','La fecha de fin no puede ser anterior al inicio.');return;}
      } else if (type === 'end-assignment') {
        path = `/room-assignments/${encodeURIComponent(item.id)}/end`;body = version;
      } else if (type === 'config') {
        method = 'PATCH';path = '/school/config';
        if (value('reason').length < 10) {markInvalid('reason','Escribe un motivo de al menos 10 caracteres.');return;}
        body = {name:value('name'),supportContact:value('supportContact'),expectedVersion:data.config.version,reason:value('reason')};
      } else if (type === 'new-year' || type === 'edit-year') {
        path = '/academic-years';
        body = {name:value('name'),startDate:value('startDate'),endDate:value('endDate')};
        if (!body.startDate || body.startDate >= body.endDate) {markInvalid('endDate','La fecha de fin debe ser posterior al inicio.');return;}
        if (item) {method = 'PATCH';path += `/${encodeURIComponent(item.id)}`;body = {...body,...version,status:value('status')};}
      } else {
        body = {kind:editor.kind,name:value('name')};
        if (value('code')) body.code = value('code');
        if (['GRADE','SHIFT'].includes(editor.kind)) {
          if (!value('levelId')) {markInvalid('levelId','Selecciona un nivel activo.');return;}
          body.levelId = value('levelId');
        }
      }
      if ('name' in body && !body.name) {markInvalid('name','El nombre es obligatorio.');return;}
      editor.draft = Object.fromEntries(['name','reason','code','supportContact','levelId','gradeId','shiftId','roomId','validFrom','validTo','startDate','endDate','status'].map(key => [key,value(key)]));
      const summaryLabels = {name:'Nombre',code:'Código',academicYearId:'Año escolar',gradeId:'Grado',levelId:'Nivel',shiftId:'Turno',sectionId:'Sección',roomId:'Salón',validFrom:'Desde',validTo:'Hasta',startDate:'Inicio',endDate:'Fin',status:'Estado',supportContact:'Contacto de soporte',reason:'Motivo',active:'Estado'};
      const summary = Object.entries(body).filter(([key]) => summaryLabels[key]).map(([key,entry]) => {
        const display = key === 'academicYearId' ? year().name : ['gradeId','levelId','shiftId','sectionId','roomId'].includes(key) ? name(entry) : key === 'active' ? entry ? 'Activo' : 'Inactivo · historial conservado' : key === 'status' ? statuses[entry] : entry == null ? 'Sin fecha de fin' : entry;
        return `<div><dt>${summaryLabels[key]}</dt><dd>${escape(display)}</dd></div>`;
      }).join('');
      editor.review = {method,path,body,query};
      dialogBody('Confirmar cambios','Comprueba estos datos. El éxito se mostrará después de que el servidor confirme el guardado.',`<dl class="structure-review">${summary}</dl><div id="st-write-error" role="alert" tabindex="-1"></div><div class="structure-dialog-actions">${button('back-editor','Volver a editar',item && item.id)}${button('commit','Confirmar y guardar',null,'primary')}</div>`);
      showDialog();
    }
    async function commit() {
      if (busy || disposed || !pending && (!editor || !editor.review)) return;
      if (!pending && !data) {notice('Actualiza los datos del servidor antes de confirmar este cambio.');return;}
      if (!pending) {
        const {method,path,body,query} = editor.review;
        pending = {operation:api.operation(method,path,body,query)};
      }
      busy = true;
      dialog.setAttribute('aria-busy','true');
      dialog.querySelectorAll('button').forEach(item => {item.disabled = true;});
      try {
        await pending.operation.run();
        if (disposed) return;
        pending = undefined;busy = false;
        closeDialog();
        notice('Los cambios se guardaron. El historial se conserva.','success');
        await reload();
      } catch (error) {
        if (disposed) return;
        if (!error.ambiguous) pending = undefined;
        busy = false;
        dialog.querySelectorAll('button').forEach(item => {item.disabled = false;});
        if (['expired','forbidden'].includes(error.state)) {pending = undefined;report(error);return;}
        const errorNode = node('st-write-error');
        if (dialog.open && errorNode) {
          errorNode.innerHTML = `<p>${escape(message(error))}</p>${pending ? button('recover','Reintentar la misma operación',null,'primary') : button('close-reload','Cerrar y actualizar')}`;
          errorNode.focus();
          if (pending) {
            dialog.querySelectorAll('[data-action="commit"],[data-action="back-editor"]').forEach(item => {item.disabled = true;});
          } else {
            // A known rejected request must be reviewed against current server state.
            editor = undefined;
            dialog.querySelectorAll('[data-action="commit"],[data-action="back-editor"]').forEach(item => {item.disabled = true;});
          }
        }
        report(error);
      } finally {busy = false;if (!disposed) dialog.setAttribute('aria-busy','false');}
    }
    async function click(event) {
      const target = event.target.closest('[data-action]');
      if (!target || target.disabled || disposed) return;
      const {action,id} = target.dataset;
      if (action === 'close-dialog') {closeDialog();return;}
      if (action === 'close-reload') {closeDialog();await reload();return;}
      if (action === 'reload') {node('st-notice').hidden = true;await reload();return;}
      if (action === 'commit' || action === 'recover') {await commit();return;}
      if (action === 'back-editor' && editor) {
        const original = editor;
        openEditor(original.type,original.item && original.item.id);
        Object.entries(original.draft || {}).forEach(([key,entry]) => {const input = node(`st-field-${key}`);if (input) input.value = entry;});
        return;
      }
      openEditor(action,id);
    }
    async function change(event) {
      if (!data || disposed) return;
      if (event.target.id === 'st-year') {
        const selected = data.years.find(item => item.id === event.target.value);
        if (!selected) return;
        closeDialog();yearId = selected.id;
        const version = ++generation;
        if (reads) reads.abort();reads = new AbortController();
        node('st-table').innerHTML = '<p class="structure-empty">Cargando asignaciones…</p>';
        try {
          const loaded = await api.assignments(yearId,reads.signal);
          if (disposed || version !== generation) return;
          assignments = loaded;renderData();
        } catch (error) {if (!disposed && version === generation) {node('st-table').innerHTML = '';report(error);}}
      } else if (event.target.id === 'st-level') {
        node('st-grade').innerHTML = optionsFor(data.catalogs.GRADE.filter(item => !event.target.value || item.parentId === event.target.value),'','Todos los grados');node('st-grade').value = '';renderTable();
      } else if (event.target.id === 'st-grade') renderTable();
      else if (event.target.id === 'st-field-levelId' && editor && editor.type === 'create-section') {
        const level = event.target.value;
        node('st-field-gradeId').innerHTML = optionsFor(data.catalogs.GRADE.filter(item => active(item) && item.parentId === level));
        node('st-field-shiftId').innerHTML = optionsFor(data.catalogs.SHIFT.filter(item => active(item) && item.parentId === level));
      }
    }
    function cancel(event) {if (busy) event.preventDefault();else closeDialog();}
    root.addEventListener('click',click);
    root.addEventListener('change',change);
    dialog.addEventListener('cancel',cancel);
    const ready = reload();
    return {ready,reload,updateContext(nextDay) {if (typeof nextDay === 'string' && nextDay !== day) {day = nextDay;renderTable();}},dispose() {
      disposed = true;++generation;if (reads) reads.abort();
      root.removeEventListener('click',click);root.removeEventListener('change',change);dialog.removeEventListener('cancel',cancel);
      if (dialog.open) dialog.close();
      data = undefined;assignments = [];editor = undefined;pending = undefined;
    }};
  }
  return {createClient,mount,currentAssignment,message,escape};
})();
