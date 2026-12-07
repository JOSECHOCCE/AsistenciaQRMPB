# Tareas de Familias y Apoderados v3 — Sistema de Asistencia Escolar

**Feature:** Familias y Apoderados v3 (`familias-apoderados-v3`)  
**Fecha de inicio:** 2026-10-13  
**Estado general:** COMPLETED (2/2 tareas completadas) — BLOQUE 04 FINALIZADO  
**Modo TDD:** ON (Vitest + PostgreSQL 18.6 real; reporte continuo de 4 métricas)  
**Ruta de implementación:** Direct / Organic Driven Development  

## Objetivo
Gestionar los apoderados institucionales, verificación formal de parentesco/custodia y vínculos históricos con vigencia hacia estudiantes, asegurando acceso restringido exclusivamente a sus representados, soporte para múltiples hijos y múltiples tutores por alumno, y actualización segura de contactos verificados.

## Restricciones y Reglas No Negociables
- Saber nombre, DNI o código del estudiante NO autoriza vínculo ni crea acceso familiar.
- Creación y verificación de vínculos familiar-alumno es potestad exclusiva de administradores autorizados (ADMIN).
- Un apoderado puede consultar la información de varios estudiantes vinculados; un estudiante puede tener múltiples apoderados válidos simultáneos.
- Las cuentas de apoderado utilizan el rol GUARDIAN.
- Modificación de contacto propio requiere verificación y no altera vínculos, roles ni alcances de otros usuarios.
- Sin datos reales de menores en pruebas ni logs (uso estricto de fixtures sintéticos).
- Auditoría append-only inmutable en `app.audit_events` para toda mutación.

## Lista de Tareas

- [x] **T-FAM-01**: Vínculos verificados (RF-FAM-01)
  - *Alcance:* Tablas `app.guardians` y `app.guardian_student_links`, operaciones `listGuardians`, `createGuardian`, `updateGuardian`, `createGuardianLink`, `revokeGuardianLink`, `listGuardianLinks`.
  - *Criterio de aceptación:* TC-FAM-01-P (un apoderado consulta varios hijos y un alumno tiene varios vínculos válidos) y TC-FAM-01-N (saber DNI/código no crea vínculo, revocación auditada, permisos ADMIN).
  - *Estado:* DONE. Evidencia en [control/evidencias/T-FAM-01.md](file:///c:/Users/yaran/Documents/antigravity/AsitenciaEscolar3/control/evidencias/T-FAM-01.md). Commit 39ddca1.

- [x] **T-FAM-02**: Contactos y recuperación familiar (RF-FAM-02)
  - *Alcance:* Verificación y cambio de teléfono/email de contacto familiar con asistencia auditada. Operaciones `changeFamilyContact`, `verifyFamilyContact`.
  - *Criterio de aceptación:* TC-FAM-02-P (nuevo contacto se usa tras verificación) y TC-FAM-02-N (cambiar contacto no modifica vínculo ni permisos de otros).
  - *Estado:* DONE. Evidencia en [control/evidencias/T-FAM-02.md](file:///c:/Users/yaran/Documents/antigravity/AsitenciaEscolar3/control/evidencias/T-FAM-02.md).

## Progreso y Cierre
- 2026-10-13: Creación de documento de tracking ODD para Bloque 04 Familias y Apoderados e inicio de T-FAM-01.
- 2026-10-13: T-FAM-01 implementada y verificada (8 tests pasando en suite tests/integration/family-fam-01.test.ts, 175 tests acumulados en 20 suites). Estado: DONE (Commit 39ddca1).
- 2026-10-13: T-FAM-02 implementada y verificada (8 tests pasando en suite tests/integration/family-fam-02.test.ts, 183 tests acumulados en 21 suites). Bloque 04 Familias y Apoderados finalizado al 100 %. Estado: DONE.
