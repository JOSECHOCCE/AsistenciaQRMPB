# Tareas de Control de Asistencia en Aula v3 — Sistema de Asistencia Escolar

**Feature:** Control de Asistencia en Aula v3 (`control-asistencia-aula-v3`)  
**Fecha de inicio:** 2026-10-14  
**Estado general:** IN_PROGRESS (6/12 tareas completadas)  
**Modo TDD:** ON (Vitest + PostgreSQL 18.6 real; reporte continuo de 4 métricas)  
**Ruta de implementación:** Direct / Organic Driven Development  

## Adaptación vigente: aula sin tardanzas ni faltas

El propietario indicó: «ADAPTALO A CODIGO, EN EL AULA NO EXISTE ARDANZA NI FALTA». La decisión DEC-18 conserva «No registrado» al cerrar sin contarlo como falta. Puerta permanece independiente y los datos históricos no se eliminan ni reclasifican automáticamente. Los registros de avance anteriores son evidencia del comportamiento previo, no de esta adaptación.

- [x] **T-CLA-05** · Verificada · Presencia ordinaria sin clasificación nueva de puntualidad y resultados históricos conservados; pruebas enfocadas y revisión independiente documentadas en `control/evidencias/T-CLA-05.md`. Commit local `12b40fb`.
- [x] **T-CLA-08** · Verificada · El resumen identifica estudiantes sin registro; replay histórico y contrato conservados. Pruebas y revisión independiente en `control/evidencias/T-CLA-08.md`. El cierre sigue pendiente en T-CLA-09. Commit local `e041d84`.
- [x] **T-CLA-09** · Verificada · El cierre no genera faltas; la consulta explícita de «No registrado» sigue pendiente. Pruebas y revisión independiente en `control/evidencias/T-CLA-09.md`. Commit local `359c1c6`.
- [x] **T-CLA-01** · Verificada · El padrón de una lista cerrada proyecta «No registrado» y conserva estados existentes; prueba y revisión independiente en `control/evidencias/T-CLA-01.md`. Commit local `51b9dcc`.
- [x] **T-COR-01** · Verificada · Solicitudes nuevas de aula sin falta, exención ni puntualidad; puerta y replays preservados. Evidencia en `control/evidencias/T-COR-01.md`. Commit local `0d046d1`.
- [x] **T-COR-02** · Verificada · Decisiones de aula sin nuevas faltas ni tardanzas; presencia omitida verificada y puerta/historial conservados. Evidencia en `control/evidencias/T-COR-02.md`. Commit local `594d4bb`.
- [x] **T-COR-03** · Verificada · El resumen distingue «No registrado» de pendientes con lectura consistente; puerta e historial preservados. Evidencia en `control/evidencias/T-COR-03.md`. Commit local `1547bb9`.
- [x] **T-SUP-02** · Verificada · El detalle distingue «No registrado» de pendientes y faltas históricas. Prueba y revisión independiente en `control/evidencias/T-SUP-02.md`. Commit local `2f23db6`.
- [x] **T-SUP-01** · Verificada · El resumen cuenta «No registrado» en listas cerradas; prueba y revisión independiente en `control/evidencias/T-SUP-01.md`. Commit local `2cef740`.
- [ ] **T-SUP-03** · En revisión · Comprobar que no se generen discrepancias por un registro de aula inexistente.
- [ ] **T-POR-02 / T-POR-03 / T-REP-01** · Pendientes de revisión secuencial · Evitar que las consultas o los reportes inventen faltas de aula; conservar resultados históricos.

La siguiente tarea no comienza hasta verificar y registrar la anterior conforme al flujo del proyecto. El runner de esta adaptación es Vitest con PostgreSQL temporal; no utilizar la base predeterminada.

## Objetivo
Implementar el subsistema de control de asistencia diaria en aula independiente, garantizando registro ordenado y trazable de presencia por sección anual (`school_id, section_id, school_day`), ciclo de vida de sesiones (`PLANNED` -> `OPEN` -> `CLOSING` -> `CLOSED`), inicio exclusivo de sesión con snapshot de padrón inmutable, flujo disciplinado de escaneo QR y registro manual, soporte de modalidades de puntualidad (`AT_ARRIVAL` y `ROLL_CALL`), rectificación previa al cierre, resumen de cierre no destructivo, cierre atómico con conversión exclusiva de pendientes a ausentes, y transferencia/reapertura controlada.

