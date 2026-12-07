# 13. API y contratos verificables

## 1. Contrato canónico

[contracts/openapi.yaml](../contracts/openapi.yaml) contiene operaciones, modelos y errores de fase 1. [Catálogo legible](../contracts/01_catalogo_api.md) relaciona operación, permiso y requisito. No existe API de envío de notificaciones de asistencia en fase 1. Cambiar contratos requiere actualizar consumidores, pruebas y trazabilidad en la misma tarea.

Base `/api/v1`, JSON UTF-8. UUID identifica pero no autoriza. Actor/colegio/permisos se derivan de sesión validada, nunca del cuerpo. Rechazar campos inesperados en mutaciones sensibles. Fechas ISO, instantes UTC, mensajes españoles seguros. Listas por cursor, máximo 100 elementos; filtros y rangos validados en servidor.

## 2. Sesión y seguridad

Cookie de sesión HttpOnly, Secure y SameSite apropiado; protección CSRF/Origin en escrituras. Adaptador de identidad valida sesión vigente, no solo decodifica JWT. Login/recuperación/MFA según proveedor con contratos propios de la aplicación. Revalidar epoch/rol en operaciones críticas. Los endpoints internos de jobs usan identidad de servicio, nunca cookie de apoderado.

## 3. Idempotencia

Toda escritura de negocio usa `Idempotency-Key` UUID. La clave está ligada a actor y operationId; guardar hash canónico del cuerpo y parámetros relevantes. Misma clave/cuerpo devuelve resultado guardado; clave distinta que viola unicidad devuelve conflicto de negocio; misma clave con otro cuerpo devuelve 409 IDEMPOTENCY_MISMATCH. Solicitud aún procesándose devuelve 409 OPERATION_IN_PROGRESS con retryAfter; no ejecutar duplicado.

Consulta por clave que el cliente conoce ANTES de enviar: `GET /operations/{operationKey}?operationName=...`. No depender de un operationId recibido solo en una respuesta que podría perderse. Resultado PENDING/SUCCEEDED/FAILED y recurso autorizado; 404 no autoriza a inventar éxito. Conservar claves críticas al menos 7 días (DT); las restricciones de negocio duran más. Respuesta almacenada no contiene token QR ni URLs firmadas; esos recursos se vuelven a autorizar cuando haga falta.

## 4. Concurrencia optimista

`expectedVersion` requerido en edición, cierre, transferencia, decisiones y reapertura. 409 VERSION_CONFLICT devuelve versión actual solo si actor puede ver objeto. El cliente refresca y pide revisión cuando cambió el contenido; no reintenta la intención de corrección a ciegas.

## 5. Error común

`{error:{code,message,correlationId,retryable,details}}`. details solo errores seguros de campos, jamás SQL/JWT/token/datos de otro estudiante. 401 sesión inválida, 403 acción prohibida, 404 objeto no visible, 409 conflicto, 410 preview expirado, 422 validación, 429 límite, 503 dependencia no disponible.

Códigos mínimos: QR_INVALID, QR_REVOKED, PREVIEW_EXPIRED, WRONG_SECTION, WRONG_SHIFT, ALREADY_REGISTERED, SESSION_CLOSED, SESSION_NOT_OPEN, OWNER_CHANGED, CLOSE_PREVIEW_STALE, PENDING_SCAN_PREVIEW, REVIEW_REQUIRED, NON_SCHOOL_DAY, LINK_REVOKED, VERSION_CONFLICT, IDEMPOTENCY_MISMATCH, OPERATION_IN_PROGRESS.

## 6. Operaciones sensibles

Preview no registra; confirmación no acepta una clasificación arbitraria en AT_ARRIVAL. En ROLL_CALL recibe puntualidad declarada/observación bajo permiso y modo fijado. Cancelar preview no invalida asistencia ya comprometida. Cierre necesita closePreviewId y versión; no acepta desde UI una lista libre de ausentes. Solicitud de corrección expresa intención; solo endpoint de decisión autorizado cambia resultado.

En `/corrections`, GUARDIAN solo puede solicitar JUSTIFICATION para su estudiante vinculado y enviar `requestedChange: {}`. No puede proponer cambios de presencia, puntualidad, identidad o padrón mediante campos adicionales. El servidor valida permisos y campos por tipo; tutor solo decide CLASS de su sección, nunca GATE. `AttendanceRecord.state = PENDING_REVIEW` es un estado derivado de consulta: persistencia mantiene presencia y calidad por separado.

Calendario y horarios de ingreso: la vista previa registra la propuesta, la revisión y los conteos de impacto. La confirmación administrativa revalida la intención, el reloj escolar, los permisos y la revisión, y aplica el cambio en el mismo commit que la auditoría y el evento. Si existen controles afectados que requieren revisión, rechaza la confirmación sin modificar asistencia. No se configura una fecha pasada. La respuesta idempotente se recupera con la misma clave y solicitud.

