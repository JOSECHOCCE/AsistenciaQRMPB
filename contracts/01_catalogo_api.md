# Catálogo API fase 1

Generado desde el contrato; no sustituye reglas funcionales. Cada operación requiere pruebas positivas, negativas y autorización por objeto.

**Transición DEC-16:** este catálogo y los contratos de máquina describen la API técnica existente, que todavía incluye exenciones individuales. Su adaptación y compatibilidad permanecen pendientes; no interpretar esas operaciones como autorización para nuevas exenciones. Ver [ADR-14](../docs/adr/ADR-14.md).

| Operación | Método/ruta | Permiso | Requisitos | Entrada → salida |
|---|---|---|---|---|
| `login` | `POST /auth/login` | PUBLIC | RF-IAM-01 | LoginInput → SessionView |
| `logout` | `POST /auth/logout` | SELF | RF-IAM-01 | — → Ack |
| `getMe` | `GET /me` | AUTHENTICATED | RF-IAM-01 | — → SessionView |
| `getWorkspace` | `GET /workspace` | AUTHENTICATED | RNF-04, RNF-10, RF-IAM-01 | — → WorkspaceView |
| `invite` | `POST /invitations` | ADMIN | RF-IAM-02 | InviteInput → Ack |
| `acceptInvite` | `POST /invitations/accept` | PUBLIC | RF-IAM-02 | InviteAccept → Ack |
| `requestRecovery` | `POST /auth/recovery` | PUBLIC | RF-IAM-02 | RecoveryInput → Ack |
| `completeRecovery` | `POST /auth/recovery/complete` | PUBLIC | RF-IAM-02 | RecoveryComplete → Ack |
| `setupMfa` | `POST /auth/mfa/setup` | SELF | RF-IAM-04 | — → MfaSetup |
| `verifyMfa` | `POST /auth/mfa/verify` | SELF | RF-IAM-04 | MfaInput → Ack |
| `listAccounts` | `GET /accounts` | ADMIN | RF-IAM-03 | — → AccountPage |
| `updateAccount` | `PATCH /accounts/{id}` | ADMIN_MFA | RF-IAM-03 | AccountPatch → Account |
| `grantScope` | `POST /scope-grants` | ADMIN_MFA | RF-IAM-03 | ScopeGrantInput → ScopeGrant |
| `revokeScope` | `POST /scope-grants/{id}/revoke` | ADMIN_MFA | RF-IAM-03 | VersionedReason → Ack |
| `getConfig` | `GET /school/config` | ADMIN | RF-SCH-01 | — → SchoolConfig |
| `updateConfig` | `PATCH /school/config` | ADMIN_MFA | RF-SCH-01 | SchoolConfigInput → SchoolConfig |
| `listYears` | `GET /academic-years` | AUTHENTICATED | RF-SCH-01 | — → YearPage |
| `createYear` | `POST /academic-years` | ADMIN | RF-SCH-01 | YearInput → Year |
| `closeYear` | `POST /academic-years/{id}/close` | ADMIN_MFA | RF-STU-06 | VersionedReason → Ack |
| `listStructure` | `GET /structure` | SCOPED_READ | RF-SCH-01 | — → StructureItemPage |
| `createStructure` | `POST /structure` | ADMIN | RF-SCH-01, RF-SCH-02 | StructureInput → StructureItem |
| `listRoomAssignments` | `GET /room-assignments` | ADMIN | RF-SCH-02 | — → RoomAssignmentPage |
| `assignRoom` | `POST /room-assignments` | ADMIN | RF-SCH-02 | RoomAssignmentInput → Ack |
| `listAssignments` | `GET /assignments` | ADMIN_OR_SCOPED_TEACHER | RF-SCH-05 | — → AssignmentPage |
| `createAssignment` | `POST /assignments` | ADMIN | RF-SCH-05 | AssignmentInput → Assignment |
| `revokeAssignment` | `POST /assignments/{id}/revoke` | ADMIN | RF-SCH-05 | VersionedReason → Ack |
| `getCalendar` | `GET /calendar` | ADMIN_MFA | RF-SCH-04 | — → CalendarConfigurationView |
| `previewCalendarReconciliation` | `POST /calendar/reconciliation-preview` | ADMIN_MFA | RF-SCH-03, RF-SCH-04 | CalendarProposalInput → CalendarProposal |
| `commitCalendarReconciliation` | `POST /calendar/reconciliations` | ADMIN_MFA | RF-SCH-03, RF-SCH-04 | CalendarCommitInput → CalendarCommitResult |
| `listStudents` | `GET /students` | ADMIN_OR_SCOPED_READ | RF-STU-01 | — → StudentPage |
| `createStudent` | `POST /students` | ADMIN | RF-STU-01 | StudentInput → Student |
| `getStudent` | `GET /students/{id}` | OBJECT_READ | RF-STU-01 | — → Student |
| `updateStudent` | `PATCH /students/{id}` | ADMIN | RF-STU-01 | StudentPatch → Student |
| `deactivateStudent` | `POST /students/{id}/deactivate` | ADMIN | RF-STU-01 | VersionedReason → Ack |
| `uploadPhoto` | `POST /students/{id}/photos` | ADMIN | RF-STU-02 | BINARY → PhotoView |
| `getPhoto` | `GET /students/{id}/photo` | OBJECT_READ | RF-STU-02 | — → PhotoView |
| `getStudentPhotoContent` | `GET /students/{id}/photo/content` | ADMIN | RF-STU-02 | Vista vigente → BINARY |
| `createEnrollment` | `POST /enrollments` | ADMIN | RF-STU-03 | EnrollmentInput → Enrollment |
| `changeEnrollment` | `PATCH /enrollments/{id}` | ADMIN | RF-STU-03 | EnrollmentChange → Enrollment |
| `listEnrollmentHistory` | `GET /students/{id}/enrollments` | OBJECT_READ | RF-STU-03 | — → EnrollmentPage |
| `previewAnnualRosterDeletion` | `GET /roster/deletion?schoolId={id}&academicYearId={id}` | ADMIN_MFA | Solicitud del propietario | — → año, conteos y revisión firmada |
| `deleteAnnualRoster` | `POST /roster/deletion?schoolId={id}` | ADMIN_MFA | Solicitud del propietario | año, motivo y revisión firmada → conteos eliminados |
| `createUploadTicket` | `POST /uploads` | AUTHORIZED_PURPOSE | RF-STU-04, RF-COR-01 | UploadTicketInput → UploadTicket |
| `previewImport` | `POST /imports/preview` | ADMIN | RF-STU-04 | ImportPreviewInput → ImportPreview |
| `getImport` | `GET /imports/{id}` | ADMIN | RF-STU-04, RF-STU-05 | — → ImportPreview |
| `commitImport` | `POST /imports/{id}/commit` | ADMIN | RF-STU-05 | ImportCommit → Job |
| `previewPromotion` | `POST /promotions/preview` | ADMIN | RF-STU-06 | PromotionPreviewInput → ImportPreview |
| `commitPromotion` | `POST /promotions/{id}/commit` | ADMIN | RF-STU-06 | ImportCommit → Job |

