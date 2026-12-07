# Backlog — 13 calidad

Estado inicial de todas las tareas: PENDING. El orden por dependencias del índice prevalece sobre el orden visual de este archivo. No ejecutar fase 2 por terminar fase 1.

## T-NF-01 — Integridad y concurrencia

**Fase:** 1 · **Tipo:** QUALITY · **Estado:** PENDING

**Requisitos:** RNF-01

**Dependencias:** [T-CLA-12](07_aula.md), [T-COR-04](08_correcciones.md), [T-OPS-02](12_operacion.md), [T-FND-03](00_fundacion.md), [T-FND-04](00_fundacion.md), [T-FND-05](00_fundacion.md)

**Objetivo:** Garantizar restricciones DB y commits coherentes en ambos contextos.

**Lectura necesaria:** [12](../docs/12_modelo_de_datos_y_transacciones.md), [19](../docs/19_pruebas_calidad_y_aceptacion.md).

**Pasos de implementación:**

1. Resolver el comportamiento: Garantizar restricciones DB y commits coherentes en ambos contextos.
2. Implementar reglas y validaciones del caso: Carreras de inicio/confirmación/cierre respetan invariantes.
3. Aplicar este requisito en sus componentes y procesos; no inventar un endpoint solo para cubrir la tarea.
4. Ejecutar el escenario positivo y el negativo TC-RNF-01-P/N, más casos cruzados pertinentes.
5. Actualizar contratos/documentación si hubo ajuste autorizado y registrar evidencia reproducible.

**Aceptación positiva:** Carreras de inicio/confirmación/cierre respetan invariantes.

**Negativo/fallo obligatorio:** No certificar con mocks una transacción real ni aceptar cierre parcial.

**Entregables:** Implementación/configuración del comportamiento y pruebas proporcionales; Migración/contrato actualizado cuando corresponda; evidencia de resultado.

**Evidencia y cierre:** registrar commit/archivos, comandos ejecutados, entorno, resultados, límites y próxima tarea elegible. No inventar pruebas realizadas ni aprobaciones. Si es diseño/documentación sin código, justificar pruebas no aplicables y registrar comprobaciones reales. Aplicar la definición de terminado de docs/19.

## T-NF-02 — Seguridad por objeto

**Fase:** 1 · **Tipo:** QUALITY · **Estado:** PENDING

**Requisitos:** RNF-02

**Dependencias:** [T-IAM-04](01_identidad.md), [T-COR-02](08_correcciones.md), [T-POR-04](10_portal.md), [T-FND-03](00_fundacion.md), [T-FND-04](00_fundacion.md), [T-FND-05](00_fundacion.md)

**Objetivo:** Probar matriz rol×acción×ámbito×vigencia en API/archivos/jobs.

**Lectura necesaria:** [03](../docs/03_actores_roles_y_permisos.md), [14](../docs/14_seguridad_privacidad_y_continuidad.md), [19](../docs/19_pruebas_calidad_y_aceptacion.md).

**Pasos de implementación:**

1. Resolver el comportamiento: Probar matriz rol×acción×ámbito×vigencia en API/archivos/jobs.
2. Implementar reglas y validaciones del caso: Recurso propio autorizado y ajeno denegado bajo mismo endpoint.
3. Aplicar este requisito en sus componentes y procesos; no inventar un endpoint solo para cubrir la tarea.
4. Ejecutar el escenario positivo y el negativo TC-RNF-02-P/N, más casos cruzados pertinentes.
5. Actualizar contratos/documentación si hubo ajuste autorizado y registrar evidencia reproducible.

**Aceptación positiva:** Recurso propio autorizado y ajeno denegado bajo mismo endpoint.

**Negativo/fallo obligatorio:** Service role/secretos no llegan al navegador ni habilitan rutas directas.

**Entregables:** Implementación/configuración del comportamiento y pruebas proporcionales; Migración/contrato actualizado cuando corresponda; evidencia de resultado.

**Evidencia y cierre:** registrar commit/archivos, comandos ejecutados, entorno, resultados, límites y próxima tarea elegible. No inventar pruebas realizadas ni aprobaciones. Si es diseño/documentación sin código, justificar pruebas no aplicables y registrar comprobaciones reales. Aplicar la definición de terminado de docs/19.

## T-NF-03 — Rendimiento y capacidad

**Fase:** 1 · **Tipo:** QUALITY · **Estado:** PENDING

**Requisitos:** RNF-03

**Dependencias:** [T-OPS-09](12_operacion.md), [T-REP-04](11_reportes.md), [T-FND-03](00_fundacion.md), [T-FND-04](00_fundacion.md), [T-FND-05](00_fundacion.md)

