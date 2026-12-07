import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import { describe, expect, it, vi } from 'vitest';

const session = {
  accountId: '00000000-0000-4000-8000-000000000001', roles: ['ADMIN', 'TEACHER'],
  mfaRequired: true, mfaVerified: false, expiresAt: '2099-10-17T23:00:00.000Z',
};
async function client(fetcher: ReturnType<typeof vi.fn>) {
  const context: Record<string, any> = { fetch: fetcher, URL, document: undefined };
  runInNewContext(await readFile('public/login/login.js', 'utf8'), context);
  return context.SchoolLogin.createClient(fetcher);
}

describe('ST01 real login client', () => {
  it.each([[false,false,true],[true,true,true],[true,false,false]])('routes a verified session to workspace while preserving the MFA boundary (%s/%s)', async (mfaRequired,mfaVerified,redirects) => {
    const elements = new Map<string,any>();
    for (const match of (await readFile('public/login/index.html','utf8')).matchAll(/\bid="([^"]+)"/g)) elements.set(match[1], {
      value:'',textContent:'',dataset:{},addEventListener:vi.fn(),setAttribute:vi.fn(),removeAttribute:vi.fn(),replaceChildren:vi.fn(),appendChild:vi.fn(),getAnimations:() => [],focus:vi.fn(),
      querySelector:() => ({ textContent:'' }),
    });
    const heading = { id:'session-title',focus:vi.fn() };
    const view = { hidden:false,getAnimations:() => [],querySelector:() => heading };
    const location = { replace:vi.fn() };
    const doc = { getElementById:(id: string) => elements.get(id),querySelectorAll:() => [],querySelector:() => ({ ...view,setAttribute:vi.fn() }),createElement:() => ({ textContent:'' }) };
    runInNewContext(await readFile('public/login/login.js','utf8'), {
      document:doc,window:{ location,matchMedia:() => ({ matches:true }),fetch:async () => Response.json({ ...session,roles:['TEACHER'],mfaRequired,mfaVerified }) },
    });
    await new Promise(resolve => setImmediate(resolve));
    if (redirects) expect(location.replace).toHaveBeenCalledWith('/workspace');
    else { expect(location.replace).not.toHaveBeenCalled(); expect(elements.get('session-next-step').textContent).toContain('verificación adicional'); }
  });

  it('clears the password immediately and keeps the form pending until the real response arrives', async () => {
    const elements = new Map<string, any>();
    const html = await readFile('public/login/index.html', 'utf8');
    for (const match of html.matchAll(/\bid="([^"]+)"/g)) {
      const handlers: Record<string, (event: any) => unknown> = {};
      const attributes: Record<string, string> = {};
      elements.set(match[1], {
        value:'', type:match[1] === 'password' ? 'password' : '', validity:{ valid:true },
        textContent:'', disabled:false, dataset:{}, focus:vi.fn(),
        addEventListener(type: string, handler: (event: any) => unknown) { handlers[type] = handler; },
        fire(type: string, event: any) { return handlers[type](event); },
        setAttribute(name: string, value: string) { attributes[name] = value; },
        getAttribute(name: string) { return attributes[name]; },
        removeAttribute(name: string) { delete attributes[name]; },
        getAnimations:() => [], replaceChildren:vi.fn(),
        querySelector:() => ({ textContent:'' }),
      });
    }
    let respond!: (response: Response) => void;
    const fetcher = vi.fn()
      .mockResolvedValueOnce(Response.json({ error:{} },{ status:401 }))
      .mockImplementationOnce(() => new Promise<Response>((resolve) => { respond = resolve; }));
    const doc = { getElementById:(id: string) => elements.get(id), querySelectorAll:() => [] };
    runInNewContext(await readFile('public/login/login.js', 'utf8'), {
      document:doc, window:{ fetch:fetcher, matchMedia:() => ({ matches:true }) },
    });
    await new Promise((resolve) => setImmediate(resolve));
    elements.get('email').value = 'teacher@example.test';
    elements.get('password').value = 'TransientPassword!';
    const toggle = elements.get('password-toggle');
    toggle.fire('click',{ currentTarget:toggle });
    expect(elements.get('password').type).toBe('text');
    const pending = elements.get('preview-form').fire('submit',{ preventDefault:vi.fn() });
    expect(elements.get('password').value).toBe('');
    expect(elements.get('password').type).toBe('password');
    expect(toggle.getAttribute('aria-pressed')).toBe('false');
    expect(toggle.getAttribute('aria-label')).toBe('Mostrar contraseña');
    expect(elements.get('login-submit').disabled).toBe(true);
    expect(JSON.parse(fetcher.mock.calls[1][1].body).password).toBe('TransientPassword!');
    respond(Response.json({ error:{} },{ status:401 }));
    await pending;
    expect(elements.get('login-submit').disabled).toBe(false);
    expect(elements.get('login-feedback-title').textContent).toBe('No pudimos iniciar sesión');
    expect(elements.get('session-roles').replaceChildren).toHaveBeenCalledOnce();
  });

  it('posts credentials once with same-origin cookies and accepts only a validated real response', async () => {
    const fetcher = vi.fn().mockResolvedValue(Response.json(session));
    const api = await client(fetcher);
    expect(await api.login('teacher@example.test', 'SyntheticPassword!')).toEqual({ state: 'authenticated', session });
    const [url, init] = fetcher.mock.calls[0];
    expect(url).toBe('/api/v1/auth/login');
    expect(init.credentials).toBe('same-origin');
    expect(JSON.parse(init.body)).toEqual({ email: 'teacher@example.test', password: 'SyntheticPassword!' });
    expect(init.headers).not.toHaveProperty('Authorization');
  });

  it('does not turn unsuccessful or malformed responses into success', async () => {
    const fetcher = vi.fn();
    const api = await client(fetcher);
    for (const [status, state] of [[401, 'invalid'], [403, 'invalid'], [429, 'rate-limited'], [503, 'unavailable']] as const) {
      fetcher.mockResolvedValueOnce(Response.json({ error: {} }, { status, headers: { 'Retry-After': '60' } }));
      const result = await api.login('teacher@example.test', 'SyntheticPassword!');
      expect(result.state).toBe(state);
      expect(result.session).toBeUndefined();
      if (status === 429) expect(result.retryAfter).toBe(60);
    }
    for (const body of [{ status: 'OK' }, { ...session, roles: ['SUPERADMIN'] }, { ...session, mfaVerified: 'true' }]) {
      fetcher.mockResolvedValueOnce(Response.json(body));
      expect((await api.login('teacher@example.test', 'SyntheticPassword!')).state).toBe('unavailable');
    }
  });

  it('handles connectivity, expired sessions and real logout without storing identity or credentials', async () => {
    const fetcher = vi.fn().mockRejectedValueOnce(new TypeError('offline'));
    const api = await client(fetcher);
    expect((await api.login('teacher@example.test', 'SyntheticPassword!')).state).toBe('offline');
    fetcher.mockResolvedValueOnce(Response.json({ error: {} }, { status: 401 }));
    expect((await api.me()).state).toBe('anonymous');
    fetcher.mockResolvedValueOnce(Response.json({ status: 'OK' }));
    expect((await api.logout()).state).toBe('anonymous');
    const [url, init] = fetcher.mock.calls[2];
    expect(url).toBe('/api/v1/auth/logout');
    expect(init.method).toBe('POST');
    expect(init.credentials).toBe('same-origin');
    const html = await readFile('public/login/index.html', 'utf8');
    expect(html).not.toMatch(/demo-state|replay-entrance|Propuesta visual/);
    const source = await readFile('public/login/login.js', 'utf8');
    expect(source).not.toMatch(/localStorage|sessionStorage|document\.cookie/);
  });
});
