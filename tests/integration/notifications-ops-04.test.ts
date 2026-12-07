import { describe, it, expect, beforeEach } from 'vitest';
import { randomUUID } from 'node:crypto';
import { getAppPool } from '../../src/server/db/pool.js';
import { ControlledTestClock } from '../../src/server/utils/clock.js';
import { AuthService } from '../../src/server/auth/auth_service.js';
import { FamilyPortalService } from '../../src/server/families/family_portal_service.js';
import { OutboxService } from '../../src/server/operations/outbox_service.js';
import {
  NotificationChannel,
  NotificationChannelType,
  NotificationEventReference,
  NotificationRecipientReference,
  NotificationSendResult,
} from '../../src/server/contracts/notifications.js';
import {
  NotificationDispatcher,
  ATTENDANCE_EVENT_TYPES,
} from '../../src/server/operations/notification_dispatcher.js';

const pool = getAppPool();

/**
 * Canal espía para verificar llamadas a red externa (docs/17 §5).
 */
class SpyExternalNotificationChannel implements NotificationChannel {
  public callCount = 0;
  public lastIdempotencyKey?: string;
  public calls: Array<{
    eventRef: NotificationEventReference;
    recipientRef: NotificationRecipientReference;
    templateVersion: string;
    idempotencyKey: string;
  }> = [];

  constructor(public readonly channelType: NotificationChannelType) {}

  async send(
    eventReference: NotificationEventReference,
    recipientReference: NotificationRecipientReference,
    templateVersion: string,
    idempotencyKey: string
  ): Promise<NotificationSendResult> {
    this.callCount++;
    this.lastIdempotencyKey = idempotencyKey;
    this.calls.push({
      eventRef: eventReference,
      recipientRef: recipientReference,
      templateVersion,
      idempotencyKey,
    });

    return {
      status: 'PROVIDER_ACCEPTED',
      channelType: this.channelType,
      providerMessageId: `msg-${randomUUID()}`,
      sentAt: new Date().toISOString(),
    };
  }
}