**Objetivo:** Medir perfil de 800 alumnos con docentes y familias concurrentes.

**Lectura necesaria:** [11](../docs/11_arquitectura_c4.md), [19](../docs/19_pruebas_calidad_y_aceptacion.md).

**Pasos de implementación:**

1. Resolver el comportamiento: Medir perfil de 800 alumnos con docentes y familias concurrentes.
2. Implementar reglas y validaciones del caso: Reporte presenta p95/p99, errores, pool, dispositivo y condiciones.
3. Aplicar este requisito en sus componentes y procesos; no inventar un endpoint solo para cubrir la tarea.
4. Ejecutar el escenario positivo y el negativo TC-RNF-03-P/N, más casos cruzados pertinentes.
5. Actualizar contratos/documentación si hubo ajuste autorizado y registrar evidencia reproducible.

**Aceptación positiva:** Reporte presenta p95/p99, errores, pool, dispositivo y condiciones.

**Negativo/fallo obligatorio:** No confundir cinco lectores de puerta con toda la concurrencia del colegio.

**Entregables:** Implementación/configuración del comportamiento y pruebas proporcionales; Migración/contrato actualizado cuando corresponda; evidencia de resultado.

**Evidencia y cierre:** registrar commit/archivos, comandos ejecutados, entorno, resultados, límites y próxima tarea elegible. No inventar pruebas realizadas ni aprobaciones. Si es diseño/documentación sin código, justificar pruebas no aplicables y registrar comprobaciones reales. Aplicar la definición de terminado de docs/19.

## T-NF-04 — Accesibilidad y compatibilidad

**Fase:** 1 · **Tipo:** QUALITY · **Estado:** PENDING

**Requisitos:** RNF-04

**Dependencias:** [T-POR-04](10_portal.md), [T-CLA-09](07_aula.md), [T-FND-03](00_fundacion.md), [T-FND-04](00_fundacion.md), [T-FND-05](00_fundacion.md), [T-UX-00-I](14_frontend.md), [T-UX-01-I](14_frontend.md), [T-UX-02-I](14_frontend.md), [T-UX-03-I](14_frontend.md), [T-UX-04-I](14_frontend.md), [T-UX-05-I](14_frontend.md), [T-UX-06-I](14_frontend.md), [T-UX-07-I](14_frontend.md), [T-UX-08-I](14_frontend.md), [T-UX-09-I](14_frontend.md), [T-UX-10-I](14_frontend.md), [T-UX-11-I](14_frontend.md), [T-UX-12-I](14_frontend.md), [T-UX-13-I](14_frontend.md), [T-UX-14-I](14_frontend.md), [T-UX-15-I](14_frontend.md), [T-UX-16-I](14_frontend.md), [T-UX-17-I](14_frontend.md), [T-UX-18-I](14_frontend.md), [T-UX-19-I](14_frontend.md), [T-UX-20-I](14_frontend.md), [T-UX-21-I](14_frontend.md), [T-UX-22-I](14_frontend.md), [T-UX-23-I](14_frontend.md), [T-UX-24-I](14_frontend.md), [T-UX-25-I](14_frontend.md), [T-UX-26-I](14_frontend.md), [T-UX-27-I](14_frontend.md), [T-UX-28-I](14_frontend.md), [T-UX-29-I](14_frontend.md), [T-UX-30-I](14_frontend.md), [T-UX-31-I](14_frontend.md), [T-UX-32-I](14_frontend.md), [T-UX-33-I](14_frontend.md), [T-UX-34-I](14_frontend.md)

**Objetivo:** Validar WCAG 2.2 AA aplicable, móvil/laptop, cámara y teclado.

**Lectura necesaria:** [15](../docs/15_experiencia_y_stitch_mcp.md), [19](../docs/19_pruebas_calidad_y_aceptacion.md).

**Pasos de implementación:**

1. Resolver el comportamiento: Validar WCAG 2.2 AA aplicable, móvil/laptop, cámara y teclado.
2. Implementar reglas y validaciones del caso: Recorridos críticos funcionan sin depender solo de color o sonido.
3. Aplicar este requisito en sus componentes y procesos; no inventar un endpoint solo para cubrir la tarea.
4. Ejecutar el escenario positivo y el negativo TC-RNF-04-P/N, más casos cruzados pertinentes.
5. Actualizar contratos/documentación si hubo ajuste autorizado y registrar evidencia reproducible.

