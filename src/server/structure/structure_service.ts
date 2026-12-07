import { dateString, resolveCalendar } from './calendar_resolver.js';
import { PERU_NATIONAL_HOLIDAYS } from './national_holidays.js';
import { alignInitialRosterStart } from '../students/initial_roster.js';
import { Pool, PoolClient } from 'pg';
import { StructureTransactions, type StructureMutationContext } from './structure_transactions.js';
import { randomUUID } from 'node:crypto';
import { Clock } from '../utils/clock.js';
import { AuthService } from '../auth/auth_service.js';
import {
  SchoolConfig,
  SchoolConfigInput,
  SchoolConfigInputSchema,
  Year,
  YearInput,
  YearInputSchema,
  YearPatch,
  YearPatchSchema,
  YearPage,
  StructureInput,
  StructureInputSchema,
  StructureItem,
  StructureItemPage,
  StructurePatch,
  StructurePatchSchema,
  StructureKindEnum,
  RoomAssignment,
  RoomAssignmentInput,
  RoomAssignmentInputSchema,
  Schedule,
  ScheduleInput,
  ScheduleInputSchema,
  ScheduleSupersedeInput,
  ScheduleSupersedeInputSchema,
  SchedulePage,
  ScheduleContext,
  ScheduleScopeType,
  CalendarScopeType,
  CalendarOverrideKind,
  CalendarOverrideInput,
  CalendarOverrideInputSchema,
  CalendarOverride,
  CalendarDayView,
  CalendarView,
  StaffRoleType,
  StaffAssignmentInput,
  StaffAssignmentInputSchema,
  StaffAssignment,
  StaffAssignmentPage,
} from '../contracts/dtos/structure.js';
import { VersionedReason, VersionedReasonSchema } from '../contracts/dtos/common.js';
import { Ack } from '../contracts/dtos/auth.js';
import {
  ForbiddenError,
  NotFoundError,
  ConflictError,
  ValidationError,
} from '../contracts/errors.js';

export class StructureService {
  private pool: Pool;
  private clock: Clock;
  private authService: AuthService;

  constructor(pool: Pool, clock: Clock, authService: AuthService) {
    this.pool = pool;
    this.clock = clock;
    this.authService = authService;
  }

  /**
   * Verifica que el actor tenga rol ADMIN vigente en la escuela.
   */
  private async assertAdmin(actorId: string, schoolId: string): Promise<void> {
    const today = this.clock.todaySchoolDay();
    const res = await this.pool.query(
      `SELECT 1 FROM app.account_roles
       WHERE account_id = $1
         AND school_id = $2
         AND role = 'ADMIN'
         AND valid_from <= $3
         AND (valid_to IS NULL OR valid_to >= $3)`,
      [actorId, schoolId, today]
    );

    if (res.rows.length === 0) {
      throw new ForbiddenError('Acción restringida: solo un administrador vigente puede gestionar la estructura');
    }
  }

  /**
   * Operación GET /school/config (RF-SCH-01).
   */
  private transactions() { return new StructureTransactions(this.pool, this.clock, this.authService); }

  private async audit(client: PoolClient, actorId: string, schoolId: string, action: string,
    kind: string, id: string, reason: string, correlationId?: string, details: unknown = {}) {
    await client.query(`INSERT INTO app.audit_events(school_id,actor_id,action,object_type,object_id,correlation_id,reason,details)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8)`, [schoolId,actorId,action,kind,id,correlationId || randomUUID(),reason,JSON.stringify(details)]);
  }

  private async openYear(client: PoolClient, schoolId: string, yearId: string, lock = true) {
    const year = (await client.query(`SELECT * FROM app.academic_years WHERE school_id=$1 AND id=$2${lock ? ' FOR UPDATE' : ''}`, [schoolId, yearId])).rows[0];
    if (!year) throw new NotFoundError('Año lectivo no encontrado.');
    if (year.status === 'CLOSED') throw new ConflictError('El año lectivo está cerrado.', 'YEAR_CLOSED');
    return year;
  }

  private checkVersion(row: { version: number }, expected: number) {
    if (Number(row.version) !== expected) throw new ConflictError('El registro cambió. Actualiza los datos antes de continuar.', 'VERSION_CONFLICT');
  }

  private mapYear(row: any): Year {
    return { id: row.id, name: row.name, startDate: new Date(row.start_date).toISOString().slice(0,10),
      endDate: new Date(row.end_date).toISOString().slice(0,10), status: row.status === 'ACTIVE' ? 'OPEN' : row.status, version: Number(row.version) };
  }

  private catalog(kind: StructureKindEnum) {
    const tables = { LEVEL: 'levels', GRADE: 'grades', SHIFT: 'shifts', SECTION: 'sections', ROOM: 'physical_rooms', GATE_POINT: 'gate_points' } as const;
    return tables[kind];
  }

  private mapItem(kind: StructureKindEnum, row: any): StructureItem {
    return { id: row.id, kind, name: row.name, parentId: row.grade_id ?? row.level_id ?? null,
      ...(row.code != null ? { code: row.code } : {}), active: row.active, version: Number(row.version),
      ...(kind === 'SECTION' ? { academicYearId: row.academic_year_id, shiftId: row.shift_id } : {}) };
  }

  private mapRoomAssignment(row: any): RoomAssignment {
    return { id: row.id, sectionId: row.section_id, roomId: row.room_id, shiftId: row.shift_id,
      validFrom: new Date(row.valid_from).toISOString().slice(0,10), validTo: row.valid_to ? new Date(row.valid_to).toISOString().slice(0,10) : null,
      endedAt: row.ended_at ? new Date(row.ended_at).toISOString() : null, version: Number(row.version) };
  }

  private pageOffset(cursor?: string) {
    if (!cursor) return 0;
    const value = Buffer.from(cursor, 'base64url').toString('utf8');
    if (!/^\d+$/.test(value) || !Number.isSafeInteger(Number(value))) throw new ValidationError('Cursor inválido.');
    return Number(value);
  }

  private pageLimit(limit = 50) {
    if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw new ValidationError('limit debe estar entre 1 y 100.');
    return limit;
  }

  private page<T>(rows: any[], offset: number, limit: number, map: (row: any) => T) {
    return { items: rows.slice(0,limit).map(map), nextCursor: rows.length > limit ? Buffer.from(String(offset + limit)).toString('base64url') : null };
  }

