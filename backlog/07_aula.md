# Backlog — 07 aula

Estado inicial de todas las tareas: PENDING. El orden por dependencias del índice prevalece sobre el orden visual de este archivo. No ejecutar fase 2 por terminar fase 1.

## T-CLA-01 — Sesiones diarias esperadas

**Fase:** 1 · **Tipo:** IMPLEMENTATION · **Estado:** PENDING

**Requisitos:** RF-CLA-01

**Dependencias:** [T-SCH-05](02_estructura.md), [T-SCH-04](02_estructura.md), [T-STU-03](03_estudiantes.md), [T-OPS-03](12_operacion.md), [T-FND-03](00_fundacion.md), [T-FND-04](00_fundacion.md), [T-FND-05](00_fundacion.md)

**Objetivo:** Listar/materializar una sesión por sección/día con PLANNED y padrón aplicable.

**Lectura necesaria:** [02](../docs/02_glosario_y_modelo_escolar.md), [06](../docs/06_asistencia_diaria_en_aula.md).

**Pasos de implementación:**

1. Resolver el comportamiento: Listar/materializar una sesión por sección/día con PLANNED y padrón aplicable.
2. Implementar reglas y validaciones del caso: Docente ve sus secciones pendientes/abiertas/finalizadas.
3. Implementar/verificar operaciones `listClassSessions`, `getClassSession`, `getClassRoster`, con autorización por objeto y errores del contrato.
4. Ejecutar el escenario positivo y el negativo TC-CLA-01-P/N, más casos cruzados pertinentes.
5. Actualizar contratos/documentación si hubo ajuste autorizado y registrar evidencia reproducible.

**Aceptación positiva:** Docente ve sus secciones pendientes/abiertas/finalizadas.

**Negativo/fallo obligatorio:** Sesión no iniciada nunca aparece como lista de ausentes.

**Entregables:** Implementación/configuración del comportamiento y pruebas proporcionales; Migración/contrato actualizado cuando corresponda; evidencia de resultado.

**Evidencia y cierre:** registrar commit/archivos, comandos ejecutados, entorno, resultados, límites y próxima tarea elegible. No inventar pruebas realizadas ni aprobaciones. Si es diseño/documentación sin código, justificar pruebas no aplicables y registrar comprobaciones reales. Aplicar la definición de terminado de docs/19.

## T-CLA-02 — Inicio exclusivo de sesión

**Fase:** 1 · **Tipo:** IMPLEMENTATION · **Estado:** PENDING

**Requisitos:** RF-CLA-02

**Dependencias:** [T-CLA-01](07_aula.md), [T-OPS-03](12_operacion.md), [T-FND-03](00_fundacion.md), [T-FND-04](00_fundacion.md), [T-FND-05](00_fundacion.md)

**Objetivo:** Iniciar atómicamente y fijar propietario y padrón para una lista por sección y día, sin exigir horas de aula configuradas por el administrador (DEC-17). La modalidad sigue pendiente por DP-02.

**Lectura necesaria:** [06](../docs/06_asistencia_diaria_en_aula.md), [12](../docs/12_modelo_de_datos_y_transacciones.md).

**Pasos de implementación:**

1. Crear/recuperar sesión diaria mediante unicidad y bloqueo SQL.
2. Fijar owner, ownershipVersion y padrón; probar dos iniciadores. Adaptar la dependencia actual de horario de aula sin borrar historia.
3. Implementar/verificar operaciones `startClassSession`, con autorización por objeto y errores del contrato.
4. Ejecutar el escenario positivo y el negativo TC-CLA-02-P/N, más casos cruzados pertinentes.
5. Actualizar contratos/documentación si hubo ajuste autorizado y registrar evidencia reproducible.

**Aceptación positiva:** Primer responsable autorizado obtiene sesión OPEN.

**Negativo/fallo obligatorio:** Dos inicios concurrentes no crean sesiones ni dueños duplicados.

**Entregables:** Implementación/configuración del comportamiento y pruebas proporcionales; Migración/contrato actualizado cuando corresponda; evidencia de resultado.

