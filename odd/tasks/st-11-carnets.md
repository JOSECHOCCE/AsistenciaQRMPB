# ST-11 — Carnets y credenciales QR

Rama: `feature/fundacion-v3`. Tareas secuenciales: `T-UX-11-D` (DONE) → `T-UX-11-I` (en curso).
Ruta ODD: `T-UX-11-I` directa inline con verificación independiente obligatoria de seguridad/autorización/PDF (Risk item 2: auth/permisos/archivos privados/tokens QR opacos), pruebas enfocadas únicamente de backend (cero pruebas de frontend por directiva permanente del propietario).

## Specs

- S1 · `RF-QR-01` / `RF-QR-02` / `RF-QR-03`: listar estudiantes del padrón anual con estado de credencial (`PENDING`/`ACTIVE`/`REVOKED`/sin emitir), versión, fecha de emisión, artefacto PDF y lotes de impresión por sección; emitir credencial individual, emitir lote PDF por sección (`missing` sin rotar vigentes o `forceReissue` con motivo auditable ≥ 10 caracteres), descargar PDF privado individual o de lote, reponer y revocar con motivo auditable (≥ 10 caracteres).
- S2 · Integridad y seguridad: autorización `ADMIN` vigente + cuenta activa + sesión/MFA + origen JSON (CSRF) en mutaciones + `Idempotency-Key` en escrituras de negocio + bloqueo de tokens QR en URLs, respuestas JSON de listado/descarga o logs + descarga PDF privada con `Cache-Control: private, no-store`, `X-Content-Type-Options: nosniff`, `Content-Disposition: attachment` y validación de ruta/pertenencia al colegio + artefacto PDF real verificable y descargable.
- S3 · Diseño aprobado (`ST-11` revisión 02, 2026-11-24 «integralo»): integrada dentro de `/workspace` → `Estudiantes` como tercera pestaña (`Listado y fichas` · `Padrón de estudiantes` · `Carnets y credenciales`), conservando el carnet PVC CR-80 horizontal interactivo con escudo MPB, ondas Guilloché, área óptica QR, botón `Ampliar` y cero textos meta («Mueve el cursor…», «carnet 3D»).
- S4 · Estados específicos obligatorios: `PDF fallido`, credencial `PENDING`, carnet `REVOKED`, lote parcial, estudiante sin foto, conflicto concurrente (`409`), sin conexión, servicio no disponible (`503`), sesión vencida (`401`) y permiso denegado (`403`).

## Tasks

- [x] `T-UX-11-D` · S3 · Diseño ST-11 revisión 02 aprobado y cerrado (`DONE`, commit `893b906`).
- [x] `T-UX-11-I` · S1-S4 · Integrada ST-11 en `/workspace` (`0029376`) + 27/27 pruebas backend + verificación independiente **PASS** + aprobada por el propietario el 2026-11-24 (`DONE`).

## Log

- L1 — Selección del propietario (2026-11-23): «la 1» (iniciar `ST-11` — Carnets y credenciales QR como primer paso del núcleo operativo diario tras cerrar `T-STU-06`).
- L2 — Solicitud de mejora del propietario (2026-11-23): «como podemos mejorar esta parte . debe de ser impactatnte interactiv algo ccomo el lading».
- L3 — Revisión 02 (2026-11-23): carnet PVC CR-80 horizontal interactivo, patrón Guilloché, escudo MPB, zona óptica QR con barrido láser, doble validez Puerta/Aula y modal «Ampliar».
- L4 — Ajuste del propietario (2026-11-24): «te dije que no debe ir eso de mueve el cursor .. y donde estan las variates? de las otras pantallas ?». Retirados textos meta y enlazadas las demás pantallas.
- L5 — Aprobación e inicio de integración (2026-11-24): «integralo, recuerda corras test de frontend, trbja con el ecosistema de gentle ai» (recordatorio de regla permanente #8: cero pruebas de frontend; aplicar ODD + verificación independiente en `T-UX-11-I`).
