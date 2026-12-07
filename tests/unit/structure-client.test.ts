import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import { describe, expect, it, vi } from 'vitest';

const schoolId = '00000000-0000-4000-8000-000000000001';
const year = { id:'year',name:'2026',startDate:'2026-03-01',endDate:'2026-12-20',status:'OPEN',version:1 };
const config = { name:'Synthetic school',timezone:'America/Lima',supportContact:'',version:1 };
const catalog = [
  {id:'level',kind:'LEVEL',name:'Primaria',parentId:null,active:true,version:1},
  {id:'grade',kind:'GRADE',name:'Primero',parentId:'level',active:true,version:1},
  {id:'shift',kind:'SHIFT',name:'Mañana',parentId:'level',active:true,version:1},
  {id:'room',kind:'ROOM',name:'Salón seguro',parentId:null,active:true,version:1},
  {id:'section',kind:'SECTION',name:'A',parentId:'grade',academicYearId:'year',shiftId:'shift',active:true,version:1},
];
const assignments = [
  {id:'old',sectionId:'section',roomId:'old-room',shiftId:'shift',validFrom:'2026-03-01',validTo:null,endedAt:'2026-03-02T12:00:00Z',version:2},
  {id:'current',sectionId:'section',roomId:'room',shiftId:'shift',validFrom:'2026-03-02',validTo:null,endedAt:null,version:1},
];
function fetchData(url: string) {
  const parsed = new URL(url,'https://school.test');
  if (parsed.pathname.endsWith('/school/config')) return Response.json(config);
  if (parsed.pathname.endsWith('/academic-years')) return Response.json({items:[year],nextCursor:null});
  if (parsed.pathname.endsWith('/room-assignments')) return Response.json({items:assignments,nextCursor:null});
  return Response.json({items:catalog.filter(item => item.kind === parsed.searchParams.get('kind')),nextCursor:null});
}
async function module() {
  const context: any = { URL,URLSearchParams,AbortController,Date,crypto:{randomUUID:vi.fn(() => '00000000-0000-4000-8000-000000000099')} };
  runInNewContext(await readFile('public/workspace/structure.js','utf8'),context);
  return context.SchoolStructure;
}

// A minimal DOM boundary: the shipped callbacks render HTML and read actual form values.
function dom() {
  const nodes = new Map<string,any>();
  const opener={focus:vi.fn()};
  const root: any = node('root');
  function node(id: string) {
    const handlers: Record<string,any> = {};
    const item: any = {id,innerHTML:'',textContent:'',value:'',checked:false,disabled:false,hidden:false,open:false,dataset:{},attributes:{},focus:vi.fn(),
      addEventListener:(type:string,fn:any) => {handlers[type]=fn;},removeEventListener:vi.fn(),
      setAttribute:(key:string,value:string) => {item.attributes[key]=value;},removeAttribute:(key:string) => {delete item.attributes[key];},
      showModal:() => {item.open=true;},close:() => {item.open=false;},checkValidity:() => true,reportValidity:vi.fn(),
      querySelector:(selector:string) => selector.startsWith('#') ? get(selector.slice(1)) : selector==='input,select,button' ? get('st-first-control') : selector.includes('[name=') ? get(`st-field-${selector.match(/name="([^"]+)/)?.[1]}`) : null,
      querySelectorAll:(selector:string) => selector==='button' ? [get('st-save-button')] : [],contains:() => true,
      fire:(type:string,event:any = {}) => handlers[type]?.({preventDefault:vi.fn(),target:item,...event}),
    };
    nodes.set(id,item);return item;
  }
  function get(id:string) {return nodes.get(id) || node(id);}
  const doc: any = {activeElement:opener,getElementById:get,addEventListener:vi.fn(),removeEventListener:vi.fn()};
  root.querySelector = (selector:string) => get(selector.slice(1));
  return {root,doc,get,opener,click:(action:string,id?:string) => root.fire('click',{target:{closest:() => ({dataset:{action,id},disabled:false})}})};
}

