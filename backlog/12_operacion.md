# Backlog — 12 operacion

Estado inicial de todas las tareas: PENDING. El orden por dependencias del índice prevalece sobre el orden visual de este archivo. No ejecutar fase 2 por terminar fase 1.

## T-OPS-01 — Auditoría de negocio y seguridad

**Fase:** 1 · **Tipo:** IMPLEMENTATION · **Estado:** PENDING

**Requisitos:** RF-OPS-01

**Dependencias:** [T-IAM-01](01_identidad.md), [T-FND-03](00_fundacion.md), [T-FND-04](00_fundacion.md)

**Objetivo:** Eventos anexables con actor, objeto, instante, motivo y correlación saneada.

**Lectura necesaria:** [12](../docs/12_modelo_de_datos_y_transacciones.md), [14](../docs/14_seguridad_privacidad_y_continuidad.md).

**Pasos de implementación:**

1. Resolver el comportamiento: Eventos anexables con actor, objeto, instante, motivo y correlación saneada.
2. Implementar reglas y validaciones del caso: Cada corrección/revocación/exportación queda investigable.
3. Implementar/verificar operaciones `listAudit`, con autorización por objeto y errores del contrato.
4. Ejecutar el escenario positivo y el negativo TC-OPS-01-P/N, más casos cruzados pertinentes.
5. Actualizar contratos/documentación si hubo ajuste autorizado y registrar evidencia reproducible.

**Aceptación positiva:** Cada corrección/revocación/exportación queda investigable.

**Negativo/fallo obligatorio:** Cuenta de app no edita/borrra auditoría ni registra QR/JWT/fotos crudos.

**Entregables:** Implementación/configuración del comportamiento y pruebas proporcionales; Migración/contrato actualizado cuando corresponda; evidencia de resultado.

**Evidencia y cierre:** registrar commit/archivos, comandos ejecutados, entorno, resultados, límites y próxima tarea elegible. No inventar pruebas realizadas ni aprobaciones. Si es diseño/documentación sin código, justificar pruebas no aplicables y registrar comprobaciones reales. Aplicar la definición de terminado de docs/19.

## T-OPS-02 — Operaciones idempotentes inciertas

**Fase:** 1 · **Tipo:** IMPLEMENTATION · **Estado:** PENDING

**Requisitos:** RF-OPS-02

**Dependencias:** [T-OPS-01](12_operacion.md), [T-FND-03](00_fundacion.md), [T-FND-04](00_fundacion.md)

**Objetivo:** Reservar claves, guardar resultado mínimo y consultar por clave conocida del cliente.

**Lectura necesaria:** [12](../docs/12_modelo_de_datos_y_transacciones.md), [13](../docs/13_api_y_contratos.md).

**Pasos de implementación:**

1. Reservar clave por actor/operationId y comparar hash canónico del request.
2. Consultar por clave conocida antes del envío; recuperar commit con respuesta perdida.
3. Implementar/verificar operaciones `getOperation`, con autorización por objeto y errores del contrato.
4. Ejecutar el escenario positivo y el negativo TC-OPS-02-P/N, más casos cruzados pertinentes.
5. Actualizar contratos/documentación si hubo ajuste autorizado y registrar evidencia reproducible.

**Aceptación positiva:** Timeout después de commit recupera exactamente el recurso guardado.

**Negativo/fallo obligatorio:** Misma clave con otro cuerpo devuelve conflicto sin segunda escritura.

**Entregables:** Implementación/configuración del comportamiento y pruebas proporcionales; Migración/contrato actualizado cuando corresponda; evidencia de resultado.

**Evidencia y cierre:** registrar commit/archivos, comandos ejecutados, entorno, resultados, límites y próxima tarea elegible. No inventar pruebas realizadas ni aprobaciones. Si es diseño/documentación sin código, justificar pruebas no aplicables y registrar comprobaciones reales. Aplicar la definición de terminado de docs/19.

## T-OPS-03 — Outbox y consumidores internos

**Fase:** 1 · **Tipo:** IMPLEMENTATION · **Estado:** PENDING

**Requisitos:** RF-OPS-03

**Dependencias:** [T-OPS-02](12_operacion.md), [T-FND-03](00_fundacion.md), [T-FND-04](00_fundacion.md)

