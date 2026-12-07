import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import { describe, expect, it, vi } from 'vitest';

async function controller(loginResponse: () => Promise<Response>, initialResponse = async () => Response.json({ error:{} },{ status:401 })) {
  const html = await readFile('public/login/index.html', 'utf8');
  const elements = new Map<string, any>();
  for (const match of html.matchAll(/\bid="([^"]+)"/g)) {
    const handlers: Record<string, (event: any) => unknown> = {};
    const attributes: Record<string, string> = {};
    const label = { textContent: '' };
    elements.set(match[1], {
      value:'', type:match[1] === 'password' ? 'password' : '', validity:{ valid:true },
      textContent:'', disabled:false, hidden:false, dataset:{}, focus:vi.fn(),
      addEventListener(type: string, handler: (event: any) => unknown) { handlers[type] = handler; },
      fire(type: string) { return handlers[type]({ preventDefault:vi.fn() }); },
      setAttribute(name: string, value: string) { attributes[name] = value; },
      getAttribute(name: string) { return attributes[name]; },
      removeAttribute(name: string) { delete attributes[name]; },
      getAnimations:() => [], replaceChildren:vi.fn(), appendChild:vi.fn(), querySelector:() => label,
    });
  }
  const fetcher = vi.fn()
    .mockImplementationOnce(initialResponse)
    .mockImplementation(loginResponse);
  const views = new Map(['login','session','recovery','activation'].map((name) => [name, {
    hidden:name !== 'login', getAnimations:() => [],
    querySelector:() => elements.get(name === 'login' ? 'access-title' : name + '-title'),
  }]));
  const doc = { getElementById:(id: string) => elements.get(id), querySelectorAll:() => [],
    createElement:() => ({ textContent:'' }),
    querySelector:(selector: string) => selector === '.access' ? { setAttribute:vi.fn() }
      : views.get(selector.match(/data-view="([^"]+)"/)?.[1] || '') };

  runInNewContext(await readFile('public/login/login.js', 'utf8'), {
    document:doc, window:{ fetch:fetcher, matchMedia:() => ({ matches:true }),
      setTimeout:(fn: () => void, ms: number) => setTimeout(fn,ms),
      clearTimeout:(timer: ReturnType<typeof setTimeout>) => clearTimeout(timer) },
  });
  await new Promise((resolve) => setImmediate(resolve));
  function submit() {
    elements.get('email').value = 'teacher@example.test';
    elements.get('password').value = 'SyntheticPassword!';
    return elements.get('preview-form').fire('submit');
  }
  return { html, elements, fetcher, submit };
}

