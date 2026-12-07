import { getAppPool, getMigrationPool } from '../../src/server/db/pool.js';

/** Existing tests of unrelated attendance rules still need an explicit, effective Aula window. */
export async function seedClassroomTestWindows(schoolId: string) {
  await getAppPool().query(
    `INSERT INTO app.classroom_windows(school_id,shift_id,effective_from,open_time,close_time,version)
     SELECT school_id,id,'2020-01-01','00:00','23:59',1 FROM app.shifts WHERE school_id=$1`,
    [schoolId],
  );
}

export async function clearClassroomTestWindows(schoolId: string) {
  await getMigrationPool().query(`DELETE FROM app.classroom_windows WHERE school_id=$1`, [schoolId]);
}
