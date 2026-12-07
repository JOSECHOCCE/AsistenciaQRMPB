import type { Pool, PoolClient } from 'pg';
import { randomUUID } from 'node:crypto';
import type { AuthService } from '../auth/auth_service.js';
import type { Clock } from '../utils/clock.js';
import { CalendarCommitInputSchema, CalendarProposalInputSchema, type CalendarProposalInput } from '../contracts/dtos/calendar.js';
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from '../contracts/errors.js';
import { StructureTransactions, type StructureMutationContext } from './structure_transactions.js';
import { dateString, resolveCalendar, resolveOpenAcademicYear } from './calendar_resolver.js';
import { computeCanonicalRequestHash } from '../operations/operation_service.js';
import { OutboxService } from '../operations/outbox_service.js';

type Db = Pool | PoolClient;
export class CalendarService {
  constructor(private pool: Pool, private clock: Clock, private auth: AuthService) {}
  private transactions() { return new StructureTransactions(this.pool, this.clock, this.auth); }
  async authorize(actorId: string, schoolId: string) {
    const allowed = await this.pool.query(`SELECT 1 FROM app.account_roles r JOIN app.accounts a ON a.id=r.account_id JOIN app.schools s ON s.id=r.school_id
      WHERE r.account_id=$1 AND r.school_id=$2 AND r.role='ADMIN' AND a.active AND s.status='ACTIVE'
      AND r.valid_from<=$3 AND (r.valid_to IS NULL OR r.valid_to>=$3)`, [actorId, schoolId, this.clock.todaySchoolDay()]);
    if (!allowed.rowCount) throw new ForbiddenError('Solo un administrador vigente puede gestionar horarios y calendario.');
  }
  private async year(db: Db, schoolId: string, date?: string) {
    const year = await resolveOpenAcademicYear(db, schoolId, date);
    if (!year) throw new ConflictError('No hay un año escolar abierto para esta fecha. Revisa Administrar años.', 'YEAR_NOT_OPEN');
    return year;
  }
  private async readYear(db: Db, schoolId: string, first: string, last: string) {
    const rows = (await db.query(`SELECT * FROM app.academic_years WHERE school_id=$1
      AND start_date<=$3 AND end_date>=$2 ORDER BY start_date DESC`, [schoolId, first, last])).rows;
    if (rows.length > 1) throw new ConflictError('Hay más de un año escolar para este mes. Revisa Administrar años.', 'YEAR_AMBIGUOUS');
    return rows[0] ?? this.year(db, schoolId);
  }
  private async revision(db: Db, schoolId: string) {
    return Number((await db.query(`SELECT revision FROM app.calendar_configuration_revisions WHERE school_id=$1`, [schoolId])).rows[0]?.revision ?? 0);
  }
  private notPast(input: CalendarProposalInput) {
    if ((input.kind === 'DATE' ? input.date : input.effectiveFrom) < this.clock.todaySchoolDay()) throw new ConflictError('Esta fecha ya pasó. Escoge una fecha desde hoy en adelante.', 'PAST_DATE');
  }
  private async shift(db: Db, schoolId: string, id: string) {
    const row = (await db.query(`SELECT s.* FROM app.shifts s JOIN app.levels l ON l.id=s.level_id AND l.school_id=s.school_id
      WHERE s.school_id=$1 AND s.id=$2 AND s.active AND l.active AND ((l.code='PRIMARIA' AND s.code='MANANA') OR (l.code='SECUNDARIA' AND s.code='TARDE'))`, [schoolId, id])).rows[0];
    if (!row) throw new NotFoundError('No se encontró un turno activo para este colegio.');
    return row;
  }
  private async before(db: Db, schoolId: string, yearId: string, input: CalendarProposalInput) {
    if (input.kind === 'DATE') {
      const shifts = input.shiftId ? [{ id: input.shiftId }] : (await db.query(`SELECT id FROM app.shifts WHERE school_id=$1 ORDER BY id`, [schoolId])).rows;
      const result = [];
      for (const shift of shifts) result.push({ shiftId: shift.id, ...(await resolveCalendar(db, schoolId, { academicYearId: yearId, startDate: input.date, endDate: input.date, scopeType: 'SHIFT', scopeId: shift.id })).days[0] });
      return result;
    }
    if (input.kind === 'CLASS_WINDOW') {
      return (await db.query(`SELECT * FROM app.classroom_windows WHERE school_id=$1 AND shift_id=$2 ORDER BY effective_from,version`, [schoolId, input.shiftId])).rows;
    }
    return (await db.query(`SELECT * FROM app.schedules WHERE school_id=$1 AND context='GATE' AND scope_type='SHIFT' AND scope_id=$2 AND status='ACTIVE' ORDER BY effective_from,id`, [schoolId, input.shiftId])).rows;
  }
  private async impact(db: Db, schoolId: string, year: any, input: CalendarProposalInput) {
    const from = input.kind === 'DATE' ? input.date : input.effectiveFrom;
    const to = input.kind === 'DATE' ? input.date : dateString(year.end_date);
    const shift = input.shiftId ?? null;
    const row = (await db.query(`SELECT
      (SELECT count(*)::int FROM app.gate_days g WHERE g.school_id=$1 AND g.school_day BETWEEN $2 AND $3 AND ($4::uuid IS NULL OR g.shift_id=$4)) AS "gateDays",
      (SELECT count(*)::int FROM app.gate_entries e JOIN app.gate_days g ON g.id=e.gate_day_id WHERE g.school_id=$1 AND g.school_day BETWEEN $2 AND $3 AND ($4::uuid IS NULL OR g.shift_id=$4)) AS "gateEntries",
      (SELECT count(*)::int FROM app.class_sessions c JOIN app.sections s ON s.id=c.section_id WHERE c.school_id=$1 AND c.school_day BETWEEN $2 AND $3 AND ($4::uuid IS NULL OR s.shift_id=$4)) AS "classSessions"`, [schoolId, from, to, shift])).rows[0];
    return { ...row, from, to } as { gateDays: number; gateEntries: number; classSessions: number; from: string; to: string };
  }
  private canCommit(input: CalendarProposalInput, impact: { gateDays: number; classSessions: number }) {
    return input.kind === 'CLASS_WINDOW' || (!impact.gateDays && (input.kind === 'SCHEDULE' || !impact.classSessions));
  }
  private async requireSupportedScope(db: Db, schoolId: string, yearId: string, input: CalendarProposalInput) {
    if (input.kind === 'CLASS_WINDOW') {
      const { rows } = await db.query<{ class_enabled: boolean }>(`SELECT class_enabled FROM app.schools WHERE id=$1`, [schoolId]);
      if (!rows[0]?.class_enabled) throw new ConflictError('Asistencia en aula está desactivada.', 'CLASS_CHANNEL_DISABLED');
    }
    if (input.kind !== 'DATE') return;
    // A school-wide confirmation cannot silently leave narrower exceptions in force.
    const unsupported = await db.query(`SELECT 1 FROM app.calendar_overrides WHERE school_id=$1 AND academic_year_id=$2 AND status='ACTIVE' AND start_date<=$3 AND end_date>=$3
      AND (scope_type IN ('LEVEL','SECTION') OR ($4='SCHOOL' AND scope_type='SHIFT') OR (scope_type=$4 AND (scope_id=$5 OR ($5::uuid IS NULL AND scope_id IS NULL)) AND start_date<>end_date))`,
    [schoolId, yearId, input.date, input.scopeType, input.shiftId ?? null]);
    if (unsupported.rowCount) throw new ConflictError('Esta fecha tiene una configuración histórica de alcance diferente. Requiere revisión administrativa antes de cambiarla.', 'LEGACY_SCOPE_CONFLICT');
  }
  async read(actorId: string, schoolId: string, month?: string) {
    await this.authorize(actorId, schoolId);
    const today = this.clock.todaySchoolDay();
    month ??= today.slice(0, 7);
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new ValidationError('Elige un mes válido.');
    const first = `${month}-01`, last = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)), 0)).toISOString().slice(0, 10);
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
      const year = await this.readYear(client, schoolId, first, last);
      const shiftRows = (await client.query(`SELECT s.id,s.name,s.code,l.code AS level_code FROM app.shifts s JOIN app.levels l ON l.id=s.level_id AND l.school_id=s.school_id
        WHERE s.school_id=$1 AND s.active AND l.active AND ((l.code='PRIMARIA' AND s.code='MANANA') OR (l.code='SECUNDARIA' AND s.code='TARDE')) ORDER BY l.code`, [schoolId])).rows;
      const schedules = (await client.query(`SELECT id,scope_id AS "shiftId",effective_from::text AS "effectiveFrom",effective_to::text AS "effectiveTo",open_time::text AS "openTime",late_from::text AS "lateFrom",close_time::text AS "closeTime",version,status FROM app.schedules WHERE school_id=$1 AND context='GATE' AND scope_type='SHIFT' ORDER BY effective_from DESC,version DESC`, [schoolId])).rows;
      const classroomWindows = (await client.query<{
        id: string; shiftId: string; effectiveFrom: string; openTime: string; closeTime: string;
      }>(`SELECT DISTINCT ON (w.shift_id, w.effective_from) w.id, w.shift_id AS "shiftId", w.effective_from::text AS "effectiveFrom",
                 w.open_time::text AS "openTime", w.close_time::text AS "closeTime"
          FROM app.classroom_windows w JOIN app.schools school ON school.id=w.school_id AND school.class_enabled
          WHERE w.school_id=$1 ORDER BY w.shift_id,w.effective_from DESC,w.version DESC`, [schoolId])).rows;
      const shifts = [];
      for (const shift of shiftRows) {
        const calendar = await resolveCalendar(client, schoolId, { academicYearId: year.id, startDate: first, endDate: last, scopeType: 'SHIFT', scopeId: shift.id });
        const agenda = await resolveCalendar(client, schoolId, { academicYearId: year.id, startDate: today, endDate: `${today.slice(0, 4)}-12-31`, scopeType: 'SHIFT', scopeId: shift.id });
        shifts.push({ id: shift.id, label: shift.level_code === 'PRIMARIA' ? 'Primaria · Mañana' : 'Secundaria · Tarde', days: calendar.days,
          current: schedules.find(row => row.shiftId === shift.id && row.status === 'ACTIVE' && row.effectiveFrom <= today && (!row.effectiveTo || row.effectiveTo >= today)) ?? null,
          upcoming: schedules.filter(row => row.shiftId === shift.id && row.status === 'ACTIVE' && row.effectiveFrom > today).reverse(),
          classroomCurrent: classroomWindows.find(row => row.shiftId === shift.id && row.effectiveFrom <= today) ?? null,
          classroomUpcoming: classroomWindows.filter(row => row.shiftId === shift.id && row.effectiveFrom > today).reverse(),
          agenda: agenda.days.filter(day => !day.isSchoolDay && !['WEEKEND', 'RECESS'].includes(day.dayType)).slice(0, 4) });
      }
      const history = (await client.query(`SELECT p.id,p.committed_at AS "committedAt",p.input,p.result,a.given_names||' '||a.family_names AS author FROM app.calendar_configuration_proposals p JOIN app.accounts a ON a.id=p.actor_id WHERE p.school_id=$1 AND p.committed_at IS NOT NULL ORDER BY p.committed_at DESC LIMIT 30`, [schoolId])).rows;
      const result = { schoolId, schoolDay: today, month, revision: await this.revision(client, schoolId), academicYear: { id: year.id, name: year.name, startDate: dateString(year.start_date), endDate: dateString(year.end_date) }, shifts, schedules, history };
      await client.query('COMMIT'); return result;
    } catch (error) { await client.query('ROLLBACK'); throw error; } finally { client.release(); }
  }
  async preview(actorId: string, schoolId: string, raw: unknown, correlationId?: string, context?: StructureMutationContext) {
    const input = CalendarProposalInputSchema.parse(raw);
    return this.transactions().run(actorId, schoolId, async client => {
      if (!(await client.query(`SELECT id FROM app.schools WHERE id=$1 AND status='ACTIVE' FOR SHARE`, [schoolId])).rowCount) throw new ForbiddenError();
      this.notPast(input);
      const year = await this.year(client, schoolId, input.kind === 'DATE' ? input.date : input.effectiveFrom);
      if (input.shiftId) await this.shift(client, schoolId, input.shiftId);
      const revision = await this.revision(client, schoolId);
      if (input.expectedRevision !== revision) throw new ConflictError('La configuración cambió. Actualiza y vuelve a previsualizar.', 'VERSION_CONFLICT');
      const before = await this.before(client, schoolId, year.id, input), impact = await this.impact(client, schoolId, year, input);
      await this.requireSupportedScope(client, schoolId, year.id, input);
      const id = randomUUID(), expiresAt = new Date(this.clock.now().getTime() + 300000).toISOString();
      await client.query(`INSERT INTO app.calendar_configuration_proposals(id,school_id,academic_year_id,actor_id,expected_revision,input,before_state,impact,expires_at,created_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`, [id, schoolId, year.id, actorId, revision, JSON.stringify(input), JSON.stringify(before), JSON.stringify(impact), expiresAt, this.clock.now()]);
      return { id, state: 'PREVIEW' as const, revision, input, before, impact, expiresAt, canCommit: this.canCommit(input, impact) };
    }, context);
  }
  async commit(actorId: string, schoolId: string, raw: unknown, correlationId?: string, context?: StructureMutationContext) {
    const input = CalendarCommitInputSchema.parse(raw);
    return this.transactions().run(actorId, schoolId, async client => {
      if (!(await client.query(`SELECT id FROM app.schools WHERE id=$1 AND status='ACTIVE' FOR SHARE`, [schoolId])).rowCount) throw new ForbiddenError();
      const proposal = (await client.query(`SELECT * FROM app.calendar_configuration_proposals WHERE id=$1 AND school_id=$2 AND actor_id=$3 FOR UPDATE`, [input.proposalId, schoolId, actorId])).rows[0];
      if (!proposal) throw new NotFoundError('Vista previa no encontrada. Vuelve a previsualizar.');
      if (input.expectedRevision !== proposal.expected_revision) throw new ConflictError('La versión de la propuesta no coincide.', 'VERSION_CONFLICT');
      if (proposal.result) return proposal.result as { status: 'OK'; id: string; revision: number };
      if (new Date(proposal.expires_at).getTime() <= this.clock.now().getTime()) throw new ConflictError('La vista previa venció. Vuelve a previsualizar.', 'PREVIEW_EXPIRED');
      const change = CalendarProposalInputSchema.parse(proposal.input); this.notPast(change);
      const year = await this.year(client, schoolId, change.kind === 'DATE' ? change.date : change.effectiveFrom);
      if (year.id !== proposal.academic_year_id) throw new ConflictError('El año escolar cambió. Vuelve a previsualizar.', 'VERSION_CONFLICT');
      if (change.shiftId) await this.shift(client, schoolId, change.shiftId);
      if (await this.revision(client, schoolId) !== input.expectedRevision) throw new ConflictError('La configuración cambió. Actualiza y vuelve a previsualizar.', 'VERSION_CONFLICT');
      await this.requireSupportedScope(client, schoolId, year.id, change);
      const before = await this.before(client, schoolId, year.id, change);
      if (computeCanonicalRequestHash(JSON.parse(JSON.stringify(before))) !== computeCanonicalRequestHash(proposal.before_state)) throw new ConflictError('Los datos cambiaron. Vuelve a previsualizar.', 'VERSION_CONFLICT');
      const impact = await this.impact(client, schoolId, year, change);
      if (!this.canCommit(change, impact)) throw new ConflictError('Ya existen jornadas o registros de asistencia. El cambio requiere revisión; no se modificó la asistencia. Escoge otra fecha.', 'ATTENDANCE_IMPACT_CONFLICT');
      const description = change.kind === 'DATE' ? `${change.isSchoolDay ? 'Con clases' : 'Sin clases'} el ${change.date} · ${change.scopeType === 'SCHOOL' ? 'todo el colegio' : 'turno'}`
        : change.kind === 'CLASS_WINDOW' ? `Horario de Aula desde ${change.effectiveFrom}, de ${change.openTime} a ${change.closeTime}`
        : `Horario de ingreso del turno desde ${change.effectiveFrom}: ${change.openTime}, ${change.lateFrom}, ${change.closeTime}`;
      if (change.kind === 'DATE') {
        await client.query(`UPDATE app.calendar_overrides SET status='REVOKED',revoked_at=$1,revoked_reason=$2,version=version+1 WHERE school_id=$3 AND academic_year_id=$4 AND scope_type=$5 AND (scope_id=$6 OR ($6::uuid IS NULL AND scope_id IS NULL)) AND start_date=$7 AND end_date=$7 AND status='ACTIVE'`, [this.clock.now(), description, schoolId, year.id, change.scopeType, change.shiftId ?? null, change.date]);
        await client.query(`INSERT INTO app.calendar_overrides(school_id,academic_year_id,start_date,end_date,scope_type,scope_id,kind,precedence,reason,is_school_day) VALUES($1,$2,$3,$3,$4,$5,$6,$7,$8,$9)`, [schoolId, year.id, change.date, change.scopeType, change.shiftId ?? null, change.isSchoolDay ? 'MAKEUP_DAY' : 'NON_SCHOOL_DAY', change.scopeType === 'SCHOOL' ? 1 : 3, description, change.isSchoolDay]);
        // School-level compatibility for consumers of the legacy base table.
        if (change.scopeType === 'SCHOOL') await client.query(`INSERT INTO app.calendar_days(school_id,academic_year_id,date,is_school_day,day_type,description) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(school_id,academic_year_id,date) DO UPDATE SET is_school_day=EXCLUDED.is_school_day,day_type=EXCLUDED.day_type,description=EXCLUDED.description,version=app.calendar_days.version+1`, [schoolId, year.id, change.date, change.isSchoolDay, change.isSchoolDay ? 'REGULAR' : 'RECESS', description]);
      } else if (change.kind === 'CLASS_WINDOW') {
        await client.query(`INSERT INTO app.classroom_windows(school_id,shift_id,effective_from,open_time,close_time,version)
          VALUES($1,$2,$3,$4,$5,$6)`, [schoolId, change.shiftId, change.effectiveFrom, change.openTime, change.closeTime, input.expectedRevision + 1]);
      } else {
        // Keep predecessor rows and snapshot references; only their future effective interval closes.
        await client.query(`UPDATE app.schedules SET status='SUPERSEDED',version=version+1 WHERE school_id=$1 AND context='GATE' AND scope_id=$2 AND status='ACTIVE' AND effective_from=$3`, [schoolId, change.shiftId, change.effectiveFrom]);
        await client.query(`UPDATE app.schedules SET effective_to=$3::date-1,version=version+1 WHERE school_id=$1 AND context='GATE' AND scope_id=$2 AND status='ACTIVE' AND effective_from<$3 AND (effective_to IS NULL OR effective_to>=$3)`, [schoolId, change.shiftId, change.effectiveFrom]);
        const next = (await client.query(`SELECT (min(effective_from)-1)::text AS last FROM app.schedules WHERE school_id=$1 AND context='GATE' AND scope_id=$2 AND status='ACTIVE' AND effective_from>$3`, [schoolId, change.shiftId, change.effectiveFrom])).rows[0].last;
        await client.query(`INSERT INTO app.schedules(school_id,context,scope_type,scope_id,effective_from,effective_to,open_time,late_from,close_time,punctuality_mode) VALUES($1,'GATE','SHIFT',$2,$3,$4,$5,$6,$7,'AT_ARRIVAL')`, [schoolId, change.shiftId, change.effectiveFrom, next, change.openTime, change.lateFrom, change.closeTime]);
      }
      const result = { status: 'OK' as const, id: proposal.id as string, revision: input.expectedRevision + 1 };
      await client.query(`INSERT INTO app.calendar_configuration_revisions(school_id,revision) VALUES($1,$2) ON CONFLICT(school_id) DO UPDATE SET revision=EXCLUDED.revision`, [schoolId, result.revision]);
      await client.query(`UPDATE app.calendar_configuration_proposals SET committed_at=$1,result=$2 WHERE id=$3`, [this.clock.now(), JSON.stringify(result), proposal.id]);
      const after = await this.before(client, schoolId, year.id, change), correlation = correlationId ?? randomUUID();
      await client.query(`INSERT INTO app.audit_events(school_id,actor_id,action,object_type,object_id,correlation_id,reason,details) VALUES($1,$2,'CALENDAR_CONFIGURATION_COMMITTED','CALENDAR_CONFIGURATION',$3,$4,$5,$6)`, [schoolId, actorId, proposal.id, correlation, description, JSON.stringify({ before, after, input: change, impact, revision: result.revision })]);
      await new OutboxService(this.pool).publishEvent(client, {
        eventId: randomUUID(), eventType: 'CalendarConfigurationCommitted.v1', schemaVersion: 1,
        schoolId, aggregateType: 'CALENDAR_CONFIGURATION', aggregateId: proposal.id,
        aggregateVersion: result.revision, correlationId: correlation, occurredAt: this.clock.now().toISOString(),
        payload: { proposalId: proposal.id, revision: result.revision, kind: change.kind },
      });
      return result;
    }, context);
  }
}