**Objetivo:** Publicar evento con commit; procesar con leases, fencing y deduplicación.

**Lectura necesaria:** [12](../docs/12_modelo_de_datos_y_transacciones.md), [17](../docs/17_eventos_y_preparacion_fase2.md).

**Pasos de implementación:**

1. Claim atómico con lease y fencingToken, confirmación condicional del propietario.
2. Deduplicar por evento/consumidor; simular caída entre aplicación y confirmación.
3. Aplicar este requisito en sus componentes y procesos; no inventar un endpoint solo para cubrir la tarea.
4. Ejecutar el escenario positivo y el negativo TC-OPS-03-P/N, más casos cruzados pertinentes.
5. Actualizar contratos/documentación si hubo ajuste autorizado y registrar evidencia reproducible.

**Aceptación positiva:** Repetir consumidor actualiza una vez la proyección/incidencia.

**Negativo/fallo obligatorio:** Worker con lease vencido no confirma encima de nuevo propietario.

**Entregables:** Implementación/configuración del comportamiento y pruebas proporcionales; Migración/contrato actualizado cuando corresponda; evidencia de resultado.

**Evidencia y cierre:** registrar commit/archivos, comandos ejecutados, entorno, resultados, límites y próxima tarea elegible. No inventar pruebas realizadas ni aprobaciones. Si es diseño/documentación sin código, justificar pruebas no aplicables y registrar comprobaciones reales. Aplicar la definición de terminado de docs/19.

## T-OPS-04 — Separación de notificaciones futuras

**Fase:** 1 · **Tipo:** IMPLEMENTATION · **Estado:** PENDING

**Requisitos:** RF-OPS-04

**Dependencias:** [T-OPS-03](12_operacion.md), [T-FND-03](00_fundacion.md), [T-FND-04](00_fundacion.md), [T-FND-05](00_fundacion.md)

**Objetivo:** Mantener eventos/puertos y ausencia de canales de asistencia en fase 1.

**Lectura necesaria:** [01](../docs/01_vision_alcance_y_decisiones.md), [17](../docs/17_eventos_y_preparacion_fase2.md).

**Pasos de implementación:**

1. Resolver el comportamiento: Mantener eventos/puertos y ausencia de canales de asistencia en fase 1.
2. Implementar reglas y validaciones del caso: Guardado/historial funciona sin proveedor push/WhatsApp/SMS.
3. Aplicar este requisito en sus componentes y procesos; no inventar un endpoint solo para cubrir la tarea.
4. Ejecutar el escenario positivo y el negativo TC-OPS-04-P/N, más casos cruzados pertinentes.
5. Actualizar contratos/documentación si hubo ajuste autorizado y registrar evidencia reproducible.

**Aceptación positiva:** Guardado/historial funciona sin proveedor push/WhatsApp/SMS.

**Negativo/fallo obligatorio:** Prueba de fase1 no hace llamadas de envío de asistencia, incluso al cerrar aula.

**Entregables:** Implementación/configuración del comportamiento y pruebas proporcionales; Migración/contrato actualizado cuando corresponda; evidencia de resultado.

**Evidencia y cierre:** registrar commit/archivos, comandos ejecutados, entorno, resultados, límites y próxima tarea elegible. No inventar pruebas realizadas ni aprobaciones. Si es diseño/documentación sin código, justificar pruebas no aplicables y registrar comprobaciones reales. Aplicar la definición de terminado de docs/19.

## T-OPS-05 — Panel y control de jobs

**Fase:** 1 · **Tipo:** IMPLEMENTATION · **Estado:** PENDING

**Requisitos:** RF-OPS-05

**Dependencias:** [T-OPS-03](12_operacion.md), [T-STU-05](03_estudiantes.md), [T-REP-04](11_reportes.md), [T-FND-03](00_fundacion.md), [T-FND-04](00_fundacion.md), [T-FND-05](00_fundacion.md)

**Objetivo:** Administrar jobs, errores, reintentos con motivo y estado real.

**Lectura necesaria:** [18](../docs/18_despliegue_costos_y_operacion.md).

**Pasos de implementación:**

