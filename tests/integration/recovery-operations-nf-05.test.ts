import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { randomUUID } from 'node:crypto';
import { getAppPool } from '../../src/server/db/pool.js';
import { ControlledTestClock } from '../../src/server/utils/clock.js';
import { RecoveryEvaluationService } from '../../src/server/operations/recovery_evaluation_service.js';
import {
  ValidationError,
  NotFoundError,
} from '../../src/server/contracts/errors.js';

const pool = getAppPool();

describe('T-NF-05: Recuperación operativa (RNF-05, TC-RNF-05-P/N)', () => {
  let clock: ControlledTestClock;
  let service: RecoveryEvaluationService;

  let schoolId: string;
  let actorId: string;
  let levelId: string;
  let shiftId: string;
  let academicYearId: string;
  let gradeId: string;
  let sectionId: string;
  let studentId: string;
  let gatePointId: string;
  let gateDayId: string;
  let gateEntryId: string;
  let classSessionId: string;
  let classResultId: string;
  let backupId: string;
  let rehearsalId: string;

  beforeEach(async () => {
    // Reloj controlado a 2026-10-16T12:00:00Z
    clock = new ControlledTestClock(new Date('2026-10-16T12:00:00.000Z'));
    service = new RecoveryEvaluationService(pool, clock);

    // 1. Escuela base
    const schoolRes = await pool.query(
      `INSERT INTO app.schools (name, timezone, status)
       VALUES ('Colegio República - Recuperación Operativa', 'America/Lima', 'ACTIVE')
       RETURNING id`
    );
    schoolId = schoolRes.rows[0].id;

    // 2. Cuenta de actor
    const accRes = await pool.query(
      `INSERT INTO app.accounts (
         auth_provider, auth_subject, email, given_names, family_names, active, session_epoch
       ) VALUES ('LOCAL', $1, $1, 'Admin', 'Operaciones', TRUE, 1)
       RETURNING id`,
      [`admin-recovery-${randomUUID().substring(0, 8)}@colegio.edu.pe`]
    );
    actorId = accRes.rows[0].id;

    // 3. Estructura escolar (Nivel, Turno, Año, Grado, Sección)
    const levelRes = await pool.query(
      `INSERT INTO app.levels (school_id, name, code)
       VALUES ($1, 'Secundaria', 'SEC')
       RETURNING id`,
      [schoolId]
    );
    levelId = levelRes.rows[0].id;

    const shiftRes = await pool.query(
      `INSERT INTO app.shifts (school_id, level_id, name, code)
       VALUES ($1, $2, 'Tarde', 'TAR')
       RETURNING id`,
      [schoolId, levelId]
    );
    shiftId = shiftRes.rows[0].id;

    const yearRes = await pool.query(
      `INSERT INTO app.academic_years (school_id, name, start_date, end_date, status)
       VALUES ($1, '2026', '2026-03-01', '2026-12-20', 'ACTIVE')
       RETURNING id`,
      [schoolId]
    );
    academicYearId = yearRes.rows[0].id;

    const gradeRes = await pool.query(
      `INSERT INTO app.grades (school_id, level_id, name, code)
       VALUES ($1, $2, '1ro Secundaria', 'SEC-1')
       RETURNING id`,
      [schoolId, levelId]
    );
    gradeId = gradeRes.rows[0].id;

    const secRes = await pool.query(
      `INSERT INTO app.sections (school_id, academic_year_id, grade_id, shift_id, name, code)
       VALUES ($1, $2, $3, $4, '1A', 'SEC-1A')
       RETURNING id`,
      [schoolId, academicYearId, gradeId, shiftId]
    );
    sectionId = secRes.rows[0].id;

    // 4. Estudiante
    const stuRes = await pool.query(
      `INSERT INTO app.students (school_id, code, given_names, family_names, status)
       VALUES ($1, 'ALU-${randomUUID().substring(0, 6)}', 'Carlos', 'Medina', 'ACTIVE')
       RETURNING id`,
      [schoolId]
    );
    studentId = stuRes.rows[0].id;

    // 5. Puerta (Gate point, Gate day, Gate entry)
    const gpRes = await pool.query(
      `INSERT INTO app.gate_points (school_id, code, name)
       VALUES ($1, 'P1', 'Portón Principal')
       RETURNING id`,
      [schoolId]
    );
    gatePointId = gpRes.rows[0].id;

    const gdRes = await pool.query(
      `INSERT INTO app.gate_days (school_id, shift_id, school_day, state)
       VALUES ($1, $2, '2026-10-16', 'OPEN')
       RETURNING id`,
      [schoolId, shiftId]
    );
    gateDayId = gdRes.rows[0].id;

    const gateRes = await pool.query(
      `INSERT INTO app.gate_entries (
         school_id, gate_day_id, gate_point_id, student_id, observed_at, effective_arrival_at, actor_id, status
       ) VALUES ($1, $2, $3, $4, '2026-10-16T07:55:00Z', '2026-10-16T07:55:00Z', $5, 'ACTIVE')
       RETURNING id`,
      [schoolId, gateDayId, gatePointId, studentId, actorId]
    );
    gateEntryId = gateRes.rows[0].id;

    // 6. Aula (Class session y Class result)
    const sessRes = await pool.query(
      `INSERT INTO app.class_sessions (
         school_id, section_id, school_day, state
       ) VALUES ($1, $2, '2026-10-16', 'CLOSED')
       RETURNING id`,
      [schoolId, sectionId]
    );
    classSessionId = sessRes.rows[0].id;

    const crRes = await pool.query(
      `INSERT INTO app.class_results (
         school_id, session_id, student_id, school_day, presence, punctuality, justification, recorded_at, actor_id, status
       ) VALUES ($1, $2, $3, '2026-10-16', 'PRESENT', 'ON_TIME', 'NONE', '2026-10-16T08:05:00Z', $4, 'ACTIVE')
       RETURNING id`,
      [schoolId, classSessionId, studentId, actorId]
    );
    classResultId = crRes.rows[0].id;

    // 7. Respaldo completado hace 2 horas (RPO de 120 minutos, objetivo 24h)
    const backupCreatedAt = new Date('2026-10-16T10:00:00.000Z');
    const bRes = await pool.query(
      `INSERT INTO app.backups (
         school_id, actor_id, backup_type, is_complete, status, destination_target,
         destination_path, encryption_algorithm, manifest, manifest_checksum, size_bytes, created_at, updated_at
       ) VALUES (
         $1, $2, 'FULL', TRUE, 'COMPLETED', 'ISOLATED_SECONDARY_STORAGE',
         's3://backup-isolated/pkg.bin', 'AES-GCM-256', '{"version": "1.0"}'::jsonb, 'checksum-1234567890abcdef', 10240, $3, $3
       ) RETURNING id`,
      [schoolId, actorId, backupCreatedAt]
    );
    backupId = bRes.rows[0].id;

    // 8. Ensayo de restauración completado (iniciado a las 10:00 y completado a las 11:30 = 90 min, objetivo 4h)
    const rehRes = await pool.query(
      `INSERT INTO app.restore_rehearsals (
         school_id, backup_id, actor_id, target_environment, status, external_deliveries_disabled,
         recovery_point_at, restored_at, manifest_checksum_valid, database_integrity, storage_integrity,
         both_attendances_verified, links_verified, artifacts_verified, sessions_and_closures_verified,
         created_at
       ) VALUES (
         $1, $2, $3, 'ISOLATED_SANDBOX', 'COMPLETED', TRUE,
         $4, $5, TRUE, TRUE, TRUE,
         TRUE, TRUE, TRUE, TRUE,
         $4
       ) RETURNING id`,
      [
        schoolId,
        backupId,
        actorId,
        new Date('2026-10-16T10:00:00.000Z'),
        new Date('2026-10-16T11:30:00.000Z'),
      ]
    );
    rehearsalId = rehRes.rows[0].id;
  });

  afterEach(async () => {
    // Limpieza referencial en orden estricto de FKs
    await pool.query(`DELETE FROM app.idempotency_records WHERE actor_id = $1`, [actorId]);
    await pool.query(`DELETE FROM app.restore_rehearsals WHERE school_id = $1`, [schoolId]);
    await pool.query(`DELETE FROM app.backups WHERE school_id = $1`, [schoolId]);
    await pool.query(`DELETE FROM app.class_results WHERE school_id = $1`, [schoolId]);
    await pool.query(`DELETE FROM app.class_sessions WHERE school_id = $1`, [schoolId]);
    await pool.query(`DELETE FROM app.gate_entries WHERE school_id = $1`, [schoolId]);
    await pool.query(`DELETE FROM app.gate_days WHERE school_id = $1`, [schoolId]);
    await pool.query(`DELETE FROM app.gate_points WHERE school_id = $1`, [schoolId]);
    await pool.query(`DELETE FROM app.students WHERE school_id = $1`, [schoolId]);
    await pool.query(`DELETE FROM app.sections WHERE school_id = $1`, [schoolId]);
    await pool.query(`DELETE FROM app.grades WHERE school_id = $1`, [schoolId]);
    await pool.query(`DELETE FROM app.academic_years WHERE school_id = $1`, [schoolId]);
    await pool.query(`DELETE FROM app.shifts WHERE school_id = $1`, [schoolId]);
    await pool.query(`DELETE FROM app.levels WHERE school_id = $1`, [schoolId]);
    await pool.query(`DELETE FROM app.accounts WHERE id = $1`, [actorId]);
    await pool.query(`DELETE FROM app.schools WHERE id = $1`, [schoolId]);
  });

  describe('Escenarios Positivos (TC-RNF-05-P)', () => {
    it('TC-RNF-05-P-01: Medición reproducible de RPO y RTO frente a objetivos normativos (24h RPO, 4h RTO)', async () => {
      const measurement = await service.measureRpoRto(schoolId, backupId, rehearsalId, {
        targetRpoHours: 24,
        targetRtoHours: 4,
      });

      expect(measurement.actualRpoMinutes).toBe(120); // 2 horas transcurridas desde el respaldo
      expect(measurement.targetRpoMinutes).toBe(1440); // 24 horas = 1440 min
      expect(measurement.meetsRpo).toBe(true);

      expect(measurement.actualRtoMinutes).toBe(90); // 1.5 horas en restauración aislada
      expect(measurement.targetRtoMinutes).toBe(240); // 4 horas = 240 min
      expect(measurement.meetsRto).toBe(true);
    });

    it('TC-RNF-05-P-02: Reconciliación de resultado incierto en puerta tras caída de red sin duplicados', async () => {
      const idempotencyKey = randomUUID();

      // Primer intento simulado de reconciliación tras caída de conexión
      const recon1 = await service.reconcileUncertainInFlightOperation(
        schoolId,
        actorId,
        idempotencyKey,
        {
          operationName: 'CONFIRM_GATE_SCAN',
          entityType: 'GATE_ENTRY',
          entityId: gateEntryId,
        }
      );

      expect(recon1.status).toBe('RECONCILED');
      expect(recon1.duplicatePrevented).toBe(true);
      expect(recon1.recordedInDatabase).toBe(true);

      // Reintento idéntico del cliente al volver la red
      const recon2 = await service.reconcileUncertainInFlightOperation(
        schoolId,
        actorId,
        idempotencyKey,
        {
          operationName: 'CONFIRM_GATE_SCAN',
          entityType: 'GATE_ENTRY',
          entityId: gateEntryId,
        }
      );

      expect(recon2.status).toBe('RECONCILED');
      expect(recon2.duplicatePrevented).toBe(true);

      // Verificar que el conteo en app.gate_entries sigue siendo exactamente 1
      const countRes = await pool.query(
        `SELECT COUNT(*)::int AS total FROM app.gate_entries WHERE school_id = $1 AND student_id = $2`,
        [schoolId, studentId]
      );
      expect(countRes.rows[0].total).toBe(1);
    });

    it('TC-RNF-05-P-03: Reconciliación de resultado incierto en aula tras caída de red sin duplicados', async () => {
      const idempotencyKey = randomUUID();

      const recon = await service.reconcileUncertainInFlightOperation(
        schoolId,
        actorId,
        idempotencyKey,
        {
          operationName: 'COMMIT_ROLL_CALL',
          entityType: 'CLASS_RESULT',
          entityId: classResultId,
        }
      );

      expect(recon.status).toBe('RECONCILED');
      expect(recon.duplicatePrevented).toBe(true);
      expect(recon.recordedInDatabase).toBe(true);

      // Conteo en app.class_results se mantiene en 1
      const countRes = await pool.query(
        `SELECT COUNT(*)::int AS total FROM app.class_results WHERE session_id = $1 AND student_id = $2`,
        [classSessionId, studentId]
      );
      expect(countRes.rows[0].total).toBe(1);
    });

    it('TC-RNF-05-P-04: Certificación integral de recuperación operativa cuando existe respaldo y ensayo verificado', async () => {
      const cert = await service.certifyOperationalRecovery({
        schoolId,
        backupId,
        rehearsalId,
        backupAvailable: true,
        isRehearsalCertified: true,
        targetRpoHours: 24,
        targetRtoHours: 4,
      });

      expect(cert.certified).toBe(true);
      expect(cert.backupAvailable).toBe(true);
      expect(cert.rehearsalCertified).toBe(true);
      expect(cert.rpoRtoMetrics.meetsRpo).toBe(true);
      expect(cert.rpoRtoMetrics.meetsRto).toBe(true);
    });
  });

  describe('Escenarios Negativos e Invariantes Obligatorios (TC-RNF-05-N)', () => {
    it('TC-RNF-05-N-01: Invariante Obligatorio: Rechaza certificación si solo hay copia disponible sin ensayo verificado', async () => {
      // Intento de certificar recuperación solo porque la copia de respaldo existe (copia disponible sin ensayo)
      await expect(
        service.certifyOperationalRecovery({
          schoolId,
          backupId,
          rehearsalId: undefined,
          backupAvailable: true,
          isRehearsalCertified: false, // ¡No ensayado!
        })
      ).rejects.toThrow(ValidationError);

      await expect(
        service.certifyOperationalRecovery({
          schoolId,
          backupId,
          rehearsalId: undefined,
          backupAvailable: true,
          isRehearsalCertified: false,
        })
      ).rejects.toThrow(/No confundir copia disponible con recuperación ensayada/i);
    });

    it('TC-RNF-05-N-02: Rechaza certificación si el RPO excede el objetivo permitido (ej. respaldo mayor a 24h)', async () => {
      // Mover reloj 30 horas hacia el futuro
      clock.advance(30 * 60 * 60 * 1000);

      await expect(
        service.certifyOperationalRecovery({
          schoolId,
          backupId,
          rehearsalId,
          backupAvailable: true,
          isRehearsalCertified: true,
          targetRpoHours: 24, // Máximo 24h, han pasado 32h
        })
      ).rejects.toThrow(/El RPO actual \(\d+ min\) excede el objetivo institucional/i);
    });

    it('TC-RNF-05-N-03: Rechaza certificación si el ensayo no superó la verificación de ambos controles o integridad', async () => {
      // Crear un ensayo fallido donde both_attendances_verified sea FALSE
      const brokenRehRes = await pool.query(
        `INSERT INTO app.restore_rehearsals (
           school_id, backup_id, actor_id, target_environment, status, external_deliveries_disabled,
           recovery_point_at, restored_at, manifest_checksum_valid, database_integrity, storage_integrity,
           both_attendances_verified, links_verified, artifacts_verified, sessions_and_closures_verified
         ) VALUES (
           $1, $2, $3, 'ISOLATED_SANDBOX', 'FAILED', TRUE,
           NOW(), NOW(), TRUE, TRUE, TRUE,
           FALSE, TRUE, TRUE, TRUE
         ) RETURNING id`,
        [schoolId, backupId, actorId]
      );
      const brokenRehId = brokenRehRes.rows[0].id;

      await expect(
        service.certifyOperationalRecovery({
          schoolId,
          backupId,
          rehearsalId: brokenRehId,
          backupAvailable: true,
          isRehearsalCertified: true,
        })
      ).rejects.toThrow(/El ensayo de restauración no superó todas las verificaciones/i);

      // Limpieza
      await pool.query(`DELETE FROM app.restore_rehearsals WHERE id = $1`, [brokenRehId]);
    });
  });
});
