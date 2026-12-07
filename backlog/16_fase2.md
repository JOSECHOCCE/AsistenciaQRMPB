# Backlog — 16 fase2

Estado inicial de todas las tareas: PENDING. El orden por dependencias del índice prevalece sobre el orden visual de este archivo. No ejecutar fase 2 por terminar fase 1.

## T-F2-01 — Selección de canal y adopción

**Fase:** 2 · **Tipo:** PHASE2 · **Estado:** PENDING

**Requisitos:** RF-F2-01

**Dependencias:** [T-OPS-11](12_operacion.md), [T-FND-03](00_fundacion.md), [T-FND-04](00_fundacion.md), [T-FND-05](00_fundacion.md), [T-REL-03](15_entrega.md)

**Objetivo:** Elegir canal según familias, dispositivos, costos y requisitos de privacidad.

**Lectura necesaria:** [17](../docs/17_eventos_y_preparacion_fase2.md), [20](../docs/20_decisiones_pendientes_y_riesgos.md).

**Pasos de implementación:**

1. Resolver el comportamiento: Elegir canal según familias, dispositivos, costos y requisitos de privacidad.
2. Implementar reglas y validaciones del caso: Piloto de canal define cobertura, límites y responsables.
3. Aplicar este requisito en sus componentes y procesos; no inventar un endpoint solo para cubrir la tarea.
4. Ejecutar el escenario positivo y el negativo TC-F2-01-P/N, más casos cruzados pertinentes.
5. Actualizar contratos/documentación si hubo ajuste autorizado y registrar evidencia reproducible.

**Aceptación positiva:** Piloto de canal define cobertura, límites y responsables.

**Negativo/fallo obligatorio:** No asumir un canal universal ni activar facturación sin autorización.

**Entregables:** Implementación/configuración del comportamiento y pruebas proporcionales; Migración/contrato actualizado cuando corresponda; evidencia de resultado.

**Evidencia y cierre:** registrar commit/archivos, comandos ejecutados, entorno, resultados, límites y próxima tarea elegible. No inventar pruebas realizadas ni aprobaciones. Si es diseño/documentación sin código, justificar pruebas no aplicables y registrar comprobaciones reales. Aplicar la definición de terminado de docs/19.

## T-F2-02 — Suscripción y preferencias

**Fase:** 2 · **Tipo:** PHASE2 · **Estado:** PENDING

**Requisitos:** RF-F2-02

**Dependencias:** [T-F2-01](16_fase2.md), [T-FAM-02](04_familias.md), [T-FND-03](00_fundacion.md), [T-FND-04](00_fundacion.md), [T-FND-05](00_fundacion.md), [T-REL-03](15_entrega.md)

**Objetivo:** Vincular dispositivo/canal a apoderado verificado, revocable y por estudiante.

**Lectura necesaria:** [17](../docs/17_eventos_y_preparacion_fase2.md).

**Pasos de implementación:**

1. Resolver el comportamiento: Vincular dispositivo/canal a apoderado verificado, revocable y por estudiante.
2. Implementar reglas y validaciones del caso: Revocar vínculo/canal cancela envíos pendientes futuros.
3. Aplicar este requisito en sus componentes y procesos; no inventar un endpoint solo para cubrir la tarea.
4. Ejecutar el escenario positivo y el negativo TC-F2-02-P/N, más casos cruzados pertinentes.
5. Actualizar contratos/documentación si hubo ajuste autorizado y registrar evidencia reproducible.

**Aceptación positiva:** Revocar vínculo/canal cancela envíos pendientes futuros.

**Negativo/fallo obligatorio:** Código de alumno no permite suscribirse a notificaciones ajenas.

**Entregables:** Implementación/configuración del comportamiento y pruebas proporcionales; Migración/contrato actualizado cuando corresponda; evidencia de resultado.

**Evidencia y cierre:** registrar commit/archivos, comandos ejecutados, entorno, resultados, límites y próxima tarea elegible. No inventar pruebas realizadas ni aprobaciones. Si es diseño/documentación sin código, justificar pruebas no aplicables y registrar comprobaciones reales. Aplicar la definición de terminado de docs/19.

## T-F2-03 — Despacho de avisos

**Fase:** 2 · **Tipo:** PHASE2 · **Estado:** PENDING

**Requisitos:** RF-F2-03

**Dependencias:** [T-F2-02](16_fase2.md), [T-OPS-04](12_operacion.md), [T-FND-03](00_fundacion.md), [T-FND-04](00_fundacion.md), [T-FND-05](00_fundacion.md), [T-REL-03](15_entrega.md)

**Objetivo:** Consumir eventos elegibles desde fecha de activación con reintentos y caducidad.

**Lectura necesaria:** [17](../docs/17_eventos_y_preparacion_fase2.md).

**Pasos de implementación:**

