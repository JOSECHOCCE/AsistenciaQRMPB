import type { Pool, PoolClient } from 'pg';
import { z } from 'zod';
import type { AuthService } from '../auth/auth_service.js';
import type { Clock } from '../utils/clock.js';
import { AuthenticationError, ConflictError, ForbiddenError, ValidationError } from '../contracts/errors.js';

export interface StudentMutationContext {
  sessionToken: string;
  idempotencyKey: string;
  requestHash: string;
  operationName: string;
  httpStatus: number;
}

/** Keeps authorization, mutation, audit and replay in one PostgreSQL commit. */
export class StudentTransactions {
  constructor(private pool: Pool, private clock: Clock, private auth: AuthService) {}

  private async authorize(client: PoolClient, actorId: string, schoolId: string, context?: StudentMutationContext) {
    const account = (await client.query('SELECT active,session_epoch FROM app.accounts WHERE id=$1 FOR SHARE', [actorId])).rows[0];
    if (!account?.active) throw new AuthenticationError();
    if (context) {
      const payload = this.auth.parseSessionToken(context.sessionToken);
      if (!payload || payload.accountId !== actorId || !Number.isFinite(payload.expiresAt) ||
          payload.expiresAt <= this.clock.now().getTime() || Number(account.session_epoch) !== payload.epoch) throw new AuthenticationError();
      if (payload.mfaVerified !== true || !(await client.query('SELECT account_id FROM app.account_mfa WHERE account_id=$1 FOR SHARE', [actorId])).rowCount) {
        throw new ForbiddenError('Completa la verificación adicional de seguridad.');
      }
    }
    const roles = await client.query(`SELECT id FROM app.account_roles WHERE account_id=$1 AND school_id=$2 AND role='ADMIN'
      AND valid_from <= $3 AND (valid_to IS NULL OR valid_to >= $3) ORDER BY id FOR SHARE`, [actorId, schoolId, this.clock.todaySchoolDay()]);
    if (!roles.rowCount) throw new ForbiddenError('Solo un administrador vigente puede gestionar estudiantes.');
  }

  async run<T>(actorId: string, schoolId: string, work: (client: PoolClient) => Promise<T>, context?: StudentMutationContext): Promise<T> {
    if (context && (!z.string().uuid().safeParse(context.idempotencyKey).success || !/^[a-f0-9]{64}$/.test(context.requestHash))) throw new ValidationError('Idempotency-Key debe ser un UUID válido.');
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await this.authorize(client, actorId, schoolId, context);
      if (context) {
        await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [`student-key:${actorId}:${context.idempotencyKey}`]);
        const previous = (await client.query(`SELECT request_hash,state,response_body FROM app.idempotency_records
          WHERE actor_id=$1 AND operation_name=$2 AND idempotency_key=$3 FOR UPDATE`, [actorId, context.operationName, context.idempotencyKey])).rows[0];
        if (previous) {
          if (previous.request_hash !== context.requestHash) throw new ConflictError('La clave fue utilizada con otra solicitud.', 'IDEMPOTENCY_CONFLICT');
          if (previous.state !== 'COMPLETED') throw new ConflictError('La operación aún no está confirmada.', 'OPERATION_IN_PROGRESS');
          await this.authorize(client, actorId, schoolId, context);
          await client.query('COMMIT');
          return previous.response_body as T;
        }
      }
      const result = await work(client);
      if (context) {
        const resource = result && typeof result === 'object' && 'id' in result ? String(result.id) : null;
        await client.query(`INSERT INTO app.idempotency_records(actor_id,operation_name,idempotency_key,request_hash,state,http_status,resource_id,response_body)
          VALUES($1,$2,$3,$4,'COMPLETED',$5,$6,$7)`, [actorId, context.operationName, context.idempotencyKey, context.requestHash, context.httpStatus, resource, JSON.stringify(result)]);
      }
      await this.authorize(client, actorId, schoolId, context);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK');
      const { code, constraint } = error as { code?: string; constraint?: string };
      if (code === '23P01' || constraint === 'uq_enrollments_single_open_active') {
        throw new ConflictError('El estudiante ya cuenta con una asignación solapada en el año lectivo.', 'ENROLLMENT_OVERLAP');
      }
      if (code === '23505') throw new ConflictError('Ya existe un estudiante con ese código.', 'STUDENT_DUPLICATE');
      if (['23514', '22007', '22008', '22001'].includes(code ?? '')) throw new ValidationError('Revisa los datos de la solicitud.');
      throw error;
    } finally { client.release(); }
  }
}
