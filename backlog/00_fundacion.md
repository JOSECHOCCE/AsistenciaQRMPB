# Backlog — 00 fundacion

Estado inicial de todas las tareas: PENDING. El orden por dependencias del índice prevalece sobre el orden visual de este archivo. No ejecutar fase 2 por terminar fase 1.

## T-FND-01 — Auditar baseline v3 y registrar decisiones

**Fase:** 1 · **Tipo:** FOUNDATION · **Estado:** PENDING

**Requisitos:** Fundación o gate transversal; ver alcance de la tarea.

**Dependencias:** Ninguna.

**Objetivo:** Auditar baseline v3 y registrar decisiones

**Lectura necesaria:** [01](../docs/01_vision_alcance_y_decisiones.md), [11](../docs/11_arquitectura_c4.md), [19](../docs/19_pruebas_calidad_y_aceptacion.md), [20](../docs/20_decisiones_pendientes_y_riesgos.md).

**Pasos de implementación:**

1. Leer DEC, DT y DP; comparar cualquier código existente con esta v3.
2. Registrar contradicciones reales y decisiones de alcance sin importar el estado anterior del ZIP.
3. Confirmar que fase 1 no depende de tareas ni proveedores de fase 2.

**Aceptación positiva:** Inventario y baseline de trabajo trazables, sin afirmaciones de implementación.

**Negativo/fallo obligatorio:** No usar archivos v2 como normas concurrentes ni marcar realizado lo no comprobado.

**Entregables:** Evidencia y configuración reproducible; ADR si aplica.

**Evidencia y cierre:** registrar commit/archivos, comandos ejecutados, entorno, resultados, límites y próxima tarea elegible. No inventar pruebas realizadas ni aprobaciones. Si es diseño/documentación sin código, justificar pruebas no aplicables y registrar comprobaciones reales. Aplicar la definición de terminado de docs/19.

## T-FND-02 — Preparar repositorio y entorno reproducible

**Fase:** 1 · **Tipo:** FOUNDATION · **Estado:** PENDING

**Requisitos:** Fundación o gate transversal; ver alcance de la tarea.

**Dependencias:** [T-FND-01](00_fundacion.md)

**Objetivo:** Preparar repositorio y entorno reproducible

**Lectura necesaria:** [01](../docs/01_vision_alcance_y_decisiones.md), [11](../docs/11_arquitectura_c4.md), [19](../docs/19_pruebas_calidad_y_aceptacion.md), [20](../docs/20_decisiones_pendientes_y_riesgos.md).

**Pasos de implementación:**

1. Elegir versiones soportadas de Node, TypeScript, Next y herramientas; fijar lockfile y ADR.
2. Crear estructura modular, scripts de calidad y configuración sin secretos.
3. Documentar arranque desde clon limpio con datos sintéticos.

**Aceptación positiva:** Entorno inicia de forma reproducible y CI básico comprueba tipos/lint.

**Negativo/fallo obligatorio:** Sin variables privadas comprometidas ni dependencia de configuración manual desconocida.

**Entregables:** Evidencia y configuración reproducible; ADR si aplica.

**Evidencia y cierre:** registrar commit/archivos, comandos ejecutados, entorno, resultados, límites y próxima tarea elegible. No inventar pruebas realizadas ni aprobaciones. Si es diseño/documentación sin código, justificar pruebas no aplicables y registrar comprobaciones reales. Aplicar la definición de terminado de docs/19.

## T-FND-03 — Establecer base PostgreSQL y migraciones

**Fase:** 1 · **Tipo:** FOUNDATION · **Estado:** PENDING

**Requisitos:** Fundación o gate transversal; ver alcance de la tarea.

**Dependencias:** [T-FND-02](00_fundacion.md)

**Objetivo:** Establecer base PostgreSQL y migraciones

**Lectura necesaria:** [01](../docs/01_vision_alcance_y_decisiones.md), [11](../docs/11_arquitectura_c4.md), [19](../docs/19_pruebas_calidad_y_aceptacion.md), [20](../docs/20_decisiones_pendientes_y_riesgos.md).

**Pasos de implementación:**

1. Preparar PostgreSQL real local/CI; definir roles SQL mínimos y esquema privado.
2. Implementar migraciones de escuela/cuentas necesarias para fundación y mecanismo de versiones.
3. Probar rollback operacional, aislamiento y grants antes de usar datos de negocio.

**Aceptación positiva:** DB reproducible y credenciales diferenciadas de app/migración.

**Negativo/fallo obligatorio:** Anon/authenticated no acceden directamente a tablas privadas; app no es superusuario.

**Entregables:** Evidencia y configuración reproducible; ADR si aplica.

**Evidencia y cierre:** registrar commit/archivos, comandos ejecutados, entorno, resultados, límites y próxima tarea elegible. No inventar pruebas realizadas ni aprobaciones. Si es diseño/documentación sin código, justificar pruebas no aplicables y registrar comprobaciones reales. Aplicar la definición de terminado de docs/19.

## T-FND-04 — Validar contratos y adaptadores base

