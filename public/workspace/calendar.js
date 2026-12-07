/* ST-04 uses authenticated reads and server-issued proposals; no demonstration state is persisted. */
var SchoolCalendar = (function () {
  'use strict';
  const escape = value => String(value == null ? '' : value).replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
  const object = value => value && typeof value === 'object' && !Array.isArray(value);
  const date = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0,10) === value;
  const integer = value => Number.isInteger(value) && value >= 0;
  const time = value => typeof value === 'string' && /^([01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/.test(value);
  const uuid = value => typeof value === 'string' && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(value);
  const schedule = value => object(value) && uuid(value.id) && uuid(value.shiftId) && date(value.effectiveFrom) && (value.effectiveTo === null || date(value.effectiveTo)) && ['openTime','lateFrom','closeTime'].every(key => time(value[key])) && integer(value.version) && typeof value.status === 'string';
  const day = value => object(value) && date(value.date) && typeof value.isSchoolDay === 'boolean' && typeof value.dayType === 'string' && (value.reason === null || typeof value.reason === 'string');
  function validData(value,schoolId) {
    return object(value) && value.schoolId === schoolId && date(value.schoolDay) && /^\d{4}-(0[1-9]|1[0-2])$/.test(value.month) && integer(value.revision) &&
      object(value.academicYear) && uuid(value.academicYear.id) && typeof value.academicYear.name === 'string' && date(value.academicYear.startDate) && date(value.academicYear.endDate) &&
      Array.isArray(value.shifts) && value.shifts.every(shift => object(shift) && uuid(shift.id) && typeof shift.label === 'string' && Array.isArray(shift.days) && shift.days.every(day) &&
        (shift.current === null || schedule(shift.current)) && Array.isArray(shift.upcoming) && shift.upcoming.every(schedule) && Array.isArray(shift.agenda) && shift.agenda.every(day)) &&
      Array.isArray(value.schedules) && value.schedules.every(schedule) && Array.isArray(value.history) && value.history.every(item => object(item) && uuid(item.id) && typeof item.author === 'string' && Number.isFinite(Date.parse(item.committedAt)) && object(item.input) && object(item.result) && integer(item.result.revision));
  }
  function failure(state,extra) { return Object.assign(new Error(state),{state},extra || {}); }
  function message(error) {
    const codes = {
      PAST_DATE:'Esta fecha ya pasó. Escoge una fecha desde hoy en adelante.',
      VERSION_CONFLICT:'La configuración cambió mientras revisabas. Actualiza la vista previa antes de confirmar.',
      PREVIEW_EXPIRED:'La vista previa venció. Actualízala y revisa el cambio nuevamente.',
      ATTENDANCE_IMPACT_CONFLICT:'Existen registros de asistencia. El cambio necesita revisión y no se ha aplicado.',
      YEAR_NOT_OPEN:'Usa Administrar años para verificar que haya un año escolar abierto para este período.',
      YEAR_AMBIGUOUS:'Hay más de un año escolar abierto para este período. Revisa Administrar años.',
      IDEMPOTENCY_CONFLICT:'La clave de esta operación corresponde a otros datos. Actualiza antes de continuar.',
    };
    if (error && error.ambiguous) return 'No pudimos confirmar el resultado. Reintenta la misma operación para recuperar su resultado sin duplicarla.';
    return codes[error && error.code] || {expired:'Tu sesión terminó. Vuelve a iniciar sesión.',forbidden:'No tienes permiso o falta completar la verificación adicional.',offline:'La conexión se interrumpió. Comprueba tu conexión y vuelve a intentar.',conflict:'Los datos cambiaron. Actualiza la vista previa y revisa el cambio.',invalid:'Revisa la fecha, el turno y los horarios antes de continuar.',unavailable:'No pudimos cargar o confirmar los datos. Vuelve a intentar.'}[error && error.state] || 'No pudimos completar la operación.';
  }
  function createClient(fetcher,schoolId,keyFactory) {
    const key = keyFactory || (() => crypto.randomUUID());
    async function request(path,options,writing,month) {
      const query = new URLSearchParams({schoolId}); if (month) query.set('month',month);
      let response;
      try { response = await fetcher(`/api/v1${path}?${query}`,{method:'GET',credentials:'same-origin',cache:'no-store',headers:{Accept:'application/json'},...options}); }
      catch (error) { throw failure(error && error.name === 'AbortError' ? 'cancelled' : 'offline',{ambiguous:!!writing}); }
      if ([401,403].includes(response.status)) throw failure(response.status === 401 ? 'expired' : 'forbidden');
      let body;
      try { body = await response.json(); } catch { throw failure('unavailable',{ambiguous:!!writing && (response.ok || response.status >= 500)}); }
      if (!response.ok) throw failure(response.status === 409 ? 'conflict' : [400,422].includes(response.status) ? 'invalid' : 'unavailable',{code:object(body) && object(body.error) ? body.error.code : '',ambiguous:!!writing && response.status >= 500});
      if (!object(body)) throw failure('unavailable',{ambiguous:!!writing});
      return body;
    }
    function operation(path,input,validate) {
      const body = JSON.stringify(input), idempotencyKey = key();
      return {async run() {
        const result = await request(path,{method:'POST',headers:{Accept:'application/json','Content-Type':'application/json','Idempotency-Key':idempotencyKey},body},true);
        if (!validate(result)) throw failure('unavailable',{ambiguous:true});
        return result;
      }};
    }
    return {
      async load(month,signal) {
        const body = await request('/calendar',{signal},false,month);
        if (!validData(body,schoolId) || month && body.month !== month) throw failure('unavailable');
        return body;
      },
      preview(input) {
        const expected = JSON.parse(JSON.stringify(input));
        return operation('/calendar/reconciliation-preview',expected,result => uuid(result.id) && result.state === 'PREVIEW' && result.revision === expected.expectedRevision &&
          object(result.input) && Object.keys(result.input).length === Object.keys(expected).length && Object.keys(expected).every(key => result.input[key] === expected[key]) &&
          Array.isArray(result.before) && object(result.impact) && ['gateDays','gateEntries','classSessions'].every(key => integer(result.impact[key])) && Number.isFinite(Date.parse(result.expiresAt)) && typeof result.canCommit === 'boolean');
      },
      commit(proposal) {
        const input = {proposalId:proposal.id,expectedRevision:proposal.revision,confirmed:true};
        return operation('/calendar/reconciliations',input,result => result.status === 'OK' && result.id === input.proposalId && result.revision === input.expectedRevision + 1);
      },
    };
  }
  const format = (value,options) => new Date(`${value}T12:00:00Z`).toLocaleDateString('es-PE',{timeZone:'UTC',...options});
  const short = value => format(value,{day:'numeric',month:'short',year:'numeric'});
  const long = value => format(value,{weekday:'long',day:'numeric',month:'long',year:'numeric'});
  const hours = value => value ? value.slice(0,5) : '—:—';
  const addDays = (value,offset) => {const result = new Date(`${value}T12:00:00Z`);result.setUTCDate(result.getUTCDate()+offset);return result.toISOString().slice(0,10);};
  const icon = name => `<svg viewBox="0 0 24 24" aria-hidden="true" data-icon="${name}">${{calendar:'<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M7 3v4M17 3v4M3 11h18"/>',clock:'<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',back:'<path d="m15 6-6 6 6 6"/>',next:'<path d="m9 6 6 6-6 6"/>',history:'<path d="M3 11a9 9 0 1 1 2.5 7M3 4v7h7M12 7v5l3 2"/>',close:'<path d="m18 6-12 12M6 6l12 12"/>',check:'<path d="m20 6-11 11-5-5"/>',book:'<path d="M12 7v14M3 3h4a5 5 0 0 1 5 4 5 5 0 0 1 5-4h4v17h-4a5 5 0 0 0-5 1 5 5 0 0 0-5-1H3z"/>',flag:'<path d="M4 22V3c4-4 12 4 16 0v11c-4 4-12-4-16 0"/>',minus:'<path d="M5 12h14"/>',unknown:'<circle cx="12" cy="12" r="9" stroke-dasharray="2 3"/>',calendarCheck:'<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M7 3v4M17 3v4M3 11h18m-13 5 3 3 5-5"/>',calendarX:'<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M7 3v4M17 3v4M3 11h18m-12 3 6 5m0-5-6 5"/>'}[name] || ''}</svg>`;
  function mount(options) {
    const {root,doc,schoolId} = options, api = createClient(options.fetcher || window.fetch.bind(window),schoolId);
    const node = id => root.querySelector(`#${id}`);
    let data,month,selected,shiftId,editor,pending,reads,restoreFocus;
    let disposed = false, generation = 0, busy = false, successTimer, stopSound;
    const button = (action,label,id,style='secondary',disabled=false) => `<button type="button" class="button ${style}" data-action="${action}"${id ? ` data-id="${escape(id)}"` : ''}${disabled ? ' disabled' : ''}>${label}</button>`;
    root.innerHTML = `<div class="school-calendar"><div id="cal-notice" class="calendar-notice" role="status" hidden></div><div id="cal-controls" hidden>
      <div class="calendar-actions">${button('history',`${icon('history')}Historial de versiones`,null,'quiet')}${button('configure-date',`${icon('calendar')}Configurar fecha`,null,'primary')}</div>
      <div class="calendar-context"><div><span>Año escolar</span><strong id="cal-year"></strong></div><div id="cal-shifts" class="calendar-shifts" role="group" aria-label="Nivel y turno"></div></div>
      <section id="cal-schedules" class="calendar-schedules" aria-label="Horarios vigentes de ingreso"></section>
      <div class="calendar-body"><section class="calendar-month" aria-labelledby="cal-month-title"><div class="calendar-month-heading"><h2 id="cal-month-title"></h2><div>${button('today','Ir a hoy',null,'quiet')}${button('previous-month',icon('back'),null,'quiet')}${button('next-month',icon('next'),null,'quiet')}</div></div><div id="cal-grid" aria-busy="true"></div><ul class="calendar-legend" aria-label="Leyenda del calendario"><li><span class="calendar-swatch regular"></span>Con clases · día lectivo</li><li><span class="calendar-swatch holiday"></span>Feriado · descanso nacional</li><li><span class="calendar-swatch off"></span>Sin clases · fin de semana o suspensión</li></ul></section><aside id="cal-detail" class="calendar-detail" aria-label="Detalle de la fecha"></aside></div>
      </div><div id="cal-loading" class="calendar-loading app-loading-caption" role="status" hidden><span class="app-loading-dots" aria-hidden="true"><i></i></span>Cargando horarios y calendario…</div><dialog id="cal-dialog" class="calendar-dialog" aria-labelledby="cal-dialog-title"></dialog><dialog id="cal-success" class="success-feedback" aria-labelledby="cal-success-message"></dialog></div>`;
    const dialog = node('cal-dialog'), success = node('cal-success');
    function dismissSuccess(restore=true) {
      if(successTimer!==undefined) window.clearTimeout(successTimer);successTimer=undefined;
      if(stopSound) stopSound();stopSound=undefined;
      const wasOpen=success.open;if(wasOpen) success.close();
      if(wasOpen && restore && !disposed) restoreFocus?.focus();
    }
    function confirmationSound() {
      let audio,timer,cancelled=false;
      try {
        audio=new window.AudioContext();const context=audio;
        void context.resume().then(()=>{
          if(cancelled || context.state!=='running') return;
          const now=context.currentTime;
          for(const [frequency,offset] of [[659.25,0],[987.77,0.1]]) {
            const note=context.createOscillator(),volume=context.createGain();note.type='sine';note.frequency.value=frequency;
            volume.gain.setValueAtTime(0.0001,now+offset);
            volume.gain.exponentialRampToValueAtTime(0.045,now+offset+0.015);
            volume.gain.exponentialRampToValueAtTime(0.0001,now+offset+0.3);
            note.connect(volume);volume.connect(context.destination);note.start(now+offset);note.stop(now+offset+0.32);
          }
          timer=window.setTimeout(()=>{if(context.state!=='closed') void context.close().catch(()=>{});},600);
        }).catch(()=>{});
      } catch { /* The visible confirmation remains available without audio support. */ }
      return ()=>{cancelled=true;if(timer!==undefined) window.clearTimeout(timer);if(audio && audio.state!=='closed') void audio.close().catch(()=>{});};
    }
    function showSuccess(kind) {
      dismissSuccess(false);
      const pieces=[[18,24,-8,-8,-25],[39,13,-3,-11,20],[67,15,5,-10,-35],[83,35,10,-4,35],[81,67,9,6,-25],[62,84,4,9,30],[28,80,-6,8,-30],[13,55,-10,2,25]];
      success.innerHTML=`<div class="success-feedback-content" role="status" aria-live="polite" aria-atomic="true"><svg viewBox="0 0 100 100" class="success-feedback-symbol" aria-hidden="true"><circle cx="50" cy="50" r="29" class="success-feedback-disc"/><circle cx="50" cy="50" r="29" pathLength="1" class="success-feedback-ring"/><path d="M36 50 L46 60 L65 40" pathLength="1" class="success-feedback-tick"/>${pieces.map(([x,y,dx,dy,angle])=>`<rect x="${x}" y="${y}" width="2.5" height="5" rx="1" class="success-feedback-confetti" style="--dx:${dx}px;--dy:${dy}px;--angle:${angle}deg;transform-origin:${x}px ${y}px"/>`).join('')}</svg><p id="cal-success-message" tabindex="-1" class="success-feedback-message">${kind==='DATE' ? 'Fecha configurada con éxito' : 'Horario de ingreso configurado con éxito'}</p></div>`;
      success.showModal();node('cal-success-message').focus();stopSound=confirmationSound();successTimer=window.setTimeout(()=>dismissSuccess(),2800);
    }
    function notice(text,error=false,recover=false) {
      node('cal-notice').hidden = false;node('cal-notice').setAttribute('role',error ? 'alert' : 'status');
      node('cal-notice').innerHTML = `<p>${escape(text)}</p>${recover ? button('recover','Reintentar la misma operación') : ''}`;
    }
    function clearProtected() {
      dismissSuccess(false);
      data = undefined;pending = undefined;editor = undefined;busy = false;dialog.close();dialog.innerHTML = '';
      node('cal-controls').hidden = true;
      for (const id of ['cal-schedules','cal-grid','cal-detail','cal-shifts','cal-year']) node(id).innerHTML = '';
    }
    function report(error) {
      if (['expired','forbidden'].includes(error.state)) {
        clearProtected();notice(message(error),true);node('cal-notice').innerHTML += '<a class="button primary" href="/login">Ir a inicio de sesión</a>';
        if (options.onAccessFailure) options.onAccessFailure(error.state);
      } else if (editor) {
        node('cal-dialog-error').textContent = message(error);
        node('cal-dialog-recovery').innerHTML = pending ? button('recover','Reintentar la misma operación') : ['conflict','invalid'].includes(error.state) ? button('refresh-preview','Actualizar y revisar el cambio') : '';
      } else {notice(message(error),true);node('cal-notice').innerHTML += button('reload','Volver a intentar');}
    }
    const shift = () => data && data.shifts.find(item => item.id === shiftId);
    const label = id => data.shifts.find(item => item.id === id)?.label || 'Turno no disponible';
    const dayLabel = item => !item ? 'Sin información' : item.isSchoolDay ? 'Con clases' : item.dayType === 'HOLIDAY' ? 'Feriado' : 'Sin clases';
    function milestones(item) {
      return `<dl class="calendar-hours">${[['Apertura','openTime'],['Tardanza desde','lateFrom'],['Cierre','closeTime']].map(([title,key]) => `<div><dt>${title}</dt><dd>${hours(item && item[key])}</dd></div>`).join('')}</dl>`;
    }
    function renderSchedules() {
      node('cal-schedules').innerHTML = `<div class="calendar-section-heading"><h2>Horarios vigentes de ingreso</h2><p>Al ${short(data.schoolDay)}</p></div><div class="calendar-shift-schedules">${data.shifts.map(item => `<section><div class="calendar-section-heading"><h3>${escape(item.label)}</h3>${button('configure-schedule',`${icon('clock')}${item.current ? 'Cambiar horario' : 'Configurar'}`,item.id)}</div>${item.current ? milestones(item.current)+`<p class="calendar-subtle">Vigente desde ${short(item.current.effectiveFrom)}</p>` : '<p class="calendar-unset">Sin horario configurado</p>'}${item.upcoming.map(next => `<p class="calendar-future">Cambio programado desde ${short(next.effectiveFrom)} · ${hours(next.openTime)} / ${hours(next.lateFrom)} / ${hours(next.closeTime)}</p>`).join('')}</section>`).join('')}</div>${!data.shifts.length ? '<p>No hay turnos activos para este colegio.</p>' : ''}`;
    }
    function renderGrid(focusDate) {
      const first = `${data.month}-01`, end = new Date(Date.UTC(Number(data.month.slice(0,4)),Number(data.month.slice(5,7)),0)).toISOString().slice(0,10);
      const offset = (new Date(first).getUTCDay()+6)%7, start = addDays(first,-offset), total = Math.ceil((offset+Number(end.slice(8)))/7)*7;
      node('cal-month-title').textContent = format(first,{month:'long',year:'numeric'});
      const days = shift() ? shift().days : [];
      const target = focusDate || (selected && selected.slice(0,7) === data.month ? selected : first);
      let rows = '';
      for (let index=0;index<total;index++) {
        if(index%7===0) rows += '<tr>';
        const current = addDays(start,index), item=days.find(entry => entry.date===current), inMonth=current.slice(0,7)===data.month;
        const tone = !item ? 'unknown' : item.isSchoolDay ? 'regular' : item.dayType === 'HOLIDAY' ? 'holiday' : 'off';
        const mark=tone==='regular' ? 'book' : tone==='holiday' ? 'flag' : tone==='off' ? item.dayType==='WEEKEND' ? 'minus' : 'calendarX' : 'unknown';
        rows += inMonth ? `<td><button type="button" data-action="select-date" data-id="${current}" tabindex="${current===target ? 0 : -1}" class="calendar-day ${tone}" aria-pressed="${current===selected}"${current===data.schoolDay ? ' aria-current="date"' : ''} aria-label="${escape(long(current))}. ${dayLabel(item)}.${current < data.schoolDay ? ' Solo consulta.' : ''}${item && item.reason ? ` ${escape(item.reason)}` : ''}"${item?.reason ? ` title="${escape(item.reason)}"` : ''}><span class="calendar-day-number">${Number(current.slice(8))}</span>${item && item.reason ? `<span class="calendar-day-reason">${escape(item.reason)}</span>` : ''}<span class="calendar-day-mark">${icon(mark)}</span></button></td>` : `<td class="calendar-outside" aria-hidden="true">${Number(current.slice(8))}</td>`;
        if(index%7===6) rows += '</tr>';
      }
      node('cal-grid').setAttribute('aria-busy','false');
      node('cal-grid').innerHTML = `<table><caption class="sr-only">${escape(long(first))}. Usa las flechas para recorrer fechas, Inicio y Fin para recorrer la semana, Re Pág y Av Pág para cambiar de mes.</caption><thead><tr>${['Lun','Mar','Mié','Jue','Vie','Sáb','Dom'].map(name => `<th scope="col">${name}</th>`).join('')}</tr></thead><tbody>${rows}</tbody></table>`;
      if (focusDate) root.querySelector(`[data-action="select-date"][data-id="${focusDate}"]`)?.focus();
    }
    function renderDetail() {
      const current = shift(), item = current && current.days.find(entry => entry.date === selected), isPast = selected < data.schoolDay;
      const atDate = data.schedules.filter(entry => entry.shiftId === shiftId && entry.status === 'ACTIVE' && entry.effectiveFrom <= selected && (!entry.effectiveTo || entry.effectiveTo >= selected)).sort((a,b) => b.effectiveFrom.localeCompare(a.effectiveFrom))[0];
      node('cal-detail').innerHTML = `<div class="calendar-detail-date"><span>${Number(selected.slice(8))}</span><div><h2>${escape(format(selected,{weekday:'long'}))}</h2><p>${escape(format(selected,{month:'long',year:'numeric'}))}</p><small>${escape(current ? current.label : 'Sin turno configurado')}</small></div></div><div class="calendar-tags">${isPast ? '<span>Solo consulta</span>' : selected === data.schoolDay ? '<span>Hoy</span>' : ''}<span>${dayLabel(item)}</span></div>${item && item.reason ? `<p class="calendar-date-reason">${escape(item.reason)}</p>` : ''}${!isPast && current ? button('configure-date','Configurar esta fecha',selected) : ''}<section><h3>${icon('clock')}Horario de ingreso</h3>${item && !item.isSchoolDay ? '<p>No corresponde ingreso en esta fecha.</p>' : milestones(atDate)+(!atDate ? '<p>Horario sin configurar</p>' : '')}</section><section><h3>Próximas fechas sin clases</h3>${current && current.agenda.filter(entry => entry.date > (selected > data.schoolDay ? selected : data.schoolDay)).length ? `<ul class="calendar-agenda">${current.agenda.filter(entry => entry.date > (selected > data.schoolDay ? selected : data.schoolDay)).slice(0,3).map(entry => `<li>${button('agenda-date',`<span>${short(entry.date)}</span><strong>${escape(entry.reason || dayLabel(entry))}</strong>`,entry.date,'quiet')}</li>`).join('')}</ul>` : '<p>No hay próximas fechas especiales disponibles.</p>'}</section>`;
    }
    function renderData() {
      node('cal-controls').hidden = false;node('cal-year').textContent = data.academicYear.name;
      node('cal-shifts').innerHTML = data.shifts.map(item => `<button type="button" data-action="shift" data-id="${item.id}" aria-pressed="${item.id===shiftId}">${escape(item.label)}</button>`).join('');
      const configure = root.querySelector('[data-action="configure-date"]');if(configure) configure.disabled = !data.shifts.length;
      renderSchedules();renderGrid();renderDetail();
      const previous = root.querySelector('[data-action="previous-month"]'), next = root.querySelector('[data-action="next-month"]');
      if(previous) {previous.disabled = data.month <= data.academicYear.startDate.slice(0,7);previous.setAttribute('aria-label','Mes anterior');}
      if(next) {next.disabled = data.month >= data.academicYear.endDate.slice(0,7);next.setAttribute('aria-label','Mes siguiente');}
    }
    async function reload(nextMonth,focusDate) {
      const version = ++generation;reads?.abort();reads = new AbortController();
      node('cal-loading').hidden = false;node('cal-grid').setAttribute('aria-busy','true');
      try {
        const loaded = await api.load(nextMonth || month,reads.signal);
        if(disposed || version!==generation) return false;
        data = loaded;month = loaded.month;shiftId = loaded.shifts.some(item => item.id === shiftId) ? shiftId : loaded.shifts[0]?.id;
        if(!selected || selected.slice(0,7)!==month) selected = loaded.schoolDay.slice(0,7)===month ? loaded.schoolDay : `${month}-01`;
        renderData();if(focusDate) renderGrid(focusDate);return true;
      } catch(error) {
        if(disposed || version!==generation || error.state==='cancelled') return;
        if(!editor) {node('cal-controls').hidden=true;node('cal-grid').innerHTML='';node('cal-schedules').innerHTML='';node('cal-detail').innerHTML='';}
        report(error);return false;
      } finally {if(!disposed && version===generation) node('cal-loading').hidden=true;}
    }
    function showDialog(title,body,actions='',header={}) {
      dialog.className=`calendar-dialog${editor ? ' calendar-wizard' : ''}${editor?.input.kind==='DATE' ? ' calendar-date-wizard' : ''}`;
      dialog.innerHTML = `<header class="calendar-dialog-top"><div class="calendar-dialog-heading"><div>${header.eyebrow ? `<p class="calendar-eyebrow">${header.eyebrow}</p>` : ''}<h2 id="cal-dialog-title" tabindex="-1">${title}</h2>${header.context ? `<p id="cal-dialog-context">${header.context}</p>` : ''}</div><button type="button" class="button quiet calendar-close" data-action="close" aria-label="Cerrar y volver al calendario"${busy || pending ? ' disabled' : ''}>${icon('close')}</button></div>${header.stepper || ''}</header><div class="calendar-dialog-body">${body}<p id="cal-dialog-error" class="calendar-error" role="alert"></p><div id="cal-dialog-recovery"></div></div>${actions ? `<footer class="calendar-dialog-actions">${actions}</footer>` : ''}`;
      dialog.setAttribute('aria-describedby',header.context ? 'cal-dialog-context' : '');
      if(!dialog.open) {restoreFocus=doc.activeElement;dialog.showModal();}
      node(editor ? 'cal-dialog-step-title' : 'cal-dialog-title')?.focus();
    }
    function close() {if(busy || pending) return;dialog.close();editor=undefined;restoreFocus?.focus();}
    const field = (key,title,value,type='text',extra='',hint='') => `<label class="${type==='date' ? 'calendar-date-field' : 'calendar-field'}" for="cal-field-${key}">${title}<input id="cal-field-${key}" name="${key}" type="${type}" value="${escape(value)}" aria-describedby="cal-dialog-error${hint ? ` cal-field-${key}-hint` : ''}" ${extra}>${hint ? `<span id="cal-field-${key}-hint" class="calendar-field-hint">${hint}</span>` : ''}</label>`;
    function radioCards(key,legend,items,chosen,hidden=false) {
      return `<fieldset id="cal-field-${key}" class="calendar-radio-group" tabindex="-1" aria-describedby="cal-dialog-error"${hidden ? ' hidden' : ''}><legend>${legend}</legend><div class="calendar-radio-cards">${items.map(item=>`<label class="calendar-radio-card"><input type="radio" name="${key}" value="${escape(item.id)}"${String(item.id)===String(chosen) ? ' checked' : ''}><span class="calendar-radio-dot" aria-hidden="true"></span><span class="calendar-radio-copy"><span class="calendar-radio-title">${item.icon ? icon(item.icon) : ''}${escape(item.label)}</span>${item.description ? `<span class="calendar-radio-description">${escape(item.description)}</span>` : ''}</span></label>`).join('')}</div></fieldset>`;
    }
    function stepper(step) {
      return `<ol class="calendar-stepper" aria-label="Pasos de la configuración">${['Turno y vigencia','Horarios','Revisar','Confirmar'].map((name,index)=>`<li${step===index+1 ? ' aria-current="step"' : ''} class="${step>index+1 ? 'completed' : ''}">${step>index+1 ? `<button type="button" data-action="jump-step" data-id="${index+1}">` : '<span>'}<span class="calendar-step-number" aria-hidden="true">${step>index+1 ? icon('check') : index+1}</span><span>${name}<span class="sr-only">${step===index+1 ? ' (paso actual)' : step>index+1 ? ' (completado)' : ' (pendiente)'}</span></span>${step>index+1 ? '</button>' : '</span>'}</li>`).join('')}</ol>`;
    }
    const value = (key,fallback='') => node(`cal-field-${key}`)?.value ?? fallback;
    function summary(input) {
      return `<dl class="calendar-summary"><dt>${input.kind==='DATE' ? 'Fecha' : 'Rige desde'}</dt><dd>${short(input.date || input.effectiveFrom)}</dd><dt>Alcance</dt><dd>${escape(input.scopeType==='SCHOOL' ? 'Todo el colegio' : label(input.shiftId))}</dd>${input.kind==='DATE' ? `<dt>Clases</dt><dd>${input.isSchoolDay ? 'Sí, habrá clases' : 'No habrá clases'}</dd>` : `<dt>Apertura</dt><dd>${hours(input.openTime)}</dd><dt>Tardanza desde</dt><dd>${hours(input.lateFrom)}</dd><dt>Cierre</dt><dd>${hours(input.closeTime)}</dd>`}</dl>`;
    }
    function renderEditor() {
      const {step,input} = editor, isDate=input.kind==='DATE';let body='';
      const heading=text=>`<h3 id="cal-dialog-step-title" tabindex="-1">${text}</h3>`;
      const shifts=data.shifts.map(item=>({...item,description:isDate ? '' : `Horarios del turno ${item.label.toLowerCase().includes('tarde') ? 'tarde' : 'mañana'}.`}));
      if(step===1) body = `${heading(isDate ? 'Elige la fecha' : 'Turno y fecha de vigencia')}${!isDate ? `<p class="calendar-step-description">Elige el turno y la fecha desde la que se aplicará el horario de ingreso.</p>${radioCards('shiftId','Nivel y turno',shifts,input.shiftId)}` : ''}${field(isDate ? 'date' : 'effectiveFrom',`${isDate ? 'Fecha' : 'Rige desde'} <span aria-hidden="true">*</span>`,input.date || input.effectiveFrom,'date',`min="${data.schoolDay > data.academicYear.startDate ? data.schoolDay : data.academicYear.startDate}" max="${data.academicYear.endDate}" required`,isDate ? '' : 'Primera jornada en la que se aplicará la nueva versión. Escoge una fecha desde hoy en adelante.')}`;
      if(step===2) body = isDate ? `${heading('Define si habrá clases')}${radioCards('isSchoolDay','¿Habrá clases?',[{id:'true',label:'Sí, habrá clases',description:'Corresponde registrar la asistencia.',icon:'calendarCheck'},{id:'false',label:'No habrá clases',description:'No corresponde registrar asistencia.',icon:'calendarX'}],input.isSchoolDay == null ? '' : input.isSchoolDay)}` : `${heading('Horarios')}<p class="calendar-step-description">Ingresa las horas de ingreso definidas por el colegio.</p><section class="calendar-time-panel"><h4>${icon('clock')}Ingreso al colegio</h4><p>Configura apertura, tardanza y cierre de puerta. El aula no configura horarios ni puntualidad.</p><div class="calendar-time-fields">${[['openTime','Apertura del registro'],['lateFrom','Tardanza desde'],['closeTime','Cierre del registro']].map(([key,title]) => field(key,title,input[key] || '','time','required')).join('')}</div></section>`;
      if(step===3) body = isDate ? `${heading('Selecciona el alcance')}${radioCards('scopeType','¿A quiénes afecta?',[{id:'SCHOOL',label:'Todo el colegio',description:'Incluye ambos turnos.'},{id:'SHIFT',label:'Un turno',description:'Solo el turno que selecciones.'}],input.scopeType)}${radioCards('shiftId','Selecciona el turno',shifts,editor.shiftId,input.scopeType==='SCHOOL')}` : `${heading('Revisa los horarios propuestos')}${summary(input)}<p>Los registros anteriores conservan su historial. El nuevo horario no recalcula la asistencia.</p>`;
      if(step===4) {
        const proposal=editor.proposal;
        body=`${heading(isDate ? 'Revisa el cambio' : 'Confirmación')}${summary(input)}<p>Puerta y aula son controles independientes y no crean registros entre sí.</p><section class="calendar-impact"><h4>Impacto verificado</h4><p>${proposal.impact.gateDays} jornadas de puerta · ${proposal.impact.gateEntries} ingresos · ${proposal.impact.classSessions} sesiones de aula.</p>${!proposal.canCommit ? '<strong>Necesita revisión</strong><p>Ya existen registros de asistencia. No se aplicará el cambio. Escoge otra fecha.</p>' : '<p>La configuración se aplicará únicamente después de tu confirmación.</p>'}</section><label class="calendar-check"><input id="cal-field-confirmed" type="checkbox">Revisé el cambio y su alcance.</label>`;
      }
      showDialog(isDate ? 'Configurar fecha' : 'Configurar horarios',body,
        `${button('close','Cancelar',null,'quiet')}${step>1 ? button('previous',`${icon('back')}Atrás`,null,'secondary') : ''}${step===4 ? button('commit',`${icon('check')}Confirmar`,null,'primary',!editor.proposal.canCommit) : button('next',`${isDate ? step===3 ? 'Revisar cambio' : 'Continuar' : ['Continuar','Revisar propuesta','Continuar a la confirmación'][step-1]}${icon('next')}`,null,'primary')}`,
        {eyebrow:isDate ? '' : 'Horarios',context:isDate ? `Paso ${step} de 4 · ${['Fecha','Clases','Alcance','Revisión'][step-1]}` : `${escape(label(input.shiftId))} · rige desde ${short(input.effectiveFrom)}`,stepper:isDate ? '' : stepper(step)});
    }
    function openEditor(kind,id) {
      if(!data || busy || pending) return;
      if(kind==='DATE' && (id || selected)<data.schoolDay) {showDialog('Esta fecha ya pasó','<p>No se pueden configurar fechas anteriores. Escoge una fecha desde hoy en adelante.</p>',button('close','Entendido',null,'primary'));return;}
      if(!data.shifts.length) {notice('No hay turnos activos para este colegio.',true);return;}
      editor={step:1,shiftId:id && kind==='SCHEDULE' ? id : shiftId,input:kind==='DATE' ? {kind,date:id || selected,scopeType:'SHIFT',shiftId,isSchoolDay:null,expectedRevision:data.revision} : {kind,shiftId:id || shiftId,effectiveFrom:data.schoolDay,openTime:'',lateFrom:'',closeTime:'',expectedRevision:data.revision}};
      renderEditor();
    }
    function rememberFields() {
      const {input,step}=editor;
      if(step===1) {const key=input.kind==='DATE' ? 'date' : 'effectiveFrom';input[key]=value(key,input[key]);}
      if(step===2 && input.kind==='SCHEDULE') for(const key of ['openTime','lateFrom','closeTime']) input[key]=value(key,input[key]);
    }
    function capture() {
      const {input,step}=editor,isDate=input.kind==='DATE';
      rememberFields();
      if(step===1) {
        const key=isDate ? 'date' : 'effectiveFrom';
        if(!date(input[key])) return 'Elige una fecha válida.';
        if(input[key]<data.schoolDay) return 'Esta fecha ya pasó. Escoge una fecha desde hoy en adelante.';
        if(input[key]<data.academicYear.startDate || input[key]>data.academicYear.endDate) return 'Elige una fecha dentro del año escolar.';
      }
      if(step===2 && isDate && typeof input.isSchoolDay!=='boolean') return 'Indica si habrá clases.';
      if(step===2 && !isDate) {
        for(const key of ['openTime','lateFrom','closeTime']) input[key]=value(key,input[key]);
        if(!['openTime','lateFrom','closeTime'].every(key=>time(input[key])) || !(input.openTime<input.lateFrom && input.lateFrom<=input.closeTime)) return 'La apertura debe ser anterior a la tardanza y la tardanza no puede superar el cierre.';
      }
      if(step===3 && isDate) {if(input.scopeType==='SHIFT') input.shiftId=editor.shiftId;else delete input.shiftId;}
      if((!isDate || input.scopeType==='SHIFT') && !data.shifts.some(item=>item.id===input.shiftId)) return 'Selecciona un turno configurado.';
    }
    function lock(locked) {
      busy=locked;dialog.setAttribute('aria-busy',String(locked));
      dialog.querySelectorAll('button,input,select').forEach(item=>{item.disabled=locked || !!pending && item.dataset.action!=='recover';});
      if(!locked && editor?.step===4 && !editor.proposal.canCommit) {const commit=dialog.querySelector('[data-action="commit"]');if(commit) commit.disabled=true;}
    }
    async function runPending() {
      if(!pending || busy) return;const running=pending;lock(true);
      try {
        const result=await running.operation.run();if(disposed || pending!==running) return;
        pending=undefined;
        if(running.kind==='preview') {editor.proposal=result;editor.step=4;lock(false);renderEditor();}
        else {const kind=editor.input.kind;busy=false;close();node('cal-notice').hidden=true;showSuccess(kind);await reload();}
      } catch(error) {if(disposed || pending!==running) return;if(!error.ambiguous) pending=undefined;report(error);}
      finally {if(!disposed) lock(false);}
    }
    async function next() {
      if(!editor || busy || pending) return;
      const error=capture();if(error) {node('cal-dialog-error').textContent=error;node('cal-dialog-error').setAttribute('tabindex','-1');node('cal-dialog-error').focus();return;}
      if(editor.step<3) {editor.step++;renderEditor();return;}
      editor.input.expectedRevision=data.revision;
      pending={kind:'preview',operation:api.preview(editor.input)};await runPending();
    }
    async function commit() {
      if(!editor?.proposal || !editor.proposal.canCommit || busy || pending) return;
      if(!node('cal-field-confirmed').checked) {node('cal-dialog-error').textContent='Confirma que revisaste el cambio y su alcance.';return;}
      if(Date.parse(editor.proposal.expiresAt)<=Date.now()) {report(failure('conflict',{code:'PREVIEW_EXPIRED'}));return;}
      pending={kind:'commit',operation:api.commit(editor.proposal)};await runPending();
    }
    function history() {
      if(!data || busy || pending) return;
      showDialog('Historial de versiones',data.history.length ? `<ol class="calendar-history">${data.history.map(item=>`<li><h3>Versión ${item.result.revision}</h3><p>${escape(item.author)} · ${escape(new Date(item.committedAt).toLocaleString('es-PE',{timeZone:'America/Lima'}))}</p>${summary(item.input)}</li>`).join('')}</ol>` : '<p>Sin versiones todavía. La primera versión se crea al confirmar la configuración inicial.</p>',button('close','Cerrar',null,'secondary'));
    }
    async function onClick(event) {
      const target=event.target.closest('[data-action]');if(!target || target.disabled || disposed) return;
      const {action,id}=target.dataset;
      if(success.open) return;
      if(action==='close') return close();if(action==='recover') return runPending();
      if(busy || pending) return;
      if(action==='reload') return reload();if(action==='history') return history();
      if(action==='configure-date') return openEditor('DATE',id);if(action==='configure-schedule') return openEditor('SCHEDULE',id);
      if(action==='next') return next();if(action==='commit') return commit();
      if(action==='previous' && editor) {rememberFields();editor.step=Math.max(1,editor.step-1);editor.proposal=undefined;return renderEditor();}
      if(action==='jump-step' && editor && Number(id)>=1 && Number(id)<editor.step) {rememberFields();editor.step=Number(id);editor.proposal=undefined;return renderEditor();}
      if(action==='refresh-preview' && editor) {const loaded=await reload();if(!loaded || !data || !editor) return;editor.step=3;renderEditor();return next();}
      if(!data) return;
      if(action==='shift' && data.shifts.some(item=>item.id===id)) {shiftId=id;renderData();}
      if(action==='select-date') {selected=id;renderGrid();renderDetail();}
      if(action==='agenda-date') {selected=id;await reload(id.slice(0,7));}
      if(action==='today') {selected=data.schoolDay;await reload(data.schoolDay.slice(0,7));}
      if(['previous-month','next-month'].includes(action)) {
        const targetMonth=new Date(`${data.month}-01T12:00:00Z`);targetMonth.setUTCMonth(targetMonth.getUTCMonth()+(action==='next-month' ? 1 : -1));
        const nextMonth=targetMonth.toISOString().slice(0,7);if(nextMonth>=data.academicYear.startDate.slice(0,7) && nextMonth<=data.academicYear.endDate.slice(0,7)) await reload(nextMonth);
      }
    }
    function onChange(event) {
      if(!editor || busy || pending) return;
      const {name,value:chosen,type,checked}=event.target,input=editor.input;
      if(type!=='radio' || !checked) return;
      if(name==='isSchoolDay' && editor.step===2 && input.kind==='DATE' && ['true','false'].includes(chosen)) input.isSchoolDay=chosen==='true';
      if(name==='shiftId' && ((editor.step===1 && input.kind==='SCHEDULE') || (editor.step===3 && input.scopeType==='SHIFT')) && data.shifts.some(item=>item.id===chosen)) {editor.shiftId=chosen;input.shiftId=chosen;}
      if(name==='scopeType' && editor.step===3 && input.kind==='DATE' && ['SCHOOL','SHIFT'].includes(chosen)) {
        input.scopeType=chosen;if(chosen==='SCHOOL') delete input.shiftId;else input.shiftId=editor.shiftId;
        node('cal-field-shiftId').hidden=chosen==='SCHOOL';
      }
    }
    async function onKey(event) {
      const target=event.target.closest('[data-action="select-date"]');if(!target || !data || busy || success.open) return;
      const current=target.dataset.id,weekday=(new Date(current).getUTCDay()+6)%7;
      let next;const offsets={ArrowLeft:-1,ArrowRight:1,ArrowUp:-7,ArrowDown:7,Home:-weekday,End:6-weekday};
      if(Object.hasOwn(offsets,event.key)) next=addDays(current,offsets[event.key]);
      else if(['PageUp','PageDown'].includes(event.key)) {const result=new Date(`${current}T12:00:00Z`),number=result.getUTCDate();result.setUTCDate(1);result.setUTCMonth(result.getUTCMonth()+(event.key==='PageDown' ? 1 : -1));const last=new Date(Date.UTC(result.getUTCFullYear(),result.getUTCMonth()+1,0)).getUTCDate();result.setUTCDate(Math.min(number,last));next=result.toISOString().slice(0,10);}
      if(!next) return;event.preventDefault();
      if(next<data.academicYear.startDate || next>data.academicYear.endDate) return;
      if(next.slice(0,7)!==data.month) await reload(next.slice(0,7),next);else renderGrid(next);
    }
    function onCancel(event) {event.preventDefault();close();}
    function onSuccessCancel(event) {event.preventDefault();dismissSuccess();}
    root.addEventListener('click',onClick);root.addEventListener('change',onChange);root.addEventListener('keydown',onKey);dialog.addEventListener('cancel',onCancel);success.addEventListener('cancel',onSuccessCancel);
    const ready=reload();
    return {ready,reload:()=>reload(),updateContext(day) {if(data && day>data.schoolDay && !busy && !pending) return reload();},dispose() {disposed=true;++generation;reads?.abort();pending=undefined;dismissSuccess(false);dialog.close();root.removeEventListener('click',onClick);root.removeEventListener('change',onChange);root.removeEventListener('keydown',onKey);dialog.removeEventListener('cancel',onCancel);success.removeEventListener('cancel',onSuccessCancel);root.innerHTML='';}};
  }
  return {createClient,mount};
})();