1. Resolver el comportamiento: Consumir eventos elegibles desde fecha de activación con reintentos y caducidad.
2. Implementar reglas y validaciones del caso: Aviso de ingreso incluye tardanza; ausencia exige cierre válido y política revisada.
3. Aplicar este requisito en sus componentes y procesos; no inventar un endpoint solo para cubrir la tarea.
4. Ejecutar el escenario positivo y el negativo TC-F2-03-P/N, más casos cruzados pertinentes.
5. Actualizar contratos/documentación si hubo ajuste autorizado y registrar evidencia reproducible.

**Aceptación positiva:** Aviso de ingreso incluye tardanza; ausencia exige cierre válido y política revisada.

**Negativo/fallo obligatorio:** Activar canal no envía historia anterior ni ausencias ya corregidas.

**Entregables:** Implementación/configuración del comportamiento y pruebas proporcionales; Migración/contrato actualizado cuando corresponda; evidencia de resultado.

**Evidencia y cierre:** registrar commit/archivos, comandos ejecutados, entorno, resultados, límites y próxima tarea elegible. No inventar pruebas realizadas ni aprobaciones. Si es diseño/documentación sin código, justificar pruebas no aplicables y registrar comprobaciones reales. Aplicar la definición de terminado de docs/19.

## T-F2-04 — Estados de entrega y cambios

**Fase:** 2 · **Tipo:** PHASE2 · **Estado:** PENDING

**Requisitos:** RF-F2-04

**Dependencias:** [T-F2-03](16_fase2.md), [T-FND-03](00_fundacion.md), [T-FND-04](00_fundacion.md), [T-FND-05](00_fundacion.md), [T-REL-03](15_entrega.md)

**Objetivo:** Procesar recibos verificados, cuotas, bajas, correcciones y métricas reales.

**Lectura necesaria:** [17](../docs/17_eventos_y_preparacion_fase2.md).

**Pasos de implementación:**

1. Resolver el comportamiento: Procesar recibos verificados, cuotas, bajas, correcciones y métricas reales.
2. Implementar reglas y validaciones del caso: Aceptado/entregado/consultado se distinguen cuando existe evidencia.
3. Aplicar este requisito en sus componentes y procesos; no inventar un endpoint solo para cubrir la tarea.
4. Ejecutar el escenario positivo y el negativo TC-F2-04-P/N, más casos cruzados pertinentes.
5. Actualizar contratos/documentación si hubo ajuste autorizado y registrar evidencia reproducible.

**Aceptación positiva:** Aceptado/entregado/consultado se distinguen cuando existe evidencia.

**Negativo/fallo obligatorio:** Webhook falso/repetido no inventa recepción ni retrocede estado.

**Entregables:** Implementación/configuración del comportamiento y pruebas proporcionales; Migración/contrato actualizado cuando corresponda; evidencia de resultado.

**Evidencia y cierre:** registrar commit/archivos, comandos ejecutados, entorno, resultados, límites y próxima tarea elegible. No inventar pruebas realizadas ni aprobaciones. Si es diseño/documentación sin código, justificar pruebas no aplicables y registrar comprobaciones reales. Aplicar la definición de terminado de docs/19.

## T-F2-05 — Piloto de comunicación

**Fase:** 2 · **Tipo:** PHASE2 · **Estado:** PENDING

**Requisitos:** RF-F2-05

**Dependencias:** [T-F2-04](16_fase2.md), [T-FND-03](00_fundacion.md), [T-FND-04](00_fundacion.md), [T-FND-05](00_fundacion.md), [T-REL-03](15_entrega.md)

**Objetivo:** Validar adopción, privacidad, latencia real y contingencias antes de ampliar.

**Lectura necesaria:** [17](../docs/17_eventos_y_preparacion_fase2.md), [19](../docs/19_pruebas_calidad_y_aceptacion.md).

**Pasos de implementación:**

1. Resolver el comportamiento: Validar adopción, privacidad, latencia real y contingencias antes de ampliar.
2. Implementar reglas y validaciones del caso: Familias reciben prueba consentida y entienden qué significa el aviso.
3. Aplicar este requisito en sus componentes y procesos; no inventar un endpoint solo para cubrir la tarea.
4. Ejecutar el escenario positivo y el negativo TC-F2-05-P/N, más casos cruzados pertinentes.
5. Actualizar contratos/documentación si hubo ajuste autorizado y registrar evidencia reproducible.

**Aceptación positiva:** Familias reciben prueba consentida y entienden qué significa el aviso.

**Negativo/fallo obligatorio:** No prometer presencia continua ni entrega instantánea universal.

**Entregables:** Implementación/configuración del comportamiento y pruebas proporcionales; Migración/contrato actualizado cuando corresponda; evidencia de resultado.

**Evidencia y cierre:** registrar commit/archivos, comandos ejecutados, entorno, resultados, límites y próxima tarea elegible. No inventar pruebas realizadas ni aprobaciones. Si es diseño/documentación sin código, justificar pruebas no aplicables y registrar comprobaciones reales. Aplicar la definición de terminado de docs/19.