**Aceptación positiva:** Recorridos críticos funcionan sin depender solo de color o sonido.

**Negativo/fallo obligatorio:** API experimental ausente o cámara denegada presenta recuperación usable.

**Entregables:** Implementación/configuración del comportamiento y pruebas proporcionales; Migración/contrato actualizado cuando corresponda; evidencia de resultado.

**Evidencia y cierre:** registrar commit/archivos, comandos ejecutados, entorno, resultados, límites y próxima tarea elegible. No inventar pruebas realizadas ni aprobaciones. Si es diseño/documentación sin código, justificar pruebas no aplicables y registrar comprobaciones reales. Aplicar la definición de terminado de docs/19.

## T-NF-05 — Recuperación operativa

**Fase:** 1 · **Tipo:** QUALITY · **Estado:** PENDING

**Requisitos:** RNF-05

**Dependencias:** [T-OPS-08](12_operacion.md), [T-OPS-09](12_operacion.md), [T-FND-03](00_fundacion.md), [T-FND-04](00_fundacion.md), [T-FND-05](00_fundacion.md)

**Objetivo:** Medir RPO/RTO y reconciliar resultados inciertos sin duplicar.

**Lectura necesaria:** [18](../docs/18_despliegue_costos_y_operacion.md), [19](../docs/19_pruebas_calidad_y_aceptacion.md).

**Pasos de implementación:**

1. Resolver el comportamiento: Medir RPO/RTO y reconciliar resultados inciertos sin duplicar.
2. Implementar reglas y validaciones del caso: Restauración y caída de red tienen evidencia reproducible.
3. Aplicar este requisito en sus componentes y procesos; no inventar un endpoint solo para cubrir la tarea.
4. Ejecutar el escenario positivo y el negativo TC-RNF-05-P/N, más casos cruzados pertinentes.
5. Actualizar contratos/documentación si hubo ajuste autorizado y registrar evidencia reproducible.

**Aceptación positiva:** Restauración y caída de red tienen evidencia reproducible.

**Negativo/fallo obligatorio:** No confundir copia disponible con recuperación ensayada.

**Entregables:** Implementación/configuración del comportamiento y pruebas proporcionales; Migración/contrato actualizado cuando corresponda; evidencia de resultado.

**Evidencia y cierre:** registrar commit/archivos, comandos ejecutados, entorno, resultados, límites y próxima tarea elegible. No inventar pruebas realizadas ni aprobaciones. Si es diseño/documentación sin código, justificar pruebas no aplicables y registrar comprobaciones reales. Aplicar la definición de terminado de docs/19.

## T-NF-06 — Privacidad y minimización

**Fase:** 1 · **Tipo:** QUALITY · **Estado:** PENDING

**Requisitos:** RNF-06

**Dependencias:** [T-OPS-06](12_operacion.md), [T-STU-02](03_estudiantes.md), [T-FND-03](00_fundacion.md), [T-FND-04](00_fundacion.md), [T-FND-05](00_fundacion.md)

**Objetivo:** Separar datos, reducir exposición y usar solo datos sintéticos en desarrollo.

**Lectura necesaria:** [14](../docs/14_seguridad_privacidad_y_continuidad.md), [19](../docs/19_pruebas_calidad_y_aceptacion.md).

**Pasos de implementación:**

1. Resolver el comportamiento: Separar datos, reducir exposición y usar solo datos sintéticos en desarrollo.
2. Implementar reglas y validaciones del caso: Logs, prompts, capturas y eventos no contienen menores reales ni secretos.
3. Aplicar este requisito en sus componentes y procesos; no inventar un endpoint solo para cubrir la tarea.
4. Ejecutar el escenario positivo y el negativo TC-RNF-06-P/N, más casos cruzados pertinentes.
5. Actualizar contratos/documentación si hubo ajuste autorizado y registrar evidencia reproducible.

**Aceptación positiva:** Logs, prompts, capturas y eventos no contienen menores reales ni secretos.

**Negativo/fallo obligatorio:** Token QR/fotos públicas o reportes ajenos impiden aceptar entrega.

**Entregables:** Implementación/configuración del comportamiento y pruebas proporcionales; Migración/contrato actualizado cuando corresponda; evidencia de resultado.

**Evidencia y cierre:** registrar commit/archivos, comandos ejecutados, entorno, resultados, límites y próxima tarea elegible. No inventar pruebas realizadas ni aprobaciones. Si es diseño/documentación sin código, justificar pruebas no aplicables y registrar comprobaciones reales. Aplicar la definición de terminado de docs/19.

## T-NF-07 — Mantenibilidad y contratos

