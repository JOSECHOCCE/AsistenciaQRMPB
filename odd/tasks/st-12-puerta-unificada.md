# ST-12 — Control de puerta unificado (DEC-20)

Tareas: `T-UX-12-D` (`DONE`, `b2a12c1`) → `T-UX-12-I` (`DONE`, integración `/workspace` + `/api/v1/gate/*` + migración `049` interruptores Puerta/Aula).

## Specs

- S1 · `RF-GAT-01`..`07` + `DEC-16` + `DEC-20`: consola unificada de Puerta con selección de punto y turno autorizado, visor óptico con decodificación local y bloqueo antisustitución, mesa lateral de verificación fotográfica y confirmación con TTL de 30 s y reloj del servidor (`Puntual` / `Tardanza`), búsqueda manual sin carnet con motivo auditable, y pestaña integrada de ingresos del día (`NO_ENTRY` al cierre sin afectar aula) y excepciones posteriores.
- S2 · Variantes obligatorias por URL (`?estado=...`): `escaneando`, `preview`, `tardanza`, `confirmado`, `identidad-dudosa`, `qr-revocado`, `turno-equivocado`, `duplicado`, `preview-vencido`, `sin-camara`, `permiso-camara`, `jornada-cerrada`, `no-lectivo`, `ingresos-dia`, `sin-conexion`, `timeout`, `servidor`, `sesion-vencida`, `sin-permiso`.
- S3 · Estándar visual del propietario: marco institucional de 5 secciones (`Asistencia`), alto contraste exterior en visor óptico, números tabulares, cero avisos meta («Mueve el cursor…»), cero nombres inventados de menores y cero pruebas de frontend.

## Tasks

- [x] `T-UX-12-D` · S1-S3 · Inline · Revisión 01 aprobada en `public/design/st-12/` (`b2a12c1`, `DONE`).
- [x] `T-UX-12-I` · S1-S3 · Inline + verificador independiente (`a388a268-3cfc-460b-a1a3-bc578cdec91e`, Pasada 2 `PASS`) · Integrada en `/workspace` + `/api/v1/gate/*` + migración `049` (`DONE`, [evidencia](../../control/evidencias/T-UX-12-I.md)).

## Log

- L1 — Autorización del propietario (2026-11-24): «1 ADELANTE Y GUARDA ESA DSCION EN ENGRAM» (`DEC-20`: unificar Puerta `ST-12+13+14` como Pantalla 1 de 6) + «si recuerda que debe impactar, lo mas novedoso, profesional». Preparada Revisión 01 en `public/design/st-12/` sin correr pruebas de frontend ni hacer commit hasta aprobación.
- L2 — Aprobación e instrucción permanente del propietario (2026-11-24): «ya implementalo, y agrega esta regla o nose guardalo porque es algo importante, CUANDO SE IMPLEMENTE TODO AHI RECIEN SE VERA SI AS PANTALLAS SON ADECUADAS O SI SE TIENE QUE MJORAR NOSE SI ME ENTIENDES MAS ADELNATE AREMOS UNA SIMULACION DE DATASET». `T-UX-12-D` cerrada en `b2a12c1`.
- L3 — Implementación y cierre `T-UX-12-I` (2026-11-24): observada RED en `tests/unit/gate-http.test.ts`, aplicada migración `049` (ensayada `down`/`up`), endurecido `GateService` + `gate_http.ts` + 14 rutas `/api/v1/gate/*` + `WorkspaceService` (`gateEnabled`/`classEnabled`) + `public/workspace/gate.js`/`gate.css`/`workspace.js`. Verificador independiente de seguridad reportó 4 `ALTA`, 2 `MEDIA` y 2 `BAJA` en Pasada 1; todos remediados y revalidados en Pasada 2 con dictamen global `PASS` (74/74 pruebas backend: 6 `gate-http` + 62 `gate-gat-01..07` + 6 `workspace-context`, `typecheck` PASS, `node --check` PASS, cero pruebas de frontend). Cerrada directamente en `DONE`.