**Fase:** 1 · **Tipo:** FOUNDATION · **Estado:** PENDING

**Requisitos:** Fundación o gate transversal; ver alcance de la tarea.

**Dependencias:** [T-FND-02](00_fundacion.md)

**Objetivo:** Validar contratos y adaptadores base

**Lectura necesaria:** [01](../docs/01_vision_alcance_y_decisiones.md), [11](../docs/11_arquitectura_c4.md), [19](../docs/19_pruebas_calidad_y_aceptacion.md), [20](../docs/20_decisiones_pendientes_y_riesgos.md).

**Pasos de implementación:**

1. Validar OpenAPI y esquema de eventos con herramientas disponibles, conservar informe.
2. Crear validación de DTO, errores, correlationId y contratos de puertos.
3. Diseñar unidad de trabajo sin llamadas externas dentro del commit.

**Aceptación positiva:** Los contratos generan/validan tipos y tienen errores seguros.

**Negativo/fallo obligatorio:** Payload inesperado o versión de evento no admitida se rechaza.

**Entregables:** Evidencia y configuración reproducible; ADR si aplica.

**Evidencia y cierre:** registrar commit/archivos, comandos ejecutados, entorno, resultados, límites y próxima tarea elegible. No inventar pruebas realizadas ni aprobaciones. Si es diseño/documentación sin código, justificar pruebas no aplicables y registrar comprobaciones reales. Aplicar la definición de terminado de docs/19.

## T-FND-05 — Crear fixtures y reloj controlado de pruebas

**Fase:** 1 · **Tipo:** FOUNDATION · **Estado:** PENDING

**Requisitos:** Fundación o gate transversal; ver alcance de la tarea.

**Dependencias:** [T-FND-03](00_fundacion.md)

**Objetivo:** Crear fixtures y reloj controlado de pruebas

**Lectura necesaria:** [01](../docs/01_vision_alcance_y_decisiones.md), [11](../docs/11_arquitectura_c4.md), [19](../docs/19_pruebas_calidad_y_aceptacion.md), [20](../docs/20_decisiones_pendientes_y_riesgos.md).

**Pasos de implementación:**

1. Preparar datasets sintéticos de 800 alumnos, 40 secciones y ambos turnos; cargarlos progresivamente cuando existan sus migraciones de dominio.
2. Añadir hermanos, cambios históricos, revocados y resultados de referencia como fixtures; usar exentos solo para compatibilidad histórica mientras se decide su tratamiento (DEC-16). No exigir tablas aún pendientes para completar esta fundación.
3. Crear reloj de prueba para límites temporales sin confiar en hora del cliente.

**Aceptación positiva:** Fixtures reproducibles y escenarios temporales exactos.

**Negativo/fallo obligatorio:** Ningún dato se deriva de padrones reales de menores.

**Entregables:** Evidencia y configuración reproducible; ADR si aplica.

**Evidencia y cierre:** registrar commit/archivos, comandos ejecutados, entorno, resultados, límites y próxima tarea elegible. No inventar pruebas realizadas ni aprobaciones. Si es diseño/documentación sin código, justificar pruebas no aplicables y registrar comprobaciones reales. Aplicar la definición de terminado de docs/19.

## T-FND-06 — Verificar MCP Stitch y preparar evidencia

**Antecedente histórico:** esta tarea documentó el acceso a Stitch al preparar el entorno. Su evidencia y sus IDs se conservan; desde la instrucción del propietario del 2026-10-16, ese procedimiento no es requisito vigente ni bloquea frontend. El flujo actual es generación directa con Codex desde la landing aprobada y revisión humana explícita (docs/15).

**Fase:** 1 · **Tipo:** FOUNDATION · **Estado:** PENDING

**Requisitos:** Fundación o gate transversal; ver alcance de la tarea.

**Dependencias:** [T-FND-01](00_fundacion.md)

**Objetivo:** Verificar MCP Stitch y preparar evidencia

**Lectura necesaria:** [01](../docs/01_vision_alcance_y_decisiones.md), [11](../docs/11_arquitectura_c4.md), [19](../docs/19_pruebas_calidad_y_aceptacion.md), [20](../docs/20_decisiones_pendientes_y_riesgos.md).

**Pasos de implementación:**

1. Consultar capacidades MCP reales en el editor sin inventar herramientas.
2. Preparar manifest de diseño, ubicación de recursos y procedimiento de aprobación.
3. Si no hay conexión, registrar bloqueo exclusivo del frontend.

**Aceptación positiva:** Capacidad real documentada o bloqueo honesto; sin diseños ficticios.

**Negativo/fallo obligatorio:** No declarar conectado por el texto del paquete v2 ni usar UI genérica como sustitución.

**Entregables:** Evidencia y configuración reproducible; ADR si aplica.

**Evidencia y cierre:** registrar commit/archivos, comandos ejecutados, entorno, resultados, límites y próxima tarea elegible. No inventar pruebas realizadas ni aprobaciones. Si es diseño/documentación sin código, justificar pruebas no aplicables y registrar comprobaciones reales. Aplicar la definición de terminado de docs/19.
