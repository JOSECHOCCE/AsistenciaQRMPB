# Backlog — 05 credenciales

Estado inicial de todas las tareas: PENDING. El orden por dependencias del índice prevalece sobre el orden visual de este archivo. No ejecutar fase 2 por terminar fase 1.

## T-QR-01 — Emisión y activación segura

**Fase:** 1 · **Tipo:** IMPLEMENTATION · **Estado:** PENDING

**Requisitos:** RF-QR-01

**Dependencias:** [T-STU-02](03_estudiantes.md), [T-STU-03](03_estudiantes.md), [T-OPS-03](12_operacion.md), [T-FND-03](00_fundacion.md), [T-FND-04](00_fundacion.md), [T-FND-05](00_fundacion.md), [T-UX-32-D](14_frontend.md)

**Objetivo:** Emitir token opaco PENDING, preparar artefacto y activar atómicamente.

**Lectura necesaria:** [09](../docs/09_datos_maestros_importacion_y_carnets.md), [12](../docs/12_modelo_de_datos_y_transacciones.md).

**Pasos de implementación:**

1. Implementar emisión PENDING y generación del artefacto fuera de transacción.
2. Activar/revocar en commit breve con un solo token activo por alumno.
3. Implementar/verificar operaciones `issueCredential`, con autorización por objeto y errores del contrato.
4. Ejecutar el escenario positivo y el negativo TC-QR-01-P/N, más casos cruzados pertinentes.
5. Actualizar contratos/documentación si hubo ajuste autorizado y registrar evidencia reproducible.

**Aceptación positiva:** Solo se activa credencial cuyo PDF privado utilizable existe.

**Negativo/fallo obligatorio:** Fallo al generar PDF no deja al alumno sin su anterior carnet válido por accidente.

**Entregables:** Implementación/configuración del comportamiento y pruebas proporcionales; Migración/contrato actualizado cuando corresponda; evidencia de resultado.

**Evidencia y cierre:** registrar commit/archivos, comandos ejecutados, entorno, resultados, límites y próxima tarea elegible. No inventar pruebas realizadas ni aprobaciones. Si es diseño/documentación sin código, justificar pruebas no aplicables y registrar comprobaciones reales. Aplicar la definición de terminado de docs/19.

## T-QR-02 — Carnets individuales y lotes

**Fase:** 1 · **Tipo:** IMPLEMENTATION · **Estado:** PENDING

**Requisitos:** RF-QR-02

**Dependencias:** [T-QR-01](05_credenciales.md), [T-OPS-03](12_operacion.md), [T-FND-03](00_fundacion.md), [T-FND-04](00_fundacion.md), [T-FND-05](00_fundacion.md), [T-UX-32-D](14_frontend.md)

**Objetivo:** Generar/reimprimir PDF privado con plantilla visual aprobada y job para lote.

**Lectura necesaria:** [09](../docs/09_datos_maestros_importacion_y_carnets.md), [15](../docs/15_experiencia_y_stitch_mcp.md).

**Pasos de implementación:**

1. Resolver el comportamiento: Generar/reimprimir PDF privado con plantilla visual aprobada y job para lote.
2. Implementar reglas y validaciones del caso: Carnet legible se escanea en puerta y aula usando el mismo token.
3. Implementar/verificar operaciones `getCard`, `createCardBatch`, con autorización por objeto y errores del contrato.
4. Ejecutar el escenario positivo y el negativo TC-QR-02-P/N, más casos cruzados pertinentes.
5. Actualizar contratos/documentación si hubo ajuste autorizado y registrar evidencia reproducible.

**Aceptación positiva:** Carnet legible se escanea en puerta y aula usando el mismo token.

**Negativo/fallo obligatorio:** Descarga no autorizada o lote duplicado no expone ni emite credenciales adicionales.

**Entregables:** Implementación/configuración del comportamiento y pruebas proporcionales; Migración/contrato actualizado cuando corresponda; evidencia de resultado.

**Evidencia y cierre:** registrar commit/archivos, comandos ejecutados, entorno, resultados, límites y próxima tarea elegible. No inventar pruebas realizadas ni aprobaciones. Si es diseño/documentación sin código, justificar pruebas no aplicables y registrar comprobaciones reales. Aplicar la definición de terminado de docs/19.

## T-QR-03 — Revocación y reposición

**Fase:** 1 · **Tipo:** IMPLEMENTATION · **Estado:** PENDING

**Requisitos:** RF-QR-03

**Dependencias:** [T-QR-01](05_credenciales.md), [T-OPS-03](12_operacion.md), [T-FND-03](00_fundacion.md), [T-FND-04](00_fundacion.md), [T-FND-05](00_fundacion.md)

**Objetivo:** Revocar credencial e invalidar previews pendientes en ambos contextos.

**Lectura necesaria:** [05](../docs/05_control_de_ingreso.md), [06](../docs/06_asistencia_diaria_en_aula.md), [09](../docs/09_datos_maestros_importacion_y_carnets.md).

**Pasos de implementación:**

1. Resolver el comportamiento: Revocar credencial e invalidar previews pendientes en ambos contextos.
2. Implementar reglas y validaciones del caso: Reposición activa nueva versión y la anterior deja de validar.
3. Implementar/verificar operaciones `revokeCredential`, con autorización por objeto y errores del contrato.
4. Ejecutar el escenario positivo y el negativo TC-QR-03-P/N, más casos cruzados pertinentes.
5. Actualizar contratos/documentación si hubo ajuste autorizado y registrar evidencia reproducible.

**Aceptación positiva:** Reposición activa nueva versión y la anterior deja de validar.

**Negativo/fallo obligatorio:** Token revocado entre preview y confirmación no produce registro.

**Entregables:** Implementación/configuración del comportamiento y pruebas proporcionales; Migración/contrato actualizado cuando corresponda; evidencia de resultado.

**Evidencia y cierre:** registrar commit/archivos, comandos ejecutados, entorno, resultados, límites y próxima tarea elegible. No inventar pruebas realizadas ni aprobaciones. Si es diseño/documentación sin código, justificar pruebas no aplicables y registrar comprobaciones reales. Aplicar la definición de terminado de docs/19.