**Evidencia y cierre:** registrar commit/archivos, comandos ejecutados, entorno, resultados, límites y próxima tarea elegible. No inventar pruebas realizadas ni aprobaciones. Si es diseño/documentación sin código, justificar pruebas no aplicables y registrar comprobaciones reales. Aplicar la definición de terminado de docs/19.

## T-CLA-03 — Preview QR en aula

**Fase:** 1 · **Tipo:** IMPLEMENTATION · **Estado:** PENDING

**Requisitos:** RF-CLA-03

**Dependencias:** [T-CLA-02](07_aula.md), [T-QR-03](05_credenciales.md), [T-OPS-03](12_operacion.md), [T-FND-03](00_fundacion.md), [T-FND-04](00_fundacion.md), [T-FND-05](00_fundacion.md)

**Objetivo:** Validar carnet, alumno en padrón y propietario actual; congelar ficha.

**Lectura necesaria:** [06](../docs/06_asistencia_diaria_en_aula.md), [13](../docs/13_api_y_contratos.md).

**Pasos de implementación:**

1. Resolver el comportamiento: Validar carnet, alumno en padrón y propietario actual; congelar ficha.
2. Implementar reglas y validaciones del caso: Alumno sin ingreso de puerta obtiene preview de aula válido.
3. Implementar/verificar operaciones `createScanContext`, `previewQr`, `cancelPreview`, con autorización por objeto y errores del contrato.
4. Ejecutar el escenario positivo y el negativo TC-CLA-03-P/N, más casos cruzados pertinentes.
5. Actualizar contratos/documentación si hubo ajuste autorizado y registrar evidencia reproducible.

**Aceptación positiva:** Alumno sin ingreso de puerta obtiene preview de aula válido.

**Negativo/fallo obligatorio:** Alumno de otra sección y docente ajeno son rechazados.

**Entregables:** Implementación/configuración del comportamiento y pruebas proporcionales; Migración/contrato actualizado cuando corresponda; evidencia de resultado.

**Evidencia y cierre:** registrar commit/archivos, comandos ejecutados, entorno, resultados, límites y próxima tarea elegible. No inventar pruebas realizadas ni aprobaciones. Si es diseño/documentación sin código, justificar pruebas no aplicables y registrar comprobaciones reales. Aplicar la definición de terminado de docs/19.

## T-CLA-04 — Presencia confirmada en aula

**Fase:** 1 · **Tipo:** IMPLEMENTATION · **Estado:** PENDING

**Requisitos:** RF-CLA-04

**Dependencias:** [T-CLA-03](07_aula.md), [T-OPS-03](12_operacion.md), [T-FND-03](00_fundacion.md), [T-FND-04](00_fundacion.md), [T-FND-05](00_fundacion.md)

**Objetivo:** Guardar PRESENT/evento/outbox por alumno/jornada sin exigir puerta.

**Lectura necesaria:** [06](../docs/06_asistencia_diaria_en_aula.md), [12](../docs/12_modelo_de_datos_y_transacciones.md).

**Pasos de implementación:**

1. No consultar existencia de ingreso como requisito de presencia.
2. Verificar alumno de snapshot, sesión OPEN y propiedad; persistir por confirmación.
3. Implementar/verificar operaciones `getClassResults`, `confirmClass`, `getClassResult`, con autorización por objeto y errores del contrato.
4. Ejecutar el escenario positivo y el negativo TC-CLA-04-P/N, más casos cruzados pertinentes.
5. Actualizar contratos/documentación si hubo ajuste autorizado y registrar evidencia reproducible.

**Aceptación positiva:** Escaneo confirmado se recupera al recargar y no crea ingreso general.

**Negativo/fallo obligatorio:** Doble clic o segunda lectura no suma otro día asistido.

**Entregables:** Implementación/configuración del comportamiento y pruebas proporcionales; Migración/contrato actualizado cuando corresponda; evidencia de resultado.

