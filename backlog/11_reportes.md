# Backlog — 11 reportes

Estado inicial de todas las tareas: PENDING. El orden por dependencias del índice prevalece sobre el orden visual de este archivo. No ejecutar fase 2 por terminar fase 1.

## T-REP-01 — Cálculo de indicadores

**Fase:** 1 · **Tipo:** IMPLEMENTATION · **Estado:** PENDING

**Requisitos:** RF-REP-01

**Dependencias:** [T-COR-03](08_correcciones.md), [T-CLA-12](07_aula.md), [T-GAT-06](06_puerta.md), [T-OPS-03](12_operacion.md), [T-FND-03](00_fundacion.md), [T-FND-04](00_fundacion.md), [T-FND-05](00_fundacion.md)

**Objetivo:** Implementar fórmulas y cobertura declaradas con pruebas de fixtures.

**Lectura necesaria:** [07](../docs/07_supervision_y_portal_familiar.md).

**Pasos de implementación:**

1. Codificar denominadores por contexto y excluir días no lectivos; tratar datos históricos de exención solo tras decisión explícita (DEC-16).
2. Comprobar 8 presentes, 2 ausentes y 1 pendiente; comprobar N/A y puntualidad indeterminada durante la implementación.
3. Implementar/verificar operaciones `getReportSummary`, con autorización por objeto y errores del contrato.
4. Ejecutar el escenario positivo y el negativo TC-REP-01-P/N, más casos cruzados pertinentes.
5. Actualizar contratos/documentación si hubo ajuste autorizado y registrar evidencia reproducible.

**Aceptación positiva:** P=8,A=2,Q=1 produce 80 % y cobertura 90.91 %.

**Negativo/fallo obligatorio:** Denominador cero muestra N/A; justificada no se descuenta silenciosamente.

**Entregables:** Implementación/configuración del comportamiento y pruebas proporcionales; Migración/contrato actualizado cuando corresponda; evidencia de resultado.

**Evidencia y cierre:** registrar commit/archivos, comandos ejecutados, entorno, resultados, límites y próxima tarea elegible. No inventar pruebas realizadas ni aprobaciones. Si es diseño/documentación sin código, justificar pruebas no aplicables y registrar comprobaciones reales. Aplicar la definición de terminado de docs/19.

## T-REP-02 — Reportes autorizados

**Fase:** 1 · **Tipo:** IMPLEMENTATION · **Estado:** PENDING

**Requisitos:** RF-REP-02

**Dependencias:** [T-REP-01](11_reportes.md), [T-SUP-02](09_supervision.md), [T-OPS-03](12_operacion.md), [T-FND-03](00_fundacion.md), [T-FND-04](00_fundacion.md), [T-FND-05](00_fundacion.md)

**Objetivo:** Filtrar períodos/ámbitos, mostrar snapshots, responsables y metodología.

**Lectura necesaria:** [07](../docs/07_supervision_y_portal_familiar.md), [03](../docs/03_actores_roles_y_permisos.md).

**Pasos de implementación:**

1. Resolver el comportamiento: Filtrar períodos/ámbitos, mostrar snapshots, responsables y metodología.
2. Implementar reglas y validaciones del caso: Tutor obtiene reporte solo de secciones vigentes autorizadas.
3. Implementar/verificar operaciones `getReportSummary`, `getReportDetail`, con autorización por objeto y errores del contrato.
4. Ejecutar el escenario positivo y el negativo TC-REP-02-P/N, más casos cruzados pertinentes.
5. Actualizar contratos/documentación si hubo ajuste autorizado y registrar evidencia reproducible.

**Aceptación positiva:** Tutor obtiene reporte solo de secciones vigentes autorizadas.

**Negativo/fallo obligatorio:** Filtro manipulado o sección ajena no expande alcance.

**Entregables:** Implementación/configuración del comportamiento y pruebas proporcionales; Migración/contrato actualizado cuando corresponda; evidencia de resultado.