1. Resolver el comportamiento: Administrar jobs, errores, reintentos con motivo y estado real.
2. Implementar reglas y validaciones del caso: Reanudar importación/exportación/cierre no duplica efecto.
3. Implementar/verificar operaciones `listJobs`, `retryJob`, `runInternalJob`, con autorización por objeto y errores del contrato.
4. Ejecutar el escenario positivo y el negativo TC-OPS-05-P/N, más casos cruzados pertinentes.
5. Actualizar contratos/documentación si hubo ajuste autorizado y registrar evidencia reproducible.

**Aceptación positiva:** Reanudar importación/exportación/cierre no duplica efecto.

**Negativo/fallo obligatorio:** Usuario no administrativo no invoca scheduler interno.

**Entregables:** Implementación/configuración del comportamiento y pruebas proporcionales; Migración/contrato actualizado cuando corresponda; evidencia de resultado.

**Evidencia y cierre:** registrar commit/archivos, comandos ejecutados, entorno, resultados, límites y próxima tarea elegible. No inventar pruebas realizadas ni aprobaciones. Si es diseño/documentación sin código, justificar pruebas no aplicables y registrar comprobaciones reales. Aplicar la definición de terminado de docs/19.

## T-OPS-06 — Privacidad y retención

**Fase:** 1 · **Tipo:** IMPLEMENTATION · **Estado:** PENDING

**Requisitos:** RF-OPS-06

**Dependencias:** [T-FAM-01](04_familias.md), [T-OPS-01](12_operacion.md), [T-OPS-03](12_operacion.md), [T-FND-03](00_fundacion.md), [T-FND-04](00_fundacion.md), [T-FND-05](00_fundacion.md)

**Objetivo:** Solicitudes verificadas, política por categoría, dry-run y ejecución autorizada.

**Lectura necesaria:** [14](../docs/14_seguridad_privacidad_y_continuidad.md).

**Pasos de implementación:**

1. Resolver el comportamiento: Solicitudes verificadas, política por categoría, dry-run y ejecución autorizada.
2. Implementar reglas y validaciones del caso: Simulación informa filas/objetos afectados sin borrarlos.
3. Implementar/verificar operaciones `createPrivacyRequest`, `decidePrivacyRequest`, `previewRetention`, `executeRetention`, `listPrivacyRequests`, `listRetentionPolicies`, `createRetentionPolicy`, con autorización por objeto y errores del contrato.
4. Ejecutar el escenario positivo y el negativo TC-OPS-06-P/N, más casos cruzados pertinentes.
5. Actualizar contratos/documentación si hubo ajuste autorizado y registrar evidencia reproducible.

**Aceptación positiva:** Simulación informa filas/objetos afectados sin borrarlos.

**Negativo/fallo obligatorio:** Apoderado no ejecuta purga directa ni elimina datos ajenos.

**Entregables:** Implementación/configuración del comportamiento y pruebas proporcionales; Migración/contrato actualizado cuando corresponda; evidencia de resultado.

**Evidencia y cierre:** registrar commit/archivos, comandos ejecutados, entorno, resultados, límites y próxima tarea elegible. No inventar pruebas realizadas ni aprobaciones. Si es diseño/documentación sin código, justificar pruebas no aplicables y registrar comprobaciones reales. Aplicar la definición de terminado de docs/19.

## T-OPS-07 — Respaldo completo

**Fase:** 1 · **Tipo:** IMPLEMENTATION · **Estado:** PENDING

**Requisitos:** RF-OPS-07

**Dependencias:** [T-OPS-05](12_operacion.md), [T-OPS-03](12_operacion.md), [T-FND-03](00_fundacion.md), [T-FND-04](00_fundacion.md), [T-FND-05](00_fundacion.md)

**Objetivo:** Respaldar DB/objetos/config necesaria, cifrar, verificar y separar destino.

**Lectura necesaria:** [18](../docs/18_despliegue_costos_y_operacion.md).

**Pasos de implementación:**

1. Resolver el comportamiento: Respaldar DB/objetos/config necesaria, cifrar, verificar y separar destino.
2. Implementar reglas y validaciones del caso: Manifest y checksum cubren fotos, carnets y relaciones.
3. Aplicar este requisito en sus componentes y procesos; no inventar un endpoint solo para cubrir la tarea.
4. Ejecutar el escenario positivo y el negativo TC-OPS-07-P/N, más casos cruzados pertinentes.
5. Actualizar contratos/documentación si hubo ajuste autorizado y registrar evidencia reproducible.

