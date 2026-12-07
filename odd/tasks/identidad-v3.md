# Tareas de Identidad v3 — Sistema de Asistencia Escolar

**Feature:** Identidad v3 (`identidad-v3`)  
**Fecha de inicio:** 2026-10-13  
**Estado general:** DONE  
**Modo TDD:** ON (Vitest + PostgreSQL 18 real; pruebas previas, nuevas, total y archivos)  
**Ruta de implementación:** Direct / Organic Driven Development  

## Objetivo
Implementar el gobierno de identidad, autenticación individual, invitación y recuperación de credenciales, roles y permisos en tiempo real, revocación inmediata y autenticación reforzada MFA TOTP para administradores, según RF-IAM-01..04 y docs/03, docs/14.

## Restricciones y Reglas No Negociables
- Sesiones individuales firmadas (HMAC-SHA256) con invalidación instantánea por `session_epoch`.
- Aislamiento riguroso por colegio y sección; inmunidad absoluta a IDOR (un docente no accede ni autoriza secciones ajenas).
- Sin roles ni permisos confiados desde el cliente: resolución dinámica en tiempo real contra PostgreSQL.
- Invitaciones y recuperaciones mediante tokens uniuso con hash SHA-256 y TTL estricto.
- MFA obligatorio para administradores (`ADMIN`) mediante TOTP RFC 6238; acciones sensibles (`updateAccount` con roles) exigen `mfaVerified: true`.
- Recuperación de contraseña por autoservicio jamás suprime ni elude el requisito de MFA para cuentas con rol ADMIN.
- Auditoría inmutable append-only en `app.audit_events` para toda mutación de identidad y acceso.

## Lista de Tareas

- [x] **T-IAM-01**: Autenticación y sesión individual (RF-IAM-01)
  - *Alcance:* Login seguro con hash scrypt y comparación timingSafeEqual, emisión de cookie segura/token firmado, endpoint `/me` validando vigencia y session_epoch, logout con incremento atómico de epoch.
  - *Criterio de aceptación:* TC-IAM-01-P (login genera sesión válida de 8 horas) y TC-IAM-01-N (credenciales inválidas, cuenta inactiva o epoch caducado rechazan acceso).
  - *Evidencia:* [control/evidencias/T-IAM-01.md](../../control/evidencias/T-IAM-01.md). Commit: `7d4f982`. (55 tests pasando).

- [x] **T-IAM-02**: Invitación y recuperación (RF-IAM-02)
  - *Alcance:* Emisión de invitación por ADMIN con token uniuso (hash SHA-256) y TTL 72h; aceptación con contraseña robusta; solicitud y confirmación de recuperación de contraseña con invalidación inmediata de sesiones activas.
  - *Criterio de aceptación:* TC-IAM-02-P (invitación/recuperación consumida) y TC-IAM-02-N (reuso de token o tokens vencidos rechazados).
  - *Evidencia:* [control/evidencias/T-IAM-02.md](../../control/evidencias/T-IAM-02.md). Commit: `d80f395`. (65 tests pasando).

- [x] **T-IAM-03**: Roles, grants y revocación (RF-IAM-03)
  - *Alcance:* Migración 004 (`version` y `revoked_at` en `app.scope_grants`); operaciones `listAccounts`, `updateAccount` (control optimista de versiones), `grantScope`, `revokeScope` y método `canPerform` con resolución en tiempo real y aislamiento anti-IDOR.
  - *Criterio de aceptación:* TC-IAM-03-P (docente opera únicamente su sección autorizada) y TC-IAM-03-N (grant vencido o modificado en cliente no autoriza; revocación cesa acceso de inmediato).
  - *Evidencia:* [control/evidencias/T-IAM-03.md](../../control/evidencias/T-IAM-03.md). Commit: `c161138`. (73 tests pasando).

- [x] **T-IAM-04**: MFA y recuperación privilegiada (RF-IAM-04)
  - *Alcance:* Migración 005 (`app.account_mfa`, `app.mfa_enrollments`); generación y verificación TOTP RFC 6238 en Node.js crypto; salvaguarda `ADMIN_MFA` en `updateAccount`; garantía de retención de MFA tras recuperación.
  - *Criterio de aceptación:* TC-IAM-04-P (ADMIN verifica MFA y puede modificar roles) y TC-IAM-04-N (sesión sin MFA rechaza mutación de roles; recuperación no anula exigencia MFA).
  - *Evidencia:* [control/evidencias/T-IAM-04.md](../../control/evidencias/T-IAM-04.md). Commit: `de2a2cc`. (80 tests pasando).

## Progreso y Cierre
- 2026-10-13: Inicio e implementación de T-IAM-01 (Commit `7d4f982`).
- 2026-10-13: Implementación y cierre de T-IAM-02 (Commit `d80f395`).
- 2026-10-13: Implementación y cierre de T-IAM-03 (Commit `c161138`).
- 2026-10-13: Implementación y cierre de T-IAM-04 (Commit `de2a2cc`).
- **Estado final:** Bloque 01 Identidad completado al 100 % (4/4 tareas DONE, 80 tests pasando en 8 suites).