  private async catalogReadScope(actorId: string, schoolId: string) {
    const today = this.clock.todaySchoolDay();
    const roles = (await this.pool.query(`SELECT r.role FROM app.account_roles r JOIN app.accounts a ON a.id=r.account_id
      WHERE r.account_id=$1 AND r.school_id=$2 AND a.active AND r.valid_from <= $3 AND (r.valid_to IS NULL OR r.valid_to >= $3)`, [actorId,schoolId,today])).rows;
    if (!roles.length) throw new ForbiddenError();
    if (roles.some(row => row.role === 'ADMIN')) return null;
    if (!roles.some(row => row.role === 'TEACHER' || row.role === 'CONTROL_STAFF')) return { sections: [],gates: [] };
    // Staff/grants determine visible groups; school membership alone grants no catalog scope.
    const sections = (await this.pool.query(`SELECT s.id,s.grade_id,s.shift_id,g.level_id FROM app.sections s
      JOIN app.grades g ON g.id=s.grade_id AND g.school_id=s.school_id WHERE s.school_id=$2 AND (
      EXISTS(SELECT 1 FROM app.section_staff_assignments a WHERE a.account_id=$1 AND a.school_id=$2 AND a.section_id=s.id
        AND a.valid_from <= $3 AND (a.valid_to IS NULL OR a.valid_to >= $3) AND a.status='ACTIVE' AND a.revoked_at IS NULL)
      OR EXISTS(SELECT 1 FROM app.scope_grants p WHERE p.account_id=$1 AND p.valid_from <= $3 AND (p.valid_to IS NULL OR p.valid_to >= $3)
        AND p.permission IN ('class.scan','class.start','class.close','class.transfer','class.request_correction','class.review_correction','section.supervise','report.export')
        AND ((p.scope_type='SCHOOL' AND p.scope_id=$2) OR (p.scope_type='SECTION' AND p.scope_id=s.id)
          OR (p.scope_type IN ('SHIFT','GATE_SHIFT') AND p.scope_id=s.shift_id))))`, [actorId,schoolId,today])).rows;
    const gates = (await this.pool.query(`SELECT g.id FROM app.gate_points g WHERE g.school_id=$2 AND EXISTS(
      SELECT 1 FROM app.scope_grants p WHERE p.account_id=$1 AND p.permission='gate.scan' AND p.valid_from <= $3
        AND (p.valid_to IS NULL OR p.valid_to >= $3) AND ((p.scope_type='GATE_POINT' AND p.scope_id=g.id) OR (p.scope_type='SCHOOL' AND p.scope_id=$2)))`, [actorId,schoolId,today])).rows;
    return { sections,gates };
  }

  async getConfig(actorId: string, schoolId: string): Promise<SchoolConfig> {
    await this.assertAdmin(actorId, schoolId);
    const row = (await this.pool.query(`SELECT name,timezone,support_contact,version FROM app.schools WHERE id=$1`, [schoolId])).rows[0];
    if (!row) throw new NotFoundError('Escuela no encontrada.');
    return { name: row.name, timezone: 'America/Lima', supportContact: row.support_contact ?? '', version: Number(row.version) };
  }

  async updateConfig(actorId: string, schoolId: string, rawInput: SchoolConfigInput, sessionToken?: string,
    correlationId?: string, context?: StructureMutationContext): Promise<SchoolConfig> {
    const input = SchoolConfigInputSchema.parse(rawInput);
    if (!sessionToken) throw new ForbiddenError('Se requiere una sesión con MFA verificado.');
    return this.transactions().run(actorId, schoolId, async client => {
      const current = (await client.query(`SELECT version FROM app.schools WHERE id=$1 FOR UPDATE`, [schoolId])).rows[0];
      if (!current) throw new NotFoundError('Escuela no encontrada.');
      this.checkVersion(current,input.expectedVersion);
      const row = (await client.query(`UPDATE app.schools SET name=$1,support_contact=$2,version=version+1,updated_at=NOW()
        WHERE id=$3 RETURNING *`, [input.name,input.supportContact,schoolId])).rows[0];
      await this.audit(client,actorId,schoolId,'SCHOOL_CONFIG_UPDATED','SCHOOL',schoolId,input.reason ?? 'Actualización de la configuración institucional',correlationId,{ name: row.name, supportContact: row.support_contact });
      return { name: row.name, timezone: 'America/Lima' as const, supportContact: row.support_contact, version: Number(row.version) };
    },context,sessionToken);
  }

  async createYear(actorId: string, schoolId: string, rawInput: YearInput, correlationId?: string,
    context?: StructureMutationContext): Promise<Year> {
    const input = YearInputSchema.parse(rawInput);
    return this.transactions().run(actorId,schoolId,async client => {
      const row = (await client.query(`INSERT INTO app.academic_years(school_id,name,start_date,end_date,status,version)
        VALUES($1,$2,$3,$4,'OPEN',1) RETURNING *`, [schoolId,input.name,input.startDate,input.endDate])).rows[0];
      for (const [date,name] of Object.entries(PERU_NATIONAL_HOLIDAYS)) {
        if (date >= input.startDate && date <= input.endDate) await client.query(`INSERT INTO app.calendar_days(school_id,academic_year_id,date,is_school_day,day_type,description) VALUES($1,$2,$3,false,'HOLIDAY',$4) ON CONFLICT DO NOTHING`,[schoolId,row.id,date,name]);
      }
      await this.audit(client,actorId,schoolId,'ACADEMIC_YEAR_CREATED','ACADEMIC_YEAR',row.id,'Creación de año lectivo',correlationId,{ name: row.name });
      return this.mapYear(row);
    },context);
  }

  async listYears(actorId: string, schoolId: string, cursor?: string, limit = 50): Promise<YearPage> {
    const offset = this.pageOffset(cursor); limit = this.pageLimit(limit);
    const rows = (await this.pool.query(`SELECT * FROM app.academic_years WHERE school_id=$1 ORDER BY start_date DESC,id LIMIT $2 OFFSET $3`, [schoolId,limit+1,offset])).rows;
    return this.page(rows,offset,limit,row => this.mapYear(row));
  }

  async updateYear(actorId: string, schoolId: string, yearId: string, rawInput: YearPatch,
    correlationId?: string, context?: StructureMutationContext): Promise<Year> {
    const input = YearPatchSchema.parse(rawInput);
    return this.transactions().run(actorId,schoolId,async client => {
      // The school lock serializes configuration. Lock enrollments before updating their referenced year.
      const current = await this.openYear(client,schoolId,yearId,false);
      this.checkVersion(current,input.expectedVersion);
      if (input.status === 'CLOSED') throw new ConflictError('Utiliza el flujo revisado de cierre de año lectivo.', 'YEAR_CLOSED');
      const start = input.startDate ?? new Date(current.start_date).toISOString().slice(0,10);
      const end = input.endDate ?? new Date(current.end_date).toISOString().slice(0,10);
      if (start >= end) throw new ValidationError('startDate debe ser anterior a endDate.');
      const initialRosterAlignment = await alignInitialRosterStart(
        client,schoolId,yearId,start,new Date(current.start_date).toISOString().slice(0,10),
      );
      const row = (await client.query(`UPDATE app.academic_years SET name=$1,start_date=$2,end_date=$3,status=$4,version=version+1
        WHERE id=$5 AND school_id=$6 RETURNING *`, [input.name ?? current.name,start,end,input.status ?? current.status,yearId,schoolId])).rows[0];
      await this.audit(client,actorId,schoolId,'ACADEMIC_YEAR_UPDATED','ACADEMIC_YEAR',yearId,input.reason ?? 'Actualización del año escolar',correlationId,{
        name: row.name,status: row.status,initialRosterAlignment: initialRosterAlignment.enrollments,
        unfixedPlanIds: initialRosterAlignment.unfixedPlanIds,
      });
      return this.mapYear(row);
    },context);
  }

