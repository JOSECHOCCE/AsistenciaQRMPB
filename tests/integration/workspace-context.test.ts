import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import type { PoolClient, Pool } from 'pg';
import { getAppPool } from '../../src/server/db/pool.js';
import { ControlledTestClock } from '../../src/server/utils/clock.js';
import { WorkspaceService } from '../../src/server/workspace/workspace_service.js';

const pool = getAppPool();
const ids = Object.fromEntries(['school', 'otherSchool', 'account', 'otherAccount', 'section', 'otherSection', 'foreignSection', 'student', 'otherStudent', 'guardian', 'otherGuardian'].map(key => [key, randomUUID()]));
let client: PoolClient;
let service: WorkspaceService;
const session = { accountId: ids.account, roles: ['TEACHER', 'GUARDIAN', 'ADMIN'] as ('TEACHER'|'GUARDIAN'|'ADMIN')[], mfaRequired: true, mfaVerified: true, expiresAt: '2099-01-01T00:00:00Z' };

beforeAll(async () => {
  if (!['localhost', '127.0.0.1', '::1'].includes(pool.options.host || 'localhost')) throw new Error('Workspace integration requires a local synthetic PostgreSQL fixture.');
  client = await pool.connect();
  await client.query('BEGIN');
  service = new WorkspaceService(client as unknown as Pool, new ControlledTestClock('2026-10-27T12:00:00Z'));
  for (const account of [ids.account, ids.otherAccount]) await client.query(`INSERT INTO app.accounts (id,auth_subject,email,given_names,family_names) VALUES ($1::uuid,$1::text,$2,'Synthetic','Account')`, [account, `${account}@example.test`]);
  for (const [school, timezone] of [[ids.school, 'America/Lima'], [ids.otherSchool, 'Pacific/Kiritimati']]) {
    await client.query(`INSERT INTO app.schools(id,name,timezone) VALUES($1,'Synthetic School',$2)`, [school,timezone]);
    const year = (await client.query(`INSERT INTO app.academic_years(school_id,name,start_date,end_date,status) VALUES($1,'2026','2026-01-01','2026-12-31','OPEN') RETURNING id`, [school])).rows[0].id;
    const level = (await client.query(`INSERT INTO app.levels(school_id,code,name) VALUES($1,'PRIMARY','Primaria') RETURNING id`, [school])).rows[0].id;
    const grade = (await client.query(`INSERT INTO app.grades(school_id,level_id,code,name) VALUES($1,$2,'4','4.°') RETURNING id`, [school,level])).rows[0].id;
    const shift = (await client.query(`INSERT INTO app.shifts(school_id,level_id,code,name) VALUES($1,$2,'AM','Mañana') RETURNING id`, [school,level])).rows[0].id;
    for (const section of school === ids.school ? [ids.section,ids.otherSection] : [ids.foreignSection]) await client.query(`INSERT INTO app.sections(id,school_id,academic_year_id,grade_id,shift_id,name) VALUES($1,$2,$3,$4,$5,$6)`, [section,school,year,grade,shift,section.slice(0,8)]);
  }
  for (const [account, school, role] of [[ids.account,ids.school,'TEACHER'],[ids.account,ids.school,'GUARDIAN'],[ids.account,ids.otherSchool,'ADMIN'],[ids.otherAccount,ids.school,'TEACHER']]) await client.query(`INSERT INTO app.account_roles(account_id,school_id,role,valid_from) VALUES($1,$2,$3,'2026-01-01')`, [account,school,role]);
  for (const [account, section] of [[ids.account,ids.section],[ids.otherAccount,ids.otherSection]]) {
    await client.query(`INSERT INTO app.section_staff_assignments(school_id,section_id,account_id,role_type,valid_from,assigned_by) VALUES($1,$2,$3,'FIRST_REGISTRAR','2026-01-01',$3)`, [ids.school,section,account]);
    await client.query(`INSERT INTO app.scope_grants(account_id,permission,scope_type,scope_id,valid_from) VALUES($1,'class.start','SECTION',$2,'2026-01-01')`, [account,section]);
  }
  for (const [student, guardian, account] of [[ids.student,ids.guardian,ids.account],[ids.otherStudent,ids.otherGuardian,ids.otherAccount]]) {
    await client.query(`INSERT INTO app.students(id,school_id,code,given_names,family_names) VALUES($1::uuid,$2,$1::text,'Synthetic','Student')`, [student,ids.school]);
    await client.query(`INSERT INTO app.guardians(id,school_id,account_id,given_names,family_names) VALUES($1,$2,$3,'Synthetic','Guardian')`, [guardian,ids.school,account]);
    await client.query(`INSERT INTO app.guardian_student_links(school_id,guardian_id,student_id,valid_from) VALUES($1,$2,$3,'2026-01-01')`, [ids.school,guardian,student]);
  }
});
beforeEach(async () => { await client.query('SAVEPOINT workspace_case'); });
afterEach(async () => { await client.query('ROLLBACK TO SAVEPOINT workspace_case'); });
afterAll(async () => { if (client) { await client.query('ROLLBACK'); client.release(); } });

