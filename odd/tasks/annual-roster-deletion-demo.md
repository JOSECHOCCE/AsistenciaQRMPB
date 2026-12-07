# Borrado del padrón anual y demostración

Rama de entrega: `codex/piloto-ci-cd`. Pruebas de backend sobre PostgreSQL aislado.

## Specs

- S1. «primero seria implementar eso del padron para eliminar y elimanr sus registros luego el padron 2026 hasta la fecha». La operación revisa el padrón del año seleccionado y elimina sus matrículas y registros de Puerta y Aula mediante confirmación administrativa. Los datos compartidos entre años conservan sus demás vínculos.
- S2. «diseñalo en figma» y «integralo». Integrar el diseño aprobado 468:123 con conteos reales, motivo y confirmación del año.
- S3. «todavia no prepares el historial, encarte primero d epunta a punta eso del borrado de padron, corre test que no involure a oros padrones». Postergar el padrón de demostración y verificar el borrado con otros padrones aislados.
- S4. «no verifiques ya en oracle apartir de ahora solo pushea». La entrega automatizada se publica en la rama de despliegue. La revisión y las pruebas se hacen localmente.

## Tasks

- [x] T1 · S1–S3 · Implementación inline y verificación independiente · 13 pruebas enfocadas y typecheck aprobados; commit `a7971f9`.
- [ ] T2 · Preparar padrón e historial sintéticos para la demostración · postergado por el propietario.

## Log

- L1. «primero seria implementar eso del padron para eliminar y elimanr sus registros luego el padron 2026 hasta la fecha».
- L2. «diseñalo en figma» y «integralo». Revisión aprobada en Figma, nodo 468:123.
- L3. La identidad del alumno y el apoderado puede vincular varios años. Las jornadas de Puerta se identifican por su padrón guardado y las de Aula por su sección anual. Eliminar el padrón no elimina la configuración completa del año.
- L4. «todavia no prepares el historial, encarte primero d epunta a punta eso del borrado de padron, corre test que no involure a oros padrones».
- L5. El borrado exige ADMIN con MFA, vista previa firmada, motivo y nombre exacto del año. Protege años superpuestos, retención, controversias y escaneos en uso; conserva identidades, exportaciones, auditorías y copias.
- L6. PostgreSQL sintético aislado: 11 pruebas de integración y 2 de límites HTTP aprobadas; typecheck aprobado. La revisión independiente detectó una corrección sin año inequívoco; fue reproducida, corregida y revalidada. RDD desactivado por preferencia global del usuario.
- L7. La operación toma bloqueos de escritura temporales sobre tablas compartidas durante su transacción; se cancela si no puede obtenerlos en cinco segundos.
- L8. Verificación: `vitest run tests/integration/annual-roster-deletion.test.ts tests/unit/roster-deletion-http.test.ts --reporter=dot` con PostgreSQL sintético aislado: 13/13; `tsc --noEmit --pretty false`: aprobado. El recorrido HTTP autenticado se probó contra PostgreSQL; no se ejecutaron pruebas de frontend ni revisión visual.
- L9. Reversión: revertir el commit de esta capacidad retira su endpoint, servicio, diálogo, botón y pruebas sin modificar otras funciones. Ninguna prueba utilizó ni eliminó datos del servidor real.
