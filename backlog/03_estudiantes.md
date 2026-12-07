# Backlog — 03 estudiantes

Estado inicial de todas las tareas: PENDING. El orden por dependencias del índice prevalece sobre el orden visual de este archivo. No ejecutar fase 2 por terminar fase 1.

## T-STU-01 — Gestión de estudiantes

**Fase:** 1 · **Tipo:** IMPLEMENTATION · **Estado:** PENDING

**Requisitos:** RF-STU-01

**Dependencias:** [T-SCH-01](02_estructura.md), [T-OPS-03](12_operacion.md), [T-FND-03](00_fundacion.md), [T-FND-04](00_fundacion.md), [T-FND-05](00_fundacion.md)

**Objetivo:** Crear/editar/desactivar con código único y control de versión, sin borrar historia.

**Lectura necesaria:** [09](../docs/09_datos_maestros_importacion_y_carnets.md), [12](../docs/12_modelo_de_datos_y_transacciones.md).

**Pasos de implementación:**

1. Resolver el comportamiento: Crear/editar/desactivar con código único y control de versión, sin borrar historia.
2. Implementar reglas y validaciones del caso: Desactivar impide nuevos registros y conserva consulta histórica autorizada.
3. Implementar/verificar operaciones `listStudents`, `createStudent`, `getStudent`, `updateStudent`, `deactivateStudent`, con autorización por objeto y errores del contrato.
4. Ejecutar el escenario positivo y el negativo TC-STU-01-P/N, más casos cruzados pertinentes.
5. Actualizar contratos/documentación si hubo ajuste autorizado y registrar evidencia reproducible.

**Aceptación positiva:** Desactivar impide nuevos registros y conserva consulta histórica autorizada.

**Negativo/fallo obligatorio:** Código duplicado y edición obsoleta se rechazan.

**Entregables:** Implementación/configuración del comportamiento y pruebas proporcionales; Migración/contrato actualizado cuando corresponda; evidencia de resultado.

**Evidencia y cierre:** registrar commit/archivos, comandos ejecutados, entorno, resultados, límites y próxima tarea elegible. No inventar pruebas realizadas ni aprobaciones. Si es diseño/documentación sin código, justificar pruebas no aplicables y registrar comprobaciones reales. Aplicar la definición de terminado de docs/19.

## T-STU-02 — Fotografía privada

**Fase:** 1 · **Tipo:** IMPLEMENTATION · **Estado:** PENDING

**Requisitos:** RF-STU-02

**Dependencias:** [T-STU-01](03_estudiantes.md), [T-IAM-03](01_identidad.md), [T-OPS-03](12_operacion.md), [T-FND-03](00_fundacion.md), [T-FND-04](00_fundacion.md), [T-FND-05](00_fundacion.md)

**Objetivo:** Validar, recodificar, retirar EXIF y mostrar miniatura bajo autorización.

**Lectura necesaria:** [09](../docs/09_datos_maestros_importacion_y_carnets.md), [14](../docs/14_seguridad_privacidad_y_continuidad.md).

**Pasos de implementación:**

1. Resolver el comportamiento: Validar, recodificar, retirar EXIF y mostrar miniatura bajo autorización.
2. Implementar reglas y validaciones del caso: Foto permitida se visualiza solo por actor autorizado con URL breve.
3. Implementar/verificar operaciones `uploadPhoto`, `getPhoto`, con autorización por objeto y errores del contrato.
4. Ejecutar el escenario positivo y el negativo TC-STU-02-P/N, más casos cruzados pertinentes.
5. Actualizar contratos/documentación si hubo ajuste autorizado y registrar evidencia reproducible.

**Aceptación positiva:** Foto permitida se visualiza solo por actor autorizado con URL breve.

**Negativo/fallo obligatorio:** Archivo malicioso, foto ajena o URL vencida no se entrega.

**Entregables:** Implementación/configuración del comportamiento y pruebas proporcionales; Migración/contrato actualizado cuando corresponda; evidencia de resultado.

**Evidencia y cierre:** registrar commit/archivos, comandos ejecutados, entorno, resultados, límites y próxima tarea elegible. No inventar pruebas realizadas ni aprobaciones. Si es diseño/documentación sin código, justificar pruebas no aplicables y registrar comprobaciones reales. Aplicar la definición de terminado de docs/19.

