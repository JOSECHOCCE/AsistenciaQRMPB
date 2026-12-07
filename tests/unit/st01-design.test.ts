import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import { describe, expect, it, vi } from 'vitest';

async function model() {
  const context: Record<string, any> = {};
  runInNewContext(await readFile('public/design/st-01/prototype.js', 'utf8'), context);
  return context.ST01Design;
}

describe('ST-01 login design proposal', () => {
  it('offers a single access form and uses the existing institutional photograph', async () => {
    const html = await readFile('public/design/st-01/index.html', 'utf8');
    expect(html).toContain('src="/landing/unnamed.webp"');
    expect(html).toContain('id="email"');
    expect(html).toContain('id="password"');
    expect(html).not.toContain('role="tab"');
    expect(html).not.toContain('onsubmit=');
    expect(html).not.toMatch(/name="(?:email|password)"/);
  });

  it('validates missing and malformed email without returning supplied values', async () => {
    const design = await model();
    for (const email of ['', 'correo', 'correo@']) {
      expect(design.validate(email, true).email).toBeTruthy();
    }
    const result = design.validate('ejemplo@example.test', true);
    expect(result).toEqual({ email: '', password: '', valid: true });
    expect(JSON.stringify(result)).not.toContain('ejemplo@example.test');
  });

  it('requires a password for the form example without authenticating it', async () => {
    const design = await model();
    expect(design.validate('ejemplo@example.test', false).password).toBeTruthy();
    expect(design.validate('ejemplo@example.test', true).valid).toBe(true);
    expect(design.states.authenticated).toBeUndefined();
  });

  it('keeps loading and retry-wait states disabled without a fake release timer', async () => {
    const design = await model();
    expect(design.states.loading.disabled).toBe(true);
    expect(design.states['rate-limited'].disabled).toBe(true);
    expect(design.states.offline.disabled).toBe(false);
    const source = await readFile('public/design/st-01/prototype.js', 'utf8');
    expect(source).not.toMatch(/\b(fetch|XMLHttpRequest|localStorage|sessionStorage|setTimeout|setInterval)\s*[.(]/);
  });

  it('uses the same generic response for invalid credentials and an inactive account', async () => {
    const design = await model();
    expect(design.states.invalid.title).toBe(design.states.disabled.title);
    expect(design.states.invalid.message).toBe(design.states.disabled.message);
    expect(design.states.offline.message).toBeTruthy();
    expect(design.states.unavailable.message).toBeTruthy();
    expect(design.states.expired.message).toBeTruthy();
  });

  it('wires password visibility and a valid submission without announcing a login', async () => {
    const html = await readFile('public/design/st-01/index.html', 'utf8');
    const elements = new Map<string, any>();
    for (const match of html.matchAll(/\bid="([^"]+)"/g)) {
      const handlers: Record<string, (event: any) => void> = {};
      elements.set(match[1], {
        value: '', type: match[1] === 'password' ? 'password' : '', hidden: false,
        disabled: false, textContent: '', attributes: {}, focus: vi.fn(),
        setAttribute(name: string, value: string) { this.attributes[name] = value; },
        addEventListener(type: string, handler: (event: any) => void) { handlers[type] = handler; },
        fire(type: string, event: any = {}) { handlers[type](event); },
      });
    }
    const context = { document: { getElementById: (id: string) => elements.get(id) } };
    runInNewContext(await readFile('public/design/st-01/prototype.js', 'utf8'), context);
    elements.get('login-form').fire('submit', { preventDefault() {} });
    expect(elements.get('email').attributes['aria-invalid']).toBe('true');
    expect(elements.get('email').focus).toHaveBeenCalledOnce();
    elements.get('review-state').fire('change', { target: { value: 'loading' } });
    expect(elements.get('submit').disabled).toBe(true);
    expect(elements.get('login-form').attributes['aria-busy']).toBe('true');
    expect(elements.get('spinner').hidden).toBe(false);
    elements.get('review-state').fire('change', { target: { value: 'ready' } });
    elements.get('toggle-password').fire('click');
    expect(elements.get('password').type).toBe('text');
    expect(elements.get('toggle-password').attributes['aria-pressed']).toBe('true');
    elements.get('toggle-password').fire('click');
    expect(elements.get('password').type).toBe('password');
    elements.get('email').value = 'ejemplo@example.test';
    elements.get('password').value = 'dato-ficticio';
    const preventDefault = vi.fn();
    elements.get('login-form').fire('submit', { preventDefault });
    expect(preventDefault).toHaveBeenCalledOnce();
    expect(elements.get('review-note').textContent).toContain('No se enviaron datos');
    expect(elements.get('review-note').textContent).not.toContain('dato-ficticio');
    expect(elements.get('password').value).toBe('');
    expect(elements.get('submit').disabled).toBe(false);
  });
});