  async createStructure(actorId: string, schoolId: string, rawInput: StructureInput,
    correlationId?: string, context?: StructureMutationContext): Promise<StructureItem> {
    const input = StructureInputSchema.parse(rawInput);
    return this.transactions().run(actorId,schoolId,async client => {
      const code = input.code || input.name.toUpperCase().replace(/\s+/g,'_');
      let row: any;
      if (input.kind === 'SECTION') {
        if (!input.academicYearId || !input.gradeId || !input.shiftId) throw new ValidationError('academicYearId, gradeId y shiftId son obligatorios.');
        if (input.name.length > 50) throw new ValidationError('El nombre de sección no puede exceder 50 caracteres.');
        await this.openYear(client,schoolId,input.academicYearId);
        const grade = (await client.query(`SELECT g.level_id,g.active,l.active AS level_active FROM app.grades g JOIN app.levels l ON l.id=g.level_id AND l.school_id=g.school_id
          WHERE g.id=$1 AND g.school_id=$2 FOR SHARE OF g,l`, [input.gradeId,schoolId])).rows[0];
        const shift = (await client.query(`SELECT level_id,active FROM app.shifts WHERE id=$1 AND school_id=$2 FOR SHARE`, [input.shiftId,schoolId])).rows[0];
        if (!grade || !shift) throw new NotFoundError('Grado o turno no encontrado.');
        if (!grade.active || !grade.level_active || !shift.active) throw new ConflictError('El catálogo seleccionado está desactivado.', 'CATALOG_INACTIVE');
        if (grade.level_id !== shift.level_id) throw new ValidationError('El turno y el grado deben pertenecer al mismo nivel educativo.');
        row = (await client.query(`INSERT INTO app.sections(school_id,academic_year_id,grade_id,shift_id,name,code)
          VALUES($1,$2,$3,$4,$5,$6) RETURNING *`, [schoolId,input.academicYearId,input.gradeId,input.shiftId,input.name,code])).rows[0];
      } else if (input.kind === 'GRADE' || input.kind === 'SHIFT') {
        if (!input.levelId) throw new ValidationError('levelId es obligatorio.');
        const parent = (await client.query(`SELECT active FROM app.levels WHERE id=$1 AND school_id=$2 FOR SHARE`, [input.levelId,schoolId])).rows[0];
        if (!parent) throw new NotFoundError('Nivel educativo no encontrado.');
        if (!parent.active) throw new ConflictError('El nivel educativo está desactivado.', 'CATALOG_INACTIVE');
        row = (await client.query(`INSERT INTO app.${this.catalog(input.kind)}(school_id,level_id,code,name) VALUES($1,$2,$3,$4) RETURNING *`, [schoolId,input.levelId,code,input.name])).rows[0];
      } else {
        row = (await client.query(`INSERT INTO app.${this.catalog(input.kind)}(school_id,code,name) VALUES($1,$2,$3) RETURNING *`, [schoolId,code,input.name])).rows[0];
      }
      await this.audit(client,actorId,schoolId,'STRUCTURE_ITEM_CREATED',input.kind,row.id,'Creación de elemento de estructura escolar',correlationId,{ name: row.name,code: row.code });
      return this.mapItem(input.kind,row);
    },context);
  }

  async listStructure(actorId: string, schoolId: string,
    query?: { kind?: StructureKindEnum; academicYearId?: string; cursor?: string; limit?: number }): Promise<StructureItemPage> {
    const kind = query?.kind ?? 'SECTION';
    const limit = this.pageLimit(query?.limit); const offset = this.pageOffset(query?.cursor);
    const params: unknown[] = [schoolId];
    let filter = '';
    const scope = await this.catalogReadScope(actorId,schoolId);
    if (scope) {
      const ids = kind === 'SECTION' ? scope.sections.map(x => x.id) : kind === 'LEVEL' ? scope.sections.map(x => x.level_id)
        : kind === 'GRADE' ? scope.sections.map(x => x.grade_id) : kind === 'SHIFT' ? scope.sections.map(x => x.shift_id)
        : kind === 'GATE_POINT' ? scope.gates.map(x => x.id) : scope.sections.map(x => x.id);
      params.push(ids);
      filter += kind === 'ROOM' ? ` AND id IN (SELECT room_id FROM app.room_assignments WHERE school_id=$1 AND section_id=ANY($${params.length}::uuid[]))`
        : ` AND id=ANY($${params.length}::uuid[])`;
    }
    if (kind === 'SECTION' && query?.academicYearId) { params.push(query.academicYearId); filter += ` AND academic_year_id=$${params.length}`; }
    params.push(limit+1,offset);
    const rows = (await this.pool.query(`SELECT * FROM app.${this.catalog(kind)} WHERE school_id=$1${filter}
      ORDER BY name,id LIMIT $${params.length-1} OFFSET $${params.length}`,params)).rows;
    return this.page(rows,offset,limit,row => this.mapItem(kind,row));
  }

  async updateStructure(actorId: string, schoolId: string, structureId: string, rawInput: StructurePatch,
    correlationId?: string, kind?: StructureKindEnum, context?: StructureMutationContext): Promise<StructureItem> {
    const input = StructurePatchSchema.parse(rawInput);
    return this.transactions().run(actorId,schoolId,async client => {
      let found: { kind: StructureKindEnum; row: any } | undefined;
      const kinds: StructureKindEnum[] = kind ? [kind] : ['SECTION','LEVEL','GRADE','SHIFT','ROOM','GATE_POINT'];
      for (const candidate of kinds) {
        const row = (await client.query(`SELECT * FROM app.${this.catalog(candidate)} WHERE id=$1 AND school_id=$2 FOR UPDATE`, [structureId,schoolId])).rows[0];
        if (row) { found = { kind: candidate,row }; break; }
      }
      if (!found) throw new NotFoundError('Elemento de estructura no encontrado.');
      if (found.kind === 'SECTION') {
        await this.openYear(client,schoolId,found.row.academic_year_id);
        if (input.name && input.name.length > 50) throw new ValidationError('El nombre de sección no puede exceder 50 caracteres.');
      }
      this.checkVersion(found.row,input.expectedVersion);
      const row = (await client.query(`UPDATE app.${this.catalog(found.kind)} SET name=$1,active=$2,version=version+1 WHERE id=$3 AND school_id=$4 RETURNING *`,
        [input.name ?? found.row.name,input.active ?? found.row.active,structureId,schoolId])).rows[0];
      await this.audit(client,actorId,schoolId,`STRUCTURE_${found.kind}_UPDATED`,found.kind,structureId,input.reason ?? 'Actualización de la estructura escolar',correlationId,{ name: row.name,active: row.active });
      return this.mapItem(found.kind,row);
    },context);
  }

