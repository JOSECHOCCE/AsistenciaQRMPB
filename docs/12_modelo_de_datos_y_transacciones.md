# 12. Modelo de datos y transacciones

> **Transición DEC-16:** este diccionario documenta el modelo técnico existente. Los campos y estados de exención individual que siguen descritos son legados y no representan el comportamiento objetivo para nuevas jornadas. La adaptación de esquema, contratos y código, así como el tratamiento de datos históricos, están pendientes; no se autoriza borrado ni reclasificación automática. Ver [ADR-14](adr/ADR-14.md).

> **Transición DEC-17:** el modelo existente conserva horas y referencias históricas de horario para aula. Los servicios locales ya rechazan crear o reemplazar estos horarios y no los asignan a listas nuevas en aula o supervisión; la revisión de otros contratos, la integración y la modalidad de puntualidad siguen pendientes. Ver [ADR-15](adr/ADR-15.md).

## 1. Convenciones

UUID internos. Toda entidad escolar incluye school_id y claves foráneas que impiden cruces de colegio. Instantes timestamptz; fechas escolares date; reloj DB/servidor. Versión entera en agregados editables. `deleted_at` solo donde tenga sentido; la historia de asistencia se rectifica, no elimina en cascada. Información de autorización separada del perfil editable.

## 2. Diccionario lógico

| Entidad | Campos específicos mínimos | Restricción/semántica |
|---|---|---|
| schools | id, name, timezone, status, version | Zona America/Lima configurada. |
| accounts | id, auth_provider, auth_subject, active, session_epoch | Unique proveedor+sujeto; sin password local si proveedor. |
| account_roles | account_id, school_id, role, valid_from/to | Cuatro roles; vigencias sin duplicados incompatibles. |
| scope_grants | account_id, permission, scope_type, scope_id, valid_from/to, granted_by, reason | Concesión explícita validada contra rol. |
| academic_years | name, start_date, end_date, status | Rango coherente. |
| levels/grades | code, name, level_id | Primaria/secundaria. |
| shifts | code, name, level_id | Mañana/tarde con reglas por nivel. |
| gate_points | code, name, active, version | Punto físico de ingreso; no crea una segunda asistencia diaria. |
| sections | academic_year_id, grade_id, shift_id, label, active | Unique año+grado+sección. |
| physical_rooms | code, description | No contiene padrón. |
| room_assignments | section_id, room_id, valid_from/to, shift_id | Sin solapamiento incompatible de salón/turno. |
| teacher_assignments | section_id, account_id, purpose, weekdays, valid_from/to | Registro previsto primera hora, sin cursos. |
| tutor_assignments | section_id, account_id, valid_from/to, assigned_by | Un tutor titular activo por sección como DT; suplencia explícita. |
| students | code, given_names, family_names, status, document_type/number opcional, version | Código único por colegio; sin borrado con historia. |
| student_photos | student_id, object_key, thumbnail_key, mime, checksum, version, status | Privadas y recodificadas. |
| enrollments | student_id, section_id, valid_from/to, status, version | Asignación anual del padrón externo para asistencia (DEC-19). Un grupo ordinario por alumno y fecha, con vigencias sin solapamiento. |
| guardians | account_id opcional, display_name, verified_contact | Puede existir antes de la invitación. |
| guardian_links | guardian_id, student_id, relationship, verified_by/at, valid_from/to, history_from, permissions | Único vínculo vigente; alcance de consulta explícito. |
| invitations | target, token_hash, expires_at, used_at, issuer | Token de un uso; no guardar secreto crudo. |
| schedule_versions | context GATE/CLASS, target_scope, effective_from/to, open_time, late_from, close_time, punctuality_mode, version | Versión fijada al iniciar control. |
| calendar_overrides | date/range, scope, kind, reason, version | Precedencia escuela→nivel/turno→sección definida y validada. |
| calendar_configuration_revisions/calendar_configuration_proposals | school_id, revision; actor_id, input, before_state, impact, expires_at, result | Vista previa y confirmación idempotente de fecha u horario. Se revalida el impacto y se rechazan cambios que requieren revisión; se preserva la historia. |
| exemptions | student_id, dates, context, reason, approved_by, evidence_key | Estructura existente de legado; sin exenciones individuales nuevas según DEC-16. |
| qr_credentials | student_id, token_hash, state, issued/expires/revoked_at, version | Índice único parcial ACTIVE por alumno. |
| card_artifacts | credential_id, object_key, checksum, design_revision, state | PDF privado; activación después del artefacto. |
| gate_days | date, shift_id, state, quality_status, schedule_version_id, version | Unique colegio+fecha+turno. |
| gate_expected | gate_day_id, student_id, enrollment_snapshot, exempt, reason | Unique jornada+alumno. |
| gate_entries | gate_day_id, gate_point_id, student_id, observed_at, recorded_at, effective_arrival_at, time_source, punctuality, justification, method, actor_id, status, version | Unique alumno+fecha+turno para registro vigente; INVALIDATED conserva evento. |
| class_sessions | section_id, school_day, state, quality_status, owner_id, ownership_version, opened_by/at, closed_by/at, schedule_version_id, roster_version, closure_cycle, version | Unique colegio+sección+fecha. |
| class_roster | session_id, student_id, enrollment_snapshot, expected, exempt, amendment_id | Snapshot versionado; unique sesión+alumno. |
| class_results | session_id, student_id, school_day, presence, punctuality, justification, recorded_at, effective_arrival_at, time_source, method, actor_id, version | Unique colegio+alumno+fecha; ABSENT/EXEMPT sin llegada. |
| scan_contexts | actor_id, context, gate_point_id si GATE, gate_day_id/class_session_id, last_activity, ended_at | Exactamente un contexto destino. |
| scan_previews | scan_context_id, student_id, credential_id/version, observed_at, expires_at, state, ownership_version, result_id, version | Un PENDING por contexto de escaneo; destino fijado. |
| close_previews | session_id, session_version, roster_version, counts, absent_ids_hash, expires_at, consumed_at | Resumen de cierre no es cierre. |
| reopen_previews | session_id, session_version, new_owner_id, reason, impact_snapshot, expires_at, consumed_at | Confirmación vinculada al impacto revisado; sin cambios de dueño/afectados desde cliente. |
| session_transfers | session_id, from/to, reason, state, requested/accepted_at | Receptor acepta; ADMIN puede forzar con auditoría. |
| closure_history | session_id, cycle, counts, closed_by/at, reopened_by/at, reason | Conserva ciclos, no sobrescribe. |
| correction_requests | context, target/student/day, type, requested_change, expected_version, reason, status, requested/decided_by/at, evidence_key | Decisión una sola vez; ámbito revalidado. |
| attendance_events | context, aggregate_id/version, event_type, minimal_before/after, actor_id, occurred_at, reason | Append-only aplicación. |
| discrepancy_cases | student_id, school_day, type, source_versions, status, assigned_to, resolution | Unique caso activo de mismo tipo/fecha. |
| idempotency_records | actor_id, operation_name, key, request_hash, state, http_status, resource_id, safe_response, expires_at | Unique actor+operación+clave. |
| outbox_events | event_id, type, schema_version, aggregate_id/version, occurred_at, payload, available_at | Event ID único; sin QR/fotos. |
| event_deliveries | event_id, consumer, state, attempts, lease_owner, lease_until, fencing_token, next_attempt | Unique evento+consumidor; fase1 internos. |
| import_jobs/rows | kind, file_key, fingerprint, mapping, status, results, row_key, committed_at | Idempotencia por fila y job. |
| export_jobs | actor_id, scope, filters, state, object_key, expires_at | Revalidar permiso al descargar. |
| audit_events | actor, action, object, reason, correlation_id, occurred_at | Sin modificación por cuenta de app. |
| privacy_requests/retention_policies | requester, type, scope, approved_policy, status, decision, executed_at | Dry-run y aprobación antes de purgar. |
| operational_incidents/job_runs | kind, scope/time, state, checkpoint, lease, owner, resolution | Salud y contingencia, sin fabricar ausencias. |

