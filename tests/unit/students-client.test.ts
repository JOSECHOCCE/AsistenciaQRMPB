import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import { describe, expect, it, vi } from 'vitest';

const schoolId='00000000-0000-4000-8000-000000000001';
const studentId='00000000-0000-4000-8000-000000000002';
const row={id:studentId,schoolId,code:'SYN-001',givenNames:'Synthetic',familyNames:'Record',active:true,status:'ACTIVE',version:1,documentType:'DNI',documentNumber:'00000000',photoAvailable:false};
const page=(items:any[]=[row],nextCursor:string|null=null)=>({items,nextCursor});
const photoView=(expiresAt='2099-01-01T00:00:00Z')=>({photoId:schoolId,url:`/api/v1/students/${studentId}/photo/content?schoolId=${schoolId}&photoId=${schoolId}&expires=${Date.parse(expiresAt)}`,expiresAt});
async function model() {
  const context:any={URL,URLSearchParams,AbortController,FormData,Date,crypto:{randomUUID:vi.fn(()=>schoolId)},window:{setTimeout,clearTimeout}};
  runInNewContext(await readFile('public/workspace/students.js','utf8'),context);
  return context.SchoolStudents;
}
function dom() {
  const nodes=new Map<string,any>();
  function get(id:string):any {
    if(nodes.has(id)) return nodes.get(id);
    const handlers:Record<string,any>={};
    const node:any={id,value:'',textContent:'',hidden:false,disabled:false,open:false,isConnected:true,files:[],attributes:{},dataset:{},focus:vi.fn(),
      addEventListener:(name:string,handler:any)=>{handlers[name]=handler;},removeEventListener:vi.fn(),
      setAttribute:(key:string,value:string)=>{node.attributes[key]=value;},removeAttribute:(key:string)=>{delete node.attributes[key];},
      querySelector:(selector:string)=>selector.startsWith('#') ? get(selector.slice(1)) : null,
      querySelectorAll:()=>[...nodes.values()],showModal:()=>{node.open=true;},close:()=>{node.open=false;},
      fire:(type:string,event:any={})=>handlers[type]?.({target:node,preventDefault:vi.fn(),...event})};
    nodes.set(id,node);let html='';
    Object.defineProperty(node,'innerHTML',{get:()=>html,set:(value:string)=>{html=value;
      for(const match of value.matchAll(/<(?:input|select|textarea)\b[^>]*\bid="([^"]+)"[^>]*>/g)) {
        const input=get(match[1]);input.value=match[0].match(/\bvalue="([^"]*)"/)?.[1] ?? '';
      }
    }});
    return node;
  }
  const root=get('root'),doc={activeElement:{focus:vi.fn(),isConnected:true}};
  const click=(action:string,id?:string)=>root.fire('click',{target:{closest:(selector:string)=>selector==='[data-student]' ? (id?{dataset:{student:id}}:null) : {dataset:{action},disabled:false}}});
  const submit=(id:string)=>root.fire('submit',{target:{id}});
  return {root,doc,get,click,submit};
}
const tick=()=>new Promise(resolve=>setImmediate(resolve));