**Fase:** 1 · **Tipo:** QUALITY · **Estado:** PENDING

**Requisitos:** RNF-07

**Dependencias:** [T-OPS-10](12_operacion.md), [T-FND-03](00_fundacion.md), [T-FND-04](00_fundacion.md), [T-FND-05](00_fundacion.md)

**Objetivo:** Aplicar módulos, contratos/versiones, migraciones y trazabilidad.

**Lectura necesaria:** [11](../docs/11_arquitectura_c4.md), [13](../docs/13_api_y_contratos.md), [19](../docs/19_pruebas_calidad_y_aceptacion.md).

**Pasos de implementación:**

1. Resolver el comportamiento: Aplicar módulos, contratos/versiones, migraciones y trazabilidad.
2. Implementar reglas y validaciones del caso: Cambio de regla identifica tareas, consumidores y pruebas afectados.
3. Aplicar este requisito en sus componentes y procesos; no inventar un endpoint solo para cubrir la tarea.
4. Ejecutar el escenario positivo y el negativo TC-RNF-07-P/N, más casos cruzados pertinentes.
5. Actualizar contratos/documentación si hubo ajuste autorizado y registrar evidencia reproducible.

**Aceptación positiva:** Cambio de regla identifica tareas, consumidores y pruebas afectados.

**Negativo/fallo obligatorio:** No crear reglas distintas en UI/API ni editar producción sin historial.

**Entregables:** Implementación/configuración del comportamiento y pruebas proporcionales; Migración/contrato actualizado cuando corresponda; evidencia de resultado.

**Evidencia y cierre:** registrar commit/archivos, comandos ejecutados, entorno, resultados, límites y próxima tarea elegible. No inventar pruebas realizadas ni aprobaciones. Si es diseño/documentación sin código, justificar pruebas no aplicables y registrar comprobaciones reales. Aplicar la definición de terminado de docs/19.

## T-NF-08 — Observabilidad verificable

**Fase:** 1 · **Tipo:** QUALITY · **Estado:** PENDING

**Requisitos:** RNF-08

**Dependencias:** [T-OPS-09](12_operacion.md), [T-FND-03](00_fundacion.md), [T-FND-04](00_fundacion.md), [T-FND-05](00_fundacion.md)

**Objetivo:** Instrumentar correlación y métricas sin PII; investigar un fallo entre capas.

**Lectura necesaria:** [14](../docs/14_seguridad_privacidad_y_continuidad.md), [18](../docs/18_despliegue_costos_y_operacion.md).

**Pasos de implementación:**

1. Resolver el comportamiento: Instrumentar correlación y métricas sin PII; investigar un fallo entre capas.
2. Implementar reglas y validaciones del caso: Operación fallida localizable por correlationId y eventos mínimos.
3. Aplicar este requisito en sus componentes y procesos; no inventar un endpoint solo para cubrir la tarea.
4. Ejecutar el escenario positivo y el negativo TC-RNF-08-P/N, más casos cruzados pertinentes.
5. Actualizar contratos/documentación si hubo ajuste autorizado y registrar evidencia reproducible.

**Aceptación positiva:** Operación fallida localizable por correlationId y eventos mínimos.

**Negativo/fallo obligatorio:** No exponer nombres/tokens en dashboard técnico o alertas.

**Entregables:** Implementación/configuración del comportamiento y pruebas proporcionales; Migración/contrato actualizado cuando corresponda; evidencia de resultado.

**Evidencia y cierre:** registrar commit/archivos, comandos ejecutados, entorno, resultados, límites y próxima tarea elegible. No inventar pruebas realizadas ni aprobaciones. Si es diseño/documentación sin código, justificar pruebas no aplicables y registrar comprobaciones reales. Aplicar la definición de terminado de docs/19.

## T-NF-09 — Costo y sostenibilidad

**Fase:** 1 · **Tipo:** QUALITY · **Estado:** PENDING

**Requisitos:** RNF-09

**Dependencias:** [T-OPS-10](12_operacion.md), [T-FND-03](00_fundacion.md), [T-FND-04](00_fundacion.md), [T-FND-05](00_fundacion.md)

**Objetivo:** Medir límites, hosting elegible, costos completos y responsable posterior.

**Lectura necesaria:** [18](../docs/18_despliegue_costos_y_operacion.md), [20](../docs/20_decisiones_pendientes_y_riesgos.md).

**Pasos de implementación:**

