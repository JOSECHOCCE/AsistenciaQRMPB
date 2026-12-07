import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import { describe, expect, it, vi } from 'vitest';
import { createWorkspaceHandler } from '../../src/server/workspace/workspace_http.js';
import { GET } from '../../src/app/workspace-legacy/route.js';

const id = '00000000-0000-4000-8000-000000000001';
const session = { accountId: id, roles: ['TEACHER'], mfaRequired: false, mfaVerified: false, expiresAt: '2099-01-01T00:00:00Z' };
const view = { accountId: id, displayName: 'Synthetic Teacher', expiresAt: session.expiresAt, schools: [{
  id, name: 'Synthetic School', day: '2026-10-27', roles: ['TEACHER', 'GUARDIAN'], contexts: [
    { id, role: 'TEACHER', kind: 'SECTION', label: '4 B', detail: 'Primaria · Mañana · 2026', tutor: true, capabilities: ['classroom', 'tutoring'] },
    { id: '00000000-0000-4000-8000-000000000002', role: 'GUARDIAN', kind: 'STUDENT', label: 'Synthetic Student', detail: '4 B', tutor: false, capabilities: [] },
  ],
}] };

async function client(fetcher = vi.fn()) {
  const context: Record<string, any> = { document: undefined, Date, URL };
  runInNewContext(await readFile('public/workspace/workspace.js', 'utf8'), context);
  return { model: context.SchoolWorkspace, api: context.SchoolWorkspace.createClient(fetcher) };
}

async function controller(fetcher: ReturnType<typeof vi.fn>, calendar?: any, students?: any) {
  const elements = new Map<string, any>();
  for (const match of (await readFile('public/workspace/index.html','utf8')).matchAll(/\bid="([^"]+)"/g)) {
    const handlers: Record<string, (event: any) => unknown> = {};
    const attributes: Record<string,string> = {};
    const element: any = { value:'',textContent:'',innerHTML:'',hidden:true,disabled:false,firstChild:{ textContent:'' },focus:vi.fn(),
      addEventListener:(type: string,handler: any) => { handlers[type] = handler; },
      setAttribute:(key: string,value: string) => { attributes[key] = value; },
      replaceChildren:() => { element.innerHTML = ''; },
      fire:(type: string,event = { target:element }) => handlers[type](event),
    };
    elements.set(match[1],element);
  }
  const location = { replace:vi.fn() };
  const doc = { getElementById:(id: string) => elements.get(id),addEventListener:vi.fn(),
    querySelector:() => ({ classList:{ remove:vi.fn(),toggle:() => true } }) };
  runInNewContext(await readFile('public/workspace/workspace.js','utf8'), {
    document:doc,Date,URLSearchParams,SchoolCalendar:calendar,SchoolStudents:students,window:{ fetch:fetcher,location,setTimeout:vi.fn(() => 1),clearTimeout:vi.fn() },
  });
  await new Promise(resolve => setImmediate(resolve));
  return { elements,location };
}

