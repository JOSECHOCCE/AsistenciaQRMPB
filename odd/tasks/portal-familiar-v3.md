# Tareas de Portal Familiar v3 — Sistema de Asistencia Escolar

**Feature:** Portal Familiar v3 (`portal-familiar-v3`)  
**Fecha de inicio:** 2026-10-14  
**Estado general:** COMPLETED (4/4 tareas completadas - Bloque 10 finalizado)  
**Modo TDD:** ON (Vitest + PostgreSQL 18.6 real; reporte continuo de 4 métricas)  
**Ruta de implementación:** Direct / Organic Driven Development  

## Objetivo
Implementar el subsistema de backend y API del Portal Familiar de Asistencia Escolar v3 (RF-POR-01 a RF-POR-04), garantizando que los apoderados institucionales consulten exclusivamente a los estudiantes con vínculo familiar activo y vigente, visualicen de forma independiente y veraz los dos controles (puerta y aula) de la jornada actual, accedan a resúmenes acumulados con cálculos normativos exactos sin distorsión por días no lectivos, exploren el calendario accesible sin depender exclusivamente del color, y dispongan del historial consolidado y exportación protegida de constancias individuales sin filtración de datos de terceros.

## Restricciones y Reglas No Negociables
- **Aislamiento por vínculo familiar (CURRENT_GUARDIAN_LINK):** Un apoderado solo puede acceder a la información de estudiantes con vínculo activo vigente (`status = 'ACTIVE'`, `valid_from <= today`, `valid_to IS NULL OR valid_to >= today`). Cambiar el ID en la solicitud jamás permite ver datos o asistencia de otro menor (`ForbiddenError`).
- **Dos controles independientes:** Puerta y aula se reportan por separado; jamás se fabrica el registro de uno a partir del otro ni se deduce asistencia cruzada.
- **Sesión inconclusa = PENDING:** Una sesión de aula en estado `PLANNED`, `OPEN` o con calidad `REQUIRES_REVIEW` nunca se muestra como falta/ausencia para el apoderado; se reporta explícitamente como pendiente o sesión en curso.
- **Fórmulas normativas exactas:** En resúmenes acumulados, el universo se construye desde la fecha de matrícula efectiva hasta hoy; días futuros, días no lectivos y exenciones no inflan faltas.
- **Calendario accesible:** La visualización de cada fecha incluye texto descriptivo e iconografía; prohibido depender únicamente de códigos de color.
- **Exportación segura de constancias:** La generación y descarga de constancias de asistencia revalida la vigencia del vínculo familiar al crear y al descargar. La revocación del vínculo bloquea de inmediato cualquier descarga.
- **Sin datos sensibles ni de terceros:** El apoderado no tiene acceso a notas internas de discrepancias, auditoría técnica confidencial ni datos personales de contacto del docente.
- **Avance estrictamente tarea por tarea:** Prohibido agrupar tareas o avanzar en paralelo sin verificación, evidencia y commit de la tarea previa.

## Specs
- **S1 (RF-POR-01):** "Mostrar estudiantes vinculados y dos controles independientes de hoy." (backlog/10_portal.md)
- **S2 (RF-POR-01):** "Seleccionar un hijo muestra sus estados y contexto de cierre." (backlog/10_portal.md)
- **S3 (RF-POR-01):** "Cambiar ID no permite datos/fotos de otro estudiante." (backlog/10_portal.md)
- **S4 (RF-POR-02):** "Contar ingresos, presencia, ausencias, tardanzas, justificaciones y pendientes por contexto." (backlog/10_portal.md)
- **S5 (RF-POR-02):** "Desde matrícula hasta hoy los totales no duplican jornadas." (backlog/10_portal.md)
- **S6 (RF-POR-02):** "Días futuros/no lectivos/exentos no inflan faltas." (backlog/10_portal.md)
- **S7 (RF-POR-03):** "Calendario con dos estados por fecha, leyenda y detalle accesible." (backlog/10_portal.md)
- **S8 (RF-POR-03):** "Un día muestra ingreso y aula con su estado independiente." (backlog/10_portal.md)
- **S9 (RF-POR-03):** "No usa solo color ni convierte datos faltantes en ausencia." (backlog/10_portal.md)
- **S10 (RF-POR-04):** "Filtrar año/mes/rango, paginar y descargar constancia de estudiante propio." (backlog/10_portal.md)
- **S11 (RF-POR-04):** "Cambio de sección conserva información histórica correcta." (backlog/10_portal.md)
- **S12 (RF-POR-04):** "Vínculo revocado bloquea nueva descarga aunque export esté preparado." (backlog/10_portal.md)

