# ADR-05 — QR opaco con verificación humana

Fecha: 2026-10-13 · Estado: DT documentada, revisión técnica inicial pendiente.

## Contexto

El carnet puede copiarse; QR no acredita identidad física por sí solo.

## Decisión

Token aleatorio de 256 bits, hash, revocación y un carnet activo; foto privada y confirmación para ambos contextos.

## Consecuencias y costos

Se depende de consulta online; el PDF contiene datos visibles y debe protegerse.

## Alternativa considerada

No se requiere firma offline ni reconocimiento facial; no se prometen tokens incopiables.

## Verificación y trazabilidad

RF-QR-01/03; RN-05; TC-X-07/31.

## Cambio

Si la evidencia de implementación/piloto exige otra solución, registrar ADR sucesor, impacto en requisitos/datos/API/pruebas y aprobación de producto cuando cambie comportamiento. No reescribir la historia atribuyendo la nueva decisión a la conversación original.