## Restricciones y Reglas No Negociables
- **Independencia absoluta de puerta y aula:** No se exige ni fabrica el registro del otro; falta en puerta es `NO_ENTRY`, nunca ausencia automática de aula (`ABSENT`). Alumno sin ingreso de puerta obtiene preview y presencia de aula válida.
- **Unicidad de sesión diaria:** Exactamente una sesión por `(school_id, section_id, school_day)`. Salón físico o curso no identifica al grupo.
- **Sesión no iniciada = PENDING:** Una sesión no iniciada o en curso jamás publica ausencias parciales ni automáticas por job. Faltas solo al cerrar.
- **Responsable y propietario único:** Solo un responsable autorizado asume la propiedad de la sesión abierta (`owner_id`, `ownership_version`). Dos inicios concurrentes no crean sesiones ni dueños duplicados.
- **Padrón esperado (Snapshot):** Padrón fijado inmutable de alumnos matriculados al iniciar sesión; exenciones respetadas.
- **Puntualidad por procedimiento:** En `ROLL_CALL` nunca deducir tardanza solo por la hora de escaneo; puntualidad declarada o `UNDETERMINED`.
- **Sin datos reales de menores:** Fixtures sintéticos estrictos en pruebas y código.
- **Avance estrictamente tarea por tarea:** Prohibido agrupar tareas o avanzar en paralelo.

## Lista de Tareas

- [x] **T-CLA-01**: Sesiones diarias esperadas (RF-CLA-01)
  - *Alcance:* Listar y materializar una sesión por sección/día con estado `PLANNED` y padrón aplicable (`class_sessions`, `class_roster`). Docente ve sus secciones autorizadas (filtros pendientes/abiertas/finalizadas). Operaciones `listClassSessions`, `getClassSession`, `getClassRoster`.
  - *Criterio de aceptación:* TC-CLA-01-P (docente ve sus secciones pendientes/abiertas/finalizadas) / TC-CLA-01-N (sesión no iniciada nunca aparece como lista de ausentes; restricciones de acceso).
  - *Estado:* DONE. Verificado con `tests/integration/classroom-cla-01.test.ts` (7/7 tests, 270 acumulados en 32 suites al 100% GREEN).

- [x] **T-CLA-02**: Inicio exclusivo de sesión (RF-CLA-02)
  - *Alcance:* Iniciar atómicamente, fijar propietario (`owner_id`), `ownership_version`, horario, modalidad y snapshot de padrón esperado inmutable. Control de concurrencia. Operación `startClassSession`.
  - *Criterio de aceptación:* TC-CLA-02-P (primer responsable autorizado obtiene sesión OPEN) / TC-CLA-02-N (dos inicios concurrentes no crean sesiones ni dueños duplicados).
  - *Estado:* DONE. Verificado con `tests/integration/classroom-cla-02.test.ts` (10/10 tests, 280 acumulados en 33 suites al 100% GREEN).

- [x] **T-CLA-03**: Preview QR en aula (RF-CLA-03)
  - *Alcance:* Apertura de contexto de escaneo de aula y generación de preview temporal congelado (30s) al escanear QR (`scan_previews`), validando carnet, pertenencia a sección y propietario actual. Operaciones `createScanContext`, `previewQr`, `cancelPreview`.
  - *Criterio de aceptación:* TC-CLA-03-P (alumno sin ingreso de puerta obtiene preview de aula válido) / TC-CLA-03-N (alumno de otra sección y docente ajeno son rechazados).
  - *Estado:* DONE. Verificado con `tests/integration/classroom-cla-03.test.ts` (9/9 tests, 289 acumulados en 34 suites al 100% GREEN).

- [x] **T-CLA-04**: Presencia confirmada en aula (RF-CLA-04)
  - *Alcance:* Confirmación atómica transaccional de presencia (`class_results`), consumo de preview, emisión de evento outbox (`ClassroomAttendanceRecorded.v1`), auditoría append-only e idempotencia total con `Idempotency-Key` sin exigir registro de puerta. Operaciones `confirmClass`, `confirmClassPresence`, `getClassResults`, `getClassResult`.
  - *Criterio de aceptación:* TC-CLA-04-P (escaneo confirmado se recupera al recargar y no crea ingreso general) / TC-CLA-04-N (doble clic o segunda lectura no suma otro día asistido; rechazo por TTL expirado, no propietario o sección ajena).
  - *Estado:* DONE. Verificado con `tests/integration/classroom-cla-04.test.ts` (9/9 tests, 340 acumulados en 41 suites al 100% GREEN).