**Evidencia y cierre:** registrar commit/archivos, comandos ejecutados, entorno, resultados, límites y próxima tarea elegible. No inventar pruebas realizadas ni aprobaciones. Si es diseño/documentación sin código, justificar pruebas no aplicables y registrar comprobaciones reales. Aplicar la definición de terminado de docs/19.

## T-CLA-05 — Presencia sin puntualidad de aula

**Fase:** 1 · **Tipo:** IMPLEMENTATION · **Estado:** PENDING

**Requisitos:** RF-CLA-05

**Dependencias:** [T-CLA-04](07_aula.md), [T-SCH-03](02_estructura.md), [T-OPS-03](12_operacion.md), [T-FND-03](00_fundacion.md), [T-FND-04](00_fundacion.md), [T-FND-05](00_fundacion.md)

**Objetivo:** Registrar presencia en aula sin calcular ni aceptar tardanza o puntualidad; conservar los resultados históricos. La adaptación está en curso por decisión posterior del propietario.

**Lectura necesaria:** [06](../docs/06_asistencia_diaria_en_aula.md), [07](../docs/07_supervision_y_portal_familiar.md).

**Pasos de implementación:**

1. Evitar cálculos de puntualidad por horario en las vistas previas y la confirmación de aula.
2. Rechazar solicitudes para declarar puntualidad en aula sin alterar registros históricos o reglas de puerta.
3. Adaptar y verificar `confirmClass` y `declarePunctuality`, con autorización por objeto y errores del contrato.
4. Ejecutar el escenario positivo y el negativo TC-CLA-05-P/N, más casos cruzados pertinentes.
5. Actualizar contratos/documentación si hubo ajuste autorizado y registrar evidencia reproducible.

**Aceptación positiva:** La presencia en aula se registra sin clasificar puntualidad, independientemente de la hora o de horarios históricos.

**Negativo/fallo obligatorio:** No se crean tardanzas ni declaraciones de puntualidad de aula; puerta conserva su comportamiento propio.

**Entregables:** Implementación/configuración del comportamiento y pruebas proporcionales; Migración/contrato actualizado cuando corresponda; evidencia de resultado.

**Evidencia y cierre:** registrar commit/archivos, comandos ejecutados, entorno, resultados, límites y próxima tarea elegible. No inventar pruebas realizadas ni aprobaciones. Si es diseño/documentación sin código, justificar pruebas no aplicables y registrar comprobaciones reales. Aplicar la definición de terminado de docs/19.

## T-CLA-06 — Registro manual de aula

**Fase:** 1 · **Tipo:** IMPLEMENTATION · **Estado:** PENDING

**Requisitos:** RF-CLA-06

**Dependencias:** [T-CLA-04](07_aula.md), [T-OPS-03](12_operacion.md), [T-FND-03](00_fundacion.md), [T-FND-04](00_fundacion.md), [T-FND-05](00_fundacion.md)

**Objetivo:** Identificar alumno del padrón y motivo con preview, sin carnet.

**Lectura necesaria:** [06](../docs/06_asistencia_diaria_en_aula.md), [09](../docs/09_datos_maestros_importacion_y_carnets.md).

**Pasos de implementación:**

1. Resolver el comportamiento: Identificar alumno del padrón y motivo con preview, sin carnet.
2. Implementar reglas y validaciones del caso: Se guarda método/actor y no se altera pertenencia del alumno.
3. Implementar/verificar operaciones `previewManual`, con autorización por objeto y errores del contrato.
4. Ejecutar el escenario positivo y el negativo TC-CLA-06-P/N, más casos cruzados pertinentes.
5. Actualizar contratos/documentación si hubo ajuste autorizado y registrar evidencia reproducible.

**Aceptación positiva:** Se guarda método/actor y no se altera pertenencia del alumno.

**Negativo/fallo obligatorio:** Nombre libre fuera de padrón no crea alumno ni asistencia.

**Entregables:** Implementación/configuración del comportamiento y pruebas proporcionales; Migración/contrato actualizado cuando corresponda; evidencia de resultado.

