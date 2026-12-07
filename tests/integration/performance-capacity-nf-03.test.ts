import { describe, it, expect, beforeEach } from 'vitest';
import { getAppPool } from '../../src/server/db/pool.js';
import { cleanSchoolData } from '../helpers/clean_school.js';
import { ControlledTestClock } from '../../src/server/utils/clock.js';
import { PerformanceService } from '../../src/server/operations/performance_service.js';
import { ValidationError } from '../../src/server/contracts/errors.js';
import {
  CapacityProfileConfig,
  ConcurrencyComposition,
  WorkloadLatencyBreakdown,
} from '../../src/server/contracts/dtos/capacity.js';
import { randomUUID } from 'node:crypto';

const pool = getAppPool();

describe('T-NF-03: Rendimiento y capacidad, perfil de 800 alumnos y concurrencia mixta (RNF-03, TC-RNF-03-P/N)', () => {
  let clock: ControlledTestClock;
  let performanceService: PerformanceService;

  const schoolId = '00000000-0000-4000-8000-000000000093';

  beforeEach(async () => {
    clock = new ControlledTestClock('2026-03-02T12:00:00.000Z');
    performanceService = new PerformanceService(pool, clock);

    // Limpieza e inicialización de datos para la escuela de prueba
    await pool.query('DELETE FROM app.operational_incidents WHERE school_id = $1', [schoolId]).catch(() => {});
    await pool.query('DELETE FROM app.corrections WHERE school_id = $1', [schoolId]).catch(() => {});
    await pool.query('DELETE FROM app.discrepancies WHERE school_id = $1', [schoolId]).catch(() => {});
    await pool.query('DELETE FROM app.exemptions WHERE school_id = $1', [schoolId]).catch(() => {});
    await cleanSchoolData(pool, schoolId);
    await pool.query('DELETE FROM app.card_batch_items WHERE school_id = $1', [schoolId]).catch(() => {});
    await pool.query('DELETE FROM app.student_photos WHERE school_id = $1', [schoolId]).catch(() => {});
    await pool.query('DELETE FROM app.gate_entries WHERE school_id = $1', [schoolId]).catch(() => {});
    await pool.query('DELETE FROM app.class_results WHERE school_id = $1', [schoolId]).catch(() => {});
    await pool.query('DELETE FROM app.close_previews WHERE school_id = $1', [schoolId]).catch(() => {});
    await pool.query('DELETE FROM app.scan_previews WHERE school_id = $1', [schoolId]).catch(() => {});
    await pool.query('DELETE FROM app.scan_contexts WHERE school_id = $1', [schoolId]).catch(() => {});
    await pool.query('DELETE FROM app.class_roster WHERE school_id = $1', [schoolId]).catch(() => {});
    await pool.query('DELETE FROM app.class_sessions WHERE school_id = $1', [schoolId]).catch(() => {});
    await pool.query('DELETE FROM app.guardian_student_links WHERE school_id = $1', [schoolId]).catch(() => {});
    await pool.query('DELETE FROM app.guardians WHERE school_id = $1', [schoolId]).catch(() => {});
    await pool.query('DELETE FROM app.gate_expected WHERE gate_day_id IN (SELECT id FROM app.gate_days WHERE school_id = $1)', [schoolId]).catch(() => {});
    await pool.query('DELETE FROM app.gate_days WHERE school_id = $1', [schoolId]).catch(() => {});
    await pool.query('DELETE FROM app.gate_points WHERE school_id = $1', [schoolId]).catch(() => {});
    await pool.query('DELETE FROM app.section_staff_assignments WHERE school_id = $1', [schoolId]).catch(() => {});
    await pool.query('DELETE FROM app.student_qr_credentials WHERE student_id IN (SELECT id FROM app.students WHERE school_id = $1)', [schoolId]).catch(() => {});
    await pool.query('DELETE FROM app.enrollments WHERE school_id = $1', [schoolId]).catch(() => {});
    await pool.query('DELETE FROM app.students WHERE school_id = $1', [schoolId]).catch(() => {});
    await pool.query('DELETE FROM app.sections WHERE school_id = $1', [schoolId]).catch(() => {});
    await pool.query('DELETE FROM app.shifts WHERE school_id = $1', [schoolId]).catch(() => {});
    await pool.query('DELETE FROM app.grades WHERE school_id = $1', [schoolId]).catch(() => {});
    await pool.query('DELETE FROM app.levels WHERE school_id = $1', [schoolId]).catch(() => {});
    await pool.query('DELETE FROM app.academic_years WHERE school_id = $1', [schoolId]).catch(() => {});
    await pool.query('DELETE FROM app.schedules WHERE school_id = $1', [schoolId]).catch(() => {});

    await pool.query(
      `INSERT INTO app.schools (id, name, timezone, status, support_contact, version)
       VALUES ($1, 'Colegio Capacidad RNF-03', 'America/Lima', 'ACTIVE', 'soporte@rnf03.edu.pe', 1)
       ON CONFLICT (id) DO NOTHING`,
      [schoolId]
    );

    const yearRes = await pool.query(
      `INSERT INTO app.academic_years (school_id, name, start_date, end_date, status, version)
       VALUES ($1, '2026', '2026-03-01', '2026-12-20', 'OPEN', 1)
       RETURNING id`,
      [schoolId]
    );
    const academicYearId = yearRes.rows[0].id;

    // Niveles: Primaria y Secundaria
    const levPRes = await pool.query(
      `INSERT INTO app.levels (school_id, name, code, version)
       VALUES ($1, 'Primaria', 'PRI', 1)
       RETURNING id`,
      [schoolId]
    );
    const levelPId = levPRes.rows[0].id;

    const levSRes = await pool.query(
      `INSERT INTO app.levels (school_id, name, code, version)
       VALUES ($1, 'Secundaria', 'SEC', 1)
       RETURNING id`,
      [schoolId]
    );
    const levelSId = levSRes.rows[0].id;

    // Turnos: Mañana para Primaria y Tarde para Secundaria
    const shiftMRes = await pool.query(
      `INSERT INTO app.shifts (school_id, level_id, name, code, version)
       VALUES ($1, $2, 'Primaria Mañana', 'MAN', 1)
       RETURNING id`,
      [schoolId, levelPId]
    );
    const shiftTRes = await pool.query(
      `INSERT INTO app.shifts (school_id, level_id, name, code, version)
       VALUES ($1, $2, 'Secundaria Tarde', 'TAR', 1)
       RETURNING id`,
      [schoolId, levelSId]
    );

    // Grados
    const gradePRes = await pool.query(
      `INSERT INTO app.grades (school_id, level_id, name, code, version)
       VALUES ($1, $2, '1.° Primaria', '1PRI', 1)
       RETURNING id`,
      [schoolId, levelPId]
    );
    const gradePId = gradePRes.rows[0].id;

    const gradeSRes = await pool.query(
      `INSERT INTO app.grades (school_id, level_id, name, code, version)
       VALUES ($1, $2, '5.° Secundaria', '5SEC', 1)
       RETURNING id`,
      [schoolId, levelSId]
    );
    const gradeSId = gradeSRes.rows[0].id;

    // Secciones sintéticas representativas
    const sec1Res = await pool.query(
      `INSERT INTO app.sections (school_id, academic_year_id, grade_id, shift_id, name, code, version)
       VALUES ($1, $2, $3, $4, '1.° A', '1PRI-A', 1)
       RETURNING id`,
      [schoolId, academicYearId, gradePId, shiftMRes.rows[0].id]
    );
    const sec2Res = await pool.query(
      `INSERT INTO app.sections (school_id, academic_year_id, grade_id, shift_id, name, code, version)
       VALUES ($1, $2, $3, $4, '5.° B', '5SEC-B', 1)
       RETURNING id`,
      [schoolId, academicYearId, gradeSId, shiftTRes.rows[0].id]
    );

    // Estudiantes sintéticos
    const student1Id = randomUUID();
    const student2Id = randomUUID();

    await pool.query(
      `INSERT INTO app.students (
         id, school_id, code, document_type, document_number, given_names, family_names, status, version
       ) VALUES
       ($1, $2, 'NF03-001', 'DNI', 'DNI-NF03-001', 'Mateo', 'Rios', 'ACTIVE', 1),
       ($3, $2, 'NF03-002', 'DNI', 'DNI-NF03-002', 'Valeria', 'Gomez', 'ACTIVE', 1)`,
      [student1Id, schoolId, student2Id]
    );

    await pool.query(
      `INSERT INTO app.enrollments (
         school_id, academic_year_id, student_id, section_id, valid_from, status, version
       ) VALUES
       ($1, $2, $3, $4, '2026-03-01', 'ACTIVE', 1),
       ($1, $2, $5, $6, '2026-03-01', 'ACTIVE', 1)`,
      [schoolId, academicYearId, student1Id, sec1Res.rows[0].id, student2Id, sec2Res.rows[0].id]
    );

    // Apoderado y vínculo
    const guardianId = randomUUID();
    await pool.query(
      `INSERT INTO app.guardians (id, school_id, given_names, family_names, phone, email, status, version)
       VALUES ($1, $2, 'Carlos', 'Rios', '999888777', 'carlos.nf03@colegio-test.edu.pe', 'ACTIVE', 1)`,
      [guardianId, schoolId]
    );
    await pool.query(
      `INSERT INTO app.guardian_student_links (id, school_id, guardian_id, student_id, relationship, is_primary_contact, valid_from, status, version)
       VALUES ($1, $2, $3, $4, 'FATHER', TRUE, '2026-01-01', 'ACTIVE', 1)`,
      [randomUUID(), schoolId, guardianId, student1Id]
    );

    // Sesión de aula abierta
    await pool.query(
      `INSERT INTO app.class_sessions (id, school_id, section_id, school_day, state, opened_at, version)
       VALUES ($1, $2, $3, '2026-03-02', 'OPEN', '2026-03-02T08:00:00Z', 1)`,
      [randomUUID(), schoolId, sec1Res.rows[0].id]
    );
  });

  it('TC-RNF-03-P-01: Reporte presenta p95/p99, errores, pool, dispositivo y condiciones bajo perfil de 800 alumnos en 2 turnos', () => {
    // Escenario de latencias medidas en ráfaga (ms)
    const breakdown: WorkloadLatencyBreakdown = {
      gatePreview: performanceService.calculatePercentiles([32, 45, 50, 78, 120, 180, 240, 310, 420, 680]),
      gateConfirm: performanceService.calculatePercentiles([40, 55, 62, 85, 130, 210, 280, 350, 480, 720]),
      classroomRollCall: performanceService.calculatePercentiles([25, 30, 40, 48, 65, 80, 95, 110, 150, 220]),
      classroomClosure: performanceService.calculatePercentiles([90, 110, 130, 160, 210, 320, 450, 580, 850, 1100]),
      familyPortalQuery: performanceService.calculatePercentiles([15, 20, 22, 28, 35, 42, 50, 65, 85, 120]),
      overallConsolidated: performanceService.calculatePercentiles([15, 25, 40, 65, 85, 120, 210, 350, 580, 850]),
    };

    const deviceConditions = performanceService.measureDeviceConditions(400, 600, 25, 45);
    const concurrencyComposition: ConcurrencyComposition = {
      gateOperators: 5,
      teacherClassrooms: 40,
      familyPortals: 100,
      totalConcurrentActors: 145,
    };

    const profileConfig: Partial<CapacityProfileConfig> = {
      studentCount: 800,
      sectionCount: 40,
      shifts: ['MORNING', 'AFTERNOON'],
      concurrentGateDevices: 5,
      concurrentClassSessions: 40,
      concurrentFamilies: 100,
      targetP95PreviewConfirmMs: 1000,
      targetP99PreviewConfirmMs: 2500,
      targetP95ClosureMs: 2000,
      maxAllowedErrorRatePercent: 1.0,
    };

    const report = performanceService.buildCapacityReport({
      schoolId,
      profileConfig,
      workloadBreakdown: breakdown,
      deviceConditions,
      concurrencyComposition,
      totalRequests: 50,
      totalErrors: 0,
    });

    // Validaciones de aceptación positiva (TC-RNF-03-P)
    expect(report.schoolId).toBe(schoolId);
    expect(report.profile.studentCount).toBe(800);
    expect(report.profile.sectionCount).toBe(40);
    expect(report.profile.shifts).toEqual(['MORNING', 'AFTERNOON']);

    // Percentiles medidos cumplen metas
    expect(report.workloadBreakdown.gateConfirm.p95Ms).toBeLessThanOrEqual(1000);
    expect(report.workloadBreakdown.gateConfirm.p99Ms).toBeLessThanOrEqual(2500);
    expect(report.workloadBreakdown.classroomClosure.p95Ms).toBeLessThanOrEqual(2000);
    expect(report.errorRatePercent).toBe(0);
    expect(report.meetsDesignGoals).toBe(true);

    // Campos obligatorios del reporte
    expect(report.pool).toBeDefined();
    expect(report.deviceConditions).toBeDefined();
    expect(report.fullSchoolConcurrencyValidated).toBe(true);
    expect(report.sanitizedSummary).toContain('800 alumnos');
  });

  it('TC-RNF-03-P-02: Monitoreo del pool de conexiones PostgreSQL reporta conexiones activas, libres y estado saludable', () => {
    const poolMetrics = performanceService.getPoolMetrics();

    expect(poolMetrics.maxPoolSize).toBeGreaterThanOrEqual(1);
    expect(poolMetrics.totalConnections).toBeGreaterThanOrEqual(0);
    expect(poolMetrics.idleConnections).toBeGreaterThanOrEqual(0);
    expect(poolMetrics.activeConnections).toBeGreaterThanOrEqual(0);
    expect(poolMetrics.waitingClients).toBe(0);
    expect(poolMetrics.poolHealthy).toBe(true);
  });

  it('TC-RNF-03-P-03: Condiciones de dispositivo físico (cámara y acción humana) se miden por separado de la métrica de API', () => {
    const conditions = performanceService.measureDeviceConditions(450, 700, 35, 50);

    // La latencia de API pura es de 50ms
    expect(conditions.apiRoundtripMs).toBe(50);
    // El tiempo de sensor/cámara y presentación humana suman 1150ms
    expect(conditions.cameraScanDurationMs).toBe(450);
    expect(conditions.humanPresentationDurationMs).toBe(700);
    expect(conditions.networkLatencyMs).toBe(35);
    // Ciclo observado completo en el punto de control
    expect(conditions.totalObservedCycleMs).toBe(1235);
    // Regla de transparencia normativa explícita
    expect(conditions.disclaimer).toContain('Cámara y acción humana se miden aparte');
  });

  it('TC-RNF-03-P-04: Carga concurrente mixta real sobre PostgreSQL 18.6 ejecuta ráfagas de puerta, aula y familias con 0 errores', async () => {
    const report = await performanceService.runRealConcurrentLoadBenchmark({
      schoolId,
      gateSamplesCount: 15,
      classroomSamplesCount: 15,
      closureSamplesCount: 8,
      familySamplesCount: 15,
    });

    // Se ejecutaron todas las peticiones concurrentes
    expect(report.totalRequests).toBe(68);
    expect(report.totalErrors).toBe(0);
    expect(report.errorRatePercent).toBe(0);

    // Verificación de latencias reales en base de datos PostgreSQL local
    expect(report.workloadBreakdown.gatePreview.p95Ms).toBeLessThanOrEqual(1000);
    expect(report.workloadBreakdown.gateConfirm.p95Ms).toBeLessThanOrEqual(1000);
    expect(report.workloadBreakdown.classroomClosure.p95Ms).toBeLessThanOrEqual(2000);

    // Pool se mantiene saludable sin clientes en espera bloqueados
    expect(report.pool.poolHealthy).toBe(true);
    expect(report.pool.waitingClients).toBe(0);
    expect(report.meetsDesignGoals).toBe(true);
  });

  it('TC-RNF-03-N-01: Invariante negativo obligatorio — Rechaza certificar capacidad si solo se evalúan 5 lectores de puerta (TC-RNF-03-N)', () => {
    const isolatedGateComposition: ConcurrencyComposition = {
      gateOperators: 5,
      teacherClassrooms: 0, // Ignorando docentes de aula
      familyPortals: 0,    // Ignorando familias
      totalConcurrentActors: 5,
    };

    // Falla obligatoria con ValidationError por confundir los 5 lectores con la concurrencia integral
    expect(() => {
      performanceService.assertFullSchoolConcurrency(isolatedGateComposition);
    }).toThrow(ValidationError);

    expect(() => {
      performanceService.assertFullSchoolConcurrency(isolatedGateComposition);
    }).toThrow(
      /no se puede evaluar la capacidad del colegio considerando únicamente los lectores de puerta; debe incluirse la concurrencia mixta de docentes de aula y consultas familiares/i
    );
  });

  it('TC-RNF-03-N-02: Detección y reporte de no conformidad cuando la tasa de fallos técnicos o latencias exceden las metas de diseño', () => {
    // Simulación de degradación severa donde el cierre toma más de 2000ms o hay alta tasa de fallos
    const degradedBreakdown: WorkloadLatencyBreakdown = {
      gatePreview: performanceService.calculatePercentiles([50, 100, 200]),
      gateConfirm: performanceService.calculatePercentiles([1200, 1500, 2800]), // Excede 1000ms p95 y 2500ms p99
      classroomRollCall: performanceService.calculatePercentiles([80, 120, 250]),
      classroomClosure: performanceService.calculatePercentiles([2500, 3200, 4500]), // Excede 2000ms p95
      familyPortalQuery: performanceService.calculatePercentiles([30, 45, 60]),
      overallConsolidated: performanceService.calculatePercentiles([50, 1200, 4500]),
    };

    const deviceConditions = performanceService.measureDeviceConditions();
    const concurrencyComposition: ConcurrencyComposition = {
      gateOperators: 5,
      teacherClassrooms: 40,
      familyPortals: 100,
      totalConcurrentActors: 145,
    };

    const report = performanceService.buildCapacityReport({
      schoolId,
      workloadBreakdown: degradedBreakdown,
      deviceConditions,
      concurrencyComposition,
      totalRequests: 100,
      totalErrors: 5, // 5% de errores (excede meta del 1%)
    });

    expect(report.totalErrors).toBe(5);
    expect(report.errorRatePercent).toBe(5);
    // No cumple metas de diseño debido a degradación
    expect(report.meetsDesignGoals).toBe(false);
  });
});