**Transición DEC-19:** ST-06 consulta las asignaciones de asistencia, ST-07 importa identidad y asignación de sección en cada fila y ST-05 ejecuta `deactivateStudent`. Las entradas históricas `createEnrollment`, `changeEnrollment`, `previewPromotion` y `commitPromotion` quedan fuera del flujo objetivo de fase 1. `closeYear` conserva el cierre del año de asistencia. La adaptación de rutas y OpenAPI se realizará con la implementación; este catálogo aún lista los identificadores del contrato anterior.

El borrado anual requiere `Idempotency-Key`, el nombre exacto del año, un motivo y una revisión vigente. Elimina matrículas, asistencia y registros operativos relacionados del año; conserva la configuración del año, fichas compartidas, cuentas, auditorías, archivos exportados y copias de seguridad. Se rechaza cuando el alcance es ambiguo, hay una controversia, existe una política de retención aplicable o hay evidencia adjunta que requiere revisión.
| `listGuardians` | `GET /guardians` | ADMIN | RF-FAM-01 | — → GuardianPage |
| `createGuardian` | `POST /guardians` | ADMIN | RF-FAM-01 | GuardianInput → Guardian |
| `createGuardianLink` | `POST /guardian-links` | ADMIN | RF-FAM-01 | LinkInput → GuardianLink |
| `revokeGuardianLink` | `POST /guardian-links/{id}/revoke` | ADMIN | RF-FAM-01 | VersionedReason → Ack |
| `changeFamilyContact` | `PATCH /family/contact` | GUARDIAN_SELF | RF-FAM-02 | ContactChange → Ack |
| `verifyFamilyContact` | `POST /family/contact/verify` | GUARDIAN_SELF | RF-FAM-02 | ContactVerify → Ack |
| `issueCredential` | `POST /students/{id}/credentials` | ADMIN | RF-QR-01 | CredentialInput → Credential |
| `revokeCredential` | `POST /credentials/{id}/revoke` | ADMIN | RF-QR-03 | VersionedReason → Ack |
| `getCard` | `GET /credentials/{id}/card` | ADMIN | RF-QR-02 | — → FileView |
| `createCardBatch` | `POST /card-batches` | ADMIN | RF-QR-02 | BatchCardsInput → Job |
| `listGateDays` | `GET /gate/days` | GATE_SCOPE | RF-GAT-01 | — → GateDayPage |
| `createScanContext` | `POST /scan-contexts` | SCAN_SCOPE | RF-GAT-02, RF-CLA-03 | ScanContextInput → ScanContext |
| `endScanContext` | `POST /scan-contexts/{id}/end` | OWNER | RF-GAT-02 | — → Ack |
| `previewQr` | `POST /scan-previews` | SCAN_OWNER | RF-GAT-03, RF-CLA-03 | QrPreviewInput → ScanPreview |
| `previewManual` | `POST /manual-previews` | SCAN_OWNER | RF-GAT-05, RF-CLA-06 | ManualPreviewInput → ScanPreview |
| `cancelPreview` | `POST /scan-previews/{id}/cancel` | OWNER | RF-GAT-03, RF-CLA-03 | — → Ack |
| `confirmGate` | `POST /gate/confirm` | GATE_SCAN_OWNER | RF-GAT-04 | GateConfirmInput → AttendanceRecord |
| `listGateEntries` | `GET /gate/entries` | GATE_OR_TUTOR_SCOPE | RF-GAT-04 | — → AttendanceRecordPage |
| `getOperation` | `GET /operations/{operationKey}` | OWNER | RF-OPS-02 | — → Operation |
| `listClassSessions` | `GET /class/sessions` | CLASS_SCOPE | RF-CLA-01 | — → ClassSessionPage |
| `getClassSession` | `GET /class/sessions/{id}` | CLASS_SCOPE | RF-CLA-01 | — → ClassSession |
| `startClassSession` | `POST /class/sessions/{id}/start` | CLASS_START_SCOPE | RF-CLA-02 | SessionStart → ClassSession |
| `getClassRoster` | `GET /class/sessions/{id}/roster` | CLASS_SCOPE | RF-CLA-01 | — → StudentPage |
| `getClassResults` | `GET /class/sessions/{id}/results` | CLASS_SCOPE | RF-CLA-04 | — → AttendanceRecordPage |
| `confirmClass` | `POST /class/confirm` | CLASS_OWNER | RF-CLA-04, RF-CLA-05 | ConfirmInput → AttendanceRecord |
| `invalidateOpenResult` | `POST /class/results/{id}/invalidate` | CLASS_OWNER | RF-CLA-07 | VersionedReason → Ack |
| `previewClassClose` | `POST /class/sessions/{id}/close-preview` | CLASS_OWNER | RF-CLA-08 | SessionStart → ClosePreview |
| `closeClassSession` | `POST /class/sessions/{id}/close` | CLASS_OWNER | RF-CLA-09 | CloseInput → ClassSession |
| `requestTransfer` | `POST /class/sessions/{id}/transfers` | OWNER_OR_ADMIN | RF-CLA-10 | TransferInput → Transfer |
| `acceptTransfer` | `POST /class/transfers/{id}/accept` | TRANSFER_RECIPIENT | RF-CLA-10 | SessionStart → ClassSession |
| `takeOverSession` | `POST /class/sessions/{id}/takeover` | ADMIN_MFA | RF-CLA-10 | TransferInput → ClassSession |
| `previewClassReopen` | `POST /class/sessions/{id}/reopen-preview` | ADMIN_MFA | RF-CLA-12 | ReopenPreviewInput → ReopenPreview |
| `reopenClassSession` | `POST /class/sessions/{id}/reopen` | ADMIN_MFA | RF-CLA-12 | ReopenInput → ClassSession |
| `listCorrections` | `GET /corrections` | REQUESTER_OR_REVIEW_SCOPE | RF-COR-01 | — → CorrectionPage |
| `requestCorrection` | `POST /corrections` | SCOPED_REQUESTER | RF-COR-01, RF-GAT-07 | CorrectionInput → Correction |
| `decideCorrection` | `POST /corrections/{id}/decision` | ADMIN_OR_CLASS_TUTOR | RF-COR-02 | DecisionInput → Correction |
| `withdrawCorrection` | `POST /corrections/{id}/withdraw` | REQUESTER | RF-COR-01 | VersionedReason → Ack |
| `createExemption` | `POST /exemptions` | ADMIN_OR_CLASS_TUTOR | RF-COR-03 | ExemptionInput → Ack |
| `previewRosterAmendment` | `POST /class/sessions/{id}/roster-amendment-preview` | ADMIN_MFA | RF-COR-04 | RosterAmendmentInput → RosterAmendmentPreview |
| `commitRosterAmendment` | `POST /class/sessions/{id}/roster-amendments` | ADMIN_MFA | RF-COR-04 | RosterAmendmentCommit → ClassSession |
| `getSupervision` | `GET /supervision/sessions` | ADMIN_OR_TUTOR_SCOPE | RF-SUP-01, RF-SUP-02 | — → ClassSessionPage |
| `getGateDayOverview` | `GET /supervision/dashboard?channel=GATE&view=day` | ADMIN + MFA | Inicio de Administración | colegio y fecha → GateDayOverview |
| `listDiscrepancies` | `GET /discrepancies` | ADMIN_OR_TUTOR_SCOPE | RF-SUP-03 | — → DiscrepancyPage |
| `updateDiscrepancy` | `PATCH /discrepancies/{id}` | ADMIN_OR_TUTOR_SCOPE | RF-SUP-04 | DiscrepancyUpdate → Discrepancy |
| `getSessionHistory` | `GET /class/sessions/{id}/history` | ADMIN_OR_TUTOR_SCOPE | RF-SUP-05 | — → AuditEventPage |
| `listFamilyStudents` | `GET /family/students` | GUARDIAN | RF-POR-01 | — → StudentPage |
| `getFamilyToday` | `GET /family/students/{id}/today` | CURRENT_GUARDIAN_LINK | RF-POR-01 | — → DailyHistory |
| `getFamilySummary` | `GET /family/students/{id}/summary` | CURRENT_GUARDIAN_LINK | RF-POR-02 | — → SummaryPage |
| `getFamilyCalendar` | `GET /family/students/{id}/calendar` | CURRENT_GUARDIAN_LINK | RF-POR-03 | — → DailyHistoryPage |
| `getFamilyHistory` | `GET /family/students/{id}/history` | CURRENT_GUARDIAN_LINK | RF-POR-04 | — → DailyHistoryPage |
| `getReportSummary` | `GET /reports/summary` | ADMIN_OR_TUTOR_SCOPE | RF-REP-01, RF-REP-02 | — → SummaryPage |
| `createExport` | `POST /exports` | AUTHORIZED_EXPORT_SCOPE | RF-REP-03, RF-REP-04, RF-POR-04 | ExportInput → Job |
| `getExport` | `GET /exports/{id}` | CURRENT_EXPORT_SCOPE | RF-REP-03, RF-REP-04 | — → Job |
| `downloadExport` | `GET /exports/{id}/file` | CURRENT_EXPORT_SCOPE | RF-REP-03, RF-REP-04 | — → FileView |
| `listAudit` | `GET /audit-events` | ADMIN | RF-OPS-01 | — → AuditEventPage |
| `listJobs` | `GET /jobs` | ADMIN | RF-OPS-05 | — → JobPage |
| `retryJob` | `POST /jobs/{id}/retry` | ADMIN | RF-OPS-05 | VersionedReason → Job |
| `createPrivacyRequest` | `POST /privacy-requests` | ADMIN_OR_CURRENT_GUARDIAN_LINK | RF-OPS-06 | PrivacyRequestInput → PrivacyRequest |
| `decidePrivacyRequest` | `POST /privacy-requests/{id}/decision` | ADMIN_MFA | RF-OPS-06 | DecisionInput → PrivacyRequest |
| `previewRetention` | `POST /retention/dry-run` | ADMIN_MFA | RF-OPS-06 | RetentionDryRunInput → RetentionDryRun |
| `executeRetention` | `POST /retention/execute` | ADMIN_MFA | RF-OPS-06 | RetentionExecute → Job |
| `createIncident` | `POST /incidents` | STAFF_SCOPED | RF-OPS-09 | IncidentInput → Ack |
| `resolveIncident` | `POST /incidents/{id}/resolve` | ADMIN | RF-OPS-09 | VersionedReason → Ack |
| `runInternalJob` | `POST /internal/jobs/{jobName}` | SERVICE | RF-OPS-05, RF-GAT-06, RF-CLA-11 | — → Job |
| `liveness` | `GET /health/live` | PUBLIC | RF-OPS-09 | — → Health |
| `readiness` | `GET /health/ready` | SERVICE | RF-OPS-09 | — → Health |
| `updateYear` | `PATCH /academic-years/{id}` | ADMIN | RF-SCH-01 | YearPatch → Year |
| `updateStructure` | `PATCH /structure/{id}` | ADMIN | RF-SCH-01, RF-SCH-02 | StructurePatch → StructureItem |
| `endRoomAssignment` | `POST /room-assignments/{id}/end` | ADMIN | RF-SCH-02 | VersionedReason → Ack |
| `listSchedules` | `GET /schedules` | ADMIN_MFA | RF-SCH-03 | — → CalendarConfigurationView |
| `updateGuardian` | `PATCH /guardians/{id}` | ADMIN | RF-FAM-01 | GuardianPatch → Guardian |
| `listGuardianLinks` | `GET /guardian-links` | ADMIN | RF-FAM-01 | — → GuardianLinkPage |
| `getGateEntry` | `GET /gate/entries/{id}` | GATE_OR_TUTOR_OR_CURRENT_GUARDIAN_SCOPE | RF-GAT-04 | — → AttendanceRecord |
| `getClassResult` | `GET /class/results/{id}` | CLASS_OR_CURRENT_GUARDIAN_SCOPE | RF-CLA-04 | — → AttendanceRecord |
| `cancelTransfer` | `POST /class/transfers/{id}/cancel` | REQUESTER_OR_ADMIN | RF-CLA-10 | VersionedReason → Ack |
| `listExemptions` | `GET /exemptions` | ADMIN_OR_CLASS_TUTOR | RF-COR-03 | — → ExemptionPage |
| `revokeExemption` | `POST /exemptions/{id}/revoke` | ADMIN_OR_CLASS_TUTOR | RF-COR-03 | VersionedReason → Ack |
| `getReportDetail` | `GET /reports/attendance` | ADMIN_OR_TUTOR_SCOPE | RF-REP-02 | — → DailyHistoryPage |
| `listPrivacyRequests` | `GET /privacy-requests` | ADMIN_OR_REQUESTER | RF-OPS-06 | — → PrivacyRequestPage |
| `listRetentionPolicies` | `GET /retention/policies` | ADMIN | RF-OPS-06 | — → RetentionPolicyPage |
| `createRetentionPolicy` | `POST /retention/policies` | ADMIN_MFA | RF-OPS-06 | RetentionPolicyInput → RetentionPolicy |

