# Backlog — 02 estructura

Estado inicial de todas las tareas: PENDING. El orden por dependencias del índice prevalece sobre el orden visual de este archivo. No ejecutar fase 2 por terminar fase 1.

## T-SCH-01 — Estructura escolar anual

**Fase:** 1 · **Tipo:** IMPLEMENTATION · **Estado:** PENDING

**Requisitos:** RF-SCH-01

**Dependencias:** [T-IAM-03](01_identidad.md), [T-OPS-03](12_operacion.md), [T-FND-03](00_fundacion.md), [T-FND-04](00_fundacion.md), [T-FND-05](00_fundacion.md)

**Objetivo:** Administrar años, niveles, grados, turnos y secciones con claves estables.

**Lectura necesaria:** [02](../docs/02_glosario_y_modelo_escolar.md), [09](../docs/09_datos_maestros_importacion_y_carnets.md).

**Pasos de implementación:**

1. Resolver el comportamiento: Administrar años, niveles, grados, turnos y secciones con claves estables.
2. Implementar reglas y validaciones del caso: Primaria mañana y secundaria tarde mantienen catálogos separados.
3. Implementar/verificar operaciones `getConfig`, `updateConfig`, `listYears`, `createYear`, `listStructure`, `createStructure`, `updateYear`, `updateStructure`, con autorización por objeto y errores del contrato.
4. Ejecutar el escenario positivo y el negativo TC-SCH-01-P/N, más casos cruzados pertinentes.
5. Actualizar contratos/documentación si hubo ajuste autorizado y registrar evidencia reproducible.

**Aceptación positiva:** Primaria mañana y secundaria tarde mantienen catálogos separados.

**Negativo/fallo obligatorio:** Año inválido o sección duplicada no se guarda.

**Entregables:** Implementación/configuración del comportamiento y pruebas proporcionales; Migración/contrato actualizado cuando corresponda; evidencia de resultado.

**Evidencia y cierre:** registrar commit/archivos, comandos ejecutados, entorno, resultados, límites y próxima tarea elegible. No inventar pruebas realizadas ni aprobaciones. Si es diseño/documentación sin código, justificar pruebas no aplicables y registrar comprobaciones reales. Aplicar la definición de terminado de docs/19.

## T-SCH-02 — Aulas físicas y uso

**Fase:** 1 · **Tipo:** IMPLEMENTATION · **Estado:** PENDING

**Requisitos:** RF-SCH-02

**Dependencias:** [T-SCH-01](02_estructura.md), [T-OPS-03](12_operacion.md), [T-FND-03](00_fundacion.md), [T-FND-04](00_fundacion.md), [T-FND-05](00_fundacion.md)

**Objetivo:** Asignar salón a sección por turno/vigencia preservando identidad del grupo.

**Lectura necesaria:** [02](../docs/02_glosario_y_modelo_escolar.md), [09](../docs/09_datos_maestros_importacion_y_carnets.md).

**Pasos de implementación:**

1. Resolver el comportamiento: Asignar salón a sección por turno/vigencia preservando identidad del grupo.
2. Implementar reglas y validaciones del caso: Un salón admite grupos distintos mañana y tarde sin mezclar asistencia.
3. Implementar/verificar operaciones `createStructure`, `assignRoom`, `updateStructure`, `endRoomAssignment`, con autorización por objeto y errores del contrato.
4. Ejecutar el escenario positivo y el negativo TC-SCH-02-P/N, más casos cruzados pertinentes.
5. Actualizar contratos/documentación si hubo ajuste autorizado y registrar evidencia reproducible.

**Aceptación positiva:** Un salón admite grupos distintos mañana y tarde sin mezclar asistencia.

**Negativo/fallo obligatorio:** Dos grupos no ocupan el mismo salón en vigencias/turnos incompatibles.

**Entregables:** Implementación/configuración del comportamiento y pruebas proporcionales; Migración/contrato actualizado cuando corresponda; evidencia de resultado.

**Evidencia y cierre:** registrar commit/archivos, comandos ejecutados, entorno, resultados, límites y próxima tarea elegible. No inventar pruebas realizadas ni aprobaciones. Si es diseño/documentación sin código, justificar pruebas no aplicables y registrar comprobaciones reales. Aplicar la definición de terminado de docs/19.

## T-SCH-03 — Horarios versionados

**Fase:** 1 · **Tipo:** IMPLEMENTATION · **Estado:** PENDING

**Requisitos:** RF-SCH-03

**Dependencias:** [T-SCH-01](02_estructura.md), [T-OPS-03](12_operacion.md), [T-FND-03](00_fundacion.md), [T-FND-04](00_fundacion.md), [T-FND-05](00_fundacion.md)

**Objetivo:** Configurar horarios de ingreso por turno. En aula no se configuran horarios ni puntualidad (DEC-17 y DEC-18).

**Lectura necesaria:** [02](../docs/02_glosario_y_modelo_escolar.md), [05](../docs/05_control_de_ingreso.md), [06](../docs/06_asistencia_diaria_en_aula.md).

**Pasos de implementación:**

