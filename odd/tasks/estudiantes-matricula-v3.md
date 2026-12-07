# Tareas de Estudiantes y Matrícula v3 — Sistema de Asistencia Escolar

> Registro histórico del alcance verificado en octubre de 2026. DEC-19 define el padrón externo de asistencia y la adaptación pendiente de T-STU-03 a T-STU-05. Consultar el [alcance vigente](../../docs/adr/ADR-16.md) y el [estado actual](../../control/estado_implementacion.md).

**Feature:** Estudiantes y Matrícula v3 (`estudiantes-matricula-v3`)  
**Fecha de inicio:** 2026-10-13  
**Estado general:** COMPLETED (6/6 tareas completadas)  
**Modo TDD:** ON (Vitest + PostgreSQL 18.6 real; reporte continuo de 4 métricas)  
**Ruta de implementación:** Direct / Organic Driven Development  

## Objetivo
Gestionar el padrón oficial de estudiantes (~800 alumnos), ciclo de vida, privacidad de fotografías, matrículas históricas por sección sin mezcla de asistencias pasadas, importación masiva segura con preview/commit (CSV/XLSX) y proceso de promoción/cierre anual.

## Restricciones y Reglas No Negociables
- Código único de estudiante por colegio (ej. `EST-2026-0001`); no se permiten duplicados en la misma institución.
- Prohibido el borrado físico destructivo: desactivar impide nuevos registros de asistencia y conserva consulta histórica autorizada.
- Sin datos reales de menores en pruebas ni logs (uso estricto de fixtures sintéticos).
- Fotos privadas: remoción forzosa de metadatos EXIF, recodificación y entrega por URLs firmadas con vigencia breve.
- Matrícula histórica: vinculación por vigencia (`valid_from` a `valid_to`); traslados futuros no alteran ni mueven asistencias pasadas.
- Importación masiva segura: sanitización obligatoria contra macros/fórmulas (`=CMD()`), preview fila por fila con validación de altas/modificaciones/rechazos, y commit atómico idempotente.
- Promoción anual: simulación y aprobación sin copiar asistencias ni destruir historia del año anterior.
- Auditoría append-only inmutable en `app.audit_events` para toda mutación.

## Lista de Tareas

- [x] **T-STU-01**: Gestión de estudiantes y padrón (RF-STU-01)
  - *Alcance:* Tabla `app.students` (`code`, `given_names`, `family_names`, `document_type`, `document_number`, `status`, `version`). Operaciones `listStudents`, `createStudent`, `getStudent`, `updateStudent`, `deactivateStudent`.
  - *Criterio de aceptación:* TC-STU-01-P (creación, consulta, edición con versión y desactivación lógica conservando historia) y TC-STU-01-N (rechazo de código duplicado, edición obsoleta por concurrencia y falta de permisos ADMIN).
  - *Evidencia:* [control/evidencias/T-STU-01.md](../../control/evidencias/T-STU-01.md)
  - *Estado:* DONE.

- [x] **T-STU-02**: Fotografía privada (RF-STU-02)
  - *Alcance:* Tabla `app.student_photos`, subida segura, eliminación de EXIF, recodificación a thumbnail/objeto privado, URLs firmadas de vida corta. Operaciones `uploadPhoto`, `getSignedPhotoUrl`, `getPhotoByToken`, `getPhotoMetadata`.
  - *Criterio de aceptación:* TC-STU-02-P (foto visible solo por actor autorizado con URL breve) y TC-STU-02-N (rechazo de archivo malicioso, foto ajena o URL vencida).
  - *Evidencia:* [control/evidencias/T-STU-02.md](../../control/evidencias/T-STU-02.md)
  - *Estado:* DONE.

- [x] **T-STU-03**: Matrícula histórica (RF-STU-03)
  - *Alcance:* Tabla `app.enrollments` con rangos `valid_from` a `valid_to` sin solapamiento por alumno. Operaciones `createEnrollment`, `changeEnrollment`, `getEnrollmentAtDate`, `listEnrollmentHistory`.
  - *Criterio de aceptación:* TC-STU-03-P (traslado futuro no altera sesiones pasadas) y TC-STU-03-N (rechazo de matrícula solapada en mismo año o sección incompatible).
  - *Evidencia:* [control/evidencias/T-STU-03.md](../../control/evidencias/T-STU-03.md)
  - *Estado:* DONE.