Las consultas de listas aplican paginación y filtro por ámbito aunque no se muestre school_id como parámetro. No permitir que omitir un filtro amplíe permisos. El listado de estructura resuelve niveles/grados/turnos/secciones/salones/puntos de control. Un catálogo utilizado se desactiva, no se elimina en cascada. Extensiones requieren actualizar contrato, tareas y pruebas antes de implementación.


## Frontera HTTP ST-03

Los endpoints de estructura usan el prefijo `/api/v1` y el parámetro `schoolId`, reautorizado mediante la cookie `school_session` y membresía vigente. `GET /school/config` requiere ADMIN; los años requieren membresía vigente. `GET /structure` conserva SCOPED_READ: ADMIN consulta el colegio; personal consulta sus secciones vigentes, ancestros de catálogo, salones relacionados y puertas concedidas. Una membresía sin ámbito no amplía la lectura. La verificación MFA de ADMIN sigue docs/03.

`GET /room-assignments` admite `academicYearId`, `sectionId`, `cursor` y `limit` (1–100, predeterminado 50), retorna `{items,nextCursor}` e incluye `endedAt` nullable para conservar historia. Los listados de años y estructura también paginan. Una sección incluye opcionalmente `academicYearId` y `shiftId`; su identidad no es el salón físico. `PATCH /structure/{id}` requiere `kind` en query y mantiene `StructurePatch` en body. `active:false` conserva identidades, relaciones y auditoría; catálogos inactivos no reciben nuevos usos.

