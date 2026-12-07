import type { Pool, PoolClient } from 'pg';
import { resolveCalendar } from '../structure/calendar_resolver.js';
import { classroomWindowsForDay } from './classroom_windows.js';

type Section = { year_id: string; start_date: string; end_date: string; section_id: string; shift_id: string };
const addDays = (day: string, count: number) => new Date(Date.parse(day + 'T00:00:00Z') + count * 86400000).toISOString().slice(0, 10);

/** Reads operational timing without materializing sessions or changing attendance. */
export async function teacherBoardTiming(
  db: Pool | PoolClient, schoolId: string, day: string, timezone: string, now: Date,
  currentYearId: string | null, windows: Awaited<ReturnType<typeof classroomWindowsForDay>>,
) {
  const activeSectionIds = new Set<string>();
  const midnight = (await db.query<{ next_midnight: Date }>(
    `SELECT ($1::date + INTERVAL '1 day') AT TIME ZONE $2 AS next_midnight`, [day, timezone],
  )).rows[0].next_midnight;
  const sections = (await db.query<Section>(
    `SELECT y.id AS year_id,y.start_date::text,y.end_date::text,s.id AS section_id,s.shift_id
     FROM app.academic_years y JOIN app.sections s ON s.academic_year_id=y.id AND s.school_id=y.school_id
     JOIN app.shifts sh ON sh.id=s.shift_id AND sh.school_id=s.school_id
     WHERE y.school_id=$1 AND y.status IN ('OPEN','ACTIVE') AND y.end_date >= $2::date
       AND s.active AND sh.active ORDER BY y.start_date,s.id`, [schoolId, day],
  )).rows;
  const exceptions = sections.length ? (await db.query<{ scope_id: string }>(
    `SELECT DISTINCT scope_id FROM app.calendar_overrides
     WHERE school_id=$1 AND scope_type='SECTION' AND status='ACTIVE' AND end_date >= $2::date
       AND scope_id=ANY($3::uuid[])`, [schoolId, day, sections.map(section => section.section_id)],
  )).rows : [];
  const sectionExceptions = new Set(exceptions.map(row => row.scope_id));
  const calendars = new Map<string, Set<string>>();
  const candidates = new Map<string, { day: string; shift_id: string }>();
  const activeShifts = new Set(windows.filter(window => window.starts_at <= now && now < window.ends_at).map(window => window.shift_id));
  for (const section of sections) {
    const scopeType = sectionExceptions.has(section.section_id) ? 'SECTION' : 'SHIFT';
    const scopeId = scopeType === 'SECTION' ? section.section_id : section.shift_id;
    const key = `${section.year_id}:${scopeType}:${scopeId}`;
    let lectiveDays = calendars.get(key);
    if (!lectiveDays) {
      lectiveDays = new Set<string>();
      for (let first = day > section.start_date ? day : section.start_date; first <= section.end_date;) {
        const last = addDays(first, 365) < section.end_date ? addDays(first, 365) : section.end_date;
        const calendar = await resolveCalendar(db, schoolId, {
          academicYearId: section.year_id, startDate: first, endDate: last, scopeType, scopeId,
        });
        for (const date of calendar.days) if (date.isSchoolDay) lectiveDays.add(date.date);
        first = addDays(last, 1);
      }
      calendars.set(key, lectiveDays);
    }
    if (section.year_id === currentYearId && lectiveDays.has(day) && activeShifts.has(section.shift_id)) {
      activeSectionIds.add(section.section_id);
    }
    for (const date of lectiveDays) candidates.set(`${section.shift_id}:${date}`, { day: date, shift_id: section.shift_id });
  }
  const opening = candidates.size ? (await db.query<{ next_opening: Date | null }>(
    `SELECT MIN(t.starts_at) AS next_opening
     FROM jsonb_to_recordset($1::jsonb) AS d(day date,shift_id uuid)
     JOIN LATERAL (
       SELECT (d.day + w.open_time) AT TIME ZONE $2 AS starts_at
       FROM app.classroom_windows w WHERE w.school_id=$3 AND w.shift_id=d.shift_id AND w.effective_from <= d.day
       ORDER BY w.effective_from DESC,w.version DESC LIMIT 1
     ) t ON true WHERE t.starts_at > $4::timestamptz AND (
       SELECT COUNT(*) FROM app.academic_years y WHERE y.school_id=$3 AND y.status IN ('OPEN','ACTIVE')
         AND d.day BETWEEN y.start_date AND y.end_date
     )=1`, [JSON.stringify([...candidates.values()]), timezone, schoolId, now],
  )).rows[0].next_opening : null;
  const boundaries = [midnight, opening, ...windows.filter(window => activeShifts.has(window.shift_id)).map(window => window.ends_at)]
    .filter((instant): instant is Date => Boolean(instant && instant > now));
  return {
    activeSectionIds,
    nextOpeningAt: opening?.toISOString() ?? null,
    nextRefreshAt: boundaries.length ? new Date(Math.min(...boundaries.map(instant => instant.getTime()))).toISOString() : null,
  };
}
