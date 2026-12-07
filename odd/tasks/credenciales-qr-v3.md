# Tareas de Credenciales y Carnets QR v3 — Sistema de Asistencia Escolar

**Feature:** Credenciales y Carnets QR v3 (`credenciales-qr-v3`)  
**Fecha de inicio:** 2026-10-13  
**Estado general:** COMPLETED (3/3 tareas completadas)  
**Modo TDD:** ON (Vitest + PostgreSQL 18.6 real; reporte continuo de 4 métricas)  
**Ruta de implementación:** Direct / Organic Driven Development  

## Objetivo
Gestionar el ciclo de vida de los carnets escolares y credenciales QR opacas de los estudiantes, garantizando emisión atómica desacoplada de la generación de PDFs privados, protección contra fallos fortuitos de artefactos, un único token activo simultáneo por alumno y capacidad de revocación y reposición inmediata ante pérdida o deterioro.

## Restricciones y Reglas No Negociables
- Token aleatorio criptográfico opaco de 256 bits; la base de datos almacena únicamente el hash SHA-256 (`token_hash`).
- El código QR no contiene DNI, nombre, apellidos ni fotos en texto legible.
- Solo se activa una credencial (`ACTIVE`) si el PDF privado utilizable existe y se comprueba previamente.
- Si falla la generación del artefacto PDF, la emisión se cancela limpiamente y el carnet previo válido del alumno permanece intacto.
- Máximo un único token QR activo simultáneo por estudiante (garantizado por índice único condicional en PostgreSQL).
- Operaciones restringidas exclusivamente a usuarios con rol `ADMIN` vigente en la institución.
- Trazabilidad append-only inmutable en `app.audit_events`.
- Sin datos reales de menores en pruebas ni logs (uso estricto de fixtures sintéticos).

## Lista de Tareas

- [x] **T-QR-01**: Emisión y activación segura (RF-QR-01)
  - *Alcance:* Tabla `app.student_qr_credentials`, generación de token opaco PENDING, producción de PDF privado fuera de transacción y activación/revocación atómica.
  - *Criterio de aceptación:* TC-QR-01-P (solo se activa credencial cuyo PDF utilizable existe) y TC-QR-01-N (fallo al generar PDF no deja al alumno sin carnet previo por accidente; aislamiento multitenant y permisos ADMIN).
  - *Estado:* DONE. Evidencia en [control/evidencias/T-QR-01.md](file:///c:/Users/yaran/Documents/antigravity/AsitenciaEscolar3/control/evidencias/T-QR-01.md).

- [x] **T-QR-02**: Carnets individuales y lotes (RF-QR-02)
  - *Alcance:* Generación y reimpresión de PDFs privados individuales y en lote por sección.
  - *Criterio de aceptación:* TC-QR-02-P (carnet legible para puerta y aula) y TC-QR-02-N (descarga no autorizada o lote duplicado no genera credenciales extras).
  - *Estado:* DONE. Evidencia en [control/evidencias/T-QR-02.md](file:///c:/Users/yaran/Documents/antigravity/AsitenciaEscolar3/control/evidencias/T-QR-02.md).

- [x] **T-QR-03**: Revocación y reposición (RF-QR-03)
  - *Alcance:* Revocación inmediata con motivo formal y emisión de reposición con nuevo token opaco.
  - *Criterio de aceptación:* TC-QR-03-P (reposición invalida carnet anterior inmediatamente) y TC-QR-03-N (carnet revocado rechazado en puerta y aula al instante).
  - *Estado:* DONE. Evidencia en [control/evidencias/T-QR-03.md](file:///c:/Users/yaran/Documents/antigravity/AsitenciaEscolar3/control/evidencias/T-QR-03.md).

## Progreso y Cierre
- 2026-10-13: Creación de documento de tracking ODD para Bloque 05 Credenciales y Carnets QR e inicio de T-QR-01.
- 2026-10-13: T-QR-01 implementada y verificada (5 tests pasando en suite tests/integration/qr-cred-01.test.ts, 188 tests acumulados en 22 suites). Estado: DONE.
- 2026-10-13: T-QR-02 implementada y verificada (6 tests pasando en suite tests/integration/qr-cred-02.test.ts, 194 tests acumulados en 23 suites). Estado: DONE.
- 2026-10-13: T-QR-03 implementada y verificada (8 tests pasando en suite tests/integration/qr-cred-03.test.ts, 202 tests acumulados en 24 suites). Estado: DONE. Cierre completo del Bloque 05 Credenciales y Carnets QR.
