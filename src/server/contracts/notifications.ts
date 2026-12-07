import { z } from 'zod';

/**
 * Tipos de canales de notificación (RF-OPS-04, docs/17, ADR-12, ADR-20).
 * En Fase 1 los canales externos de asistencia (SMS, WHATSAPP, PUSH, TELEGRAM) están deshabilitados.
 */
export const NotificationChannelTypeSchema = z.enum([
  'SMS',
  'WHATSAPP',
  'PUSH',
  'EMAIL',
  'TELEGRAM',
]);
export type NotificationChannelType = z.infer<typeof NotificationChannelTypeSchema>;

/**
 * Estados del resultado de envío tipado según docs/17 §4 y §5.
 * Jamás promete "padre informado" o entrega exactly-once.
 */
export const NotificationSendResultStatusSchema = z.enum([
  'PROVIDER_ACCEPTED',
  'DEVICE_DELIVERED',
  'FAILED',
  'REJECTED',
  'DISABLED_IN_PHASE1',
  'EXPIRED',
]);
export type NotificationSendResultStatus = z.infer<
  typeof NotificationSendResultStatusSchema
>;

/**
 * Referencia del evento de dominio de origen.
 */
export const NotificationEventReferenceSchema = z
  .object({
    eventId: z.string().uuid(),
    eventType: z.string(),
    schoolId: z.string().uuid(),
    occurredAt: z.string(),
    aggregateType: z.string(),
    aggregateId: z.string().uuid(),
  })
  .strict();
export type NotificationEventReference = z.infer<
  typeof NotificationEventReferenceSchema
>;

/**
 * Referencia del destinatario (apoderado, personal).
 */
export const NotificationRecipientReferenceSchema = z
  .object({
    recipientId: z.string().uuid(),
    role: z.enum(['GUARDIAN', 'STAFF', 'ADMIN']),
    studentId: z.string().uuid().optional(),
    destination: z.string().optional(), // Teléfono E.164, token push o email
  })
  .strict();
export type NotificationRecipientReference = z.infer<
  typeof NotificationRecipientReferenceSchema
>;

/**
 * Resultado estructurado del envío por el canal.
 */
export const NotificationSendResultSchema = z
  .object({
    status: NotificationSendResultStatusSchema,
    channelType: NotificationChannelTypeSchema,
    providerMessageId: z.string().optional(),
    errorCode: z.string().optional(),
    errorMessage: z.string().optional(),
    sentAt: z.string(),
  })
  .strict();
export type NotificationSendResult = z.infer<typeof NotificationSendResultSchema>;

/**
 * Contrato de puerto futuro de canal de notificación (docs/17 §5).
 * NotificationChannel.send(eventReference, recipientReference, templateVersion, idempotencyKey)
 * Devuelve aceptación/error tipado.
 */
export interface NotificationChannel {
  readonly channelType: NotificationChannelType;

  send(
    eventReference: NotificationEventReference,
    recipientReference: NotificationRecipientReference,
    templateVersion: string,
    idempotencyKey: string
  ): Promise<NotificationSendResult>;
}

/**
 * Configuración de política de notificaciones y fases (Fase 1 vs Fase 2).
 */
export interface NotificationPolicyConfig {
  /**
   * Fase del producto (1: sin canales externos de asistencia; 2: canales activados)
   */
  phase: 1 | 2;

  /**
   * En Fase 2: fecha/hora a partir de la cual se procesan envíos.
   * Eventos con occurredAt < deliveryEnabledFrom son descartados para evitar replay masivo histórico.
   */
  deliveryEnabledFrom?: Date;

  /**
   * Canales activos permitidos para despacho.
   */
  activeChannels?: NotificationChannelType[];
}