Cada escritura requiere JSON del mismo origen e `Idempotency-Key` UUID. La transacción incluye revalidación de cuenta/epoch/MFA/ADMIN, cambio, auditoría y resultado idempotente confirmado; una reversión no reserva claves pendientes. El hash canónico vincula método, ruta, contexto y body. Reintentar la misma clave y solicitud recupera el resultado; reutilizarla con datos distintos retorna `409 IDEMPOTENCY_CONFLICT`. Los endpoints de asignación/fin conservan `Ack`; el cliente recarga después del commit. Los bloqueos de escuela serializan conservadoramente estas escrituras; salones compartidos entre turnos diferentes siguen permitidos.

Años CLOSED rechazan edición, reapertura y cambios de sección/asignación (`YEAR_CLOSED`); el cierre revisado sigue en PromotionService. Otros conflictos seguros son `STRUCTURE_DUPLICATE`, `ROOM_OCCUPIED` y `VERSION_CONFLICT`. Todas las respuestas usan `Cache-Control: private, no-store`; los fallos usan `error.code/message/correlationId/retryable` y no exponen SQL ni se presentan como listas vacías.

## Frontera HTTP ST-04

`GET /calendar` y `GET /schedules` requieren `schoolId` y admiten `month` (`YYYY-MM`); retornan la misma vista de configuración, incluidos horarios vigentes, cambios programados e historia. Las cuatro operaciones exigen ADMIN vigente y MFA.

