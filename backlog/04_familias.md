# Backlog — 04 familias

Estado inicial de todas las tareas: PENDING. El orden por dependencias del índice prevalece sobre el orden visual de este archivo. No ejecutar fase 2 por terminar fase 1.

## T-FAM-01 — Vínculos verificados

**Fase:** 1 · **Tipo:** IMPLEMENTATION · **Estado:** PENDING

**Requisitos:** RF-FAM-01

**Dependencias:** [T-STU-01](03_estudiantes.md), [T-IAM-02](01_identidad.md), [T-OPS-03](12_operacion.md), [T-FND-03](00_fundacion.md), [T-FND-04](00_fundacion.md), [T-FND-05](00_fundacion.md)

**Objetivo:** ADMIN verifica apoderado/estudiante con alcance histórico y vigencia.

**Lectura necesaria:** [03](../docs/03_actores_roles_y_permisos.md), [09](../docs/09_datos_maestros_importacion_y_carnets.md), [14](../docs/14_seguridad_privacidad_y_continuidad.md).

**Pasos de implementación:**

1. Resolver el comportamiento: ADMIN verifica apoderado/estudiante con alcance histórico y vigencia.
2. Implementar reglas y validaciones del caso: Un apoderado consulta varios hijos y un alumno tiene varios vínculos válidos.
3. Implementar/verificar operaciones `listGuardians`, `createGuardian`, `createGuardianLink`, `revokeGuardianLink`, `updateGuardian`, `listGuardianLinks`, con autorización por objeto y errores del contrato.
4. Ejecutar el escenario positivo y el negativo TC-FAM-01-P/N, más casos cruzados pertinentes.
5. Actualizar contratos/documentación si hubo ajuste autorizado y registrar evidencia reproducible.

**Aceptación positiva:** Un apoderado consulta varios hijos y un alumno tiene varios vínculos válidos.

**Negativo/fallo obligatorio:** Saber nombre/DNI/código no crea vínculo ni acceso.

**Entregables:** Implementación/configuración del comportamiento y pruebas proporcionales; Migración/contrato actualizado cuando corresponda; evidencia de resultado.

**Evidencia y cierre:** registrar commit/archivos, comandos ejecutados, entorno, resultados, límites y próxima tarea elegible. No inventar pruebas realizadas ni aprobaciones. Si es diseño/documentación sin código, justificar pruebas no aplicables y registrar comprobaciones reales. Aplicar la definición de terminado de docs/19.

## T-FAM-02 — Contactos y recuperación familiar

**Fase:** 1 · **Tipo:** IMPLEMENTATION · **Estado:** PENDING

**Requisitos:** RF-FAM-02

**Dependencias:** [T-FAM-01](04_familias.md), [T-OPS-03](12_operacion.md), [T-FND-03](00_fundacion.md), [T-FND-04](00_fundacion.md), [T-FND-05](00_fundacion.md)

**Objetivo:** Modificar contacto propio con verificación y asistencia institucional auditada.

**Lectura necesaria:** [03](../docs/03_actores_roles_y_permisos.md), [09](../docs/09_datos_maestros_importacion_y_carnets.md).

**Pasos de implementación:**

1. Resolver el comportamiento: Modificar contacto propio con verificación y asistencia institucional auditada.
2. Implementar reglas y validaciones del caso: Nuevo contacto se usa después de verificación.
3. Implementar/verificar operaciones `changeFamilyContact`, `verifyFamilyContact`, con autorización por objeto y errores del contrato.
4. Ejecutar el escenario positivo y el negativo TC-FAM-02-P/N, más casos cruzados pertinentes.
5. Actualizar contratos/documentación si hubo ajuste autorizado y registrar evidencia reproducible.

**Aceptación positiva:** Nuevo contacto se usa después de verificación.

**Negativo/fallo obligatorio:** Cambiar contacto no modifica vínculo, rol ni permisos de otros usuarios.

**Entregables:** Implementación/configuración del comportamiento y pruebas proporcionales; Migración/contrato actualizado cuando corresponda; evidencia de resultado.

**Evidencia y cierre:** registrar commit/archivos, comandos ejecutados, entorno, resultados, límites y próxima tarea elegible. No inventar pruebas realizadas ni aprobaciones. Si es diseño/documentación sin código, justificar pruebas no aplicables y registrar comprobaciones reales. Aplicar la definición de terminado de docs/19.