describe('ST00 authenticated workspace', () => {
  it('renders distinct decorative icons for the authorized administrator menu', async () => {
    const admin = {...view, schools:[{...view.schools[0], roles:['ADMIN'], contexts:[]}]};
    const {elements} = await controller(vi.fn(async () => Response.json(admin)));
    const html = elements.get('navigation').innerHTML as string;
    const icons = [...html.matchAll(/data-page="([^"]+)"[^>]*><span class="nav-symbol">(<svg[^>]*aria-hidden="true"[^>]*>.*?<\/svg>)/g)];
    expect(icons.map(icon => icon[1]).sort()).toEqual(['inicio','asistencia','estudiantes','horarios','personal'].sort());
    expect(new Set(icons.map(icon => icon[2])).size).toBe(icons.length);
    expect(icons.find(icon => icon[1] === 'horarios')?.[2]).toContain('<rect x="3" y="5"');
  });
  it('shows the approved administrator menu without inventing submenus', async () => {
    const admin = {...view, schools:[{...view.schools[0], roles:['ADMIN'], contexts:[]}]};
    const {elements} = await controller(vi.fn(async () => Response.json(admin)));
    const menu = () => elements.get('navigation').innerHTML as string;
    expect([...menu().matchAll(/class="nav-item nav-primary[^\"]*"/g)]).toHaveLength(4);
    for (const label of ['Mi espacio','Asistencia','Estudiantes','Configuración']) expect(menu()).toContain(`>${label}</span>`);
    for (const page of ['inicio','asistencia','estudiantes','horarios']) expect(menu()).toContain(`data-page="${page}"`);
    for (const page of ['puerta','aula','supervision','comunidad','reportes','administracion']) expect(menu()).not.toContain(`data-page="${page}"`);
    expect(menu()).toContain('aria-controls="nav-group-configuracion"');
    expect(menu()).not.toMatch(/data-nav-group="(?:asistencia|estudiantes)"/);
    const attributes:Record<string,string> = {'aria-expanded':'true'};
    const children = {hidden:false};
    const toggle = {dataset:{navGroup:'configuracion'},getAttribute:(key:string) => attributes[key],setAttribute:(key:string,value:string) => {attributes[key]=value;},parentElement:{querySelector:()=>children}};
    await elements.get('navigation').fire('click',{target:{closest:(selector:string) => selector==='[data-nav-group]' ? toggle : null}});
    expect(attributes['aria-expanded']).toBe('false');
    expect(children.hidden).toBe(true);
    await elements.get('refresh').fire('click');
    expect(menu()).toMatch(/data-nav-group="configuracion"[^>]*aria-expanded="false"/);
    await elements.get('navigation').fire('click',{target:{closest:(selector:string) => selector==='[data-nav-group]' ? toggle : null}});
    expect(attributes['aria-expanded']).toBe('true');
    expect(children.hidden).toBe(false);
    for (const page of ['asistencia']) {
      await elements.get('navigation').fire('click',{target:{closest:(selector:string)=>selector==='[data-page]' ? {dataset:{page}} : null}});
      expect(elements.get('view-content').innerHTML).toContain('Este módulo todavía no está habilitado.');
    }
  });
  it('mounts only ADMIN students, reloads authorized data and disposes on school, role or access loss',async()=>{
    const dispose=vi.fn(),reload=vi.fn(),mount=vi.fn((_options:any)=>({dispose,reload}));
    const other='00000000-0000-4000-8000-000000000009';
    const school={...view.schools[0],roles:['ADMIN','GUARDIAN'],contexts:[]};
    const admin={...view,schools:[school,{...school,id:other}]};
    const fetcher=vi.fn(async()=>Response.json(admin));
    const {elements}=await controller(fetcher,undefined,{mount});
    const navigate=()=>elements.get('navigation').fire('click',{target:{closest:(selector:string)=>selector==='[data-page]' ? {dataset:{page:'estudiantes'}} : null}});
    await navigate();expect(mount).toHaveBeenCalledTimes(1);expect(mount.mock.calls[0][0].schoolId).toBe(id);
    expect(elements.get('context-field').hidden).toBe(true);expect(elements.get('date-field').hidden).toBe(true);
    await elements.get('refresh').fire('click');expect(mount).toHaveBeenCalledTimes(1);expect(reload).toHaveBeenCalledTimes(1);
    elements.get('school').value=other;await elements.get('school').fire('change');expect(dispose).toHaveBeenCalledTimes(1);expect(mount.mock.calls[1][0].schoolId).toBe(other);
    elements.get('role').value='GUARDIAN';await elements.get('role').fire('change');expect(dispose).toHaveBeenCalledTimes(2);
    expect(elements.get('view-content').innerHTML).toContain('Sin contexto asignado');expect(mount).toHaveBeenCalledTimes(2);
    elements.get('role').value='ADMIN';await elements.get('role').fire('change');await navigate();
    mount.mock.calls.at(-1)![0].onAccessFailure('forbidden');expect(dispose).toHaveBeenCalledTimes(3);
    expect(elements.get('workspace-content').hidden).toBe(true);expect(elements.get('view-content').innerHTML).toBe('');
  });
  it('mounts the ADMIN calendar without section contexts and disposes it on role change',async () => {
    const dispose=vi.fn(); const reload=vi.fn(); const mount=vi.fn((_options:any)=>({dispose,reload}));
    const admin={...view,schools:[{...view.schools[0],roles:['ADMIN','GUARDIAN'],contexts:[]}]};
    const {elements}=await controller(vi.fn(async()=>Response.json(admin)),{mount});
    await elements.get('navigation').fire('click',{target:{closest:(selector:string)=>selector==='[data-page]' ? {dataset:{page:'horarios'}} : null}});
    expect(mount).toHaveBeenCalledTimes(1);
    expect(mount.mock.calls[0][0]).toMatchObject({schoolId:id,day:'2026-10-27'});
    expect(elements.get('view-content').innerHTML).toContain(`href="/workspace?tab=horarios&amp;schoolId=${id}"`);
    expect(elements.get('context-field').hidden).toBe(true);
    expect(elements.get('date-field').hidden).toBe(true);
    await elements.get('refresh').fire('click');
    expect(mount).toHaveBeenCalledTimes(1); expect(reload).toHaveBeenCalledTimes(1);
    elements.get('role').value='GUARDIAN'; await elements.get('role').fire('change');
    expect(dispose).toHaveBeenCalledTimes(1);
  });
  it('offers schedule administration only in ADMIN navigation',async () => {
    const {model}=await client(); const school={...view.schools[0],roles:['ADMIN','TEACHER','GUARDIAN']};
    expect(model.navigation(school,'ADMIN').map((item:any)=>item.id)).toContain('horarios');
    for(const role of ['TEACHER','GUARDIAN']) expect(model.navigation(school,role).map((item:any)=>item.id)).not.toContain('horarios');
  });
  it('opens the authorized gate context for a control account instead of an empty section home', async () => {
    const {model}=await client();
    const gate={...view.schools[0].contexts[0],role:'CONTROL_STAFF',kind:'GATE_SHIFT',capabilities:['gate'],tutor:false};
    const data={...view,schools:[{...view.schools[0],roles:['CONTROL_STAFF'],contexts:[gate]}]};
    const state=model.select(data);
    expect(state.page).toBe('puerta');expect(state.contextId).toBe(gate.id);
  });
  it('serves the approved empty shell without prototype controls or embedded identity', async () => {
    const response = await GET();
    const html = await response.text();
    expect(response.headers.get('cache-control')).toContain('no-store');
    expect(html).toContain('brand-institution');
    expect(html).toContain('I.E.P.');
    expect(html).not.toContain('/workspace/structure.js');
    expect(html).not.toMatch(/Cuenta de ejemplo|Datos ficticios|Año escolar de ejemplo|review-bar|gateGrant|classGrant|school-logo/);
    expect(html).toContain('id="workspace-content" hidden');
  });

  it('reuses real cookie identity and returns private validated self context', async () => {
    const load = vi.fn().mockResolvedValue(view);
    const handler = createWorkspaceHandler({ identify: async () => Response.json(session), load });
    const response = await handler(new Request('https://school.example.test/api/v1/workspace'));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(view);
    expect(load).toHaveBeenCalledWith(session);
    expect(response.headers.get('cache-control')).toContain('no-store');
    expect(response.headers.get('x-correlation-id')).toBeTruthy();
  });

  it('rejects missing identity and pending MFA before reading any school context', async () => {
    const load = vi.fn();
    const anonymous = createWorkspaceHandler({ identify: async () => Response.json({ error: {} }, { status: 401 }), load });
    expect((await anonymous(new Request('https://school.example.test/api/v1/workspace'))).status).toBe(401);
    const pending = createWorkspaceHandler({ identify: async () => Response.json({ ...session, mfaRequired: true }), load });
    const response = await pending(new Request('https://school.example.test/api/v1/workspace'));
    expect(response.status).toBe(403);
    expect((await response.json()).error.code).toBe('MFA_REQUIRED');
    expect(load).not.toHaveBeenCalled();
  });

  it('sanitizes failures and refuses malformed context instead of publishing extra fields', async () => {
    for (const result of [() => Promise.reject(new Error('private-sql-details')), async () => ({ ...view, email: 'private@example.test' })]) {
      const handler = createWorkspaceHandler({ identify: async () => Response.json(session), load: result as any });
      const response = await handler(new Request('https://school.example.test/api/v1/workspace'));
      expect(response.status).toBe(503);
      expect(await response.text()).not.toMatch(/private-sql|private@example/);
    }
  });

  it('reads real context without browser persistence and distinguishes denied, failed and offline responses', async () => {
    const fetcher = vi.fn().mockResolvedValueOnce(Response.json(view));
    const { api } = await client(fetcher);
    expect(await api.load()).toEqual({ state: 'ready', data: view });
    expect(fetcher.mock.calls[0][0]).toBe('/api/v1/workspace');
    expect(fetcher.mock.calls[0][1]).toMatchObject({ credentials: 'same-origin', cache: 'no-store' });
    for (const [status, state] of [[401, 'expired'], [403, 'forbidden'], [503, 'unavailable']] as const) {
      fetcher.mockResolvedValueOnce(Response.json({ error: {} }, { status }));
      expect(await api.load()).toEqual({ state });
    }
    fetcher.mockRejectedValueOnce(new TypeError('offline'));
    expect(await api.load()).toEqual({ state: 'offline' });
    fetcher.mockResolvedValueOnce(Response.json({ ...view, schools: [{ ...view.schools[0], roles: ['FAKE'] }] }));
    expect(await api.load()).toEqual({ state: 'unavailable' });
    fetcher.mockResolvedValueOnce(Response.json({ status: 'OK' }));
    expect(await api.logout()).toEqual({ state: 'expired' });
    expect(fetcher.mock.calls.at(-1)![0]).toBe('/api/v1/auth/logout');
    const source = await readFile('public/workspace/workspace.js', 'utf8');
    expect(source).not.toMatch(/localStorage|sessionStorage|document\.cookie/);
  });

  it('selects only server-returned roles and compatible contexts; empty never means absent', async () => {
    const { model } = await client();
    const selected = model.select(view, {}, { role: 'TEACHER', contextId: id });
    expect(selected.contextId).toBe(id);
    expect(model.select(view, selected, { page: 'aula' }).contextId).toBe(id);
    const family = model.select(view, selected, { role: 'GUARDIAN' });
    expect(family.contextId).toBe(view.schools[0].contexts[1].id);
    expect(family.page).toBe('estudiantes');
    expect(model.select(view, selected, { role: 'ADMIN', contextId: 'foreign' }).role).toBe('TEACHER');
    expect(model.select({ ...view, schools: [] }).contextId).toBe('');
    expect(model.navigation(view.schools[0], 'GUARDIAN').map((item: any) => item.id)).not.toContain('aula');
  });

  it('renders real selections safely and removes account, navigation and context after session revocation', async () => {
    const fetcher = vi.fn().mockResolvedValueOnce(Response.json({ ...view, displayName:'<script>private</script>' }));
    const { elements } = await controller(fetcher);
    expect(elements.get('workspace-content').hidden).toBe(false);
    expect(elements.get('account-name').textContent).toBe('<script>private</script>');
    elements.get('role').value = 'GUARDIAN';
    await elements.get('role').fire('change');
    expect(elements.get('context').value).toBe(view.schools[0].contexts[1].id);
    expect(elements.get('navigation').innerHTML).not.toContain('data-page="aula"');
    fetcher.mockResolvedValueOnce(Response.json({ error:{} },{ status:401 }));
    await elements.get('refresh').fire('click');
    expect(elements.get('workspace-content').hidden).toBe(true);
    expect(elements.get('account-name').textContent).toBe('');
    expect(elements.get('navigation').innerHTML).toBe('');
    expect(elements.get('view-content').innerHTML).toBe('');
    expect(elements.get('sign-in').hidden).toBe(false);
  });

  it('confirms logout through the existing endpoint before returning to sign-in', async () => {
    const fetcher = vi.fn().mockResolvedValueOnce(Response.json(view)).mockResolvedValueOnce(Response.json({ status:'OK' }));
    const { elements,location } = await controller(fetcher);
    await elements.get('logout').fire('click');
    expect(elements.get('account-name').textContent).toBe('');
    expect(fetcher.mock.calls[1][0]).toBe('/api/v1/auth/logout');
    expect(location.replace).toHaveBeenCalledWith('/login');
  });

  it('independent: preserves the still-authorized section through a door navigation round trip', async () => {
    const { model } = await client();
    const sectionB = '00000000-0000-4000-8000-000000000003';
    const gate = '00000000-0000-4000-8000-000000000004';
    const data = structuredClone(view);
    data.schools[0].contexts.push({ ...data.schools[0].contexts[0],id:sectionB,label:'4 C' });
    data.schools[0].contexts.push({ id:gate,role:'TEACHER',kind:'GATE_SHIFT',label:'Morning',detail:'Gate',tutor:false,capabilities:['gate'] });
    const selected = model.select(data,{}, { role:'TEACHER',contextId:sectionB });
    const atGate = model.select(data,selected,{ page:'puerta' });
    expect(atGate.contextId).toBe(gate);
    const back = model.select(data,atGate,{ page:'aula' });
    expect(back.contextId).toBe(sectionB);
  });
  it('independent: denied and offline refresh remove all displayed private context', async () => {
    for (const failure of [() => Promise.resolve(Response.json({error:{}},{status:403})),() => Promise.reject(new TypeError('offline'))]) {
      const fetcher = vi.fn().mockResolvedValueOnce(Response.json(view)).mockImplementationOnce(failure);
      const { elements } = await controller(fetcher);
      await elements.get('refresh').fire('click');
      expect(elements.get('workspace-content').hidden).toBe(true);
      expect(elements.get('view-content').innerHTML).toBe('');
      expect(elements.get('account-name').textContent).toBe('');
    }
  });
  it('independent: stale refresh completion cannot restore context after successful logout', async () => {
    let finish!: (value: Response) => void;
    const pending = new Promise<Response>(resolve => { finish = resolve; });
    const fetcher = vi.fn().mockResolvedValueOnce(Response.json(view)).mockReturnValueOnce(pending).mockResolvedValueOnce(Response.json({status:'OK'}));
    const { elements,location } = await controller(fetcher);
    const refresh = elements.get('refresh').fire('click');
    await elements.get('logout').fire('click');
    finish(Response.json(view)); await refresh;
    expect(elements.get('workspace-content').hidden).toBe(true);
    expect(elements.get('account-name').textContent).toBe('');
    expect(location.replace).toHaveBeenCalledWith('/login');
  });
});