## T-STU-03 — Asignación histórica del padrón de asistencia

**Fase:** 1 · **Tipo:** IMPLEMENTATION · **Estado:** DONE (adaptación DEC-19 verificada el 2026-11-23; ver [evidencia](../control/evidencias/T-STU-03.md))

**Requisitos:** RF-STU-03

**Dependencias:** [T-STU-01](03_estudiantes.md), [T-SCH-01](02_estructura.md), [T-OPS-03](12_operacion.md), [T-FND-03](00_fundacion.md), [T-FND-04](00_fundacion.md), [T-FND-05](00_fundacion.md)

**Objetivo:** Consultar y conservar la asignación del estudiante a su sección anual de asistencia, con vigencia sin solapamiento (DEC-19).

**Lectura necesaria:** [02](../docs/02_glosario_y_modelo_escolar.md), [09](../docs/09_datos_maestros_importacion_y_carnets.md), [12](../docs/12_modelo_de_datos_y_transacciones.md).

**Pasos de implementación:**

1. Impedir rangos de asignación incompatibles con restricción y transacción reales.
2. Conservar los padrones fijados al confirmar diferencias de grupo mediante importación. Excluir a estudiantes desactivados de los padrones nuevos de puerta y aula.
3. Verificar consulta e historial con autorización por objeto y reutilizar el modelo de asignaciones en T-STU-05.
4. Ejecutar el escenario positivo y el negativo TC-STU-03-P/N, más casos cruzados pertinentes.
5. Actualizar contratos/documentación si hubo ajuste autorizado y registrar evidencia reproducible.

**Aceptación positiva:** Un estudiante del padrón es consultable por sección y año. Una vigencia nueva conserva padrones y asistencias previos.

**Negativo/fallo obligatorio:** Rechazar asignaciones incompatibles y todo cambio silencioso de un padrón ya fijado.

**Entregables:** Implementación/configuración del comportamiento y pruebas proporcionales; Migración/contrato actualizado cuando corresponda; evidencia de resultado.

**Evidencia y cierre:** registrar commit/archivos, comandos ejecutados, entorno, resultados, límites y próxima tarea elegible. No inventar pruebas realizadas ni aprobaciones. Si es diseño/documentación sin código, justificar pruebas no aplicables y registrar comprobaciones reales. Aplicar la definición de terminado de docs/19.

## T-STU-04 — Preview de importación

**Fase:** 1 · **Tipo:** IMPLEMENTATION · **Estado:** DONE

**Requisitos:** RF-STU-04

**Dependencias:** [T-STU-03](03_estudiantes.md), [T-STU-02](03_estudiantes.md), [T-OPS-03](12_operacion.md), [T-FND-03](00_fundacion.md), [T-FND-04](00_fundacion.md), [T-FND-05](00_fundacion.md)

**Objetivo:** Validar identidad y sección anual de cada fila del padrón del colegio, antes de aplicar cambios (DEC-19).

**Lectura necesaria:** [09](../docs/09_datos_maestros_importacion_y_carnets.md).

**Pasos de implementación:**

1. Acordar formatos de entrada y mapear encabezados a los campos del padrón de asistencia.
2. Resolver año, código y sección por fila. Mostrar altas, coincidencias, diferencias y rechazos, con totales por sección.
3. Implementar/verificar operaciones `createUploadTicket`, `previewImport`, `getImport`, con autorización por objeto y errores del contrato.
4. Ejecutar el escenario positivo y el negativo TC-STU-04-P/N, más casos cruzados pertinentes.
5. Actualizar contratos/documentación si hubo ajuste autorizado y registrar evidencia reproducible.

**Aceptación positiva:** Preview clasifica por fila y muestra totales por sección sin modificar el padrón.

**Negativo/fallo obligatorio:** Rechazar archivos con fórmulas, macros, encabezados incompatibles o cruces de colegio. Identificar filas con código repetido o sección desconocida.

**Entregables:** Implementación/configuración del comportamiento y pruebas proporcionales; Migración/contrato actualizado cuando corresponda; evidencia de resultado.