**Evidencia y cierre:** registrar commit/archivos, comandos ejecutados, entorno, resultados, límites y próxima tarea elegible. No inventar pruebas realizadas ni aprobaciones. Si es diseño/documentación sin código, justificar pruebas no aplicables y registrar comprobaciones reales. Aplicar la definición de terminado de docs/19.

## T-CLA-07 — Rectificación antes de cierre

**Fase:** 1 · **Tipo:** IMPLEMENTATION · **Estado:** PENDING

**Requisitos:** RF-CLA-07

**Dependencias:** [T-CLA-04](07_aula.md), [T-OPS-03](12_operacion.md), [T-FND-03](00_fundacion.md), [T-FND-04](00_fundacion.md), [T-FND-05](00_fundacion.md)

**Objetivo:** Invalidar registro equivocado dentro de sesión OPEN con motivo y versión.

**Lectura necesaria:** [06](../docs/06_asistencia_diaria_en_aula.md), [10](../docs/10_correcciones_justificaciones_y_discrepancias.md).

**Pasos de implementación:**

1. Resolver el comportamiento: Invalidar registro equivocado dentro de sesión OPEN con motivo y versión.
2. Implementar reglas y validaciones del caso: Alumno retirado vuelve a PENDING; evento original permanece.
3. Implementar/verificar operaciones `invalidateOpenResult`, con autorización por objeto y errores del contrato.
4. Ejecutar el escenario positivo y el negativo TC-CLA-07-P/N, más casos cruzados pertinentes.
5. Actualizar contratos/documentación si hubo ajuste autorizado y registrar evidencia reproducible.

**Aceptación positiva:** Alumno retirado vuelve a PENDING; evento original permanece.

**Negativo/fallo obligatorio:** CLOSED o versión vieja rechaza la modificación ordinaria.

**Entregables:** Implementación/configuración del comportamiento y pruebas proporcionales; Migración/contrato actualizado cuando corresponda; evidencia de resultado.

**Evidencia y cierre:** registrar commit/archivos, comandos ejecutados, entorno, resultados, límites y próxima tarea elegible. No inventar pruebas realizadas ni aprobaciones. Si es diseño/documentación sin código, justificar pruebas no aplicables y registrar comprobaciones reales. Aplicar la definición de terminado de docs/19.

## T-CLA-08 — Resumen de cierre

**Fase:** 1 · **Tipo:** IMPLEMENTATION · **Estado:** PENDING

**Requisitos:** RF-CLA-08

**Dependencias:** [T-CLA-07](07_aula.md), [T-CLA-05](07_aula.md), [T-OPS-03](12_operacion.md), [T-FND-03](00_fundacion.md), [T-FND-04](00_fundacion.md), [T-FND-05](00_fundacion.md)

**Objetivo:** Producir un resumen versionado de presentes y estudiantes sin registrar; conservar los datos históricos de exención hasta decidir su tratamiento (DEC-16 y DEC-18).

**Lectura necesaria:** [06](../docs/06_asistencia_diaria_en_aula.md), [13](../docs/13_api_y_contratos.md).

**Pasos de implementación:**

1. Calcular resumen desde servidor, incluyendo nombres de estudiantes sin registrar.
2. Vincular TTL, sessionVersion y rosterVersion; detectar preview QR pendiente.
3. Implementar/verificar operaciones `previewClassClose`, con autorización por objeto y errores del contrato.
4. Ejecutar el escenario positivo y el negativo TC-CLA-08-P/N, más casos cruzados pertinentes.
5. Actualizar contratos/documentación si hubo ajuste autorizado y registrar evidencia reproducible.

**Aceptación positiva:** Responsable revisa nombres de quienes quedarían como «No registrado».

**Negativo/fallo obligatorio:** Preview QR pendiente o incidencia abierta bloquea preparación efectiva del cierre.

**Entregables:** Implementación/configuración del comportamiento y pruebas proporcionales; Migración/contrato actualizado cuando corresponda; evidencia de resultado.

**Evidencia y cierre:** registrar commit/archivos, comandos ejecutados, entorno, resultados, límites y próxima tarea elegible. No inventar pruebas realizadas ni aprobaciones. Si es diseño/documentación sin código, justificar pruebas no aplicables y registrar comprobaciones reales. Aplicar la definición de terminado de docs/19.

