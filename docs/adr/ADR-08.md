# ADR-08 — Idempotencia y eventos transaccionales

Fecha: 2026-10-13 · Estado: DT documentada, revisión técnica inicial pendiente.

## Contexto

Pérdidas de respuesta y jobs repetidos no deben duplicar resultados.

## Decisión

Claves por actor/operación, restricciones SQL y outbox en mismo commit; consumidores con deduplicación/lease/fencing.

## Consecuencias y costos

Hay limpieza y estados operativos; notificación futura se desacopla del registro.

## Alternativa considerada

Llamar proveedor dentro del commit o confiar en cooldown UI no resuelve integridad.

## Verificación y trazabilidad

RF-OPS-02/03; RN-12; TC-X-08/33.

## Cambio

Si la evidencia de implementación/piloto exige otra solución, registrar ADR sucesor, impacto en requisitos/datos/API/pruebas y aprobación de producto cuando cambie comportamiento. No reescribir la historia atribuyendo la nueva decisión a la conversación original.