1. Resolver el comportamiento de horarios de puerta y adaptar la dependencia actual de horas de aula según DEC-17, sin alterar historia.
2. Implementar reglas y validaciones del caso: Nueva versión afecta jornadas futuras y deja ejemplos de límites.
3. Consultar horarios mediante `listSchedules` y configurar su vigencia mediante vista previa y confirmación de ST-04, con autorización y errores del contrato.
4. Ejecutar el escenario positivo y el negativo TC-SCH-03-P/N, más casos cruzados pertinentes.
5. Actualizar contratos/documentación si hubo ajuste autorizado y registrar evidencia reproducible.

**Aceptación positiva:** Nueva versión afecta jornadas futuras y deja ejemplos de límites.

**Negativo/fallo obligatorio:** Cambio de horario no recalcula historia ni permite apertura posterior al cierre.

**Entregables:** Implementación/configuración del comportamiento y pruebas proporcionales; Migración/contrato actualizado cuando corresponda; evidencia de resultado.

**Evidencia y cierre:** registrar commit/archivos, comandos ejecutados, entorno, resultados, límites y próxima tarea elegible. No inventar pruebas realizadas ni aprobaciones. Si es diseño/documentación sin código, justificar pruebas no aplicables y registrar comprobaciones reales. Aplicar la definición de terminado de docs/19.

## T-SCH-04 — Calendario y suspensiones

**Fase:** 1 · **Tipo:** IMPLEMENTATION · **Estado:** PENDING

**Requisitos:** RF-SCH-04

**Dependencias:** [T-SCH-01](02_estructura.md), [T-OPS-03](12_operacion.md), [T-FND-03](00_fundacion.md), [T-FND-04](00_fundacion.md), [T-FND-05](00_fundacion.md)

**Objetivo:** Definir días lectivos, feriados y excepciones por ámbito con precedencia explícita.

**Lectura necesaria:** [02](../docs/02_glosario_y_modelo_escolar.md), [07](../docs/07_supervision_y_portal_familiar.md).

**Pasos de implementación:**

1. Resolver el comportamiento: Definir días lectivos, feriados y excepciones por ámbito con precedencia explícita.
2. Implementar reglas y validaciones del caso: Día suspendido no aumenta faltas y conserva registros anteriores con motivo.
3. Consultar calendario mediante `getCalendar` y aplicar cambios mediante `previewCalendarReconciliation` y `commitCalendarReconciliation`, con autorización y errores del contrato.
4. Ejecutar el escenario positivo y el negativo TC-SCH-04-P/N, más casos cruzados pertinentes.
5. Actualizar contratos/documentación si hubo ajuste autorizado y registrar evidencia reproducible.

**Aceptación positiva:** Día suspendido no aumenta faltas y conserva registros anteriores con motivo.

**Negativo/fallo obligatorio:** Excepciones contradictorias de igual precedencia se rechazan.

**Entregables:** Implementación/configuración del comportamiento y pruebas proporcionales; Migración/contrato actualizado cuando corresponda; evidencia de resultado.

**Evidencia y cierre:** registrar commit/archivos, comandos ejecutados, entorno, resultados, límites y próxima tarea elegible. No inventar pruebas realizadas ni aprobaciones. Si es diseño/documentación sin código, justificar pruebas no aplicables y registrar comprobaciones reales. Aplicar la definición de terminado de docs/19.

## T-SCH-05 — Docentes, tutores y reemplazos

**Fase:** 1 · **Tipo:** IMPLEMENTATION · **Estado:** PENDING

**Requisitos:** RF-SCH-05

**Dependencias:** [T-SCH-01](02_estructura.md), [T-IAM-03](01_identidad.md), [T-OPS-03](12_operacion.md), [T-FND-03](00_fundacion.md), [T-FND-04](00_fundacion.md), [T-FND-05](00_fundacion.md)

**Objetivo:** Asignar primer registrador por día y tutor por vigencia; reemplazos temporales.

**Lectura necesaria:** [03](../docs/03_actores_roles_y_permisos.md), [06](../docs/06_asistencia_diaria_en_aula.md).

**Pasos de implementación:**

1. Resolver el comportamiento: Asignar primer registrador por día y tutor por vigencia; reemplazos temporales.
2. Implementar reglas y validaciones del caso: Reemplazo obtiene acceso solo en fechas/secciones autorizadas.
3. Implementar/verificar operaciones `listAssignments`, `createAssignment`, `revokeAssignment`, con autorización por objeto y errores del contrato.
4. Ejecutar el escenario positivo y el negativo TC-SCH-05-P/N, más casos cruzados pertinentes.
5. Actualizar contratos/documentación si hubo ajuste autorizado y registrar evidencia reproducible.

**Aceptación positiva:** Reemplazo obtiene acceso solo en fechas/secciones autorizadas.

**Negativo/fallo obligatorio:** Docente sin asignación no inicia una sección ajena.

**Entregables:** Implementación/configuración del comportamiento y pruebas proporcionales; Migración/contrato actualizado cuando corresponda; evidencia de resultado.

**Evidencia y cierre:** registrar commit/archivos, comandos ejecutados, entorno, resultados, límites y próxima tarea elegible. No inventar pruebas realizadas ni aprobaciones. Si es diseño/documentación sin código, justificar pruebas no aplicables y registrar comprobaciones reales. Aplicar la definición de terminado de docs/19.
