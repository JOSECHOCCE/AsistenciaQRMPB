import { beforeEach, describe, expect, it, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import { getAppPool } from '../../src/server/db/pool.js';
import { AuthService } from '../../src/server/auth/auth_service.js';
import { StructureService } from '../../src/server/structure/structure_service.js';
import { ControlledTestClock } from '../../src/server/utils/clock.js';
import { createStructureHandlers } from '../../src/server/structure/structure_http.js';

describe('ST03 production structure boundary', () => {
  const pool = getAppPool();
  const clock = new ControlledTestClock('2026-05-04T15:00:00Z');
  const auth = new AuthService(pool, clock, 'st03-isolated-test-secret-at-least-32-characters');
  const service = new StructureService(pool, clock, auth);
  let school: string, actor: string;
  let year: Awaited<ReturnType<typeof service.createYear>>;
  let level: Awaited<ReturnType<typeof service.createStructure>>;
  let grade: typeof level, shift: typeof level, section: typeof level, room: typeof level;
  let token: string;
  const handlers = createStructureHandlers({ identify: value => auth.getMe(value),
    authorize: async (actorId,schoolId,admin) => {
      const rows = await pool.query(`SELECT 1 FROM app.account_roles WHERE account_id=$1 AND school_id=$2 AND (NOT $3::boolean OR role='ADMIN')`, [actorId,schoolId,admin]);
      if (!rows.rowCount) throw new Error('Authorization denied');
    }, service: () => service });

  beforeEach(async () => {
    school = randomUUID(); actor = randomUUID();
    await pool.query(`INSERT INTO app.schools(id,name,timezone,status) VALUES($1,'Synthetic ST03','America/Lima','ACTIVE')`, [school]);
    await pool.query(`INSERT INTO app.accounts(id,auth_provider,auth_subject,email,given_names,family_names)
      VALUES($1::uuid,'LOCAL',$1::text,$2,'Synthetic','Administrator')`, [actor, `${actor}@example.invalid`]);
    await pool.query(`INSERT INTO app.account_roles(account_id,school_id,role,valid_from) VALUES($1,$2,'ADMIN','2026-01-01')`, [actor, school]);
    await pool.query(`INSERT INTO app.account_mfa(account_id,secret) VALUES($1,repeat('A',32))`, [actor]);
    token = auth.createSessionToken({ accountId: actor,epoch: 1,expiresAt: clock.now().getTime()+3600000,mfaVerified: true });
    year = await service.createYear(actor, school, { name: '2026', startDate: '2026-03-01', endDate: '2026-12-20' });
    level = await service.createStructure(actor, school, { kind: 'LEVEL', name: 'Primary' });
    grade = await service.createStructure(actor, school, { kind: 'GRADE', name: 'First', levelId: level.id });
    shift = await service.createStructure(actor, school, { kind: 'SHIFT', name: 'Morning', levelId: level.id });
    section = await service.createStructure(actor, school, { kind: 'SECTION', name: 'A', academicYearId: year.id, gradeId: grade.id, shiftId: shift.id });
    room = await service.createStructure(actor, school, { kind: 'ROOM', name: 'Room 101' });
  });

  it('reads rooms, gates and annual section metadata without mixing room identity', async () => {
    const gate = await service.createStructure(actor, school, { kind: 'GATE_POINT', name: 'North gate' });
    expect((await service.listStructure(actor, school, { kind: 'ROOM' })).items).toContainEqual(expect.objectContaining({ id: room.id, kind: 'ROOM' }));
    expect((await service.listStructure(actor, school, { kind: 'GATE_POINT' })).items).toContainEqual(expect.objectContaining({ id: gate.id }));
    expect((await service.listStructure(actor, school, { kind: 'SECTION', academicYearId: year.id })).items).toContainEqual(expect.objectContaining({ id: section.id, academicYearId: year.id, shiftId: shift.id }));
  });

  it('deactivates a used level without deleting its references and audits the change', async () => {
    const result = await service.updateStructure(actor, school, level.id, { active: false, expectedVersion: level.version, reason: 'Retain historical references' });
    expect(result).toMatchObject({ active: false, version: level.version + 1 });
    expect((await pool.query('SELECT level_id FROM app.grades WHERE id=$1', [grade.id])).rows[0].level_id).toBe(level.id);
    expect((await pool.query(`SELECT reason FROM app.audit_events WHERE object_id=$1 AND action='STRUCTURE_LEVEL_UPDATED'`, [level.id])).rows).toEqual([{ reason: 'Retain historical references' }]);
  });

  it('rejects edits and reopening of closed years and section writes without changing data', async () => {
    await pool.query(`UPDATE app.academic_years SET status='CLOSED' WHERE id=$1`, [year.id]);
    await expect(service.updateYear(actor, school, year.id, { status: 'OPEN', expectedVersion: 1, reason: 'Attempt closed-year reopening' })).rejects.toThrow();
    await expect(service.updateStructure(actor, school, section.id, { name: 'Changed', expectedVersion: 1, reason: 'Attempt closed-year editing' })).rejects.toThrow();
    await expect(service.createStructure(actor, school, { kind: 'SECTION', name: 'B', academicYearId: year.id, gradeId: grade.id, shiftId: shift.id })).rejects.toThrow();
    await expect(service.assignRoom(actor, school, assignment())).rejects.toThrow();
    expect((await pool.query('SELECT name,version FROM app.sections WHERE id=$1', [section.id])).rows[0]).toEqual({ name: 'A', version: 1 });
    expect((await pool.query('SELECT status,version FROM app.academic_years WHERE id=$1', [year.id])).rows[0]).toEqual({ status: 'CLOSED', version: 1 });
  });

  it('permits exactly one concurrent update with the same expected version', async () => {
    const outcomes = await Promise.allSettled(['First update', 'Second update'].map(name => service.updateYear(actor, school, year.id, { name, expectedVersion: 1, reason: 'Optimistic concurrency check' })));
    expect(outcomes.filter(x => x.status === 'fulfilled')).toHaveLength(1);
    expect((await pool.query('SELECT version FROM app.academic_years WHERE id=$1', [year.id])).rows[0].version).toBe(2);
  });

  it('serializes overlapping room writes while preserving opposite shifts', async () => {
    const second = await service.createStructure(actor, school, { kind: 'SECTION', name: 'B', academicYearId: year.id, gradeId: grade.id, shiftId: shift.id });
    const outcomes = await Promise.allSettled([section.id, second.id].map(sectionId => service.assignRoom(actor, school, { ...assignment(), sectionId })));
    expect(outcomes.filter(x => x.status === 'fulfilled')).toHaveLength(1);
    const afternoon = await service.createStructure(actor, school, { kind: 'SHIFT', name: 'Afternoon', levelId: level.id });
    const other = await service.createStructure(actor, school, { kind: 'SECTION', name: 'C', academicYearId: year.id, gradeId: grade.id, shiftId: afternoon.id });
    await expect(service.assignRoom(actor, school, { ...assignment(), sectionId: other.id, shiftId: afternoon.id })).resolves.toMatchObject({ roomId: room.id });
  });

  it('commits concurrent HTTP replay exactly once, canonicalizes JSON and rejects changed bodies', async () => {
    const key = randomUUID();
    const input = { kind: 'ROOM',name: 'Idempotent laboratory',code: 'LAB' };
    const responses = await Promise.all([handlers.structure(write('/structure',input,key)),handlers.structure(write('/structure',{ code: 'LAB',name: input.name,kind: 'ROOM' },key))]);
    expect(responses.map(x => x.status)).toEqual([201,201]);
    expect(await responses[0].json()).toEqual(await responses[1].json());
    const mismatch = await handlers.structure(write('/structure',{ ...input,name: 'Changed body' },key));
    expect(mismatch.status).toBe(409);
    expect((await mismatch.json()).error.code).toBe('IDEMPOTENCY_CONFLICT');
    expect((await pool.query(`SELECT id FROM app.physical_rooms WHERE school_id=$1 AND code='LAB'`, [school])).rowCount).toBe(1);
    expect((await pool.query(`SELECT id FROM app.idempotency_records WHERE actor_id=$1 AND idempotency_key=$2 AND state='COMPLETED'`, [actor,key])).rowCount).toBe(1);
    expect((await pool.query(`SELECT id FROM app.audit_events WHERE school_id=$1 AND action='STRUCTURE_ITEM_CREATED' AND details->>'code'='LAB'`, [school])).rowCount).toBe(1);
  });

  it('rolls business and replay back when audit fails and the same known key can recover', async () => {
    const key = randomUUID(); const input = { kind: 'ROOM',name: 'Rollback room',code: 'ROLLBACK' };
    const realAudit = (service as any).audit.bind(service);
    const audit = vi.spyOn(service as any,'audit').mockImplementationOnce(async (...args: unknown[]) => {
      await realAudit(...args);
      throw new Error('Synthetic failure after audit write');
    });
    let failed: Response;
    try { failed = await handlers.structure(write('/structure',input,key)); } finally { audit.mockRestore(); }
    expect(failed!.status).toBe(503);
    expect((await pool.query(`SELECT id FROM app.physical_rooms WHERE school_id=$1 AND code='ROLLBACK'`, [school])).rowCount).toBe(0);
    expect((await pool.query(`SELECT id FROM app.idempotency_records WHERE actor_id=$1 AND idempotency_key=$2`, [actor,key])).rowCount).toBe(0);
    expect((await pool.query(`SELECT id FROM app.audit_events WHERE school_id=$1 AND details->>'code'='ROLLBACK'`, [school])).rowCount).toBe(0);
    expect((await handlers.structure(write('/structure',input,key))).status).toBe(201);
  });

  it('revalidates session epoch, role and MFA inside the mutation transaction', async () => {
    const request = write('/structure',{ kind: 'ROOM',name: 'Forbidden room' });
    const revoked = createStructureHandlers({ identify: async value => {
      const session = await auth.getMe(value);
      await pool.query('UPDATE app.accounts SET session_epoch=session_epoch+1 WHERE id=$1', [actor]);
      return session;
    },authorize: async () => {},service: () => service });
    expect((await revoked.structure(request)).status).toBe(401);
    const roleRevoked = createStructureHandlers({ identify: async value => {
      const session = await auth.getMe(value);
      await pool.query(`UPDATE app.account_roles SET valid_to='2026-05-03' WHERE account_id=$1`, [actor]);
      return session;
    },authorize: async () => {},service: () => service });
    token = auth.createSessionToken({ accountId: actor,epoch: 2,expiresAt: clock.now().getTime()+3600000,mfaVerified: true });
    expect((await roleRevoked.structure(write('/structure',{ kind: 'ROOM',name: 'Forbidden room' }))).status).toBe(403);
    expect((await pool.query(`SELECT id FROM app.physical_rooms WHERE school_id=$1 AND name='Forbidden room'`, [school])).rowCount).toBe(0);
  });

  it('exposes assignment Ack after commit and keeps ended history in reads', async () => {
    const response = await handlers.assignments(write('/room-assignments',assignment()));
    expect(response.status).toBe(201);
    const ack = await response.json();
    expect(ack).toMatchObject({ status: 'OK',resourceId: expect.any(String),version: 1 });
    const ended = await handlers.end(write(`/room-assignments/${ack.resourceId}/end`,{ expectedVersion: 1,reason: 'Audited room reassignment' }));
    expect(ended.status).toBe(200);
    expect(await ended.json()).toEqual({ status: 'OK' });
    const page = await service.listRoomAssignments(actor,school,{ academicYearId: year.id,sectionId: section.id });
    expect(page.items).toEqual([expect.objectContaining({ id: ack.resourceId,endedAt: clock.now().toISOString(),version: 2 })]);
  });

  it('rejects a signed MFA token after its enrollment was revoked between identity and commit', async () => {
    const revoked = createStructureHandlers({ identify: async value => {
      const session = await auth.getMe(value);
      await pool.query('DELETE FROM app.account_mfa WHERE account_id=$1', [actor]);
      return session;
    },authorize: async () => {},service: () => service });
    const response = await revoked.structure(write('/structure',{ kind: 'ROOM',name: 'Revoked MFA room' }));
    expect(response.status).toBe(403);
    expect((await pool.query(`SELECT id FROM app.physical_rooms WHERE school_id=$1 AND name='Revoked MFA room'`, [school])).rowCount).toBe(0);
  });

  it('scopes teacher reads to current assignments and immediately revokes removed access', async () => {
    await pool.query(`UPDATE app.account_roles SET role='TEACHER' WHERE account_id=$1`, [actor]);
    expect((await service.listStructure(actor,school,{ kind: 'SECTION' })).items).toEqual([]);
    const staff = (await pool.query(`INSERT INTO app.section_staff_assignments(school_id,section_id,account_id,role_type,assigned_by,valid_from)
      VALUES($1,$2,$3,'TUTOR',$3,'2026-01-01') RETURNING id`, [school,section.id,actor])).rows[0];
    expect((await service.listStructure(actor,school,{ kind: 'SECTION' })).items.map(x => x.id)).toEqual([section.id]);
    expect((await service.listStructure(actor,school,{ kind: 'GRADE' })).items.map(x => x.id)).toEqual([grade.id]);
    await pool.query(`UPDATE app.section_staff_assignments SET status='REVOKED',revoked_at=NOW() WHERE id=$1`, [staff.id]);
    expect((await service.listStructure(actor,school,{ kind: 'SECTION' })).items).toEqual([]);
  });

  it.each(['GRADE','SHIFT','SECTION','ROOM','GATE_POINT'] as const)('deactivates %s with an audited version and preserves stored identity', async kind => {
    const item = kind === 'GRADE' ? grade : kind === 'SHIFT' ? shift : kind === 'SECTION' ? section : kind === 'ROOM' ? room
      : await service.createStructure(actor,school,{ kind,name: 'Synthetic gate' });
    const result = await service.updateStructure(actor,school,item.id,{ active: false,expectedVersion: 1,reason: 'Retain identity and audit history' },undefined,kind);
    expect(result).toMatchObject({ id: item.id,kind,active: false,version: 2 });
    const stale = await service.updateStructure(actor,school,item.id,{ active: true,expectedVersion: 1,reason: 'Reject obsolete client version' },undefined,kind).catch(error => error);
    expect(stale.code).toBe('VERSION_CONFLICT');
    expect((await service.listStructure(actor,school,{ kind })).items).toContainEqual(expect.objectContaining({ id: item.id,active: false,version: 2 }));
  });

  function write(path: string, body: unknown, key = randomUUID()) {
    return new Request(`http://localhost/api/v1${path}?schoolId=${school}`, { method: 'POST',headers: {
      origin: 'http://localhost','content-type': 'application/json',cookie: `school_session=${token}`,'Idempotency-Key': key,
    },body: JSON.stringify(body) });
  }

  function assignment() { return { sectionId: section.id, roomId: room.id, shiftId: shift.id, validFrom: '2026-03-01', validTo: '2026-12-20' }; }
});
