import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { getAppPool } from '../../src/server/db/pool.js';
import { AuthService } from '../../src/server/auth/auth_service.js';
import { ControlledTestClock } from '../../src/server/utils/clock.js';
import { StudentService } from '../../src/server/students/student_service.js';
import { StudentTransactions, type StudentMutationContext } from '../../src/server/students/student_transactions.js';

describe('ST-05 PostgreSQL atomic student mutations', () => {
  const pool = getAppPool(), school = randomUUID(), actor = randomUUID();
  const clock = new ControlledTestClock('2026-11-08T15:00:00Z');
  const auth = new AuthService(pool, clock, 'synthetic-student-transaction-secret-32-chars');
  const service = new StudentService(pool, clock, auth);
  const context = (hash = 'a'.repeat(64)): StudentMutationContext => ({
    sessionToken: auth.createSessionToken({ accountId: actor, epoch: 1, expiresAt: clock.now().getTime() + 60000, mfaVerified: true }),
    idempotencyKey: randomUUID(), requestHash: hash, operationName: 'student.test', httpStatus: 201,
  });
  const input = { code: 'SYN-001', givenNames: 'Synthetic', familyNames: 'Fixture' };
  beforeAll(async () => {
    await pool.query(`INSERT INTO app.schools(id,name) VALUES($1,'Synthetic student transaction fixture')`, [school]);
    await pool.query(`INSERT INTO app.accounts(id,auth_subject,email,given_names,family_names) VALUES($1::uuid,$1::text,$2,'Synthetic','Administrator')`, [actor, `${actor}@example.invalid`]);
    await pool.query(`INSERT INTO app.account_roles(account_id,school_id,role,valid_from) VALUES($1,$2,'ADMIN','2026-01-01')`, [actor, school]);
    await pool.query(`INSERT INTO app.account_mfa(account_id,secret) VALUES($1,'SYNTHETICFIXTURE')`, [actor]);
  });
  afterAll(async () => {
    // Audit is append-only; retain its synthetic school/account identity for traceability.
    await pool.query('DELETE FROM app.idempotency_records WHERE actor_id=$1', [actor]);
    await pool.query('DELETE FROM app.student_qr_credentials WHERE school_id=$1', [school]);
    await pool.query('DELETE FROM app.enrollments WHERE school_id=$1', [school]);
    await pool.query('DELETE FROM app.students WHERE school_id=$1', [school]);
  });
  it('concurrent same-key requests commit one student/audit/result; changed body is rejected unchanged', async () => {
    const ctx = context();
    const [first, replay] = await Promise.all([service.createStudent(actor,school,input,undefined,ctx), service.createStudent(actor,school,input,undefined,ctx)]);
    expect(replay).toEqual(first);
    await expect(service.createStudent(actor,school,{ ...input, code: 'SYN-OTHER' },undefined,{ ...ctx, requestHash: 'b'.repeat(64) })).rejects.toMatchObject({ code: 'IDEMPOTENCY_CONFLICT' });
    expect((await pool.query('SELECT id FROM app.students WHERE school_id=$1',[school])).rowCount).toBe(1);
    expect((await pool.query("SELECT id FROM app.audit_events WHERE school_id=$1 AND action='STUDENT_CREATED'",[school])).rowCount).toBe(1);
    expect((await pool.query('SELECT response_body FROM app.idempotency_records WHERE actor_id=$1',[actor])).rows).toEqual([{ response_body: first }]);
  });
  it('a stale version writes nothing and deactivation atomically revokes pending and active credentials', async () => {
    const student = await service.createStudent(actor,school,{ ...input, code: 'SYN-002' });
    await expect(service.updateStudent(actor,school,student.id,{ expectedVersion: 2, reason: 'Synthetic stale edit', givenNames: 'Changed' },undefined,context())).rejects.toMatchObject({ statusCode: 409 });
    expect(await service.getStudent(actor,school,student.id)).toEqual(student);
    for (const [index,status] of ['ACTIVE','PENDING'].entries()) await pool.query(`INSERT INTO app.student_qr_credentials(school_id,student_id,token_hash,status) VALUES($1,$2,$3,$4)`, [school,student.id,`${randomUUID().replaceAll('-','')}${index}`.padEnd(64,'0'),status]);
    const ctx = context();
    const result = await service.deactivateStudent(actor,school,student.id,{ expectedVersion: 1, reason: 'Synthetic deactivation' },undefined,ctx);
    expect(result.status).toBe('INACTIVE');
    expect(await service.deactivateStudent(actor,school,student.id,{ expectedVersion: 1, reason: 'Synthetic deactivation' },undefined,ctx)).toEqual(result);
    const credentials = (await pool.query('SELECT status,revoked_by,revocation_reason FROM app.student_qr_credentials WHERE student_id=$1',[student.id])).rows;
    expect(credentials).toHaveLength(2);
    for (const row of credentials) expect(row).toMatchObject({ status: 'REVOKED', revoked_by: actor, revocation_reason: 'Synthetic deactivation' });
    expect((await pool.query("SELECT id FROM app.audit_events WHERE object_id=$1 AND action='STUDENT_DEACTIVATED'",[student.id])).rowCount).toBe(1);
  });
  it('filters DNI and canonical shifts through effective school-day enrollments', async () => {
    const level = randomUUID(), grade = randomUUID(), shift = randomUUID(), year = randomUUID(), section = randomUUID();
    await pool.query(`INSERT INTO app.levels(id,school_id,code,name) VALUES($1,$2,'PRIMARIA','Synthetic level')`, [level,school]);
    await pool.query(`INSERT INTO app.grades(id,school_id,level_id,code,name) VALUES($1,$2,$3,'SYN','Synthetic grade')`, [grade,school,level]);
    await pool.query(`INSERT INTO app.shifts(id,school_id,level_id,code,name) VALUES($1,$2,$3,'MANANA','Synthetic shift')`, [shift,school,level]);
    await pool.query(`INSERT INTO app.academic_years(id,school_id,name,start_date,end_date) VALUES($1,$2,'Synthetic 2026','2026-01-01','2026-12-31')`, [year,school]);
    await pool.query(`INSERT INTO app.sections(id,school_id,academic_year_id,grade_id,shift_id,name) VALUES($1,$2,$3,$4,$5,'Synthetic section')`, [section,school,year,grade,shift]);
    const current = await service.createStudent(actor,school,{ ...input,code: 'SYN-CURRENT',documentType:'DNI',documentNumber:'12345678' });
    const future = await service.createStudent(actor,school,{ ...input,code: 'SYN-FUTURE' });
    for (const [student,from] of [[current.id,'2026-01-01'],[future.id,'2026-11-09']]) {
      await pool.query(`INSERT INTO app.enrollments(school_id,academic_year_id,student_id,section_id,valid_from,reason) VALUES($1,$2,$3,$4,$5,'Synthetic enrollment')`,[school,year,student,section,from]);
    }
    expect((await service.listStudents(actor,school,{ shift:'morning',dni:'12345678' })).items.map(row => row.id)).toEqual([current.id]);
    expect((await service.listStudents(actor,school,{ shift:'morning' })).items.map(row => row.id)).toEqual([current.id]);
    expect((await service.listStudents(actor,school,{ shift:'afternoon' })).items).toEqual([]);
  });
  it('expired authorization at commit rolls back the data and idempotency result together', async () => {
    const ctx = context();
    await expect(new StudentTransactions(pool,clock,auth).run(actor,school,async client => {
      await client.query(`INSERT INTO app.students(school_id,code,given_names,family_names) VALUES($1,'SYN-ROLLBACK','Synthetic','Fixture')`,[school]);
      clock.advance(61000);
      return { id: randomUUID() };
    },ctx)).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
    expect((await pool.query("SELECT id FROM app.students WHERE school_id=$1 AND code='SYN-ROLLBACK'",[school])).rowCount).toBe(0);
    expect((await pool.query('SELECT id FROM app.idempotency_records WHERE actor_id=$1 AND idempotency_key=$2',[actor,ctx.idempotencyKey])).rowCount).toBe(0);
  });
});