La vista previa recibe una fecha o un horario y la revisión esperada. Calcula el impacto real sin alterar asistencia. La confirmación recibe el identificador de la propuesta, la misma revisión y `confirmed: true`; retorna `{status: "OK", id, revision}` solo después del commit. Si hay jornadas o sesiones afectadas que requieren revisión, rechaza el cambio. Ambas escrituras exigen JSON del mismo origen e `Idempotency-Key` UUID y revalidan sesión, permisos y versión. Las fechas pasadas se consultan pero no se configuran. La auditoría conserva el autor, el instante y los estados anterior y posterior, sin exigir motivo escrito.

## Movimientos individuales del padrón anual (ST-06)

Requieren administración vigente, MFA e idempotencia. El año debe tener un padrón confirmado con matrículas importadas.

| Ruta | Operación |
| --- | --- |
| `POST /students/enrollments` | Incorpora desde `validFrom` al año y la sección elegidos. Recibe `studentId` o una ficha `student` nueva. La ficha nueva y su matrícula se guardan juntas. |
| `PATCH /students/enrollments/{id}` | Cambia a otra sección del mismo grado y año con `newSectionId`, `effectiveDate` y `expectedVersion`. Las jornadas con padrón fijado bloquean los traslados que las afectarían. |

## Frontera HTTP ST-10

