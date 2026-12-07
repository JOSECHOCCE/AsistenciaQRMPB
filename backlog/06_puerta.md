# Backlog — 06 puerta

Estado inicial de todas las tareas: PENDING. El orden por dependencias del índice prevalece sobre el orden visual de este archivo. No ejecutar fase 2 por terminar fase 1.

## T-GAT-01 — Jornadas y padrón de puerta

**Fase:** 1 · **Tipo:** IMPLEMENTATION · **Estado:** PENDING

**Requisitos:** RF-GAT-01

**Dependencias:** [T-SCH-03](02_estructura.md), [T-SCH-04](02_estructura.md), [T-STU-03](03_estudiantes.md), [T-OPS-03](12_operacion.md), [T-FND-03](00_fundacion.md), [T-FND-04](00_fundacion.md), [T-FND-05](00_fundacion.md)

**Objetivo:** Crear día por turno/calendario con snapshot de estudiantes esperados, sin exenciones individuales nuevas (DEC-16).

**Lectura necesaria:** [02](../docs/02_glosario_y_modelo_escolar.md), [05](../docs/05_control_de_ingreso.md).

**Pasos de implementación:**

1. Resolver el comportamiento: crear día por turno/calendario con snapshot de estudiantes esperados sin exenciones individuales nuevas.
2. Implementar reglas y validaciones del caso: Turnos mañana/tarde tienen controles propios.
3. Implementar/verificar operaciones `listGateDays`, con autorización por objeto y errores del contrato.
4. Ejecutar el escenario positivo y el negativo TC-GAT-01-P/N, más casos cruzados pertinentes.
5. Actualizar contratos/documentación si hubo ajuste autorizado y registrar evidencia reproducible.

**Aceptación positiva:** Turnos mañana/tarde tienen controles propios.

**Negativo/fallo obligatorio:** Día no lectivo o matrícula de otro turno no genera ingreso ordinario.

**Entregables:** Implementación/configuración del comportamiento y pruebas proporcionales; Migración/contrato actualizado cuando corresponda; evidencia de resultado.

**Evidencia y cierre:** registrar commit/archivos, comandos ejecutados, entorno, resultados, límites y próxima tarea elegible. No inventar pruebas realizadas ni aprobaciones. Si es diseño/documentación sin código, justificar pruebas no aplicables y registrar comprobaciones reales. Aplicar la definición de terminado de docs/19.

## T-GAT-02 — Contexto de escaneo general

**Fase:** 1 · **Tipo:** IMPLEMENTATION · **Estado:** PENDING

**Requisitos:** RF-GAT-02

**Dependencias:** [T-GAT-01](06_puerta.md), [T-IAM-03](01_identidad.md), [T-OPS-03](12_operacion.md), [T-FND-03](00_fundacion.md), [T-FND-04](00_fundacion.md), [T-FND-05](00_fundacion.md)

**Objetivo:** Abrir contexto autenticado con cámara, punto y turno autorizado.

**Lectura necesaria:** [05](../docs/05_control_de_ingreso.md), [15](../docs/15_experiencia_y_stitch_mcp.md).

**Pasos de implementación:**

1. Resolver el comportamiento: Abrir contexto autenticado con cámara, punto y turno autorizado.
2. Implementar reglas y validaciones del caso: Operador elige cámara y ve claramente puerta/turno.
3. Implementar/verificar operaciones `createScanContext`, `endScanContext`, con autorización por objeto y errores del contrato.
4. Ejecutar el escenario positivo y el negativo TC-GAT-02-P/N, más casos cruzados pertinentes.
5. Actualizar contratos/documentación si hubo ajuste autorizado y registrar evidencia reproducible.

**Aceptación positiva:** Operador elige cámara y ve claramente puerta/turno.

**Negativo/fallo obligatorio:** Permiso de cámara denegado no produce registro ni activa modo anónimo.

**Entregables:** Implementación/configuración del comportamiento y pruebas proporcionales; Migración/contrato actualizado cuando corresponda; evidencia de resultado.

**Evidencia y cierre:** registrar commit/archivos, comandos ejecutados, entorno, resultados, límites y próxima tarea elegible. No inventar pruebas realizadas ni aprobaciones. Si es diseño/documentación sin código, justificar pruebas no aplicables y registrar comprobaciones reales. Aplicar la definición de terminado de docs/19.

## T-GAT-03 — Preview de ingreso

**Fase:** 1 · **Tipo:** IMPLEMENTATION · **Estado:** PENDING

**Requisitos:** RF-GAT-03

**Dependencias:** [T-GAT-02](06_puerta.md), [T-QR-03](05_credenciales.md), [T-OPS-03](12_operacion.md), [T-FND-03](00_fundacion.md), [T-FND-04](00_fundacion.md), [T-FND-05](00_fundacion.md)