**Aceptación positiva:** Manifest y checksum cubren fotos, carnets y relaciones.

**Negativo/fallo obligatorio:** Dump SQL sin objetos no se declara copia completa.

**Entregables:** Implementación/configuración del comportamiento y pruebas proporcionales; Migración/contrato actualizado cuando corresponda; evidencia de resultado.

**Evidencia y cierre:** registrar commit/archivos, comandos ejecutados, entorno, resultados, límites y próxima tarea elegible. No inventar pruebas realizadas ni aprobaciones. Si es diseño/documentación sin código, justificar pruebas no aplicables y registrar comprobaciones reales. Aplicar la definición de terminado de docs/19.

## T-OPS-08 — Restauración y reconciliación

**Fase:** 1 · **Tipo:** IMPLEMENTATION · **Estado:** PENDING

**Requisitos:** RF-OPS-08

**Dependencias:** [T-OPS-07](12_operacion.md), [T-OPS-03](12_operacion.md), [T-FND-03](00_fundacion.md), [T-FND-04](00_fundacion.md), [T-FND-05](00_fundacion.md)

**Objetivo:** Restaurar aislado, verificar integridad y definir punto recuperado con envíos deshabilitados.

**Lectura necesaria:** [18](../docs/18_despliegue_costos_y_operacion.md), [19](../docs/19_pruebas_calidad_y_aceptacion.md).

**Pasos de implementación:**

1. Restaurar DB y objetos en entorno aislado con envíos deshabilitados.
2. Verificar hashes, vínculos, ambas asistencias, sesiones/cierres y punto recuperado.
3. Aplicar este requisito en sus componentes y procesos; no inventar un endpoint solo para cubrir la tarea.
4. Ejecutar el escenario positivo y el negativo TC-OPS-08-P/N, más casos cruzados pertinentes.
5. Actualizar contratos/documentación si hubo ajuste autorizado y registrar evidencia reproducible.

**Aceptación positiva:** Ensayo recupera ambos controles, vínculos y artefactos.

**Negativo/fallo obligatorio:** Replay tras restore no despacha historial de asistencia ni invitaciones antiguas.

**Entregables:** Implementación/configuración del comportamiento y pruebas proporcionales; Migración/contrato actualizado cuando corresponda; evidencia de resultado.

**Evidencia y cierre:** registrar commit/archivos, comandos ejecutados, entorno, resultados, límites y próxima tarea elegible. No inventar pruebas realizadas ni aprobaciones. Si es diseño/documentación sin código, justificar pruebas no aplicables y registrar comprobaciones reales. Aplicar la definición de terminado de docs/19.

## T-OPS-09 — Monitoreo y contingencia

**Fase:** 1 · **Tipo:** IMPLEMENTATION · **Estado:** PENDING

**Requisitos:** RF-OPS-09

**Dependencias:** [T-OPS-05](12_operacion.md), [T-CLA-11](07_aula.md), [T-OPS-03](12_operacion.md), [T-FND-03](00_fundacion.md), [T-FND-04](00_fundacion.md), [T-FND-05](00_fundacion.md)

**Objetivo:** Medir latencia, errores, pendientes, cuota y backups; protocolo institucional.

**Lectura necesaria:** [18](../docs/18_despliegue_costos_y_operacion.md).

**Pasos de implementación:**

1. Resolver el comportamiento: Medir latencia, errores, pendientes, cuota y backups; protocolo institucional.
2. Implementar reglas y validaciones del caso: Incidente distingue puerta/aula y mantiene resultados desconocidos visibles.
3. Implementar/verificar operaciones `createIncident`, `resolveIncident`, `liveness`, `readiness`, con autorización por objeto y errores del contrato.
4. Ejecutar el escenario positivo y el negativo TC-OPS-09-P/N, más casos cruzados pertinentes.
5. Actualizar contratos/documentación si hubo ajuste autorizado y registrar evidencia reproducible.

**Aceptación positiva:** Incidente distingue puerta/aula y mantiene resultados desconocidos visibles.

**Negativo/fallo obligatorio:** Caída técnica no produce éxito local ni faltas automáticas.

**Entregables:** Implementación/configuración del comportamiento y pruebas proporcionales; Migración/contrato actualizado cuando corresponda; evidencia de resultado.

