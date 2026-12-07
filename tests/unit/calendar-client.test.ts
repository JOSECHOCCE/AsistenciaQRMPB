import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import { describe, expect, it, vi } from 'vitest';

const schoolId = '00000000-0000-4000-8000-000000000001';
const shiftId = '00000000-0000-4000-8000-000000000002';
const otherShift = '00000000-0000-4000-8000-000000000003';
const proposalId = '00000000-0000-4000-8000-000000000004';
const schedule = { id:proposalId,shiftId,effectiveFrom:'2026-03-01',effectiveTo:null,openTime:'07:10:00',lateFrom:'07:55:00',closeTime:'09:15:00',version:1,status:'ACTIVE' };
function snapshot() {
  const days = Array.from({length:31},(_,index) => ({date:`2026-05-${String(index+1).padStart(2,'0')}`,isSchoolDay:true,dayType:'REGULAR',reason:null as string | null,overrideId:null,precedence:null}));
  return { schoolId,schoolDay:'2026-05-14',month:'2026-05',revision:0,academicYear:{id:schoolId,name:'2026',startDate:'2026-03-01',endDate:'2026-12-20'},
    shifts:[{id:shiftId,label:'Primaria · Mañana',days,current:schedule,upcoming:[{...schedule,effectiveFrom:'2026-06-01',openTime:'08:00:00'}],agenda:[]},
      {id:otherShift,label:'Secundaria · Tarde',days,current:null,upcoming:[],agenda:[]}],schedules:[schedule],history:[] };
}
const dateInput = {kind:'DATE',date:'2026-05-15',scopeType:'SHIFT',shiftId,isSchoolDay:false,expectedRevision:0};
function preview(input = dateInput, extra = {}) { return {id:proposalId,state:'PREVIEW',revision:0,input,before:[],impact:{gateDays:0,gateEntries:0,classSessions:0,from:input.date,to:input.date},expiresAt:'2099-01-01T00:00:00Z',canCommit:true,...extra}; }
async function model(browser = {}) {
  const context:any = { URL,URLSearchParams,AbortController,Date,crypto:{randomUUID:vi.fn(() => proposalId)},window:{setTimeout:(...args:any[])=>setTimeout(...args as [any,number]),clearTimeout:(id:any)=>clearTimeout(id),...browser} };
  runInNewContext(await readFile('public/workspace/calendar.js','utf8'),context);
  return context.SchoolCalendar;
}
function dom() {
  const nodes = new Map<string,any>();
  function get(id:string):any {
    if (nodes.has(id)) return nodes.get(id);
    const handlers:Record<string,any> = {};
    const node:any = {id,value:'',checked:false,innerHTML:'',textContent:'',hidden:false,disabled:false,open:false,dataset:{},attributes:{},focus:vi.fn(),
      addEventListener:(type:string,handler:any) => { handlers[type]=handler; },removeEventListener:vi.fn(),setAttribute:(key:string,value:string) => { node.attributes[key]=value; },
      querySelector:(selector:string) => selector.startsWith('#') ? get(selector.slice(1)) : null,querySelectorAll:(selector:string) => selector==='button,input,select' ? [...nodes.values()].filter(item=>item.id.startsWith('cal-field-') || item.dataset.action) : [],showModal:() => {node.open=true;},close:() => {node.open=false;},
      fire:(type:string,event:any={}) => handlers[type]?.({preventDefault:vi.fn(),target:node,...event})};
    nodes.set(id,node);
    let html='';
    Object.defineProperty(node,'innerHTML',{get:()=>html,set:(value:string)=>{
      html=value;
      for(const match of value.matchAll(/<input\b[^>]*\bid="([^"]+)"[^>]*>/g)) {
        const input=get(match[1]);input.value=match[0].match(/\bvalue="([^"]*)"/)?.[1] ?? '';input.checked=/\bchecked\b/.test(match[0]);input.disabled=/\bdisabled\b/.test(match[0]);
      }
    }});
    return node;
  }
  const root=get('root'),opener={focus:vi.fn()},doc={activeElement:opener};
  return {root,doc,get,opener,choose:(name:string,value:string) => root.fire('change',{target:{name,value,type:'radio',checked:true}}),click:(action:string,id?:string) => root.fire('click',{target:{closest:() => ({dataset:{action,id},disabled:false})}})};
}
function server(extra?:(url:string,options:any) => Response|Promise<Response>|undefined) {
  return vi.fn(async(url:string,options:any) => extra?.(url,options) ?? (options.method==='POST'
    ? Response.json(url.includes('reconciliation-preview') ? preview(JSON.parse(options.body)) : {status:'OK',id:proposalId,revision:1}) : Response.json(snapshot())));
}

