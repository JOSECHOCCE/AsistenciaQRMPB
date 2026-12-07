# Backlog — 10 portal

Estado inicial de todas las tareas: PENDING. El orden por dependencias del índice prevalece sobre el orden visual de este archivo. No ejecutar fase 2 por terminar fase 1.

## T-POR-01 — Portal familiar hoy

**Fase:** 1 · **Tipo:** IMPLEMENTATION · **Estado:** PENDING

**Requisitos:** RF-POR-01

**Dependencias:** [T-FAM-01](04_familias.md), [T-CLA-11](07_aula.md), [T-GAT-06](06_puerta.md), [T-OPS-03](12_operacion.md), [T-FND-03](00_fundacion.md), [T-FND-04](00_fundacion.md), [T-FND-05](00_fundacion.md)

**Objetivo:** Mostrar estudiantes vinculados y dos controles independientes de hoy.

**Lectura necesaria:** [07](../docs/07_supervision_y_portal_familiar.md), [14](../docs/14_seguridad_privacidad_y_continuidad.md).

**Pasos de implementación:**

1. Resolver el comportamiento: Mostrar estudiantes vinculados y dos controles independientes de hoy.
2. Implementar reglas y validaciones del caso: Seleccionar un hijo muestra sus estados y contexto de cierre.
3. Implementar/verificar operaciones `listFamilyStudents`, `getFamilyToday`, con autorización por objeto y errores del contrato.
4. Ejecutar el escenario positivo y el negativo TC-POR-01-P/N, más casos cruzados pertinentes.
5. Actualizar contratos/documentación si hubo ajuste autorizado y registrar evidencia reproducible.

**Aceptación positiva:** Seleccionar un hijo muestra sus estados y contexto de cierre.

**Negativo/fallo obligatorio:** Cambiar ID no permite datos/fotos de otro estudiante.

**Entregables:** Implementación/configuración del comportamiento y pruebas proporcionales; Migración/contrato actualizado cuando corresponda; evidencia de resultado.

**Evidencia y cierre:** registrar commit/archivos, comandos ejecutados, entorno, resultados, límites y próxima tarea elegible. No inventar pruebas realizadas ni aprobaciones. Si es diseño/documentación sin código, justificar pruebas no aplicables y registrar comprobaciones reales. Aplicar la definición de terminado de docs/19.

## T-POR-02 — Resumen familiar separado

**Fase:** 1 · **Tipo:** IMPLEMENTATION · **Estado:** PENDING

**Requisitos:** RF-POR-02

**Dependencias:** [T-POR-01](10_portal.md), [T-COR-03](08_correcciones.md), [T-OPS-03](12_operacion.md), [T-FND-03](00_fundacion.md), [T-FND-04](00_fundacion.md), [T-FND-05](00_fundacion.md)

**Objetivo:** Contar ingresos, presencia, ausencias, tardanzas, justificaciones y pendientes por contexto.

**Lectura necesaria:** [07](../docs/07_supervision_y_portal_familiar.md).

**Pasos de implementación:**

1. Resolver el comportamiento: Contar ingresos, presencia, ausencias, tardanzas, justificaciones y pendientes por contexto.
2. Implementar reglas y validaciones del caso: Desde matrícula hasta hoy los totales no duplican jornadas.
3. Implementar/verificar operaciones `getFamilySummary`, con autorización por objeto y errores del contrato.
4. Ejecutar el escenario positivo y el negativo TC-POR-02-P/N, más casos cruzados pertinentes.
5. Actualizar contratos/documentación si hubo ajuste autorizado y registrar evidencia reproducible.

**Aceptación positiva:** Desde matrícula hasta hoy los totales no duplican jornadas.

**Negativo/fallo obligatorio:** Días futuros o no lectivos no inflan faltas; datos históricos de exención no se reclasifican sin decisión explícita.

**Entregables:** Implementación/configuración del comportamiento y pruebas proporcionales; Migración/contrato actualizado cuando corresponda; evidencia de resultado.