**Evidencia y cierre:** registrar commit/archivos, comandos ejecutados, entorno, resultados, límites y próxima tarea elegible. No inventar pruebas realizadas ni aprobaciones. Si es diseño/documentación sin código, justificar pruebas no aplicables y registrar comprobaciones reales. Aplicar la definición de terminado de docs/19.

## T-OPS-10 — Despliegue reproducible

**Fase:** 1 · **Tipo:** IMPLEMENTATION · **Estado:** PENDING

**Requisitos:** RF-OPS-10

**Dependencias:** [T-OPS-08](12_operacion.md), [T-OPS-09](12_operacion.md), [T-OPS-03](12_operacion.md), [T-FND-03](00_fundacion.md), [T-FND-04](00_fundacion.md), [T-FND-05](00_fundacion.md)

**Objetivo:** Entornos aislados, CI, migraciones, rollback compatible y secretos externos.

**Lectura necesaria:** [18](../docs/18_despliegue_costos_y_operacion.md).

**Pasos de implementación:**

1. Resolver el comportamiento: Entornos aislados, CI, migraciones, rollback compatible y secretos externos.
2. Implementar reglas y validaciones del caso: Desde repositorio limpio se prepara entorno sintético documentado.
3. Aplicar este requisito en sus componentes y procesos; no inventar un endpoint solo para cubrir la tarea.
4. Ejecutar el escenario positivo y el negativo TC-OPS-10-P/N, más casos cruzados pertinentes.
5. Actualizar contratos/documentación si hubo ajuste autorizado y registrar evidencia reproducible.

**Aceptación positiva:** Desde repositorio limpio se prepara entorno sintético documentado.

**Negativo/fallo obligatorio:** No desplegar migración destructiva sin respaldo/reconciliación ni habilitar gastos.

**Entregables:** Implementación/configuración del comportamiento y pruebas proporcionales; Migración/contrato actualizado cuando corresponda; evidencia de resultado.

**Evidencia y cierre:** registrar commit/archivos, comandos ejecutados, entorno, resultados, límites y próxima tarea elegible. No inventar pruebas realizadas ni aprobaciones. Si es diseño/documentación sin código, justificar pruebas no aplicables y registrar comprobaciones reales. Aplicar la definición de terminado de docs/19.

## T-OPS-11 — Manuales, capacitación y transferencia

**Fase:** 1 · **Tipo:** IMPLEMENTATION · **Estado:** PENDING

**Requisitos:** RF-OPS-11

**Dependencias:** [T-OPS-10](12_operacion.md), [T-POR-04](10_portal.md), [T-OPS-03](12_operacion.md), [T-FND-03](00_fundacion.md), [T-FND-04](00_fundacion.md), [T-FND-05](00_fundacion.md)

**Objetivo:** Entregar guías por rol, runbooks y propiedad institucional acordada.

**Lectura necesaria:** [18](../docs/18_despliegue_costos_y_operacion.md), [19](../docs/19_pruebas_calidad_y_aceptacion.md).

**Pasos de implementación:**

1. Resolver el comportamiento: Entregar guías por rol, runbooks y propiedad institucional acordada.
2. Implementar reglas y validaciones del caso: Operadores/tutores/familias completan recorridos del piloto.
3. Aplicar este requisito en sus componentes y procesos; no inventar un endpoint solo para cubrir la tarea.
4. Ejecutar el escenario positivo y el negativo TC-OPS-11-P/N, más casos cruzados pertinentes.
5. Actualizar contratos/documentación si hubo ajuste autorizado y registrar evidencia reproducible.

**Aceptación positiva:** Operadores/tutores/familias completan recorridos del piloto.

**Negativo/fallo obligatorio:** No declarar entrega si faltan responsable de soporte y recuperación probada.

**Entregables:** Implementación/configuración del comportamiento y pruebas proporcionales; Migración/contrato actualizado cuando corresponda; evidencia de resultado.

**Evidencia y cierre:** registrar commit/archivos, comandos ejecutados, entorno, resultados, límites y próxima tarea elegible. No inventar pruebas realizadas ni aprobaciones. Si es diseño/documentación sin código, justificar pruebas no aplicables y registrar comprobaciones reales. Aplicar la definición de terminado de docs/19.
