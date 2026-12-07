# ADR-04 — Cloud autoritativo y contingencia

Fecha: 2026-10-13 · Estado: DT documentada, revisión técnica inicial pendiente.

## Contexto

El ejemplo previo proponía cloud; se necesita una sola autoridad y confirmar solo persistencia real.

## Decisión

Base técnica adoptada: nube para producción, PostgreSQL local para pruebas; sin cola offline de menores/asistencia.

## Consecuencias y costos

Internet es dependencia explícita; lista institucional protegida y reconciliación administrativa ante caída.

## Alternativa considerada

Offline no es imposible, pero requiere un alcance adicional de conflictos, seguridad y sincronización que esta v3 no incorpora.

## Verificación y trazabilidad

RF-CLA-11; RF-OPS-09; TC-X-08/09/14.

## Cambio

Si la evidencia de implementación/piloto exige otra solución, registrar ADR sucesor, impacto en requisitos/datos/API/pruebas y aprobación de producto cuando cambie comportamiento. No reescribir la historia atribuyendo la nueva decisión a la conversación original.