  async assignRoom(actorId: string, schoolId: string, rawInput: RoomAssignmentInput,
    correlationId?: string, context?: StructureMutationContext): Promise<RoomAssignment> {
    const input = RoomAssignmentInputSchema.parse(rawInput);
    return this.transactions().run(actorId,schoolId,async client => {
      const section = (await client.query(`SELECT * FROM app.sections WHERE id=$1 AND school_id=$2 FOR UPDATE`, [input.sectionId,schoolId])).rows[0];
      if (!section) throw new NotFoundError('Sección no encontrada.');
      await this.openYear(client,schoolId,section.academic_year_id);
      if (section.shift_id !== input.shiftId) throw new ValidationError('El turno especificado no coincide con el turno de la sección.');
      const room = (await client.query(`SELECT active FROM app.physical_rooms WHERE id=$1 AND school_id=$2 FOR UPDATE`, [input.roomId,schoolId])).rows[0];
      if (!room) throw new NotFoundError('Aula física no encontrada.');
      const parents = (await client.query(`SELECT s.active AS shift_active,g.active AS grade_active,l.active AS level_active
        FROM app.shifts s JOIN app.grades g ON g.id=$2 AND g.school_id=s.school_id JOIN app.levels l ON l.id=g.level_id AND l.school_id=g.school_id
        WHERE s.id=$1 AND s.school_id=$3 FOR SHARE OF s,g,l`, [input.shiftId,section.grade_id,schoolId])).rows[0];
      if (!section.active || !room.active || !parents?.shift_active || !parents.grade_active || !parents.level_active) throw new ConflictError('La sección, el aula o sus catálogos están desactivados.', 'CATALOG_INACTIVE');
      const overlap = await client.query(`SELECT id FROM app.room_assignments WHERE school_id=$1 AND ended_at IS NULL
        AND ((room_id=$2 AND shift_id=$3) OR section_id=$6) AND valid_from <= COALESCE($5::date,'9999-12-31'::date)
        AND COALESCE(valid_to,'9999-12-31'::date) >= $4::date`, [schoolId,input.roomId,input.shiftId,input.validFrom,input.validTo,input.sectionId]);
      if (overlap.rowCount) throw new ConflictError('El salón o la sección ya tiene una asignación en el mismo turno y vigencia.', 'ROOM_OCCUPIED');
      const row = (await client.query(`INSERT INTO app.room_assignments(school_id,section_id,room_id,shift_id,valid_from,valid_to)
        VALUES($1,$2,$3,$4,$5,$6) RETURNING *`, [schoolId,input.sectionId,input.roomId,input.shiftId,input.validFrom,input.validTo])).rows[0];
      await this.audit(client,actorId,schoolId,'ROOM_ASSIGNED','ROOM_ASSIGNMENT',row.id,'Asignación de aula física a sección',correlationId,{ sectionId: row.section_id,roomId: row.room_id,shiftId: row.shift_id });
      return this.mapRoomAssignment(row);
    },context);
  }

  async listRoomAssignments(actorId: string, schoolId: string,
    query: { academicYearId?: string; sectionId?: string; cursor?: string; limit?: number } = {}) {
    const limit = this.pageLimit(query.limit); const offset = this.pageOffset(query.cursor);
    const params: unknown[] = [schoolId]; let filter = '';
    if (query.academicYearId) { params.push(query.academicYearId); filter += ` AND s.academic_year_id=$${params.length}`; }
    if (query.sectionId) { params.push(query.sectionId); filter += ` AND a.section_id=$${params.length}`; }
    params.push(limit+1,offset);
    const rows = (await this.pool.query(`SELECT a.* FROM app.room_assignments a JOIN app.sections s ON s.id=a.section_id AND s.school_id=a.school_id
      WHERE a.school_id=$1${filter} ORDER BY a.valid_from DESC,a.id LIMIT $${params.length-1} OFFSET $${params.length}`,params)).rows;
    return this.page(rows,offset,limit,row => this.mapRoomAssignment(row));
  }

  async endRoomAssignment(actorId: string, schoolId: string, assignmentId: string, rawInput: VersionedReason,
    correlationId?: string, context?: StructureMutationContext): Promise<Ack> {
    const input = VersionedReasonSchema.parse(rawInput);
    return this.transactions().run(actorId,schoolId,async client => {
      const current = (await client.query(`SELECT a.*,s.academic_year_id FROM app.room_assignments a JOIN app.sections s ON s.id=a.section_id AND s.school_id=a.school_id
        WHERE a.id=$1 AND a.school_id=$2 FOR UPDATE OF a`, [assignmentId,schoolId])).rows[0];
      if (!current) throw new NotFoundError('Asignación de aula no encontrada.');
      await this.openYear(client,schoolId,current.academic_year_id);
      this.checkVersion(current,input.expectedVersion);
      if (current.ended_at) throw new ConflictError('La asignación de aula ya fue finalizada.');
      // Future assignments can be cancelled without creating an invalid negative date range.
      await client.query(`UPDATE app.room_assignments SET ended_at=$1,valid_to=GREATEST(valid_from,LEAST(COALESCE(valid_to,$2::date),$2::date)),version=version+1
        WHERE id=$3 AND school_id=$4`, [this.clock.now(),this.clock.todaySchoolDay(),assignmentId,schoolId]);
      await this.audit(client,actorId,schoolId,'ROOM_ASSIGNMENT_ENDED','ROOM_ASSIGNMENT',assignmentId,input.reason,correlationId);
      return { status: 'OK' as const };
    },context);
  }