**Evidencia y cierre:** registrar commit/archivos, comandos ejecutados, entorno, resultados, límites y próxima tarea elegible. No inventar pruebas realizadas ni aprobaciones. Si es diseño/documentación sin código, justificar pruebas no aplicables y registrar comprobaciones reales. Aplicar la definición de terminado de docs/19.

## T-REP-03 — Exportación CSV

**Fase:** 1 · **Tipo:** IMPLEMENTATION · **Estado:** PENDING

**Requisitos:** RF-REP-03

**Dependencias:** [T-REP-02](11_reportes.md), [T-OPS-03](12_operacion.md), [T-FND-03](00_fundacion.md), [T-FND-04](00_fundacion.md), [T-FND-05](00_fundacion.md)

**Objetivo:** Generar exportación privada con filtros y neutralización de fórmulas.

**Lectura necesaria:** [07](../docs/07_supervision_y_portal_familiar.md), [14](../docs/14_seguridad_privacidad_y_continuidad.md).

**Pasos de implementación:**

1. Resolver el comportamiento: Generar exportación privada con filtros y neutralización de fórmulas.
2. Implementar reglas y validaciones del caso: CSV conserva caracteres, datos y contexto seleccionado.
3. Implementar/verificar operaciones `createExport`, `getExport`, `downloadExport`, con autorización por objeto y errores del contrato.
4. Ejecutar el escenario positivo y el negativo TC-REP-03-P/N, más casos cruzados pertinentes.
5. Actualizar contratos/documentación si hubo ajuste autorizado y registrar evidencia reproducible.

**Aceptación positiva:** CSV conserva caracteres, datos y contexto seleccionado.

**Negativo/fallo obligatorio:** Celda con fórmula no se exporta como instrucción ejecutable.

**Entregables:** Implementación/configuración del comportamiento y pruebas proporcionales; Migración/contrato actualizado cuando corresponda; evidencia de resultado.

**Evidencia y cierre:** registrar commit/archivos, comandos ejecutados, entorno, resultados, límites y próxima tarea elegible. No inventar pruebas realizadas ni aprobaciones. Si es diseño/documentación sin código, justificar pruebas no aplicables y registrar comprobaciones reales. Aplicar la definición de terminado de docs/19.

## T-REP-04 — Exportación PDF

**Fase:** 1 · **Tipo:** IMPLEMENTATION · **Estado:** PENDING

**Requisitos:** RF-REP-04

**Dependencias:** [T-REP-02](11_reportes.md), [T-OPS-03](12_operacion.md), [T-FND-03](00_fundacion.md), [T-FND-04](00_fundacion.md), [T-FND-05](00_fundacion.md), [T-UX-32-D](14_frontend.md)

**Objetivo:** Generar reporte/constancia con plantilla aprobada, paginación y jobs.

**Lectura necesaria:** [07](../docs/07_supervision_y_portal_familiar.md), [15](../docs/15_experiencia_y_stitch_mcp.md).

**Pasos de implementación:**

1. Resolver el comportamiento: Generar reporte/constancia con plantilla aprobada, paginación y jobs.
2. Implementar reglas y validaciones del caso: PDF legible declara filtros/fecha y funciona independientemente del CSV.
3. Implementar/verificar operaciones `createExport`, `getExport`, `downloadExport`, con autorización por objeto y errores del contrato.
4. Ejecutar el escenario positivo y el negativo TC-REP-04-P/N, más casos cruzados pertinentes.
5. Actualizar contratos/documentación si hubo ajuste autorizado y registrar evidencia reproducible.

**Aceptación positiva:** PDF legible declara filtros/fecha y funciona independientemente del CSV.

**Negativo/fallo obligatorio:** Job/URL ajena no permite descargar datos privados.

**Entregables:** Implementación/configuración del comportamiento y pruebas proporcionales; Migración/contrato actualizado cuando corresponda; evidencia de resultado.

**Evidencia y cierre:** registrar commit/archivos, comandos ejecutados, entorno, resultados, límites y próxima tarea elegible. No inventar pruebas realizadas ni aprobaciones. Si es diseño/documentación sin código, justificar pruebas no aplicables y registrar comprobaciones reales. Aplicar la definición de terminado de docs/19.