## T-CLA-09 — Cierre atómico del aula

**Fase:** 1 · **Tipo:** IMPLEMENTATION · **Estado:** PENDING

**Requisitos:** RF-CLA-09

**Dependencias:** [T-CLA-08](07_aula.md), [T-OPS-03](12_operacion.md), [T-FND-03](00_fundacion.md), [T-FND-04](00_fundacion.md), [T-FND-05](00_fundacion.md)

**Objetivo:** Cerrar con responsable/hora y conservar a los estudiantes sin registro como «No registrado», sin contarlos como falta (DEC-18). La adaptación del código está pendiente.

**Lectura necesaria:** [06](../docs/06_asistencia_diaria_en_aula.md), [12](../docs/12_modelo_de_datos_y_transacciones.md).

**Pasos de implementación:**

1. Serializar cierre y confirmación mediante fila de sesión.
2. Conservar los resultados y cerrar en un único commit, con rollback/timeout probados.
3. Implementar/verificar operaciones `closeClassSession`, con autorización por objeto y errores del contrato.
4. Ejecutar el escenario positivo y el negativo TC-CLA-09-P/N, más casos cruzados pertinentes.
5. Actualizar contratos/documentación si hubo ajuste autorizado y registrar evidencia reproducible.

**Aceptación positiva:** Una confirmación revisada produce CLOSED y mantiene a los estudiantes sin registro como «No registrado», sin crear faltas.

**Negativo/fallo obligatorio:** Resumen obsoleto o registro concurrente impide cierre basado en conteos viejos.

**Entregables:** Implementación/configuración del comportamiento y pruebas proporcionales; Migración/contrato actualizado cuando corresponda; evidencia de resultado.

**Evidencia y cierre:** registrar commit/archivos, comandos ejecutados, entorno, resultados, límites y próxima tarea elegible. No inventar pruebas realizadas ni aprobaciones. Si es diseño/documentación sin código, justificar pruebas no aplicables y registrar comprobaciones reales. Aplicar la definición de terminado de docs/19.

## T-CLA-10 — Transferencia y toma de control

**Fase:** 1 · **Tipo:** IMPLEMENTATION · **Estado:** PENDING

**Requisitos:** RF-CLA-10

**Dependencias:** [T-CLA-02](07_aula.md), [T-IAM-03](01_identidad.md), [T-OPS-03](12_operacion.md), [T-FND-03](00_fundacion.md), [T-FND-04](00_fundacion.md), [T-FND-05](00_fundacion.md)

**Objetivo:** Transferir a usuario elegible con aceptación; ADMIN puede tomar control motivado.

**Lectura necesaria:** [03](../docs/03_actores_roles_y_permisos.md), [06](../docs/06_asistencia_diaria_en_aula.md).

**Pasos de implementación:**

1. Implementar propuesta, elegibilidad del receptor, aceptación y takeover ADMIN.
2. Incrementar propiedad e invalidar previews; demostrar rechazo del dueño anterior.
3. Implementar/verificar operaciones `requestTransfer`, `acceptTransfer`, `takeOverSession`, `cancelTransfer`, con autorización por objeto y errores del contrato.
4. Ejecutar el escenario positivo y el negativo TC-CLA-10-P/N, más casos cruzados pertinentes.
5. Actualizar contratos/documentación si hubo ajuste autorizado y registrar evidencia reproducible.

**Aceptación positiva:** Cambio de dueño invalida previews y conserva responsables previos.

**Negativo/fallo obligatorio:** Dueño anterior no confirma con preview después de transferencia.

**Entregables:** Implementación/configuración del comportamiento y pruebas proporcionales; Migración/contrato actualizado cuando corresponda; evidencia de resultado.

**Evidencia y cierre:** registrar commit/archivos, comandos ejecutados, entorno, resultados, límites y próxima tarea elegible. No inventar pruebas realizadas ni aprobaciones. Si es diseño/documentación sin código, justificar pruebas no aplicables y registrar comprobaciones reales. Aplicar la definición de terminado de docs/19.