describe('ST05 authenticated students',()=>{
  it('uses independent name/DNI/shift/status filters and rejects malformed or foreign records',async()=>{
    const students=await model(),fetcher=vi.fn(async()=>Response.json(page()));
    const api=students.createClient(fetcher,schoolId);
    expect(await api.load({q:'Record',dni:'00000000',shift:'morning',status:'ACTIVE',cursor:'next'})).toEqual(page());
    const [url,options]=fetcher.mock.calls[0] as any;
    const params=new URL(url,'https://school.test').searchParams;
    expect(Object.fromEntries(params)).toEqual({schoolId,q:'Record',dni:'00000000',shift:'morning',status:'ACTIVE',cursor:'next',limit:'50'});
    expect(options).toMatchObject({credentials:'same-origin',cache:'no-store',method:'GET'});
    for(const bad of [{items:[{...row,schoolId:studentId}],nextCursor:null},{items:[{...row,version:0}],nextCursor:null},{items:[],nextCursor:5}]) {
      await expect(students.createClient(vi.fn(async()=>Response.json(bad)),schoolId).load()).rejects.toMatchObject({state:'unavailable'});
    }
  });
  it('distinguishes denied/offline failures and preserves exact mutation body/key on known-key recovery',async()=>{
    const students=await model();
    for(const [status,state] of [[401,'expired'],[403,'forbidden'],[503,'unavailable']] as const)
      await expect(students.createClient(vi.fn(async()=>Response.json({error:{}},{status})),schoolId).load()).rejects.toMatchObject({state});
    const fetcher=vi.fn().mockRejectedValueOnce(new TypeError()).mockResolvedValueOnce(Response.json(row));
    const input={code:row.code,givenNames:row.givenNames,familyNames:row.familyNames,documentType:'DNI',documentNumber:'00000000'};
    const operation=students.createClient(fetcher,schoolId).create(input);input.givenNames='Changed locally';
    await expect(operation.run()).rejects.toMatchObject({state:'offline',ambiguous:true});
    expect(await operation.run()).toEqual(row);expect(fetcher.mock.calls[0]).toEqual(fetcher.mock.calls[1]);
    expect(JSON.parse(fetcher.mock.calls[0][1].body).givenNames).toBe('Synthetic');
    expect(fetcher.mock.calls[0][1].headers['Idempotency-Key']).toBe(schoolId);
  });
  it('requires matching versioned write acknowledgements and validates private photo URLs',async()=>{
    const students=await model();
    const update={givenNames:'Updated',familyNames:'Record',expectedVersion:1,reason:'Correction requested'};
    const api=students.createClient(vi.fn(async()=>Response.json({...row,version:1})),schoolId);
    await expect(api.update(studentId,update).run()).rejects.toMatchObject({ambiguous:true});
    for(const url of ['https://external.test/private.jpg','javascript:alert(1)',`/api/v1/students/${schoolId}/photo/content?schoolId=${schoolId}`,`/api/v1/students/${studentId}/photo/content?schoolId=${schoolId}&token=secret`]) {
      const photos=students.createClient(vi.fn(async()=>Response.json({photoId:schoolId,url,expiresAt:'2099-01-01T00:00:00Z'})),schoolId);
      await expect(photos.photo(studentId)).rejects.toMatchObject({state:'unavailable'});
    }
    const view=photoView();
    expect(await students.createClient(vi.fn(async()=>Response.json(view)),schoolId).photo(studentId)).toEqual(view);
    await expect(students.createClient(vi.fn(async()=>Response.json(photoView('2020-01-01T00:00:00Z'))),schoolId).photo(studentId)).rejects.toMatchObject({state:'unavailable'});
  });
  it('renders actual escaped records and loads each filter from the server without fabricated shifts',async()=>{
    const students=await model(),ui=dom();
    const fetcher=vi.fn(async(_url:string,_options:any)=>Response.json(page([{...row,givenNames:'<script>private</script>',familyNames:'Long '.repeat(25)}])));
    const controller=students.mount({...ui,schoolId,fetcher});await controller.ready;
    expect(ui.get('studentList').innerHTML).toContain('&lt;script&gt;private&lt;/script&gt;');
    expect(ui.get('studentList').innerHTML).not.toContain('<script>');
    expect(ui.root.innerHTML).toContain('id="dniSearch"');expect(ui.root.innerHTML).toContain('id="shiftFilter"');
    ui.get('dniSearch').value='00000000';ui.get('shiftFilter').value='afternoon';
    await ui.root.fire('change',{target:ui.get('shiftFilter')});
    expect(fetcher.mock.calls.at(-1)![0]).toContain('dni=00000000&shift=afternoon');
    controller.dispose();
  });
  it('reviews create data before any write and waits for the committed response before success',async()=>{
    const students=await model(),ui=dom();let finish:any;
    const fetcher=vi.fn(async(_url:string,options:any)=>options.method==='POST' ? new Promise<Response>(resolve=>{finish=resolve;}) : Response.json(page([])));
    const controller=students.mount({...ui,schoolId,fetcher});await controller.ready;
    await ui.click('add');ui.get('field-code').value='SYN-001';ui.get('field-givenNames').value='Synthetic';ui.get('field-familyNames').value='Record';
    await ui.submit('studentForm');expect(fetcher.mock.calls.filter(([,options])=>options.method==='POST')).toHaveLength(0);
    expect(ui.get('studentDialog').innerHTML).toContain('Revisa los datos');
    const write=ui.click('apply-student');expect(ui.get('notice').textContent).not.toContain('guardado');
    finish(Response.json(row,{status:201}));await write;
    expect(ui.get('notice').textContent).toBe('Estudiante guardado correctamente.');expect(ui.get('studentDialog').open).toBe(false);
    controller.dispose();
  });
  it('enforces contract field limits before reviewing a student',async()=>{
    const students=await model(),ui=dom();
    const fetcher=vi.fn(async(_url:string,_options:any)=>Response.json(page([])));
    const controller=students.mount({...ui,schoolId,fetcher});await controller.ready;await ui.click('add');
    const form=ui.get('studentDialog').innerHTML;
    expect(form).toMatch(/id="field-code"[^>]*minlength="3"[^>]*maxlength="50"/);
    expect(form).toMatch(/id="field-givenNames"[^>]*maxlength="100"/);
    expect(form).toMatch(/id="field-familyNames"[^>]*maxlength="100"/);
    expect(form).toMatch(/id="field-documentType"[^>]*maxlength="20"/);
    const values={code:'SYN',givenNames:'N'.repeat(100),familyNames:'F'.repeat(100),documentType:'D'.repeat(20)};
    for(const [name,value] of Object.entries(values)) ui.get(`field-${name}`).value=value;
    for(const [name,value,error] of [['code','SY','3'],['givenNames','N'.repeat(101),'100'],['familyNames','F'.repeat(101),'100'],['documentType','D'.repeat(21),'20']]) {
      ui.get(`field-${name}`).value=value;await ui.submit('studentForm');
      expect(ui.get(`error-${name}`).textContent).toContain(error);
      expect(ui.get('studentDialog').innerHTML).toContain('id="studentForm"');
      ui.get(`field-${name}`).value=values[name as keyof typeof values];
    }
    expect(fetcher.mock.calls.filter(([,options])=>options.method!=='GET')).toHaveLength(0);
    await ui.submit('studentForm');expect(ui.get('studentDialog').innerHTML).toContain('Revisa los datos');controller.dispose();
  });
  it('keeps ambiguous writes locked to their original operation and recovers without a second create',async()=>{
    const students=await model(),ui=dom();let writes=0;
    const fetcher=vi.fn(async(_url:string,options:any)=>{
      if(options.method==='POST') {if(++writes===1) throw new TypeError();return Response.json(row);}
      return Response.json(page([]));
    });
    const controller=students.mount({...ui,schoolId,fetcher});await controller.ready;
    await ui.click('add');ui.get('field-code').value='SYN-001';ui.get('field-givenNames').value='Synthetic';ui.get('field-familyNames').value='Record';await ui.submit('studentForm');
    await ui.click('apply-student');expect(ui.get('student-dialog-error').textContent).toContain('No pudimos confirmar');
    expect(ui.get('student-dialog-recovery').innerHTML).toContain('Reintentar la misma operación');
    await ui.click('back');expect(ui.get('studentDialog').innerHTML).toContain('Revisa los datos');
    await ui.click('recover');const mutations=fetcher.mock.calls.filter(([,options])=>options.method==='POST');
    expect(mutations[0]).toEqual(mutations[1]);expect(ui.get('notice').textContent).toBe('Estudiante guardado correctamente.');controller.dispose();
  });
  it('keeps code/document read-only while editing, requires reasons and exposes version conflict recovery',async()=>{
    const students=await model(),ui=dom();
    const fetcher=vi.fn(async(_url:string,options:any)=>options.method==='PATCH' ? Response.json({error:{code:'VERSION_CONFLICT'}},{status:409}) : Response.json(page()));
    const controller=students.mount({...ui,schoolId,fetcher});await controller.ready;
    await ui.click('edit');expect(ui.get('studentDialog').innerHTML).toMatch(/id="field-code"[^>]*readonly/);
    expect(ui.get('studentDialog').innerHTML).toMatch(/id="field-documentNumber"[^>]*readonly/);
    ui.get('field-reason').value='short';await ui.submit('studentForm');expect(ui.get('error-reason').textContent).toContain('10');
    ui.get('field-reason').value='Correction requested';await ui.submit('studentForm');await ui.click('apply-student');
    const body=JSON.parse(fetcher.mock.calls.find(([,options])=>options.method==='PATCH')![1].body);
    expect(body).toEqual({givenNames:row.givenNames,familyNames:row.familyNames,expectedVersion:1,reason:'Correction requested'});
    expect(ui.get('student-dialog-error').textContent).toContain('cambió');expect(ui.get('student-dialog-recovery').innerHTML).toContain('Actualizar datos');controller.dispose();
  });
  it('uses version and reason for deactivation and server-validated uploads for photographs',async()=>{
    const students=await model(),ui=dom();
    const fetcher=vi.fn(async(url:string,options:any)=>url.includes('/deactivate?') ? Response.json({status:'OK'}) : Response.json(page()));
    const controller=students.mount({...ui,schoolId,fetcher});await controller.ready;
    await ui.click('deactivate');ui.get('field-deactivateReason').value='Requested withdrawal';await ui.submit('deactivateForm');
    expect(JSON.parse(fetcher.mock.calls.find(([url])=>url.includes('/deactivate?'))![1].body)).toEqual({expectedVersion:1,reason:'Requested withdrawal'});
    await ui.click('photo');ui.get('photoFile').files=[new File(['bad'],'bad.svg',{type:'image/svg+xml'})];await ui.submit('photoForm');
    expect(ui.get('photoError').textContent).toContain('JPG');expect(fetcher.mock.calls.some(([url])=>url.includes('/photos?'))).toBe(false);
    const file=new File(['synthetic'],'image.png',{type:'image/png'});
    const photoFetcher=vi.fn().mockRejectedValueOnce(new TypeError()).mockResolvedValueOnce(Response.json(photoView('2020-01-01T00:00:00Z')));
    const operation=students.createClient(photoFetcher,schoolId).upload(studentId,file);await expect(operation.run()).rejects.toMatchObject({ambiguous:true});await operation.run();
    expect(photoFetcher.mock.calls[0]).toEqual(photoFetcher.mock.calls[1]);expect(photoFetcher.mock.calls[0][1].body.get('file')).toBe(file);controller.dispose();
  });
  it('ignores stale/disposed requests and clears protected content on access loss',async()=>{
    const students=await model(),ui=dom();let finish:any;
    const fetcher=vi.fn().mockResolvedValueOnce(Response.json(page())).mockImplementationOnce(()=>new Promise<Response>(resolve=>{finish=resolve;})).mockResolvedValueOnce(Response.json({error:{}},{status:403}));
    const onAccessFailure=vi.fn(),controller=students.mount({...ui,schoolId,fetcher,onAccessFailure});await controller.ready;
    const stale=controller.reload();await controller.reload();expect(onAccessFailure).toHaveBeenCalledWith('forbidden');
    finish(Response.json(page()));await stale;expect(ui.get('studentList').innerHTML).toBe('');
    controller.dispose();expect(ui.root.innerHTML).toBe('');await tick();
  });
});