`notifications`, `device_subscriptions`, `channel_preferences` y recibos externos son fase 2; no crear tablas vacías fingiendo que el canal está implementado. Contratos preparatorios están en documento 17.

## 3. Restricciones e índices

CHECK de enums y tiempos; FKs compuestas por school_id; constraints de no solapamiento en matrícula/asignaciones críticas usando rangos/EXCLUDE o alternativa transaccional demostrada. Unique en sesión diaria, resultado de aula diario, ingreso vigente, token activo y evento+consumidor. Preview puede referenciar resultado conservado tras limpieza; no borrar idempotencia necesaria por FK accidental.

Índices principales: entries(colegio,fecha,turno), results(colegio,fecha,sección), resultados por estudiante/fecha, asignaciones por actor/vigencia, vínculos por guardian/vigencia, previews por contexto/estado, requests por sección/estado, jobs por próximo intento y auditoría por objeto/fecha. Medir tamaño completo con índices y planes reales.

## 4. Orden transaccional

1. Reservar clave idempotente (INSERT único; esperar/releer conflicto).
2. Bloquear agregado de control: gate_day o class_session. En operaciones que impliquen más de uno, orden por tipo estable y UUID ascendente.
3. Bloquear scan_context/preview o close_preview y filas de alumno/credencial necesarias, en orden estable.
4. Revalidar actor/propiedad, permisos, contexto, matrícula, revocación, estado y versión.
5. Escribir resultado/eventos/outbox/auditoría y respuesta idempotente.
6. Commit; responder. Sin HTTP externo, generación PDF ni subida Storage dentro.

Revocación de carnet bloquea credencial; confirmación también bloquea/consulta la misma fila para serializar. Revocación que gana primero impide confirmar. Confirmación que ya ganó permanece histórica. Todos los caminos usan un orden documentado; probar concurrencia con DB real y reintento acotado de deadlocks.

## 5. Cierre vs registro

La fila class_session es el punto común de exclusión. Confirmar incrementa versión; cierre exige versión del resumen. El cierre crea ausentes y registra CLOSED en un único commit. Si se cae antes de commit, rollback conserva OPEN y pendientes; si se cae después, consulta idempotente recupera CLOSED. Estados CLOSING no deben quedar expuestos indefinidamente: límite operacional y reconciliación desde evidencia de transacción.

## 6. Workers y leases

Claim atómico con UPDATE condicional/RETURNING o FOR UPDATE SKIP LOCKED. Aumentar fencing_token y exigirlo al confirmar resultado; un worker con lease vencido no confirma por encima del nuevo. Consumidores internos idempotentes por event_id y versión. Entrega externa futura será al menos una vez, no garantía exactly-once. TTL de limpieza distinto de TTL de validez; limpieza jamás determina si se acepta preview.