- [x] **T-CLA-05**: Puntualidad por procedimiento (RF-CLA-05)
  - *Alcance:* Modalidades `AT_ARRIVAL` (umbral horario) y `ROLL_CALL` (declarada o `UNDETERMINED`), sin deducir tardanza por hora de escaneo en lista. Operaciones `confirmClass`, `declarePunctuality`.
  - *Criterio de aceptación:* TC-CLA-05-P (ROLL_CALL marca ON_TIME tras el horario si es declarado; AT_ARRIVAL calcula por umbral; declarePunctuality rectifica y audita) / TC-CLA-05-N (sin observación suficiente queda estrictamente UNDETERMINED; LATE sin motivo rechazado; sesión cerrada inmutable).
  - *Estado:* DONE. Verificado con `tests/integration/classroom-cla-05.test.ts` (10/10 tests al 100% GREEN).

- [x] **T-CLA-06**: Registro manual de aula (RF-CLA-06)
  - *Alcance:* Registro de presencia sin carnet restringido al padrón de la sección, con verificación de identidad y motivo obligatorio. Operaciones `previewManual`, `registerManualClassPresence`.
  - *Criterio de aceptación:* TC-CLA-06-P (registro manual exitoso en padrón snapshot, guarda method = MANUAL, actor y motivo sin alterar pertenencia) / TC-CLA-06-N (nombre libre o alumno fuera de padrón snapshot rechazado; motivo insuficiente o identidad no verificada rechazados).
  - *Estado:* DONE. Verificado con `tests/integration/classroom-cla-06.test.ts` (11/11 tests al 100% GREEN).

- [x] **T-CLA-07**: Rectificación antes de cierre (RF-CLA-07)
  - *Alcance:* Retiro o corrección de registro erróneo mientras la sesión permanece `OPEN`, volviendo a `PENDING` con auditoría append-only sin borrar eventos previos. Operación `rectifyClassPresence` / `invalidateOpenResult`.
  - *Criterio de aceptación:* TC-CLA-07-P / TC-CLA-07-N.
  - *Estado:* DONE. Verificado con `tests/integration/classroom-cla-07.test.ts` (11/11 tests al 100% GREEN).

- [x] **T-CLA-08**: Resumen de cierre (RF-CLA-08)
  - *Alcance:* Generación de resumen transaccional de cierre con `closePreviewId`, conteos, lista nominativa de futuros ausentes y TTL de 60s. Operación `previewClassClose` / `previewClassClosure`.
  - *Criterio de aceptación:* TC-CLA-08-P / TC-CLA-08-N.
  - *Estado:* DONE. Verificado con `tests/integration/classroom-cla-08.test.ts` (11/11 tests al 100% GREEN).

- [x] **T-CLA-09**: Cierre atómico del aula (RF-CLA-09)
  - *Alcance:* Transición `OPEN` -> `CLOSING` -> `CLOSED` con commit atómico, convirtiendo únicamente `PENDING` en `ABSENT`, preservando `PRESENT` y `EXEMPT`. Operación `closeClassSession`.
  - *Criterio de aceptación:* TC-CLA-09-P / TC-CLA-09-N.
  - *Estado:* DONE. Verificado con `tests/integration/classroom-cla-09.test.ts` (9/9 tests al 100% GREEN).

- [x] **T-CLA-10**: Transferencia y toma de control (RF-CLA-10)
  - *Alcance:* Transferencia ordenada o toma de control administrativa de sesión abierta (`owner_id`, `ownership_version`), invalidando previews pendientes del dueño anterior. Operaciones `requestTransfer`, `acceptTransfer`, `takeOverSession`, `cancelTransfer`.
  - *Criterio de aceptación:* TC-CLA-10-P / TC-CLA-10-N.
  - *Estado:* DONE. Verificado con `tests/integration/classroom-cla-10.test.ts` (12/12 tests al 100% GREEN).

