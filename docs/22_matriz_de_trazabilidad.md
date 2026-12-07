# 22. Matriz de trazabilidad

Cobertura de Fase 1 implementada y auditada en [T-REL-01](../control/evidencias/T-REL-01.md) con evidencia real en `control/evidencias/`. Requisitos, tareas y escenarios mantienen IDs estables; las superficies visuales reflejan la consolidación aprobada en [ADR-17](adr/ADR-17.md) (`DEC-20`), [ADR-19](adr/ADR-19.md) (`DEC-22`) y [ADR-20](adr/ADR-20.md) (`DEC-23`). Fase 2 (`RF-F2-01..05`) permanece `PENDING`.

| Requisito | Tarea principal y evidencia | Superficies y tareas visuales vigentes | Casos mínimos y estado | Fase |
|---|---|---|---|---|
| RF-IAM-01 | [T-IAM-01](../backlog/01_identidad.md) · [evidencia](../control/evidencias/T-IAM-01.md) | ST-01 / `T-UX-01-D` (`DONE`), `T-UX-01-I` (`REVIEW` visual) | TC-IAM-01-P / N · `DONE` (backend) / `REVIEW` (UI) | 1 |
| RF-IAM-02 | [T-IAM-02](../backlog/01_identidad.md) · [evidencia](../control/evidencias/T-IAM-02.md) | ST-02 / `T-UX-02-D` (`DONE`), `T-UX-02-I` (`REVIEW` SMTP real) | TC-IAM-02-P / N · `DONE` (backend) / `REVIEW` (SMTP real) | 1 |
| RF-IAM-03 | [T-IAM-03](../backlog/01_identidad.md) · [evidencia](../control/evidencias/T-IAM-03.md) | ST-08 / `T-UX-08-D` / `T-UX-08-I` (`DONE`, `DEC-22`) | TC-IAM-03-P / N · `DONE` | 1 |
| RF-IAM-04 | [T-IAM-04](../backlog/01_identidad.md) · [evidencia](../control/evidencias/T-IAM-04.md) | ST-02 / `T-UX-02-D` (`DONE`), `T-UX-02-I` (`REVIEW`) | TC-IAM-04-P / N · `DONE` (backend) / `REVIEW` (UI) | 1 |
| RF-SCH-01 | [T-SCH-01](../backlog/02_estructura.md) · [evidencia](../control/evidencias/T-SCH-01.md) | ST-03 / `T-UX-03-D` (`DONE`), `T-UX-03-I` (`REVIEW` visual) | TC-SCH-01-P / N · `DONE` (backend) / `REVIEW` (UI) | 1 |
| RF-SCH-02 | [T-SCH-02](../backlog/02_estructura.md) · [evidencia](../control/evidencias/T-SCH-02.md) | ST-03 / `T-UX-03-D` (`DONE`), `T-UX-03-I` (`REVIEW` visual) | TC-SCH-02-P / N · `DONE` (backend) / `REVIEW` (UI) | 1 |
| RF-SCH-03 | [T-SCH-03](../backlog/02_estructura.md) · [evidencia](../control/evidencias/T-SCH-03.md) | ST-04 / `T-UX-04-D` / `T-UX-04-I` (`DONE`, `DEC-17`) | TC-SCH-03-P / N · `DONE` | 1 |
| RF-SCH-04 | [T-SCH-04](../backlog/02_estructura.md) · [evidencia](../control/evidencias/T-SCH-04.md) | ST-04 / `T-UX-04-D` / `T-UX-04-I` (`DONE`) | TC-SCH-04-P / N · `DONE` | 1 |
| RF-SCH-05 | [T-SCH-05](../backlog/02_estructura.md) · [evidencia](../control/evidencias/T-SCH-05.md) | ST-08 / `T-UX-08-D` / `T-UX-08-I` (`DONE`; `ST-09` retirada por `DEC-22`) | TC-SCH-05-P / N · `DONE` | 1 |
| RF-STU-01 | [T-STU-01](../backlog/03_estudiantes.md) · [evidencia](../control/evidencias/T-STU-01.md) | ST-05 / `T-UX-05-D` / `T-UX-05-I` (`DONE`) | TC-STU-01-P / N · `DONE` | 1 |
| RF-STU-02 | [T-STU-02](../backlog/03_estudiantes.md) · [evidencia](../control/evidencias/T-STU-02.md) | ST-05 / `T-UX-05-D` / `T-UX-05-I` (`DONE`) | TC-STU-02-P / N · `DONE` | 1 |
| RF-STU-03 | [T-STU-03](../backlog/03_estudiantes.md) · [evidencia](../control/evidencias/T-STU-03.md) | ST-06 / `T-UX-06-D` / `T-UX-06-I` (`DONE`, `DEC-19`) | TC-STU-03-P / N · `DONE` | 1 |
| RF-STU-04 | [T-STU-04](../backlog/03_estudiantes.md) · [evidencia](../control/evidencias/T-STU-04.md) | ST-07 / `T-UX-07-D` / `T-UX-07-I` (`DONE`, `DEC-19`) | TC-STU-04-P / N · `DONE` | 1 |
| RF-STU-05 | [T-STU-05](../backlog/03_estudiantes.md) · [evidencia](../control/evidencias/T-STU-05.md) | ST-07 / `T-UX-07-D` / `T-UX-07-I` (`DONE`, `DEC-19`) | TC-STU-05-P / N · `DONE` | 1 |
| RF-STU-06 | [T-STU-06](../backlog/03_estudiantes.md) · [evidencia](../control/evidencias/T-STU-06.md) | ST-03 / Administración del año escolar (`DEC-19`) | TC-STU-06-P / N · `DONE` | 1 |
| RF-FAM-01 | [T-FAM-01](../backlog/04_familias.md) · [evidencia](../control/evidencias/T-FAM-01.md) | ST-10 / `T-UX-10-D` / `T-UX-10-I` (`DONE`, `DEC-23`) | TC-FAM-01-P / N · `DONE` | 1 |
| RF-FAM-02 | [T-FAM-02](../backlog/04_familias.md) · [evidencia](../control/evidencias/T-FAM-02.md) | ST-10 / `T-UX-10-D` / `T-UX-10-I` + ST-26 / `T-UX-26-D` / `T-UX-26-I` (`DONE`; `T-UX-29-D` / `T-UX-29-I` consolidadas por `DEC-20` + `DEC-23`) | TC-FAM-02-P / N · `DONE` | 1 |
| RF-QR-01 | [T-QR-01](../backlog/05_credenciales.md) · [evidencia](../control/evidencias/T-QR-01.md) | ST-11 / `T-UX-11-D` / `T-UX-11-I` (`DONE`) | TC-QR-01-P / N · `DONE` | 1 |
| RF-QR-02 | [T-QR-02](../backlog/05_credenciales.md) · [evidencia](../control/evidencias/T-QR-02.md) | ST-11 / `T-UX-11-D` / `T-UX-11-I` (`DONE`; `ST-32` retirada por `DEC-20`) | TC-QR-02-P / N · `DONE` | 1 |
| RF-QR-03 | [T-QR-03](../backlog/05_credenciales.md) · [evidencia](../control/evidencias/T-QR-03.md) | ST-11 / `T-UX-11-D` / `T-UX-11-I` (`DONE`) | TC-QR-03-P / N · `DONE` | 1 |
| RF-GAT-01 | [T-GAT-01](../backlog/06_puerta.md) · [evidencia](../control/evidencias/T-GAT-01.md) | ST-12 / `T-UX-12-D` / `T-UX-12-I` (`DONE`, `DEC-20`) | TC-GAT-01-P / N · `DONE` | 1 |
| RF-GAT-02 | [T-GAT-02](../backlog/06_puerta.md) · [evidencia](../control/evidencias/T-GAT-02.md) | ST-12 / `T-UX-12-D` / `T-UX-12-I` (`DONE`, `DEC-20`) | TC-GAT-02-P / N · `DONE` | 1 |
| RF-GAT-03 | [T-GAT-03](../backlog/06_puerta.md) · [evidencia](../control/evidencias/T-GAT-03.md) | ST-12 / `T-UX-12-D` / `T-UX-12-I` (`T-UX-13-D` / `T-UX-13-I` consolidadas en `ST-12`) | TC-GAT-03-P / N · `DONE` | 1 |
| RF-GAT-04 | [T-GAT-04](../backlog/06_puerta.md) · [evidencia](../control/evidencias/T-GAT-04.md) | ST-12 / `T-UX-12-D` / `T-UX-12-I` (`T-UX-13-D` / `T-UX-13-I` consolidadas en `ST-12`) | TC-GAT-04-P / N · `DONE` | 1 |
| RF-GAT-05 | [T-GAT-05](../backlog/06_puerta.md) · [evidencia](../control/evidencias/T-GAT-05.md) | ST-12 / `T-UX-12-D` / `T-UX-12-I` (`T-UX-13-D` / `T-UX-13-I` consolidadas en `ST-12`) | TC-GAT-05-P / N · `DONE` | 1 |
| RF-GAT-06 | [T-GAT-06](../backlog/06_puerta.md) · [evidencia](../control/evidencias/T-GAT-06.md) | ST-12 / `T-UX-12-D` / `T-UX-12-I` (`T-UX-14-D` / `T-UX-14-I` consolidadas en `ST-12`) | TC-GAT-06-P / N · `DONE` | 1 |
| RF-GAT-07 | [T-GAT-07](../backlog/06_puerta.md) · [evidencia](../control/evidencias/T-GAT-07.md) | ST-12 / `T-UX-12-D` / `T-UX-12-I` (`T-UX-14-D` / `T-UX-14-I` consolidadas en `ST-12`) | TC-GAT-07-P / N · `DONE` | 1 |
| RF-CLA-01 | [T-CLA-01](../backlog/07_aula.md) · [evidencia](../control/evidencias/T-CLA-01.md) | ST-15 / `T-UX-15-D` / `T-UX-15-I` (`DONE`, `DEC-20`) | TC-CLA-01-P / N · `DONE` | 1 |
| RF-CLA-02 | [T-CLA-02](../backlog/07_aula.md) · [evidencia](../control/evidencias/T-CLA-02.md) | ST-15 / `T-UX-15-D` / `T-UX-15-I` (`DONE`, `DEC-20`) | TC-CLA-02-P / N · `DONE` | 1 |
| RF-CLA-03 | [T-CLA-03](../backlog/07_aula.md) · [evidencia](../control/evidencias/T-CLA-03.md) | ST-15 / `T-UX-15-D` / `T-UX-15-I` (`T-UX-16-D` / `T-UX-16-I` consolidadas en `ST-15`) | TC-CLA-03-P / N · `DONE` | 1 |
| RF-CLA-04 | [T-CLA-04](../backlog/07_aula.md) · [evidencia](../control/evidencias/T-CLA-04.md) | ST-15 / `T-UX-15-D` / `T-UX-15-I` (`T-UX-16-D` / `T-UX-16-I` consolidadas en `ST-15`) | TC-CLA-04-P / N · `DONE` | 1 |
| RF-CLA-05 | [T-CLA-05](../backlog/07_aula.md) · [evidencia](../control/evidencias/T-CLA-05.md) | ST-15 / `T-UX-15-D` / `T-UX-15-I` (`T-UX-16-D` / `T-UX-16-I` consolidadas en `ST-15`, `DEC-18`) | TC-CLA-05-P / N · `DONE` | 1 |
| RF-CLA-06 | [T-CLA-06](../backlog/07_aula.md) · [evidencia](../control/evidencias/T-CLA-06.md) | ST-15 / `T-UX-15-D` / `T-UX-15-I` (`T-UX-17-D` / `T-UX-17-I` consolidadas en `ST-15`) | TC-CLA-06-P / N · `DONE` | 1 |
| RF-CLA-07 | [T-CLA-07](../backlog/07_aula.md) · [evidencia](../control/evidencias/T-CLA-07.md) | ST-15 / `T-UX-15-D` / `T-UX-15-I` (`T-UX-17-D` / `T-UX-17-I` consolidadas en `ST-15`) | TC-CLA-07-P / N · `DONE` | 1 |
| RF-CLA-08 | [T-CLA-08](../backlog/07_aula.md) · [evidencia](../control/evidencias/T-CLA-08.md) | ST-15 / `T-UX-15-D` / `T-UX-15-I` (`T-UX-18-D` / `T-UX-18-I` consolidadas en `ST-15`) | TC-CLA-08-P / N · `DONE` | 1 |
| RF-CLA-09 | [T-CLA-09](../backlog/07_aula.md) · [evidencia](../control/evidencias/T-CLA-09.md) | ST-15 / `T-UX-15-D` / `T-UX-15-I` (`T-UX-18-D` / `T-UX-18-I` y `T-UX-19-D` / `T-UX-19-I` consolidadas en `ST-15`) | TC-CLA-09-P / N · `DONE` | 1 |
| RF-CLA-10 | [T-CLA-10](../backlog/07_aula.md) · [evidencia](../control/evidencias/T-CLA-10.md) | ST-15 Monitor Admin / `T-UX-15-I` (`ST-20` retirada por `DEC-20`) | TC-CLA-10-P / N · `DONE` | 1 |
| RF-CLA-11 | [T-CLA-11](../backlog/07_aula.md) · [evidencia](../control/evidencias/T-CLA-11.md) | ST-15 / `T-UX-15-D` / `T-UX-15-I` (`T-UX-19-D` / `T-UX-19-I` consolidadas en `ST-15`, `DEC-18`) | TC-CLA-11-P / N · `DONE` | 1 |
| RF-CLA-12 | [T-CLA-12](../backlog/07_aula.md) · [evidencia](../control/evidencias/T-CLA-12.md) | ST-15 Monitor Admin / `T-UX-15-I` (`ST-22` retirada por `DEC-20`) | TC-CLA-12-P / N · `DONE` | 1 |
| RF-COR-01 | [T-COR-01](../backlog/08_correcciones.md) · [evidencia](../control/evidencias/T-COR-01.md) | ST-23 / `T-UX-23-D` / `T-UX-23-I` + ST-26 / `T-UX-26-D` / `T-UX-26-I` (`DEC-20` + `DEC-23`) | TC-COR-01-P / N · `DONE` | 1 |
| RF-COR-02 | [T-COR-02](../backlog/08_correcciones.md) · [evidencia](../control/evidencias/T-COR-02.md) | ST-23 / `T-UX-23-D` / `T-UX-23-I` (`T-UX-21-D` / `T-UX-21-I` consolidadas en `ST-23`) | TC-COR-02-P / N · `DONE` | 1 |
| RF-COR-03 | [T-COR-03](../backlog/08_correcciones.md) · [evidencia](../control/evidencias/T-COR-03.md) | ST-23 / `T-UX-23-D` / `T-UX-23-I` (sin exenciones individuales nuevas por `DEC-16`) | TC-COR-03-P / N · `DONE` | 1 |
| RF-COR-04 | [T-COR-04](../backlog/08_correcciones.md) · [evidencia](../control/evidencias/T-COR-04.md) | Backend transaccional auditado (`ST-22` retirada por `DEC-20`) | TC-COR-04-P / N · `DONE` | 1 |
| RF-SUP-01 | [T-SUP-01](../backlog/09_supervision.md) · [evidencia](../control/evidencias/T-SUP-01.md) | ST-23 / `T-UX-23-D` / `T-UX-23-I` (`DONE`) | TC-SUP-01-P / N · `DONE` | 1 |
| RF-SUP-02 | [T-SUP-02](../backlog/09_supervision.md) · [evidencia](../control/evidencias/T-SUP-02.md) | ST-23 / `T-UX-23-D` / `T-UX-23-I` (`T-UX-24-D` / `T-UX-24-I` consolidadas en `ST-23`, `DEC-22`) | TC-SUP-02-P / N · `DONE` | 1 |
| RF-SUP-03 | [T-SUP-03](../backlog/09_supervision.md) · [evidencia](../control/evidencias/T-SUP-03.md) | ST-23 / `T-UX-23-D` / `T-UX-23-I` (`T-UX-24-D` / `T-UX-24-I` consolidadas en `ST-23`) | TC-SUP-03-P / N · `DONE` | 1 |
| RF-SUP-04 | [T-SUP-04](../backlog/09_supervision.md) · [evidencia](../control/evidencias/T-SUP-04.md) | ST-23 / `T-UX-23-D` / `T-UX-23-I` (`T-UX-24-D` / `T-UX-24-I` consolidadas en `ST-23`) | TC-SUP-04-P / N · `DONE` | 1 |
| RF-SUP-05 | [T-SUP-05](../backlog/09_supervision.md) · [evidencia](../control/evidencias/T-SUP-05.md) | ST-15 / `T-UX-15-D` / `T-UX-15-I` (`T-UX-19-D` / `T-UX-19-I` consolidadas en `ST-15`) | TC-SUP-05-P / N · `DONE` | 1 |
| RF-POR-01 | [T-POR-01](../backlog/10_portal.md) · [evidencia](../control/evidencias/T-POR-01.md) | ST-26 / `T-UX-26-D` / `T-UX-26-I` (`DONE`) | TC-POR-01-P / N · `DONE` | 1 |
| RF-POR-02 | [T-POR-02](../backlog/10_portal.md) · [evidencia](../control/evidencias/T-POR-02.md) | ST-26 / `T-UX-26-D` / `T-UX-26-I` (`T-UX-27-D` / `T-UX-27-I` consolidadas en `ST-26`) | TC-POR-02-P / N · `DONE` | 1 |
| RF-POR-03 | [T-POR-03](../backlog/10_portal.md) · [evidencia](../control/evidencias/T-POR-03.md) | ST-26 / `T-UX-26-D` / `T-UX-26-I` (`T-UX-27-D` / `T-UX-27-I` consolidadas en `ST-26`) | TC-POR-03-P / N · `DONE` | 1 |
| RF-POR-04 | [T-POR-04](../backlog/10_portal.md) · [evidencia](../control/evidencias/T-POR-04.md) | ST-26 / `T-UX-26-D` / `T-UX-26-I` (`T-UX-28-D` / `T-UX-28-I` consolidadas en `ST-26`) | TC-POR-04-P / N · `DONE` | 1 |
| RF-REP-01 | [T-REP-01](../backlog/11_reportes.md) · [evidencia](../control/evidencias/T-REP-01.md) | ST-23 / `T-UX-23-D` / `T-UX-23-I` (`T-UX-25-D` / `T-UX-25-I` consolidadas en `ST-23`) | TC-REP-01-P / N · `DONE` | 1 |
| RF-REP-02 | [T-REP-02](../backlog/11_reportes.md) · [evidencia](../control/evidencias/T-REP-02.md) | ST-23 / `T-UX-23-D` / `T-UX-23-I` (`T-UX-25-D` / `T-UX-25-I` consolidadas en `ST-23`) | TC-REP-02-P / N · `DONE` | 1 |
| RF-REP-03 | [T-REP-03](../backlog/11_reportes.md) · [evidencia](../control/evidencias/T-REP-03.md) | ST-23 / `T-UX-23-D` / `T-UX-23-I` (`T-UX-25-D` / `T-UX-25-I` consolidadas en `ST-23`) | TC-REP-03-P / N · `DONE` | 1 |
| RF-REP-04 | [T-REP-04](../backlog/11_reportes.md) · [evidencia](../control/evidencias/T-REP-04.md) | ST-23 / `T-UX-23-D` / `T-UX-23-I` (`ST-32` retirada por `DEC-20`) | TC-REP-04-P / N · `DONE` | 1 |
| RF-OPS-01 | [T-OPS-01](../backlog/12_operacion.md) · [evidencia](../control/evidencias/T-OPS-01.md) | Backend / `/api/v1/audit-events` (`ST-30` retirada por `DEC-20`) | TC-OPS-01-P / N · `DONE` | 1 |
| RF-OPS-02 | [T-OPS-02](../backlog/12_operacion.md) · [evidencia](../control/evidencias/T-OPS-02.md) | Transversal / `/api/v1/operations/[operationKey]` | TC-OPS-02-P / N · `DONE` | 1 |
| RF-OPS-03 | [T-OPS-03](../backlog/12_operacion.md) · [evidencia](../control/evidencias/T-OPS-03.md) | Transversal / `OutboxService` en PostgreSQL | TC-OPS-03-P / N · `DONE` | 1 |
| RF-OPS-04 | [T-OPS-04](../backlog/12_operacion.md) · [evidencia](../control/evidencias/T-OPS-04.md) | Transversal / `NotificationDispatcher` (asistencia desactivada en Fase 1) | TC-OPS-04-P / N · `DONE` | 1 |
| RF-OPS-05 | [T-OPS-05](../backlog/12_operacion.md) · [evidencia](../control/evidencias/T-OPS-05.md) | Backend / jobs con leases y fencing (`ST-31` retirada por `DEC-20`) | TC-OPS-05-P / N · `DONE` | 1 |
| RF-OPS-06 | [T-OPS-06](../backlog/12_operacion.md) · [evidencia](../control/evidencias/T-OPS-06.md) | Backend / retención y privacidad (`ST-34` retirada por `DEC-20`) | TC-OPS-06-P / N · `DONE` | 1 |
| RF-OPS-07 | [T-OPS-07](../backlog/12_operacion.md) · [evidencia](../control/evidencias/T-OPS-07.md) | Backend / respaldos verificados (`ST-31` retirada por `DEC-20`) | TC-OPS-07-P / N · `DONE` | 1 |
| RF-OPS-08 | [T-OPS-08](../backlog/12_operacion.md) · [evidencia](../control/evidencias/T-OPS-08.md) | Backend / ensayos de restauración (`ST-31` retirada por `DEC-20`) | TC-OPS-08-P / N · `DONE` | 1 |
| RF-OPS-09 | [T-OPS-09](../backlog/12_operacion.md) · [evidencia](../control/evidencias/T-OPS-09.md) | ST-23 / `T-UX-23-D` / `T-UX-23-I` + monitoreo backend (`ST-31` retirada por `DEC-20`) | TC-OPS-09-P / N · `DONE` | 1 |
| RF-OPS-10 | [T-OPS-10](../backlog/12_operacion.md) · [evidencia](../control/evidencias/T-OPS-10.md) | Transversal / despliegue portable y migraciones | TC-OPS-10-P / N · `DONE` | 1 |
| RF-OPS-11 | [T-OPS-11](../backlog/12_operacion.md) · [evidencia](../control/evidencias/T-OPS-11.md) | Backend / transferencia operativa (`ST-33` retirada por `DEC-20`) | TC-OPS-11-P / N · `DONE` | 1 |
| RNF-01 | [T-NF-01](../backlog/13_calidad.md) · [evidencia](../control/evidencias/T-NF-01.md) | Transversal / integridad transaccional y concurrencia | TC-RNF-01-P / N · `DONE` | 1 |
| RNF-02 | [T-NF-02](../backlog/13_calidad.md) · [evidencia](../control/evidencias/T-NF-02.md) | ST-01 / `T-UX-01-D` + autorización por objeto en todas las rutas | TC-RNF-02-P / N · `DONE` | 1 |
| RNF-03 | [T-NF-03](../backlog/13_calidad.md) · [evidencia](../control/evidencias/T-NF-03.md) | Transversal / desempeño y capacidad | TC-RNF-03-P / N · `DONE` | 1 |
| RNF-04 | [T-NF-04](../backlog/13_calidad.md) · [evidencia](../control/evidencias/T-NF-04.md) | ST-00 / `T-UX-00-D` / `T-UX-00-I` (`ST-33` retirada por `DEC-20`) | TC-RNF-04-P / N · `DONE` | 1 |
| RNF-05 | [T-NF-05](../backlog/13_calidad.md) · [evidencia](../control/evidencias/T-NF-05.md) | Transversal / recuperación operativa e idempotencia | TC-RNF-05-P / N · `DONE` | 1 |
| RNF-06 | [T-NF-06](../backlog/13_calidad.md) · [evidencia](../control/evidencias/T-NF-06.md) | Transversal / privacidad y minimización de datos de menores | TC-RNF-06-P / N · `DONE` | 1 |
| RNF-07 | [T-NF-07](../backlog/13_calidad.md) · [evidencia](../control/evidencias/T-NF-07.md) | Transversal / mantenibilidad y contratos OpenAPI/Zod | TC-RNF-07-P / N · `DONE` | 1 |
| RNF-08 | [T-NF-08](../backlog/13_calidad.md) · [evidencia](../control/evidencias/T-NF-08.md) | Transversal / trazabilidad y `x-correlation-id` | TC-RNF-08-P / N · `DONE` | 1 |
| RNF-09 | [T-NF-09](../backlog/13_calidad.md) · [evidencia](../control/evidencias/T-NF-09.md) | Transversal / sostenibilidad de costos Fase 1 | TC-RNF-09-P / N · `DONE` | 1 |
| RNF-10 | [T-NF-10](../backlog/13_calidad.md) · [evidencia](../control/evidencias/T-NF-10.md) | ST-00 / `T-UX-00-D` / `T-UX-00-I` (`ST-32` retirada por `DEC-20`) | TC-RNF-10-P / N · `DONE` | 1 |
| RF-F2-01 | [T-F2-01](../backlog/16_fase2.md) | Fase 2 pendiente | TC-F2-01-P / N · `PENDING` | 2 |
| RF-F2-02 | [T-F2-02](../backlog/16_fase2.md) | Fase 2 pendiente | TC-F2-02-P / N · `PENDING` | 2 |
| RF-F2-03 | [T-F2-03](../backlog/16_fase2.md) | Fase 2 pendiente | TC-F2-03-P / N · `PENDING` | 2 |
| RF-F2-04 | [T-F2-04](../backlog/16_fase2.md) | Fase 2 pendiente | TC-F2-04-P / N · `PENDING` | 2 |
| RF-F2-05 | [T-F2-05](../backlog/16_fase2.md) | Fase 2 pendiente | TC-F2-05-P / N · `PENDING` | 2 |

## Control de cambios

Una modificación de regla actualiza documento fuente, contrato/modelo, requisitos, tareas, casos y aprobación visual afectada. Un número de tarea no demuestra cobertura; el cierre compara implementación y evidencia contra aceptación. No reutilizar IDs eliminados con significados nuevos.
