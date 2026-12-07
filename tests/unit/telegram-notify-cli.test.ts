import { describe, expect, it, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import { parseTelegramWorkerArgs } from '../../tools/telegram_notify_worker.js';
import { NotificationDispatcher } from '../../src/server/operations/notification_dispatcher.js';
import {
  createTelegramFetchTransport,
  TelegramNotificationChannel,
} from '../../src/server/operations/telegram_gate_worker.js';
import { ControlledTestClock } from '../../src/server/utils/clock.js';

describe('Telegram worker CLI, guardia Fase 1 y adaptador TelegramNotificationChannel', () => {
  it('valida argumentos CLI del worker de Telegram', () => {
    expect(parseTelegramWorkerArgs([])).toEqual({ help: false, once: false, limit: 20, pollMs: 3000 });
    expect(parseTelegramWorkerArgs(['--once', '--limit', '10', '--poll-ms', '5000'])).toEqual({
      help: false,
      once: true,
      limit: 10,
      pollMs: 5000,
    });
    expect(() => parseTelegramWorkerArgs(['--limit', '0'])).toThrow();
    expect(() => parseTelegramWorkerArgs(['--poll-ms', '500'])).toThrow();
    expect(() => parseTelegramWorkerArgs(['--desconocido'])).toThrow();
  });

  it('en Fase 1 bloquea TELEGRAM con DISABLED_IN_PHASE1 y 0 llamadas de red', async () => {
    const sendSpy = vi.fn();
    const channel = new TelegramNotificationChannel(
      { sendMessage: sendSpy },
      async () => 'Mensaje de prueba'
    );
    const dispatcher = new NotificationDispatcher({ phase: 1 }, [channel]);

    const res = await dispatcher.dispatch(
      {
        eventId: randomUUID(),
        eventType: 'GateEntryConfirmed.v1',
        schoolId: randomUUID(),
        occurredAt: '2026-12-07T12:00:00.000Z',
        aggregateType: 'GATE_ENTRY',
        aggregateId: randomUUID(),
      },
      {
        recipientId: randomUUID(),
        role: 'GUARDIAN',
        studentId: randomUUID(),
        destination: '900111222',
      },
      'TELEGRAM',
      'gate_entry_telegram_v1',
      'idem-tg-phase1'
    );

    expect(res.status).toBe('DISABLED_IN_PHASE1');
    expect(sendSpy).not.toHaveBeenCalled();
    expect(dispatcher.getNetworkCallCount()).toBe(0);
  });

  it('mapea respuestas 200, 403/400, 429 y fallos de red de Telegram Bot API', async () => {
    const clock = new ControlledTestClock(new Date('2026-12-07T12:45:00.000Z'));
    const baseEvent = {
      eventId: randomUUID(),
      eventType: 'GateEntryConfirmed.v1',
      schoolId: randomUUID(),
      occurredAt: '2026-12-07T12:44:00.000Z',
      aggregateType: 'GATE_ENTRY',
      aggregateId: randomUUID(),
    };
    const baseRecipient = {
      recipientId: randomUUID(),
      role: 'GUARDIAN' as const,
      studentId: randomUUID(),
      destination: '900111222',
    };

    const okTransport = createTelegramFetchTransport(
      { botToken: '123456:AAH_test_token_value_123456', apiBaseUrl: 'https://api.telegram.org' },
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ ok: true, result: { message_id: 777 } }), { status: 200 })
      ) as unknown as typeof fetch
    );
    const okChannel = new TelegramNotificationChannel(okTransport, async () => 'Ingreso OK', clock);
    const okRes = await okChannel.send(baseEvent, baseRecipient, 'v1', 'k1');
    expect(okRes.status).toBe('PROVIDER_ACCEPTED');
    expect(okRes.providerMessageId).toBe('777');

    const blockedTransport = createTelegramFetchTransport(
      { botToken: '123456:AAH_test_token_value_123456', apiBaseUrl: 'https://api.telegram.org' },
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ ok: false, error_code: 403, description: 'Forbidden: bot was blocked by the user' }), {
          status: 403,
        })
      ) as unknown as typeof fetch
    );
    const blockedChannel = new TelegramNotificationChannel(blockedTransport, async () => 'Ingreso', clock);
    const blockedRes = await blockedChannel.send(baseEvent, baseRecipient, 'v1', 'k2');
    expect(blockedRes.status).toBe('REJECTED');
    expect(blockedRes.errorCode).toBe('TELEGRAM_403');

    const rateTransport = createTelegramFetchTransport(
      { botToken: '123456:AAH_test_token_value_123456', apiBaseUrl: 'https://api.telegram.org' },
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ ok: false, error_code: 429, description: 'Too Many Requests' }), {
          status: 429,
        })
      ) as unknown as typeof fetch
    );
    const rateChannel = new TelegramNotificationChannel(rateTransport, async () => 'Ingreso', clock);
    const rateRes = await rateChannel.send(baseEvent, baseRecipient, 'v1', 'k3');
    expect(rateRes.status).toBe('FAILED');
    expect(rateRes.errorCode).toBe('TELEGRAM_429');

    const netChannel = new TelegramNotificationChannel(
      {
        sendMessage: async () => {
          throw new Error('ECONNRESET');
        },
      },
      async () => 'Ingreso',
      clock
    );
    const netRes = await netChannel.send(baseEvent, baseRecipient, 'v1', 'k4');
    expect(netRes.status).toBe('FAILED');
    expect(netRes.errorCode).toBe('TELEGRAM_NETWORK_ERROR');
  });
});
