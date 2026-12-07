import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import { describe, expect, it, vi } from 'vitest';
import { GET } from '../../src/app/route.js';

async function demo() {
  const context: Record<string, any> = {};
  runInNewContext(await readFile('public/landing/demo.js', 'utf8'), context);
  return context.LandingDemo.create();
}

describe('approved public landing', () => {
  it('serves the approved document and local resources without collecting credentials', async () => {
    const response = await GET();
    const html = await response.text();
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('text/html; charset=utf-8');
    expect(html).toContain('id="threejs-card-stage"');
    expect(html).toContain('/landing/unnamed.webp');
    expect(html).toContain('/landing/gate-demo.css');
    expect(html).toContain('/landing/gate-demo.js');
    expect(html).toContain('id="ingreso-por-rol"');
    expect(html).toContain('El ingreso desde cada rol');
    expect(html).toContain('/landing/arrival-roles.css');
    expect(html).toContain('/landing/arrival-roles.js');
    expect(html).not.toMatch(/\baula\b|datos\s+(?:de\s+prueba|ficticios)/iu);
    expect(html).not.toMatch(/<iframe|type="password"|Sesión institucional verificada correctamente/);
    expect((await readFile('public/landing/unnamed.webp')).length).toBeGreaterThan(0);
  });

  it('keeps classroom attendance independent of door preview and confirmation', async () => {
    const state = await demo();
    state.markClass(0);
    expect(state.snapshot(0).classPresent).toBe(true);
    expect(state.snapshot(0).gate).toBeNull();
    state.previewGate(0, 'tarde');
    expect(state.snapshot(0).gate).toBeNull();
    expect(state.snapshot(0).preview.kind).toBe('tarde');
    state.confirmGate(0);
    expect(state.snapshot(0).gate.kind).toBe('tarde');
    expect(state.snapshot(0).classPresent).toBe(true);
    state.reset(0);
    state.previewGate(0, 'puntual');
    state.confirmGate(0);
    expect(state.snapshot(0).classPresent).toBe(false);
  });

  it('requires a preview before door confirmation and keeps students isolated', async () => {
    const state = await demo();
    expect(state.confirmGate(0)).toBe(false);
    state.previewGate(0, 'manual');
    state.confirmGate(0);
    expect(state.snapshot(0).gate.kind).toBe('manual');
    expect(state.snapshot(1).gate).toBeNull();
    expect(state.snapshot(1).classPresent).toBe(false);
  });

  it('uses morning and afternoon examples consistently in live and historical family views', async () => {
    const state = await demo();
    for (const child of [0, 1]) {
      state.previewGate(child, 'puntual');
      state.confirmGate(child);
      const live = state.snapshot(child);
      expect(live.gate.time).toBe(child === 0 ? '07:38 AM' : '01:38 PM');
      const historical = state.snapshot(child, 1);
      expect(historical.gate.time).toBe(child === 0 ? '07:53 AM' : '01:53 PM');
      expect(state.snapshot(child, 2).gate).toBeNull();
      expect(state.snapshot(child, 2).classPresent).toBe(false);
      expect(state.snapshot(child, 0).gate.time).toBe(live.gate.time);
    }
  });

  it('updates the credential preview when switching the school shift', async () => {
    const html = await (await GET()).text();
    const scripts = [...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g)];
    const elements = new Map<string, any>();
    function element(id: string) {
      if (id === 'threejs-card-stage' || id === 'preloader') return null;
      if (!elements.has(id)) elements.set(id, {
        textContent: '', value: '', style: {},
        classList: { toggle() {}, add() {}, remove() {} },
        addEventListener() {}, setAttribute() {},
      });
      return elements.get(id);
    }
    const context: Record<string, any> = {
      document: { getElementById: element, querySelectorAll: () => [], addEventListener() {} },
      window: { matchMedia: () => ({ matches: true }), addEventListener() {} },
      setTimeout: () => 0, clearTimeout() {},
    };
    runInNewContext(scripts[scripts.length - 1][1], context);
    for (const shift of [1, 0]) {
      context.switchCredentialShift(shift);
      expect(context.window.__shiftIdx).toBe(shift);
      expect(element('pill-shift-' + shift).className).toContain('bg-navy');
      expect(element('pill-shift-' + (1 - shift)).className).not.toContain('bg-navy');
    }
  });

  it('starts the hero once before the loading overlay reveals the page', async () => {
    const html = await (await GET()).text();
    const scripts = [...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g)];
    const events = new Map<string, Array<{ callback: () => void; once?: boolean }>>();
    const order: string[] = [];
    const elements = new Map<string, any>();
    let removed = false;
    const preloader = {
      style: new Proxy({}, { set(target: any, property, value) {
        if (property === 'opacity' && value === '0') order.push('loader-fade');
        target[property] = value;
        return true;
      } }),
      querySelector: () => ({ style: {} }),
      remove: () => { removed = true; },
    };
    const document = {
      readyState: 'complete',
      getElementById(id: string) {
        if (id === 'threejs-card-stage') return null;
        if (id === 'preloader') return removed ? null : preloader;
        if (!elements.has(id)) elements.set(id, {
          textContent: '', value: '', style: {},
          classList: { toggle() {}, add() {}, remove() {} },
          addEventListener() {}, setAttribute() {},
        });
        return elements.get(id);
      },
      querySelector: (selector: string) => selector.startsWith('#modulos-sistema')
        ? { offsetWidth: 100, offsetHeight: 40, offsetLeft: 0, offsetTop: 0 } : null,
      querySelectorAll: (selector: string) => selector === '#preguntas details'
        ? [{ parentElement: {} }] : [],
      addEventListener(type: string, callback: () => void, options?: { once?: boolean }) {
        events.set(type, [...(events.get(type) || []), { callback, once: options?.once }]);
      },
      dispatchEvent(event: { type: string }) {
        const handlers = events.get(event.type) || [];
        events.set(event.type, handlers.filter((handler) => !handler.once));
        handlers.forEach((handler) => handler.callback());
      },
    };
    vi.useFakeTimers();
    try {
      const context: Record<string, any> = {
        document, Event, setTimeout, clearTimeout,
        ResizeObserver: class { observe() {} },
        requestAnimationFrame: (callback: () => void) => callback(),
        window: { matchMedia: () => ({ matches: false }), addEventListener() {} },
        gsap: {
          registerPlugin() {}, to() {}, fromTo() {}, killTweensOf() {}, set() {},
          from(target: string) { order.push(target); },
        },
        ScrollTrigger: { create() {} },
      };
      runInNewContext(scripts[scripts.length - 1][1], context);
      document.dispatchEvent({ type: 'DOMContentLoaded' });
      await vi.advanceTimersByTimeAsync(1100);
      expect(order).toEqual(['.hero-anim-left > :not(h1)', '.hero-anim-right', 'loader-fade']);
      await vi.advanceTimersByTimeAsync(3000);
      expect(removed).toBe(true);
      expect(order).toEqual(['.hero-anim-left > :not(h1)', '.hero-anim-right', 'loader-fade']);
    } finally {
      vi.useRealTimers();
    }
  });
});