describe('T-OPS-04: Separación de notificaciones futuras y comportamiento en Fase 1 (RF-OPS-04, TC-OPS-04-P/N)', () => {
  let clock: ControlledTestClock;
  let authService: AuthService;
  let familyPortalService: FamilyPortalService;
  let outboxService: OutboxService;

  let schoolId: string;
  let adminAccountId: string;
  let teacherAccountId: string;
  let guardianAccountId: string;
  let studentId: string;
  let sectionId: string;
  let academicYearId: string;

  async function createAccount(
    email: string,
    role: string,
    gNames: string,
    fNames: string
  ) {
    const passwordHash = authService.hashPassword('Pass1234!');
    const res = await pool.query(
      `INSERT INTO app.accounts (
         auth_provider, auth_subject, email, given_names, family_names, active, session_epoch, password_hash
       ) VALUES ('LOCAL', $1, $1, $2, $3, TRUE, 1, $4)
       ON CONFLICT (auth_provider, auth_subject) DO UPDATE
         SET email = EXCLUDED.email, given_names = EXCLUDED.given_names, family_names = EXCLUDED.family_names,
             password_hash = EXCLUDED.password_hash, active = TRUE
       RETURNING id`,
      [email, gNames, fNames, passwordHash]
    );
    const id = res.rows[0].id;
    await pool.query(`DELETE FROM app.account_roles WHERE account_id = $1`, [id]);
    await pool.query(
      `INSERT INTO app.account_roles (account_id, school_id, role, valid_from)
       VALUES ($1, $2, $3, '2026-01-01')`,
      [id, schoolId, role]
    );
    return id;
  }

  beforeEach(async () => {
    clock = new ControlledTestClock(new Date('2026-10-15T08:00:00.000Z'));
    authService = new AuthService(pool, clock);
    outboxService = new OutboxService(pool);
    familyPortalService = new FamilyPortalService(pool, clock);

    // 1. Colegio base
    const schoolRes = await pool.query(
      `INSERT INTO app.schools (name, timezone, status)
       VALUES ('Colegio República del Perú', 'America/Lima', 'ACTIVE')
       RETURNING id`
    );
    schoolId = schoolRes.rows[0].id;

    adminAccountId = await createAccount(
      `admin-${randomUUID().substring(0, 8)}@colegio.edu.pe`,
      'ADMIN',
      'Director',
      'Institucional'
    );

    teacherAccountId = await createAccount(
      `docente-${randomUUID().substring(0, 8)}@colegio.edu.pe`,
      'TEACHER',
      'Profesor',
      'Tutor'
    );

    guardianAccountId = await createAccount(
      `apoderado-${randomUUID().substring(0, 8)}@familia.pe`,
      'GUARDIAN',
      'Juan',
      'Pérez'
    );

    // 2. Estructura escolar y sección
    const yearRes = await pool.query(
      `INSERT INTO app.academic_years (school_id, name, start_date, end_date, status)
       VALUES ($1, 'Año 2026', '2026-03-01', '2026-12-20', 'ACTIVE')
       RETURNING id`,
      [schoolId]
    );
    academicYearId = yearRes.rows[0].id;

    const levelRes = await pool.query(
      `INSERT INTO app.levels (school_id, name, code)
       VALUES ($1, 'Primaria', 'PRI')
       RETURNING id`,
      [schoolId]
    );
    const levelId = levelRes.rows[0].id;

    const shiftRes = await pool.query(
      `INSERT INTO app.shifts (school_id, level_id, code, name)
       VALUES ($1, $2, 'MAN', 'Mañana')
       RETURNING id`,
      [schoolId, levelId]
    );
    const shiftId = shiftRes.rows[0].id;

    const gradeRes = await pool.query(
      `INSERT INTO app.grades (school_id, level_id, code, name)
       VALUES ($1, $2, '1G', '1° Grado')
       RETURNING id`,
      [schoolId, levelId]
    );
    const gradeId = gradeRes.rows[0].id;

    const secRes = await pool.query(
      `INSERT INTO app.sections (school_id, grade_id, academic_year_id, shift_id, name)
       VALUES ($1, $2, $3, $4, '1° Primaria A')
       RETURNING id`,
      [schoolId, gradeId, academicYearId, shiftId]
    );
    sectionId = secRes.rows[0].id;

    // Asignación de tutor a sección
    await pool.query(
      `INSERT INTO app.section_staff_assignments (
         school_id, section_id, account_id, role_type, valid_from, status, assigned_by
       ) VALUES ($1, $2, $3, 'TUTOR', '2026-03-01', 'ACTIVE', $4)`,
      [schoolId, sectionId, teacherAccountId, adminAccountId]
    );

    // 3. Estudiante y matrícula
    const studentRes = await pool.query(
      `INSERT INTO app.students (school_id, code, given_names, family_names, status)
       VALUES ($1, 'EST-777', 'Mateo', 'Pérez', 'ACTIVE')
       RETURNING id`,
      [schoolId]
    );
    studentId = studentRes.rows[0].id;

    await pool.query(
      `INSERT INTO app.enrollments (school_id, academic_year_id, student_id, section_id, valid_from, status)
       VALUES ($1, $2, $3, $4, '2026-03-01', 'ACTIVE')`,
      [schoolId, academicYearId, studentId, sectionId]
    );

    // Crear apoderado en app.guardians
    const gRes = await pool.query(
      `INSERT INTO app.guardians (
         school_id, account_id, given_names, family_names, document_type, document_number, phone, email, status, version, created_by
       ) VALUES ($1, $2, 'Juan', 'Pérez', 'DNI', '08123456', '999111222', 'apoderado@familia.pe', 'ACTIVE', 1, $3)
       RETURNING id`,
      [schoolId, guardianAccountId, adminAccountId]
    );
    const guardianId = gRes.rows[0].id;

    // Vínculo familiar activo apoderado -> estudiante
    await pool.query(
      `INSERT INTO app.guardian_student_links (
         school_id, guardian_id, student_id, relationship, is_primary_contact, valid_from, status, version, created_by
       ) VALUES ($1, $2, $3, 'FATHER', TRUE, '2026-01-01', 'ACTIVE', 1, $4)`,
      [schoolId, guardianId, studentId, adminAccountId]
    );
  });

  describe('TC-OPS-04-P: Escenarios positivos de funcionamiento autónomo en Fase 1 (RF-OPS-04, docs/17)', () => {
    it('TC-OPS-04-P-01: Guardado de asistencia en puerta y aula funciona con normalidad sin proveedor push/WhatsApp/SMS', async () => {
      // 1. Registro de puerta sin canales externos configurados
      const gpRes = await pool.query(
        `INSERT INTO app.gate_points (school_id, name, code, active)
         VALUES ($1, 'Puerta Principal', 'PTA-PRIN', TRUE)
         ON CONFLICT (school_id, code) DO UPDATE SET active = TRUE
         RETURNING id`,
        [schoolId]
      );
      const gatePointId = gpRes.rows[0].id;

      const gdRes = await pool.query(
        `INSERT INTO app.gate_days (school_id, school_day, shift_id, state)
         VALUES ($1, '2026-10-15', (SELECT id FROM app.shifts WHERE school_id = $1 LIMIT 1), 'OPEN')
         RETURNING id`,
        [schoolId]
      );
      const gateDayId = gdRes.rows[0].id;

      const gateEntryRes = await pool.query(
        `INSERT INTO app.gate_entries (
           id, school_id, gate_day_id, gate_point_id, student_id, observed_at, effective_arrival_at,
           time_source, punctuality, justification, method, actor_id, status, version, created_at, updated_at
         ) VALUES (
           $1, $2, $3, $4, $5, '2026-10-15T07:40:00Z', '2026-10-15T07:40:00Z',
           'SERVER_OBSERVED', 'ON_TIME', 'NONE', 'QR', $6, 'ACTIVE', 1, NOW(), NOW()
         ) RETURNING id`,
        [randomUUID(), schoolId, gateDayId, gatePointId, studentId, teacherAccountId]
      );
      expect(gateEntryRes.rows).toHaveLength(1);

      // 2. Registro de asistencia en aula sin proveedor externo
      const sessionRes = await pool.query(
        `INSERT INTO app.class_sessions (
           id, school_id, section_id, school_day, state, quality_status, version, owner_id,
           opened_by, opened_at, created_at, updated_at
         ) VALUES (
           $1, $2, $3, '2026-10-15', 'OPEN', 'NORMAL', 1, $4,
           $4, '2026-10-15T07:45:00Z', NOW(), NOW()
         ) RETURNING id`,
        [randomUUID(), schoolId, sectionId, teacherAccountId]
      );
      const sessionId = sessionRes.rows[0].id;

      const classRes = await pool.query(
        `INSERT INTO app.class_results (
           id, school_id, session_id, student_id, school_day, presence, punctuality,
           justification, recorded_at, time_source, method, actor_id, status, version, created_at, updated_at
         ) VALUES (
           $1, $2, $3, $4, '2026-10-15', 'PRESENT', 'ON_TIME',
           'NONE', '2026-10-15T07:50:00Z', 'SERVER_OBSERVED', 'MANUAL', $5, 'ACTIVE', 1, NOW(), NOW()
         ) RETURNING id, presence`,
        [randomUUID(), schoolId, sessionId, studentId, teacherAccountId]
      );

      expect(classRes.rows).toHaveLength(1);
      expect(classRes.rows[0].presence).toBe('PRESENT');
    });

    it('TC-OPS-04-P-02: Cierre de aula completa el flujo normativo y genera eventos outbox sin requerir proveedor de mensajería', async () => {
      // 1. Sesión de aula cerrada normativamente
      const sessionId = randomUUID();
      await pool.query(
        `INSERT INTO app.class_sessions (
           id, school_id, section_id, school_day, state, quality_status, version, owner_id,
           opened_by, opened_at, closed_by, closed_at, created_at, updated_at
         ) VALUES (
           $1, $2, $3, '2026-10-15', 'CLOSED', 'NORMAL', 2, $4,
           $4, '2026-10-15T07:45:00Z', $4, '2026-10-15T13:00:00Z', NOW(), NOW()
         )`,
        [sessionId, schoolId, sectionId, teacherAccountId]
      );

      // 2. Publicación atómica de evento en Outbox (ClassroomSessionClosed.v1)
      const eventId = randomUUID();
      await outboxService.publishEvent(
        pool,
        {
          eventId,
          eventType: 'ClassroomSessionClosed.v1',
          schemaVersion: 1,
          occurredAt: new Date().toISOString(),
          schoolId,
          aggregateType: 'CLASS_SESSION',
          aggregateId: sessionId,
          aggregateVersion: 2,
          correlationId: randomUUID(),
          payload: {
            sessionId,
            schoolDay: '2026-10-15',
            closureCycle: 1,
          },
        },
        { targetConsumers: ['internal_sync'] }
      );

      // Comprobar que el evento y sus entregas existen sin requerir ningún despacho externo
      const outboxDb = await pool.query(
        `SELECT * FROM app.outbox_events WHERE event_id = $1`,
        [eventId]
      );
      expect(outboxDb.rows).toHaveLength(1);
      expect(outboxDb.rows[0].event_type).toBe('ClassroomSessionClosed.v1');

      const deliveriesDb = await pool.query(
        `SELECT * FROM app.event_deliveries WHERE event_id = $1`,
        [eventId]
      );
      expect(deliveriesDb.rows).toHaveLength(1);
      expect(deliveriesDb.rows[0].consumer).toBe('internal_sync');
      expect(deliveriesDb.rows[0].state).toBe('PENDING');
    });

    it('TC-OPS-04-P-03: Consulta de historial familiar funciona directamente desde las proyecciones de asistencia sin falsas notificaciones', async () => {
      // Registrar un evento de puerta para el estudiante
      const gpRes = await pool.query(
        `INSERT INTO app.gate_points (school_id, name, code, active)
         VALUES ($1, 'Puerta Principal', 'PTA-PRIN-2', TRUE)
         ON CONFLICT (school_id, code) DO UPDATE SET active = TRUE
         RETURNING id`,
        [schoolId]
      );
      const gatePointId = gpRes.rows[0].id;

      const gdRes = await pool.query(
        `INSERT INTO app.gate_days (school_id, school_day, shift_id, state)
         VALUES ($1, '2026-10-15', (SELECT id FROM app.shifts WHERE school_id = $1 LIMIT 1), 'OPEN')
         RETURNING id`,
        [schoolId]
      );
      const gateDayId = gdRes.rows[0].id;

      await pool.query(
        `INSERT INTO app.gate_entries (
           id, school_id, gate_day_id, gate_point_id, student_id, observed_at, effective_arrival_at,
           time_source, punctuality, justification, method, actor_id, status, version, created_at, updated_at
         ) VALUES (
           $1, $2, $3, $4, $5, '2026-10-15T07:40:00Z', '2026-10-15T07:40:00Z',
           'SERVER_OBSERVED', 'ON_TIME', 'NONE', 'QR', $6, 'ACTIVE', 1, NOW(), NOW()
         )`,
        [randomUUID(), schoolId, gateDayId, gatePointId, studentId, teacherAccountId]
      );

      // Crear sesión y resultado de aula
      const sessionId = randomUUID();
      await pool.query(
        `INSERT INTO app.class_sessions (
           id, school_id, section_id, school_day, state, quality_status, version, owner_id,
           opened_by, opened_at, closed_by, closed_at, created_at, updated_at
         ) VALUES (
           $1, $2, $3, '2026-10-15', 'CLOSED', 'NORMAL', 2, $4,
           $4, '2026-10-15T07:45:00Z', $4, '2026-10-15T13:00:00Z', NOW(), NOW()
         )`,
        [sessionId, schoolId, sectionId, teacherAccountId]
      );

      await pool.query(
        `INSERT INTO app.class_results (
           id, school_id, session_id, student_id, school_day, presence, punctuality,
           justification, recorded_at, time_source, method, actor_id, status, version, created_at, updated_at
         ) VALUES (
           $1, $2, $3, $4, '2026-10-15', 'PRESENT', 'ON_TIME',
           'NONE', '2026-10-15T07:50:00Z', 'SERVER_OBSERVED', 'MANUAL', $5, 'ACTIVE', 1, NOW(), NOW()
         )`,
        [randomUUID(), schoolId, sessionId, studentId, teacherAccountId]
      );

      // Consultar estado de hoy desde el portal familiar
      const todayAttendance = await familyPortalService.getFamilyToday(
        guardianAccountId,
        schoolId,
        studentId
      );

      expect(todayAttendance).toBeDefined();
      expect(todayAttendance.studentId).toBe(studentId);
      expect(todayAttendance.gate?.state).toBe('ENTRY');
      expect(todayAttendance.classroom?.state).toBe('PRESENT');

      // docs/17 §1: No crear falsas «notificaciones enviadas» para representar una fila del historial
      const fakeNotifCheck = await pool.query(
        `SELECT COUNT(*) FROM information_schema.tables WHERE table_name = 'sent_notifications'`
      );
      expect(parseInt(fakeNotifCheck.rows[0].count, 10)).toBe(0);
    });

    it('TC-OPS-04-P-04: Contrato de puerto futuro NotificationChannel devuelve resultados tipados con idempotencia', async () => {
      const whatsappSpy = new SpyExternalNotificationChannel('WHATSAPP');
      const dispatcher = new NotificationDispatcher(
        { phase: 2, activeChannels: ['WHATSAPP'] }, // Simular Fase 2 habilitada
        [whatsappSpy],
        clock
      );

      const eventRef: NotificationEventReference = {
        eventId: randomUUID(),
        eventType: 'GateEntryConfirmed.v1',
        schoolId,
        occurredAt: clock.now().toISOString(),
        aggregateType: 'GATE_ENTRY',
        aggregateId: randomUUID(),
      };

      const recipientRef: NotificationRecipientReference = {
        recipientId: guardianAccountId,
        role: 'GUARDIAN',
        studentId,
        destination: '+51999888777',
      };

      const result = await dispatcher.dispatch(
        eventRef,
        recipientRef,
        'WHATSAPP',
        'template_gate_v1',
        'idem-key-001'
      );

      expect(result.status).toBe('PROVIDER_ACCEPTED');
      expect(result.channelType).toBe('WHATSAPP');
      expect(result.providerMessageId).toBeDefined();
      expect(whatsappSpy.callCount).toBe(1);
      expect(whatsappSpy.lastIdempotencyKey).toBe('idem-key-001');
    });

    it('TC-OPS-04-P-05: Regla de corte temporal en Fase 2 (delivery_enabled_from) previene replay masivo de meses históricos', async () => {
      const smsSpy = new SpyExternalNotificationChannel('SMS');
      const deliveryEnabledFrom = new Date('2026-10-15T00:00:00.000Z');

      const dispatcher = new NotificationDispatcher(
        { phase: 2, deliveryEnabledFrom, activeChannels: ['SMS'] },
        [smsSpy],
        clock
      );

      // Evento histórico ocurrido 2 meses atrás (2026-08-10)
      const historicalEvent: NotificationEventReference = {
        eventId: randomUUID(),
        eventType: 'GateEntryConfirmed.v1',
        schoolId,
        occurredAt: '2026-08-10T08:00:00.000Z',
        aggregateType: 'GATE_ENTRY',
        aggregateId: randomUUID(),
      };

      const recipient: NotificationRecipientReference = {
        recipientId: guardianAccountId,
        role: 'GUARDIAN',
        destination: '+51999111222',
      };

      const result = await dispatcher.dispatch(
        historicalEvent,
        recipient,
        'SMS',
        'tpl_v1',
        'idem-historical-01'
      );

      // Descartado para no bombardear al apoderado con historial pasado (docs/17 §3)
      expect(result.status).toBe('REJECTED');
      expect(result.errorMessage).toContain('delivery_enabled_from');
      expect(smsSpy.callCount).toBe(0);
    });
  });

  describe('TC-OPS-04-N: Escenarios negativos y de fallo obligatorio (RF-OPS-04, ADR-12)', () => {
    it('TC-OPS-04-N-01: Invariante obligatorio de Fase 1: En Fase 1 no se efectúan llamadas de red de envío de asistencia (0 llamadas salientes)', async () => {
      const smsSpy = new SpyExternalNotificationChannel('SMS');
      const pushSpy = new SpyExternalNotificationChannel('PUSH');
      const whatsappSpy = new SpyExternalNotificationChannel('WHATSAPP');

      const dispatcher = new NotificationDispatcher(
        { phase: 1 }, // Fase 1 estricta
        [smsSpy, pushSpy, whatsappSpy],
        clock
      );

      // Intentar despachar todos los tipos normativos de eventos de asistencia
      for (const eventType of ATTENDANCE_EVENT_TYPES) {
        const eventRef: NotificationEventReference = {
          eventId: randomUUID(),
          eventType,
          schoolId,
          occurredAt: clock.now().toISOString(),
          aggregateType: 'CLASS_RESULT',
          aggregateId: randomUUID(),
        };

        const recipient: NotificationRecipientReference = {
          recipientId: guardianAccountId,
          role: 'GUARDIAN',
        };

        const resultSms = await dispatcher.dispatch(
          eventRef,
          recipient,
          'SMS',
          'template_v1',
          `idem-${eventType}-sms`
        );
        expect(resultSms.status).toBe('DISABLED_IN_PHASE1');

        const resultWa = await dispatcher.dispatch(
          eventRef,
          recipient,
          'WHATSAPP',
          'template_v1',
          `idem-${eventType}-wa`
        );
        expect(resultWa.status).toBe('DISABLED_IN_PHASE1');

        const resultPush = await dispatcher.dispatch(
          eventRef,
          recipient,
          'PUSH',
          'template_v1',
          `idem-${eventType}-push`
        );
        expect(resultPush.status).toBe('DISABLED_IN_PHASE1');
      }

      // Verificación estricta: Total llamadas salientes a red externa = 0
      expect(smsSpy.callCount).toBe(0);
      expect(pushSpy.callCount).toBe(0);
      expect(whatsappSpy.callCount).toBe(0);
      expect(dispatcher.getNetworkCallCount()).toBe(0);
    });

    it('TC-OPS-04-N-02: Consulta isAttendanceNotificationEnabled devuelve false en Fase 1', () => {
      const dispatcher = new NotificationDispatcher({ phase: 1 });
      expect(dispatcher.isAttendanceNotificationEnabled()).toBe(false);
    });

    it('TC-OPS-04-N-03: Despacho en Fase 2 a canal no registrado o inactivo falla con error tipado FAILED', async () => {
      const dispatcher = new NotificationDispatcher(
        { phase: 2, activeChannels: ['SMS'] }, // Solo SMS activo
        [], // Ningún canal registrado
        clock
      );

      const eventRef: NotificationEventReference = {
        eventId: randomUUID(),
        eventType: 'GateEntryConfirmed.v1',
        schoolId,
        occurredAt: clock.now().toISOString(),
        aggregateType: 'GATE_ENTRY',
        aggregateId: randomUUID(),
      };

      const recipient: NotificationRecipientReference = {
        recipientId: guardianAccountId,
        role: 'GUARDIAN',
      };

      // Canal no registrado
      const resUnregistered = await dispatcher.dispatch(
        eventRef,
        recipient,
        'SMS',
        'tpl_v1',
        'idem-unreg'
      );
      expect(resUnregistered.status).toBe('FAILED');
      expect(resUnregistered.errorCode).toBe('CHANNEL_NOT_REGISTERED');

      // Canal inactivo
      const resInactive = await dispatcher.dispatch(
        eventRef,
        recipient,
        'WHATSAPP',
        'tpl_v1',
        'idem-inact'
      );
      expect(resInactive.status).toBe('FAILED');
      expect(resInactive.errorCode).toBe('CHANNEL_INACTIVE');
    });
  });
});
