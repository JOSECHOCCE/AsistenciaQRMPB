# ADR-03 — Monolito modular y PostgreSQL

Fecha: 2026-10-13 · Estado: DT documentada, revisión técnica inicial pendiente.

## Contexto

Equipo académico requiere consistencia, pruebas y operación manejable con 800 alumnos.

## Decisión

TypeScript y Next/React como base técnica; módulos y unidad de trabajo SQL; servicios externos detrás de puertos.

## Consecuencias y costos

Menos despliegues, transacciones locales y portabilidad; exige disciplina entre módulos.

## Alternativa considerada

Microservicios y varias bases crearían coordinación distribuida sin necesidad demostrada.

## Verificación y trazabilidad

RNF-01/07; docs/11.

## Cambio

Si la evidencia de implementación/piloto exige otra solución, registrar ADR sucesor, impacto en requisitos/datos/API/pruebas y aprobación de producto cuando cambie comportamiento. No reescribir la historia atribuyendo la nueva decisión a la conversación original.
