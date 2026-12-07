/* Student records are read and committed through the authenticated school API. */
var SchoolStudents = (function () {
  'use strict';
  const escape = value => String(value == null ? '' : value).replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
  const object = value => value && typeof value === 'object' && !Array.isArray(value);
  const uuid = value => typeof value === 'string' && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(value);
  const student = (value,schoolId) => object(value) && uuid(value.id) && (!value.schoolId || value.schoolId === schoolId) &&
    ['code','givenNames','familyNames'].every(key => typeof value[key] === 'string' && value[key].length > 0) &&
    typeof value.active === 'boolean' && Number.isInteger(value.version) && value.version >= 1 &&
    ['documentType','documentNumber'].every(key => value[key] === null || typeof value[key] === 'string');
  const failure = (state,extra) => Object.assign(new Error(state),{state},extra || {});
  const fullName = item => `${item.givenNames} ${item.familyNames}`.trim();
  function message(error) {
    if (error.ambiguous) return 'No pudimos confirmar el resultado. Reintenta la misma operación para recuperar su resultado sin duplicarla.';
    const codes = {DUPLICATE_CODE:'Este código ya está registrado.',STUDENT_CODE_CONFLICT:'Este código ya está registrado.',VERSION_CONFLICT:'Este registro cambió desde que lo abriste. Actualiza la información antes de continuar.',IDEMPOTENCY_CONFLICT:'La clave de esta operación corresponde a otros datos. Actualiza y revisa la información.',PHOTO_INVALID:'El archivo fue rechazado. Elige una imagen JPG, PNG o WebP de hasta 2 MB.'};
    return codes[error.code] || {expired:'Tu sesión terminó. Vuelve a iniciar sesión.',forbidden:'No tienes acceso a esta información.',offline:'No hay conexión. Revisa tu conexión y vuelve a intentarlo.',conflict:'Este registro cambió o sus datos ya están registrados. Actualiza la información antes de continuar.',invalid:'Revisa los datos o el archivo seleccionado antes de continuar.',unavailable:'No pudimos cargar o confirmar la información. Vuelve a intentar.'}[error.state] || 'No pudimos completar la operación.';
  }
  function createClient(fetcher,schoolId,keyFactory) {
    const key = keyFactory || (() => crypto.randomUUID());
    const base = '/api/v1/students';
    async function request(path,options,writing,filters) {
      const query = new URLSearchParams({schoolId});
      if (filters) for (const name of ['q','dni','shift','status','cursor','limit']) if (filters[name]) query.set(name,filters[name]);
      let response;
      try { response = await fetcher(`${base}${path}?${query}`,{method:'GET',credentials:'same-origin',cache:'no-store',headers:{Accept:'application/json'},...options}); }
      catch (error) { throw failure(error && error.name === 'AbortError' ? 'cancelled' : 'offline',{ambiguous:!!writing}); }
      if ([401,403].includes(response.status)) throw failure(response.status === 401 ? 'expired' : 'forbidden');
      let body;
      try { body = await response.json(); } catch { throw failure('unavailable',{ambiguous:!!writing && (response.ok || response.status >= 500)}); }
      if (!response.ok) throw failure(response.status === 409 ? 'conflict' : [400,413,415,422].includes(response.status) ? 'invalid' : 'unavailable',{code:object(body) && object(body.error) ? body.error.code : '',ambiguous:!!writing && response.status >= 500});
      return body;
    }
    function validPhoto(value,id,acknowledgement=false) {
      if (!object(value) || !uuid(value.photoId) || typeof value.url !== 'string' || !Number.isFinite(Date.parse(value.expiresAt)) || !acknowledgement && Date.parse(value.expiresAt) <= Date.now()) return false;
      try {
        const origin = typeof window !== 'undefined' && window.location ? window.location.origin : 'https://school.test';
        const url = new URL(value.url,origin);
        return url.origin === origin && !url.username && !url.password && !url.hash &&
          url.pathname === `${base}/${id}/photo/content` && url.searchParams.get('schoolId') === schoolId && url.searchParams.get('photoId') === value.photoId &&
          url.searchParams.get('expires') === String(Date.parse(value.expiresAt)) && [...url.searchParams.keys()].length === 3;
      } catch { return false; }
    }
    function operation(path,method,input,validate,multipart) {
      const body = multipart ? input : JSON.stringify(input), idempotencyKey = key();
      const headers = {Accept:'application/json','Idempotency-Key':idempotencyKey};
      if (!multipart) headers['Content-Type'] = 'application/json';
      return {async run() {
        const result = await request(path,{method,headers,body},true);
        if (!validate(result)) throw failure('unavailable',{ambiguous:true});
        return result;
      }};
    }
    return {
      async load(filters = {},signal) {
        const body = await request('',{signal},false,{...filters,limit:'50'});
        if (!object(body) || !Array.isArray(body.items) || !body.items.every(item => student(item,schoolId) && typeof item.photoAvailable === 'boolean') || !(body.nextCursor === null || typeof body.nextCursor === 'string')) throw failure('unavailable');
        return body;
      },
      create(input) {
        const expected = JSON.parse(JSON.stringify(input));
        return operation('','POST',expected,result => student(result,schoolId) && result.code === expected.code && result.givenNames === expected.givenNames && result.familyNames === expected.familyNames);
      },
      update(id,input) {
        const expected = JSON.parse(JSON.stringify(input));
        return operation(`/${id}`,'PATCH',expected,result => student(result,schoolId) && result.id === id && result.version === expected.expectedVersion + 1 && result.givenNames === expected.givenNames && result.familyNames === expected.familyNames);
      },
      deactivate(id,input) { return operation(`/${id}/deactivate`,'POST',input,result => object(result) && result.status === 'OK'); },
      upload(id,file) {
        const form = new FormData();form.append('file',file);
        return operation(`/${id}/photos`,'POST',form,result => validPhoto(result,id,true),true);
      },
      async photo(id,signal) {
        const result = await request(`/${id}/photo`,{signal},false);
        if (!validPhoto(result,id)) throw failure('unavailable');
        return result;
      },
    };
  }
  const icon = name => `<svg class="icon${name === 'chevron' ? ' row-arrow' : ''}" viewBox="0 0 24 24" aria-hidden="true">${{person:'<circle cx="12" cy="8" r="4"/><path d="M4.5 21a7.5 7.5 0 0 1 15 0"/>',users:'<circle cx="10" cy="7.5" r="3.5"/><path d="M4 21v-2a4 4 0 0 1 4-4h4a4 4 0 0 1 4 4v2M20 21v-2a4 4 0 0 0-3-3.87"/>',search:'<circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/>',plus:'<path d="M12 5v14M5 12h14"/>',chevron:'<path d="m9 18 6-6-6-6"/>',edit:'<path d="m15 5 4 4M4 20l4-.8L19 8a2.8 2.8 0 0 0-4-4L4 15z"/>',camera:'<path d="M14.5 4h-5L7.8 6.5H5A2 2 0 0 0 3 8.5v9A2 2 0 0 0 5 19.5h14a2 2 0 0 0 2-2v-9a2 2 0 0 0-2-2h-2.8z"/><circle cx="12" cy="13" r="3"/>',close:'<path d="m18 6-12 12M6 6l12 12"/>',alert:'<circle cx="12" cy="12" r="9"/><path d="M12 8v5M12 16.5h.01"/>',lock:'<rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V7a4 4 0 1 1 8 0v3M12 14v3"/>'}[name] || ''}</svg>`;
  function mount(options) {
    const {root,doc,schoolId} = options, api = createClient(options.fetcher || window.fetch.bind(window),schoolId);
    const node = id => root.querySelector(`#${id}`);
    let items = [], selectedId = null, nextCursor = null, draft = null, pending = null, opener = null;
    let disposed = false, blocked = false, busy = false, generation = 0, photoGeneration = 0, reads, photoRead, searchTimer, photoTimer, temporaryPhoto = '', currentPhoto;
    const button = (action,label,style='secondary') => `<button class="button button-${style}" type="button" data-action="${action}">${label}</button>`;
    root.innerHTML = `<div class="school-students"><div class="students-actions">${button('add',`${icon('plus')}Agregar estudiante`,'primary')}</div><div id="notice" class="students-notice" role="status" hidden></div>
      <section class="directory" aria-labelledby="directoryTitle"><div class="directory-main"><div class="directory-heading"><div><h2 id="directoryTitle">Listado de estudiantes</h2><p>Busca por nombre, código o DNI y filtra por turno.</p></div><span class="count" id="studentCount" aria-live="polite"></span></div>
      <form id="studentFilters" class="filters" role="search"><label class="search-field" for="studentSearch">${icon('search')}<span class="sr-only">Buscar estudiante por nombre o código</span><input id="studentSearch" type="search" placeholder="Buscar por nombre o código" autocomplete="off" maxlength="100"></label><label class="search-field" for="dniSearch">${icon('search')}<span class="sr-only">Buscar por DNI</span><input id="dniSearch" type="search" inputmode="numeric" placeholder="Buscar por DNI" autocomplete="off" maxlength="8"></label><label class="status-filter" for="shiftFilter"><span>Turno</span><select id="shiftFilter"><option value="">Todos</option><option value="morning">Mañana</option><option value="afternoon">Tarde</option></select></label><label class="status-filter" for="statusFilter"><span>Estado</span><select id="statusFilter"><option value="">Todos</option><option value="ACTIVE">Activos</option><option value="INACTIVE">Inactivos</option></select></label></form>
      <div id="studentListHead" class="student-list-head" aria-hidden="true"><span>Estudiante</span><span>Código</span><span>Estado</span><span class="sr-only">Detalle</span></div><ul class="student-list" id="studentList" aria-label="Estudiantes"></ul><div class="list-message" id="listMessage" role="status" hidden></div><div id="studentPagination" class="students-pagination"></div></div><aside class="student-detail" id="studentDetail" aria-label="Detalle del estudiante seleccionado"></aside></section>
      <p class="preview-footnote">${icon('lock')}Las fotografías se muestran únicamente a las personas autorizadas.</p><dialog class="student-dialog" id="studentDialog" aria-labelledby="dialogTitle"></dialog></div>`;
    const dialog = node('studentDialog');
    const currentStudent = () => items.find(item => item.id === selectedId);
    const filters = () => ({q:node('studentSearch').value.trim(),dni:node('dniSearch').value.trim(),shift:node('shiftFilter').value,status:node('statusFilter').value});
    const filtered = () => Object.values(filters()).some(Boolean);
    const status = item => `<span class="status status-${item.active ? 'active' : 'inactive'}">${item.active ? 'Activo' : 'Inactivo'}</span>`;
    const portrait = item => `<span class="portrait">${item && currentPhoto && currentPhoto.studentId === item.id ? `<img src="${escape(currentPhoto.url)}" alt="Fotografía del estudiante" referrerpolicy="no-referrer">` : icon('person')}</span>`;
    function releaseTemporaryPhoto() { if (temporaryPhoto) URL.revokeObjectURL(temporaryPhoto);temporaryPhoto = ''; }
    function clearPhoto() { ++photoGeneration;if (photoRead) photoRead.abort();window.clearTimeout(photoTimer);currentPhoto = undefined; }
    function notice(text,error=false) { node('notice').textContent = text;node('notice').hidden = false;node('notice').setAttribute('role',error ? 'alert' : 'status'); }
    function closeDialog(force=false) {
      if ((busy || pending) && !force) return;
      releaseTemporaryPhoto();if (dialog.open) dialog.close();dialog.innerHTML = '';draft = null;
      if (!disposed && opener && opener.isConnected) opener.focus();
    }
    function renderDetail(item) {
      if (!item) { node('studentDetail').innerHTML = '<div class="detail-empty"><p>Selecciona un estudiante<br>para ver su información.</p></div>';return; }
      const documentText = item.documentNumber ? `${item.documentType || 'Documento'} · ${item.documentNumber}` : 'No registrado';
      node('studentDetail').innerHTML = `<div class="detail-heading"><h3>Datos del estudiante</h3></div><div class="detail-profile">${portrait(item)}<p class="detail-name">${escape(fullName(item))}</p><p class="detail-code">${escape(item.code)}</p>${status(item)}</div><dl class="detail-fields"><div><dt>Fotografía</dt><dd>${item.photoAvailable ? 'Registrada' : 'Sin foto'}</dd></div><div><dt>Documento</dt><dd>${escape(documentText)}</dd></div></dl><p id="studentPhotoStatus" class="field-hint" role="status"></p><div class="detail-actions">${button('edit',`${icon('edit')}Editar datos`)}${button('photo',`${icon('camera')}${item.photoAvailable ? 'Cambiar fotografía' : 'Agregar fotografía'}`)}</div>${item.active ? '<button class="detail-link" type="button" data-action="deactivate">Desactivar estudiante</button>' : ''}`;
    }
    async function loadPhoto(item) {
      clearPhoto();if (!item || !item.photoAvailable || disposed || blocked) return;
      const version = photoGeneration;photoRead = new AbortController();
      try {
        const result = await api.photo(item.id,photoRead.signal);
        if (disposed || blocked || version !== photoGeneration || selectedId !== item.id) return;
        currentPhoto = {...result,studentId:item.id};renderDetail(item);
        photoTimer = window.setTimeout(() => {if (!disposed && selectedId === item.id) {clearPhoto();renderDetail(currentStudent());node('studentPhotoStatus').textContent = 'La fotografía venció. Actualiza el listado para volver a verla.';}},Math.min(2147483647,Math.max(0,Date.parse(result.expiresAt)-Date.now())));
      } catch (error) {
        if (disposed || version !== photoGeneration || error.state === 'cancelled') return;
        if (['expired','forbidden'].includes(error.state)) accessFailure(error);
        else node('studentPhotoStatus').textContent = 'No pudimos cargar la fotografía. Actualiza para volver a intentar.';
      }
    }
    function renderRows() {
      node('studentListHead').hidden = !items.length;node('studentList').hidden = !items.length;node('listMessage').hidden = !!items.length;
      node('studentCount').textContent = `${items.length}${nextCursor ? '+' : ''} ${items.length === 1 && !nextCursor ? 'estudiante' : 'estudiantes'}`;
      if (!items.some(item => item.id === selectedId)) selectedId = items[0] ? items[0].id : null;
      node('studentList').innerHTML = items.map(item => `<li><button type="button" class="student-row${item.id === selectedId ? ' is-selected' : ''}" data-student="${escape(item.id)}" aria-pressed="${item.id === selectedId}"><span class="row-person"><span class="student-avatar" aria-hidden="true">${icon('person')}</span><span class="row-copy"><span class="row-name">${escape(fullName(item))}</span><span class="row-subline">${item.photoAvailable ? 'Con fotografía' : 'Sin fotografía'}</span></span></span><span class="student-code">${escape(item.code)}</span>${status(item)}${icon('chevron')}</button></li>`).join('');
      if (!items.length) node('listMessage').innerHTML = `<span class="message-icon">${icon(filtered() ? 'search' : 'users')}</span><h3>${filtered() ? 'No encontramos estudiantes' : 'Aún no hay estudiantes'}</h3><p>${filtered() ? 'Prueba con otro nombre, DNI, código o filtro.' : 'Cuando agregues un estudiante, aparecerá en este listado.'}</p>${filtered() ? button('clear-search','Limpiar búsqueda') : ''}`;
      node('studentPagination').innerHTML = nextCursor ? button('more','Cargar más estudiantes') : '';
      renderDetail(currentStudent());
    }
    function accessFailure(error) {
      blocked = true;++generation;clearPhoto();if (reads) reads.abort();items = [];pending = null;busy = false;closeDialog(true);
      for (const id of ['studentList','studentDetail','studentPagination']) node(id).innerHTML = '';
      node('studentCount').textContent = '';node('studentListHead').hidden = true;node('listMessage').hidden = false;
      node('listMessage').innerHTML = `<h3>${escape(message(error))}</h3><a class="button button-primary" href="/login">Ir a inicio de sesión</a>`;
      for (const control of root.querySelectorAll('button,input,select,textarea')) control.disabled = true;
      if (options.onAccessFailure) options.onAccessFailure(error.state);
    }
    async function reload(append=false) {
      if (disposed || blocked || busy || pending) return;
      const version = ++generation;if (reads) reads.abort();reads = new AbortController();clearPhoto();
      root.setAttribute('aria-busy','true');
      if (!append) {items = [];renderRows();node('studentCount').textContent = '';node('listMessage').hidden = false;node('listMessage').innerHTML = '<h3 class="app-loading-caption"><span class="app-loading-dots" aria-hidden="true"><i></i></span>Cargando estudiantes…</h3><p>Espera un momento mientras se obtiene la información.</p>';}
      try {
        const result = await api.load({...filters(),...(append ? {cursor:nextCursor} : {})},reads.signal);
        if (disposed || blocked || version !== generation) return;
        items = append ? [...items,...result.items.filter(item => !items.some(existing => existing.id === item.id))] : result.items;
        nextCursor = result.nextCursor;renderRows();void loadPhoto(currentStudent());
      } catch (error) {
        if (disposed || blocked || version !== generation || error.state === 'cancelled') return;
        if (['expired','forbidden'].includes(error.state)) {accessFailure(error);return;}
        if (append) notice(message(error),true);
        else {items = [];renderRows();node('studentCount').textContent = '';node('listMessage').innerHTML = `<span class="message-icon">${icon('alert')}</span><h3>${error.state === 'offline' ? 'No hay conexión' : 'No se pudo cargar el listado'}</h3><p>${escape(message(error))}</p>${button('retry','Volver a intentar')}`;}
      } finally {if (!disposed && version === generation) root.setAttribute('aria-busy','false');}
    }
    function showDialog(title,description,content,footer) {
      if (!dialog.open) opener = doc.activeElement;
      dialog.innerHTML = `<header class="dialog-header"><div><h2 id="dialogTitle" tabindex="-1">${escape(title)}</h2><p>${escape(description)}</p></div><button class="icon-button" type="button" data-action="close" aria-label="Cerrar">${icon('close')}</button></header><div class="dialog-content"><div id="student-dialog-error" class="form-alert" role="alert" hidden></div><div id="student-dialog-recovery"></div>${content}</div><footer class="dialog-footer">${footer}</footer>`;
      if (!dialog.open) dialog.showModal();node('dialogTitle').focus();
    }
    function field(id,label,value,{readonly=false,max=100,hint='',full=false,required=false} = {}) {
      return `<label class="form-field${full ? ' full' : ''}" for="field-${id}"><span>${label}${required ? ' <span aria-hidden="true">*</span>' : ''}</span><input id="field-${id}" name="${id}" value="${escape(value)}" ${id === 'code' ? 'minlength="3" ' : ''}maxlength="${max}" ${required ? 'required' : ''} ${readonly ? 'readonly' : ''} aria-describedby="error-${id}${hint ? ` hint-${id}` : ''}">${hint ? `<span class="field-hint" id="hint-${id}">${hint}</span>` : ''}<span class="field-error" id="error-${id}" role="alert"></span></label>`;
    }
    function openEditor(mode,preserved) {
      const item = mode === 'edit' ? currentStudent() : null;if (mode === 'edit' && !item) return;
      draft = preserved || (item ? {...item,reason:''} : {code:'',givenNames:'',familyNames:'',documentType:'',documentNumber:'',reason:''});draft.mode = mode;
      showDialog(mode === 'edit' ? 'Editar estudiante' : 'Agregar estudiante','Completa los datos de identificación del estudiante.',`<form id="studentForm" novalidate><div class="form-grid">${field('code','Código institucional',draft.code,{required:true,readonly:mode === 'edit',max:50,full:true,hint:mode === 'edit' ? 'El código se conserva para proteger el historial.' : 'Identificador único dentro del colegio.'})}${field('givenNames','Nombres',draft.givenNames,{required:true})}${field('familyNames','Apellidos',draft.familyNames,{required:true})}</div><p class="form-section-label">Documento de identidad <span class="field-hint">· Opcional</span></p><div class="form-grid">${field('documentType','Tipo de documento',draft.documentType,{readonly:mode === 'edit',max:20})}${field('documentNumber','Número de documento',draft.documentNumber,{readonly:mode === 'edit',max:30})}${mode === 'edit' ? `<label class="form-field full" for="field-reason"><span>Motivo de la modificación <span aria-hidden="true">*</span></span><textarea id="field-reason" name="reason" maxlength="1000" required aria-describedby="hint-reason error-reason">${escape(draft.reason)}</textarea><span class="field-hint" id="hint-reason">Describe el cambio en al menos 10 caracteres.</span><span class="field-error" id="error-reason" role="alert"></span></label>` : ''}</div></form>`,`${button('close','Cancelar','quiet')}<button class="button button-primary" type="submit" form="studentForm">Revisar datos</button>`);
    }
    function invalid(id,text) {node(`field-${id}`).setAttribute('aria-invalid','true');node(`error-${id}`).textContent = text;return node(`field-${id}`);}
    function readStudentForm() {
      let first;const proposed = {...draft};
      for (const name of ['code','givenNames','familyNames','documentType','documentNumber']) proposed[name] = node(`field-${name}`).value.trim();
      for (const [name,label] of [['code','el código'],['givenNames','los nombres'],['familyNames','los apellidos']]) if (!proposed[name]) first ||= invalid(name,`Ingresa ${label}.`);
      if (proposed.code && !/^[A-Za-z0-9_-]{3,50}$/.test(proposed.code)) first ||= invalid('code','Usa de 3 a 50 letras, números, guiones o guiones bajos.');
      for (const name of ['givenNames','familyNames']) if (proposed[name].length > 100) first ||= invalid(name,'Usa hasta 100 caracteres.');
      if (proposed.documentType.length > 20) first ||= invalid('documentType','Usa hasta 20 caracteres.');
      if (proposed.documentNumber.length > 30) first ||= invalid('documentNumber','Usa hasta 30 caracteres.');
      if (draft.mode === 'edit') {proposed.reason = node('field-reason').value.trim();if (proposed.reason.length < 10 || proposed.reason.length > 1000) first ||= invalid('reason','Escribe un motivo de 10 a 1000 caracteres.');}
      if (first) {first.focus();return;}draft = proposed;reviewStudent();
    }
    function reviewStudent() {
      const documentText = draft.documentNumber ? `${draft.documentType || 'DNI'} · ${draft.documentNumber}` : 'No registrado';
      showDialog('Revisar información','Verifica los datos del estudiante.',`<h3>Revisa los datos</h3><p>Confirma que la información sea correcta antes de continuar.</p><dl class="review-list"><div><dt>Código</dt><dd>${escape(draft.code)}</dd></div><div><dt>Estudiante</dt><dd>${escape(fullName(draft))}</dd></div><div><dt>Documento</dt><dd>${escape(documentText)}</dd></div>${draft.mode === 'edit' ? `<div><dt>Motivo</dt><dd>${escape(draft.reason)}</dd></div>` : ''}</dl>`,`${button('close','Cancelar','quiet')}${button('back','Atrás')}${button('apply-student','Guardar estudiante','primary')}`);
    }
    function report(error) {
      if (['expired','forbidden'].includes(error.state)) {accessFailure(error);return;}
      node('student-dialog-error').hidden = false;node('student-dialog-error').textContent = draft && draft.mode === 'create' && error.state === 'conflict' && error.code !== 'IDEMPOTENCY_CONFLICT' ? 'Este código ya está registrado. Revisa el código institucional.' : message(error);
      node('student-dialog-recovery').innerHTML = pending ? button('recover','Reintentar la misma operación') : error.state === 'conflict' ? button('refresh-record','Actualizar datos') : '';
    }
    async function runPending() {
      if (!pending || busy || disposed || blocked) return;
      const operation = pending;busy = true;root.setAttribute('aria-busy','true');
      for (const control of dialog.querySelectorAll('button,input,select,textarea')) control.disabled = true;
      try {
        const result = await operation.request.run();if (disposed || blocked || pending !== operation) return;
        pending = null;busy = false;closeDialog(true);
        if (operation.kind === 'student') {
          selectedId = result.id;items = [{...items.find(item => item.id === result.id),...result}];
          for (const id of ['studentSearch','dniSearch','shiftFilter','statusFilter']) node(id).value = '';
        }
        notice(operation.kind === 'photo' ? 'Fotografía guardada correctamente.' : operation.kind === 'deactivate' ? 'Estudiante desactivado correctamente.' : 'Estudiante guardado correctamente.');
        await reload();
      } catch (error) {
        if (disposed || blocked || pending !== operation) return;
        if (!error.ambiguous) pending = null;busy = false;report(error);
      } finally {
        if (!disposed && !blocked) {
          busy = false;root.setAttribute('aria-busy','false');
          for (const control of dialog.querySelectorAll('button,input,select,textarea')) control.disabled = !!pending && control.dataset.action !== 'recover';
        }
      }
    }
    function applyStudent() {
      if (!draft || pending || busy) return;
      const input = draft.mode === 'edit' ? {givenNames:draft.givenNames,familyNames:draft.familyNames,expectedVersion:draft.version,reason:draft.reason} : {code:draft.code,givenNames:draft.givenNames,familyNames:draft.familyNames,documentType:draft.documentType || 'DNI',documentNumber:draft.documentNumber || null};
      pending = {kind:'student',request:draft.mode === 'edit' ? api.update(draft.id,input) : api.create(input)};return runPending();
    }
    function openPhoto() {
      const item = currentStudent();if (!item) return;releaseTemporaryPhoto();draft = {mode:'photo',id:item.id};
      showDialog('Fotografía del estudiante','Una fotografía facilita la identificación de la persona.',`<h3>${escape(fullName(item))}</h3><div class="photo-picker"><div id="photoPreview">${portrait(item)}</div><p>La fotografía se guardará de forma privada para la identificación del estudiante.</p></div><form id="photoForm" novalidate><label class="form-field" for="photoFile"><span>Seleccionar fotografía</span><input class="file-input" id="photoFile" type="file" accept="image/jpeg,image/png,image/webp" aria-describedby="photoHint photoError"><span class="field-hint" id="photoHint">JPG, PNG o WebP · hasta 2 MB.</span><span class="field-error" id="photoError" role="alert"></span></label></form>`,`${button('close','Cancelar','quiet')}<button class="button button-primary" type="submit" form="photoForm">Guardar fotografía</button>`);
    }
    function validatePhoto(preview=false) {
      const input = node('photoFile'), file = input.files && input.files[0];releaseTemporaryPhoto();
      if (!file || !['image/jpeg','image/png','image/webp'].includes(file.type) || file.size <= 0 || file.size > 2*1024*1024) {node('photoError').textContent = 'Elige una imagen JPG, PNG o WebP de hasta 2 MB.';input.setAttribute('aria-invalid','true');input.focus();return;}
      node('photoError').textContent = '';input.removeAttribute('aria-invalid');
      if (preview) {temporaryPhoto = URL.createObjectURL(file);node('photoPreview').innerHTML = `<span class="portrait"><img src="${escape(temporaryPhoto)}" alt="Imagen seleccionada"></span>`;}
      return file;
    }
    function openDeactivate() {
      const item = currentStudent();if (!item || !item.active) return;draft = {mode:'deactivate',id:item.id,version:item.version};
      showDialog('Desactivar estudiante','Revisa el efecto antes de continuar.',`<h3>${escape(fullName(item))}</h3><p>Al desactivar, no podrá registrar nuevas asistencias. Se conservará su historial y se revocará su credencial.</p><form id="deactivateForm" novalidate><label class="form-field full" for="field-deactivateReason"><span>Motivo de la desactivación <span aria-hidden="true">*</span></span><textarea id="field-deactivateReason" maxlength="1000" required aria-describedby="hint-deactivateReason error-deactivateReason"></textarea><span class="field-hint" id="hint-deactivateReason">Describe el motivo en al menos 10 caracteres.</span><span class="field-error" id="error-deactivateReason" role="alert"></span></label></form>`,`${button('close','Cancelar','quiet')}<button class="button button-danger" type="submit" form="deactivateForm">Desactivar estudiante</button>`);
    }
    async function click(event) {
      const selected = event.target.closest('[data-student]');
      if (selected) {if (busy || pending || blocked) return;selectedId = selected.dataset.student;renderRows();void loadPhoto(currentStudent());node('studentList').querySelector(`[data-student="${selectedId}"]`)?.focus();return;}
      const control = event.target.closest('[data-action]');if (!control || control.disabled || disposed || blocked) return;
      const action = control.dataset.action;if (busy || pending && action !== 'recover') return;
      if (action === 'add') openEditor('create');
      if (action === 'edit') openEditor('edit');
      if (action === 'photo') openPhoto();
      if (action === 'deactivate') openDeactivate();
      if (action === 'close') closeDialog();
      if (action === 'back' && draft) openEditor(draft.mode,draft);
      if (action === 'apply-student') return applyStudent();
      if (action === 'recover') return runPending();
      if (action === 'retry') return reload();
      if (action === 'more') return reload(true);
      if (action === 'clear-search') {for (const id of ['studentSearch','dniSearch','shiftFilter','statusFilter']) node(id).value = '';await reload();node('studentSearch').focus();}
      if (action === 'refresh-record') {const id = draft && draft.id, mode = draft && draft.mode;closeDialog();await reload();if (items.some(item => item.id === id)) {selectedId = id;renderRows();if (mode === 'edit') openEditor('edit');else if (mode === 'deactivate') openDeactivate();}else notice('No se encontró el registro. Ajusta los filtros y vuelve a seleccionarlo.',true);}
    }
    function submit(event) {
      event.preventDefault();if (disposed || blocked || busy || pending) return;
      if (event.target.id === 'studentFilters') {window.clearTimeout(searchTimer);return reload();}
      if (event.target.id === 'studentForm') readStudentForm();
      if (event.target.id === 'photoForm') {const file = validatePhoto();if (file && draft) {pending = {kind:'photo',request:api.upload(draft.id,file)};return runPending();}}
      if (event.target.id === 'deactivateForm' && draft) {const reason = node('field-deactivateReason').value.trim();if (reason.length < 10 || reason.length > 1000) {invalid('deactivateReason','Escribe un motivo de 10 a 1000 caracteres.').focus();return;}pending = {kind:'deactivate',request:api.deactivate(draft.id,{expectedVersion:draft.version,reason})};return runPending();}
    }
    function input(event) {
      if (['studentSearch','dniSearch'].includes(event.target.id)) {window.clearTimeout(searchTimer);searchTimer = window.setTimeout(() => {void reload();},250);}
      else if (event.target.id.startsWith('field-')) {event.target.removeAttribute('aria-invalid');const error = node(`error-${event.target.id.slice(6)}`);if (error) error.textContent = '';}
    }
    function change(event) {if (['shiftFilter','statusFilter'].includes(event.target.id)) {window.clearTimeout(searchTimer);return reload();}if (event.target.id === 'photoFile') validatePhoto(true);}
    function cancel(event) {event.preventDefault();closeDialog();}
    root.addEventListener('click',click);root.addEventListener('submit',submit);root.addEventListener('input',input);root.addEventListener('change',change);dialog.addEventListener('cancel',cancel);
    if (options.initialSearch) node('studentSearch').value = String(options.initialSearch);
    const ready = reload();
    return {ready,reload,dispose() {if (disposed) return;disposed = true;++generation;if (reads) reads.abort();clearPhoto();window.clearTimeout(searchTimer);pending = null;busy = false;closeDialog(true);items = [];for (const [name,handler] of [['click',click],['submit',submit],['input',input],['change',change]]) root.removeEventListener(name,handler);dialog.removeEventListener('cancel',cancel);root.innerHTML = '';}};
  }
  return {createClient,mount};
})();