- [x] **T-STU-04**: Preview de importación masiva (RF-STU-04)
  - *Alcance:* Tabla `app.import_jobs` y `app.import_rows`, subida de nómina CSV/XLSX, parseo seguro sin fórmulas/macros, validación fila por fila. Operaciones `createUploadTicket`, `previewImport`, `getImport`.
  - *Criterio de aceptación:* TC-STU-04-P (reporte reproducible de altas, cambios y rechazos por fila) y TC-STU-04-N (rechazo de macros, encabezados corruptos y cruces de escuela).
  - *Evidencia:* [control/evidencias/T-STU-04.md](../../control/evidencias/T-STU-04.md)
  - *Estado:* DONE.

- [x] **T-STU-05**: Commit de importación masiva (RF-STU-05)
  - *Alcance:* Confirmación del preview con inserción por lotes idempotente y revalidación de cambios concurrentes. Operaciones `commitImport`.
  - *Criterio de aceptación:* TC-STU-05-P (reintento idempotente no duplica alumnos) y TC-STU-05-N (bloqueo ante cambios posteriores al preview).
  - *Evidencia:* [control/evidencias/T-STU-05.md](../../control/evidencias/T-STU-05.md)
  - *Estado:* DONE.

- [x] **T-STU-06**: Promoción y cierre anual (RF-STU-06)
  - *Alcance:* Cierre de año lectivo y promoción masiva al siguiente año escolar con simulación y aprobación. Operaciones `closeYear`, `previewPromotion`, `commitPromotion`.
  - *Criterio de aceptación:* TC-STU-06-P (promoción genera nuevas matrículas conservando origen) y TC-STU-06-N (no copia asistencias ni borra año anterior).
  - *Evidencia:* [control/evidencias/T-STU-06.md](../../control/evidencias/T-STU-06.md)
  - *Estado:* DONE.

## Progreso y Cierre
- 2026-10-13: Creación de documento de tracking ODD para Bloque 03 Estudiantes y Matrícula e inicio de T-STU-01.
- 2026-10-13: Cierre exitoso y verificación de las 6 tareas del Bloque 03 (T-STU-01 a T-STU-06) con 167 pruebas pasando al 100% en PostgreSQL 18.6 real.
- 2026-11-23: Adaptación DEC-19 de `T-STU-03` completada y verificada de forma independiente (`047_enrollment_roster_integrity.sql`, `listRoster`, exclusión de desactivados en puerta/aula, protección de padrones fijados, autorización por objeto; 16/16 pruebas `T-STU-03` + 22/22 regresiones + revalidación independiente PASS).
- 2026-11-23: Adaptación DEC-19 de `T-STU-04` completada y verificada de forma independiente (`048_roster_import_dec19.sql`, `spreadsheet_parser.ts`, `previewRosterImport` con mapeo de columnas, totales por sección, `MATCH`/`DIFF`, protección de padrones fijados y hardening XLSX/ZIP/CSV; 13/13 pruebas `T-STU-04` + 7/7 regresión `T-STU-05` + `typecheck` + recheck independiente PASS).
- 2026-11-23: Adaptación DEC-19 de `T-STU-05` completada y verificada de forma independiente (`commitImport` atómico e idempotente para `ROSTER` con bloqueos `FOR UPDATE` + `pg_advisory_xact_lock` ordenados, `CREATE`/`MATCH`/`DIFF`/`REJECT`/ausentes, selección parcial validada y revalidación de año cerrado y padrones fijados; 11/11 pruebas `T-STU-05` + 13/13 regresión `T-STU-04` + `typecheck` + recheck independiente PASS).
- 2026-11-23: Adaptación DEC-19 de `T-STU-06` completada y verificada de forma independiente (`closeYear` con `expectedVersion`, `FOR UPDATE`, cuenta `ADMIN` activa revalidada dentro de la transacción, conservación histórica, bloqueo de escrituras de configuración/padrón en año cerrado e incorporación del año nuevo vía importación `ROSTER`; 11/11 pruebas `T-STU-06` + `typecheck` + recheck independiente PASS). Bloque 03 y backend Fase 1 al 100 % `DONE`.
