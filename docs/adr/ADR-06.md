# ADR-06 — Propiedad de sesión y cierre revisado

Fecha: 2026-10-13 · Estado: DT documentada, revisión técnica inicial pendiente.

## Contexto

Dos docentes pueden intentar registrar/cerrar el mismo grupo.

## Decisión

Una sesión con propietario, versiones, transferencia aceptada y resumen de cierre versionado; cierre atómico.

## Consecuencias y costos

Un único responsable operativo reduce conflictos; hay procedimiento de reemplazo y toma ADMIN.

## Alternativa considerada

Edición libre simultánea de todos los docentes aumenta riesgo de confusión y cierre desactualizado.

## Verificación y trazabilidad

RF-CLA-02/08/09/10; TC-X-04/05/06.

## Cambio

Si la evidencia de implementación/piloto exige otra solución, registrar ADR sucesor, impacto en requisitos/datos/API/pruebas y aprobación de producto cuando cambie comportamiento. No reescribir la historia atribuyendo la nueva decisión a la conversación original.
