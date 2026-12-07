# ADR-13 — Proveedores iniciales y presupuesto

Fecha: 2026-10-13 · Estado: DT documentada, revisión técnica inicial pendiente.

## Contexto

Servicios gestionados facilitan desarrollo, pero su plan gratuito tiene límites y términos.

## Decisión

Supabase candidato para Auth/Storage/Postgres y aplicación Node portable; hosting final pendiente de elegibilidad/costo.

## Consecuencias y costos

Se necesita prueba real de proveedor, backup de objetos y evaluación institucional antes de producción.

## Alternativa considerada

No se impone Vercel Hobby ni migración multicloud como fase2.

## Verificación y trazabilidad

DP-07/09; RNF-09; docs/18.

## Cambio

Si la evidencia de implementación/piloto exige otra solución, registrar ADR sucesor, impacto en requisitos/datos/API/pruebas y aprobación de producto cuando cambie comportamiento. No reescribir la historia atribuyendo la nueva decisión a la conversación original.