**Evidencia y cierre:** registrar commit/archivos, comandos ejecutados, entorno, resultados, límites y próxima tarea elegible. No inventar pruebas realizadas ni aprobaciones. Si es diseño/documentación sin código, justificar pruebas no aplicables y registrar comprobaciones reales. Aplicar la definición de terminado de docs/19.

## T-POR-03 — Calendario familiar

**Fase:** 1 · **Tipo:** IMPLEMENTATION · **Estado:** PENDING

**Requisitos:** RF-POR-03

**Dependencias:** [T-POR-02](10_portal.md), [T-OPS-03](12_operacion.md), [T-FND-03](00_fundacion.md), [T-FND-04](00_fundacion.md), [T-FND-05](00_fundacion.md)

**Objetivo:** Calendario con dos estados por fecha, leyenda y detalle accesible.

**Lectura necesaria:** [07](../docs/07_supervision_y_portal_familiar.md), [15](../docs/15_experiencia_y_stitch_mcp.md).

**Pasos de implementación:**

1. Resolver el comportamiento: Calendario con dos estados por fecha, leyenda y detalle accesible.
2. Implementar reglas y validaciones del caso: Un día muestra ingreso y aula con su estado independiente.
3. Implementar/verificar operaciones `getFamilyCalendar`, con autorización por objeto y errores del contrato.
4. Ejecutar el escenario positivo y el negativo TC-POR-03-P/N, más casos cruzados pertinentes.
5. Actualizar contratos/documentación si hubo ajuste autorizado y registrar evidencia reproducible.

**Aceptación positiva:** Un día muestra ingreso y aula con su estado independiente.

**Negativo/fallo obligatorio:** No usa solo color ni convierte datos faltantes en ausencia.

**Entregables:** Implementación/configuración del comportamiento y pruebas proporcionales; Migración/contrato actualizado cuando corresponda; evidencia de resultado.

**Evidencia y cierre:** registrar commit/archivos, comandos ejecutados, entorno, resultados, límites y próxima tarea elegible. No inventar pruebas realizadas ni aprobaciones. Si es diseño/documentación sin código, justificar pruebas no aplicables y registrar comprobaciones reales. Aplicar la definición de terminado de docs/19.

## T-POR-04 — Historial y constancia familiar

**Fase:** 1 · **Tipo:** IMPLEMENTATION · **Estado:** PENDING

**Requisitos:** RF-POR-04

**Dependencias:** [T-POR-03](10_portal.md), [T-STU-06](03_estudiantes.md), [T-OPS-03](12_operacion.md), [T-FND-03](00_fundacion.md), [T-FND-04](00_fundacion.md), [T-FND-05](00_fundacion.md)

**Objetivo:** Filtrar año/mes/rango, paginar y descargar constancia de estudiante propio.

**Lectura necesaria:** [07](../docs/07_supervision_y_portal_familiar.md), [14](../docs/14_seguridad_privacidad_y_continuidad.md).

**Pasos de implementación:**

1. Resolver el comportamiento: Filtrar año/mes/rango, paginar y descargar constancia de estudiante propio.
2. Implementar reglas y validaciones del caso: Cambio de sección conserva información histórica correcta.
3. Implementar/verificar operaciones `getFamilyHistory`, `createExport`, con autorización por objeto y errores del contrato.
4. Ejecutar el escenario positivo y el negativo TC-POR-04-P/N, más casos cruzados pertinentes.
5. Actualizar contratos/documentación si hubo ajuste autorizado y registrar evidencia reproducible.

**Aceptación positiva:** Cambio de sección conserva información histórica correcta.

**Negativo/fallo obligatorio:** Vínculo revocado bloquea nueva descarga aunque export esté preparado.

**Entregables:** Implementación/configuración del comportamiento y pruebas proporcionales; Migración/contrato actualizado cuando corresponda; evidencia de resultado.

**Evidencia y cierre:** registrar commit/archivos, comandos ejecutados, entorno, resultados, límites y próxima tarea elegible. No inventar pruebas realizadas ni aprobaciones. Si es diseño/documentación sin código, justificar pruebas no aplicables y registrar comprobaciones reales. Aplicar la definición de terminado de docs/19.
