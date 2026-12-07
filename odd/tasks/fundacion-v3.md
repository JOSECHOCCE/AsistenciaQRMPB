# Tareas de Fundación v3 — Sistema de Asistencia Escolar

**Feature:** Fundación v3 (`fundacion-v3`)  
**Fecha de inicio:** 2026-10-13  
**Estado general:** IN_PROGRESS  
**Modo TDD:** OFF (Fundación / entorno / contratos iniciales; verificación funcional rigurosa por comando y PostgreSQL real)  
**Ruta de implementación:** Delegated / Direct ODD  

## Objetivo
Auditar el baseline documental v3, preparar el entorno técnico reproducible (Git, Node, TypeScript, Next.js, PostgreSQL 18 nativo, validadores de contratos), verificar Stitch MCP y producir la primera superficie visual ST-00 para revisión y aprobación humana antes de construir componentes UI.

## Restricciones y Reglas No Negociables
- Puerta y aula controles 100 % independientes; ningún registro crea o exige el otro.
- Primaria mañana / Secundaria tarde; horarios reales configurables (DP-01), no asumir 07:45 / 09:00.
- Aula 1 vez al día por sección; salón físico no identifica al grupo.
- Sesión no iniciada o inconclusa = PENDING; jamás generar faltas automáticas por job.
- Confirmación de identidad + commit atómico antes de éxito mostrado al usuario.
- Responsable único de sesión, transferencias explícitas y cierre versionado.
- Tutor de sección es asignación TEACHER; GUARDIAN es apoderado. Tutor no edita puerta.
- Puntualidad en aula ROLL_CALL no se deduce de la hora de lectura QR.
- Sin notificaciones de asistencia en fase 1; eventos internos preparados para fase 2.
- Sin datos reales de menores en código, fixtures, prompts, Stitch o logs.
- Todo cambio visible de frontend exige gate Stitch MCP y aprobación explícita de revisión.

## Lista de Tareas

