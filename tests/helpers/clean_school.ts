import type { Pool } from 'pg';

interface DeleteStep {
  sql: string;
}

let cachedPlan: DeleteStep[] | null = null;

const EXCLUDED_TABLES = new Set([
  'schools',
  'accounts',
  'account_roles',
  'account_mfa',
  'mfa_enrollments',
  'sessions',
  'login_attempts',
  'scope_grants',
  'invitations',
  'audit_events',
  'idempotency_records',
  'outbox_events',
  'event_deliveries',
  'background_jobs',
  'schema_migrations',
]);

/**
 * Descubre todas las tablas de datos escolares en `app.*` (con columna `school_id` o hijas por FK)
 * y las limpia en orden topológico estricto de claves foráneas (hijas antes que padres),
 * preservando cuentas, roles y tablas append-only (`audit_events`).
 */
async function buildCleanupPlan(pool: Pool): Promise<DeleteStep[]> {
  if (cachedPlan) return cachedPlan;

  const tablesRes = await pool.query<{ table_name: string; has_school_id: boolean }>(`
    SELECT c.relname AS table_name,
           EXISTS (
             SELECT 1 FROM pg_attribute a
             WHERE a.attrelid = c.oid AND a.attname = 'school_id' AND NOT a.attisdropped AND a.attnum > 0
           ) AS has_school_id
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'app'
      AND c.relkind = 'r'
      AND has_table_privilege(current_user, c.oid, 'DELETE')
  `);

  const allTables = new Map<string, boolean>();
  for (const row of tablesRes.rows) {
    if (!EXCLUDED_TABLES.has(row.table_name)) {
      allTables.set(row.table_name, Boolean(row.has_school_id));
    }
  }

  const fkRes = await pool.query<{
    child_table: string;
    child_col: string;
    parent_table: string;
    parent_col: string;
  }>(`
    SELECT child.relname AS child_table,
           ca.attname AS child_col,
           parent.relname AS parent_table,
           pa.attname AS parent_col
    FROM pg_constraint con
    JOIN pg_class child ON child.oid = con.conrelid
    JOIN pg_namespace cn ON cn.oid = child.relnamespace
    JOIN pg_class parent ON parent.oid = con.confrelid
    JOIN pg_namespace pn ON pn.oid = parent.relnamespace
    JOIN pg_attribute ca ON ca.attrelid = child.oid AND ca.attnum = con.conkey[1]
    JOIN pg_attribute pa ON pa.attrelid = parent.oid AND pa.attnum = con.confkey[1]
    WHERE con.contype = 'f'
      AND cn.nspname = 'app'
      AND pn.nspname = 'app'
      AND array_length(con.conkey, 1) = 1
  `);

  // Identificar tablas objetivo: tienen school_id o referencian a una tabla con school_id
  const childViaParent = new Map<string, { childCol: string; parentTable: string; parentCol: string }>();
  const targets = new Set<string>();
  for (const [tbl, hasSchoolId] of allTables.entries()) {
    if (hasSchoolId) targets.add(tbl);
  }
  for (const fk of fkRes.rows) {
    if (!allTables.has(fk.child_table)) continue;
    if (!targets.has(fk.child_table) && targets.has(fk.parent_table) && allTables.get(fk.parent_table)) {
      targets.add(fk.child_table);
      childViaParent.set(fk.child_table, {
        childCol: fk.child_col,
        parentTable: fk.parent_table,
        parentCol: fk.parent_col,
      });
    }
  }

  // Grafo: child -> Set<parent> (child debe borrarse ANTES que parent)
  const parentsOf = new Map<string, Set<string>>();
  for (const t of targets) parentsOf.set(t, new Set());
  for (const fk of fkRes.rows) {
    if (
      targets.has(fk.child_table) &&
      targets.has(fk.parent_table) &&
      fk.child_table !== fk.parent_table
    ) {
      parentsOf.get(fk.child_table)!.add(fk.parent_table);
    }
  }

  // Ordenamiento topológico: emitir primero nodos cuyos hijos ya fueron emitidos
  const remaining = new Set(targets);
  const ordered: string[] = [];
  while (remaining.size > 0) {
    // Un nodo `t` puede borrarse ahora si NINGÚN otro nodo restante `other` tiene a `t` como padre
    const ready: string[] = [];
    for (const t of remaining) {
      let hasRemainingChild = false;
      for (const other of remaining) {
        if (other !== t && parentsOf.get(other)!.has(t)) {
          hasRemainingChild = true;
          break;
        }
      }
      if (!hasRemainingChild) ready.push(t);
    }
    if (ready.length === 0) {
      ordered.push(...Array.from(remaining).sort());
      break;
    }
    ready.sort();
    for (const r of ready) {
      ordered.push(r);
      remaining.delete(r);
    }
  }

  cachedPlan = ordered.map((tbl) => {
    if (allTables.get(tbl)) {
      return { sql: `DELETE FROM app."${tbl}" WHERE school_id = $1` };
    }
    const rel = childViaParent.get(tbl)!;
    return {
      sql: `DELETE FROM app."${tbl}" WHERE "${rel.childCol}" IN (SELECT "${rel.parentCol}" FROM app."${rel.parentTable}" WHERE school_id = $1)`,
    };
  });

  return cachedPlan;
}

export async function cleanSchoolData(pool: Pool, schoolId: string): Promise<void> {
  const steps = await buildCleanupPlan(pool);
  for (const step of steps) {
    await pool.query(step.sql, [schoolId]);
  }
}
