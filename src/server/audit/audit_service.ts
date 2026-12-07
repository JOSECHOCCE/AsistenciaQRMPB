import { Pool } from 'pg';
import { z } from 'zod';
import { AuthService } from '../auth/auth_service.js';
import { Clock } from '../utils/clock.js';
import { AuditEventPage, AuditEventSchema, AuditQuerySchema } from '../contracts/dtos/audit.js';
import { AppError, ConflictError, DependencyUnavailableError, ForbiddenError, ValidationError } from '../contracts/errors.js';

const CursorSchema = z.object({
  scope: z.string(),
  at: z.string().datetime({ offset: true }),
  id: z.string().uuid(),
}).strict();

/** ADMIN-only school audit, implementing the existing listAudit contract. */
export class AuditService {
  constructor(private pool: Pool, private clock: Clock, private auth: AuthService) {}

  /** Resolve the school from validated identity; never accept client-selected authority. */
  async listAuditForSession(sessionToken: string, rawQuery: unknown = {}): Promise<AuditEventPage> {
    try {
      const session = await this.auth.getMe(sessionToken);
      if (!session.mfaVerified) throw new ForbiddenError('Se requiere verificación MFA para consultar auditoría');
      const schools = await this.pool.query(
        `SELECT DISTINCT s.id FROM app.schools s
         JOIN app.account_roles r ON r.school_id = s.id
         JOIN app.accounts a ON a.id = r.account_id
         WHERE a.id = $1 AND a.active AND r.role = 'ADMIN'
           AND r.valid_from <= ($2::timestamptz AT TIME ZONE s.timezone)::date
           AND (r.valid_to IS NULL OR r.valid_to >= ($2::timestamptz AT TIME ZONE s.timezone)::date)`,
        [session.accountId, this.clock.nowUtc()],
      );
      if (!schools.rows.length) throw new ForbiddenError('Se requiere un rol ADMIN vigente en el colegio');
      if (schools.rows.length !== 1) throw new ConflictError(
        'La sesión requiere un contexto de colegio inequívoco', 'SCHOOL_CONTEXT_REQUIRED',
      );
      return await this.listAudit(sessionToken, schools.rows[0].id, rawQuery);
    } catch (error) {
      if (error instanceof AppError) throw error;
      throw new DependencyUnavailableError('El almacenamiento de auditoría no está disponible temporalmente');
    }
  }

  async listAudit(sessionToken: string, schoolId: string, rawQuery: unknown = {}): Promise<AuditEventPage> {
    const session = await this.auth.getMe(sessionToken);
    if (!session.mfaVerified) throw new ForbiddenError('MFA verification is required to read audit events');
    if (!z.string().uuid().safeParse(schoolId).success) throw new ValidationError('Invalid school identifier');
    const parsed = AuditQuerySchema.safeParse(rawQuery);
    if (!parsed.success) throw new ValidationError('Invalid audit filters');
    const query = parsed.data;
    // Bind pagination to the authorized school and unchanged filters, not the page size.
    const scope = JSON.stringify([schoolId, query.from ?? null, query.to ?? null, query.objectId ?? null]);
    let cursor: z.infer<typeof CursorSchema> | undefined;
    if (query.cursor) {
      try {
        cursor = CursorSchema.parse(JSON.parse(Buffer.from(query.cursor, 'base64url').toString('utf8')));
        if (cursor.scope !== scope) throw new Error('Cursor scope mismatch');
      } catch {
        throw new ValidationError('Invalid audit cursor or changed filters');
      }
    }

    try {
      const permission = await this.pool.query(
        `SELECT s.timezone FROM app.schools s
         JOIN app.account_roles r ON r.school_id = s.id
         JOIN app.accounts a ON a.id = r.account_id
         WHERE s.id = $1 AND a.id = $2 AND a.active AND r.role = 'ADMIN'
           AND r.valid_from <= ($3::timestamptz AT TIME ZONE s.timezone)::date
           AND (r.valid_to IS NULL OR r.valid_to >= ($3::timestamptz AT TIME ZONE s.timezone)::date)`,
        [schoolId, session.accountId, this.clock.nowUtc()],
      );
      if (!permission.rows.length) throw new ForbiddenError('An active school ADMIN role is required');
      const timezone = permission.rows[0].timezone as string;
      const values: unknown[] = [schoolId];
      const conditions = ['school_id = $1'];
      const parameter = (value: unknown) => { values.push(value); return `$${values.length}`; };
      if (query.objectId) conditions.push(`object_id = ${parameter(query.objectId)}`);
      if (query.from) conditions.push(`occurred_at >= (${parameter(query.from)}::date::timestamp AT TIME ZONE ${parameter(timezone)})`);
      if (query.to) conditions.push(`occurred_at < ((${parameter(query.to)}::date + 1)::timestamp AT TIME ZONE ${parameter(timezone)})`);
      if (cursor) conditions.push(`(occurred_at, id) < (${parameter(cursor.at)}::timestamptz, ${parameter(cursor.id)}::uuid)`);
      const limit = parameter(query.limit + 1);
      const result = await this.pool.query(
        `SELECT id, actor_id, app.sanitize_audit_text(action) AS action, object_id,
           to_char(occurred_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS occurred_at,
           app.sanitize_audit_text(reason) AS reason, correlation_id
         FROM app.audit_events WHERE ${conditions.join(' AND ')}
         ORDER BY occurred_at DESC, id DESC LIMIT ${limit}`, values,
      );
      const rows = result.rows.slice(0, query.limit);
      const items = rows.map((row) => {
        const event = AuditEventSchema.safeParse({
          id: row.id, actorId: row.actor_id, action: row.action, objectId: row.object_id,
          occurredAt: row.occurred_at, reason: row.reason, correlationId: row.correlation_id,
        });
        // Never fabricate missing object IDs or silently drop historical evidence.
        if (!event.success) throw new DependencyUnavailableError('Stored audit evidence does not match the public contract');
        return event.data;
      });
      const last = items.at(-1);
      const nextCursor = result.rows.length > query.limit && last
        ? Buffer.from(JSON.stringify({ scope, at: last.occurredAt, id: last.id })).toString('base64url') : null;
      return { items, nextCursor };
    } catch (error) {
      if (error instanceof ForbiddenError || error instanceof DependencyUnavailableError) throw error;
      throw new DependencyUnavailableError('Audit storage is temporarily unavailable');
    }
  }
}
