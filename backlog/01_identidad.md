# Backlog — 01 identidad

Estado inicial de todas las tareas: PENDING. El orden por dependencias del índice prevalece sobre el orden visual de este archivo. No ejecutar fase 2 por terminar fase 1.

## T-IAM-01 — Autenticación y sesión individual

**Fase:** 1 · **Tipo:** IMPLEMENTATION · **Estado:** PENDING

**Requisitos:** RF-IAM-01

**Dependencias:** [T-FND-03](00_fundacion.md), [T-FND-04](00_fundacion.md)

**Objetivo:** Acceso con proveedor de identidad verificado, sesión segura y cuenta activa.

**Lectura necesaria:** [03](../docs/03_actores_roles_y_permisos.md), [14](../docs/14_seguridad_privacidad_y_continuidad.md).

**Pasos de implementación:**

1. Mapear sujeto externo a cuenta interna; validar sesión real y epoch.
2. Definir cookies, CSRF y expiración; probar logout y cuenta suspendida.
3. Implementar/verificar operaciones `login`, `logout`, `getMe`, con autorización por objeto y errores del contrato.
4. Ejecutar el escenario positivo y el negativo TC-IAM-01-P/N, más casos cruzados pertinentes.
5. Actualizar contratos/documentación si hubo ajuste autorizado y registrar evidencia reproducible.

**Aceptación positiva:** Usuario válido accede a su contexto; logout revoca acceso posterior.

**Negativo/fallo obligatorio:** Credencial inválida/cuenta desactivada no obtiene fichas ni resultados.

**Entregables:** Implementación/configuración del comportamiento y pruebas proporcionales; Migración/contrato actualizado cuando corresponda; evidencia de resultado.

**Evidencia y cierre:** registrar commit/archivos, comandos ejecutados, entorno, resultados, límites y próxima tarea elegible. No inventar pruebas realizadas ni aprobaciones. Si es diseño/documentación sin código, justificar pruebas no aplicables y registrar comprobaciones reales. Aplicar la definición de terminado de docs/19.

## T-IAM-02 — Invitación y recuperación

**Fase:** 1 · **Tipo:** IMPLEMENTATION · **Estado:** PENDING

**Requisitos:** RF-IAM-02

**Dependencias:** [T-IAM-01](01_identidad.md), [T-OPS-03](12_operacion.md), [T-FND-03](00_fundacion.md), [T-FND-04](00_fundacion.md), [T-FND-05](00_fundacion.md)

**Objetivo:** Invitación de un uso, contacto verificado y recuperación institucional; correo de acceso separado de asistencia.

**Lectura necesaria:** [03](../docs/03_actores_roles_y_permisos.md), [09](../docs/09_datos_maestros_importacion_y_carnets.md), [14](../docs/14_seguridad_privacidad_y_continuidad.md).

**Pasos de implementación:**

1. Resolver el comportamiento: Invitación de un uso, contacto verificado y recuperación institucional; correo de acceso separado de asistencia.
2. Implementar reglas y validaciones del caso: Invitación vigente vincula cuenta prevista y queda consumida.
3. Implementar/verificar operaciones `invite`, `acceptInvite`, `requestRecovery`, `completeRecovery`, con autorización por objeto y errores del contrato.
4. Ejecutar el escenario positivo y el negativo TC-IAM-02-P/N, más casos cruzados pertinentes.
5. Actualizar contratos/documentación si hubo ajuste autorizado y registrar evidencia reproducible.

**Aceptación positiva:** Invitación vigente vincula cuenta prevista y queda consumida.

**Negativo/fallo obligatorio:** Reutilizar token o recuperar cuenta mediante código de alumno no concede acceso.

**Entregables:** Implementación/configuración del comportamiento y pruebas proporcionales; Migración/contrato actualizado cuando corresponda; evidencia de resultado.

**Evidencia y cierre:** registrar commit/archivos, comandos ejecutados, entorno, resultados, límites y próxima tarea elegible. No inventar pruebas realizadas ni aprobaciones. Si es diseño/documentación sin código, justificar pruebas no aplicables y registrar comprobaciones reales. Aplicar la definición de terminado de docs/19.

