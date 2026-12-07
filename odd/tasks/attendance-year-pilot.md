# Padrón del año vigente y ensayo de asistencia
Branch feature/fundacion-v3 · Delivery ask-on-risk · Runner Vitest (focused backend) and typecheck
Scope existing 2027 synthetic roster, Puerta, Aula and an isolated local rehearsal

## Specs
- S1. "HAZLO, Y EXPLICAME DE BUEVO COMO FUNCIONA EL SISTEMA A DETALLE ESO DE AO ELECTIVO COMO LEE LA PUERTA Y AULA O RECONOCE ESE PADRON Y NO OTROS , Y&#x20;" Puerta and Aula resolve the school date to one academic year. Only that year's effective enrollment may populate or start operational attendance. Preserve already recorded attendance and fixed rosters.
- S2. "2. **Hacer que la copia de prueba crea que hoy es 15 de marzo de 2027.** Así usamos los 810 estudiantes que ya cargaste y los carnés que ya emitiste. QUE ES LO QUE SE VA BUSCAR CON ESTO" Prepare a local rehearsal for March 15, 2027 with the 810 imported students and existing credentials. Explain what the rehearsal proves and how the shared year rule works.

## Tasks
- T1 · S1 · inline implementation after bounded explorer mapping · complete · 13fee47
- T2 · S2 · inline · complete · 72c24ec

## Log
- L1 (2026-12-02). HAZLO, Y EXPLICAME DE BUEVO COMO FUNCIONA EL SISTEMA A DETALLE ESO DE AO ELECTIVO COMO LEE LA PUERTA Y AULA O RECONOCE ESE PADRON Y NO OTROS , Y&#x20;

  2. **Hacer que la copia de prueba crea que hoy es 15 de marzo de 2027.** Así usamos los 810 estudiantes que ya cargaste y los carnés que ya emitiste. QUE ES LO QUE SE VA BUSCAR CON ESTO
- L2. Existing worktree changes take precedence. Prior read-only local checks showed that December 2 resolves 2027 with zero effective enrollments and six retained 2026 lists. March 15 resolves 2027 with 480 Primaria and 330 Secundaria. The mapping verified the need for both year-specific lookup and a guard on stale operational records. RDD is globally off. First forecast is approximately 350 authored lines across independent reviewable work units.
- L3 (2026-12-03). RED on an isolated PostgreSQL instance reproduced three failures: wrong-year Gate enrollment included, stale Gate day shown, and old Aula sections shown. Reused a single date-based year resolver. Both channels require an exact year before new attendance. Fixed rosters and recorded history remain in place. GREEN: 27/27 in gate-gat-01 and classroom-cla-02, three targeted Gate confirmation, Aula confirmation and calendar regressions passed, typecheck and scoped Git whitespace check passed.
- L4. Independent verification found a Gate lock-order inversion. A new test reproduced the PostgreSQL lock timeout. Gate now acquires the structure lock before the school row during opening, scanning and confirmation. Four focused checks and typecheck passed after correction. Independent recheck passed. Rollback boundary is the isolated operating-year code and its tests, without changes to stored attendance or schema.
- L5. The four rehearsal-clock tests failed before implementation and passed after it. Five existing clock checks and typecheck also passed. The attendance clock advances normally and is selectable only in development with an explicitly isolated loopback rehearsal database. Authentication uses the real clock. The source database contained unrelated rosters, so provisioning copied only the pilot school and its scoped reference data, staff accounts, QR records and planned Aula lists.
- L6. The rehearsal copy responds at http://127.0.0.1:3001/access. It was started on 2027-03-15 at 12:48 in Lima to use the 21 active Secundaria credentials in the pilot. Verified 480 and 330 eligible enrollments, both scheduled Gate shifts and 40 Aula sections with 810 students through the services. Extended the one synthetic admin role to the end of 2027 in the isolated copy because its original fixture expired in December 2026. Physical QR scanning is a remaining rehearsal action.
- L7. The independent reviewer identified a configuration edge case where the PostgreSQL driver could interpret URL query parameters as connection overrides. A new failure reproduced it, the rehearsal guard now rejects queries and fragments, and the recheck passed. Final evidence: 10/10 focused clock tests, typecheck, matching clock file in the running rehearsal copy and HTTP 200.

Set `ATTENDANCE_REHEARSAL_OFFSET_MS` to the desired clock start minus the actual current time in milliseconds before starting the isolated app. Use the `_attendance_rehearsal` database name for the dedicated local database. The rollback boundary is the optional runtime clock wiring and the isolated instance on port 3001.
