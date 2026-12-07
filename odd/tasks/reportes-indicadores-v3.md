# Tareas de Reportes e Indicadores v3 — Sistema de Asistencia Escolar

**Feature:** Reportes e Indicadores v3 (`reportes-indicadores-v3`)  
**Fecha de inicio:** 2026-10-15  
**Estado general:** DONE (4/4 tareas completadas)  
**Modo TDD:** ON (Vitest + PostgreSQL 18.6 real; reporte continuo de 4 métricas)  
**Ruta de implementación:** Direct / Organic Driven Development  

## Objetivo
Implementar el subsistema institucional de Reportes e Indicadores de Asistencia Escolar v3 (RF-REP-01 a RF-REP-04), garantizando el cálculo exacto e inmutable de fórmulas normativas de asistencia en aula, ingresos en puerta y tasas de puntualidad con desglose de justificaciones, exclusión rigurosa de días no lectivos y exenciones sin inflar denominadores, soporte de estados pendientes en cobertura, autorización estricta por ámbito (ADMIN global, TUTOR acotado exclusivamente a secciones vigentes asignadas) y generación de exportaciones seguras en CSV (con neutralización de inyección de fórmulas) y PDF con trazabilidad de autoría y filtros.

## Restricciones y Reglas No Negociables
- **Fórmulas normativas exactas:**
  - Aula: `100 * P / (P + A)` sobre concluidos; cobertura `100 * (P + A) / (P + A + Q)` cuando denominador > 0; exentos `X` excluidos de tasas; ausencias justificadas permanecen dentro de `A` (nunca se descuentan silenciosamente).
  - Puerta: `100 * E / (E + N)` sobre días concluidos normales; exentos y jornadas en revisión/abiertas reportadas aparte como pendientes `Q`.
  - Puntualidad: `100 * T / (T + O)` sobre registros clasificables; `U` (indeterminados/null) mostrados aparte y jamás convertidos a puntual.
  - Denominador cero = `null` / `N/A`.
- **Aislamiento por rol y sección (ADMIN_OR_TUTOR_SCOPE):** Un docente tutor solo puede consultar y exportar datos correspondientes a sus secciones vigentes asignadas (`active = true`, `academic_year_id`). Intentar consultar secciones ajenas o manipular filtros es rechazado inmediatamente con `ForbiddenError`. Administradores institucionales (`ADMIN`) acceden al consolidado escolar.
- **Exportación segura (CSV / PDF):** Neutralización de inyección de fórmulas en CSV ante celdas que inicien con `=`, `+`, `-`, `@`. Exportaciones protegidas con validación de credenciales y autorización por objeto en la creación y descarga.
- **Avance estrictamente tarea por tarea:** Prohibido agrupar tareas o avanzar en paralelo sin verificación, evidencia y commit de la tarea previa.

## Specs
- **S1 (RF-REP-01):** "P=8,A=2,Q=1,X=1 produce 80 % y cobertura 90.91 %." (backlog/11_reportes.md)
- **S2 (RF-REP-01):** "Denominador cero muestra N/A; justificada no se descuenta silenciosamente." (backlog/11_reportes.md)
- **S3 (RF-REP-01):** "Probar 8 presentes, 2 ausentes, 1 pendiente y 1 exento; comprobar N/A y puntualidad indeterminada." (backlog/11_reportes.md)
- **S4 (RF-REP-02):** "Tutor obtiene reporte solo de secciones vigentes autorizadas." (backlog/11_reportes.md)
- **S5 (RF-REP-02):** "Filtro manipulado o sección ajena no expande alcance." (backlog/11_reportes.md)
- **S6 (RF-REP-03):** "CSV conserva caracteres, datos y contexto seleccionado." (backlog/11_reportes.md)
- **S7 (RF-REP-03):** "Celda con fórmula no se exporta como instrucción ejecutable." (backlog/11_reportes.md)
- **S8 (RF-REP-04):** "PDF legible declara filtros/fecha y funciona independientemente del CSV." (backlog/11_reportes.md)
- **S9 (RF-REP-04):** "Job/URL ajena no permite descargar datos privados." (backlog/11_reportes.md)

## Tasks
- [x] **T-REP-01**: Cálculo de indicadores (RF-REP-01) — Specs: S1, S2, S3 — Route: Direct / Inline — Commit: `4549ee5` (feat)
- [x] **T-REP-02**: Reportes autorizados (RF-REP-02) — Specs: S4, S5 — Route: Direct / Inline — Commit: `c639255` (feat)
- [x] **T-REP-03**: Exportación CSV (RF-REP-03) — Specs: S6, S7 — Route: Direct / Inline — Commit: `872f6aa` (feat)
- [x] **T-REP-04**: Exportación PDF (RF-REP-04) — Specs: S8, S9 — Route: Direct / Inline — Commit: `e839b5b` (feat)

## Log
- **L1 (2026-10-15):** Usuario autoriza el inicio del Bloque 11 (Reportes e Indicadores). Se crea el documento de especificación y tracking ODD con 4 tareas y su espejo en Engram memory `odd/reportes-indicadores-v3/tasks`. Se inicia T-REP-01 (Cálculo de indicadores, RF-REP-01).
- **L2 (2026-10-15):** T-REP-01 completada y verificada al 100% (11 tests passing en `tests/integration/report-rep-01.test.ts`, `tsc --noEmit` sin errores). Evidencia documentada en `control/evidencias/T-REP-01.md`. Métricas TDD del bloque: 0 previas + 11 nuevas = 11 total acumulado (100% Pass). Estado: DONE. Commit: `4549ee5`. Siguiente elegible: T-REP-02.
- **L3 (2026-10-15):** T-REP-02 completada y verificada al 100% (9 tests passing en `tests/integration/report-rep-02.test.ts`, 20 tests acumulados en bloque 11, `tsc --noEmit` sin errores). Evidencia documentada en `control/evidencias/T-REP-02.md`. Métricas TDD del bloque: 11 previas + 9 nuevas = 20 total acumulado (100% Pass). Estado: DONE. Commit: `c639255`. Siguiente elegible: T-REP-03.
- **L4 (2026-10-15):** T-REP-03 completada y verificada al 100% (11 tests passing en `tests/integration/report-rep-03.test.ts`, 31 tests acumulados en bloque 11, `tsc --noEmit` sin errores). Implementado generador y sanitizador CSV (`src/server/reports/csv_export.ts`) con BOM UTF-8 y neutralización obligatoria de inyección de fórmulas (`=, +, -, @`). Operaciones `createExport`, `getExport` y `downloadExport` con autorización estricta por objeto y revalidación de vigencia. Evidencia documentada en `control/evidencias/T-REP-03.md`. Métricas TDD del bloque: 20 previas + 11 nuevas = 31 total acumulado (100% Pass). Estado: DONE. Commit: `872f6aa`. Siguiente elegible: T-REP-04.
- **L5 (2026-10-15):** T-REP-04 completada y verificada al 100% (9 tests passing en `tests/integration/report-rep-04.test.ts`, 40 tests acumulados en bloque 11, `tsc --noEmit` sin errores). Implementado generador PDF canónico (`src/server/reports/pdf_export.ts`), validación de estados PENDING/FAILED, descarga segura con revalidación y caducidad de token. Evidencia documentada en `control/evidencias/T-REP-04.md`. Métricas TDD del bloque: 31 previas + 9 nuevas = 40 total acumulado (100% Pass). Estado: DONE. Commit: `e839b5b`. Bloque 11 Reportes e Indicadores finalizado con éxito (4/4 tareas DONE).

