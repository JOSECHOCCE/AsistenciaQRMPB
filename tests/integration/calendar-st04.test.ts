import { beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { getAppPool } from '../../src/server/db/pool.js';
import { AuthService } from '../../src/server/auth/auth_service.js';
import { ControlledTestClock } from '../../src/server/utils/clock.js';
import { CalendarService } from '../../src/server/structure/calendar_service.js';
import { computeCanonicalRequestHash } from '../../src/server/operations/operation_service.js';
import { validateDomainEvent } from '../../src/server/contracts/events.js';

describe('ST04 persistent preview and atomic confirmation', () => {
  const pool = getAppPool(), clock = new ControlledTestClock('2026-05-13T15:00:00Z');
  const auth = new AuthService(pool, clock, 'synthetic-calendar-secret-at-least-32-characters');
  const service = new CalendarService(pool, clock, auth);
  const school = randomUUID(), actor = randomUUID(), year = randomUUID(), level = randomUUID(), shift = randomUUID();
  const afternoonLevel = randomUUID(), afternoonShift = randomUUID();
  const date = (day: string, revision = 0) => ({ kind: 'DATE' as const, date: day, scopeType: 'SCHOOL' as const, isSchoolDay: false, expectedRevision: revision });
  beforeAll(async () => {
    await pool.query(`INSERT INTO app.schools(id,name,timezone,status,support_contact) VALUES($1,'Synthetic ST04','America/Lima','ACTIVE','Synthetic')`, [school]);
    await pool.query(`INSERT INTO app.accounts(id,auth_provider,auth_subject,email,given_names,family_names,active) VALUES($1::uuid,'LOCAL',$1::uuid::text,$2,'Synthetic','Admin',true)`, [actor, `st04-${actor}@example.test`]);
    await pool.query(`INSERT INTO app.account_roles(account_id,school_id,role,valid_from) VALUES($1,$2,'ADMIN','2026-01-01')`, [actor, school]);
    await pool.query(`INSERT INTO app.academic_years(id,school_id,name,start_date,end_date,status) VALUES($1,$2,'2026','2026-03-01','2026-12-20','ACTIVE')`, [year, school]);
    await pool.query(`INSERT INTO app.levels(id,school_id,code,name) VALUES($1,$2,'PRIMARIA','Primaria')`, [level, school]);
    await pool.query(`INSERT INTO app.shifts(id,school_id,level_id,code,name) VALUES($1,$2,$3,'MANANA','Mañana')`, [shift, school, level]);
    await pool.query(`INSERT INTO app.levels(id,school_id,code,name) VALUES($1,$2,'SECUNDARIA','Secundaria')`, [afternoonLevel, school]);
    await pool.query(`INSERT INTO app.shifts(id,school_id,level_id,code,name) VALUES($1,$2,$3,'TARDE','Tarde')`, [afternoonShift, school, afternoonLevel]);
  });
  it('uses actual holidays, preserves historical reads and rejects past date and schedule proposals without writes', async () => {
    const read = await service.read(actor, school, '2026-04');
    expect(read.shifts[0].days.find((d: any) => d.date === '2026-04-02')).toMatchObject({ isSchoolDay: false, dayType: 'HOLIDAY', reason: 'Jueves Santo' });
    await expect(service.preview(actor, school, date('2026-05-12'))).rejects.toMatchObject({ code: 'PAST_DATE' });
    await expect(service.preview(actor, school, { kind: 'SCHEDULE', shiftId: shift, effectiveFrom: '2026-05-12', openTime: '07:00', lateFrom: '08:00', closeTime: '08:30', expectedRevision: 0 })).rejects.toMatchObject({ code: 'PAST_DATE' });
    expect((await pool.query(`SELECT count(*)::int n FROM app.calendar_configuration_proposals WHERE school_id=$1`, [school])).rows[0].n).toBe(0);
  });
  it('previews before mutation, commits once with factual audit/outbox and refuses stale competing proposals', async () => {
    const preview = await service.preview(actor, school, date('2026-05-14'));
    expect(preview.impact).toMatchObject({ gateDays: 0, classSessions: 0, gateEntries: 0 });
    expect((await service.read(actor, school, '2026-05')).shifts[0].days.find((d: any) => d.date === '2026-05-14')?.isSchoolDay).toBe(true);
    const competing = await service.preview(actor, school, date('2026-05-15'));
    const result = await service.commit(actor, school, { proposalId: preview.id, expectedRevision: 0, confirmed: true });
    expect(result).toMatchObject({ status: 'OK', revision: 1 });
    expect(await service.commit(actor, school, { proposalId: preview.id, expectedRevision: 0, confirmed: true })).toEqual(result);
    await expect(service.commit(actor, school, { proposalId: competing.id, expectedRevision: 0, confirmed: true })).rejects.toMatchObject({ code: 'VERSION_CONFLICT' });
    const events = await pool.query(`SELECT details,reason FROM app.audit_events WHERE school_id=$1 AND action='CALENDAR_CONFIGURATION_COMMITTED'`, [school]);
    expect(events.rows).toHaveLength(1); expect(events.rows[0].details.before).toBeDefined(); expect(events.rows[0].details.after).toBeDefined();
    expect(events.rows[0].reason).toContain('2026-05-14');
    const outbox = await pool.query(`SELECT event_id AS "eventId",event_type AS "eventType",schema_version AS "schemaVersion",occurred_at AS "occurredAt",school_id AS "schoolId",aggregate_type AS "aggregateType",aggregate_id AS "aggregateId",aggregate_version AS "aggregateVersion",correlation_id AS "correlationId",payload FROM app.outbox_events WHERE school_id=$1`, [school]);
    expect(outbox.rows).toHaveLength(1);
    expect(validateDomainEvent({ ...outbox.rows[0], occurredAt: outbox.rows[0].occurredAt.toISOString() }).valid).toBe(true);
    expect((await pool.query(`SELECT consumer,state FROM app.event_deliveries WHERE event_id=$1`, [outbox.rows[0].eventId])).rows).toEqual([expect.objectContaining({ consumer: 'internal_sync', state: 'PENDING' })]);
  });
  it('counts real materialized attendance and refuses to change it, and expires at the server clock', async () => {
    await pool.query(`INSERT INTO app.gate_days(school_id,shift_id,school_day,state) VALUES($1,$2,'2026-05-18','OPEN')`, [school, shift]);
    const p = await service.preview(actor, school, date('2026-05-18', 1));
    expect(p.impact.gateDays).toBe(1); expect(p.canCommit).toBe(false);
    await expect(service.commit(actor, school, { proposalId: p.id, expectedRevision: 1, confirmed: true })).rejects.toMatchObject({ code: 'ATTENDANCE_IMPACT_CONFLICT' });
    const expires = await service.preview(actor, school, date('2026-05-19', 1));
    clock.advance(301000);
    await expect(service.commit(actor, school, { proposalId: expires.id, expectedRevision: 1, confirmed: true })).rejects.toMatchObject({ code: 'PREVIEW_EXPIRED' });
    expect((await pool.query(`SELECT state FROM app.gate_days WHERE school_id=$1`, [school])).rows[0].state).toBe('OPEN');
    await pool.query(`DELETE FROM app.gate_days WHERE school_id=$1`, [school]);
  });
  it('keeps current gate hours distinct from a future replacement and preserves historical intervals', async () => {
    const schedule = { kind: 'SCHEDULE' as const, shiftId: shift, effectiveFrom: '2026-05-13', openTime: '07:00', lateFrom: '08:00', closeTime: '08:30', expectedRevision: 1 };
    const first = await service.preview(actor, school, schedule);
    await service.commit(actor, school, { proposalId: first.id, expectedRevision: 1, confirmed: true });
    const future = await service.preview(actor, school, { ...schedule, effectiveFrom: '2026-05-20', openTime: '07:15', expectedRevision: 2 });
    await service.commit(actor, school, { proposalId: future.id, expectedRevision: 2, confirmed: true });
    const view = await service.read(actor, school, '2026-05');
    expect(view.shifts[0].current).toMatchObject({ openTime: '07:00:00', effectiveTo: '2026-05-19' });
    expect(view.shifts[0].upcoming).toEqual([expect.objectContaining({ openTime: '07:15:00', effectiveFrom: '2026-05-20' })]);
    expect(view.shifts[0].days.find(day => day.date === '2026-05-14')?.isSchoolDay).toBe(false);
  });
  it('retains historical calendar reads after the academic year closes', async () => {
    await pool.query(`UPDATE app.academic_years SET status='CLOSED' WHERE id=$1`, [year]);
    try {
      const view = await service.read(actor, school, '2026-05');
      expect(view.academicYear.id).toBe(year);
      expect(view.shifts[0].days.find(day => day.date === '2026-05-14')?.isSchoolDay).toBe(false);
    } finally {
      await pool.query(`UPDATE app.academic_years SET status='ACTIVE' WHERE id=$1`, [year]);
    }
  });
  it('applies a shift date only to that shift and retains both simultaneous schedule panels', async () => {
    const revision = (await service.read(actor, school)).revision;
    const p = await service.preview(actor, school, { ...date('2026-05-21', revision), scopeType: 'SHIFT', shiftId: shift });
    await service.commit(actor, school, { proposalId: p.id, expectedRevision: revision, confirmed: true });
    const view = await service.read(actor, school, '2026-05');
    expect(view.shifts).toHaveLength(2);
    expect(view.shifts.find(s => s.id === shift)?.days.find(d => d.date === '2026-05-21')?.isSchoolDay).toBe(false);
    expect(view.shifts.find(s => s.id === afternoonShift)?.days.find(d => d.date === '2026-05-21')?.isSchoolDay).toBe(true);
  });
  it('serializes concurrent confirmations with exactly one revision, audit event and outbox event', async () => {
    const revision = (await service.read(actor, school)).revision;
    const proposals = await Promise.all(['2026-05-22', '2026-05-25'].map(day => service.preview(actor, school, date(day, revision))));
    const results = await Promise.allSettled(proposals.map(p => service.commit(actor, school, { proposalId: p.id, expectedRevision: revision, confirmed: true })));
    expect(results.filter(r => r.status === 'fulfilled')).toHaveLength(1);
    expect(results.find(r => r.status === 'rejected')).toMatchObject({ reason: { code: 'VERSION_CONFLICT' } });
    expect((await service.read(actor, school)).revision).toBe(revision + 1);
    const ids = proposals.map(p => p.id);
    expect((await pool.query(`SELECT count(*)::int n FROM app.audit_events WHERE object_id=ANY($1::text[])`, [ids])).rows[0].n).toBe(1);
    expect((await pool.query(`SELECT count(*)::int n FROM app.outbox_events WHERE aggregate_id::text=ANY($1::text[])`, [ids])).rows[0].n).toBe(1);
  });
  it('recovers confirmed responses by idempotency key and revalidates MFA and session revocation on replay', async () => {
    await pool.query(`INSERT INTO app.account_mfa(account_id,secret) VALUES($1,'SYNTHETIC')`, [actor]);
    const sessionToken = auth.createSessionToken({ accountId: actor, epoch: 1, expiresAt: clock.now().getTime() + 600000, mfaVerified: true });
    const context = (body: unknown, operationName: string, key = randomUUID()) => ({ sessionToken, idempotencyKey: key,
      requestHash: computeCanonicalRequestHash({ actorId: actor, schoolId: school, body }), operationName, httpStatus: operationName.endsWith('preview') ? 201 : 200 });
    const revision = (await service.read(actor, school)).revision;
    const body = date('2026-05-26', revision), previewContext = context(body, 'calendar.preview');
    const p = await service.preview(actor, school, body, undefined, previewContext);
    expect(await service.preview(actor, school, body, undefined, previewContext)).toEqual(p);
    const different = { ...body, date: '2026-05-27' };
    await expect(service.preview(actor, school, different, undefined, context(different, 'calendar.preview', previewContext.idempotencyKey)))
      .rejects.toMatchObject({ code: 'IDEMPOTENCY_CONFLICT' });
    const confirm = { proposalId: p.id, expectedRevision: revision, confirmed: true as const }, commitContext = context(confirm, 'calendar.commit');
    const result = await service.commit(actor, school, confirm, undefined, commitContext);
    expect(await service.commit(actor, school, confirm, undefined, commitContext)).toEqual(result);
    expect((await pool.query(`SELECT count(*)::int n FROM app.audit_events WHERE object_id=$1`, [p.id])).rows[0].n).toBe(1);
    await pool.query(`DELETE FROM app.account_mfa WHERE account_id=$1`, [actor]);
    await expect(service.commit(actor, school, confirm, undefined, commitContext)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await pool.query(`UPDATE app.accounts SET session_epoch=session_epoch+1 WHERE id=$1`, [actor]);
    await expect(service.commit(actor, school, confirm, undefined, commitContext)).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
  });
  it('rechecks the school-day boundary at confirmation and rejects without changing persisted configuration', async () => {
    clock.set('2026-05-14T04:59:00Z');
    const revision = (await service.read(actor, school)).revision;
    const p = await service.preview(actor, school, date('2026-05-13', revision));
    const snapshot = async () => (await pool.query(`SELECT
      (SELECT jsonb_agg(to_jsonb(c) ORDER BY c.id) FROM app.calendar_overrides c WHERE school_id=$1) AS overrides,
      (SELECT revision FROM app.calendar_configuration_revisions WHERE school_id=$1) AS revision,
      (SELECT count(*) FROM app.audit_events WHERE school_id=$1) AS audits,
      (SELECT count(*) FROM app.outbox_events WHERE school_id=$1) AS events`, [school])).rows[0];
    const before = await snapshot();
    clock.set('2026-05-14T05:00:00Z');
    await expect(service.commit(actor, school, { proposalId: p.id, expectedRevision: revision, confirmed: true })).rejects.toMatchObject({ code: 'PAST_DATE' });
    expect(await snapshot()).toEqual(before);
    expect((await pool.query(`SELECT committed_at FROM app.calendar_configuration_proposals WHERE id=$1`, [p.id])).rows[0].committed_at).toBeNull();
  });
  it('configures a classroom window without changing the Gate schedule', async () => {
    const before = await service.read(actor, school);
    const preview = await service.preview(actor, school, {
      kind: 'CLASS_WINDOW', shiftId: shift, effectiveFrom: before.schoolDay,
      openTime: '08:00', closeTime: '08:30', expectedRevision: before.revision,
    });
    expect(preview.canCommit).toBe(true);
    await service.commit(actor, school, { proposalId: preview.id, expectedRevision: before.revision, confirmed: true });
    const after = await service.read(actor, school);
    expect(after.shifts.find(item => item.id === shift)?.classroomCurrent)
      .toMatchObject({ openTime: '08:00:00', closeTime: '08:30:00' });
    expect(after.schedules).toEqual(before.schedules);
  });

  it('rejects a narrower legacy override created after preview without committing a partial school-wide change', async () => {
    const grade = randomUUID(), section = randomUUID();
    await pool.query(`INSERT INTO app.grades(id,school_id,level_id,code,name) VALUES($1,$2,$3,'SYNTHETIC-1','Synthetic grade')`, [grade, school, level]);
    await pool.query(`INSERT INTO app.sections(id,school_id,academic_year_id,grade_id,shift_id,code,name) VALUES($1,$2,$3,$4,$5,'SYNTHETIC-A','Synthetic section')`, [section, school, year, grade, shift]);
    const revision = (await service.read(actor, school)).revision;
    const p = await service.preview(actor, school, date('2026-05-28', revision));
    await pool.query(`INSERT INTO app.calendar_overrides(school_id,academic_year_id,start_date,end_date,scope_type,scope_id,kind,precedence,reason,is_school_day)
      VALUES($1,$2,'2026-05-28','2026-05-28','SECTION',$3,'MAKEUP_DAY',4,'Synthetic retained legacy scope',true)`, [school, year, section]);
    await expect(service.commit(actor, school, { proposalId: p.id, expectedRevision: revision, confirmed: true })).rejects.toMatchObject({ code: 'LEGACY_SCOPE_CONFLICT' });
    expect((await service.read(actor, school)).revision).toBe(revision);
    expect((await pool.query(`SELECT count(*)::int n FROM app.calendar_overrides WHERE school_id=$1 AND start_date='2026-05-28'`, [school])).rows[0].n).toBe(1);
  });
});
