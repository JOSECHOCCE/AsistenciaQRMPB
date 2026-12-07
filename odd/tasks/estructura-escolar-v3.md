# Tareas de Estructura Escolar v3 — Sistema de Asistencia Escolar

**Feature:** Estructura Escolar v3 (`estructura-escolar-v3`)  
**Fecha de inicio:** 2026-10-13  
**Estado general:** COMPLETED (5/5 tareas cerradas y verificadas)  
**Modo TDD:** ON (Vitest + PostgreSQL 18.6 real; reporte continuo de 4 métricas)  
**Ruta de implementación:** Direct / Organic Driven Development  

## Objetivo
Modelar y administrar la estructura institucional completa del colegio (~800 estudiantes, Primaria en turno mañana y Secundaria en turno tarde): años lectivos, niveles, grados, turnos, secciones anuales, aulas físicas, horarios versionados de puerta y aula, calendario lectivo con suspensiones y asignaciones de tutores y reemplazos docentes.

## Restricciones y Reglas No Negociables
- Primaria (mañana) y Secundaria (tarde) mantienen catálogos estrictamente separados por turno y nivel.
- La **sección anual** (p. ej. *Secundaria 3.° B - 2026*) es la identidad académica del grupo de estudiantes; el aula física (salón de cuatro paredes) no identifica al grupo.
- Un salón físico admite grupos distintos en mañana y tarde sin colisión ni mezcla de registros de asistencia.
- Horarios de puerta y aula 100 % independientes, versionados, y con horas reales configurables (prohibido hardcodear horas como 07:45).
- Cambios de horario aplican exclusivamente a jornadas futuras; nunca recalculan retroactivamente la historia.
- Días suspendidos en calendario institucional nunca incrementan faltas automáticas y se excluyen del denominador institucional con motivo visible.
- Tutores y reemplazos tienen vigencias delimitadas; un docente sin asignación no puede registrar ni alterar asistencia en secciones ajenas.
- Auditoría append-only inmutable en `app.audit_events` para toda creación o modificación de estructura y asignaciones.

## Lista de Tareas

- [x] **T-SCH-01**: Estructura escolar anual (RF-SCH-01)
  - *Alcance:* Administrar años lectivos (`app.academic_years`), niveles (`app.levels`), grados (`app.grades`), turnos (`app.shifts`) y secciones anuales (`app.sections`). Implementar/verificar operaciones `listYears`, `createYear`, `updateYear`, `listStructure`, `createStructure`, `updateStructure` con control de duplicados y aislamiento Primaria mañana / Secundaria tarde.
  - *Criterio de aceptación:* TC-SCH-01-P (catálogos separados por nivel/turno, secciones anuales con claves estables) y TC-SCH-01-N (rechazo de año duplicado o solapado, sección duplicada en mismo grado/año, o nivel incompatible con turno).
  - *Evidencia:* [control/evidencias/T-SCH-01.md](../../control/evidencias/T-SCH-01.md). (88 tests pasando acumulados). Estado: DONE.

- [x] **T-SCH-02**: Aulas físicas y uso (RF-SCH-02)
  - *Alcance:* Administrar espacios físicos (`app.physical_rooms`) y asignación temporal a secciones por turno/vigencia (`app.room_assignments`). Operaciones `createRoom`, `listRooms`, `assignRoom`, `endRoomAssignment`.
  - *Criterio de aceptación:* TC-SCH-02-P (salón admite grupos distintos mañana y tarde) y TC-SCH-02-N (colisión de dos secciones en el mismo salón durante el mismo turno y vigencia rechazada).
  - *Evidencia:* [control/evidencias/T-SCH-02.md](../../control/evidencias/T-SCH-02.md). (93 tests pasando acumulados). Estado: DONE.

- [x] **T-SCH-03**: Horarios versionados (RF-SCH-03)
  - *Alcance:* Configuración versionada de horarios (`app.schedules`) independientes para puerta (`GATE`) y aula (`CLASS`); cálculo de umbrales de apertura, puntualidad y cierre (`openTime < lateFrom <= closeTime`). Operaciones `createSchedule`, `getSchedule`, `listSchedules`, `supersedeSchedule`.
  - *Criterio de aceptación:* TC-SCH-03-P (horarios independientes puerta/aula, versionado hacia el futuro con versión incrementada a 2 sin alterar historia) y TC-SCH-03-N (rechazo de orden invertido de horas, incoherencia de contexto, desfasaje de versión optimista y falta de permisos ADMIN).
  - *Evidencia:* [control/evidencias/T-SCH-03.md](../../control/evidencias/T-SCH-03.md). (100 tests pasando acumulados). Estado: DONE.

- [x] **T-SCH-04**: Calendario y suspensiones (RF-SCH-04)
  - *Alcance:* Días lectivos, feriados y excepciones con precedencia explícita (`app.calendar_days`, `app.calendar_overrides`, `app.calendar_reconciliations`). Operaciones `getCalendar`, `createCalendarOverride`, `previewCalendarReconciliation`, `commitCalendarReconciliation`, `revokeCalendarOverride`.
  - *Criterio de aceptación:* TC-SCH-04-P (día suspendido no aumenta faltas, conserva registros auditados, resolución jerárquica SECTION > SHIFT > LEVEL > SCHOOL) y TC-SCH-04-N (excepciones contradictorias de igual precedencia en el mismo ámbito rechazadas con ConflictError).
  - *Evidencia:* [control/evidencias/T-SCH-04.md](../../control/evidencias/T-SCH-04.md). (107 tests pasando acumulados). Estado: DONE.

- [x] **T-SCH-05**: Docentes, tutores y reemplazos (RF-SCH-05)
  - *Alcance:* Asignación de tutores anuales por sección y asignación diaria de primer registrador (`app.section_staff_assignments`); gestión de reemplazos temporales. Operaciones `listStaffAssignments`, `createStaffAssignment`, `revokeStaffAssignment`, `assertTeacherSectionAccess`.
  - *Criterio de aceptación:* TC-SCH-05-P (reemplazo obtiene acceso solo en fechas/sección autorizadas) y TC-SCH-05-N (docente sin asignación no puede operar sección ajena, tutor único titular activo por sección como DT).
  - *Evidencia:* [control/evidencias/T-SCH-05.md](../../control/evidencias/T-SCH-05.md). (116 tests pasando acumulados). Estado: DONE.

## Progreso y Cierre
- 2026-10-13: Creación de documento de tracking ODD para Bloque 02 Estructura Escolar e inicio de T-SCH-01.
- 2026-10-13: Cierre exitoso de las 5 tareas del Bloque 02 (T-SCH-01 a T-SCH-05) con 116 pruebas automatizadas pasando al 100 % en PostgreSQL 18.6 real.