describe('ST04 authenticated calendar client',() => {
  it('reads private school-scoped calendar data and rejects incomplete or foreign responses',async() => {
    const calendar=await model(), fetcher=server(), api=calendar.createClient(fetcher,schoolId);
    expect(await api.load('2026-05')).toEqual(snapshot());
    expect(fetcher.mock.calls[0][0]).toBe(`/api/v1/calendar?schoolId=${schoolId}&month=2026-05`);
    expect(fetcher.mock.calls[0][1]).toMatchObject({method:'GET',credentials:'same-origin',cache:'no-store'});
    for (const bad of [{...snapshot(),schoolId:otherShift},{...snapshot(),shifts:[{id:shiftId,label:'Missing days'}]},{}]) {
      await expect(calendar.createClient(vi.fn(async()=>Response.json(bad)),schoolId).load()).rejects.toMatchObject({state:'unavailable'});
    }
  });
  it('distinguishes denied, expired, unavailable and offline reads from empty configuration',async() => {
    const calendar=await model();
    for(const [status,state] of [[401,'expired'],[403,'forbidden'],[503,'unavailable']] as const)
      await expect(calendar.createClient(vi.fn(async()=>Response.json({error:{}},{status})),schoolId).load()).rejects.toMatchObject({state});
    await expect(calendar.createClient(vi.fn(async()=>{throw new TypeError();}),schoolId).load()).rejects.toMatchObject({state:'offline'});
  });
  it('reuses the exact idempotent commit after an uncertain response and checks its acknowledgement',async() => {
    const calendar=await model();let calls=0;
    const fetcher=server((_url,options) => {if(options.method==='POST' && ++calls===1) throw new TypeError(); return undefined;});
    const api=calendar.createClient(fetcher,schoolId), operation=api.commit(preview());
    await expect(operation.run()).rejects.toMatchObject({state:'offline',ambiguous:true});
    expect(await operation.run()).toEqual({status:'OK',id:proposalId,revision:1});
    expect(fetcher.mock.calls[0]).toEqual(fetcher.mock.calls[1]);
    expect(fetcher.mock.calls[0][0]).toBe(`/api/v1/calendar/reconciliations?schoolId=${schoolId}`);
    expect(JSON.parse(fetcher.mock.calls[0][1].body)).toEqual({proposalId,expectedRevision:0,confirmed:true});
    const invalid=calendar.createClient(vi.fn(async()=>Response.json({status:'OK',id:otherShift,revision:1})),schoolId);
    await expect(invalid.commit(preview()).run()).rejects.toMatchObject({state:'unavailable',ambiguous:true});
  });
  it('renders current hours for both shifts, distinct future changes and historic read-only dates',async() => {
    const calendar=await model(),ui=dom();const page=calendar.mount({...ui,schoolId,day:'1900-01-01',fetcher:server()});await page.ready;
    expect(ui.get('cal-schedules').innerHTML).toContain('07:10');expect(ui.get('cal-schedules').innerHTML).toContain('Sin horario configurado');
    expect(ui.get('cal-schedules').innerHTML).toContain('Cambio programado');
    await ui.click('select-date','2026-05-13');
    expect(ui.get('cal-detail').innerHTML).toContain('Solo consulta');expect(ui.get('cal-detail').innerHTML).not.toContain('data-action="configure-date"');
    await ui.click('configure-date','2026-05-13');expect(ui.get('cal-dialog').innerHTML).toContain('Esta fecha ya pasó');
  });
  it('restores approved schedule shift cards, header stepper and authoritative default date',async() => {
    const calendar=await model(),ui=dom(),fetcher=server();const page=calendar.mount({...ui,schoolId,day:'1900-01-01',fetcher});await page.ready;
    await ui.click('select-date','2026-05-20');await ui.click('configure-schedule',otherShift);
    const html=ui.get('cal-dialog').innerHTML;
    expect(html).toContain('aria-label="Pasos de la configuración"');expect(html).toContain('aria-current="step"');
    expect(html).toContain('Turno y fecha de vigencia');expect(html).toContain('Horarios del turno mañana.');expect(html).toContain('Horarios del turno tarde.');
    expect(html).toContain(`name="shiftId" value="${otherShift}" checked`);expect(html).not.toContain('<select');
    expect(html).toContain('value="2026-05-14"');expect(html).toContain('calendar-date-field');
    expect(html).toContain('data-action="close"');expect(html).toContain('Cancelar');expect(ui.get('cal-dialog-step-title').focus).toHaveBeenCalled();
    ui.get('cal-field-effectiveFrom').value='';await ui.click('next');expect(ui.get('cal-dialog-error').textContent).toContain('fecha válida');
    ui.get('cal-field-effectiveFrom').value='2026-05-14';
    await ui.click('next');ui.get('cal-field-openTime').value='13:00';ui.get('cal-field-lateFrom').value='13:30';ui.get('cal-field-closeTime').value='14:00';
    await ui.click('next');await ui.click('next');
    expect(JSON.parse(fetcher.mock.calls.find(([url])=>url.includes('reconciliation-preview'))![1].body)).toMatchObject({shiftId:otherShift,effectiveFrom:'2026-05-14'});
    page.dispose();
  });
  it('restores approved date radio cards and retains choices and date when moving backward',async() => {
    const calendar=await model(),ui=dom();const page=calendar.mount({...ui,schoolId,fetcher:server()});await page.ready;
    await ui.click('configure-date','2026-05-15');
    expect(ui.get('cal-dialog').innerHTML).toMatch(/Configurar fecha[\s\S]*Paso 1 de 4 · Fecha[\s\S]*Elige la fecha/);
    expect(ui.get('cal-dialog').innerHTML).toContain('calendar-date-field');
    ui.get('cal-field-date').value='2026-05-18';await ui.click('next');
    expect(ui.get('cal-dialog').innerHTML).toContain('Corresponde registrar la asistencia.');expect(ui.get('cal-dialog').innerHTML).toContain('No corresponde registrar asistencia.');
    expect(ui.get('cal-dialog').innerHTML).not.toContain('<select');await ui.choose('isSchoolDay','false');await ui.click('next');
    expect(ui.get('cal-dialog').innerHTML).toContain('Incluye ambos turnos.');expect(ui.get('cal-dialog').innerHTML).toContain('Solo el turno que selecciones.');
    await ui.choose('scopeType','SCHOOL');expect(ui.get('cal-field-shiftId').hidden).toBe(true);
    await ui.choose('scopeType','SHIFT');expect(ui.get('cal-field-shiftId').hidden).toBe(false);
    await ui.choose('shiftId',otherShift);await ui.click('previous');
    expect(ui.get('cal-dialog').innerHTML).toContain('name="isSchoolDay" value="false" checked');await ui.click('previous');
    expect(ui.get('cal-dialog').innerHTML).toContain('value="2026-05-18"');expect(ui.get('cal-dialog-step-title').focus).toHaveBeenCalled();
    await ui.click('next');await ui.click('next');
    expect(ui.get('cal-dialog').innerHTML).toContain(`name="shiftId" value="${otherShift}" checked`);page.dispose();
  });
  it('shows clean ordinary calendar numbers with approved status icons and named exceptional dates',async() => {
    const calendar=await model(),ui=dom(),data=snapshot();
    data.shifts[0].days[0]={...data.shifts[0].days[0],isSchoolDay:false,dayType:'HOLIDAY',reason:'Día del Trabajo'};
    data.shifts[0].days[1]={...data.shifts[0].days[1],isSchoolDay:false,dayType:'WEEKEND'};
    const page=calendar.mount({...ui,schoolId,fetcher:vi.fn(async()=>Response.json(data))});await page.ready;
    const html=ui.get('cal-grid').innerHTML;
    expect(html).not.toContain('calendar-day-status');expect(html).toContain('calendar-day-mark');
    expect(html).toMatch(/class="calendar-day holiday"[^>]*aria-label="[^"]*Feriado[^"]*Día del Trabajo/);
    expect(html).toMatch(/class="calendar-day off"[^>]*aria-label="[^"]*Sin clases/);
    expect(html).toContain('data-icon="book"');expect(html).toContain('data-icon="flag"');expect(html).toContain('data-icon="minus"');
    expect(html).toContain('<span class="calendar-day-reason">Día del Trabajo</span>');page.dispose();
  });
  it('uses the approved four-step date form and never claims success before server commit',async() => {
    const calendar=await model(),ui=dom();let release:any;
    const fetcher=server((url,options) => url.includes('/reconciliations?') ? new Promise(resolve=>{release=resolve;}) : undefined);
    const page=calendar.mount({...ui,schoolId,fetcher});await page.ready;
    await ui.click('configure-date','2026-05-15');
    ui.get('cal-field-date').value='2026-05-15';await ui.click('next');
    expect(ui.get('cal-dialog').innerHTML).toContain('Define si habrá clases');
    await ui.choose('isSchoolDay','false');await ui.click('next');
    await ui.choose('scopeType','SHIFT');await ui.choose('shiftId',shiftId);await ui.click('next');
    expect(ui.get('cal-dialog').innerHTML).toContain('Revisa el cambio');
    const writes=fetcher.mock.calls.filter(([,options])=>options.method==='POST');
    expect(JSON.parse(writes[0][1].body)).toEqual(dateInput);expect(ui.get('cal-dialog').innerHTML).not.toMatch(/name="reason"|guardada correctamente/);
    expect(ui.get('cal-success').open).toBe(false);
    ui.get('cal-field-confirmed').checked=true;const committed=ui.click('commit');
    expect(ui.get('cal-success').open).toBe(false);
    release(Response.json({status:'OK',id:proposalId,revision:1}));await committed;
    expect(ui.get('cal-success').open).toBe(true);expect(ui.get('cal-success').innerHTML).toContain('Fecha configurada con éxito');
    expect(ui.get('cal-success').innerHTML).toContain('success-feedback-confetti');expect(ui.get('cal-dialog').open).toBe(false);page.dispose();
  });
  it('plays approved brief schedule confirmation only after commit and cleans audio, timers and focus',async() => {
    vi.useFakeTimers();
    try {
      const notes:any[]=[],audio:any={state:'running',currentTime:0,destination:{},resume:vi.fn(async()=>{}),close:vi.fn(async()=>{}),
        createOscillator:vi.fn(()=>{const note={frequency:{value:0},connect:vi.fn(),start:vi.fn(),stop:vi.fn()};notes.push(note);return note;}),
        createGain:vi.fn(()=>({gain:{setValueAtTime:vi.fn(),exponentialRampToValueAtTime:vi.fn()},connect:vi.fn()}))};
      const AudioContext=vi.fn(function(){return audio;});
      const calendar=await model({AudioContext}),ui=dom();const page=calendar.mount({...ui,schoolId,fetcher:server()});await page.ready;
      await ui.click('configure-schedule',shiftId);await ui.click('next');
      ui.get('cal-field-openTime').value='07:00';ui.get('cal-field-lateFrom').value='08:00';ui.get('cal-field-closeTime').value='09:00';await ui.click('next');await ui.click('next');
      expect(AudioContext).not.toHaveBeenCalled();expect(ui.get('cal-success').open).toBe(false);
      ui.get('cal-field-confirmed').checked=true;await ui.click('commit');
      expect(ui.get('cal-success').innerHTML).toContain('Horario de ingreso configurado con éxito');expect(AudioContext).toHaveBeenCalledTimes(1);
      expect(notes.map(note=>note.frequency.value)).toEqual([659.25,987.77]);expect(ui.get('cal-success-message').focus).toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(2800);expect(ui.get('cal-success').open).toBe(false);expect(ui.opener.focus).toHaveBeenCalled();
      expect(audio.close).toHaveBeenCalled();expect(vi.getTimerCount()).toBe(0);page.dispose();
    } finally {vi.useRealTimers();}
  });
  it('keeps success visible without audio support and cancels its timer when disposed',async() => {
    vi.useFakeTimers();
    try {
      const calendar=await model(),ui=dom();const page=calendar.mount({...ui,schoolId,fetcher:server()});await page.ready;
      await ui.click('configure-date','2026-05-15');ui.get('cal-field-date').value='2026-05-15';await ui.click('next');await ui.choose('isSchoolDay','false');await ui.click('next');await ui.choose('scopeType','SCHOOL');await ui.click('next');
      ui.get('cal-field-confirmed').checked=true;await ui.click('commit');expect(ui.get('cal-success').open).toBe(true);
      page.dispose();expect(ui.get('cal-success').open).toBe(false);expect(vi.getTimerCount()).toBe(0);
      const css=await readFile('public/workspace/calendar.css','utf8');
      expect(css).toMatch(/success-feedback[\s\S]*width: min\(320px/);expect(css).toMatch(/prefers-reduced-motion: reduce[\s\S]*success-feedback-tick[\s\S]*stroke-dashoffset: 0/);
    } finally {vi.useRealTimers();}
  });
  it('shows real impact and refuses commit while attendance review is required',async() => {
    const calendar=await model(),ui=dom();const fetcher=server((url,options)=>url.includes('reconciliation-preview') ? Response.json(preview(JSON.parse(options.body),{canCommit:false,impact:{gateDays:1,gateEntries:3,classSessions:2,from:'2026-05-15',to:'2026-05-15'}})) : undefined);
    const page=calendar.mount({...ui,schoolId,fetcher});await page.ready;
    await ui.click('configure-date','2026-05-15');ui.get('cal-field-date').value='2026-05-15';await ui.click('next');
    await ui.choose('isSchoolDay','false');await ui.click('next');await ui.choose('scopeType','SCHOOL');await ui.click('next');
    expect(ui.get('cal-dialog').innerHTML).toContain('Necesita revisión');expect(ui.get('cal-dialog').innerHTML).toContain('3 ingresos');
    ui.get('cal-field-confirmed').checked=true;await ui.click('commit');
    expect(fetcher.mock.calls.filter(([url])=>url.includes('/reconciliations?'))).toHaveLength(0);
    expect(ui.get('cal-success').open).toBe(false);
  });
  it('validates schedule order then previews exact configured shift times without an invented reason',async() => {
    const calendar=await model(),ui=dom(),fetcher=server();const page=calendar.mount({...ui,schoolId,fetcher});await page.ready;
    await ui.click('configure-schedule',shiftId);await ui.choose('shiftId',shiftId);ui.get('cal-field-effectiveFrom').value='2026-06-01';await ui.click('next');
    ui.get('cal-field-openTime').value='09:00';ui.get('cal-field-lateFrom').value='08:00';ui.get('cal-field-closeTime').value='10:00';await ui.click('next');
    expect(ui.get('cal-dialog-error').textContent).toContain('apertura');
    ui.get('cal-field-openTime').value='07:00';await ui.click('next');await ui.click('next');
    const writes=fetcher.mock.calls.filter(([,options])=>options.method==='POST');
    expect(JSON.parse(writes[0][1].body)).toEqual({kind:'SCHEDULE',shiftId,effectiveFrom:'2026-06-01',openTime:'07:00',lateFrom:'08:00',closeTime:'10:00',expectedRevision:0});
  });
  it('clears protected data and aborts stale rendering after authorization loss or disposal',async() => {
    const calendar=await model(),ui=dom(),onAccessFailure=vi.fn();let denied=false;
    const fetcher=server(()=>denied ? Response.json({error:{}},{status:403}) : undefined);
    const page=calendar.mount({...ui,schoolId,fetcher,onAccessFailure});await page.ready;
    denied=true;await page.reload();expect(onAccessFailure).toHaveBeenCalledWith('forbidden');
    expect(ui.get('cal-schedules').innerHTML).toBe('');expect(ui.get('cal-grid').innerHTML).toBe('');
    page.dispose();expect(ui.root.innerHTML).toBe('');
  });
  it('rejects a new past-date input using the server day without issuing a preview',async() => {
    const calendar=await model(),ui=dom(),fetcher=server();const page=calendar.mount({...ui,schoolId,fetcher});await page.ready;
    await ui.click('configure-date');ui.get('cal-field-date').value='2026-05-13';await ui.click('next');
    expect(ui.get('cal-dialog-error').textContent).toContain('ya pasó');expect(fetcher.mock.calls.filter(([,options])=>options.method==='POST')).toHaveLength(0);
  });
  it('recovers an uncertain preview with the same frozen request and prevents closing it meanwhile',async() => {
    const calendar=await model(),ui=dom();let attempts=0;
    const fetcher=server((url,options)=>{if(url.includes('reconciliation-preview') && ++attempts===1) throw new TypeError('offline'); return undefined;});
    const page=calendar.mount({...ui,schoolId,fetcher});await page.ready;
    await ui.click('configure-date','2026-05-15');ui.get('cal-field-date').value='2026-05-15';await ui.click('next');
    await ui.choose('isSchoolDay','false');await ui.click('next');await ui.choose('scopeType','SCHOOL');await ui.click('next');
    expect(ui.get('cal-dialog-error').textContent).toContain('sin duplicarla');await ui.click('close');expect(ui.get('cal-dialog').open).toBe(true);
    expect(ui.get('cal-field-date').disabled).toBe(true);
    await ui.click('recover');const requests=fetcher.mock.calls.filter(([url])=>url.includes('reconciliation-preview'));
    expect(requests[0]).toEqual(requests[1]);expect(JSON.parse(requests[0][1].body)).not.toHaveProperty('shiftId');
    expect(ui.get('cal-dialog').innerHTML).toContain('Revisa el cambio');expect(ui.get('cal-notice').innerHTML).not.toContain('guardada');
  });
  it('keeps failed confirmations visible, refreshes revision before repreview, and does not invent success',async() => {
    const calendar=await model(),ui=dom();let changed=false;
    const fetcher=server((url,options)=>{
      if(url.includes('/reconciliations?')) {changed=true;return Response.json({error:{code:'VERSION_CONFLICT'}},{status:409});}
      if(options.method==='GET' && changed) return Response.json({...snapshot(),revision:1});
      if(url.includes('reconciliation-preview') && changed) {const input=JSON.parse(options.body);return Response.json({...preview(input),revision:1});}
    });
    const page=calendar.mount({...ui,schoolId,fetcher});await page.ready;
    await ui.click('configure-date','2026-05-15');ui.get('cal-field-date').value='2026-05-15';await ui.click('next');await ui.choose('isSchoolDay','false');await ui.click('next');await ui.choose('scopeType','SHIFT');await ui.choose('shiftId',shiftId);await ui.click('next');
    ui.get('cal-field-confirmed').checked=true;await ui.click('commit');expect(ui.get('cal-dialog-error').textContent).toContain('configuración cambió');expect(ui.get('cal-success').open).toBe(false);
    await ui.click('refresh-preview');const request=fetcher.mock.calls.filter(([url])=>url.includes('reconciliation-preview')).at(-1)!;
    expect(JSON.parse(request[1].body).expectedRevision).toBe(1);expect(ui.get('cal-dialog').innerHTML).toContain('Revisa el cambio');
  });
  it('escapes calendar reasons, shift labels and history author names at the HTML boundary',async() => {
    const calendar=await model(),ui=dom(),data=snapshot();
    data.shifts[0].label='<script>shift</script>';data.shifts[0].days[13].reason='<img src=x onerror=alert(1)>';
    (data.history as any[]).push({id:proposalId,author:'<svg onload=alert(1)>',committedAt:'2026-05-14T10:00:00Z',input:dateInput,result:{status:'OK',id:proposalId,revision:1}});
    const page=calendar.mount({...ui,schoolId,fetcher:vi.fn(async()=>Response.json(data))});await page.ready;
    expect(ui.get('cal-grid').innerHTML).toContain('&lt;img');expect(ui.get('cal-schedules').innerHTML).toContain('&lt;script&gt;');
    await ui.click('history');expect(ui.get('cal-dialog').innerHTML).toContain('&lt;svg');expect(ui.get('cal-dialog').innerHTML).not.toContain('<svg onload');
  });
  it('does not issue another preview when refreshing a conflicting change fails',async() => {
    const calendar=await model(),ui=dom();let failed=false;
    const fetcher=server((url,options)=>{
      if(url.includes('/reconciliations?')) {failed=true;return Response.json({error:{code:'VERSION_CONFLICT'}},{status:409});}
      if(options.method==='GET' && failed) return Response.json({error:{}},{status:503});
    });
    const page=calendar.mount({...ui,schoolId,fetcher});await page.ready;
    await ui.click('configure-date','2026-05-15');ui.get('cal-field-date').value='2026-05-15';await ui.click('next');await ui.choose('isSchoolDay','false');await ui.click('next');await ui.choose('scopeType','SHIFT');await ui.choose('shiftId',shiftId);await ui.click('next');
    ui.get('cal-field-confirmed').checked=true;await ui.click('commit');await ui.click('refresh-preview');
    expect(fetcher.mock.calls.filter(([url])=>url.includes('reconciliation-preview'))).toHaveLength(1);
    expect(ui.get('cal-dialog-error').textContent).toContain('No pudimos');
  });
});
