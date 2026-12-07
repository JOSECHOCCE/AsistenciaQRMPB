import { beforeEach, describe, expect, it, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import { getAppPool } from '../../src/server/db/pool.js';
import { AuthService } from '../../src/server/auth/auth_service.js';
import { StructureService } from '../../src/server/structure/structure_service.js';
import { ControlledTestClock } from '../../src/server/utils/clock.js';
import { createStructureHandlers } from '../../src/server/structure/structure_http.js';

describe('ST03 production structure boundary', () => {
  const pool = getAppPool();
  const clock = new ControlledTestClock('2026-05-04T15:00:00Z');
  const auth = new AuthService(pool, clock, 'st03-isolated-test-secret-at-least-32-characters');
  const service = new StructureService(pool, clock, auth);
  let school: string, actor: string;
  let year: Awaited<ReturnType<typeof service.createYear>>;
  let level: Awaited<ReturnType<typeof service.createStructure>>;
  let grade: typeof level, shift: typeof level, section: typeof level, room: typeof level;
  let token: string;
  const handlers = createStructureHandlers({ identify: value => auth.getMe(value),
    authorize: async (actorId,schoolId,admin) => {
      const rows = await pool.query(`SELECT 1 FROM app.account_roles WHERE account_id=$1 AND school_id=$2 AND (NOT $3::boolean OR role='ADMIN')`, [actorId,schoolId,admin]);
      if (!rows.rowCount) throw new Error('Authorization denied');
    }, service: () => service });

  beforeEach(async () => {
    school = randomUUID(); actor = randomUUID();
    await pool.query(`INSERT INTO app.schools(id,name,timezone,status) VALUES($1,'Synthetic ST03','America/Lima','ACTIVE')`, [school]);
    await pool.query(`INSERT INTO app.accounts(id,auth_provider,auth_subject,email,given_names,family_names)
      VALUES($1::uuid,'LOCAL',$1::text,$2,'Synthetic','Administrator')`, [actor, `${actor}@example.invalid`]);
    await pool.query(`INSERT INTO app.account_roles(account_id,school_id,role,valid_from) VALUES($1,$2,'ADMIN','2026-01-01')`, [actor, school]);
    await pool.query(`INSERT INTO app.account_mfa(account_id,secret) VALUES($1,repeat('A',32))`, [actor]);
    token = auth.createSessionToken({ accountId: actor,epoch: 1,expiresAt: clock.now().getTime()+3600000,mfaVerified: true });
    year = await service.createYear(actor, school, { name: '2026', startDate: '2026-03-01', endDate: '2026-12-20' });
    level = await service.createStructure(actor, school, { kind: 'LEVEL', name: 'Primary' });
    grade = await service.createStructure(actor, school, { kind: 'GRADE', name: 'First', levelId: level.id });
    shift = await service.createStructure(actor, school, { kind: 'SHIFT', name: 'Morning', levelId: level.id });
    section = await service.createStructure(actor, school, { kind: 'SECTION', name: 'A', academicYearId: year.id, gradeId: grade.id, shiftId: shift.id });
    room = await service.createStructure(actor, school, { kind: 'ROOM', name: 'Room 101' });
  });


  it('independent complete real client/server seam with no contexts and rejected-state hash',async()=>{
    const {runInNewContext}=await import('node:vm');const {readFile}=await import('node:fs/promises');
    const vm:any={URL,URLSearchParams,AbortController,Date,crypto:{randomUUID}};
    runInNewContext(await readFile('public/workspace/structure.js','utf8'),vm);
    const seen:any[]=[];
    const bridge=async(path:string,options:any)=>{
      const url=new URL(path,'http://localhost');
      const req=new Request(url,{...options,headers:{...options.headers,cookie:'school_session='+token,origin:'http://localhost'}});
      const p=url.pathname;const h=p.endsWith('/school/config')?handlers.config:p.endsWith('/academic-years')?handlers.years:p.includes('/academic-years/')?handlers.year:p.endsWith('/structure')?handlers.structure:p.includes('/structure/')?handlers.item:p.endsWith('/end')?handlers.end:handlers.assignments;
      const response=await h(req);seen.push({url:url.toString(),method:options.method,status:response.status});return response;
    };
    const api=vm.SchoolStructure.createClient(bridge,school);
    const loaded=await api.load();expect(loaded.catalogs.SECTION[0]).toMatchObject({id:section.id,academicYearId:year.id,shiftId:shift.id});
    const ui=dom();const page=vm.SchoolStructure.mount({...ui,schoolId:school,day:'2026-05-04',fetcher:bridge});await page.ready;
    await ui.click('room',section.id);ui.get('st-field-roomId').value=room.id;ui.get('st-field-shiftId').value=shift.id;ui.get('st-field-validFrom').value='2026-05-04';ui.get('st-field-validTo').value='';
    await ui.get('st-form').fire('submit');expect(seen.filter(x=>x.method==='POST')).toHaveLength(0);await ui.click('commit');
    expect(ui.get('st-notice').innerHTML).toContain('guardaron');expect((await api.assignments(year.id))).toHaveLength(1);
    const a=(await api.assignments(year.id))[0];await api.operation('POST','/room-assignments/'+a.id+'/end',{expectedVersion:1,reason:'Independent history check'}).run();
    await api.operation('PATCH','/structure/'+section.id,{name:'B',expectedVersion:1,reason:'Independent section update'},{kind:'SECTION'}).run();
    await api.operation('PATCH','/academic-years/'+year.id,{name:'Updated year',expectedVersion:1,reason:'Independent annual update'}).run();
    await api.operation('PATCH','/school/config',{name:'Updated school',supportContact:'',expectedVersion:1,reason:'Independent school update'}).run();
    const state=async()=>{const tables=['schools','academic_years','levels','grades','shifts','sections','physical_rooms','gate_points','room_assignments','audit_events'];const values=[];for(const table of tables){values.push((await pool.query('SELECT to_jsonb(t) AS record FROM app.'+table+' t WHERE '+(table==='schools'?'id':'school_id')+'=$1 ORDER BY id',[school])).rows);}values.push((await pool.query('SELECT to_jsonb(t) AS record FROM app.idempotency_records t WHERE actor_id=$1 ORDER BY id',[actor])).rows);return JSON.stringify(values);};
    const before=await state();const duplicate=await handlers.structure(write('/structure',{kind:'ROOM',name:room.name}));expect(duplicate.status).toBe(409);expect(await state()).toBe(before);
    page.dispose();
  });
  it('independent full server paging and foreign/expired/incomplete actors reject without persistence',async()=>{
    for(let i=0;i<4;i++)await service.createStructure(actor,school,{kind:'ROOM',name:'Paging '+i});
    let cursor:string|undefined;const ids:string[]=[];do{const p=await service.listStructure(actor,school,{kind:'ROOM',limit:2,cursor});ids.push(...p.items.map(x=>x.id));cursor=p.nextCursor??undefined;}while(cursor);
    expect(ids).toHaveLength(5);expect(new Set(ids).size).toBe(5);
    const before=JSON.stringify((await pool.query('SELECT id,name,version FROM app.physical_rooms WHERE school_id=$1 ORDER BY id',[school])).rows);
    token=auth.createSessionToken({accountId:actor,epoch:1,expiresAt:clock.now().getTime()-1,mfaVerified:true});expect((await handlers.structure(write('/structure',{kind:'ROOM',name:'Denied'}))).status).toBe(401);
    token=auth.createSessionToken({accountId:actor,epoch:1,expiresAt:clock.now().getTime()+3600000,mfaVerified:false});expect((await handlers.structure(write('/structure',{kind:'ROOM',name:'Denied'}))).status).toBe(403);
    token=auth.createSessionToken({accountId:actor,epoch:1,expiresAt:clock.now().getTime()+3600000,mfaVerified:true});
    const foreign=createStructureHandlers({identify:v=>auth.getMe(v),authorize:async()=>{},service:()=>service});
    const req=write('/structure',{kind:'ROOM',name:'Denied'});const foreignReq=new Request(req.url.replace(school,randomUUID()),req);expect((await foreign.structure(foreignReq)).status).toBe(403);
    expect(JSON.stringify((await pool.query('SELECT id,name,version FROM app.physical_rooms WHERE school_id=$1 ORDER BY id',[school])).rows)).toBe(before);
  });

  it('independent bootstrap admin enters production workspace before catalogs exist',async()=>{
    const {WorkspaceService}=await import('../../src/server/workspace/workspace_service.js');
    const {runInNewContext}=await import('node:vm');const {readFile}=await import('node:fs/promises');
    const freshSchool=randomUUID();await pool.query("INSERT INTO app.schools(id,name,timezone,status) VALUES($1,'Synthetic bootstrap','America/Lima','ACTIVE')",[freshSchool]);
    await pool.query("INSERT INTO app.account_roles(account_id,school_id,role,valid_from) VALUES($1,$2,'ADMIN','2026-01-01')",[actor,freshSchool]);
    const actual=await new WorkspaceService(pool,clock).getWorkspace(await auth.getMe(token));
    const target=actual.schools.find(x=>x.id===freshSchool)!;expect(target.contexts).toEqual([]);
    const elements=new Map<string,any>();for(const match of (await readFile('public/workspace/index.html','utf8')).matchAll(/\bid="([^"]+)"/g)){
      const handlers:any={};const e:any={value:'',textContent:'',innerHTML:'',hidden:true,disabled:false,firstChild:{textContent:''},focus:vi.fn(),addEventListener:(t:string,h:any)=>handlers[t]=h,setAttribute:vi.fn(),replaceChildren:()=>e.innerHTML='',fire:(t:string,event:any={target:e})=>handlers[t](event)};elements.set(match[1],e);
    }
    const doc={getElementById:(id:string)=>elements.get(id),addEventListener:vi.fn(),querySelector:()=>({classList:{remove:vi.fn(),toggle:()=>true}})};
    const mount=vi.fn(()=>({dispose:vi.fn(),reload:vi.fn()}));
    runInNewContext(await readFile('public/workspace/workspace.js','utf8'),{document:doc,Date:class extends Date {static now(){return clock.now().getTime();}},URLSearchParams,SchoolCalendar:{mount},window:{fetch:vi.fn(async()=>Response.json({...actual,schools:[target]})),location:{replace:vi.fn()},setTimeout:vi.fn(()=>1),clearTimeout:vi.fn()}});
    await new Promise(r=>setImmediate(r));await elements.get('navigation').fire('click',{target:{closest:(selector:string)=>selector==='[data-page]'?{dataset:{page:'horarios'}}:null}});
    expect(mount).toHaveBeenCalledWith(expect.objectContaining({schoolId:freshSchool}));expect(elements.get('workspace-content').hidden).toBe(false);expect(elements.get('context-field').hidden).toBe(true);
    expect(elements.get('view-content').innerHTML).toContain(`href="/workspace?tab=horarios&amp;schoolId=${freshSchool}"`);
  });

  function write(path: string, body: unknown, key = randomUUID()) {
    return new Request(`http://localhost/api/v1${path}?schoolId=${school}`, { method: 'POST',headers: {
      origin: 'http://localhost','content-type': 'application/json',cookie: `school_session=${token}`,'Idempotency-Key': key,
    },body: JSON.stringify(body) });
  }

  function assignment() { return { sectionId: section.id, roomId: room.id, shiftId: shift.id, validFrom: '2026-03-01', validTo: '2026-12-20' }; }
});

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