## Tasks
- [x] **T-POR-01**: Portal familiar hoy (RF-POR-01) — Specs: S1, S2, S3 — Route: Direct / Inline — Commit: `7f56969` (feat)
- [x] **T-POR-02**: Resumen familiar separado (RF-POR-02) — Specs: S4, S5, S6 — Route: Direct / Inline — Commit: `4e7e9d7` (feat)
- [x] **T-POR-03**: Calendario familiar (RF-POR-03) — Specs: S7, S8, S9 — Route: Direct / Inline — Commit: `7207ba6` (feat)
- [x] **T-POR-04**: Historial y constancia familiar (RF-POR-04) — Specs: S10, S11, S12 — Route: Direct / Inline — Commit: `c6000e6` (feat)

## Log
- **L1 (2026-10-14):** Usuario solicita: "que bloque sigue y en cristian engeneral de uqe trata para que lo imlementes ese bloqque completo" y confirma: "aya entonces adlenate". Se crea el documento de especificación y tracking ODD para Bloque 10 Portal Familiar (4 tareas).
- **L2 (2026-10-14):** T-POR-01 completada y verificada al 100% (9 tests passing en `tests/integration/portal-por-01.test.ts`, `tsc --noEmit` sin errores). Evidencia documentada en `control/evidencias/T-POR-01.md`. Métricas TDD del bloque: 0 previas + 9 nuevas = 9 total acumulado (100% Pass). Estado: DONE. Siguiente elegible: T-POR-02.
- **L3 (2026-10-15):** T-POR-02 completada y verificada al 100% (8 tests passing en `tests/integration/portal-por-02.test.ts`, 17 tests acumulados en bloque 10, `tsc --noEmit` sin errores). Evidencia documentada en `control/evidencias/T-POR-02.md`. Métricas TDD del bloque: 9 previas + 8 nuevas = 17 total acumulado (100% Pass). Estado: DONE. Siguiente elegible: T-POR-03.
- **L4 (2026-10-15):** Usuario autoriza inicio de T-POR-03 (Calendario familiar, RF-POR-03). Iniciando ciclo TDD estricto con especificación de pruebas y fixtures para TC-POR-03-P y TC-POR-03-N.
- **L5 (2026-10-15):** T-POR-03 completada y verificada al 100% (11 tests passing en `tests/integration/portal-por-03.test.ts`, 28 tests acumulados en bloque 10, `tsc --noEmit` sin errores). Evidencia documentada en `control/evidencias/T-POR-03.md`. Métricas TDD del bloque: 17 previas + 11 nuevas = 28 total acumulado (100% Pass). Estado: DONE. Siguiente elegible: T-POR-04.
- **L6 (2026-10-15):** Usuario autoriza inicio de T-POR-04 (Historial y constancia familiar, RF-POR-04). Iniciando ciclo TDD estricto con especificación de pruebas y fixtures para TC-POR-04-P y TC-POR-04-N.
- **L7 (2026-10-15):** T-POR-04 completada y verificada al 100% (9 tests passing en `tests/integration/portal-por-04.test.ts`, 37 tests acumulados en bloque 10, `tsc --noEmit` sin errores). Suite completa del Bloque 10 (4/4 suites, 37/37 tests) exitosa al 100%. Evidencia documentada en `control/evidencias/T-POR-04.md`. Métricas TDD del bloque: 28 previas + 9 nuevas = 37 total acumulado (100% Pass). Estado: DONE. Bloque 10 (Portal Familiar v3) finalizado al 100% (4/4 tareas cerradas). Commit: `c6000e6`. Siguiente bloque: Bloque 11 (Reportes e Indicadores).


