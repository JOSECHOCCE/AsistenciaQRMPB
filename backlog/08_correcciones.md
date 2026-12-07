# Backlog — 08 correcciones

Estado inicial de todas las tareas: PENDING. El orden por dependencias del índice prevalece sobre el orden visual de este archivo. No ejecutar fase 2 por terminar fase 1.

## T-COR-01 — Solicitudes posteriores al cierre

**Fase:** 1 · **Tipo:** IMPLEMENTATION · **Estado:** PENDING

**Requisitos:** RF-COR-01

**Dependencias:** [T-CLA-09](07_aula.md), [T-GAT-07](06_puerta.md), [T-FAM-01](04_familias.md), [T-OPS-03](12_operacion.md), [T-FND-03](00_fundacion.md), [T-FND-04](00_fundacion.md), [T-FND-05](00_fundacion.md)

**Objetivo:** Registrar intención de cambio/justificación con contexto, motivo y evidencia privada.

**Lectura necesaria:** [10](../docs/10_correcciones_justificaciones_y_discrepancias.md).

**Pasos de implementación:**

1. Resolver el comportamiento: Registrar intención de cambio/justificación con contexto, motivo y evidencia privada.
2. Implementar reglas y validaciones del caso: Docente presenta llegada posterior y apoderado justificación de su hijo.
3. Implementar/verificar operaciones `createUploadTicket`, `listCorrections`, `requestCorrection`, `withdrawCorrection`, con autorización por objeto y errores del contrato.
4. Ejecutar el escenario positivo y el negativo TC-COR-01-P/N, más casos cruzados pertinentes.
5. Actualizar contratos/documentación si hubo ajuste autorizado y registrar evidencia reproducible.

**Aceptación positiva:** Docente presenta llegada posterior y apoderado justificación de su hijo.

**Negativo/fallo obligatorio:** Solicitud no altera asistencia antes de la decisión.

**Entregables:** Implementación/configuración del comportamiento y pruebas proporcionales; Migración/contrato actualizado cuando corresponda; evidencia de resultado.

**Evidencia y cierre:** registrar commit/archivos, comandos ejecutados, entorno, resultados, límites y próxima tarea elegible. No inventar pruebas realizadas ni aprobaciones. Si es diseño/documentación sin código, justificar pruebas no aplicables y registrar comprobaciones reales. Aplicar la definición de terminado de docs/19.

## T-COR-02 — Decisión de corrección

**Fase:** 1 · **Tipo:** IMPLEMENTATION · **Estado:** PENDING

**Requisitos:** RF-COR-02

**Dependencias:** [T-COR-01](08_correcciones.md), [T-OPS-03](12_operacion.md), [T-FND-03](00_fundacion.md), [T-FND-04](00_fundacion.md), [T-FND-05](00_fundacion.md)

**Objetivo:** Tutor resuelve aula de su sección y ADMIN ambos contextos, con versión y auditoría.

**Lectura necesaria:** [03](../docs/03_actores_roles_y_permisos.md), [10](../docs/10_correcciones_justificaciones_y_discrepancias.md), [12](../docs/12_modelo_de_datos_y_transacciones.md).

**Pasos de implementación:**

1. Comprobar contexto, tutor vigente, solicitante distinto y expectedVersion.
2. Aplicar before/after, eventos y resultado en la misma unidad de trabajo.
3. Implementar/verificar operaciones `decideCorrection`, con autorización por objeto y errores del contrato.
4. Ejecutar el escenario positivo y el negativo TC-COR-02-P/N, más casos cruzados pertinentes.
5. Actualizar contratos/documentación si hubo ajuste autorizado y registrar evidencia reproducible.

**Aceptación positiva:** Aprobar llegada cambia estado vigente solo del contexto solicitado.

**Negativo/fallo obligatorio:** Autoaprobación, sección ajena o intento del tutor de editar puerta se rechaza.

**Entregables:** Implementación/configuración del comportamiento y pruebas proporcionales; Migración/contrato actualizado cuando corresponda; evidencia de resultado.

**Evidencia y cierre:** registrar commit/archivos, comandos ejecutados, entorno, resultados, límites y próxima tarea elegible. No inventar pruebas realizadas ni aprobaciones. Si es diseño/documentación sin código, justificar pruebas no aplicables y registrar comprobaciones reales. Aplicar la definición de terminado de docs/19.