describe('ST00 real PostgreSQL self context', () => {
  it('reports the versioned Aula switch without changing Gate access', async () => {
    const before = (await service.getWorkspace(session)).schools.find(item => item.id === ids.school)!;
    await client.query(`UPDATE app.schools SET class_enabled = FALSE, version = version + 1 WHERE id = $1`, [ids.school]);
    const disabled = (await service.getWorkspace(session)).schools.find(item => item.id === ids.school)!;
    expect(disabled).toMatchObject({ classEnabled: false, gateEnabled: before.gateEnabled, channelsVersion: before.channelsVersion! + 1 });
    await client.query(`UPDATE app.schools SET class_enabled = TRUE, version = version + 1 WHERE id = $1`, [ids.school]);
    expect((await service.getWorkspace(session)).schools.find(item => item.id === ids.school)).toMatchObject({
      classEnabled: true, gateEnabled: before.gateEnabled, channelsVersion: disabled.channelsVersion! + 1, roles: before.roles,
    });
  });

  it('scopes roles by school and returns active school sections (DEC-22) and personally linked students', async () => {
    const result = await service.getWorkspace(session);
    const school = result.schools.find(item => item.id === ids.school)!;
    expect(school.roles).toEqual(['GUARDIAN','TEACHER']);
    expect(school.contexts.filter(item => item.kind === 'SECTION').map(item => item.id).sort()).toEqual([ids.section, ids.otherSection].sort());
    expect(school.contexts.filter(item => item.kind === 'STUDENT').map(item => item.id)).toEqual([ids.student]);
    expect(result.schools.find(item => item.id === ids.otherSchool)!.day).toBe('2026-10-28');
    expect(JSON.stringify(result)).not.toMatch(/document_number|password|@example/);
  });
  it('does not broaden the family context of a simultaneous administrator', async () => {
    await client.query(`INSERT INTO app.account_roles(account_id,school_id,role,valid_from) VALUES($1,$2,'ADMIN','2026-01-01')`, [ids.account,ids.school]);
    const result = await service.getWorkspace(session);
    expect(result.schools.find(item => item.id === ids.school)!.contexts.filter(item => item.role === 'GUARDIAN').map(item => item.id)).toEqual([ids.student]);
  });
  it('drops revoked guardian links and expired roles on the next read while granting DEC-22 automatic access to active CONTROL_STAFF', async () => {
    await client.query(`UPDATE app.guardian_student_links SET status='REVOKED' WHERE guardian_id=$1`, [ids.guardian]);
    let result = await service.getWorkspace(session);
    expect(result.schools.find(item => item.id === ids.school)!.contexts.filter(item => item.kind === 'STUDENT')).toEqual([]);
    await client.query(`INSERT INTO app.account_roles(account_id,school_id,role,valid_from) VALUES($1,$2,'CONTROL_STAFF','2026-01-01')`, [ids.account, ids.school]);
    result = await service.getWorkspace(session);
    expect(result.schools.find(item => item.id === ids.school)!.contexts.some(item => item.kind === 'GATE_SHIFT' && item.role === 'CONTROL_STAFF')).toBe(true);
    await client.query(`UPDATE app.account_roles SET valid_to='2026-10-26' WHERE account_id=$1 AND school_id=$2 AND role IN ('TEACHER','CONTROL_STAFF')`, [ids.account, ids.school]);
    result = await service.getWorkspace(session);
    expect(result.schools.find(item => item.id === ids.school)!.contexts).toEqual([]);
  });
  it('filters future/expired roles and refuses inactive accounts or incomplete MFA', async () => {
    await expect(service.getWorkspace({ ...session, mfaRequired: false, mfaVerified: false })).rejects.toMatchObject({ statusCode: 403 });
    await client.query(`UPDATE app.account_roles SET valid_from='2027-01-01' WHERE account_id=$1 AND role='TEACHER'`, [ids.account]);
    await client.query(`UPDATE app.account_roles SET valid_to='2026-10-26' WHERE account_id=$1 AND role='GUARDIAN'`, [ids.account]);
    const result = await service.getWorkspace(session);
    expect(result.schools.map(item => item.id)).toEqual([ids.otherSchool]);
    await expect(service.getWorkspace({ ...session, mfaVerified: false })).rejects.toMatchObject({ statusCode: 403 });
    await client.query(`UPDATE app.accounts SET active=false WHERE id=$1`, [ids.account]);
    await expect(service.getWorkspace(session)).rejects.toMatchObject({ statusCode: 401 });
  });
  it('independent: future and expired role/link scopes cannot return context', async () => {
    await client.query(`UPDATE app.account_roles SET valid_from='2027-01-01' WHERE account_id=$1 AND school_id=$2 AND role='TEACHER'`,[ids.account, ids.school]);
    await client.query(`UPDATE app.guardian_student_links SET valid_to='2026-10-26' WHERE guardian_id=$1`,[ids.guardian]);
    expect((await service.getWorkspace(session)).schools.find(s => s.id === ids.school)!.contexts).toEqual([]);
  });
  it('independent: rejected expired-session read changes no fixture data', async () => {
    const snapshot = async () => (await client.query(`SELECT md5(jsonb_build_object('account',(SELECT to_jsonb(a) FROM app.accounts a WHERE id=$1),'roles',(SELECT jsonb_agg(r) FROM app.account_roles r WHERE account_id=$1),'grants',(SELECT jsonb_agg(g) FROM app.scope_grants g WHERE account_id=$1))::text) AS hash`,[ids.account])).rows[0].hash;
    const before = await snapshot();
    await expect(service.getWorkspace({...session,expiresAt:'2026-10-26T00:00:00Z'})).rejects.toMatchObject({statusCode:401});
    expect(await snapshot()).toBe(before);
  });
});