1. Resolver el comportamiento: Medir límites, hosting elegible, costos completos y responsable posterior.
2. Implementar reglas y validaciones del caso: Presupuesto y capacidad reales se revisan antes de lanzamiento.
3. Aplicar este requisito en sus componentes y procesos; no inventar un endpoint solo para cubrir la tarea.
4. Ejecutar el escenario positivo y el negativo TC-RNF-09-P/N, más casos cruzados pertinentes.
5. Actualizar contratos/documentación si hubo ajuste autorizado y registrar evidencia reproducible.

**Aceptación positiva:** Presupuesto y capacidad reales se revisan antes de lanzamiento.

**Negativo/fallo obligatorio:** Plan gratuito no se declara ilimitado ni SLA contratado.

**Entregables:** Implementación/configuración del comportamiento y pruebas proporcionales; Migración/contrato actualizado cuando corresponda; evidencia de resultado.

**Evidencia y cierre:** registrar commit/archivos, comandos ejecutados, entorno, resultados, límites y próxima tarea elegible. No inventar pruebas realizadas ni aprobaciones. Si es diseño/documentación sin código, justificar pruebas no aplicables y registrar comprobaciones reales. Aplicar la definición de terminado de docs/19.

## T-NF-10 — Diseño con referencia y aprobación visual

**Fase:** 1 · **Tipo:** QUALITY · **Estado:** PENDING

**Requisitos:** RNF-10

**Dependencias:** [T-IAM-01](01_identidad.md), [T-FND-03](00_fundacion.md), [T-FND-04](00_fundacion.md), [T-FND-05](00_fundacion.md), [T-UX-00-I](14_frontend.md), [T-UX-01-I](14_frontend.md), [T-UX-02-I](14_frontend.md), [T-UX-03-I](14_frontend.md), [T-UX-04-I](14_frontend.md), [T-UX-05-I](14_frontend.md), [T-UX-06-I](14_frontend.md), [T-UX-07-I](14_frontend.md), [T-UX-08-I](14_frontend.md), [T-UX-09-I](14_frontend.md), [T-UX-10-I](14_frontend.md), [T-UX-11-I](14_frontend.md), [T-UX-12-I](14_frontend.md), [T-UX-13-I](14_frontend.md), [T-UX-14-I](14_frontend.md), [T-UX-15-I](14_frontend.md), [T-UX-16-I](14_frontend.md), [T-UX-17-I](14_frontend.md), [T-UX-18-I](14_frontend.md), [T-UX-19-I](14_frontend.md), [T-UX-20-I](14_frontend.md), [T-UX-21-I](14_frontend.md), [T-UX-22-I](14_frontend.md), [T-UX-23-I](14_frontend.md), [T-UX-24-I](14_frontend.md), [T-UX-25-I](14_frontend.md), [T-UX-26-I](14_frontend.md), [T-UX-27-I](14_frontend.md), [T-UX-28-I](14_frontend.md), [T-UX-29-I](14_frontend.md), [T-UX-30-I](14_frontend.md), [T-UX-31-I](14_frontend.md), [T-UX-32-I](14_frontend.md), [T-UX-33-I](14_frontend.md), [T-UX-34-I](14_frontend.md)

**Objetivo:** Cada superficie tiene referencia local verificable, revisión aprobada y fidelidad funcional.

**Lectura necesaria:** [15](../docs/15_experiencia_y_stitch_mcp.md).

**Pasos de implementación:**

1. Resolver el comportamiento: Cada superficie tiene referencia local verificable, revisión aprobada y fidelidad funcional.
2. Implementar reglas y validaciones del caso: Evidencia conecta brief, resultado, aprobación y pantalla implementada.
3. Aplicar este requisito en sus componentes y procesos; no inventar un endpoint solo para cubrir la tarea.
4. Ejecutar el escenario positivo y el negativo TC-RNF-10-P/N, más casos cruzados pertinentes.
5. Actualizar contratos/documentación si hubo ajuste autorizado y registrar evidencia reproducible.

**Aceptación positiva:** Evidencia conecta brief, resultado, aprobación y pantalla implementada.

**Negativo/fallo obligatorio:** Referencia o aprobación ausente no habilita una pantalla; el silencio no es aprobación.

**Entregables:** Implementación/configuración del comportamiento y pruebas proporcionales; Migración/contrato actualizado cuando corresponda; evidencia de resultado.

**Evidencia y cierre:** registrar commit/archivos, comandos ejecutados, entorno, resultados, límites y próxima tarea elegible. No inventar pruebas realizadas ni aprobaciones. Si es diseño/documentación sin código, justificar pruebas no aplicables y registrar comprobaciones reales. Aplicar la definición de terminado de docs/19.