**Objetivo:** Resolver QR y congelar ficha mínima con foto y TTL; no registrar aún.

**Lectura necesaria:** [05](../docs/05_control_de_ingreso.md), [13](../docs/13_api_y_contratos.md).

**Pasos de implementación:**

1. Resolver el comportamiento: Resolver QR y congelar ficha mínima con foto y TTL; no registrar aún.
2. Implementar reglas y validaciones del caso: QR válido muestra alumno correcto hasta confirmar/cancelar.
3. Implementar/verificar operaciones `previewQr`, `cancelPreview`, con autorización por objeto y errores del contrato.
4. Ejecutar el escenario positivo y el negativo TC-GAT-03-P/N, más casos cruzados pertinentes.
5. Actualizar contratos/documentación si hubo ajuste autorizado y registrar evidencia reproducible.

**Aceptación positiva:** QR válido muestra alumno correcto hasta confirmar/cancelar.

**Negativo/fallo obligatorio:** QR desconocido o segundo carnet no reemplaza la ficha pendiente.

**Entregables:** Implementación/configuración del comportamiento y pruebas proporcionales; Migración/contrato actualizado cuando corresponda; evidencia de resultado.

**Evidencia y cierre:** registrar commit/archivos, comandos ejecutados, entorno, resultados, límites y próxima tarea elegible. No inventar pruebas realizadas ni aprobaciones. Si es diseño/documentación sin código, justificar pruebas no aplicables y registrar comprobaciones reales. Aplicar la definición de terminado de docs/19.

## T-GAT-04 — Confirmación de ingreso

**Fase:** 1 · **Tipo:** IMPLEMENTATION · **Estado:** PENDING

**Requisitos:** RF-GAT-04

**Dependencias:** [T-GAT-03](06_puerta.md), [T-OPS-03](12_operacion.md), [T-FND-03](00_fundacion.md), [T-FND-04](00_fundacion.md), [T-FND-05](00_fundacion.md)

**Objetivo:** Persistir ingreso, evento y outbox con hora autoritativa y unicidad.

**Lectura necesaria:** [05](../docs/05_control_de_ingreso.md), [12](../docs/12_modelo_de_datos_y_transacciones.md).

**Pasos de implementación:**

1. Bloquear jornada/preview/credencial en orden estable y revalidar permisos.
2. Guardar llegada, evento, outbox y respuesta idempotente atómicamente.
3. Implementar/verificar operaciones `confirmGate`, `listGateEntries`, `getGateEntry`, con autorización por objeto y errores del contrato.
4. Ejecutar el escenario positivo y el negativo TC-GAT-04-P/N, más casos cruzados pertinentes.
5. Actualizar contratos/documentación si hubo ajuste autorizado y registrar evidencia reproducible.

**Aceptación positiva:** Confirmación válida conserva hora observada y devuelve éxito tras commit.

**Negativo/fallo obligatorio:** Revocación, expiración exacta o turno incorrecto impide guardar.

**Entregables:** Implementación/configuración del comportamiento y pruebas proporcionales; Migración/contrato actualizado cuando corresponda; evidencia de resultado.

**Evidencia y cierre:** registrar commit/archivos, comandos ejecutados, entorno, resultados, límites y próxima tarea elegible. No inventar pruebas realizadas ni aprobaciones. Si es diseño/documentación sin código, justificar pruebas no aplicables y registrar comprobaciones reales. Aplicar la definición de terminado de docs/19.

## T-GAT-05 — Ingreso manual controlado

**Fase:** 1 · **Tipo:** IMPLEMENTATION · **Estado:** PENDING

**Requisitos:** RF-GAT-05

**Dependencias:** [T-GAT-04](06_puerta.md), [T-OPS-03](12_operacion.md), [T-FND-03](00_fundacion.md), [T-FND-04](00_fundacion.md), [T-FND-05](00_fundacion.md)

**Objetivo:** Buscar dentro de ámbito, verificar identidad y motivo, crear preview manual.

**Lectura necesaria:** [05](../docs/05_control_de_ingreso.md), [09](../docs/09_datos_maestros_importacion_y_carnets.md).

**Pasos de implementación:**

1. Resolver el comportamiento: Buscar dentro de ámbito, verificar identidad y motivo, crear preview manual.
2. Implementar reglas y validaciones del caso: Sin carnet registra método MANUAL y responsable.
3. Implementar/verificar operaciones `previewManual`, con autorización por objeto y errores del contrato.
4. Ejecutar el escenario positivo y el negativo TC-GAT-05-P/N, más casos cruzados pertinentes.
5. Actualizar contratos/documentación si hubo ajuste autorizado y registrar evidencia reproducible.

**Aceptación positiva:** Sin carnet registra método MANUAL y responsable.