describe('ST03 real structure client',() => {
  it('reads every catalog page with private same-origin school scope',async () => {
    const model=await module();
    const fetcher=vi.fn((url:string) => {
      const parsed=new URL(url,'https://school.test');
      if(parsed.searchParams.get('kind')==='SECTION') return Promise.resolve(Response.json({items:parsed.searchParams.has('cursor') ? [catalog[4]] : [],nextCursor:parsed.searchParams.has('cursor') ? null : 'next'}));
      return Promise.resolve(fetchData(url));
    });
    const api=model.createClient(fetcher,schoolId);
    const data=await api.load();
    expect(data.catalogs.SECTION).toEqual([catalog[4]]);
    expect(fetcher.mock.calls.some(([url]) => new URL(url,'https://school.test').searchParams.get('cursor')==='next')).toBe(true);
    for(const [url,options] of fetcher.mock.calls as any) {
      expect(new URL(url,'https://school.test').searchParams.get('schoolId')).toBe(schoolId);
      expect(options).toMatchObject({credentials:'same-origin',cache:'no-store',method:'GET'});
    }
  });
  it('distinguishes failed reads, offline, expired, forbidden and invalid data from empty data',async () => {
    const model=await module();
    for(const [status,state] of [[401,'expired'],[403,'forbidden'],[503,'unavailable']] as const) {
      await expect(model.createClient(vi.fn(async()=>Response.json({error:{message:'private SQL'}},{status})),schoolId).load()).rejects.toMatchObject({state});
    }
    await expect(model.createClient(vi.fn(async()=>{throw Error('offline');}),schoolId).load()).rejects.toMatchObject({state:'offline'});
    await expect(model.createClient(vi.fn(async()=>Response.json({items:'bad'})),schoolId).load()).rejects.toMatchObject({state:'unavailable'});
    expect((await model.createClient(vi.fn(async(url:string)=>fetchData(url)),schoolId).load()).years).toEqual([year]);
  });
  it('retains identical request bytes and UUID after ambiguous failure and creates a new key for changed operations',async () => {
    const model=await module();let key=0;
    const fetcher=vi.fn().mockRejectedValueOnce(new TypeError('offline')).mockImplementation(async()=>Response.json({status:'OK'}));
    const api=model.createClient(fetcher,schoolId,()=>`00000000-0000-4000-8000-${String(++key).padStart(12,'0')}`);
    const operation=api.operation('POST','/room-assignments',{sectionId:'section',roomId:'room',shiftId:'shift',validFrom:'2026-03-01',validTo:null});
    await expect(operation.run()).rejects.toMatchObject({ambiguous:true});
    expect(await operation.run()).toEqual({status:'OK'});
    expect(fetcher.mock.calls[0][1].body).toBe(fetcher.mock.calls[1][1].body);
    expect(fetcher.mock.calls[0][1].headers['Idempotency-Key']).toBe(fetcher.mock.calls[1][1].headers['Idempotency-Key']);
    await api.operation('POST','/room-assignments',{roomId:'different'}).run();
    expect(fetcher.mock.calls[2][1].headers['Idempotency-Key']).not.toBe(fetcher.mock.calls[0][1].headers['Idempotency-Key']);
  });
  it('renders current assignment by identity, escapes catalog names and retains full ended history',async () => {
    const model=await module();const ui=dom();
    const fetcher=vi.fn(async(url:string)=>fetchData(url));
    const page=model.mount({...ui,schoolId,day:'2026-04-01',fetcher});await page.ready;
    expect(ui.get('st-table').innerHTML).toContain('Salón seguro');
    expect(ui.get('st-table').innerHTML).not.toContain('old-room');
    await ui.click('room','section');
    expect(ui.get('st-dialog').innerHTML).toContain('Finalizada');
    expect(ui.get('st-dialog').innerHTML).toContain('2026-03-01');
    expect(model.escape('<script>')).toBe('&lt;script&gt;');
  });
  it('keeps reads failing visibly and discards stale responses after disposal',async () => {
    const model=await module();const ui=dom();
    const failed=model.mount({...ui,schoolId,day:'2026-04-01',fetcher:vi.fn(async()=>Response.json({error:{}},{status:503}))});await failed.ready;
    expect(ui.get('st-notice').innerHTML).toContain('No pudimos');
    expect(ui.get('st-table').innerHTML).not.toContain('Aún no hay secciones');
    let finish!:any;const pending=new Promise(resolve=>{finish=resolve;});const later=dom();
    const page=model.mount({...later,schoolId,day:'2026-04-01',fetcher:vi.fn(()=>pending)});page.dispose();
    const before=later.root.innerHTML;finish(Response.json(config));await page.ready;
    expect(later.root.innerHTML).toBe(before);expect(later.get('st-table').innerHTML).toBe('');
  });
  it('maps business and field failures to safe actionable copy without exposing server strings',async () => {
    const model=await module();
    for(const [code,copy] of [['STRUCTURE_DUPLICATE','Ya existe'],['ROOM_OCCUPIED','ocupado'],['YEAR_CLOSED','cerrado'],['VERSION_CONFLICT','Otra persona'],['DATA_IN_USE','historial'],['VALIDATION_ERROR','datos']]) {
      const api=model.createClient(vi.fn(async()=>Response.json({error:{code,message:'secret SQL stack'}},{status:409})),schoolId);
      try {await api.operation('POST','/structure',{name:'A'}).run();throw Error('expected rejection');}
      catch(error:any) {expect(model.message(error)).toContain(copy);expect(model.message(error)).not.toContain('SQL');}
    }
  });
  it('reviews form values before writing and displays success only after committed response',async () => {
    const model=await module();const ui=dom();let finish!:any;const committed=new Promise(resolve=>{finish=resolve;});
    const fetcher=vi.fn((url:string,options:any)=>options.method==='POST' ? committed : Promise.resolve(fetchData(url)));
    const page=model.mount({...ui,schoolId,day:'2026-04-01',fetcher});await page.ready;
    await ui.click('create-section');
    ui.get('st-field-name').value='B';ui.get('st-field-gradeId').value='grade';ui.get('st-field-shiftId').value='shift';
    await ui.get('st-form').fire('submit');
    expect(fetcher.mock.calls.filter(([,o])=>o.method==='POST')).toHaveLength(0);
    const writing=ui.click('commit');
    expect(ui.get('st-notice').innerHTML).not.toContain('guardaron');
    finish(Response.json({...catalog[4],name:'B'}));await writing;
    const write=fetcher.mock.calls.find(([,o])=>o.method==='POST')!;
    expect(JSON.parse(write[1].body)).toMatchObject({kind:'SECTION',academicYearId:'year',gradeId:'grade',shiftId:'shift',name:'B'});
    expect(ui.get('st-notice').innerHTML).toContain('guardaron');
    expect(ui.get('st-dialog').open).toBe(false);
  });
  it('requires a reason for versioned deactivation and does not offer year closure',async () => {
    const model=await module();const ui=dom();const fetcher=vi.fn(async(url:string,options:any)=>options.method==='PATCH' ? Response.json({...catalog[4],active:false,version:2}) : fetchData(url));
    const page=model.mount({...ui,schoolId,day:'2026-04-01',fetcher});await page.ready;
    await ui.click('deactivate','section');await ui.get('st-form').fire('submit');
    expect(ui.get('st-field-error').textContent).toContain('10');
    ui.get('st-field-reason').value='No se utiliza durante este año';await ui.get('st-form').fire('submit');
    await ui.click('commit');
    const write=fetcher.mock.calls.find(([,o]:any)=>o.method==='PATCH') as any;
    expect(JSON.parse(write[1].body)).toMatchObject({active:false,expectedVersion:1,reason:'No se utiliza durante este año'});
    await ui.click('edit-year','year');
    expect(ui.get('st-dialog').innerHTML).not.toContain('value="CLOSED"');
    expect(ui.get('st-dialog').innerHTML).toContain('data-action="close-dialog"');
  });
  it('recovers an ambiguous UI write with its exact body and key and blocks duplicate clicks',async () => {
    const model=await module();const ui=dom();let first=true;
    const fetcher=vi.fn(async(url:string,options:any)=>{
      if(options.method==='POST') {if(first) {first=false;throw new TypeError('offline');}return Response.json({...catalog[4],name:'B'});}
      return fetchData(url);
    });
    const page=model.mount({...ui,schoolId,day:'2026-04-01',fetcher});await page.ready;
    await ui.click('create-section');ui.get('st-field-name').value='B';ui.get('st-field-gradeId').value='grade';ui.get('st-field-shiftId').value='shift';
    await ui.get('st-form').fire('submit');await ui.click('commit');
    expect(ui.get('st-write-error').innerHTML).toContain('Reintentar la misma operación');
    expect(ui.get('st-notice').innerHTML).not.toContain('guardaron');
    await ui.click('recover');
    const writes=fetcher.mock.calls.filter(([,o]:any)=>o.method==='POST');
    expect(writes).toHaveLength(2);expect(writes[0][1].body).toBe(writes[1][1].body);
    expect(writes[0][1].headers['Idempotency-Key']).toBe(writes[1][1].headers['Idempotency-Key']);
    expect(ui.get('st-notice').innerHTML).toContain('guardaron');
  });
  it('uses modal keyboard cancellation and restores focus while preventing Escape during a write',async () => {
    const model=await module();const ui=dom();let finish!:any;
    const fetcher=vi.fn((url:string,o:any)=>o.method==='POST' ? new Promise(resolve=>{finish=resolve;}) : Promise.resolve(fetchData(url)));
    const page=model.mount({...ui,schoolId,day:'2026-04-01',fetcher});await page.ready;
    await ui.click('create-section');expect(ui.get('st-dialog').open).toBe(true);expect(ui.get('st-first-control').focus).toHaveBeenCalled();
    ui.get('st-dialog').fire('cancel');expect(ui.get('st-dialog').open).toBe(false);expect(ui.opener.focus).toHaveBeenCalled();
    await ui.click('create-section');ui.get('st-field-name').value='B';ui.get('st-field-gradeId').value='grade';ui.get('st-field-shiftId').value='shift';
    await ui.get('st-form').fire('submit');const writing=ui.click('commit');const preventDefault=vi.fn();
    await ui.click('commit');expect(fetcher.mock.calls.filter(([,o]:any)=>o.method==='POST')).toHaveLength(1);
    ui.get('st-dialog').fire('cancel',{preventDefault});expect(preventDefault).toHaveBeenCalled();expect(ui.get('st-dialog').open).toBe(true);
    expect(ui.get('st-save-button').disabled).toBe(true);
    finish(Response.json({...catalog[4],name:'B'}));await writing;
  });
  it('changes real catalog filters and treats a closed year as read-only without losing its sections',async () => {
    const model=await module();const ui=dom();
    const fetcher=vi.fn(async(url:string)=>url.includes('/academic-years?') ? Response.json({items:[{...year,status:'CLOSED'}],nextCursor:null}) : fetchData(url));
    const page=model.mount({...ui,schoolId,day:'2026-04-01',fetcher});await page.ready;
    expect(ui.get('st-table').innerHTML).toContain('Salón seguro');
    await ui.click('create-section');expect(ui.get('st-notice').innerHTML).toContain('cerrado');expect(ui.get('st-dialog').open).toBe(false);
    ui.get('st-grade').value='different';await ui.root.fire('change',{target:ui.get('st-grade')});
    expect(ui.get('st-table').innerHTML).toContain('No hay secciones para estos filtros');
  });
  it('creates real catalogs and assigns rooms with exact DTOs then reloads after Ack',async () => {
    const model=await module();const ui=dom();
    const fetcher=vi.fn(async(url:string,o:any)=>o.method==='POST' ? Response.json(url.includes('/room-assignments') ? {status:'OK'} : {...catalog[1],id:'new-grade',name:'Segundo'}) : fetchData(url));
    const page=model.mount({...ui,schoolId,day:'2026-04-01',fetcher});await page.ready;
    await ui.click('new-GRADE');ui.get('st-field-name').value='Segundo';ui.get('st-field-code').value='G2';ui.get('st-field-levelId').value='level';
    await ui.get('st-form').fire('submit');await ui.click('commit');
    await ui.click('room','section');ui.get('st-field-roomId').value='room';ui.get('st-field-shiftId').value='shift';ui.get('st-field-validFrom').value='2026-04-02';ui.get('st-field-validTo').value='2026-05-01';
    await ui.get('st-form').fire('submit');await ui.click('commit');
    const writes=fetcher.mock.calls.filter(([,o]:any)=>o.method==='POST');
    expect(JSON.parse(writes[0][1].body)).toEqual({kind:'GRADE',name:'Segundo',code:'G2',levelId:'level'});
    expect(JSON.parse(writes[1][1].body)).toEqual({sectionId:'section',roomId:'room',shiftId:'shift',validFrom:'2026-04-02',validTo:'2026-05-01'});
    expect(fetcher.mock.calls.filter(([url,o])=>url.includes('/room-assignments?') && o.method==='GET')).toHaveLength(3);
  });
  it('refuses malformed successful write responses and resolves empty error auth responses safely',async () => {
    const model=await module();
    await expect(model.createClient(vi.fn(async()=>Response.json({status:'invented'})),schoolId).operation('POST','/room-assignments',{}).run()).rejects.toMatchObject({ambiguous:true});
    for(const [status,state] of [[401,'expired'],[403,'forbidden']]) await expect(model.createClient(vi.fn(async()=>new Response(null,{status:status as number})),schoolId).load()).rejects.toMatchObject({state});
  });
});
