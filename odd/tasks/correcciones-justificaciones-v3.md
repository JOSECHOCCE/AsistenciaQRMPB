# Tareas de Correcciones, Justificaciones y Discrepancias v3 — Sistema de Asistencia Escolar

**Feature:** Correcciones, Justificaciones y Discrepancias v3 (`correcciones-justificaciones-v3`)
**Fecha de inicio:** 2026-10-14
**Estado general:** COMPLETED (4/4 tareas completadas)

## Specs
- **S1:** "Registrar intención de cambio/justificación con contexto, motivo y evidencia privada."
- **S2:** "Docente presenta llegada posterior y apoderado justificación de su hijo."
- **S3:** "Solicitud no altera asistencia antes de la decisión."
- **S4:** "Tutor resuelve aula de su sección y ADMIN ambos contextos, con versión y auditoría."
- **S5:** "Aprobar llegada cambia estado vigente solo del contexto solicitado."
- **S6:** "Autoaprobación, sección ajena o intento del tutor de editar puerta se rechaza."
- **S7:** "Exención previa por contexto; justificación conserva presencia/puntualidad."
- **S8:** "Ausencia justificada sigue en total de ausencias con desglose."
- **S9:** "Justificar no transforma tarde en puntual ni ausencia en presencia."
- **S10:** "Previsualizar impacto y reconciliar snapshot de una jornada ya abierta con ADMIN."
- **S11:** "Alta omitida se añade con historia de quién corrigió y por qué."
- **S12:** "Reimportación no sustituye silenciosamente padrón/cierres ni duplica alumno en dos aulas."

## Tasks
- T-COR-01 (S1-S3): Solicitudes posteriores al cierre (RF-COR-01) — Route: Direct inline — Status: DONE — Commit: a8c67c3
- T-COR-02 (S4-S6): Decisión de corrección (RF-COR-02) — Route: Direct inline — Status: DONE — Commit: 2604a57
- T-COR-03 (S7-S9): Exenciones y justificaciones (RF-COR-03) — Route: Direct inline — Status: DONE — Commit: 036a823
- T-COR-04 (S10-S12): Enmienda de padrón (RF-COR-04) — Route: Direct inline — Status: DONE — Commit: a842eea

## Log
- L1: "ok adelante" (autorización autónoma de ejecución en bloque para Asistencia Escolar v3).