Las rutas de `/api/v1/families` reciben `schoolId` y requieren sesión de Administración del colegio. Las escrituras requieren MFA, JSON del mismo origen e `Idempotency-Key` UUID.

| Método y ruta relativa | Solicitud y resultado |
|---|---|
| `GET /families` | Directorio del año lectivo con estudiantes, apoderados y vínculos. Incluye los niveles y grados de cada sección, la pista enmascarada de códigos vigentes y, con MFA, los metadatos de lotes disponibles. |
| `POST /families/links/{id}/revoke` | Versión del vínculo y motivo. Devuelve el vínculo revocado. |
| `PATCH /families/guardians/{id}/contact` | Versión del apoderado, motivo, `verified: true` y los datos de contacto modificados. Puede incluir el vínculo, su versión y la preferencia de contacto principal para ese estudiante. Devuelve `Ack` tras registrar la verificación institucional. |
| `POST /families/flyers/preview` | Año lectivo, nivel, grado, sección y modo de activación. Devuelve los estudiantes ordenados, la cantidad de páginas, los códigos pendientes que se reemplazarían y una huella de lo revisado. Requiere MFA y JSON del mismo origen. |
| `POST /families/flyers` | Selección revisada y `previewFingerprint`. Una matrícula o selección distinta devuelve `409 FLYER_PREVIEW_STALE` antes de emitir. La emisión puntual por estudiante sigue disponible. Devuelve un PDF A4 por lote con una página por estudiante. La misma clave de idempotencia recupera el PDF guardado. |
| `GET /families/flyers/{id}/pdf` | Descarga privada del PDF original de un lote vigente en el año actual. Requiere rol administrador del colegio y MFA. |
| `POST /families/codes/{id}/revoke` | Identificador del volante y motivo. Devuelve `Ack` si ese código seguía vigente y pendiente. |

