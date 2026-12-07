# ADR-09 — Acceso por roles y ámbitos

Fecha: 2026-10-13 · Estado: DT documentada, revisión técnica inicial pendiente.

## Contexto

Docentes, tutores y apoderados deben ver objetos distintos.

## Decisión

Cuatro roles, grants acotados, tutor como asignación, autorización server y DB privada con mínimos privilegios.

## Consecuencias y costos

Modelo de asignaciones requiere vigencias y pruebas negativas; roles UI son solo presentación.

## Alternativa considerada

Un rol docente global o tutela inferida por DNI expone datos innecesariamente.

## Verificación y trazabilidad

RF-IAM-03; RNF-02; TC-X-22/24/30.

## Cambio

Si la evidencia de implementación/piloto exige otra solución, registrar ADR sucesor, impacto en requisitos/datos/API/pruebas y aprobación de producto cuando cambie comportamiento. No reescribir la historia atribuyendo la nueva decisión a la conversación original.
