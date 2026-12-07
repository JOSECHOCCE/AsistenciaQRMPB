import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  ControlledTestClock,
  SystemClock,
  createAttendanceClock,
  type Clock,
} from '../../src/server/utils/clock.js';
import {
  generateSyntheticDataset,
  seedFoundationData,
  type SyntheticDataset,
} from '../../src/server/fixtures/synthetic_school_dataset.js';
import { getAppPool } from '../../src/server/db/pool.js';

describe('Attendance rehearsal clock', () => {
  const wallTime = new Date('2026-12-03T05:00:00.000Z');
  const rehearsalTime = new Date('2027-03-15T12:30:00.000Z');

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(wallTime);
    vi.stubEnv('NODE_ENV', 'development');
    vi.stubEnv('DATABASE_URL', 'postgresql://127.0.0.1/school_attendance_rehearsal');
    vi.stubEnv('ATTENDANCE_REHEARSAL_OFFSET_MS', String(rehearsalTime.getTime() - wallTime.getTime()));
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  it('advances from the rehearsal date while the system clock keeps the actual date', () => {
    const clock = createAttendanceClock();
    expect(clock.todaySchoolDay()).toBe('2027-03-15');
    expect(clock.nowUtc()).toBe(rehearsalTime.toISOString());
    vi.advanceTimersByTime(30_000);
    expect(clock.now().getTime() - rehearsalTime.getTime()).toBe(30_000);
    expect(new SystemClock().todaySchoolDay()).toBe('2026-12-03');
  });

  it('uses actual time outside a rehearsal', () => {
    vi.stubEnv('NODE_ENV', 'production');
    expect(createAttendanceClock().nowUtc()).toBe(wallTime.toISOString());
    vi.stubEnv('NODE_ENV', 'development');
    vi.stubEnv('ATTENDANCE_REHEARSAL_OFFSET_MS', undefined);
    expect(createAttendanceClock().nowUtc()).toBe(wallTime.toISOString());
  });

  it.each([
    'postgresql://127.0.0.1/asistencia_escolar_v3',
    'postgresql://example.test/school_attendance_rehearsal',
    'postgresql://127.0.0.1/school_attendance_rehearsal?host=example.test',
  ])(
    'refuses rehearsal time for a database other than the isolated local copy', (database) => {
      vi.stubEnv('DATABASE_URL', database);
      expect(() => createAttendanceClock()).toThrow(/local attendance rehearsal database/);
    }
  );
});

