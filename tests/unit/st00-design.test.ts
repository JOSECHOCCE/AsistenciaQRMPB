import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import { describe, expect, it } from 'vitest';

async function model() {
  const context: Record<string, any> = {};
  runInNewContext(await readFile('public/design/st-00/prototype.js', 'utf8'), context);
  return context.ST00Design;
}

describe('ST-00 isolated design proposal', () => {
  it('uses exactly the canonical roles and keeps tutor as an assignment', async () => {
    const design = await model();
    expect(Object.keys(design.profiles)).toEqual(['ADMIN', 'TEACHER', 'CONTROL_STAFF', 'GUARDIAN']);
    const state = design.createState('TEACHER');
    expect(design.view(state).navigation.map((item: any) => item.id)).toContain('tutoria');
    expect(design.view(state).navigation.map((item: any) => item.id)).not.toContain('puerta');
    const withoutTutor = design.change(state, { type: 'tutor', value: false });
    expect(design.view(withoutTutor).navigation.map((item: any) => item.id)).not.toContain('tutoria');
  });

  it('preserves an available section across navigation and clears it on a narrower profile', async () => {
    const design = await model();
    let state = design.change(design.createState('ADMIN'), { type: 'section', value: 'secondary' });
    state = design.change(state, { type: 'navigate', value: 'aula' });
    expect(state.section).toBe('secondary');
    const teacher = design.change(state, { type: 'role', value: 'TEACHER' });
    expect(teacher.section).toBe('primary');
    expect(design.view(teacher).contexts.map((item: any) => item.id)).toEqual(['primary']);
    const family = design.view(design.change(teacher, { type: 'role', value: 'GUARDIAN' }));
    expect(family.navigation.map((item: any) => item.id)).not.toContain('puerta');
    expect(family.navigation.map((item: any) => item.id)).not.toContain('aula');
    expect(family.contexts.map((item: any) => item.id)).toEqual(['secondary']);
  });

  it('offers control staff classroom navigation only in the grant example', async () => {
    const design = await model();
    const state = design.createState('CONTROL_STAFF');
    expect(design.view(state).navigation.map((item: any) => item.id)).not.toContain('aula');
    const granted = design.change(state, { type: 'classGrant', value: true });
    expect(design.view(granted).navigation.map((item: any) => item.id)).toContain('aula');
    expect(design.view(granted).navigation.map((item: any) => item.id)).not.toContain('reportes');
  });

  it.each(['expired', 'forbidden'])('removes example content in the %s variant', async (status) => {
    const design = await model();
    const state = design.change(design.createState('ADMIN'), { type: 'status', value: status });
    const result = design.view(state);
    expect(result.blocked).toBe(true);
    expect(result.contexts).toEqual([]);
    expect(result.navigation).toEqual([]);
    expect(result.rows).toEqual([]);
    expect(result.message.title).toBe(status === 'expired' ? 'Tu sesión ha expirado' : 'Este contexto no está disponible');
  });

  it('does not render attendance rows or zero counts for loading, empty or failed requests', async () => {
    const design = await model();
    for (const status of ['loading', 'empty', 'unavailable', 'offline', 'conflict', 'field-error', 'success']) {
      const result = design.view(design.change(design.createState(), { type: 'status', value: status }));
      expect(result.rows).toEqual([]);
      expect(result.message.title.length).toBeGreaterThan(0);
      if (status === 'empty') expect(result.contexts).toEqual([]);
    }
  });

  it('wires the profile and denied-state selectors to the rendered proposal', async () => {
    const html = await readFile('public/design/st-00/index.html', 'utf8');
    const elements = new Map<string, any>();
    for (const match of html.matchAll(/\bid="([^"]+)"/g)) {
      const handlers: Record<string, (event: any) => void> = {};
      elements.set(match[1], {
        value: '', hidden: false, checked: false, innerHTML: '', textContent: '', firstChild: { textContent: '' },
        addEventListener(type: string, handler: (event: any) => void) { handlers[type] = handler; },
        setAttribute() {},
        change(value: string) { handlers.change({ target: { value } }); },
      });
    }
    const context = { document: { getElementById: (id: string) => elements.get(id), addEventListener() {} } };
    runInNewContext(await readFile('public/design/st-00/prototype.js', 'utf8'), context);
    expect(elements.get('active-role').textContent).toBe('Docente · Tutor de sección');
    elements.get('role').change('GUARDIAN');
    expect(elements.get('view-content').innerHTML).toContain('Estudiante ficticio B');
    expect(elements.get('navigation').innerHTML).not.toContain('data-page="aula"');
    elements.get('status').change('forbidden');
    expect(elements.get('context-panel').hidden).toBe(true);
    expect(elements.get('view-content').innerHTML).not.toContain('Estudiante ficticio B');
    expect(elements.get('navigation').innerHTML).not.toContain('data-page=');
  });
});
