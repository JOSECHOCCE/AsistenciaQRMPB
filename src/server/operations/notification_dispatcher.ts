import { Clock, SystemClock } from '../utils/clock.js';
import {
  NotificationChannel,
  NotificationChannelType,
  NotificationEventReference,
  NotificationPolicyConfig,
  NotificationRecipientReference,
  NotificationSendResult,
} from '../contracts/notifications.js';

/**
 * Eventos normativos de asistencia escolar (docs/17 §2).
 */
export const ATTENDANCE_EVENT_TYPES = [
  'GateEntryConfirmed.v1',
  'GateEntryCorrected.v1',
  'ClassroomAttendanceRecorded.v1',
  'ClassroomSessionClosed.v1',
  'ClassroomAttendanceCorrected.v1',
  'ClassroomSessionReopened.v1',
] as const;

export class NotificationDispatcher {
  private channels = new Map<NotificationChannelType, NotificationChannel>();
  private networkCallCount = 0;

  constructor(
    private policy: NotificationPolicyConfig = { phase: 1 },
    channels: NotificationChannel[] = [],
    private clock: Clock = new SystemClock()
  ) {
    for (const ch of channels) {
      this.channels.set(ch.channelType, ch);
    }
  }

  /**
   * Registra o reemplaza un canal de notificación.
   */
  registerChannel(channel: NotificationChannel): void {
    this.channels.set(channel.channelType, channel);
  }

  /**
   * Actualiza la configuración de política (ej. cambio a Fase 2 o fijación de delivery_enabled_from).
   */
  setPolicy(policy: NotificationPolicyConfig): void {
    this.policy = policy;
  }

  /**
   * Verifica si los avisos automáticos externos de asistencia escolar están habilitados.
   * Conforme a ADR-12 y docs/17 §1: en Fase 1 SIEMPRE retorna false.
   */
  isAttendanceNotificationEnabled(): boolean {
    return this.policy.phase === 2;
  }

  /**
   * Retorna el número de llamadas a red externa efectuadas por el despachador.
   */
  getNetworkCallCount(): number {
    return this.networkCallCount;
  }

  /**
   * Despacha una notificación aplicando las reglas estrictas de Fase 1 y Fase 2 (RF-OPS-04, docs/17, ADR-12).
   */
  async dispatch(
    eventReference: NotificationEventReference,
    recipientReference: NotificationRecipientReference,
    channelType: NotificationChannelType,
    templateVersion: string,
    idempotencyKey: string
  ): Promise<NotificationSendResult> {
    const nowStr = this.clock.now().toISOString();

    // 1. REGLA INVARIANTE FASE 1 (RF-OPS-04, ADR-12, docs/01, docs/17 §1):
    // Ausencia de canales externos de asistencia en Fase 1 (sin SMS, WhatsApp ni Push).
    const isAttendanceEvent = ATTENDANCE_EVENT_TYPES.includes(
      eventReference.eventType as any
    );

    if (this.policy.phase === 1) {
      if (
        isAttendanceEvent ||
        channelType === 'SMS' ||
        channelType === 'WHATSAPP' ||
        channelType === 'PUSH' ||
        channelType === 'TELEGRAM'
      ) {
        return {
          status: 'DISABLED_IN_PHASE1',
          channelType,
          sentAt: nowStr,
          errorMessage:
            'Los canales externos de notificación de asistencia escolar están deshabilitados en Fase 1 (ADR-12, docs/17 §1).',
        };
      }
    }

    // 2. REGLA FASE 2: Prevención de replay histórico masivo (docs/17 §3):
    // "Al habilitar fase 2 se define delivery_enabled_from y eventos elegibles posteriores: no notificar meses de historial por activar el canal."
    if (this.policy.deliveryEnabledFrom) {
      const eventTime = new Date(eventReference.occurredAt);
      if (eventTime < this.policy.deliveryEnabledFrom) {
        return {
          status: 'REJECTED',
          channelType,
          sentAt: nowStr,
          errorMessage:
            'Evento anterior a delivery_enabled_from descartado para evitar replay masivo de historial (docs/17 §3).',
        };
      }
    }

    // 3. Verificar estado en política y obtener canal configurado
    if (
      this.policy.activeChannels &&
      !this.policy.activeChannels.includes(channelType)
    ) {
      return {
        status: 'FAILED',
        channelType,
        sentAt: nowStr,
        errorCode: 'CHANNEL_INACTIVE',
        errorMessage: `El canal de notificación ${channelType} no está activo según la política actual.`,
      };
    }

    const channel = this.channels.get(channelType);
    if (!channel) {
      return {
        status: 'FAILED',
        channelType,
        sentAt: nowStr,
        errorCode: 'CHANNEL_NOT_REGISTERED',
        errorMessage: `El canal de notificación ${channelType} no se encuentra registrado en el despachador.`,
      };
    }

    // 4. Delegar al puerto del canal con idempotencia y registrar llamada de red
    this.networkCallCount++;
    return await channel.send(
      eventReference,
      recipientReference,
      templateVersion,
      idempotencyKey
    );
  }
}
