import type { Pool, PoolClient } from 'pg';
import { z } from 'zod';
import type { AuthService } from '../auth/auth_service.js';
import type { Clock } from '../utils/clock.js';
import { AuthenticationError, ConflictError, ForbiddenError, ValidationError } from '../contracts/errors.js';

export interface StructureMutationContext {
  sessionToken: string;
  idempotencyKey: string;
  requestHash: string;
  operationName: string;
  httpStatus: number;
}

/** Owns the only transaction for a structure write, its audit and committed replay. */
export class StructureTransactions {
  constructor(private pool: Pool, private clock: Clock, private auth: AuthService) {}

  private async authorize(client: PoolClient, actorId: string, schoolId: string, token?: string, requireMfa = false) {
    const account = (await client.query(`SELECT active,session_epoch FROM app.accounts WHERE id=$1 FOR SHARE`, [actorId])).rows[0];
    if (!account?.active) throw new AuthenticationError();
    if (token) {
      const payload = this.auth.parseSessionToken(token);
      if (!payload || payload.accountId !== actorId || !Number.isFinite(payload.expiresAt) ||
          payload.expiresAt <= this.clock.now().getTime() || Number(account.session_epoch) !== payload.epoch) throw new AuthenticationError();
      if (requireMfa && payload.mfaVerified !== true) throw new ForbiddenError('Completa la verificación adicional de seguridad.');
    } else if (requireMfa) throw new ForbiddenError('Se requiere una sesión con MFA verificado.');
    if (requireMfa && !(await client.query(`SELECT account_id FROM app.account_mfa WHERE account_id=$1 FOR SHARE`, [actorId])).rowCount) {
      throw new ForbiddenError('La verificación adicional ya no está vigente.');
    }
    const roles = await client.query(`SELECT id FROM app.account_roles WHERE account_id=$1 AND school_id=$2 AND role='ADMIN'
      AND valid_from <= $3 AND (valid_to IS NULL OR valid_to >= $3) ORDER BY id FOR SHARE`, [actorId, schoolId, this.clock.todaySchoolDay()]);
    if (!roles.rowCount) throw new ForbiddenError('Solo un administrador vigente puede gestionar la estructura.');
  }

  async run<T>(actorId: string, schoolId: string, work: (client: PoolClient) => Promise<T>, context?: StructureMutationContext, mfaToken?: string): Promise<T> {
    if (context && (!z.string().uuid().safeParse(context.idempotencyKey).success || !/^[a-f0-9]{64}$/.test(context.requestHash))) throw new ValidationError('Idempotency-Key debe ser un UUID válido.');
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await this.authorize(client, actorId, schoolId, context?.sessionToken ?? mfaToken, !!context || !!mfaToken);
      // One deterministic school lock also serializes competing catalogs/assignment changes.
      await client.query(`SELECT pg_advisory_xact_lock(hashtextextended($1,0))`, [`structure:${schoolId}`]);
      if (context) {
        await client.query(`SELECT pg_advisory_xact_lock(hashtextextended($1,0))`, [`structure-key:${actorId}:${context.idempotencyKey}`]);
        const previous = (await client.query(`SELECT request_hash,state,response_body FROM app.idempotency_records
          WHERE actor_id=$1 AND operation_name=$2 AND idempotency_key=$3 FOR UPDATE`, [actorId, context.operationName, context.idempotencyKey])).rows[0];
        if (previous) {
          if (previous.request_hash !== context.requestHash) throw new ConflictError('La clave fue utilizada con una solicitud diferente.', 'IDEMPOTENCY_CONFLICT');
          if (previous.state !== 'COMPLETED') throw new ConflictError('La operación todavía no está confirmada.', 'OPERATION_IN_PROGRESS');
          await this.authorize(client, actorId, schoolId, context.sessionToken, true);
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
      await this.authorize(client, actorId, schoolId, context?.sessionToken ?? mfaToken, !!context || !!mfaToken);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK');
      const code = (error as { code?: string }).code;
      if (code === '23505') throw new ConflictError('Ya existe un registro con esa identidad en este contexto.', 'STRUCTURE_DUPLICATE');
      if (code === '23514' || code === '22007' || code === '22008' || code === '22001') throw new ValidationError('Revisa las fechas y los valores de la solicitud.');
      throw error;
    } finally { client.release(); }
  }
}
