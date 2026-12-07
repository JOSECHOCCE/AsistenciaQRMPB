# 17. Eventos y preparación de notificaciones fase 2

## 1. Fase 1 sí / fase 1 no

Sí: eventos persistidos junto al cambio de negocio, contratos versionados, consumidores internos idempotentes, historial consultable, vínculos verificados y puertos para proveedores. No: push, dispositivos suscritos, WhatsApp, SMS, correos de asistencia, recibos externos o promesas de tiempo real.

El historial familiar se consulta desde proyecciones autorizadas de asistencia. No crear falsas «notificaciones enviadas» para representar una fila del historial. El correo de invitación/recuperación es parte de identidad y usa su propia cola, prioridad y límites.

## 2. Sobre del evento

`eventId`, `eventType`, `schemaVersion`, `occurredAt`, `schoolId`, `aggregateType`, `aggregateId`, `aggregateVersion`, `correlationId`, `payload`. Payload mínimo con studentId, schoolDay y referencia de control cuando corresponde. Sin nombres, teléfonos, fotos, QR o sustentos. Cambios incompatibles crean nueva versión; consumidores ignoran/ponen en cuarentena versión no soportada, no interpretan arbitrariamente.

Eventos: GateEntryConfirmed.v1, GateEntryCorrected.v1, ClassroomAttendanceRecorded.v1, ClassroomSessionClosed.v1, ClassroomAttendanceCorrected.v1, ClassroomSessionReopened.v1, GuardianLinkRevoked.v1, AssignmentRevoked.v1, CalendarConfigurationCommitted.v1. El evento de calendario registra la propuesta, revisión y tipo del cambio sin incluir datos de estudiantes. El evento de cierre referencia sesión/ciclo, no replica un padrón completo con PII. Schemas en `contracts/eventos.schema.json`.

## 3. Transaccionalidad y replay

Insertar outbox en mismo commit de negocio; consumidores internos deduplican eventId. Claim con lease y fencing; backoff, límites, cola fallida y reintento manual auditado. No borrar eventos sin política de retención; no guardarlos ilimitadamente en plan gratuito. Recuperación de backup no reproduce envíos externos.

Al habilitar fase 2 se define `delivery_enabled_from` y eventos elegibles posteriores: no notificar meses de historial por activar el canal. Destinatarios y autorizaciones se verifican al despachar, no solo al crear evento. Revocar vínculo/canal cancela pendientes del destinatario. Estado/versiones se revisan para no enviar una ausencia corregida.

## 4. Política de mensajes propuesta para fase 2

Ingreso confirmado como aviso cotidiano principal; tardanza incluida en el mismo mensaje. Presencia en aula visible en portal, aviso adicional opcional. Ausencia de aula solo tras cierre válido y revisión de incidencias; discrepancia puerta/aula primero interna. Corrección de algo notificado genera actualización. Son propuestas por validar al activar fase 2, no canales construidos.

Seleccionar proveedor mediante adopción familiar, compatibilidad de dispositivos, costo total, privacidad, límites y prueba real. Estados PENDING, PROVIDER_ACCEPTED, DEVICE_DELIVERED solo con evidencia disponible, OPENED solo con medición legítima, FAILED, CANCELLED y EXPIRED; no confundir aceptación de proveedor con recepción/lectura.

## 5. Contrato de puerto futuro

`NotificationChannel.send(eventReference, recipientReference, templateVersion, idempotencyKey)` devuelve aceptación/error tipado, no «padre informado». Reintentos y deduplicación del proveedor cuando exista; entrega al menos una vez con mecanismos para reducir duplicados, nunca promesa exactly-once. Guardar preferencias/canales en módulo separado futuro.