## T-COR-03 — Justificaciones

**Fase:** 1 · **Tipo:** IMPLEMENTATION · **Estado:** PENDING

**Requisitos:** RF-COR-03

**Dependencias:** [T-COR-02](08_correcciones.md), [T-SCH-04](02_estructura.md), [T-OPS-03](12_operacion.md), [T-FND-03](00_fundacion.md), [T-FND-04](00_fundacion.md), [T-FND-05](00_fundacion.md)

**Objetivo:** La justificación conserva presencia/puntualidad. DEC-16 retira las exenciones individuales del comportamiento objetivo; la adaptación del código y de los contratos previos queda pendiente.

**Lectura necesaria:** [02](../docs/02_glosario_y_modelo_escolar.md), [07](../docs/07_supervision_y_portal_familiar.md), [10](../docs/10_correcciones_justificaciones_y_discrepancias.md).

**Pasos de implementación:**

1. Resolver el comportamiento: la justificación conserva presencia/puntualidad; no crear exenciones individuales nuevas.
2. Implementar reglas y validaciones del caso: Ausencia justificada sigue en total de ausencias con desglose.
3. Revisar el impacto y compatibilidad de las operaciones existentes `createExemption`, `listExemptions` y `revokeExemption` antes de adaptar contratos o datos; conservar la evidencia histórica.
4. Ejecutar el escenario positivo y el negativo TC-COR-03-P/N, más casos cruzados pertinentes.
5. Actualizar contratos/documentación si hubo ajuste autorizado y registrar evidencia reproducible.

**Aceptación positiva:** Ausencia justificada sigue en total de ausencias con desglose.

**Negativo/fallo obligatorio:** Justificar no transforma tarde en puntual ni ausencia en presencia.

**Entregables:** Implementación/configuración del comportamiento y pruebas proporcionales; Migración/contrato actualizado cuando corresponda; evidencia de resultado.

**Evidencia y cierre:** registrar commit/archivos, comandos ejecutados, entorno, resultados, límites y próxima tarea elegible. No inventar pruebas realizadas ni aprobaciones. Si es diseño/documentación sin código, justificar pruebas no aplicables y registrar comprobaciones reales. Aplicar la definición de terminado de docs/19.

## T-COR-04 — Enmienda de padrón

**Fase:** 1 · **Tipo:** IMPLEMENTATION · **Estado:** PENDING

**Requisitos:** RF-COR-04

**Dependencias:** [T-COR-02](08_correcciones.md), [T-STU-05](03_estudiantes.md), [T-OPS-03](12_operacion.md), [T-FND-03](00_fundacion.md), [T-FND-04](00_fundacion.md), [T-FND-05](00_fundacion.md)

**Objetivo:** Previsualizar impacto y reconciliar snapshot de una jornada ya abierta con ADMIN.

**Lectura necesaria:** [02](../docs/02_glosario_y_modelo_escolar.md), [10](../docs/10_correcciones_justificaciones_y_discrepancias.md), [12](../docs/12_modelo_de_datos_y_transacciones.md).

**Pasos de implementación:**

1. Detectar resultados del alumno en otra sección del mismo día.
2. Enmendar padrón con impacto explícito y reconciliar sin infringir unicidad diaria.
3. Implementar/verificar operaciones `previewRosterAmendment`, `commitRosterAmendment`, con autorización por objeto y errores del contrato.
4. Ejecutar el escenario positivo y el negativo TC-COR-04-P/N, más casos cruzados pertinentes.
5. Actualizar contratos/documentación si hubo ajuste autorizado y registrar evidencia reproducible.

**Aceptación positiva:** Alta omitida se añade con historia de quién corrigió y por qué.

**Negativo/fallo obligatorio:** Reimportación no sustituye silenciosamente padrón/cierres ni duplica alumno en dos aulas.

**Entregables:** Implementación/configuración del comportamiento y pruebas proporcionales; Migración/contrato actualizado cuando corresponda; evidencia de resultado.

**Evidencia y cierre:** registrar commit/archivos, comandos ejecutados, entorno, resultados, límites y próxima tarea elegible. No inventar pruebas realizadas ni aprobaciones. Si es diseño/documentación sin código, justificar pruebas no aplicables y registrar comprobaciones reales. Aplicar la definición de terminado de docs/19.
