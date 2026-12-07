import type { Pool, PoolClient } from 'pg';
import type { CalendarScopeType, CalendarView } from '../contracts/dtos/structure.js';
import { ConflictError, NotFoundError, ValidationError } from '../contracts/errors.js';
import { SchoolDateSchema } from '../contracts/dtos/calendar.js';
import { PERU_NATIONAL_HOLIDAYS } from './national_holidays.js';

export const dateString = (value: Date | string) => typeof value === 'string' ? value.slice(0, 10) : value.toISOString().slice(0, 10);

export async function resolveOpenAcademicYear(db: Pool | PoolClient, schoolId: string, schoolDay?: string) {
  const { rows } = await db.query<{ id: string; name: string; start_date: Date; end_date: Date }>(
    `SELECT id, name, start_date, end_date FROM app.academic_years
     WHERE school_id = $1 AND status IN ('OPEN', 'ACTIVE')
       AND ($2::date IS NULL OR $2 BETWEEN start_date AND end_date)
     LIMIT 2`,
    [schoolId, schoolDay ?? null]
  );
  if (rows.length > 1) {
    throw new ConflictError('Hay más de un año escolar abierto para esta fecha. Revisa Administrar años.', 'YEAR_AMBIGUOUS');
  }
  return rows[0] ?? null;
}

export async function resolveCalendar(db: Pool | PoolClient, schoolId: string, query: {
  academicYearId: string; startDate: string; endDate: string; scopeType?: CalendarScopeType; scopeId?: string;
}): Promise<CalendarView> {
  const start = SchoolDateSchema.parse(query.startDate), end = SchoolDateSchema.parse(query.endDate);
  if (start > end || new Date(end).getTime() - new Date(start).getTime() > 366 * 86400000) throw new ValidationError('Consulta hasta un año de calendario.');
  const year = (await db.query(`SELECT start_date,end_date FROM app.academic_years WHERE id=$1 AND school_id=$2`, [query.academicYearId, schoolId])).rows[0];
  if (!year) throw new NotFoundError('Año lectivo no encontrado.');
  let shiftId = query.scopeType === 'SHIFT' ? query.scopeId : undefined;
  let levelId = query.scopeType === 'LEVEL' ? query.scopeId : undefined;
  if (query.scopeType === 'SECTION') {
    const section = (await db.query(`SELECT s.shift_id,g.level_id FROM app.sections s JOIN app.grades g ON g.id=s.grade_id WHERE s.id=$1 AND s.school_id=$2 AND s.academic_year_id=$3`, [query.scopeId, schoolId, query.academicYearId])).rows[0];
    if (!section) throw new NotFoundError('Sección no encontrada.');
    shiftId = section.shift_id; levelId = section.level_id;
  } else if (shiftId) {
    const shift = (await db.query(`SELECT level_id FROM app.shifts WHERE id=$1 AND school_id=$2`, [shiftId, schoolId])).rows[0];
    if (!shift) throw new NotFoundError('Turno no encontrado.');
    levelId = shift.level_id;
  }
  const base = (await db.query(`SELECT * FROM app.calendar_days WHERE school_id=$1 AND academic_year_id=$2 AND date BETWEEN $3 AND $4`, [schoolId, query.academicYearId, start, end])).rows;
  const overrides = (await db.query(`SELECT * FROM app.calendar_overrides WHERE school_id=$1 AND academic_year_id=$2 AND status='ACTIVE' AND start_date<=$4 AND end_date>=$3 ORDER BY precedence DESC,created_at DESC,id DESC`, [schoolId, query.academicYearId, start, end])).rows;
  const days: CalendarView['days'] = [];
  for (let day = new Date(`${start}T00:00:00Z`); day.toISOString().slice(0, 10) <= end; day.setUTCDate(day.getUTCDate() + 1)) {
    const date = day.toISOString().slice(0, 10), weekend = [0, 6].includes(day.getUTCDay());
    const inYear = date >= dateString(year.start_date) && date <= dateString(year.end_date);
    const explicit = base.find(row => dateString(row.date) === date);
    const holiday = PERU_NATIONAL_HOLIDAYS[date];
    const winner = overrides.find(row => dateString(row.start_date) <= date && dateString(row.end_date) >= date &&
      (row.scope_type === 'SCHOOL' || row.scope_type === 'SHIFT' && row.scope_id === shiftId || row.scope_type === 'LEVEL' && row.scope_id === levelId || row.scope_type === 'SECTION' && query.scopeType === 'SECTION' && row.scope_id === query.scopeId));
    days.push({ date, isSchoolDay: winner?.is_school_day ?? explicit?.is_school_day ?? (!holiday && inYear && !weekend),
      dayType: winner?.kind ?? explicit?.day_type ?? (holiday ? 'HOLIDAY' : !inYear ? 'RECESS' : weekend ? 'WEEKEND' : 'REGULAR'),
      reason: winner?.reason ?? explicit?.description ?? holiday ?? null, overrideId: winner?.id ?? null, precedence: winner ? Number(winner.precedence) : null });
  }
  return { schoolId, academicYearId: query.academicYearId, days };
}
