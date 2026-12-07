import { describe, it, expect, beforeEach } from 'vitest';
import { randomUUID } from 'node:crypto';
import { getAppPool } from '../../src/server/db/pool.js';
import { ControlledTestClock } from '../../src/server/utils/clock.js';
import { AuthService } from '../../src/server/auth/auth_service.js';
import { MonitoringService } from '../../src/server/operations/monitoring_service.js';
import {
  ForbiddenError,
  NotFoundError,
  ValidationError,
  ConflictError,
} from '../../src/server/contracts/errors.js';

const pool = getAppPool();

describe('T-OPS-09: Monitoreo y contingencia (RF-OPS-09, TC-OPS-09-P/N)', () => {
  let clock: ControlledTestClock;
  let authService: AuthService;
  let monitoringService: MonitoringService;

  let schoolId: string;
  let adminAccountId: string;
  let teacherAccountId: string;
  let guardianAccountId: string;
  let studentId: string;
  let gateDayId: string;
  let sessionId: string;
  let cachedPasswordHash: string | null = null;

  async function createAccount(
    email: string,
    role: string,
    gNames: string,
    fNames: string
  ): Promise<string> {
    if (!cachedPasswordHash) {
      cachedPasswordHash = authService.hashPassword('Pass1234!');
    }
    const passwordHash = cachedPasswordHash;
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
    monitoringService = new MonitoringService(pool, clock);

    await pool.query(`DELETE FROM app.operational_incidents`);

    // 1. Escuela base
    const schoolRes = await pool.query(
      `INSERT INTO app.schools (name, timezone, status)
       VALUES ('Colegio República del Perú - Ops', 'America/Lima', 'ACTIVE')
       RETURNING id`
    );
    schoolId = schoolRes.rows[0].id;

    // 2. Cuentas con roles
    adminAccountId = await createAccount(
      `admin-${randomUUID().substring(0, 8)}@colegio.edu.pe`,
      'ADMIN',
      'Director',
      'Seguridad'
    );

    teacherAccountId = await createAccount(
      `docente-${randomUUID().substring(0, 8)}@colegio.edu.pe`,
      'TEACHER',
      'Profesor',
      'Turno'
    );

    guardianAccountId = await createAccount(
      `apoderado-${randomUUID().substring(0, 8)}@familias.pe`,
      'GUARDIAN',
      'Carlos',
      'Pérez'
    );

    // 3. Estudiante
    const sRes = await pool.query(
      `INSERT INTO app.students (school_id, code, given_names, family_names, status)
       VALUES ($1, 'ALU-${randomUUID().substring(0, 6)}', 'Lucas', 'Pérez', 'ACTIVE')
       RETURNING id`,
      [schoolId]
    );
    studentId = sRes.rows[0].id;

    // 4. Puerta: jornada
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

    const gdRes = await pool.query(
      `INSERT INTO app.gate_days (school_id, school_day, shift_id, state)
       VALUES ($1, '2026-10-15', $2, 'OPEN')
       RETURNING id`,
      [schoolId, shiftId]
    );
    gateDayId = gdRes.rows[0].id;

    // 5. Aula: sección y sesión
    const yearRes = await pool.query(
      `INSERT INTO app.academic_years (school_id, name, start_date, end_date, status)
       VALUES ($1, '2026', '2026-03-01', '2026-12-20', 'ACTIVE')
       RETURNING id`,
      [schoolId]
    );
    const academicYearId = yearRes.rows[0].id;

    const gradeRes = await pool.query(
      `INSERT INTO app.grades (school_id, level_id, code, name)
       VALUES ($1, $2, '2P', '2° Primaria')
       RETURNING id`,
      [schoolId, levelId]
    );
    const gradeId = gradeRes.rows[0].id;

    const secRes = await pool.query(
      `INSERT INTO app.sections (school_id, grade_id, academic_year_id, shift_id, name)
       VALUES ($1, $2, $3, $4, 'B')
       RETURNING id`,
      [schoolId, gradeId, academicYearId, shiftId]
    );
    const sectionId = secRes.rows[0].id;

    const sessRes = await pool.query(
      `INSERT INTO app.class_sessions (
         id, school_id, section_id, school_day, state, quality_status, version, owner_id,
         opened_by, opened_at, created_at, updated_at
       ) VALUES (
         $1, $2, $3, '2026-10-15', 'OPEN', 'NORMAL', 1, $4,
         $4, '2026-10-15T08:00:00Z', NOW(), NOW()
       ) RETURNING id`,
      [randomUUID(), schoolId, sectionId, teacherAccountId]
    );
    sessionId = sessRes.rows[0].id;
  });

  describe('Escenario positivo TC-OPS-09-P: Incidente distingue puerta/aula y mantiene resultados desconocidos visibles', () => {
    it('TC-OPS-09-P-01: Personal autorizado crea un incidente en GATE registrándolo en app.operational_incidents', async () => {
      const ack = await monitoringService.createIncident(teacherAccountId, schoolId, {
        context: 'GATE',
        scopeId: gateDayId,
        startedAt: '2026-10-15T08:10:00.000Z',
        reason: 'Corte de conectividad eléctrica en molinete de puerta principal',
      });

      expect(ack).toBeDefined();
      expect(ack.acknowledged).toBe(true);
      expect(ack.id).toBeDefined();

      const incident = await monitoringService.getIncident(teacherAccountId, schoolId, ack.id!);
      expect(incident.context).toBe('GATE');
      expect(incident.scopeId).toBe(gateDayId);
      expect(incident.status).toBe('ACTIVE');
      expect(incident.version).toBe(1);

      // Verificación de auditoría inmutable
      const auditRes = await pool.query(
        `SELECT * FROM app.audit_events WHERE action = 'INCIDENT_CREATED' AND object_id = $1`,
        [ack.id]
      );
      expect(auditRes.rows.length).toBe(1);
    });

    it('TC-OPS-09-P-02: Incidente distingue puerta y aula, manteniendo los resultados desconocidos visibles sin cerrar falsas faltas', async () => {
      // Registrar incidente específico en GATE
      const gateAck = await monitoringService.createIncident(teacherAccountId, schoolId, {
        context: 'GATE',
        scopeId: gateDayId,
        startedAt: '2026-10-15T08:15:00.000Z',
        reason: 'Falla de lector de código de barras en torniquete 1',
      });

      const verification = await monitoringService.verifyIncidentSegregationAndUnknowns(
        schoolId,
        gateDayId,
        sessionId
      );

      // La puerta queda afectada con calidad REQUIRES_REVIEW o incidente activo
      expect(verification.gateStatus.hasActiveIncident).toBe(true);
      // El aula NO queda afectada por un incidente de puerta
      expect(verification.classStatus.hasActiveIncident).toBe(false);

      // Los resultados desconocidos de puerta y aula siguen visibles como PENDING/UNDETERMINED
      expect(verification.unknownsRemainedVisible).toBe(true);
      expect(verification.automaticAbsencesCreated).toBe(0);
    });

    it('TC-OPS-09-P-03: Administrador resuelve incidente con control de concurrencia optimista (VersionedReason)', async () => {
      const ack = await monitoringService.createIncident(adminAccountId, schoolId, {
        context: 'CLASS',
        scopeId: sessionId,
        startedAt: '2026-10-15T08:20:00.000Z',
        reason: 'Interrupción momentánea de fluido eléctrico en pabellón de primaria',
      });

      const resolveAck = await monitoringService.resolveIncident(adminAccountId, schoolId, ack.id!, {
        expectedVersion: 1,
        reason: 'Servicio eléctrico restablecido completamente por mantenimiento escolar',
      });

      expect(resolveAck.acknowledged).toBe(true);

      const resolved = await monitoringService.getIncident(adminAccountId, schoolId, ack.id!);
      expect(resolved.status).toBe('RESOLVED');
      expect(resolved.endedAt).not.toBeNull();
      expect(resolved.version).toBe(2);

      // Auditoría inmutable de resolución
      const auditRes = await pool.query(
        `SELECT * FROM app.audit_events WHERE action = 'INCIDENT_RESOLVED' AND object_id = $1`,
        [ack.id]
      );
      expect(auditRes.rows.length).toBe(1);
    });

    it('TC-OPS-09-P-04: Sondas de salud liveness (pública) y readiness (servicio) reportan estado real', async () => {
      // 1. Sonda liveness pública
      const live = monitoringService.liveness();
      expect(live.status).toBe('UP');

      // 2. Sonda readiness de servicio (sin incidentes activos)
      const readyNormal = await monitoringService.readiness('INTERNAL_SERVICE');
      expect(readyNormal.status).toBe('UP');
      expect(readyNormal.checks?.database).toBe('UP');

      // 3. Al haber incidente activo, readiness reporta DEGRADED
      await monitoringService.createIncident(adminAccountId, schoolId, {
        context: 'BOTH',
        scopeId: schoolId,
        startedAt: '2026-10-15T08:30:00.000Z',
        reason: 'Falla masiva de proveedor de internet institucional en todo el campus',
      });

      const readyDegraded = await monitoringService.readiness('INTERNAL_SERVICE');
      expect(readyDegraded.status).toBe('DEGRADED');
    });

    it('TC-OPS-09-P-05: getOperationalMetrics recopila métricas operativas de latencia, sesiones e incidentes sin exponer nombres de alumnos', async () => {
      const metrics = await monitoringService.getOperationalMetrics(adminAccountId, schoolId);

      expect(metrics).toBeDefined();
      expect(metrics.schoolId).toBe(schoolId);
      expect(typeof metrics.databaseLatencyMs).toBe('number');
      expect(metrics.activeIncidentsByContext).toBeDefined();
      expect(metrics.sanitizedSummary).toContain('sin exposición de datos personales');
    });
  });

  describe('Escenario negativo y fallos obligatorios TC-OPS-09-N', () => {
    it('TC-OPS-09-N-01: Caída técnica no produce éxito local ni faltas automáticas (Invariante Negativo obligatorio)', async () => {
      // Crear incidente de caída técnica general
      await monitoringService.createIncident(adminAccountId, schoolId, {
        context: 'BOTH',
        scopeId: schoolId,
        startedAt: '2026-10-15T08:00:00.000Z',
        reason: 'Caída de servidor local y desconexión completa de antenas Wi-Fi',
      });

      // Validar que la caída técnica NO genera registros de éxito falsos ni ausencias automáticas
      const result = await monitoringService.assertNoAutomatedAbsencesOrFakeSuccess(
        schoolId,
        gateDayId,
        sessionId
      );

      expect(result.fakeLocalSuccessCount).toBe(0);
      expect(result.automaticAbsencesCount).toBe(0);
    });

    it('TC-OPS-09-N-02: Apoderado (GUARDIAN) es rechazado con ForbiddenError al intentar registrar un incidente', async () => {
      await expect(
        monitoringService.createIncident(guardianAccountId, schoolId, {
          context: 'GATE',
          scopeId: gateDayId,
          startedAt: '2026-10-15T08:00:00.000Z',
          reason: 'Intento de registro de incidente no autorizado por apoderado',
        })
      ).rejects.toThrow(ForbiddenError);
    });

    it('TC-OPS-09-N-03: Docente (TEACHER) es rechazado con ForbiddenError al intentar resolver un incidente', async () => {
      const ack = await monitoringService.createIncident(adminAccountId, schoolId, {
        context: 'CLASS',
        scopeId: sessionId,
        startedAt: '2026-10-15T08:00:00.000Z',
        reason: 'Incidente de prueba para validación de permisos de resolución',
      });

      await expect(
        monitoringService.resolveIncident(teacherAccountId, schoolId, ack.id!, {
          expectedVersion: 1,
          reason: 'Docente intentando cerrar incidencia administrativa',
        })
      ).rejects.toThrow(ForbiddenError);
    });

    it('TC-OPS-09-N-04: Resolver un incidente con version desactualizada falla con ConflictError (OCC)', async () => {
      const ack = await monitoringService.createIncident(adminAccountId, schoolId, {
        context: 'GATE',
        scopeId: gateDayId,
        startedAt: '2026-10-15T08:00:00.000Z',
        reason: 'Incidente para prueba de colisión concurrente de versiones',
      });

      await expect(
        monitoringService.resolveIncident(adminAccountId, schoolId, ack.id!, {
          expectedVersion: 99, // versión incorrecta
          reason: 'Resolución con número de versión que no corresponde a la actual',
        })
      ).rejects.toThrow(ConflictError);
    });

    it('TC-OPS-09-N-05: Registrar incidente con motivo menor a 10 caracteres falla con ValidationError', async () => {
      await expect(
        monitoringService.createIncident(teacherAccountId, schoolId, {
          context: 'GATE',
          scopeId: gateDayId,
          startedAt: '2026-10-15T08:00:00.000Z',
          reason: 'Corto', // menor a 10 caracteres
        })
      ).rejects.toThrow(ValidationError);
    });
  });
});
