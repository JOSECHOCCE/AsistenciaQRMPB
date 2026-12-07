# ADR-01 — Controles independientes

Fecha: 2026-10-13 · Estado: DT documentada, revisión técnica inicial pendiente.

## Contexto

Puerta y aula acreditan hechos distintos. Compartir un resultado único mezclaría faltas y horarios.

## Decisión

Dos agregados y tablas de resultados; carnet/padrón comunes, lectura cruzada solo en supervisión.

## Consecuencias y costos

Se requiere mantener dos consultas y reportes; se evita fabricar registros por inferencia.

## Alternativa considerada

Una tabla genérica con flags podría ser viable, pero aumenta el riesgo de reglas comunes equivocadas en esta entrega.

## Verificación y trazabilidad

DEC-03; RN-01; TC-X-01/02.

## Cambio

Si la evidencia de implementación/piloto exige otra solución, registrar ADR sucesor, impacto en requisitos/datos/API/pruebas y aprobación de producto cuando cambie comportamiento. No reescribir la historia atribuyendo la nueva decisión a la conversación original.