**Evidencia y cierre:** registrar commit/archivos, comandos ejecutados, entorno, resultados, límites y próxima tarea elegible. No inventar pruebas realizadas ni aprobaciones. Si es diseño/documentación sin código, justificar pruebas no aplicables y registrar comprobaciones reales. Aplicar la definición de terminado de docs/19.

## T-STU-05 — Commit de importación

**Fase:** 1 · **Tipo:** IMPLEMENTATION · **Estado:** DONE

**Requisitos:** RF-STU-05

**Dependencias:** [T-STU-04](03_estudiantes.md), [T-OPS-03](12_operacion.md), [T-FND-03](00_fundacion.md), [T-FND-04](00_fundacion.md), [T-FND-05](00_fundacion.md)

**Objetivo:** Confirmar el padrón con selección explícita, revalidación e idempotencia por fila y lote.

**Lectura necesaria:** [09](../docs/09_datos_maestros_importacion_y_carnets.md), [12](../docs/12_modelo_de_datos_y_transacciones.md).

**Pasos de implementación:**

1. Revalidar el lote y aplicar identidad y asignación juntas en una transacción, con autorización vigente.
2. Conservar el informe del lote. Reconocer coincidencias en una carga posterior y conservar el estado de estudiantes ausentes del archivo.
3. Implementar/verificar operaciones `getImport`, `commitImport`, con autorización por objeto y errores del contrato.
4. Ejecutar el escenario positivo y el negativo TC-STU-05-P/N, más casos cruzados pertinentes.
5. Actualizar contratos/documentación si hubo ajuste autorizado y registrar evidencia reproducible.

**Aceptación positiva:** Reintentar la confirmación devuelve el informe guardado. Reimportar un padrón idéntico conserva las asignaciones sin duplicarlas.

**Negativo/fallo obligatorio:** Bloquear conflictos desde la vista previa, conservar rechazos en el informe y conservar padrones ya fijados.

**Entregables:** Implementación/configuración del comportamiento y pruebas proporcionales; Migración/contrato actualizado cuando corresponda; evidencia de resultado.

**Evidencia y cierre:** registrar commit/archivos, comandos ejecutados, entorno, resultados, límites y próxima tarea elegible. No inventar pruebas realizadas ni aprobaciones. Si es diseño/documentación sin código, justificar pruebas no aplicables y registrar comprobaciones reales. Aplicar la definición de terminado de docs/19.

## T-STU-06 — Cierre del año de asistencia

**Fase:** 1 · **Tipo:** IMPLEMENTATION · **Estado:** DONE

**Requisitos:** RF-STU-06

**Dependencias:** [T-STU-03](03_estudiantes.md), [T-SCH-04](02_estructura.md), [T-OPS-03](12_operacion.md), [T-FND-03](00_fundacion.md), [T-FND-04](00_fundacion.md), [T-FND-05](00_fundacion.md)

**Objetivo:** Cerrar el año de asistencia y conservar la consulta histórica. El nuevo padrón se incorpora por importación (DEC-19).

**Lectura necesaria:** [02](../docs/02_glosario_y_modelo_escolar.md), [09](../docs/09_datos_maestros_importacion_y_carnets.md).

**Pasos de implementación:**

1. Verificar que cerrar el año conserva su padrón y asistencias.
2. Impedir escrituras de configuración o padrón en un año cerrado.
3. Verificar `closeYear` con autorización por objeto, motivo y control de versión.
4. Ejecutar el escenario positivo y el negativo TC-STU-06-P/N, más casos cruzados pertinentes.
5. Actualizar contratos/documentación si hubo ajuste autorizado y registrar evidencia reproducible.

**Aceptación positiva:** El año cerrado permanece disponible para consulta histórica autorizada.

**Negativo/fallo obligatorio:** Rechazar cierre con versión obsoleta y modificaciones de configuración o padrón en año cerrado.

**Entregables:** Implementación/configuración del comportamiento y pruebas proporcionales; Migración/contrato actualizado cuando corresponda; evidencia de resultado.

**Evidencia y cierre:** registrar commit/archivos, comandos ejecutados, entorno, resultados, límites y próxima tarea elegible. No inventar pruebas realizadas ni aprobaciones. Si es diseño/documentación sin código, justificar pruebas no aplicables y registrar comprobaciones reales. Aplicar la definición de terminado de docs/19.