**Negativo/fallo obligatorio:** Identidad dudosa sin autorización adicional no se confirma ordinariamente.

**Entregables:** Implementación/configuración del comportamiento y pruebas proporcionales; Migración/contrato actualizado cuando corresponda; evidencia de resultado.

**Evidencia y cierre:** registrar commit/archivos, comandos ejecutados, entorno, resultados, límites y próxima tarea elegible. No inventar pruebas realizadas ni aprobaciones. Si es diseño/documentación sin código, justificar pruebas no aplicables y registrar comprobaciones reales. Aplicar la definición de terminado de docs/19.

## T-GAT-06 — Cierre y calidad de puerta

**Fase:** 1 · **Tipo:** IMPLEMENTATION · **Estado:** DONE

**Requisitos:** RF-GAT-06

**Dependencias:** [T-GAT-04](06_puerta.md), [T-OPS-03](12_operacion.md), [T-FND-03](00_fundacion.md), [T-FND-04](00_fundacion.md), [T-FND-05](00_fundacion.md)

**Objetivo:** Cerrar lecturas por horario, resolver previews previos y determinar automáticamente NO_ENTRY para estudiantes esperados sin ingreso confirmado; no generar ausencia de aula (DEC-16).

**Lectura necesaria:** [05](../docs/05_control_de_ingreso.md), [18](../docs/18_despliegue_costos_y_operacion.md).

**Pasos de implementación:**

1. Resolver el comportamiento: cerrar puerta al horario configurado, resolver previews y determinar automáticamente quién no registró ingreso, sin generar ausencias de aula.
2. Implementar reglas y validaciones del caso: al cierre se identifica automáticamente la falta de ingreso de quienes no registraron; el job repetido cierra una vez y no crea ausencias de aula.
3. Implementar/verificar operaciones `runInternalJob`, con autorización por objeto y errores del contrato.
4. Ejecutar el escenario positivo y el negativo TC-GAT-06-P/N, más casos cruzados pertinentes.
5. Actualizar contratos/documentación si hubo ajuste autorizado y registrar evidencia reproducible.

**Aceptación positiva:** Al cierre se identifica automáticamente la falta de ingreso de quienes no registraron; el job repetido cierra una vez y no crea ausencias de aula.

**Negativo/fallo obligatorio:** Caída general marca revisión y no genera conclusiones falsas.

**Entregables:** Implementación/configuración del comportamiento y pruebas proporcionales; Migración/contrato actualizado cuando corresponda; evidencia de resultado.

**Evidencia y cierre:** registrar commit/archivos, comandos ejecutados, entorno, resultados, límites y próxima tarea elegible. No inventar pruebas realizadas ni aprobaciones. Si es diseño/documentación sin código, justificar pruebas no aplicables y registrar comprobaciones reales. Aplicar la definición de terminado de docs/19.

## T-GAT-07 — Ingreso excepcional y contingencia

**Fase:** 1 · **Tipo:** IMPLEMENTATION · **Estado:** PENDING

**Requisitos:** RF-GAT-07

**Dependencias:** [T-GAT-06](06_puerta.md), [T-OPS-03](12_operacion.md), [T-FND-03](00_fundacion.md), [T-FND-04](00_fundacion.md), [T-FND-05](00_fundacion.md)

**Objetivo:** Solicitar llegada tras cierre/carga de contingencia; ADMIN decide.

**Lectura necesaria:** [05](../docs/05_control_de_ingreso.md), [10](../docs/10_correcciones_justificaciones_y_discrepancias.md).

**Pasos de implementación:**

1. Resolver el comportamiento: Solicitar llegada tras cierre/carga de contingencia; ADMIN decide.
2. Implementar reglas y validaciones del caso: Ingreso aprobado conserva hora declarada y fecha de aprobación.
3. Implementar/verificar operaciones `requestCorrection`, con autorización por objeto y errores del contrato.
4. Ejecutar el escenario positivo y el negativo TC-GAT-07-P/N, más casos cruzados pertinentes.
5. Actualizar contratos/documentación si hubo ajuste autorizado y registrar evidencia reproducible.

**Aceptación positiva:** Ingreso aprobado conserva hora declarada y fecha de aprobación.

**Negativo/fallo obligatorio:** Personal de control no aprueba su solicitud ni altera aula.

**Entregables:** Implementación/configuración del comportamiento y pruebas proporcionales; Migración/contrato actualizado cuando corresponda; evidencia de resultado.

**Evidencia y cierre:** registrar commit/archivos, comandos ejecutados, entorno, resultados, límites y próxima tarea elegible. No inventar pruebas realizadas ni aprobaciones. Si es diseño/documentación sin código, justificar pruebas no aplicables y registrar comprobaciones reales. Aplicar la definición de terminado de docs/19.
