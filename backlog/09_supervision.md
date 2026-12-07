# Backlog — 09 supervision

Estado inicial de todas las tareas: PENDING. El orden por dependencias del índice prevalece sobre el orden visual de este archivo. No ejecutar fase 2 por terminar fase 1.

## T-SUP-01 — Panel general por contexto

**Fase:** 1 · **Tipo:** IMPLEMENTATION · **Estado:** PENDING

**Requisitos:** RF-SUP-01

**Dependencias:** [T-GAT-06](06_puerta.md), [T-CLA-11](07_aula.md), [T-OPS-03](12_operacion.md), [T-FND-03](00_fundacion.md), [T-FND-04](00_fundacion.md), [T-FND-05](00_fundacion.md)

**Objetivo:** Consultar puerta y sesiones por fecha/nivel/turno/sección con calidad y avance.

**Lectura necesaria:** [07](../docs/07_supervision_y_portal_familiar.md).

**Pasos de implementación:**

1. Resolver el comportamiento: Consultar puerta y sesiones por fecha/nivel/turno/sección con calidad y avance.
2. Implementar reglas y validaciones del caso: ADMIN detecta pendientes y responsables reales.
3. Implementar/verificar operaciones `getSupervision`, con autorización por objeto y errores del contrato.
4. Ejecutar el escenario positivo y el negativo TC-SUP-01-P/N, más casos cruzados pertinentes.
5. Actualizar contratos/documentación si hubo ajuste autorizado y registrar evidencia reproducible.

**Aceptación positiva:** ADMIN detecta pendientes y responsables reales.

**Negativo/fallo obligatorio:** Error de consulta no muestra cero ausentes como resultado válido.

**Entregables:** Implementación/configuración del comportamiento y pruebas proporcionales; Migración/contrato actualizado cuando corresponda; evidencia de resultado.

**Evidencia y cierre:** registrar commit/archivos, comandos ejecutados, entorno, resultados, límites y próxima tarea elegible. No inventar pruebas realizadas ni aprobaciones. Si es diseño/documentación sin código, justificar pruebas no aplicables y registrar comprobaciones reales. Aplicar la definición de terminado de docs/19.

## T-SUP-02 — Supervisión del tutor

**Fase:** 1 · **Tipo:** IMPLEMENTATION · **Estado:** PENDING

**Requisitos:** RF-SUP-02

**Dependencias:** [T-SUP-01](09_supervision.md), [T-SCH-05](02_estructura.md), [T-OPS-03](12_operacion.md), [T-FND-03](00_fundacion.md), [T-FND-04](00_fundacion.md), [T-FND-05](00_fundacion.md)

**Objetivo:** Consultar ambos controles, cierres e historial de su sección asignada.

**Lectura necesaria:** [03](../docs/03_actores_roles_y_permisos.md), [07](../docs/07_supervision_y_portal_familiar.md).

**Pasos de implementación:**

1. Resolver el comportamiento: Consultar ambos controles, cierres e historial de su sección asignada.
2. Implementar reglas y validaciones del caso: Tutor ve quién inició/cerró cada fecha sin editar puerta.
3. Implementar/verificar operaciones `getSupervision`, con autorización por objeto y errores del contrato.
4. Ejecutar el escenario positivo y el negativo TC-SUP-02-P/N, más casos cruzados pertinentes.
5. Actualizar contratos/documentación si hubo ajuste autorizado y registrar evidencia reproducible.

**Aceptación positiva:** Tutor ve quién inició/cerró cada fecha sin editar puerta.

**Negativo/fallo obligatorio:** Asignación revocada elimina acceso a secciones aunque sesión web siga abierta.

**Entregables:** Implementación/configuración del comportamiento y pruebas proporcionales; Migración/contrato actualizado cuando corresponda; evidencia de resultado.

**Evidencia y cierre:** registrar commit/archivos, comandos ejecutados, entorno, resultados, límites y próxima tarea elegible. No inventar pruebas realizadas ni aprobaciones. Si es diseño/documentación sin código, justificar pruebas no aplicables y registrar comprobaciones reales. Aplicar la definición de terminado de docs/19.

## T-SUP-03 — Detección de discrepancias

**Fase:** 1 · **Tipo:** IMPLEMENTATION · **Estado:** PENDING

**Requisitos:** RF-SUP-03

**Dependencias:** [T-SUP-01](09_supervision.md), [T-COR-02](08_correcciones.md), [T-OPS-03](12_operacion.md), [T-FND-03](00_fundacion.md), [T-FND-04](00_fundacion.md), [T-FND-05](00_fundacion.md)

**Objetivo:** Comparar estados/versiones concluidos y generar casos internos idempotentes.

**Lectura necesaria:** [07](../docs/07_supervision_y_portal_familiar.md), [10](../docs/10_correcciones_justificaciones_y_discrepancias.md).

**Pasos de implementación:**

