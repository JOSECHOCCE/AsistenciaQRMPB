#!/usr/bin/env python3
"""Validate this documentation package, never claim to test the application."""
from __future__ import annotations

import argparse
from collections import Counter
from datetime import datetime, timezone
import importlib.metadata
import json
from pathlib import Path
import re
import sys
from urllib.parse import unquote, urlsplit

try:
    import yaml
    from jsonschema import Draft202012Validator, FormatChecker
    from markdown_it import MarkdownIt
    from openapi_spec_validator import validate as validate_openapi
except ImportError as exc:
    raise SystemExit('Instala tools/requirements-docs.txt en un entorno virtual: ' + str(exc))

ROOT = Path(__file__).resolve().parents[1]
ERRORS: list[str] = []
COUNTS: dict[str, int] = {}
CHECKS = 0


def check(ok: bool, message: str) -> None:
    global CHECKS
    CHECKS += 1
    if not ok:
        ERRORS.append(message)


def read(relative: str) -> str:
    return (ROOT / relative).read_text(encoding='utf-8')


def data(relative: str):
    return json.loads(read(relative))


def unique(values, label):
    values = list(values)
    check(len(values) == len(set(values)), f'IDs duplicados: {label}')


def slug(text: str) -> str:
    return re.sub(r'[^\w\- ]', '', text.lower()).replace(' ', '-')


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--baseline', action='store_true', help='Exigir estado inicial pendiente/sin diseños.')
    args = parser.parse_args()
    md = MarkdownIt('commonmark').enable('table')
    excluded_dirs = {
        '.git', '.venv', 'venv', 'node_modules', '.next', 'dist', 'build', 'out',
        '.agents', '.codex', '.impeccable', 'coverage', '.private-storage', 'scratch',
    }
    files = sorted(
        p for p in ROOT.rglob('*.md')
        if not any(part in excluded_dirs for part in p.relative_to(ROOT).parts)
    )
    texts = {p: p.read_text(encoding='utf-8') for p in files}
    tokens = {p: md.parse(text) for p, text in texts.items()}
    anchors = {}
    for p, seq in tokens.items():
        seen = Counter()
        target = set()
        for i, token in enumerate(seq):
            if token.type == 'heading_open':
                base = slug(seq[i+1].content.replace('`', ''))
                suffix = f'-{seen[base]}' if seen[base] else ''
                target.add(base + suffix)
                seen[base] += 1
        anchors[p] = target
        # MarkdownIt tolerates a missing final fence: check explicitly.
        open_fence = None
        for line in texts[p].splitlines():
            match = re.match(r'^\s{0,3}(`{3,}|~{3,})(.*)$', line)
            if not match:
                continue
            fence, tail = match.groups()
            if open_fence is None:
                open_fence = fence
            elif fence[0] == open_fence[0] and len(fence) >= len(open_fence) and not tail.strip():
                open_fence = None
        check(open_fence is None, f'Bloque de código sin cerrar: {p.relative_to(ROOT)}')
    links = 0
    for p, seq in tokens.items():
        for token in seq:
            for child in token.children or []:
                attr = 'href' if child.type == 'link_open' else ('src' if child.type == 'image' else None)
                if not attr:
                    continue
                href = child.attrGet(attr)
                if not href:
                    continue
                parsed = urlsplit(href)
                if parsed.scheme or parsed.netloc:
                    continue
                target = (p.parent / unquote(parsed.path)).resolve() if parsed.path else p
                links += 1
                check(target.is_relative_to(ROOT), f'Enlace fuera del paquete: {p.name}: {href}')
                check(target.exists(), f'Enlace roto: {p.name}: {href}')
                if parsed.fragment and target in anchors:
                    check(unquote(parsed.fragment) in anchors[target], f'Ancla rota: {p.name}: {href}')

    m = data('control/catalogo_documental.json')
    reqs = {x['id']: x for x in m['requirements']}
    tasks = {x['id']: x for x in m['tasks']}
    screens = {x['id']: x for x in m['screens']}
    for name in ['requirements', 'tasks', 'screens']:
        unique((x['id'] for x in m[name]), name)
    unique(m['order'], 'orden del backlog')
    check(set(m['order']) == set(tasks), 'El orden no contiene exactamente todas las tareas.')
    pos = {x: i for i, x in enumerate(m['order'])}
    reqtext = read('docs/04_catalogo_de_requisitos.md')
    qatxt = read('qa/01_catalogo_casos.md')
    cases = re.findall(r'^## (TC-[A-Z0-9-]+)\b', qatxt, re.M)
    unique(cases, 'casos QA')
    check(len(cases) == m['qaCount'], 'Conteo de escenarios distinto del manifiesto.')
    check(set(m['taskFiles']) == set(tasks), 'Mapa de archivos de tarea incompleto.')
    defined_tasks = []
    for path in sorted((ROOT / 'backlog').glob('*.md')):
        defined_tasks += re.findall(r'^## (T-[A-Z0-9]+-\d{2}(?:-[DI])?)\b', path.read_text(), re.M)
    unique(defined_tasks, 'declaraciones Markdown de tareas')
    check(set(defined_tasks) == set(tasks), 'Tareas declaradas y manifiesto no coinciden.')

    for rid, req in reqs.items():
        check(bool(re.search(r'^## ' + re.escape(rid) + r'\b', reqtext, re.M)), 'Requisito sin declaración: ' + rid)
        taskid = 'T-' + rid.removeprefix('RF-').replace('RNF-', 'NF-')
        check(taskid in tasks and rid in tasks[taskid]['requirements'], 'Sin tarea principal: ' + rid)
        for dep in req['dependencies']:
            check(dep in reqs, f'Requisito {rid}: dependencia desconocida {dep}')
        for suffix in ['P', 'N']:
            case = 'TC-' + rid.removeprefix('RF-') + '-' + suffix
            check(case in cases, 'Caso ausente: ' + case)
    for cross in m['crossCases']:
        check(cross['id'] in cases, 'Caso transversal ausente: ' + cross['id'])
    for tid, task in tasks.items():
        for dep in task['dependencies']:
            check(dep in tasks, f'{tid}: dependencia desconocida {dep}')
            check(dep in pos and pos.get(dep, 10**6) < pos.get(tid, -1), f'{tid}: ciclo u orden incorrecto para {dep}')
            if dep in tasks:
                check(not (task['phase'] == 1 and tasks[dep]['phase'] == 2), f'{tid}: fase 1 depende de fase 2.')
        for rid in task['requirements']:
            check(rid in reqs, f'{tid}: requisito inexistente {rid}')
        for field in ['goal', 'steps', 'acceptance', 'negative', 'outputs']:
            check(bool(task[field]), f'{tid}: falta {field}')
        target = ROOT / m['taskFiles'][tid]
        check(target.exists() and f'## {tid} ' in target.read_text(), f'{tid}: archivo incorrecto.')
        if args.baseline:
            check(task['status'] == 'PENDING', f'{tid}: progreso inventado en baseline.')
    dec20_consolidated_or_retired = {
        'ST-09', 'ST-13', 'ST-14', 'ST-16', 'ST-17', 'ST-18', 'ST-19',
        'ST-20', 'ST-21', 'ST-22', 'ST-24', 'ST-25', 'ST-27', 'ST-28',
        'ST-29', 'ST-30', 'ST-31', 'ST-32', 'ST-33', 'ST-34',
    }
    for sid, screen in screens.items():
        number = sid[3:]
        design, integrate = f'T-UX-{number}-D', f'T-UX-{number}-I'
        check(design in tasks and integrate in tasks, sid + ': falta tarea visual.')
        check(design in tasks.get(integrate, {}).get('dependencies', []), sid + ': implementación sin diseño previo.')
        if sid in dec20_consolidated_or_retired:
            check((ROOT / 'docs/adr/ADR-17.md').exists(), sid + ': falta ADR-17.')
        else:
            check(any((ROOT / 'design' / sid).glob('*.md')), sid + ': falta brief en design/.')
        for rid in screen['requirements']:
            check(rid in reqs and reqs[rid]['phase'] == 1, sid + ': requisito visual incorrecto.')
    # Catch typos in ID references throughout all Markdown.
    for p, txt in texts.items():
        for rid in set(re.findall(r'\b(?:RF-[A-Z0-9]+-\d{2}|RNF-\d{2})\b', txt)):
            check(rid in reqs, f'{p.name}: referencia desconocida {rid}')
        for tid in set(re.findall(r'\bT-[A-Z0-9]+-\d{2}(?:-[DI])?\b', txt)):
            check(tid in tasks, f'{p.name}: referencia desconocida {tid}')
    if args.baseline:
        ledger = read('control/estado_implementacion.md')
        for tid in tasks:
            check(bool(re.search(r'^\| ' + re.escape(tid) + r' \| [12] \| PENDING \| — \|$', ledger, re.M)), 'Estado inicial incorrecto: ' + tid)
        approvals = read('control/aprobaciones_stitch.md')
        check(len(re.findall(r'^\| ST-\d{2} \|', approvals, re.M)) == len(screens), 'Registro visual incompleto.')
        check(not re.search(r'^\| ST-\d{2} \|.*\| APROBADO\b', approvals, re.M), 'Aprobación visual inventada.')

    api = yaml.safe_load(read('contracts/openapi.yaml'))
    try:
        validate_openapi(api)
        check(True, 'OpenAPI')
    except Exception as exc:
        check(False, 'OpenAPI inválido: ' + str(exc)[:1200])
    operations = data('contracts/operaciones.json')
    unique((x['id'] for x in operations), 'operationId catálogo')
    actual_ids = []
    for path, verbs in api['paths'].items():
        for method, operation in verbs.items():
            if method not in ['get', 'post', 'put', 'patch', 'delete', 'head', 'options', 'trace']:
                continue
            oid = operation['operationId']
            actual_ids.append(oid)
            for rid in operation['x-requirements']:
                check(rid in reqs and reqs[rid]['phase'] == 1, f'{oid}: requisito de fase 1 inválido.')
            check(bool(operation.get('x-permission')), oid + ': permiso ausente.')
    unique(actual_ids, 'operationId OpenAPI')
    check(set(actual_ids) == {x['id'] for x in operations}, 'Catálogo de operaciones distinto de OpenAPI.')
    for operation in operations:
        spec = api['paths'].get(operation['path'], {}).get(operation['method'], {})
        check(spec.get('operationId') == operation['id'], 'Ruta/operación divergente: ' + operation['id'])
        check(spec.get('x-requirements') == operation['requirements'], 'Requisitos divergentes: ' + operation['id'])
        check(spec.get('x-permission') == operation['permission'], 'Permiso divergente: ' + operation['id'])
        if operation['business'] and operation['method'] != 'get':
            check(any(x.get('name') == 'Idempotency-Key' and x.get('required') for x in spec.get('parameters', [])), 'Mutación sin idempotencia: ' + operation['id'])
    for name, schema in api['components']['schemas'].items():
        try:
            Draft202012Validator.check_schema(schema)
            check(True, name)
        except Exception as exc:
            check(False, 'Esquema ' + name + ': ' + str(exc)[:600])
    events = data('contracts/eventos.schema.json')
    try:
        Draft202012Validator.check_schema(events)
        check(True, 'Esquema de eventos')
    except Exception as exc:
        check(False, 'Esquema de eventos: ' + str(exc)[:600])
    fixtures = data('contracts/ejemplos_validacion.json')
    for fixture in fixtures:
        schema = events if fixture['kind'] == 'event' else {
            '$ref': '#/components/schemas/' + fixture['schema'], 'components': api['components']
        }
        errors = list(Draft202012Validator(schema, format_checker=FormatChecker()).iter_errors(fixture['payload']))
        check((not errors) == fixture['valid'], fixture['id'] + ': aceptación/rechazo de fixture incorrecto.')

    COUNTS.update(markdown_files=len(files), local_links=links, requirements=len(reqs),
                  phase1_requirements=sum(x['phase'] == 1 for x in reqs.values()),
                  tasks=len(tasks), phase1_tasks=sum(x['phase'] == 1 for x in tasks.values()),
                  screens=len(screens), planned_acceptance_cases=len(cases),
                  openapi_operations=len(actual_ids), component_schemas=len(api['components']['schemas']),
                  contract_fixtures=len(fixtures))
    result = {'scope': 'DOCUMENTATION_AND_CONTRACTS_ONLY', 'application_tested': False,
              'baseline_mode': args.baseline, 'generated_at': datetime.now(timezone.utc).isoformat(),
              'checks': CHECKS, 'errors': ERRORS, 'counts': COUNTS,
              'validators': {name: importlib.metadata.version(name) for name in
                             ['PyYAML', 'jsonschema', 'openapi-spec-validator', 'markdown-it-py']}}
    (ROOT / 'control/resultado_validacion.json').write_text(json.dumps(result, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    print(json.dumps(result, ensure_ascii=False, indent=2))
    return 1 if ERRORS else 0


if __name__ == '__main__':
    sys.exit(main())
