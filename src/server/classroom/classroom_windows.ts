import type { Pool, PoolClient } from 'pg';

export async function classroomWindowsForDay(
  db: Pool | PoolClient,
  schoolId: string,
  schoolDay: string,
  timezone: string,
  shiftId?: string
) {
  const { rows } = await db.query<{ shift_id: string; starts_at: Date; ends_at: Date }>(
    `SELECT DISTINCT ON (shift_id) shift_id,
            ($2::date + open_time) AT TIME ZONE $3 AS starts_at,
            ($2::date + close_time) AT TIME ZONE $3 AS ends_at
     FROM app.classroom_windows
     WHERE school_id = $1 AND effective_from <= $2::date AND ($4::uuid IS NULL OR shift_id = $4)
     ORDER BY shift_id, effective_from DESC, version DESC`,
    [schoolId, schoolDay, timezone, shiftId ?? null]
  );
  return rows;
}
