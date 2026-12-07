# ADR-07 — Puntualidad por método de observación

Fecha: 2026-10-13 · Estado: DT documentada, revisión técnica inicial pendiente.

## Contexto

La hora de lista no siempre es la de llegada.

## Decisión

AT_ARRIVAL usa hora servidor; ROLL_CALL usa declaración observada o UNDETERMINED. Fuente e historial explícitos.

## Consecuencias y costos

Reportes distinguen falta de evidencia; piloto debe validar procedimiento del aula.

## Alternativa considerada

Clasificar a todos por hora del QR produce tardanzas falsas en lista posterior.

## Verificación y trazabilidad

RF-CLA-05; DP-02; TC-X-12/13.

## Cambio

Si la evidencia de implementación/piloto exige otra solución, registrar ADR sucesor, impacto en requisitos/datos/API/pruebas y aprobación de producto cuando cambie comportamiento. No reescribir la historia atribuyendo la nueva decisión a la conversación original.