describe('approved login feedback', () => {
  it.each([
    [401, 'invalid', 'No pudimos iniciar sesión'],
    [403, 'invalid', 'No pudimos iniciar sesión'],
    [429, 'rate-limited', 'Hagamos una pausa'],
    [503, 'unavailable', 'El acceso no está disponible'],
    [422, 'validation', 'Revisa los datos del formulario'],
    [0, 'offline', 'La conexión se interrumpió'],
  ] as const)('renders the real %s result above the fields without exposing account status', async (status,state,title) => {
    const fixture = await controller(async () => {
      if (!status) throw new TypeError('offline');
      return Response.json({ error:{ message:'ACCOUNT_INACTIVE' } },{ status });
    });
    expect(fixture.html.indexOf('id="login-feedback"')).toBeLessThan(fixture.html.indexOf('id="preview-form"'));
    await fixture.submit();
    const notice = fixture.elements.get('login-feedback');
    expect(notice.hidden).toBe(false);
    expect(notice.dataset.state).toBe(state);
    expect(fixture.elements.get('login-feedback-title').textContent).toBe(title);
    expect(fixture.elements.get('login-feedback-description').textContent.length).toBeGreaterThan(0);
    expect(fixture.elements.get('login-feedback-description').textContent).not.toContain('ACCOUNT_INACTIVE');
    expect(fixture.elements.get('password').value).toBe('');
    expect(fixture.elements.get('login-submit').disabled).toBe(false);
    expect(fixture.fetcher.mock.calls.map(([url]) => url)).toEqual(['/api/v1/me','/api/v1/auth/login']);
  });

  it('shows loading only while the real request is pending, then replaces it with the real result', async () => {
    let respond!: (response: Response) => void;
    const fixture = await controller(() => new Promise((resolve) => { respond = resolve; }));
    const pending = fixture.submit();
    expect(fixture.elements.get('login-feedback').dataset.state).toBe('loading');
    expect(fixture.elements.get('login-feedback-title').textContent).toBe('Estamos verificando tu acceso');
    expect(fixture.elements.get('preview-form').getAttribute('aria-busy')).toBe('true');
    expect(fixture.elements.get('login-submit').disabled).toBe(true);
    respond(Response.json({ error:{} },{ status:401 }));
    await pending;
    expect(fixture.elements.get('login-feedback').dataset.state).toBe('invalid');
    expect(fixture.elements.get('preview-form').getAttribute('aria-busy')).toBe('false');
    expect(fixture.elements.get('login-submit').disabled).toBe(false);
  });

  it('uses the server Retry-After to pause submissions and makes retry available again', async () => {
    const fixture = await controller(async () => Response.json({ error:{} },{
      status:429, headers:{ 'Retry-After':'60' },
    }));
    vi.useFakeTimers();
    try {
      await fixture.submit();
      expect(fixture.elements.get('login-submit').disabled).toBe(true);
      expect(fixture.elements.get('login-submit').querySelector().textContent).toBe('Inténtalo más tarde');
      await fixture.submit();
      expect(fixture.fetcher).toHaveBeenCalledTimes(2);
      await vi.advanceTimersByTimeAsync(59_000);
      expect(fixture.elements.get('login-submit').disabled).toBe(true);
      await vi.advanceTimersByTimeAsync(1_000);
      expect(fixture.elements.get('login-submit').disabled).toBe(false);
      await fixture.submit();
      expect(fixture.fetcher).toHaveBeenCalledTimes(3);
    } finally { vi.useRealTimers(); }
  });
  it('keeps retry recoverable when the response has no usable Retry-After', async () => {
    for (const delay of [undefined,'not-a-delay','-1']) {
      const fixture = await controller(async () => Response.json({ error:{} },{
        status:429, headers:delay === undefined ? {} : { 'Retry-After':delay },
      }));
      await fixture.submit();
      expect(fixture.elements.get('login-submit').disabled).toBe(false);
      await fixture.submit();
      expect(fixture.fetcher).toHaveBeenCalledTimes(3);
    }
  });

  it('does not let a late initial session response replace the current real rate-limit notice', async () => {
    let resolveInitial!: (response: Response) => void;
    const fixture = await controller(
      async () => Response.json({ error:{} },{ status:429, headers:{ 'Retry-After':'60' } }),
      () => new Promise<Response>((resolve) => { resolveInitial = resolve; }),
    );
    vi.useFakeTimers();
    try {
      await fixture.submit();
      resolveInitial(Response.json({
        accountId:'00000000-0000-4000-8000-000000000001', roles:['TEACHER'],
        mfaRequired:false, mfaVerified:true, expiresAt:'2099-10-17T23:00:00.000Z',
      }));
      await vi.advanceTimersByTimeAsync(0);
      expect(fixture.elements.get('login-feedback').dataset.state).toBe('rate-limited');
      expect(fixture.elements.get('login-submit').disabled).toBe(true);
      expect(fixture.elements.get('session-title').textContent).toBe('');
    } finally { vi.clearAllTimers(); vi.useRealTimers(); }
  });

  it('clears pending feedback after authentication and retains the MFA boundary', async () => {
    const fixture = await controller(async () => Response.json({
      accountId:'00000000-0000-4000-8000-000000000001', roles:['ADMIN'],
      mfaRequired:true, mfaVerified:false, expiresAt:'2099-10-17T23:00:00.000Z',
    }));
    await fixture.submit();
    expect(fixture.elements.get('login-feedback').hidden).toBe(true);
    expect(fixture.elements.get('login-feedback-title').textContent).toBe('');
    expect(fixture.elements.get('password').value).toBe('');
    expect(fixture.elements.get('session-title').textContent).toBe('Verificación adicional');
    expect(fixture.elements.get('session-message').textContent).toContain('Debes completar MFA');
    expect(fixture.elements.get('session-next-step').textContent).toContain('código de verificación adicional');
    expect(fixture.elements.get('mfa-form').hidden).toBe(false);
  });

});
