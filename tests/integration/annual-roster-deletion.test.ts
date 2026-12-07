import { randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import { AuthService } from '../../src/server/auth/auth_service.js';
import { getAppPool } from '../../src/server/db/pool.js';
import { createRosterDeletionHandlers } from '../../src/server/students/roster_deletion_http.js';
import { AnnualRosterDeletionService } from '../../src/server/students/roster_deletion_service.js';
import { ControlledTestClock } from '../../src/server/utils/clock.js';

describe('annual roster deletion', () => {
  const pool = getAppPool();
  const clock = new ControlledTestClock('2026-12-06T15:00:00Z');
  const secret = 'synthetic-roster-deletion-secret-32-characters';
  const auth = new AuthService(pool, clock, secret);
  const service = new AnnualRosterDeletionService(pool, clock, auth, secret);
  let school: string, otherSchool: string, actor: string, student: string;
  let target: string, otherYear: string, otherSchoolYear: string;
  let targetSection: string, otherSection: string, targetDay: string;
  let targetEnrollment: string, otherEnrollment: string, otherSchoolEnrollment: string;

  const ctx = (verified = true) => ({
    sessionToken: auth.createSessionToken({ accountId: actor, epoch: 1, expiresAt: clock.now().getTime() + 600_000, mfaVerified: verified }),
    idempotencyKey: randomUUID(), requestHash: 'a'.repeat(64), operationName: 'roster.delete', httpStatus: 200,
  });

  async function buildSchool(schoolId: string, yearNames: string[]) {
    const level = randomUUID(), grade = randomUUID(), shift = randomUUID(), point = randomUUID();
    await pool.query(`INSERT INTO app.schools(id,name) VALUES($1,'Synthetic school')`, [schoolId]);
    await pool.query(`INSERT INTO app.levels(id,school_id,code,name) VALUES($1,$2,'PRIMARY','Synthetic')`, [level, schoolId]);
    await pool.query(`INSERT INTO app.grades(id,school_id,level_id,code,name) VALUES($1,$2,$3,'ONE','Synthetic')`, [grade, schoolId, level]);
    await pool.query(`INSERT INTO app.shifts(id,school_id,level_id,code,name) VALUES($1,$2,$3,'AM','Synthetic')`, [shift, schoolId, level]);
    await pool.query(`INSERT INTO app.gate_points(id,school_id,code,name) VALUES($1,$2,'MAIN','Synthetic')`, [point, schoolId]);
    const years = [];
    for (const name of yearNames) {
      const year = randomUUID(), section = randomUUID();
      await pool.query(`INSERT INTO app.academic_years(id,school_id,name,start_date,end_date) VALUES($1,$2,$3,$4,$5)`, [year, schoolId, name, `${name}-01-01`, `${name}-12-31`]);
      await pool.query(`INSERT INTO app.sections(id,school_id,academic_year_id,grade_id,shift_id,name) VALUES($1,$2,$3,$4,$5,'A')`, [section, schoolId, year, grade, shift]);
      years.push({ year, section, shift, point, name });
    }
    return years;
  }

  async function addAttendance(schoolId: string, stu: string, x: { year: string; section: string; shift: string; point: string; name: string }) {
    const date = `${x.name}-04-10`, enrollment = randomUUID(), day = randomUUID(), session = randomUUID();
    await pool.query(`INSERT INTO app.enrollments(id,school_id,academic_year_id,student_id,section_id,valid_from,valid_to) VALUES($1,$2,$3,$4,$5,$6,$7)`, [enrollment, schoolId, x.year, stu, x.section, `${x.name}-01-01`, `${x.name}-12-31`]);
    await pool.query(`INSERT INTO app.gate_days(id,school_id,school_day,shift_id,state) VALUES($1,$2,$3,$4,'CLOSED')`, [day, schoolId, date, x.shift]);
    await pool.query(`INSERT INTO app.gate_expected(school_id,gate_day_id,student_id,section_id,enrollment_snapshot) VALUES($1,$2,$3,$4,$5)`, [schoolId, day, stu, x.section, JSON.stringify({ enrollmentId: enrollment })]);
    await pool.query(`INSERT INTO app.gate_entries(school_id,gate_day_id,gate_point_id,student_id,observed_at,effective_arrival_at,actor_id) VALUES($1,$2,$3,$4,$5,$5,$6)`, [schoolId, day, x.point, stu, `${date}T12:00:00Z`, actor]);
    await pool.query(`INSERT INTO app.class_sessions(id,school_id,section_id,school_day,state) VALUES($1,$2,$3,$4,'CLOSED')`, [session, schoolId, x.section, date]);
    await pool.query(`INSERT INTO app.class_results(school_id,session_id,student_id,school_day) VALUES($1,$2,$3,$4)`, [schoolId, session, stu, date]);
    await pool.query(`INSERT INTO app.import_jobs(school_id,kind,file_name,file_fingerprint,academic_year_id,status) VALUES($1,'ROSTER','synthetic.csv',$2,$3,'COMMITTED')`, [schoolId, '0'.repeat(64), x.year]);
    return { enrollment, day };
  }

  beforeEach(async () => {
    school = randomUUID(); otherSchool = randomUUID(); actor = randomUUID(); student = randomUUID();
    const years = await buildSchool(school, ['2025', '2026']);
    const outside = (await buildSchool(otherSchool, ['2025']))[0];
    target = years[0].year; otherYear = years[1].year; otherSchoolYear = outside.year;
    targetSection = years[0].section; otherSection = years[1].section;
    await pool.query(`INSERT INTO app.accounts(id,auth_subject,email,given_names,family_names) VALUES($1,$2,$2,'Synthetic','Administrator')`, [actor, `${actor}@example.invalid`]);
    await pool.query(`INSERT INTO app.account_roles(account_id,school_id,role,valid_from) VALUES($1,$2,'ADMIN','2020-01-01')`, [actor, school]);
    await pool.query(`INSERT INTO app.account_mfa(account_id,secret) VALUES($1,'SYNTHETIC')`, [actor]);
    await pool.query(`INSERT INTO app.students(id,school_id,code,given_names,family_names) VALUES($1,$2,'SYN','Synthetic','Student')`, [student, school]);
    const outsideStudent = randomUUID();
    await pool.query(`INSERT INTO app.students(id,school_id,code,given_names,family_names) VALUES($1,$2,'SYN','Synthetic','Student')`, [outsideStudent, otherSchool]);
    const first = await addAttendance(school, student, years[0]);
    targetEnrollment = first.enrollment; targetDay = first.day;
    otherEnrollment = (await addAttendance(school, student, years[1])).enrollment;
    otherSchoolEnrollment = (await addAttendance(otherSchool, outsideStudent, outside)).enrollment;
  });

  it('removes the selected year and attendance while preserving the same student in another year and another school', async () => {
    const preview = await service.preview(actor, school, target);
    expect(preview.counts).toEqual({ enrollments: 1, gateEntries: 1, classResults: 1 });
    const context = ctx();
    const input = { yearName: '2025', reason: 'Retirar padrón de demostración', previewToken: preview.previewToken };
    const result = await service.remove(actor, school, target, input, undefined, context);
    expect(result.counts).toEqual(preview.counts);
    expect(await service.remove(actor, school, target, input, undefined, context)).toEqual(result);
    expect((await pool.query(`SELECT id FROM app.enrollments WHERE id=ANY($1::uuid[]) ORDER BY id`, [[targetEnrollment, otherEnrollment, otherSchoolEnrollment]])).rows.map(r => r.id).sort()).toEqual([otherEnrollment, otherSchoolEnrollment].sort());
    expect((await pool.query(`SELECT id FROM app.students WHERE id=$1`, [student])).rowCount).toBe(1);
    expect((await pool.query(`SELECT academic_year_id FROM app.import_jobs WHERE academic_year_id=ANY($1::uuid[]) ORDER BY academic_year_id`, [[target, otherYear, otherSchoolYear]])).rows.map(r => r.academic_year_id).sort()).toEqual([otherYear, otherSchoolYear].sort());
    expect((await pool.query(`SELECT COUNT(*)::int AS n FROM app.gate_entries WHERE school_id=$1`, [school])).rows[0].n).toBe(1);
    expect((await pool.query(`SELECT COUNT(*)::int AS n FROM app.class_results WHERE school_id=$1`, [school])).rows[0].n).toBe(1);
    expect((await pool.query(`SELECT COUNT(*)::int AS n FROM app.gate_entries WHERE school_id=$1`, [otherSchool])).rows[0].n).toBe(1);
    expect((await pool.query(`SELECT COUNT(*)::int AS n FROM app.class_results WHERE school_id=$1`, [otherSchool])).rows[0].n).toBe(1);
  });

  it('rejects a wrong year, a stale preview and an unverified session without deleting records', async () => {
    const preview = await service.preview(actor, school, target);
    const input = { yearName: '2025', reason: 'Retirar padrón de demostración', previewToken: preview.previewToken };
    await expect(service.remove(actor, school, target, { ...input, yearName: '2026' }, undefined, ctx())).rejects.toBeTruthy();
    await expect(service.remove(actor, school, target, input, undefined, ctx(false))).rejects.toBeTruthy();
    await pool.query(`UPDATE app.enrollments SET version=version+1 WHERE id=$1`, [targetEnrollment]);
    await expect(service.remove(actor, school, target, input, undefined, ctx())).rejects.toMatchObject({ code: 'ROSTER_PREVIEW_STALE' });
    expect((await pool.query(`SELECT id FROM app.enrollments WHERE id=ANY($1::uuid[])`, [[targetEnrollment, otherEnrollment, otherSchoolEnrollment]])).rowCount).toBe(3);
  });

  it('refuses an ambiguous gate day shared with another annual roster', async () => {
    const extra = randomUUID();
    await pool.query(`INSERT INTO app.students(id,school_id,code,given_names,family_names) VALUES($1,$2,'OTHER','Synthetic','Student')`, [extra, school]);
    await pool.query(`INSERT INTO app.gate_expected(school_id,gate_day_id,student_id,section_id,enrollment_snapshot) VALUES($1,$2,$3,$4,'{}')`, [school, targetDay, extra, otherSection]);
    await expect(service.preview(actor, school, target)).rejects.toMatchObject({ code: 'ROSTER_YEAR_AMBIGUOUS' });
    expect((await pool.query(`SELECT id FROM app.enrollments WHERE id=ANY($1::uuid[])`, [[targetEnrollment, otherEnrollment, otherSchoolEnrollment]])).rowCount).toBe(3);
    expect((await pool.query(`SELECT COUNT(*)::int AS n FROM app.gate_expected WHERE gate_day_id=$1`, [targetDay])).rows[0].n).toBe(2);
  });

  it('refuses a cross-year discrepancy that references a target-year gate record', async () => {
    const gateEntry = (await pool.query(`SELECT id FROM app.gate_entries WHERE gate_day_id=$1`, [targetDay])).rows[0].id;
    const session = (await pool.query(`SELECT id FROM app.class_sessions WHERE section_id=$1`, [otherSection])).rows[0].id;
    await pool.query(`INSERT INTO app.discrepancies(school_id,student_id,section_id,school_day,discrepancy_type,gate_state,classroom_state,gate_entry_id,class_session_id)
      VALUES($1,$2,$3,'2026-04-10','ENTRY_ABSENT','PRESENT','ABSENT',$4,$5)`, [school, student, otherSection, gateEntry, session]);
    await expect(service.preview(actor, school, target)).rejects.toMatchObject({ code: 'ROSTER_YEAR_AMBIGUOUS' });
    expect((await pool.query(`SELECT id FROM app.gate_entries WHERE id=$1`, [gateEntry])).rowCount).toBe(1);
    expect((await pool.query(`SELECT gate_entry_id FROM app.discrepancies WHERE class_session_id=$1`, [session])).rows[0].gate_entry_id).toBe(gateEntry);
  });

  it('requires a fresh preview if an unlinked correction was added after review', async () => {
    const preview = await service.preview(actor, school, target);
    await pool.query(`INSERT INTO app.corrections(school_id,context,student_id,school_day,type,reason,requested_by)
      VALUES($1,'GATE',$2,'2025-04-10','JUSTIFICATION','Synthetic reason',$3)`, [school, student, actor]);
    await expect(service.remove(actor, school, target, { yearName: '2025', reason: 'Retirar padrón de demostración', previewToken: preview.previewToken }, undefined, ctx()))
      .rejects.toMatchObject({ code: 'ROSTER_PREVIEW_STALE' });
    expect((await pool.query(`SELECT id FROM app.enrollments WHERE id=$1`, [targetEnrollment])).rowCount).toBe(1);
  });

  it('does not delete an unlinked correction belonging to overlapping annual rosters', async () => {
    await pool.query(`UPDATE app.academic_years SET start_date='2025-01-01' WHERE id=$1`, [otherYear]);
    await pool.query(`UPDATE app.enrollments SET valid_from='2025-01-01' WHERE id=$1`, [otherEnrollment]);
    const correction = (await pool.query(`INSERT INTO app.corrections(school_id,context,student_id,school_day,type,reason,requested_by)
      VALUES($1,'GATE',$2,'2025-04-10','JUSTIFICATION','Synthetic reason',$3) RETURNING id`, [school, student, actor])).rows[0].id;
    await expect(service.preview(actor, school, target)).rejects.toMatchObject({ code: 'ROSTER_YEAR_AMBIGUOUS' });
    expect((await pool.query(`SELECT id FROM app.corrections WHERE id=$1`, [correction])).rowCount).toBe(1);
    expect((await pool.query(`SELECT id FROM app.enrollments WHERE id=ANY($1::uuid[])`, [[targetEnrollment, otherEnrollment, otherSchoolEnrollment]])).rowCount).toBe(3);
  });

  it('preserves records protected by an active retention policy', async () => {
    await pool.query(`INSERT INTO app.retention_policies(school_id,category,retention_days,legal_basis,created_by) VALUES($1,'ATTENDANCE',3650,'Synthetic policy',$2)`, [school, actor]);
    await expect(service.preview(actor, school, target)).rejects.toMatchObject({ code: 'ROSTER_RETENTION_ACTIVE' });
    expect((await pool.query(`SELECT id FROM app.enrollments WHERE id=ANY($1::uuid[])`, [[targetEnrollment, otherEnrollment, otherSchoolEnrollment]])).rowCount).toBe(3);
  });

  it('does not delete a roster while its attendance scan is in use', async () => {
    const point = (await pool.query(`SELECT gate_point_id FROM app.gate_entries WHERE gate_day_id=$1`, [targetDay])).rows[0].gate_point_id;
    await pool.query(`INSERT INTO app.scan_contexts(school_id,actor_id,context,gate_day_id,gate_point_id,last_activity_at)
      VALUES($1,$2,'GATE',$3,$4,'2026-12-06T14:59:00Z')`, [school, actor, targetDay, point]);
    await expect(service.preview(actor, school, target)).rejects.toMatchObject({ code: 'ROSTER_IN_USE' });
    expect((await pool.query(`SELECT id FROM app.enrollments WHERE id=ANY($1::uuid[])`, [[targetEnrollment, otherEnrollment, otherSchoolEnrollment]])).rowCount).toBe(3);
  });

  it('rolls back every deletion if the final audit write fails', async () => {
    const preview = await service.preview(actor, school, target);
    const context = ctx();
    await expect(service.remove(actor, school, target, { yearName: '2025', reason: 'Retirar padrón de demostración', previewToken: preview.previewToken }, 'x'.repeat(65), context)).rejects.toBeTruthy();
    expect((await pool.query(`SELECT id FROM app.enrollments WHERE id=ANY($1::uuid[])`, [[targetEnrollment, otherEnrollment, otherSchoolEnrollment]])).rowCount).toBe(3);
    expect((await pool.query(`SELECT id FROM app.gate_entries WHERE gate_day_id=$1`, [targetDay])).rowCount).toBe(1);
    expect((await pool.query(`SELECT id FROM app.class_results WHERE school_id=$1 AND school_day='2025-04-10'`, [school])).rowCount).toBe(1);
    expect((await pool.query(`SELECT id FROM app.import_jobs WHERE school_id=$1 AND academic_year_id=$2`, [school, target])).rowCount).toBe(1);
    expect((await pool.query(`SELECT id FROM app.idempotency_records WHERE idempotency_key=$1`, [context.idempotencyKey])).rowCount).toBe(0);
  });

  it('commits concurrent retries only once and leaves the other years intact', async () => {
    const preview = await service.preview(actor, school, target);
    const context = ctx();
    const input = { yearName: '2025', reason: 'Retirar padrón de demostración', previewToken: preview.previewToken };
    const [first, retry] = await Promise.all([
      service.remove(actor, school, target, input, undefined, context),
      service.remove(actor, school, target, input, undefined, context),
    ]);
    expect(retry).toEqual(first);
    expect((await pool.query(`SELECT id FROM app.audit_events WHERE school_id=$1 AND object_id=$2 AND action='ANNUAL_ROSTER_DELETED'`, [school, target])).rowCount).toBe(1);
    expect((await pool.query(`SELECT id FROM app.enrollments WHERE id=ANY($1::uuid[])`, [[otherEnrollment, otherSchoolEnrollment]])).rowCount).toBe(2);
  });

  it('completes authenticated preview and deletion through the HTTP boundary', async () => {
    const handlers = createRosterDeletionHandlers({ identify: token => auth.getMe(token), authorize: async (id, schoolId) => {
      const roles = await pool.query(`SELECT id FROM app.account_roles WHERE account_id=$1 AND school_id=$2 AND role='ADMIN'`, [id, schoolId]);
      if (!roles.rowCount) throw new Error('No administrative role');
    }, service: () => service });
    const token = ctx().sessionToken;
    const cookie = `school_session=${encodeURIComponent(token)}`;
    const base = `http://school.test/api/v1/roster/deletion?schoolId=${school}`;
    const response = await handlers.GET(new Request(`${base}&academicYearId=${target}`, { headers: { cookie } }));
    expect(response.status).toBe(200);
    const preview = await response.json();
    expect(preview.counts).toEqual({ enrollments: 1, gateEntries: 1, classResults: 1 });
    const deletion = await handlers.POST(new Request(base, { method: 'POST', headers: { cookie, origin: 'http://school.test', 'content-type': 'application/json', 'Idempotency-Key': randomUUID() },
      body: JSON.stringify({ academicYearId: target, yearName: '2025', reason: 'Retirar padrón de demostración', previewToken: preview.previewToken }) }));
    expect(deletion.status).toBe(200);
    expect((await deletion.json()).counts).toEqual(preview.counts);
    expect((await pool.query(`SELECT id FROM app.enrollments WHERE id=ANY($1::uuid[])`, [[targetEnrollment, otherEnrollment, otherSchoolEnrollment]])).rowCount).toBe(2);
  });
});
