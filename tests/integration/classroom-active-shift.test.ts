import { randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import { getAppPool } from '../../src/server/db/pool.js';
import { AuthService } from '../../src/server/auth/auth_service.js';
import { StructureService } from '../../src/server/structure/structure_service.js';
import { ClassroomService } from '../../src/server/classroom/classroom_service.js';
import { ControlledTestClock } from '../../src/server/utils/clock.js';
import type { ClassroomBoardView } from '../../src/server/contracts/dtos/classroom.js';

describe('Teacher sees only the operative Aula shift', () => {
  const pool = getAppPool();
  let schoolId: string, adminId: string, teacherId: string, yearId: string;
  let primaryId: string, secondaryId: string;
  let clock: ControlledTestClock, classroom: ClassroomService;

  beforeEach(async () => {
    schoolId = randomUUID(); adminId = randomUUID(); teacherId = randomUUID();
    clock = new ControlledTestClock('2026-03-02T12:44:00Z');
    const auth = new AuthService(pool, clock, 'synthetic-active-shift-verification');
    const structure = new StructureService(pool, clock, auth);
    classroom = new ClassroomService(pool, clock, auth, structure);
    await pool.query(`INSERT INTO app.schools(id,name) VALUES($1,'Synthetic active shift')`, [schoolId]);
    for (const [id, role] of [[adminId, 'ADMIN'], [teacherId, 'TEACHER']]) {
      await pool.query(`INSERT INTO app.accounts(id,auth_subject,email,given_names,family_names)
        VALUES($1,$2,$2,'Synthetic','Staff')`, [id, `${id}@active-shift.example.test`]);
      await pool.query(`INSERT INTO app.account_roles(account_id,school_id,role,valid_from) VALUES($1,$2,$3,'2020-01-01')`, [id, schoolId, role]);
    }
    yearId = (await structure.createYear(adminId, schoolId, { name: '2026', startDate: '2026-03-01', endDate: '2026-12-18' })).id;
    for (const [name, shiftName, open, close] of [['Primaria', 'Mañana', '07:45', '13:00'], ['Secundaria', 'Tarde', '13:00', '18:30']]) {
      const level = await structure.createStructure(adminId, schoolId, { kind: 'LEVEL', name });
      const grade = await structure.createStructure(adminId, schoolId, { kind: 'GRADE', name: '1.° Grado', levelId: level.id });
      const shift = await structure.createStructure(adminId, schoolId, { kind: 'SHIFT', name: shiftName, levelId: level.id });
      const section = await structure.createStructure(adminId, schoolId, { kind: 'SECTION', name: 'A', academicYearId: yearId, gradeId: grade.id, shiftId: shift.id });
      if (name === 'Primaria') primaryId = section.id; else secondaryId = section.id;
      const student = (await pool.query(`INSERT INTO app.students(school_id,code,given_names,family_names)
        VALUES($1,$2,'Synthetic','Student') RETURNING id`, [schoolId, name])).rows[0];
      await pool.query(`INSERT INTO app.enrollments(school_id,academic_year_id,section_id,student_id,valid_from)
        VALUES($1,$2,$3,$4,'2026-03-01')`, [schoolId, yearId, section.id, student.id]);
      await pool.query(`INSERT INTO app.classroom_windows(school_id,shift_id,effective_from,open_time,close_time,version)
        VALUES($1,$2,'2026-02-01',$3,$4,1)`, [schoolId, shift.id, open, close]);
    }
  });

  const cards = (board: ClassroomBoardView) => [...board.availableSections, ...board.lockedSections,
    ...(board.myOpenSession ? [board.myOpenSession] : [])].map(item => item.sectionId).sort();

  it('changes at exact boundaries, keeps Admin complete and preserves an unfinished list', async () => {
    let board = await classroom.getClassroomBoard(teacherId, schoolId);
    expect(cards(board)).toEqual([]);
    expect(board.nextOpeningAt).toBe('2026-03-02T12:45:00.000Z');
    expect(board.nextRefreshAt).toBe(board.nextOpeningAt);
    clock.set('2026-03-02T12:45:00Z');
    board = await classroom.getClassroomBoard(teacherId, schoolId);
    expect(cards(board)).toEqual([primaryId]);
    expect(board.nextRefreshAt).toBe('2026-03-02T18:00:00.000Z');
    expect(cards(await classroom.getClassroomBoard(adminId, schoolId, { mode: 'teacher' }))).toEqual([primaryId]);
    expect((await classroom.getClassroomBoard(adminId, schoolId, { mode: 'admin' })).sessions).toHaveLength(2);
    clock.set('2026-03-02T17:59:00Z');
    const primary = (await classroom.getClassroomBoard(teacherId, schoolId)).availableSections[0];
    const opened = await classroom.startClassSession(teacherId, schoolId, primary.sessionId, { expectedVersion: primary.version });
    clock.set('2026-03-02T18:00:00Z');
    board = await classroom.getClassroomBoard(teacherId, schoolId);
    expect(cards(board)).toEqual([secondaryId]);
    expect(board.myOpenSession).toBeNull();
    expect(board.nextRefreshAt).toBe('2026-03-02T23:30:00.000Z');
    clock.set('2026-03-02T23:30:00Z');
    board = await classroom.getClassroomBoard(teacherId, schoolId);
    expect(cards(board)).toEqual([]);
    expect(board.nextOpeningAt).toBe('2026-03-03T12:45:00.000Z');
    expect((await pool.query(`SELECT state,attendance_ends_at FROM app.class_sessions WHERE id=$1`, [opened.id])).rows[0])
      .toEqual({ state: 'OPEN', attendance_ends_at: new Date('2026-03-02T18:00:00Z') });
    expect((await pool.query(`SELECT COUNT(*)::int AS count FROM app.class_roster WHERE school_id=$1`, [schoolId])).rows[0].count).toBe(2);
    expect((await pool.query(`SELECT COUNT(*)::int AS count FROM app.class_results WHERE school_id=$1`, [schoolId])).rows[0].count).toBe(0);
  });

  it('finds the next opening after a weekend, holiday and section exception', async () => {
    await pool.query(`INSERT INTO app.calendar_days(school_id,academic_year_id,date,is_school_day,day_type,description)
      VALUES($1,$2,'2026-03-09',false,'HOLIDAY','Synthetic holiday')`, [schoolId, yearId]);
    await pool.query(`INSERT INTO app.calendar_overrides(school_id,academic_year_id,start_date,end_date,scope_type,scope_id,kind,precedence,reason,is_school_day)
      VALUES($1,$2,'2026-03-10','2026-03-10','SECTION',$3,'NON_SCHOOL_DAY',4,'Synthetic section exception',false)`, [schoolId, yearId, primaryId]);
    clock.set('2026-03-06T23:30:00Z');
    const board = await classroom.getClassroomBoard(teacherId, schoolId);
    expect(cards(board)).toEqual([]);
    expect(board.nextOpeningAt).toBe('2026-03-10T18:00:00.000Z');
  });

  it('does not use an explicit lective date before the academic year starts', async () => {
    await pool.query(`INSERT INTO app.calendar_days(school_id,academic_year_id,date,is_school_day,day_type)
      VALUES($1,$2,'2026-02-28',true,'REGULAR')`, [schoolId, yearId]);
    clock.set('2026-02-28T12:00:00Z');
    const board = await classroom.getClassroomBoard(teacherId, schoolId);
    expect(cards(board)).toEqual([]);
    expect(board.nextOpeningAt).toBe('2026-03-02T12:45:00.000Z');
  });
});
