# ST-07 — Importación y revisión por fila

Tarea: T-UX-07-D. Ruta ODD directa para revisión de diseño.

## Especificación

- S1 · DEC-19 / RF-STU-04: importar el padrón anual del colegio (CSV UTF-8 / XLSX sin macros ni fórmulas), seleccionar año lectivo, mapear columnas y previsualizar altas, coincidencias, diferencias de sección, rechazos y totales por sección sin modificar datos.
- S2 · RF-STU-05: confirmar explícitamente filas válidas (parcial o completo), respetar vigencia para diferencias de sección sin alterar jornadas pasadas, conservar estado de estudiantes omitidos y ofrecer descarga de informe confirmado por servidor.
- S3 · Estándar visual del propietario («recuerda profesional ordenado, nada generico»): marco institucional ST-04/ST-05/ST-06, sin nombres de ejemplo ni controles de demostración visibles, sin pruebas de frontend.

## Estado

- T-UX-07-D · DONE · [Revisión 01](../../design/ST-07/revision-01.md) aprobada el 2026-11-23 («me gusta integralo»). Evidencia en [T-UX-07-D](../../control/evidencias/T-UX-07-D.md).
- T-STU-04 · DONE (`cd3e555`) · Vista previa `ROSTER` DEC-19 + parser seguro CSV/XLSX + migración `048`.
- T-STU-05 · DONE (`7868334`) · Commit atómico e idempotente `ROSTER` DEC-19 + protección de padrones fijados.
- T-UX-07-I · DONE (`0434f16`) · Endpoints `/api/v1/imports/*` y vista ST-07 integrados en `/workspace → Estudiantes → Padrón de estudiantes → Importar padrón` y aprobados explícitamente por el propietario el 2026-11-23 («aprobada»). Evidencia en [T-UX-07-I](../../control/evidencias/T-UX-07-I.md).

## Log

- L1 — Instrucción del propietario (2026-11-23): «recuerda profesional ordenado, nada generico». Preparada revisión 01 en `public/design/st-07/` en estado `REVIEW`, sin pruebas ni commit.
- L2 — Aprobación explícita del propietario (2026-11-23): «me gusta integralo». Cierre de `T-UX-07-D` (`DONE`) antes de iniciar `T-STU-04`.
- L3 — 2026-11-23: `T-STU-04` (`cd3e555`) y `T-STU-05` (`7868334`) cerradas con TDD backend y verificación independiente PASS; `T-UX-07-I` integrada en `/workspace` (`0434f16`) sin pruebas de frontend (`import-http.test.ts` 4/4, `node --check`, `typecheck` y revisión independiente de seguridad PASS).
- L4 — Aprobación explícita del propietario (2026-11-23): «aprobada». Cierre definitivo de `T-UX-07-I` (`DONE`).