- [x] **TASK-FND-01**: Auditar baseline v3, registrar decisiones y levantar inventario de entorno (T-FND-01)
  - *Alcance:* Auditar DEC-01..15, ADR-01..13, DP-01..12; verificar ausencia de dependencias de fase 2; auditar entorno Windows (Node 26, npm 11, Python 3.13, PostgreSQL 18.6 nativo, Docker, Stitch MCP, Engram); emitir informe de auditoría de entrada y registrar evidencia en `control/evidencias/T-FND-01.md`.
  - *Criterio de aceptación:* Inventario completo y verificado, baseline trazable, estado inicial de todas las tareas confirmado PENDING, ninguna afirmación de implementación ficticia.
  - *Evidencia:* [control/evidencias/T-FND-01.md](file:///c:/Users/yaran/Documents/antigravity/AsitenciaEscolar3/control/evidencias/T-FND-01.md). Estado: DONE.

- [x] **TASK-FND-02**: Preparar repositorio y entorno reproducible (T-FND-02)
  - *Alcance:* Inicializar repositorio Git local (`git init`), fijar `.gitignore` estricto (sin secretos, sin `.env*` privados), inicializar proyecto Node/TypeScript/Next.js modular alineado con arquitectura C4 (`src/modules/*`, `src/app`, `db/migrations`), scripts npm (`typecheck`, `lint`, `test`), fijar dependencias y lockfile reproducible.
  - *Criterio de aceptación:* Entorno arranca limpiamente, comandos de compilación/chequeo de tipos pasan, cero secretos expuestos.
  - *Evidencia:* [control/evidencias/T-FND-02.md](file:///c:/Users/yaran/Documents/antigravity/AsitenciaEscolar3/control/evidencias/T-FND-02.md). Estado: DONE.

- [x] **TASK-FND-06**: Verificar MCP Stitch y generar ST-00 para revisión humana (T-FND-06)
  - *Alcance:* Validar conexión y herramientas de Stitch MCP (`create_project`, `create_design_system`, `generate_screen_from_text`, etc.); crear o enlazar proyecto Stitch para el Sistema de Asistencia Escolar v3; generar diseño y estados obligatorios de ST-00 (Sistema visual y navegación); documentar prompt, proyecto, screen y revisión exacta; presentar revisión al usuario en `control/aprobaciones_stitch.md` para aprobación explícita antes de cualquier integración de UI.
  - *Criterio de aceptación:* ST-00 generado en Stitch MCP real con enlaces/IDs reales, estados de roles, responsive y errores presentes; gate de aprobación humana abierto sin asumir aprobación tácita.
  - *Evidencia:* [control/evidencias/T-FND-06.md](file:///c:/Users/yaran/Documents/antigravity/AsitenciaEscolar3/control/evidencias/T-FND-06.md). Estado: DONE (diseño T-UX-00-D en REVIEW presentado al usuario).

- [x] **TASK-FND-03**: Establecer base PostgreSQL 18 y mecanismo de migraciones (T-FND-03)
  - *Alcance:* Conectar contra servicio PostgreSQL 18.6 local; crear base de datos aislada (`asistencia_escolar_v3`), esquema privado, roles de migración y aplicación; configurar herramienta de migraciones reproducible; aplicar migraciones base de identidad y escuela.
  - *Criterio de aceptación:* DB reproducible, rollback ensayado, roles diferenciados sin superusuario para la aplicación.
  - *Evidencia:* [control/evidencias/T-FND-03.md](file:///c:/Users/yaran/Documents/antigravity/AsitenciaEscolar3/control/evidencias/T-FND-03.md). Estado: DONE (7/7 tests pasando en Vitest con PostgreSQL 18.6 real).

- [x] **TASK-FND-04**: Validar contratos OpenAPI 3.1.1, esquema de eventos y adaptadores base (T-FND-04)
  - *Alcance:* Validar `contracts/openapi.yaml` y `contracts/eventos.schema.json`; implementar tipos TypeScript, DTOs estrictos con Zod (`GateConfirmInput`, `CloseInput`, `GuardianPatch`), validador canónico de eventos, mapeo de errores seguros conforme a docs/13, Correlation ID y Unidad de Trabajo (UnitOfWork) transaccional.
  - *Criterio de aceptación:* Contratos validados, 15 vectores oficiales de prueba de `contracts/ejemplos_validacion.json` verificados al 100 %, errores canónicos seguros y rollback transaccional probado.
  - *Evidencia:* [control/evidencias/T-FND-04.md](file:///c:/Users/yaran/Documents/antigravity/AsitenciaEscolar3/control/evidencias/T-FND-04.md). Estado: DONE (33/33 tests pasando en Vitest).

- [x] **TASK-FND-05**: Crear fixtures y reloj controlado de pruebas (T-FND-05)
  - *Alcance:* Preparar datasets sintéticos de ~800 estudiantes, 40 secciones, hermanos y dos turnos; reloj de pruebas controlado sin confiar en la hora del cliente; escenarios temporales exactos.
  - *Criterio de aceptación:* Fixtures reproducibles sin datos reales de menores, reloj inyectable para pruebas de puntualidad y ventanas temporales, siembra idempotente en PostgreSQL probada.
  - *Evidencia:* [control/evidencias/T-FND-05.md](file:///c:/Users/yaran/Documents/antigravity/AsitenciaEscolar3/control/evidencias/T-FND-05.md). Estado: DONE (45/45 tests pasando en Vitest).

## Progreso y Evidencia
- 2026-10-13: Creación de documento de tracking ODD y espejo Engram. Inspección de entorno completada.
- 2026-10-13: T-FND-01 completada (Auditoría baseline).
- 2026-10-13: T-FND-02 completada (Entorno y scaffolding modular C4).
- 2026-10-13: T-FND-06 completada (Verificación Stitch MCP y generación ST-00).
- 2026-10-13: T-FND-03 completada (PostgreSQL 18, esquema app, migraciones reversibles, 7 tests pasando).
- 2026-10-13: T-FND-04 completada (Contratos OpenAPI, eventos, DTOs Zod, errores seguros, Correlation ID, UnitOfWork, 33 tests pasando).
- 2026-10-13: T-FND-05 completada (Clock controlado America/Lima, dataset sintético de 800 estudiantes, 40 secciones, 45 tests pasando).
- **Fase de Fundación (00_fundacion.md):** 6/6 tareas completadas (backend/arquitectura al 100 %, frontend ST-00 en revisión).
- **Siguiente bloque (01_identidad.md):** Gestionado de forma segregada en [identidad-v3.md](identidad-v3.md) (4/4 tareas completadas).


