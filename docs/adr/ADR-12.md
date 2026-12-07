# ADR-12 — Fase 2 para comunicación

Fecha: 2026-10-13 · Estado: DT documentada, revisión técnica inicial pendiente.

## Contexto

El propietario pospuso avisos automáticos y mantiene consulta familiar en fase1.

## Decisión

Eventos y contratos internos ahora; canales, suscripción, receipts y costos en backlog fase2 condicionado.

## Consecuencias y costos

Se evita rehacer commits; se requiere fecha de activación y no replay histórico al habilitar canal.

## Alternativa considerada

Implementar push o WhatsApp silenciosamente en fase1 viola alcance.

## Verificación y trazabilidad

DEC-13; RF-OPS-04; RF-F2-01/05.

## Cambio

Si la evidencia de implementación/piloto exige otra solución, registrar ADR sucesor, impacto en requisitos/datos/API/pruebas y aprobación de producto cuando cambie comportamiento. No reescribir la historia atribuyendo la nueva decisión a la conversación original.