## T-IAM-03 — Roles, grants y revocación

**Fase:** 1 · **Tipo:** IMPLEMENTATION · **Estado:** PENDING

**Requisitos:** RF-IAM-03

**Dependencias:** [T-IAM-01](01_identidad.md), [T-OPS-03](12_operacion.md), [T-FND-03](00_fundacion.md), [T-FND-04](00_fundacion.md), [T-FND-05](00_fundacion.md)

**Objetivo:** Asignar cuatro roles y ámbitos vigentes desde ADMIN, con auditoría.

**Lectura necesaria:** [03](../docs/03_actores_roles_y_permisos.md), [14](../docs/14_seguridad_privacidad_y_continuidad.md).

**Pasos de implementación:**

1. Resolver permiso efectivo por rol, objeto, vigencia y contexto.
2. Revocar grants sin depender exclusivamente de claims de larga duración.
3. Implementar/verificar operaciones `listAccounts`, `updateAccount`, `grantScope`, `revokeScope`, con autorización por objeto y errores del contrato.
4. Ejecutar el escenario positivo y el negativo TC-IAM-03-P/N, más casos cruzados pertinentes.
5. Actualizar contratos/documentación si hubo ajuste autorizado y registrar evidencia reproducible.

**Aceptación positiva:** Docente autorizado opera solo su sección en la vigencia.

**Negativo/fallo obligatorio:** Grant vencido o rol alterado en cliente no autoriza confirmar.

**Entregables:** Implementación/configuración del comportamiento y pruebas proporcionales; Migración/contrato actualizado cuando corresponda; evidencia de resultado.

**Evidencia y cierre:** registrar commit/archivos, comandos ejecutados, entorno, resultados, límites y próxima tarea elegible. No inventar pruebas realizadas ni aprobaciones. Si es diseño/documentación sin código, justificar pruebas no aplicables y registrar comprobaciones reales. Aplicar la definición de terminado de docs/19.

## T-IAM-04 — MFA y recuperación privilegiada

**Fase:** 1 · **Tipo:** IMPLEMENTATION · **Estado:** PENDING

**Requisitos:** RF-IAM-04

**Dependencias:** [T-IAM-01](01_identidad.md), [T-IAM-02](01_identidad.md), [T-OPS-03](12_operacion.md), [T-FND-03](00_fundacion.md), [T-FND-04](00_fundacion.md), [T-FND-05](00_fundacion.md)

**Objetivo:** MFA ADMIN y autenticación reforzada para acciones sensibles según política técnica.

**Lectura necesaria:** [03](../docs/03_actores_roles_y_permisos.md), [14](../docs/14_seguridad_privacidad_y_continuidad.md).

**Pasos de implementación:**

1. Resolver el comportamiento: MFA ADMIN y autenticación reforzada para acciones sensibles según política técnica.
2. Implementar reglas y validaciones del caso: Acción administrativa exige nivel autenticado requerido.
3. Implementar/verificar operaciones `setupMfa`, `verifyMfa`, con autorización por objeto y errores del contrato.
4. Ejecutar el escenario positivo y el negativo TC-IAM-04-P/N, más casos cruzados pertinentes.
5. Actualizar contratos/documentación si hubo ajuste autorizado y registrar evidencia reproducible.

**Aceptación positiva:** Acción administrativa exige nivel autenticado requerido.

**Negativo/fallo obligatorio:** Sesión sin MFA no modifica roles; recuperación no elimina controles por autoservicio inseguro.

**Entregables:** Implementación/configuración del comportamiento y pruebas proporcionales; Migración/contrato actualizado cuando corresponda; evidencia de resultado.

**Evidencia y cierre:** registrar commit/archivos, comandos ejecutados, entorno, resultados, límites y próxima tarea elegible. No inventar pruebas realizadas ni aprobaciones. Si es diseño/documentación sin código, justificar pruebas no aplicables y registrar comprobaciones reales. Aplicar la definición de terminado de docs/19.