1. Resolver el comportamiento: Comparar estados/versiones concluidos y generar casos internos idempotentes.
2. Implementar reglas y validaciones del caso: ENTRY+ABSENT cerrado genera revisión sin acusar conducta.
3. Implementar/verificar operaciones `listDiscrepancies`, con autorización por objeto y errores del contrato.
4. Ejecutar el escenario positivo y el negativo TC-SUP-03-P/N, más casos cruzados pertinentes.
5. Actualizar contratos/documentación si hubo ajuste autorizado y registrar evidencia reproducible.

**Aceptación positiva:** ENTRY+ABSENT cerrado genera revisión sin acusar conducta.

**Negativo/fallo obligatorio:** Aula pendiente o calidad en revisión no produce falsa discrepancia definitiva.

**Entregables:** Implementación/configuración del comportamiento y pruebas proporcionales; Migración/contrato actualizado cuando corresponda; evidencia de resultado.

**Evidencia y cierre:** registrar commit/archivos, comandos ejecutados, entorno, resultados, límites y próxima tarea elegible. No inventar pruebas realizadas ni aprobaciones. Si es diseño/documentación sin código, justificar pruebas no aplicables y registrar comprobaciones reales. Aplicar la definición de terminado de docs/19.

## T-SUP-04 — Gestión de discrepancias

**Fase:** 1 · **Tipo:** IMPLEMENTATION · **Estado:** PENDING

**Requisitos:** RF-SUP-04

**Dependencias:** [T-SUP-03](09_supervision.md), [T-OPS-03](12_operacion.md), [T-FND-03](00_fundacion.md), [T-FND-04](00_fundacion.md), [T-FND-05](00_fundacion.md)

**Objetivo:** Asignar, investigar, resolver/descartar y referenciar correcciones.

**Lectura necesaria:** [07](../docs/07_supervision_y_portal_familiar.md), [10](../docs/10_correcciones_justificaciones_y_discrepancias.md).

**Pasos de implementación:**

1. Resolver el comportamiento: Asignar, investigar, resolver/descartar y referenciar correcciones.
2. Implementar reglas y validaciones del caso: Resolución conserva motivo y cambios de fuente asociados.
3. Implementar/verificar operaciones `updateDiscrepancy`, con autorización por objeto y errores del contrato.
4. Ejecutar el escenario positivo y el negativo TC-SUP-04-P/N, más casos cruzados pertinentes.
5. Actualizar contratos/documentación si hubo ajuste autorizado y registrar evidencia reproducible.

**Aceptación positiva:** Resolución conserva motivo y cambios de fuente asociados.

**Negativo/fallo obligatorio:** Cerrar caso no inventa una asistencia faltante ni modifica ambos controles.

**Entregables:** Implementación/configuración del comportamiento y pruebas proporcionales; Migración/contrato actualizado cuando corresponda; evidencia de resultado.

**Evidencia y cierre:** registrar commit/archivos, comandos ejecutados, entorno, resultados, límites y próxima tarea elegible. No inventar pruebas realizadas ni aprobaciones. Si es diseño/documentación sin código, justificar pruebas no aplicables y registrar comprobaciones reales. Aplicar la definición de terminado de docs/19.

## T-SUP-05 — Historial de responsables

**Fase:** 1 · **Tipo:** IMPLEMENTATION · **Estado:** PENDING

**Requisitos:** RF-SUP-05

**Dependencias:** [T-CLA-10](07_aula.md), [T-CLA-12](07_aula.md), [T-COR-02](08_correcciones.md), [T-OPS-03](12_operacion.md), [T-FND-03](00_fundacion.md), [T-FND-04](00_fundacion.md), [T-FND-05](00_fundacion.md)

**Objetivo:** Mostrar apertura, registros, transferencias, cierres/reaperturas y correcciones.

**Lectura necesaria:** [06](../docs/06_asistencia_diaria_en_aula.md), [07](../docs/07_supervision_y_portal_familiar.md).

**Pasos de implementación:**

1. Resolver el comportamiento: Mostrar apertura, registros, transferencias, cierres/reaperturas y correcciones.
2. Implementar reglas y validaciones del caso: Se identifica dueño real y autor de cada cambio.
3. Implementar/verificar operaciones `getSessionHistory`, con autorización por objeto y errores del contrato.
4. Ejecutar el escenario positivo y el negativo TC-SUP-05-P/N, más casos cruzados pertinentes.
5. Actualizar contratos/documentación si hubo ajuste autorizado y registrar evidencia reproducible.

**Aceptación positiva:** Se identifica dueño real y autor de cada cambio.

**Negativo/fallo obligatorio:** Cambio de nombre/rol actual no elimina identidad histórica de responsables.

**Entregables:** Implementación/configuración del comportamiento y pruebas proporcionales; Migración/contrato actualizado cuando corresponda; evidencia de resultado.

**Evidencia y cierre:** registrar commit/archivos, comandos ejecutados, entorno, resultados, límites y próxima tarea elegible. No inventar pruebas realizadas ni aprobaciones. Si es diseño/documentación sin código, justificar pruebas no aplicables y registrar comprobaciones reales. Aplicar la definición de terminado de docs/19.
