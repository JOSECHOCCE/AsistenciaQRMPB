import { randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import { AuthService } from '../../src/server/auth/auth_service.js';
import { getAppPool } from '../../src/server/db/pool.js';
import { StructureService } from '../../src/server/structure/structure_service.js';
import { ImportService } from '../../src/server/students/import_service.js';
import { ClassroomService } from '../../src/server/classroom/classroom_service.js';
import { ControlledTestClock } from '../../src/server/utils/clock.js';

describe('Initial annual roster follows the configured year start', () => {
  const pool = getAppPool();
  const clock = new ControlledTestClock('2026-12-03T13:00:00Z');
  let schoolId: string;
  let actorId: string;
  let yearId: string;
  let sectionId: string;
  let structure: StructureService;
  let imports: ImportService;

  beforeEach(async () => {
    schoolId = randomUUID();
    actorId = randomUUID();
    const auth = new AuthService(pool, clock, 'synthetic-initial-roster-year-start-secret');
    structure = new StructureService(pool, clock, auth);
    imports = new ImportService(pool, clock, auth);
    await pool.query(`INSERT INTO app.schools(id,name) VALUES($1,'Synthetic initial roster')`, [schoolId]);
    await pool.query(`INSERT INTO app.accounts(id,auth_subject,email,given_names,family_names)
      VALUES($1,$2,$2,'Synthetic','Administrator')`, [actorId, `${actorId}@initial-roster.example.test`]);
    await pool.query(`INSERT INTO app.account_roles(account_id,school_id,role,valid_from)
      VALUES($1,$2,'ADMIN','2020-01-01')`, [actorId, schoolId]);
    const year = await structure.createYear(actorId, schoolId, { name: '2027', startDate: '2027-03-15', endDate: '2027-12-17' });
    yearId = year.id;
    const level = await structure.createStructure(actorId, schoolId, { kind: 'LEVEL', name: 'Primaria' });
    const grade = await structure.createStructure(actorId, schoolId, { kind: 'GRADE', name: '1.° Grado', levelId: level.id });
    const shift = await structure.createStructure(actorId, schoolId, { kind: 'SHIFT', name: 'Mañana', levelId: level.id });
    const section = await structure.createStructure(actorId, schoolId, { kind: 'SECTION', name: 'A', academicYearId: yearId, gradeId: grade.id, shiftId: shift.id });
    sectionId = section.id;
  });

  function preview(code: string, effectiveDate?: string) {
    return imports.previewImport(actorId, schoolId, {
      kind: 'ROSTER', fileName: `${code}.csv`, academicYearId: yearId, effectiveDate,
      content: `student_code,given_names,family_names,level,grade,section,shift\n${code},Synthetic,Student,Primaria,1,A,Mañana`,
    });
  }

  async function commit(code: string, effectiveDate?: string) {
    const job = await preview(code, effectiveDate);
    expect(job.rejectedRows).toBe(0);
    return imports.commitImport(actorId, schoolId, { jobId: job.id });
  }

  const advance = () => structure.updateYear(actorId, schoolId, yearId, {
    startDate: '2026-12-01', expectedVersion: 1, reason: 'Align the initial annual roster',
  });

  it('aligns separate initial batches and preserves an explicitly dated later admission', async () => {
    await commit('INITIAL-A');
    await commit('INITIAL-B');
    await commit('LATER', '2027-06-10');
    await advance();
    const dates = await pool.query(`SELECT s.code,e.valid_from::text,e.version FROM app.enrollments e
      JOIN app.students s ON s.id=e.student_id WHERE e.academic_year_id=$1 ORDER BY s.code`, [yearId]);
    expect(dates.rows).toEqual([
      { code: 'INITIAL-A', valid_from: '2026-12-01', version: 2 },
      { code: 'INITIAL-B', valid_from: '2026-12-01', version: 2 },
      { code: 'LATER', valid_from: '2027-06-10', version: 1 },
    ]);
    const audit = await pool.query(`SELECT details FROM app.audit_events WHERE school_id=$1
      AND action='ACADEMIC_YEAR_UPDATED' ORDER BY occurred_at DESC LIMIT 1`, [schoolId]);
    expect(audit.rows[0].details.initialRosterAlignment).toHaveLength(2);
  });

  it('requires a fresh initial preview after the year start changes and preserves a committed replay', async () => {
    const first = await preview('COMMITTED');
    const committed = await imports.commitImport(actorId, schoolId, { jobId: first.id });
    const pending = await preview('PENDING');
    await advance();
    await expect(imports.commitImport(actorId, schoolId, { jobId: pending.id }))
      .rejects.toMatchObject({ code: 'ROSTER_YEAR_CHANGED' });
    expect(await imports.commitImport(actorId, schoolId, { jobId: first.id })).toEqual(committed);
    expect((await pool.query(`SELECT id FROM app.students WHERE school_id=$1 AND code='PENDING'`, [schoolId])).rows).toEqual([]);
    await commit('FRESH');
    expect((await pool.query(`SELECT valid_from::text FROM app.enrollments WHERE academic_year_id=$1`, [yearId])).rows)
      .toEqual([{ valid_from: '2026-12-01' }, { valid_from: '2026-12-01' }]);
  });

  it.each(['list', 'board'])('refreshes an unfixed empty %s plan after aligning the initial roster', async surface => {
    await commit('INITIAL');
    const session = (await pool.query(`INSERT INTO app.class_sessions(school_id,section_id,school_day,state)
      VALUES($1,$2,'2026-12-03','PLANNED') RETURNING id`, [schoolId, sectionId])).rows[0];
    await advance();
    const auth = new AuthService(pool, clock, 'synthetic-initial-roster-year-start-secret');
    const classroom = new ClassroomService(pool, clock, auth, structure);
    if (surface === 'list') await classroom.listClassSessions(actorId, schoolId);
    else await classroom.getClassroomBoard(actorId, schoolId, { mode: 'admin' });
    expect((await pool.query(`SELECT COUNT(*)::int AS count FROM app.class_roster WHERE session_id=$1`, [session.id])).rows[0].count).toBe(1);
    expect((await pool.query(`SELECT state,owner_id FROM app.class_sessions WHERE id=$1`, [session.id])).rows)
      .toEqual([{ state: 'PLANNED', owner_id: null }]);
    expect((await pool.query(`SELECT COUNT(*)::int AS count FROM app.class_results WHERE session_id=$1`, [session.id])).rows[0].count).toBe(0);
  });

  it.each(['CLASSROOM', 'GATE'])('rejects automatic alignment after a fixed %s roster and rolls all changes back', async channel => {
    await commit('RECORDED');
    const enrollment = (await pool.query(`SELECT id,student_id FROM app.enrollments WHERE academic_year_id=$1`, [yearId])).rows[0];
    if (channel === 'CLASSROOM') {
      const session = (await pool.query(`INSERT INTO app.class_sessions(school_id,section_id,school_day,state)
        VALUES($1,$2,'2027-03-15','PLANNED') RETURNING id`, [schoolId, sectionId])).rows[0];
      await pool.query(`INSERT INTO app.class_roster(school_id,session_id,student_id,enrollment_snapshot)
        VALUES($1,$2,$3,$4::jsonb)`, [schoolId, session.id, enrollment.student_id, JSON.stringify({ enrollmentId: enrollment.id })]);
    } else {
      const shift = (await pool.query(`SELECT shift_id FROM app.sections WHERE id=$1`, [sectionId])).rows[0];
      const day = (await pool.query(`INSERT INTO app.gate_days(school_id,school_day,shift_id)
        VALUES($1,'2027-03-15',$2) RETURNING id`, [schoolId, shift.shift_id])).rows[0];
      await pool.query(`INSERT INTO app.gate_expected(school_id,gate_day_id,student_id,section_id,enrollment_snapshot)
        VALUES($1,$2,$3,$4,$5::jsonb)`, [schoolId, day.id, enrollment.student_id, sectionId, JSON.stringify({ enrollmentId: enrollment.id })]);
    }
    await expect(advance()).rejects.toMatchObject({ code: 'ATTENDANCE_IMPACT_CONFLICT' });
    expect((await pool.query(`SELECT start_date::text,version FROM app.academic_years WHERE id=$1`, [yearId])).rows)
      .toEqual([{ start_date: '2027-03-15', version: 1 }]);
    expect((await pool.query(`SELECT valid_from::text,version FROM app.enrollments WHERE id=$1`, [enrollment.id])).rows)
      .toEqual([{ valid_from: '2027-03-15', version: 1 }]);
    const snapshots = await pool.query(`SELECT (
      (SELECT COUNT(*) FROM app.class_roster WHERE school_id=$1) +
      (SELECT COUNT(*) FROM app.gate_expected WHERE school_id=$1))::int AS count`, [schoolId]);
    expect(snapshots.rows[0].count).toBe(1);
  });

  it.each(['list', 'board'])('serializes %s roster materialization with a year change', async surface => {
    await commit('MATERIALIZED');
    const auth = new AuthService(pool, clock, 'synthetic-initial-roster-year-start-secret');
    const classroom = new ClassroomService(pool, clock, auth, structure);
    const guard = await pool.connect();
    let pending: Promise<unknown> | undefined;
    try {
      await guard.query('BEGIN');
      await guard.query(`SELECT pg_advisory_xact_lock(hashtextextended($1,0))`, [`structure:${schoolId}`]);
      const pid = (await guard.query(`SELECT pg_backend_pid() AS pid`)).rows[0].pid;
      let finished = false;
      pending = (surface === 'list'
        ? classroom.listClassSessions(actorId, schoolId, { schoolDay: '2027-03-15' })
        : classroom.getClassroomBoard(actorId, schoolId, { schoolDay: '2027-03-15', mode: 'admin' }))
        .finally(() => { finished = true; });
      let blocked = false;
      for (let attempt = 0; attempt < 100 && !blocked && !finished; attempt++) {
        blocked = (await pool.query(`SELECT 1 FROM pg_stat_activity
          WHERE $1=ANY(pg_blocking_pids(pid)) AND query LIKE '%pg_advisory_xact_lock%'`, [pid])).rows.length > 0;
        if (!blocked) await new Promise(resolve => setTimeout(resolve, 5));
      }
      expect(blocked).toBe(true);
      expect((await pool.query(`SELECT COUNT(*)::int AS count FROM app.class_roster WHERE school_id=$1`, [schoolId])).rows[0].count).toBe(0);
    } finally {
      await guard.query('ROLLBACK');
      guard.release();
      await pending;
    }
    expect((await pool.query(`SELECT COUNT(*)::int AS count FROM app.class_roster WHERE school_id=$1`, [schoolId])).rows[0].count).toBe(1);
    await expect(advance()).rejects.toMatchObject({ code: 'ATTENDANCE_IMPACT_CONFLICT' });
  });
});