- [x] **T-CLA-11**: Recuperación de sesión incompleta (RF-CLA-11)
  - *Alcance:* Job de supervisión e inspección que detecta sesiones no iniciadas o incompletas sin cerrarlas como ausentes automáticamente; alerta de calidad. Operación `auditIncompleteSessions`.
  - *Criterio de aceptación:* TC-CLA-11-P / TC-CLA-11-N.
  - *Estado:* DONE. Verificado con `tests/integration/classroom-cla-11.test.ts` (5/5 tests al 100% GREEN).

- [x] **T-CLA-12**: Reapertura administrativa (RF-CLA-12)
  - *Alcance:* Reapertura excepcional de sesión cerrada exclusivamente por `ADMIN` con motivo y auditoría, preservando registros individuales y retornando ausencias automáticas a `PENDING`. Operación `reopenClassSession`.
  - *Criterio de aceptación:* TC-CLA-12-P / TC-CLA-12-N.
  - *Estado:* DONE. Verificado con `tests/integration/classroom-cla-12.test.ts` (8/8 tests al 100% GREEN).

## Progreso y Cierre
- 2026-10-14: Creación de documento de tracking ODD para Bloque 07 Control de Asistencia en Aula (12 tareas) e inicio de T-CLA-01.
- 2026-10-14: T-CLA-01 completada exitosamente. Migración 027 aplicada, DTOs y `ClassroomService` implementados, 7/7 pruebas de integración pasando, suite completa 270/270 tests en 32 suites (100% GREEN). Evidencia en `control/evidencias/T-CLA-01.md`.
- 2026-10-14: T-CLA-02 completada exitosamente. `startClassSession` implementado en `ClassroomService`, DTOs creados, 10/10 pruebas de integración pasando, suite completa 280/280 tests en 33 suites (100% GREEN). Evidencia en `control/evidencias/T-CLA-02.md`.
- 2026-10-14: T-CLA-03 completada exitosamente. Migración 028 aplicada, `createScanContext`, `previewQr` y `cancelPreview` implementados en `ClassroomService`, 9/9 pruebas de integración pasando, suite completa 289/289 tests en 34 suites (100% GREEN). Evidencia en `control/evidencias/T-CLA-03.md`.
- 2026-10-14: T-CLA-08 completada exitosamente. Migración 033 (`app.close_previews`), `previewClassClose` con TTL de 60s y lista nominativa de ausentes, 11/11 tests pasando (100% GREEN). Evidencia en `control/evidencias/T-CLA-08.md`.
- 2026-10-14: T-CLA-09 completada exitosamente. `closeClassSession` con atomicidad en PostgreSQL, conversión de PENDING a ABSENT sin hora ficticia, outbox y auditoría, 9/9 tests pasando (100% GREEN). Evidencia en `control/evidencias/T-CLA-09.md`.
- 2026-10-14: T-CLA-10 completada exitosamente. Migración 034 (`app.session_transfers`), operaciones `requestTransfer`, `acceptTransfer`, `takeOverSession` y `cancelTransfer` con invalidación de previews del dueño anterior, 12/12 tests pasando (100% GREEN). Evidencia en `control/evidencias/T-CLA-10.md`.
- 2026-10-14: T-CLA-11 completada exitosamente. Métodos auditIncompleteSessions y runInternalJob implementados en ClassroomService, reconexión de cliente verificada con persistencia intacta, sesiones pasadas OPEN/PLANNED marcadas con REQUIRES_REVIEW sin generar faltas automáticas, 5/5 tests pasando (100% GREEN). Evidencia en `control/evidencias/T-CLA-11.md`.
- 2026-10-14: T-CLA-12 completada exitosamente. Migración 035 aplicada, métodos previewClassReopen y reopenClassSession implementados en ClassroomService, reversión auditada de ausencias automáticas a PENDING, preservación de presentes y registros aprobados en closure_history con incremento de closure_cycle, outbox ClassroomSessionReopened.v1 y auditoría inmutable, 8/8 tests pasando (100% GREEN). Bloque 07 Control de Asistencia en Aula completamente cerrado (12/12 tareas completadas). Evidencia en `control/evidencias/T-CLA-12.md`.