Reportes/exportaciones y lecturas de fotos aplican mismo control por objeto que asistencia. Archivo privado: backend autoriza y emite URL firmada de vida corta; el acceso queda limitado por esa vigencia. Para revocación instantánea estricta usar proxy autenticado, no prometer revocar una URL ya firmada antes de vencer.

## 7. Consulta de auditoría — T-OPS-01

`listAudit` aplica el contrato de `GET /audit-events` en `AuditService`: sesión vigente, MFA verificado y rol ADMIN vigente del colegio comprobado en servidor. Devuelve exclusivamente `AuditEventPage`; no publica `details`, nombres ni otros campos internos. Los filtros `from` y `to` incluyen los días escolares completos en la zona del colegio. `objectId` limita el objeto; `limit` admite 1–100, con 50 por defecto. El cursor conserva la precisión temporal de PostgreSQL y queda vinculado al colegio y los filtros; cambiar esos filtros o enviar un cursor inválido produce 422.

La lectura no deduce un colegio para eventos históricos con `school_id NULL` a partir de vínculos actuales. Esos eventos se conservan, pero no aparecen en una consulta escolar. Tampoco se inventan identificadores de objeto o correlación históricos: una fila incompatible con el DTO produce 503 saneado, sin omitir evidencia silenciosamente.

La migración 029 protege cada INSERT, incluso SQL directo: reemplaza valores de claves de secretos, QR, JWT y fotos en JSON anidado; sanea texto con JWT, fotos data-URI y secuencias opacas de al menos 43 caracteres. Conserva hashes SHA-256 identificados como `tokenHash`, `checksum` o `sha256`, además de referencias privadas sin secretos. Si una correlación entrante falta o no es UUID, asigna una nueva correlación de servidor. No modifica filas históricas; sanea su texto al consultar. Esta política reconoce campos y formatos, no prueba el significado de texto arbitrario; los productores siguen obligados a emitir metadata mínima y nunca secretos.

La cuenta app conserva solo SELECT/INSERT sobre auditoría. `GET /api/v1/audit-events` usa la cookie contractual `school_session`, con `SESSION_SECRET` de servidor configurado (mínimo 32 caracteres), sesión vigente y MFA. Resuelve el colegio mediante los roles ADMIN vigentes de esa identidad: cero ámbitos devuelve 403 y más de uno devuelve 409 `SCHOOL_CONTEXT_REQUIRED`, sin elegir arbitrariamente ni aceptar autoridad desde cuerpo, query o headers. Los filtros inesperados/repetidos se rechazan con 422. Éxitos y errores son JSON canónico con correlación y `Cache-Control: private, no-store`. No hay interfaz visual en esta tarea.

## 8. Consulta de Reportes — ST-23

`GET /api/v1/supervision/report-data` requiere `schoolId`, `channel` (`GATE` o `CLASS`), sesión ADMIN con MFA y el control habilitado en ese colegio. Con `period` (`AAAA` o `AAAA-MM`) devuelve el calendario lectivo de lunes a viernes y las secciones del período, sin datos nominales. Si se omite, usa el mes actual o la última jornada disponible.

Con `schoolDay` (`AAAA-MM-DD`) devuelve el detalle del día. Puerta devuelve conteos por sección y agrega nombres y horas de ingreso al indicar `sectionId`. Aula requiere `sectionId` y devuelve el estado de la lista y su padrón registrado con horas UTC, si existe. Una lista histórica no iniciada nunca se interpreta como faltas individuales. La consulta es privada, sin caché y no crea sesiones ni modifica asistencia.

## 9. Exportación desde Reportes — ST-23

`GET /api/v1/exports/options` recibe `schoolId`, `context`, `from` y `to` y devuelve turnos, grados y secciones vigentes en el período, incluidos los catálogos históricos correspondientes. `POST /api/v1/exports/preview` recibe el mismo cuerpo que la generación y devuelve un resumen del alcance consultado. Ambos requieren ADMIN con MFA y el control habilitado. La vista previa no crea una exportación.

`POST /api/v1/exports` genera `PDF`, `XLSX` o `CSV` para `GATE` o `CLASSROOM`, con `Idempotency-Key` y un rango de hasta un año escolar. Todo el colegio se solicita sin filtros adicionales. Turno, Sección y Estudiante usan respectivamente `shiftId`, `sectionId` y `studentId`. El Excel contiene `Resumen`, `Detalle` y, si corresponde, `Listas no tomadas`. `GET /api/v1/exports/{id}/file` entrega el archivo binario al usuario autorizado que lo generó.