  /** Schedule behavior below is outside the ST03 structure boundary. */
  async createSchedule(
    actorId: string,
    schoolId: string,
    rawInput: ScheduleInput,
    correlationId?: string
  ): Promise<Schedule> {
    const parsed = ScheduleInputSchema.safeParse(rawInput);
    if (!parsed.success) {
      throw new ValidationError(parsed.error.errors.map((e) => e.message).join(', '));
    }
    const input = parsed.data;
    if (input.effectiveFrom < this.clock.todaySchoolDay()) throw new ValidationError('No se pueden configurar fechas anteriores al día del colegio.');
    await this.assertAdmin(actorId, schoolId);

    // Validar existencia del scope en la escuela
    if (input.context === 'GATE') {
      const shiftCheck = await this.pool.query(
        `SELECT id FROM app.shifts WHERE id = $1 AND school_id = $2`,
        [input.scopeId, schoolId]
      );
      if (shiftCheck.rows.length === 0) {
        throw new NotFoundError('Turno no encontrado');
      }
    }

    const normTime = (t: string) => (t.length === 5 ? `${t}:00` : t);

    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(`SELECT pg_advisory_xact_lock(hashtextextended($1,0))`, [`structure:${schoolId}`]);
      const res = await client.query(
        `INSERT INTO app.schedules (
           school_id, context, scope_type, scope_id, effective_from, effective_to,
           open_time, late_from, close_time, punctuality_mode, status, version
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 'ACTIVE', 1)
         RETURNING id, school_id, context, scope_type, scope_id, effective_from, effective_to,
                   open_time, late_from, close_time, punctuality_mode, status, version, created_at`,
        [
          schoolId,
          input.context,
          input.scopeType,
          input.scopeId,
          input.effectiveFrom,
          input.effectiveTo ?? null,
          normTime(input.openTime),
          normTime(input.lateFrom),
          normTime(input.closeTime),
          input.punctualityMode,
        ]
      );
      const row = res.rows[0];

      await client.query(
        `INSERT INTO app.audit_events (
           school_id, actor_id, action, object_type, object_id, correlation_id, reason, details
         ) VALUES ($1, $2, 'SCHEDULE_CREATED', 'SCHEDULE', $3, $4, 'Creación de horario versionado', $5)`,
        [
          schoolId,
          actorId,
          row.id,
          correlationId || randomUUID(),
          JSON.stringify({ context: row.context, scopeType: row.scope_type, scopeId: row.scope_id }),
        ]
      );

      await client.query('COMMIT');
      return this.mapScheduleRow(row);
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  /**
   * Operación GET /schedules/{id} (RF-SCH-03).
   * Obtiene un horario por ID.
   */
  async getSchedule(actorId: string, schoolId: string, scheduleId: string): Promise<Schedule> {
    const roleCheck = await this.pool.query(
      `SELECT role FROM app.account_roles WHERE account_id = $1 AND school_id = $2`,
      [actorId, schoolId]
    );
    if (roleCheck.rows.length === 0) {
      throw new ForbiddenError('El usuario no pertenece a la escuela');
    }

    const res = await this.pool.query(
      `SELECT * FROM app.schedules WHERE id = $1 AND school_id = $2`,
      [scheduleId, schoolId]
    );
    if (res.rows.length === 0) {
      throw new NotFoundError('Horario no encontrado');
    }
    return this.mapScheduleRow(res.rows[0]);
  }

  /**
   * Operación GET /schedules (RF-SCH-03).
   * Lista horarios con filtros opcionales por context, scopeType, scopeId y status.
   */
  async listSchedules(
    actorId: string,
    schoolId: string,
    filter?: {
      context?: ScheduleContext;
      scopeType?: ScheduleScopeType;
      scopeId?: string;
      activeOnly?: boolean;
    }
  ): Promise<SchedulePage> {
    const roleCheck = await this.pool.query(
      `SELECT role FROM app.account_roles WHERE account_id = $1 AND school_id = $2`,
      [actorId, schoolId]
    );
    if (roleCheck.rows.length === 0) {
      throw new ForbiddenError('El usuario no pertenece a la escuela');
    }

    const conditions: string[] = ['school_id = $1'];
    const params: any[] = [schoolId];

    if (filter?.context) {
      params.push(filter.context);
      conditions.push(`context = $${params.length}`);
    }
    if (filter?.scopeType) {
      params.push(filter.scopeType);
      conditions.push(`scope_type = $${params.length}`);
    }
    if (filter?.scopeId) {
      params.push(filter.scopeId);
      conditions.push(`scope_id = $${params.length}`);
    }
    if (filter?.activeOnly) {
      conditions.push(`status = 'ACTIVE'`);
    }

    const sql = `SELECT * FROM app.schedules WHERE ${conditions.join(' AND ')} ORDER BY created_at ASC`;
    const res = await this.pool.query(sql, params);
    return {
      items: res.rows.map((r) => this.mapScheduleRow(r)),
      nextCursor: null,
    };
  }

  /**
   * Operación POST /schedules/{id}/supersede (RF-SCH-03).
   * Reemplaza un horario hacia una fecha futura incrementando su versión,
   * cerrando el horario anterior un día antes sin alterar la historia pasada.
   */
  async supersedeSchedule(
    actorId: string,
    schoolId: string,
    scheduleId: string,
    rawInput: ScheduleSupersedeInput,
    correlationId?: string
  ): Promise<Schedule> {
    const parsed = ScheduleSupersedeInputSchema.safeParse(rawInput);
    if (!parsed.success) {
      throw new ValidationError(parsed.error.errors.map((e) => e.message).join(', '));
    }
    const input = parsed.data;
    if (input.effectiveFrom < this.clock.todaySchoolDay()) throw new ValidationError('No se pueden configurar fechas anteriores al día del colegio.');
    await this.assertAdmin(actorId, schoolId);

    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(`SELECT pg_advisory_xact_lock(hashtextextended($1,0))`, [`structure:${schoolId}`]);
      const currentRes = await client.query(
        `SELECT * FROM app.schedules WHERE id = $1 AND school_id = $2 FOR UPDATE`,
        [scheduleId, schoolId]
      );
      if (currentRes.rows.length === 0) {
        throw new NotFoundError('Horario no encontrado');
      }
      const current = currentRes.rows[0];

      if (current.context === 'CLASS') {
        throw new ValidationError('El aula no requiere horarios configurados');
      }

      if (Number(current.version) !== input.expectedVersion) {
        throw new ConflictError(
          `Versión de horario desactualizada. Esperada: ${input.expectedVersion}, actual: ${current.version}`
        );
      }

      const currentEffectiveFrom =
        typeof current.effective_from === 'string'
          ? current.effective_from.slice(0, 10)
          : new Date(current.effective_from).toISOString().slice(0, 10);

      if (input.effectiveFrom <= currentEffectiveFrom) {
        throw new ValidationError(
          `El nuevo horario debe entrar en vigencia en una fecha posterior al inicio del horario actual (${currentEffectiveFrom})`
        );
      }

      // 1. Cerrar el horario anterior fijando effective_to en un día antes y status SUPERSEDED
      await client.query(
        `UPDATE app.schedules
         SET effective_to = ($1::date - INTERVAL '1 day')::date,
             status = 'SUPERSEDED'
         WHERE id = $2`,
        [input.effectiveFrom, scheduleId]
      );

      // 2. Insertar el nuevo horario con version = current.version + 1
      const normTime = (t: string) => (t.length === 5 ? `${t}:00` : t);
      const newVersion = Number(current.version) + 1;
      const insertRes = await client.query(
        `INSERT INTO app.schedules (
           school_id, context, scope_type, scope_id, effective_from, effective_to,
           open_time, late_from, close_time, punctuality_mode, status, version
         ) VALUES ($1, $2, $3, $4, $5, NULL, $6, $7, $8, $9, 'ACTIVE', $10)
         RETURNING id, school_id, context, scope_type, scope_id, effective_from, effective_to,
                   open_time, late_from, close_time, punctuality_mode, status, version, created_at`,
        [
          schoolId,
          current.context,
          current.scope_type,
          current.scope_id,
          input.effectiveFrom,
          normTime(input.openTime),
          normTime(input.lateFrom),
          normTime(input.closeTime),
          current.punctuality_mode,
          newVersion,
        ]
      );
      const newRow = insertRes.rows[0];

      // 3. Auditoría
      await client.query(
        `INSERT INTO app.audit_events (
           school_id, actor_id, action, object_type, object_id, correlation_id, reason, details
         ) VALUES ($1, $2, 'SCHEDULE_SUPERSEDED', 'SCHEDULE', $3, $4, $5, $6)`,
        [
          schoolId,
          actorId,
          newRow.id,
          correlationId || randomUUID(),
          input.reason,
          JSON.stringify({ previousScheduleId: scheduleId, newVersion }),
        ]
      );

      await client.query('COMMIT');
      return this.mapScheduleRow(newRow);
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  private mapScheduleRow(row: any): Schedule {
    return {
      id: row.id,
      schoolId: row.school_id,
      context: row.context,
      scopeType: row.scope_type,
      scopeId: row.scope_id,
      effectiveFrom:
        typeof row.effective_from === 'string'
          ? row.effective_from.slice(0, 10)
          : new Date(row.effective_from).toISOString().slice(0, 10),
      effectiveTo: row.effective_to
        ? typeof row.effective_to === 'string'
          ? row.effective_to.slice(0, 10)
          : new Date(row.effective_to).toISOString().slice(0, 10)
        : null,
      openTime: String(row.open_time),
      lateFrom: String(row.late_from),
      closeTime: String(row.close_time),
      punctualityMode: row.punctuality_mode,
      status: row.status,
      version: Number(row.version),
      createdAt: row.created_at ? new Date(row.created_at).toISOString() : undefined,
    };
  }

  /**
   * Operación GET /calendar (RF-SCH-04).
   * Resuelve el calendario escolar efectivo aplicando precedencia explícita:
   * SECTION (4) > SHIFT (3) > LEVEL (2) > SCHOOL (1).
   */
  async getCalendar(
    actorId: string,
    schoolId: string,
    query: {
      academicYearId: string;
      startDate: string;
      endDate: string;
      scopeType?: CalendarScopeType;
      scopeId?: string;
    }
  ): Promise<CalendarView> {
    const roleCheck = await this.pool.query(
      `SELECT role FROM app.account_roles WHERE account_id = $1 AND school_id = $2`,
      [actorId, schoolId]
    );
    if (roleCheck.rows.length === 0) {
      throw new ForbiddenError('El usuario no pertenece a la escuela');
    }

    return resolveCalendar(this.pool, schoolId, query);
  }

  /**
   * Operación POST /calendar/overrides (RF-SCH-04).
   * Registra una excepción de calendario con precedencia explícita y validación de contradicciones.
   */
  async createCalendarOverride(
    actorId: string,
    schoolId: string,
    rawInput: CalendarOverrideInput,
    correlationId?: string
  ): Promise<CalendarOverride> {
    const parsed = CalendarOverrideInputSchema.safeParse(rawInput);
    if (!parsed.success) {
      throw new ValidationError(parsed.error.errors.map((e) => e.message).join(', '));
    }
    const input = parsed.data;
    if (input.startDate < this.clock.todaySchoolDay()) throw new ValidationError('No se pueden configurar fechas anteriores al día del colegio.');
    await this.assertAdmin(actorId, schoolId);

    // Verificar año lectivo
    const yearCheck = await this.pool.query(
      `SELECT id FROM app.academic_years WHERE id = $1 AND school_id = $2`,
      [input.academicYearId, schoolId]
    );
    if (yearCheck.rows.length === 0) {
      throw new NotFoundError('Año lectivo no encontrado');
    }

    // Verificar scope si no es SCHOOL
    if (input.scopeType === 'LEVEL') {
      const levCheck = await this.pool.query(
        `SELECT id FROM app.levels WHERE id = $1 AND school_id = $2`,
        [input.scopeId, schoolId]
      );
      if (levCheck.rows.length === 0) {
        throw new NotFoundError('Nivel educativo no encontrado');
      }
    } else if (input.scopeType === 'SHIFT') {
      const shCheck = await this.pool.query(
        `SELECT id FROM app.shifts WHERE id = $1 AND school_id = $2`,
        [input.scopeId, schoolId]
      );
      if (shCheck.rows.length === 0) {
        throw new NotFoundError('Turno no encontrado');
      }
    } else if (input.scopeType === 'SECTION') {
      const secCheck = await this.pool.query(
        `SELECT id FROM app.sections WHERE id = $1 AND school_id = $2`,
        [input.scopeId, schoolId]
      );
      if (secCheck.rows.length === 0) {
        throw new NotFoundError('Sección no encontrada');
      }
    }

    // Precedencia explícita
    const precedenceMap: Record<CalendarScopeType, number> = {
      SCHOOL: 1,
      LEVEL: 2,
      SHIFT: 3,
      SECTION: 4,
    };
    const precedence = precedenceMap[input.scopeType];
    const isSchoolDay = input.isSchoolDay !== undefined ? input.isSchoolDay : input.kind === 'MAKEUP_DAY';

    // Validación obligatoria de excepciones contradictorias de igual precedencia en el mismo ámbito
    const conflictRes = await this.pool.query(
      `SELECT id, is_school_day, kind FROM app.calendar_overrides
       WHERE school_id = $1
         AND academic_year_id = $2
         AND status = 'ACTIVE'
         AND scope_type = $3
         AND (scope_id = $4 OR ($4 IS NULL AND scope_id IS NULL))
         AND precedence = $5
         AND start_date <= $7 AND end_date >= $6`,
      [
        schoolId,
        input.academicYearId,
        input.scopeType,
        input.scopeId ?? null,
        precedence,
        input.startDate,
        input.endDate,
      ]
    );

    for (const existing of conflictRes.rows) {
      if (existing.is_school_day !== isSchoolDay) {
        throw new ConflictError(
          'Excepciones contradictorias de igual precedencia en el mismo ámbito: no se permite solapar días lectivos y no lectivos con la misma precedencia'
        );
      }
    }

    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(`SELECT pg_advisory_xact_lock(hashtextextended($1,0))`, [`structure:${schoolId}`]);
      const res = await client.query(
        `INSERT INTO app.calendar_overrides (
           school_id, academic_year_id, start_date, end_date, scope_type, scope_id,
           kind, precedence, reason, is_school_day, status, version
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 'ACTIVE', 1)
         RETURNING *`,
        [
          schoolId,
          input.academicYearId,
          input.startDate,
          input.endDate,
          input.scopeType,
          input.scopeId ?? null,
          input.kind,
          precedence,
          input.reason,
          isSchoolDay,
        ]
      );
      const row = res.rows[0];

      await client.query(
        `INSERT INTO app.audit_events (
           school_id, actor_id, action, object_type, object_id, correlation_id, reason, details
         ) VALUES ($1, $2, 'CALENDAR_OVERRIDE_CREATED', 'CALENDAR_OVERRIDE', $3, $4, $5, $6)`,
        [
          schoolId,
          actorId,
          row.id,
          correlationId || randomUUID(),
          input.reason,
          JSON.stringify({ kind: row.kind, scopeType: row.scope_type, scopeId: row.scope_id }),
        ]
      );

      await client.query('COMMIT');
      return this.mapCalendarOverrideRow(row);
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  /**
   * Operación POST /calendar/overrides/{id}/revoke (RF-SCH-04).
   * Revoca una excepción de calendario con auditoría y control de versión optimista.
   */
  async revokeCalendarOverride(
    actorId: string,
    schoolId: string,
    overrideId: string,
    rawInput: VersionedReason,
    correlationId?: string
  ): Promise<Ack> {
    const parsed = VersionedReasonSchema.safeParse(rawInput);
    if (!parsed.success) {
      throw new ValidationError(parsed.error.errors.map((e) => e.message).join(', '));
    }
    const input = parsed.data;
    await this.assertAdmin(actorId, schoolId);

    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(`SELECT pg_advisory_xact_lock(hashtextextended($1,0))`, [`structure:${schoolId}`]);
      const res = await client.query(
        `SELECT * FROM app.calendar_overrides WHERE id = $1 AND school_id = $2 FOR UPDATE`,
        [overrideId, schoolId]
      );
      if (res.rows.length === 0) {
        throw new NotFoundError('Excepción de calendario no encontrada');
      }
      const override = res.rows[0];
      if (dateString(override.start_date) < this.clock.todaySchoolDay()) {
        throw new ValidationError('No se pueden configurar fechas anteriores al día del colegio.');
      }

      if (override.status === 'REVOKED') {
        throw new ConflictError('La excepción de calendario ya se encuentra revocada');
      }

      if (Number(override.version) !== input.expectedVersion) {
        throw new ConflictError(
          `Versión de excepción desactualizada. Esperada: ${input.expectedVersion}, actual: ${override.version}`
        );
      }

      await client.query(
        `UPDATE app.calendar_overrides
         SET status = 'REVOKED', revoked_at = $1, revoked_reason = $2, version = version + 1
         WHERE id = $3`,
        [this.clock.now(), input.reason, overrideId]
      );

      await client.query(
        `INSERT INTO app.audit_events (
           school_id, actor_id, action, object_type, object_id, correlation_id, reason, details
         ) VALUES ($1, $2, 'CALENDAR_OVERRIDE_REVOKED', 'CALENDAR_OVERRIDE', $3, $4, $5, '{}')`,
        [schoolId, actorId, overrideId, correlationId || randomUUID(), input.reason]
      );

      await client.query('COMMIT');
      return { status: 'OK' };
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  private mapCalendarOverrideRow(row: any): CalendarOverride {
    return {
      id: row.id,
      schoolId: row.school_id,
      academicYearId: row.academic_year_id,
      startDate: typeof row.start_date === 'string' ? row.start_date.slice(0, 10) : new Date(row.start_date).toISOString().slice(0, 10),
      endDate: typeof row.end_date === 'string' ? row.end_date.slice(0, 10) : new Date(row.end_date).toISOString().slice(0, 10),
      scopeType: row.scope_type,
      scopeId: row.scope_id ?? null,
      kind: row.kind,
      precedence: Number(row.precedence),
      reason: row.reason,
      isSchoolDay: row.is_school_day,
      status: row.status,
      version: Number(row.version),
      createdAt: row.created_at ? new Date(row.created_at).toISOString() : undefined,
      revokedAt: row.revoked_at ? new Date(row.revoked_at).toISOString() : null,
      revokedReason: row.revoked_reason ?? null,
    };
  }

  /**
   * Operación POST /staff-assignments (RF-SCH-05).
   * Asigna un tutor titular, primer registrador o suplente a una sección anual.
   */
  async createStaffAssignment(
    actorId: string,
    schoolId: string,
    rawInput: StaffAssignmentInput,
    correlationId?: string
  ): Promise<StaffAssignment> {
    const parsed = StaffAssignmentInputSchema.safeParse(rawInput);
    if (!parsed.success) {
      throw new ValidationError(parsed.error.errors.map((e) => e.message).join(', '));
    }
    const input = parsed.data;
    await this.assertAdmin(actorId, schoolId);

    // 1. Validar que la sección exista en la escuela
    const secCheck = await this.pool.query(
      `SELECT id FROM app.sections WHERE id = $1 AND school_id = $2`,
      [input.sectionId, schoolId]
    );
    if (secCheck.rows.length === 0) {
      throw new NotFoundError('Sección no encontrada');
    }

    // 2. Validar que la cuenta asignada pertenezca a la escuela y tenga rol TEACHER
    const teacherCheck = await this.pool.query(
      `SELECT role FROM app.account_roles
       WHERE account_id = $1 AND school_id = $2 AND role = 'TEACHER'`,
      [input.accountId, schoolId]
    );
    if (teacherCheck.rows.length === 0) {
      throw new ValidationError('La cuenta asignada debe tener rol TEACHER activo en esta institución');
    }

    // 3. Regla crítica de tutor titular único por sección:
    if (input.roleType === 'TUTOR') {
      const tutorCheck = await this.pool.query(
        `SELECT id FROM app.section_staff_assignments
         WHERE school_id = $1
           AND section_id = $2
           AND role_type = 'TUTOR'
           AND status = 'ACTIVE'
           AND (valid_to IS NULL OR valid_to >= $3)
           AND ($4::date IS NULL OR valid_from <= $4::date)`,
        [schoolId, input.sectionId, input.validFrom, input.validTo ?? null]
      );
      if (tutorCheck.rows.length > 0) {
        throw new ConflictError(
          'Conflicto de tutoría: ya existe un tutor titular activo para esta sección en el rango de fechas indicado'
        );
      }
    }

    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const res = await client.query(
        `INSERT INTO app.section_staff_assignments (
           school_id, section_id, account_id, role_type, weekdays, valid_from, valid_to, assigned_by, status, version
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'ACTIVE', 1)
         RETURNING *`,
        [
          schoolId,
          input.sectionId,
          input.accountId,
          input.roleType,
          input.weekdays ?? null,
          input.validFrom,
          input.validTo ?? null,
          actorId,
        ]
      );
      const row = res.rows[0];

      await client.query(
        `INSERT INTO app.audit_events (
           school_id, actor_id, action, object_type, object_id, correlation_id, reason, details
         ) VALUES ($1, $2, 'STAFF_ASSIGNED', 'STAFF_ASSIGNMENT', $3, $4, 'Asignación de personal docente a sección', $5)`,
        [
          schoolId,
          actorId,
          row.id,
          correlationId || randomUUID(),
          JSON.stringify({ sectionId: row.section_id, accountId: row.account_id, roleType: row.role_type }),
        ]
      );

      await client.query('COMMIT');
      return this.mapStaffAssignmentRow(row);
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  /**
   * Operación GET /staff-assignments (RF-SCH-05).
   * Lista asignaciones de personal docente filtradas por sección, cuenta o rol.
   */
  async listStaffAssignments(
    actorId: string,
    schoolId: string,
    filter?: {
      sectionId?: string;
      accountId?: string;
      roleType?: StaffRoleType;
      activeOnly?: boolean;
    }
  ): Promise<StaffAssignmentPage> {
    const roleCheck = await this.pool.query(
      `SELECT role FROM app.account_roles WHERE account_id = $1 AND school_id = $2`,
      [actorId, schoolId]
    );
    if (roleCheck.rows.length === 0) {
      throw new ForbiddenError('El usuario no pertenece a la escuela');
    }

    const conditions: string[] = ['school_id = $1'];
    const params: any[] = [schoolId];

    if (filter?.sectionId) {
      params.push(filter.sectionId);
      conditions.push(`section_id = $${params.length}`);
    }
    if (filter?.accountId) {
      params.push(filter.accountId);
      conditions.push(`account_id = $${params.length}`);
    }
    if (filter?.roleType) {
      params.push(filter.roleType);
      conditions.push(`role_type = $${params.length}`);
    }
    if (filter?.activeOnly) {
      conditions.push(`status = 'ACTIVE'`);
    }

    const sql = `SELECT * FROM app.section_staff_assignments WHERE ${conditions.join(' AND ')} ORDER BY created_at ASC`;
    const res = await this.pool.query(sql, params);
    return {
      items: res.rows.map((r) => this.mapStaffAssignmentRow(r)),
      nextCursor: null,
    };
  }

  /**
   * Operación POST /staff-assignments/{id}/revoke (RF-SCH-05).
   * Revoca una asignación docente con auditoría y control optimista de versión.
   */
  async revokeStaffAssignment(
    actorId: string,
    schoolId: string,
    assignmentId: string,
    rawInput: VersionedReason,
    correlationId?: string
  ): Promise<Ack> {
    const parsed = VersionedReasonSchema.safeParse(rawInput);
    if (!parsed.success) {
      throw new ValidationError(parsed.error.errors.map((e) => e.message).join(', '));
    }
    const input = parsed.data;
    await this.assertAdmin(actorId, schoolId);

    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const res = await client.query(
        `SELECT * FROM app.section_staff_assignments WHERE id = $1 AND school_id = $2 FOR UPDATE`,
        [assignmentId, schoolId]
      );
      if (res.rows.length === 0) {
        throw new NotFoundError('Asignación de personal no encontrada');
      }
      const current = res.rows[0];

      if (current.status === 'REVOKED') {
        throw new ConflictError('La asignación de personal ya fue revocada previamente');
      }

      if (Number(current.version) !== input.expectedVersion) {
        throw new ConflictError(
          `Versión de asignación desactualizada. Esperada: ${input.expectedVersion}, actual: ${current.version}`
        );
      }

      await client.query(
        `UPDATE app.section_staff_assignments
         SET status = 'REVOKED', revoked_at = $1, revoked_reason = $2, version = version + 1
         WHERE id = $3`,
        [this.clock.now(), input.reason, assignmentId]
      );

      await client.query(
        `INSERT INTO app.audit_events (
           school_id, actor_id, action, object_type, object_id, correlation_id, reason, details
         ) VALUES ($1, $2, 'STAFF_ASSIGNMENT_REVOKED', 'STAFF_ASSIGNMENT', $3, $4, $5, '{}')`,
        [schoolId, actorId, assignmentId, correlationId || randomUUID(), input.reason]
      );

      await client.query('COMMIT');
      return { status: 'OK' };
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  /**
   * Verificación de autorización de docente para operar una sección en fecha determinada (RF-SCH-05).
   * Salvaguarda: Docente sin asignación no inicia una sección ajena; reemplazo solo en vigencia autorizada.
   */
  async assertTeacherSectionAccess(
    actorId: string,
    schoolId: string,
    sectionId: string,
    targetDate?: string
  ): Promise<{ authorized: boolean; roleType: string }> {
    const today = targetDate || this.clock.todaySchoolDay();

    // 1. Si es ADMIN con rol activo en la institución, tiene acceso de control total
    const adminCheck = await this.pool.query(
      `SELECT 1 FROM app.account_roles
       WHERE account_id = $1 AND school_id = $2 AND role = 'ADMIN'
         AND valid_from <= $3 AND (valid_to IS NULL OR valid_to >= $3)`,
      [actorId, schoolId, today]
    );
    if (adminCheck.rows.length > 0) {
      return { authorized: true, roleType: 'ADMIN' };
    }

    // 2. Si es TEACHER, verificar si posee una asignación activa y vigente en esa sección
    const teacherRole = await this.pool.query(
      `SELECT 1 FROM app.account_roles
       WHERE account_id = $1 AND school_id = $2 AND role = 'TEACHER'
         AND valid_from <= $3 AND (valid_to IS NULL OR valid_to >= $3)`,
      [actorId, schoolId, today]
    );
    if (teacherRole.rows.length === 0) {
      throw new ForbiddenError('El usuario no posee rol activo de docente en esta institución');
    }

    const assignRes = await this.pool.query(
      `SELECT role_type, valid_from, valid_to, weekdays
       FROM app.section_staff_assignments
       WHERE school_id = $1
         AND section_id = $2
         AND account_id = $3
         AND status = 'ACTIVE'
         AND valid_from <= $4
         AND (valid_to IS NULL OR valid_to >= $4)
       ORDER BY CASE WHEN role_type = 'TUTOR' THEN 1 WHEN role_type = 'SUBSTITUTE' THEN 2 ELSE 3 END ASC`,
      [schoolId, sectionId, actorId, today]
    );

    if (assignRes.rows.length === 0) {
      throw new ForbiddenError(
        'Acceso denegado: el docente no posee asignación vigente para operar esta sección en la fecha solicitada'
      );
    }

    return {
      authorized: true,
      roleType: assignRes.rows[0].role_type,
    };
  }

  private mapStaffAssignmentRow(row: any): StaffAssignment {
    return {
      id: row.id,
      schoolId: row.school_id,
      sectionId: row.section_id,
      accountId: row.account_id,
      roleType: row.role_type,
      weekdays: row.weekdays ?? null,
      validFrom:
        typeof row.valid_from === 'string'
          ? row.valid_from.slice(0, 10)
          : new Date(row.valid_from).toISOString().slice(0, 10),
      validTo: row.valid_to
        ? typeof row.valid_to === 'string'
          ? row.valid_to.slice(0, 10)
          : new Date(row.valid_to).toISOString().slice(0, 10)
        : null,
      assignedBy: row.assigned_by,
      status: row.status,
      version: Number(row.version),
      createdAt: row.created_at ? new Date(row.created_at).toISOString() : undefined,
      revokedAt: row.revoked_at ? new Date(row.revoked_at).toISOString() : null,
      revokedReason: row.revoked_reason ?? null,
    };
  }
}