`POST /api/v1/access/family-code` es la vía de alta de vínculos familiares. Usa el código de un solo uso y el contacto aportado por el apoderado. El código se envía en el cuerpo de la solicitud y la activación se limita al estudiante de ese volante. Las respuestas de ST-10 usan `Cache-Control: private, no-store`.

`POST /families/links` y los tres `POST /families/imports/{inspect,preview,commit}` están retirados. Una solicitud autorizada recibe `410 FAMILY_FLYER_REQUIRED` antes de procesar el cuerpo o resolver una clave de idempotencia.

## Inicio de Aula y exportación institucional

`POST /api/v1/classroom/sessions/{id}/start` inicia una lista planificada solo en su fecha escolar vigente. Fuera de esa fecha responde `409 CLASS_SESSION_DATE_MISMATCH`. Una consulta histórica conserva el estado de la lista.

`POST /api/v1/exports?schoolId={id}` recibe `format` (`PDF` o `CSV`), `context` (`GATE` o `CLASSROOM`), `from` y `to`. Los filtros opcionales `levelId`, `shiftId`, `sectionId` y `studentId` se intersectan dentro del colegio autorizado. Omitir los cuatro selecciona todo el colegio.

En PDF de Aula, una fecha lectiva anterior con estudiantes esperados y una lista que nunca se abrió se resume como «Lista no tomada» por sección y fecha. Se calcula para el reporte a partir del calendario y el padrón.

## Frontera HTTP de Portal familiar (ST-26)

Las rutas de `/api/v1/portal` reciben `schoolId` y requieren sesión vigente de cuenta con rol y perfil `GUARDIAN` activos en el colegio. Son estrictamente de solo lectura (`DEC-23`) y responden con `Cache-Control: private, no-store`, `Vary: Cookie`, `X-Content-Type-Options: nosniff` y `Referrer-Policy: no-referrer`.

| Ruta | Contrato |
|---|---|
| `GET /portal/profile` | Devuelve datos de contacto propios del apoderado, configuración de controles activos del colegio (`gateEnabled`, `classEnabled`) y lista de estudiantes con vínculo vigente. |
| `GET /portal/students/{id}/overview` | Recibe `schoolId` y `month` opcional (`YYYY-MM`). Revalida `CURRENT_GUARDIAN_LINK` antes de consultar al estudiante; devuelve `Hoy`, tira semanal, últimos registros, calendario del mes respetando sección histórica e interruptores Puerta/Aula, resumen mensual, hitos y notas públicas saneadas de justificaciones o correcciones aprobadas. |

Con `view=history`, la consulta admite `academicYearId` y devuelve los años con matrícula del estudiante en `history.years`. Toma el año vigente disponible por defecto. Si el año o el mes solicitado deja de estar disponible, devuelve la selección válida en `history.selectedYearId` y `month`. Los resultados de Puerta y Aula corresponden al año elegido.
