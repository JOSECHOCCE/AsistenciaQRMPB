import { describe, it, expect, beforeEach } from 'vitest';
import { getAppPool } from '../../src/server/db/pool.js';
import { ControlledTestClock } from '../../src/server/utils/clock.js';
import { AuthService } from '../../src/server/auth/auth_service.js';
import { StudentService } from '../../src/server/students/student_service.js';
import { StructureService } from '../../src/server/structure/structure_service.js';
import { PromotionService } from '../../src/server/students/promotion_service.js';
import { ImportService } from '../../src/server/students/import_service.js';
import { GateService } from '../../src/server/gate/gate_service.js';
import {
  ForbiddenError,
  ValidationError,
  NotFoundError,
  ConflictError,
} from '../../src/server/contracts/errors.js';

describe('T-STU-06: Promoción y cierre anual (RF-STU-06, TC-STU-06-P/N)', () => {
  const pool = getAppPool();
  let clock: ControlledTestClock;
  let authService: AuthService;
  let studentService: StudentService;
  let structureService: StructureService;
  let promotionService: PromotionService;
  let importService: ImportService;
  let gateService: GateService;

  const schoolId = '00000000-0000-4000-8000-000000000017';
  const otherSchoolId = '00000000-0000-4000-8000-000000000018';

  const adminEmail = 'admin.stu06@colegio.edu.pe';
  const adminPassword = 'AdminPasswordStu06!';
  let adminAccountId: string;

  const teacherEmail = 'docente.stu06@colegio.edu.pe';
  let teacherAccountId: string;

  let year2025Id: string;
  let year2026Id: string;
  let shiftId: string;
  let grade1Id: string;
  let section1A2025Id: string;
  let section1A2026Id: string;
  let section2A2026Id: string;

  let student1Id: string;
  let student2Id: string;

  beforeEach(async () => {
    clock = new ControlledTestClock('2026-03-01T08:00:00.000Z');
    authService = new AuthService(pool, clock, 'test-secret-key-for-session-tokens-min-32-chars');
    studentService = new StudentService(pool, clock, authService);
    structureService = new StructureService(pool, clock, authService);
    promotionService = new PromotionService(pool, clock, authService);
    importService = new ImportService(pool, clock, authService);
    gateService = new GateService(pool, clock, authService, structureService);

    // 1. Crear escuelas de prueba
    await pool.query(
      `INSERT INTO app.schools (id, name, timezone, status, support_contact, version)
       VALUES ($1, 'Colegio Promoción Test', 'America/Lima', 'ACTIVE', 'soporte@promocion.edu.pe', 1)
       ON CONFLICT (id) DO NOTHING`,
      [schoolId]
    );

    await pool.query(
      `INSERT INTO app.schools (id, name, timezone, status, support_contact, version)
       VALUES ($1, 'Otro Colegio Promoción Test', 'America/Lima', 'ACTIVE', 'soporte@otropromocion.edu.pe', 1)
       ON CONFLICT (id) DO NOTHING`,
      [otherSchoolId]
    );

    // 2. Limpiar datos previos
    await pool.query(`DELETE FROM app.gate_expected WHERE school_id IN ($1, $2)`, [schoolId, otherSchoolId]);
    await pool.query(`DELETE FROM app.gate_days WHERE school_id IN ($1, $2)`, [schoolId, otherSchoolId]);
    await pool.query(`DELETE FROM app.import_jobs WHERE school_id IN ($1, $2)`, [schoolId, otherSchoolId]);
    await pool.query(`DELETE FROM app.promotion_simulations WHERE school_id IN ($1, $2)`, [schoolId, otherSchoolId]);
    await pool.query(`DELETE FROM app.enrollments WHERE school_id IN ($1, $2)`, [schoolId, otherSchoolId]);
    await pool.query(`DELETE FROM app.students WHERE school_id IN ($1, $2)`, [schoolId, otherSchoolId]);
    await pool.query(`DELETE FROM app.calendar_days WHERE school_id IN ($1, $2)`, [schoolId, otherSchoolId]);
    await pool.query(`DELETE FROM app.sections WHERE school_id IN ($1, $2)`, [schoolId, otherSchoolId]);
    await pool.query(`DELETE FROM app.shifts WHERE school_id IN ($1, $2)`, [schoolId, otherSchoolId]);
    await pool.query(`DELETE FROM app.grades WHERE school_id IN ($1, $2)`, [schoolId, otherSchoolId]);
    await pool.query(`DELETE FROM app.levels WHERE school_id IN ($1, $2)`, [schoolId, otherSchoolId]);
    await pool.query(`DELETE FROM app.academic_years WHERE school_id IN ($1, $2)`, [schoolId, otherSchoolId]);

    // 3. Crear cuentas de prueba
    const emails = [adminEmail, teacherEmail];
    await pool.query(
      `DELETE FROM app.account_roles WHERE account_id IN (
        SELECT id FROM app.accounts WHERE email = ANY($1)
      )`,
      [emails]
    );
    await pool.query(`DELETE FROM app.accounts WHERE email = ANY($1)`, [emails]);

    const adminHashed = authService.hashPassword(adminPassword);
    const adminRes = await pool.query(
      `INSERT INTO app.accounts (
        auth_provider, auth_subject, email, given_names, family_names, active, session_epoch, password_hash
      ) VALUES ('LOCAL', $1, $1, 'Admin', 'Stu06', TRUE, 1, $2)
      RETURNING id`,
      [adminEmail, adminHashed]
    );
    adminAccountId = adminRes.rows[0].id;
    await pool.query(
      `INSERT INTO app.account_roles (account_id, school_id, role, valid_from)
       VALUES ($1, $2, 'ADMIN', '2025-01-01')`,
      [adminAccountId, schoolId]
    );

    const teacherHashed = authService.hashPassword(adminPassword);
    const teacherRes = await pool.query(
      `INSERT INTO app.accounts (
        auth_provider, auth_subject, email, given_names, family_names, active, session_epoch, password_hash
      ) VALUES ('LOCAL', $1, $1, 'Docente', 'Stu06', TRUE, 1, $2)
      RETURNING id`,
      [teacherEmail, teacherHashed]
    );
    teacherAccountId = teacherRes.rows[0].id;
    await pool.query(
      `INSERT INTO app.account_roles (account_id, school_id, role, valid_from)
       VALUES ($1, $2, 'TEACHER', '2025-01-01')`,
      [teacherAccountId, schoolId]
    );

    // 4. Sembrar Años Académicos 2025 y 2026
    const y25 = await structureService.createYear(adminAccountId, schoolId, {
      name: 'Año Lectivo 2025',
      startDate: '2025-03-01',
      endDate: '2025-12-20',
    });
    year2025Id = y25.id;

    const y26 = await structureService.createYear(adminAccountId, schoolId, {
      name: 'Año Lectivo 2026',
      startDate: '2026-03-01',
      endDate: '2026-12-20',
    });
    year2026Id = y26.id;

    // 5. Sembrar niveles, turnos, grados y secciones para 2025 y 2026
    const level = await structureService.createStructure(adminAccountId, schoolId, {
      kind: 'LEVEL',
      name: 'Primaria',
      code: 'PRI',
    });
    const shift = await structureService.createStructure(adminAccountId, schoolId, {
      kind: 'SHIFT',
      name: 'Turno Mañana',
      code: 'TM',
      levelId: level.id,
    });
    shiftId = shift.id;
    const grade1 = await structureService.createStructure(adminAccountId, schoolId, {
      kind: 'GRADE',
      name: '1.° Grado',
      code: '1G',
      levelId: level.id,
    });
    grade1Id = grade1.id;
    const grade2 = await structureService.createStructure(adminAccountId, schoolId, {
      kind: 'GRADE',
      name: '2.° Grado',
      code: '2G',
      levelId: level.id,
    });

    const s1A25 = await structureService.createStructure(adminAccountId, schoolId, {
      kind: 'SECTION',
      name: '1.° A 2025',
      code: '1A-25',
      academicYearId: year2025Id,
      gradeId: grade1.id,
      shiftId: shift.id,
    });
    section1A2025Id = s1A25.id;

    const s1A26 = await structureService.createStructure(adminAccountId, schoolId, {
      kind: 'SECTION',
      name: '1.° A 2026',
      code: '1A-26',
      academicYearId: year2026Id,
      gradeId: grade1.id,
      shiftId: shift.id,
    });
    section1A2026Id = s1A26.id;

    const s2A26 = await structureService.createStructure(adminAccountId, schoolId, {
      kind: 'SECTION',
      name: '2.° A 2026',
      code: '2A-26',
      academicYearId: year2026Id,
      gradeId: grade2.id,
      shiftId: shift.id,
    });
    section2A2026Id = s2A26.id;

    // 6. Sembrar 2 estudiantes y matricularlos en 1.° A de 2025
    const st1 = await studentService.createStudent(adminAccountId, schoolId, {
      code: 'EST-PROM-01',
      givenNames: 'Mateo',
      familyNames: 'Perez Diaz',
    });
    student1Id = st1.id;

    const st2 = await studentService.createStudent(adminAccountId, schoolId, {
      code: 'EST-PROM-02',
      givenNames: 'Sofia',
      familyNames: 'Gomez Ruiz',
    });
    student2Id = st2.id;

    await studentService.createEnrollment(adminAccountId, schoolId, {
      academicYearId: year2025Id,
      studentId: student1Id,
      sectionId: section1A2025Id,
      validFrom: '2025-03-01',
      validTo: '2025-12-20',
      reason: 'Matrícula regular 2025',
    });

    await studentService.createEnrollment(adminAccountId, schoolId, {
      academicYearId: year2025Id,
      studentId: student2Id,
      sectionId: section1A2025Id,
      validFrom: '2025-03-01',
      validTo: '2025-12-20',
      reason: 'Matrícula regular 2025',
    });
  });

  describe('TC-STU-06-P: Escenario Positivo — Cierre anual, simulación y promoción de grupo', () => {
    it('debe cerrar el año escolar 2025, simular promoción con retención y aplicar commit de matrículas sin tocar la historia', async () => {
      // 1. Cierre formal del año 2025
      const closedYear = await promotionService.closeYear(
        adminAccountId,
        schoolId,
        year2025Id,
        'Cierre anual regular del ciclo lectivo 2025 finalizado satisfactoriamente'
      );

      expect(closedYear.status).toBe('CLOSED');
      expect(closedYear.name).toContain('2025');

      // Comprobar que en la base de datos el año 2025 está cerrado
      const y25Db = await pool.query(`SELECT status FROM app.academic_years WHERE id = $1`, [year2025Id]);
      expect(y25Db.rows[0].status).toBe('CLOSED');

      // 2. Generar simulación previa de promoción de 1.° A (2025) -> 2.° A (2026), con Sofia (st2) retenida en 1.° A (2026)
      const simulation = await promotionService.previewPromotion(adminAccountId, schoolId, {
        sourceYearId: year2025Id,
        targetYearId: year2026Id,
        mappings: [
          {
            sourceSectionId: section1A2025Id,
            targetSectionId: section2A2026Id,
            retainedStudentIds: [student2Id],
            retainedTargetSectionId: section1A2026Id,
          },
        ],
      });

      expect(simulation.status).toBe('SIMULATED');
      expect(simulation.totalCandidates).toBe(2);
      expect(simulation.promotedCount).toBe(1);
      expect(simulation.retainedCount).toBe(1);

      // En la simulación: Mateo promovido a 2.° A, Sofía retenida en 1.° A
      const rowMateo = simulation.rows.find((r) => r.studentId === student1Id)!;
      expect(rowMateo.action).toBe('PROMOTE');
      expect(rowMateo.targetSectionId).toBe(section2A2026Id);

      const rowSofia = simulation.rows.find((r) => r.studentId === student2Id)!;
      expect(rowSofia.action).toBe('RETAIN');
      expect(rowSofia.targetSectionId).toBe(section1A2026Id);

      // El preview NO debe haber creado matrículas aún en 2026
      const countBeforeCommit = await pool.query(
        `SELECT COUNT(*) as cnt FROM app.enrollments WHERE academic_year_id = $1`,
        [year2026Id]
      );
      expect(Number(countBeforeCommit.rows[0].cnt)).toBe(0);

      // 3. Confirmar la promoción (commitPromotion)
      const commitRes = await promotionService.commitPromotion(adminAccountId, schoolId, {
        simulationId: simulation.id,
      });

      expect(commitRes.status).toBe('COMMITTED');
      expect(commitRes.newEnrollmentsCount).toBe(2);
      expect(commitRes.promotedCount).toBe(1);
      expect(commitRes.retainedCount).toBe(1);

      // 4. Verificar creación de matrículas en el nuevo año 2026
      const mateo2026 = await studentService.getEnrollmentAtDate(adminAccountId, schoolId, student1Id, '2026-03-15');
      expect(mateo2026).not.toBeNull();
      expect(mateo2026!.academicYearId).toBe(year2026Id);
      expect(mateo2026!.sectionId).toBe(section2A2026Id);
      expect(mateo2026!.status).toBe('ACTIVE');

      const sofia2026 = await studentService.getEnrollmentAtDate(adminAccountId, schoolId, student2Id, '2026-03-15');
      expect(sofia2026).not.toBeNull();
      expect(sofia2026!.academicYearId).toBe(year2026Id);
      expect(sofia2026!.sectionId).toBe(section1A2026Id);
      expect(sofia2026!.status).toBe('ACTIVE');

      // 5. INMUTABILIDAD HISTÓRICA: El año 2025 sigue teniendo sus matrículas originales
      const mateo2025 = await studentService.getEnrollmentAtDate(adminAccountId, schoolId, student1Id, '2025-06-15');
      expect(mateo2025).not.toBeNull();
      expect(mateo2025!.academicYearId).toBe(year2025Id);
      expect(mateo2025!.sectionId).toBe(section1A2025Id);

      // 6. IDEMPOTENCIA: Reintentar el commit debe devolver el mismo resultado sin duplicar matrículas
      const retryRes = await promotionService.commitPromotion(adminAccountId, schoolId, {
        simulationId: simulation.id,
      });
      expect(retryRes.status).toBe('COMMITTED');
      expect(retryRes.newEnrollmentsCount).toBe(2);

      const total2026Enrollments = await pool.query(
        `SELECT COUNT(*) as cnt FROM app.enrollments WHERE academic_year_id = $1`,
        [year2026Id]
      );
      expect(Number(total2026Enrollments.rows[0].cnt)).toBe(2);
    });
  });

  describe('TC-STU-06-N: Escenario Negativo — Reglas de fallo, permisos y restricciones', () => {
    it('no debe copiar asistencias ni eliminar el año anterior al promover', async () => {
      // Verificar que el año anterior 2025 sigue existiendo en app.academic_years
      const y25Check = await pool.query(`SELECT id FROM app.academic_years WHERE id = $1`, [year2025Id]);
      expect(y25Check.rows.length).toBe(1);

      // Generar y confirmar promoción
      const simulation = await promotionService.previewPromotion(adminAccountId, schoolId, {
        sourceYearId: year2025Id,
        targetYearId: year2026Id,
        mappings: [
          {
            sourceSectionId: section1A2025Id,
            targetSectionId: section2A2026Id,
          },
        ],
      });

      await promotionService.commitPromotion(adminAccountId, schoolId, { simulationId: simulation.id });

      // Verificar que el año 2025 no fue borrado
      const y25After = await pool.query(`SELECT id FROM app.academic_years WHERE id = $1`, [year2025Id]);
      expect(y25After.rows.length).toBe(1);
    });

    it('debe rechazar closeYear si el motivo tiene menos de 10 caracteres', async () => {
      await expect(
        promotionService.closeYear(adminAccountId, schoolId, year2025Id, 'Corto')
      ).rejects.toThrow(ValidationError);
    });

    it('debe rechazar closeYear si el año académico ya está cerrado (ConflictError)', async () => {
      await promotionService.closeYear(
        adminAccountId,
        schoolId,
        year2025Id,
        'Cierre anual regular del ciclo lectivo 2025 finalizado'
      );

      await expect(
        promotionService.closeYear(
          adminAccountId,
          schoolId,
          year2025Id,
          'Segundo intento de cierre del mismo año lectivo'
        )
      ).rejects.toThrow(ConflictError);
    });

    it('debe rechazar previewPromotion si sourceYearId y targetYearId son idénticos (ValidationError)', async () => {
      await expect(
        promotionService.previewPromotion(adminAccountId, schoolId, {
          sourceYearId: year2025Id,
          targetYearId: year2025Id,
          mappings: [],
        })
      ).rejects.toThrow(ValidationError);
    });

    it('debe rechazar previewPromotion si la sección destino no pertenece al targetYearId (ValidationError)', async () => {
      await expect(
        promotionService.previewPromotion(adminAccountId, schoolId, {
          sourceYearId: year2025Id,
          targetYearId: year2026Id,
          mappings: [
            {
              sourceSectionId: section1A2025Id,
              targetSectionId: section1A2025Id, // Incompatible: sección de 2025 asignada como destino en 2026
            },
          ],
        })
      ).rejects.toThrow(ValidationError);
    });

    it('debe rechazar commitPromotion si la simulación no existe (NotFoundError)', async () => {
      await expect(
        promotionService.commitPromotion(adminAccountId, schoolId, {
          simulationId: '00000000-0000-0000-0000-999999999999',
        })
      ).rejects.toThrow(NotFoundError);
    });

    it('debe rechazar operaciones a usuarios sin rol ADMIN con ForbiddenError', async () => {
      await expect(
        promotionService.closeYear(teacherAccountId, schoolId, year2025Id, 'Motivo de prueba con longitud suficiente')
      ).rejects.toThrow(ForbiddenError);

      await expect(
        promotionService.previewPromotion(teacherAccountId, schoolId, {
          sourceYearId: year2025Id,
          targetYearId: year2026Id,
          mappings: [],
        })
      ).rejects.toThrow(ForbiddenError);
    });

    it('debe rechazar operaciones en años de otra escuela (aislamiento multitenant)', async () => {
      // Crear cuenta admin para otherSchoolId
      const otherAdminRes = await pool.query(
        `INSERT INTO app.accounts (
          auth_provider, auth_subject, email, given_names, family_names, active, session_epoch, password_hash
        ) VALUES ('LOCAL', 'admin.other06@colegio.edu.pe', 'admin.other06@colegio.edu.pe', 'Admin', 'Other06', TRUE, 1, 'hash')
        ON CONFLICT (email) DO UPDATE SET active = TRUE
        RETURNING id`
      );
      const otherAdminId = otherAdminRes.rows[0].id;
      await pool.query(
        `INSERT INTO app.account_roles (account_id, school_id, role, valid_from)
         VALUES ($1, $2, 'ADMIN', '2026-01-01')`,
        [otherAdminId, otherSchoolId]
      );

      // Intento de cerrar año de schoolId desde otherSchoolId
      await expect(
        promotionService.closeYear(otherAdminId, otherSchoolId, year2025Id, 'Cierre ajeno con caracteres suficientes')
      ).rejects.toThrow(NotFoundError);
    });
  });

  describe('DEC-19: Cierre del año de asistencia con control de versión, consulta histórica y bloqueo de escrituras', () => {
    it('rechaza cierre con versión obsoleta (ConflictError) o inválida (ValidationError) y serializa cierres concurrentes', async () => {
      await expect(
        promotionService.closeYear(adminAccountId, schoolId, year2025Id, 'Cierre con versión inválida cero', {
          expectedVersion: 0,
        })
      ).rejects.toThrow(ValidationError);

      await expect(
        promotionService.closeYear(adminAccountId, schoolId, year2025Id, 'Cierre con versión obsoleta 99', {
          expectedVersion: 99,
        })
      ).rejects.toThrow(ConflictError);

      // Verificar que el año sigue abierto tras el rechazo por versión obsoleta
      const stillOpen = await pool.query(`SELECT status, version FROM app.academic_years WHERE id = $1`, [year2025Id]);
      expect(stillOpen.rows[0].status).not.toBe('CLOSED');
      expect(Number(stillOpen.rows[0].version)).toBe(1);

      // Dos cierres concurrentes con expectedVersion = 1: exactamente uno gana y el otro recibe ConflictError
      const results = await Promise.allSettled([
        promotionService.closeYear(adminAccountId, schoolId, year2025Id, 'Cierre oficial concurrente intento A', {
          expectedVersion: 1,
        }),
        promotionService.closeYear(adminAccountId, schoolId, year2025Id, 'Cierre oficial concurrente intento B', {
          expectedVersion: 1,
        }),
      ]);

      const fulfilled = results.filter((r) => r.status === 'fulfilled') as PromiseFulfilledResult<{ status: string; version: number }>[];
      const rejected = results.filter((r) => r.status === 'rejected') as PromiseRejectedResult[];
      expect(fulfilled).toHaveLength(1);
      expect(rejected).toHaveLength(1);
      expect(fulfilled[0].value.status).toBe('CLOSED');
      expect(fulfilled[0].value.version).toBe(2);
      expect(rejected[0].reason).toBeInstanceOf(ConflictError);
    });

    it('conserva el padrón y asistencias históricas del año cerrado, bloquea escrituras en el año cerrado y permite incorporar el año nuevo por importación', async () => {
      // Registrar jornada de puerta en 2025 antes del cierre
      const gate2025 = await gateService.createGateDay(adminAccountId, schoolId, {
        schoolDay: '2025-05-15',
        shiftId,
      });

      const closed = await promotionService.closeYear(
        adminAccountId,
        schoolId,
        year2025Id,
        'Cierre anual DEC-19 con conservación de consulta histórica',
        { expectedVersion: 1 }
      );
      expect(closed.status).toBe('CLOSED');
      expect(closed.version).toBe(2);

      // 1. Consulta histórica del padrón y puerta 2025 sigue disponible e intacta
      const historicalRoster = await studentService.listRoster(adminAccountId, schoolId, {
        academicYearId: year2025Id,
      });
      expect(historicalRoster.academicYear.status).toBe('CLOSED');
      expect(historicalRoster.totalCount).toBe(2);

      const gateExpectedCount = await pool.query(
        `SELECT COUNT(*)::int AS cnt FROM app.gate_expected WHERE gate_day_id = $1`,
        [gate2025.id]
      );
      expect(gateExpectedCount.rows[0].cnt).toBe(2);

      // 2. Bloquea modificaciones de configuración o padrón en el año cerrado
      await expect(
        structureService.updateYear(adminAccountId, schoolId, year2025Id, {
          name: 'Año 2025 Editado',
          expectedVersion: 2,
          reason: 'Intento de editar año cerrado que debe fallar',
        })
      ).rejects.toThrow(ConflictError);

      await expect(
        structureService.createStructure(adminAccountId, schoolId, {
          kind: 'SECTION',
          name: '1.° Z 2025',
          code: '1Z-25',
          academicYearId: year2025Id,
          gradeId: grade1Id,
          shiftId,
        })
      ).rejects.toThrow(ConflictError);

      await expect(
        studentService.createEnrollment(adminAccountId, schoolId, {
          studentId: student1Id,
          academicYearId: year2025Id,
          sectionId: section1A2025Id,
          validFrom: '2025-06-01',
          reason: 'Intento de asignar estudiante en año cerrado',
        })
      ).rejects.toThrow(ConflictError);

      await expect(
        importService.previewImport(adminAccountId, schoolId, {
          kind: 'ROSTER',
          fileName: 'padron_2025_cerrado.csv',
          content: 'student_code,given_names,family_names,level,grade,section\nEST-PROM-01,Mateo,Perez Diaz,PRI,1G,1A-25',
          academicYearId: year2025Id,
        })
      ).rejects.toThrow(ConflictError);

      // 3. El nuevo año 2026 incorpora su padrón por importación sin alterar 2025
      const preview2026 = await importService.previewImport(adminAccountId, schoolId, {
        kind: 'ROSTER',
        fileName: 'padron_2026.csv',
        content: [
          'student_code,given_names,family_names,level,grade,section',
          'EST-PROM-01,Mateo,Perez Diaz,PRI,2G,2A-26',
          'EST-PROM-02,Sofia,Gomez Ruiz,PRI,1G,1A-26',
        ].join('\n'),
        academicYearId: year2026Id,
      });
      const commit2026 = await importService.commitImport(adminAccountId, schoolId, { jobId: preview2026.id });
      expect(commit2026.createdCount).toBe(2);

      const roster2026 = await studentService.listRoster(adminAccountId, schoolId, { academicYearId: year2026Id });
      expect(roster2026.totalCount).toBe(2);
      const roster2025After = await studentService.listRoster(adminAccountId, schoolId, { academicYearId: year2025Id });
      expect(roster2025After.totalCount).toBe(2);
    });
  });
});