## T-CLA-11 — Recuperación de sesión incompleta

**Fase:** 1 · **Tipo:** IMPLEMENTATION · **Estado:** PENDING

**Requisitos:** RF-CLA-11

**Dependencias:** [T-CLA-04](07_aula.md), [T-CLA-09](07_aula.md), [T-OPS-03](12_operacion.md), [T-FND-03](00_fundacion.md), [T-FND-04](00_fundacion.md), [T-FND-05](00_fundacion.md)

**Objetivo:** Recuperar avance y señalar sesiones pendientes históricas sin autocierre.

**Lectura necesaria:** [06](../docs/06_asistencia_diaria_en_aula.md), [18](../docs/18_despliegue_costos_y_operacion.md).

**Pasos de implementación:**

1. Resolver el comportamiento: Recuperar avance y señalar sesiones pendientes históricas sin autocierre.
2. Implementar reglas y validaciones del caso: Tras pérdida de conexión se retoman registros comprometidos.
3. Implementar/verificar operaciones `runInternalJob`, con autorización por objeto y errores del contrato.
4. Ejecutar el escenario positivo y el negativo TC-CLA-11-P/N, más casos cruzados pertinentes.
5. Actualizar contratos/documentación si hubo ajuste autorizado y registrar evidencia reproducible.

**Aceptación positiva:** Tras pérdida de conexión se retoman registros comprometidos.

**Negativo/fallo obligatorio:** Job nocturno no marca ausencias por abandono o por no iniciar.

**Entregables:** Implementación/configuración del comportamiento y pruebas proporcionales; Migración/contrato actualizado cuando corresponda; evidencia de resultado.

**Evidencia y cierre:** registrar commit/archivos, comandos ejecutados, entorno, resultados, límites y próxima tarea elegible. No inventar pruebas realizadas ni aprobaciones. Si es diseño/documentación sin código, justificar pruebas no aplicables y registrar comprobaciones reales. Aplicar la definición de terminado de docs/19.

## T-CLA-12 — Reapertura administrativa

**Fase:** 1 · **Tipo:** IMPLEMENTATION · **Estado:** PENDING

**Requisitos:** RF-CLA-12

**Dependencias:** [T-CLA-09](07_aula.md), [T-OPS-03](12_operacion.md), [T-FND-03](00_fundacion.md), [T-FND-04](00_fundacion.md), [T-FND-05](00_fundacion.md)

**Objetivo:** Reabrir excepcionalmente con impacto, motivo, versiones y ciclos históricos.

**Lectura necesaria:** [06](../docs/06_asistencia_diaria_en_aula.md), [10](../docs/10_correcciones_justificaciones_y_discrepancias.md).

**Pasos de implementación:**

1. Previsualizar impacto y preservar correcciones individuales en ciclos.
2. Reabrir ausencias automáticas a PENDING y recalcular cobertura sin borrar historial.
3. Implementar/verificar operaciones `previewClassReopen`, `reopenClassSession`, con autorización por objeto y errores del contrato.
4. Ejecutar el escenario positivo y el negativo TC-CLA-12-P/N, más casos cruzados pertinentes.
5. Actualizar contratos/documentación si hubo ajuste autorizado y registrar evidencia reproducible.

**Aceptación positiva:** Ausencias automáticas vuelven a pendientes; correcciones aprobadas se conservan.

**Negativo/fallo obligatorio:** Docente/tutor ordinario no reabre ni borra evidencia del cierre.

**Entregables:** Implementación/configuración del comportamiento y pruebas proporcionales; Migración/contrato actualizado cuando corresponda; evidencia de resultado.

**Evidencia y cierre:** registrar commit/archivos, comandos ejecutados, entorno, resultados, límites y próxima tarea elegible. No inventar pruebas realizadas ni aprobaciones. Si es diseño/documentación sin código, justificar pruebas no aplicables y registrar comprobaciones reales. Aplicar la definición de terminado de docs/19.