describe('T-FND-05: Fixtures Sintéticos y Reloj Controlado de Pruebas', () => {
  describe('1. Reloj de pruebas controlado (Clock)', () => {
    let clock: ControlledTestClock;

    beforeEach(() => {
      // 2026-05-15 07:30:00 hora de Lima (12:30:00 UTC)
      clock = new ControlledTestClock('2026-05-15T12:30:00.000Z');
    });

    it('debe devolver instantes UTC exactos y día escolar en America/Lima', () => {
      expect(clock.nowUtc()).toBe('2026-05-15T12:30:00.000Z');
      expect(clock.todaySchoolDay()).toBe('2026-05-15');
    });

    it('debe calcular correctamente el día escolar local en Lima cuando UTC ya cambió de día', () => {
      // A las 20:00 hora de Lima del 15 de mayo, en UTC son las 01:00 del 16 de mayo
      clock.set('2026-05-16T01:00:00.000Z');
      expect(clock.nowUtc()).toBe('2026-05-16T01:00:00.000Z');
      expect(clock.todaySchoolDay('America/Lima')).toBe('2026-05-15');
    });

    it('debe avanzar el tiempo deterministamente con advance() para simular TTL de QR', () => {
      const start = clock.now().getTime();
      // Avanzar 30 segundos (TTL de vista previa QR)
      clock.advance(30 * 1000);
      const elapsed = clock.now().getTime() - start;
      expect(elapsed).toBe(30000);
    });

    it('debe permitir congelar (freeze) y fijar fechas fijas sin deriva', () => {
      clock.set('2026-10-13T14:00:00.000Z');
      const time1 = clock.now().getTime();
      // Esperar brevemente tiempo de CPU
      const time2 = clock.now().getTime();
      expect(time1).toBe(time2);
    });

    it('SystemClock debe implementar la misma interfaz Clock', () => {
      const sysClock: Clock = new SystemClock();
      expect(typeof sysClock.nowUtc()).toBe('string');
      expect(typeof sysClock.todaySchoolDay()).toBe('string');
      expect(sysClock.now() instanceof Date).toBe(true);
    });
  });

  describe('2. Generación de Dataset Sintético (~800 estudiantes, 40 secciones, 2 turnos)', () => {
    let dataset: SyntheticDataset;

    beforeEach(() => {
      dataset = generateSyntheticDataset();
    });

    it('debe generar exactamente 800 estudiantes sintéticos', () => {
      expect(dataset.students.length).toBe(800);
    });

    it('debe generar exactamente 40 secciones distribuidas entre Primaria y Secundaria', () => {
      expect(dataset.sections.length).toBe(40);

      const primaria = dataset.sections.filter((s) => s.level === 'PRIMARIA');
      const secundaria = dataset.sections.filter((s) => s.level === 'SECUNDARIA');

      // 6 grados x 4 secciones = 24 secciones de primaria
      expect(primaria.length).toBe(24);
      // 5 grados x 4 secciones = 16 secciones de secundaria
      expect(secundaria.length).toBe(16);

      // Todas las secciones de primaria son turno MAÑANA y secundaria son turno TARDE
      expect(primaria.every((s) => s.shift === 'MANANA')).toBe(true);
      expect(secundaria.every((s) => s.shift === 'TARDE')).toBe(true);
    });

    it('debe incluir grupos familiares con hermanos en distintos turnos/niveles', () => {
      // Familias con 2 o más estudiantes vinculados
      const multiChildGuardians = dataset.guardians.filter(
        (g) => g.studentIds.length >= 2
      );
      expect(multiChildGuardians.length).toBeGreaterThan(10);

      // Verificar que al menos un apoderado tenga un hijo en primaria y otro en secundaria
      const crossLevelGuardians = multiChildGuardians.filter((g) => {
        const studentLevels = g.studentIds.map(
          (id) => dataset.students.find((s) => s.id === id)?.level
        );
        return studentLevels.includes('PRIMARIA') && studentLevels.includes('SECUNDARIA');
      });
      expect(crossLevelGuardians.length).toBeGreaterThan(0);
    });

    it('debe incluir fixtures específicos para casos límite (exentos, traslados, revocados)', () => {
      // Estudiantes con marcas de caso de prueba
      const exemptStudents = dataset.students.filter((s) => s.isExemptCase);
      const transferredStudents = dataset.students.filter((s) => s.isTransferredCase);
      const revokedCredentialStudents = dataset.students.filter((s) => s.isRevokedCredentialCase);
      const revokedLinkGuardians = dataset.guardians.filter((g) => g.isRevokedLinkCase);

      expect(exemptStudents.length).toBeGreaterThan(0);
      expect(transferredStudents.length).toBeGreaterThan(0);
      expect(revokedCredentialStudents.length).toBeGreaterThan(0);
      expect(revokedLinkGuardians.length).toBeGreaterThan(0);
    });

    it('RN-16: Ningún dato debe ser real ni derivarse de menores reales', () => {
      for (const student of dataset.students) {
        expect(student.givenNames).toMatch(/^(Estudiante|Alumno|Menor Sintético)/);
        expect(student.familyNames).toMatch(/^(Sintético|Prueba|Test)/);
        // Cero DNI de 8 dígitos reales; identificación sintética prefijada
        expect(student.syntheticDocNumber).toMatch(/^SYN-\d{6}$/);
      }
    });

    it('debe generar cuentas de personal (Admin, Docentes tutores y Personal de Control)', () => {
      const admins = dataset.staffAccounts.filter((a) => a.role === 'ADMIN');
      const teachers = dataset.staffAccounts.filter((a) => a.role === 'TEACHER');
      const controlStaff = dataset.staffAccounts.filter((a) => a.role === 'CONTROL_STAFF');

      expect(admins.length).toBeGreaterThanOrEqual(1);
      // Cada una de las 40 secciones debe tener un tutor docente asignado
      expect(teachers.length).toBeGreaterThanOrEqual(40);
      // Al menos 5 operadores de puerta (hipótesis técnica C4)
      expect(controlStaff.length).toBeGreaterThanOrEqual(5);
    });
  });

  describe('3. Carga reproducible e idempotente en PostgreSQL (seedFoundationData)', () => {
    it('debe sembrar la escuela, año académico y cuentas en las tablas de fundación sin errores', async () => {
      const pool = getAppPool();
      const dataset = generateSyntheticDataset();

      const result = await seedFoundationData(pool, dataset);
      expect(result.success).toBe(true);
      expect(result.accountsCount).toBeGreaterThanOrEqual(45);

      // Verificación directa en base de datos PostgreSQL 18
      const schoolRes = await pool.query(
        `SELECT id, name FROM app.schools WHERE id = $1`,
        [dataset.school.id]
      );
      expect(schoolRes.rows.length).toBe(1);
      expect(schoolRes.rows[0].name).toBe(dataset.school.name);

      const accountsRes = await pool.query(
        `SELECT COUNT(*) as count FROM app.accounts`
      );
      expect(Number(accountsRes.rows[0].count)).toBeGreaterThanOrEqual(45);
    });
  });
});
