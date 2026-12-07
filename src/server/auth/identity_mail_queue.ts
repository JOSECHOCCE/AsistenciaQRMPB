import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { z } from 'zod';
import type { IdentityMailConfig } from './identity_mail_config.js';

export interface MailClaim { id: string; owner: string; fence: string; attempts: number; }
export interface RecoveryMail {
  id: string;
  to: string;
  token: string;
  link: string;
  expiresAt: string;
  messageId: string;
  invitation?: true;
  recipientName?: string;
  schoolName?: string;
}
export type StaffInvitationEnqueue = (client: PoolClient, job: {
  invitationId: string; email: string; token: string; expiresAt: Date; correlationId: string;
}) => Promise<void>;
export type MailFailure = 'SMTP_UNAVAILABLE' | 'PAYLOAD_INVALID' | 'PROCESSING_UNAVAILABLE' | 'EXPIRED';
export class MailLeaseLost extends Error { constructor() { super('MAIL_LEASE_LOST'); } }
export class MailPayloadInvalid extends Error { constructor() { super('MAIL_PAYLOAD_INVALID'); } }
export class MailExpired extends Error { constructor() { super('MAIL_EXPIRED'); } }
const payloadSchema = z.object({
  email: z.string().email().max(254),
  token: z.string().regex(/^[a-f0-9]{64}$/).optional(),
  accountId: z.string().uuid().optional(),
  invitationId: z.string().uuid().optional(),
}).strict();
const owned = `id=$1 AND lease_owner=$2 AND fence=$3 AND state='SENDING' AND lease_until>clock_timestamp()`;

export class RecoveryMailQueue {
  constructor(private pool: Pool, readonly config: IdentityMailConfig, private includeInvitations = false) {}
  private seal(id: string, value: z.infer<typeof payloadSchema>): Buffer {
    const iv = randomBytes(12), cipher = createCipheriv('aes-256-gcm', this.config.key, iv);
    cipher.setAAD(Buffer.from(`identity-recovery:v1:${id}`));
    const encrypted = Buffer.concat([cipher.update(JSON.stringify(value), 'utf8'), cipher.final()]);
    return Buffer.concat([Buffer.from([1]), iv, cipher.getAuthTag(), encrypted]);
  }
  private open(id: string, value: Buffer) {
    try {
      if (value.length < 30 || value[0] !== 1) throw new Error();
      const cipher = createDecipheriv('aes-256-gcm', this.config.key, value.subarray(1,13));
      cipher.setAAD(Buffer.from(`identity-recovery:v1:${id}`)); cipher.setAuthTag(value.subarray(13,29));
      const result = payloadSchema.parse(JSON.parse(Buffer.concat([cipher.update(value.subarray(29)),cipher.final()]).toString('utf8')));
      if (result.invitationId ? !result.token || result.accountId : Boolean(result.token) !== Boolean(result.accountId)) {
        throw new Error();
      }
      return result;
    } catch { throw new MailPayloadInvalid(); }
  }
  async enqueue(address: string, correlation: string): Promise<string> {
    const email = z.string().email().max(254).parse(address.trim().toLowerCase());
    const correlationId = z.string().uuid().parse(correlation), id = randomUUID();
    const messageId = `<identity-recovery-${id}@${this.config.from.split('@')[1]}>`;
    await this.pool.query(`INSERT INTO app.identity_recovery_deliveries(id,correlation_id,payload,message_id) VALUES($1,$2,$3,$4)`, [id,correlationId,this.seal(id,{email}),messageId]);
    return id;
  }
  async enqueueInvitation(client: PoolClient, job: Parameters<StaffInvitationEnqueue>[1]): Promise<void> {
    const id = randomUUID();
    const payload = payloadSchema.parse({ email: job.email, token: job.token, invitationId: job.invitationId });
    const messageId = `<identity-invitation-${id}@${this.config.from.split('@')[1]}>`;
    await client.query(
      `INSERT INTO app.identity_recovery_deliveries(id,correlation_id,payload,message_id,invitation_id,expires_at)
       VALUES($1,$2,$3,$4,$5,$6)`,
      [id, job.correlationId, this.seal(id, payload), messageId, job.invitationId, job.expiresAt],
    );
  }
  async claim(owner: string): Promise<MailClaim | undefined> {
    z.string().uuid().parse(owner);
    await this.pool.query(`WITH expired AS (
      SELECT id FROM app.identity_recovery_deliveries WHERE state IN ('PENDING','SENDING')
        AND (lease_until IS NULL OR lease_until<=clock_timestamp()) AND (expires_at<=clock_timestamp() OR attempts>=6)
      ORDER BY created_at,id LIMIT 100 FOR UPDATE SKIP LOCKED
    ) UPDATE app.identity_recovery_deliveries q SET state='FAILED',payload=NULL,lease_owner=NULL,lease_until=NULL,
      last_error=CASE WHEN expires_at<=clock_timestamp() THEN 'EXPIRED' ELSE 'ATTEMPTS_EXHAUSTED' END,updated_at=clock_timestamp()
      FROM expired e WHERE q.id=e.id`);
    const result = await this.pool.query(`WITH candidate AS (
      SELECT id FROM app.identity_recovery_deliveries WHERE attempts<6 AND expires_at>clock_timestamp() AND available_at<=clock_timestamp()
      AND ($2 OR invitation_id IS NULL)
      AND (state='PENDING' OR (state='SENDING' AND lease_until<=clock_timestamp())) ORDER BY created_at,id LIMIT 1 FOR UPDATE SKIP LOCKED
    ) UPDATE app.identity_recovery_deliveries q SET state='SENDING',lease_owner=$1,lease_until=clock_timestamp()+interval '60 seconds',
      fence=q.fence+1,attempts=q.attempts+1,updated_at=clock_timestamp() FROM candidate c WHERE q.id=c.id RETURNING q.id,q.fence,q.attempts`, [owner, this.includeInvitations]);
    const row = result.rows[0];
    return row ? {id:row.id,owner,fence:String(row.fence),attempts:row.attempts} : undefined;
  }
  private async terminal(client: PoolClient, claim: MailClaim, state: 'IGNORED' | 'FAILED') {
    const result = await client.query(`UPDATE app.identity_recovery_deliveries SET state=$4,payload=NULL,lease_owner=NULL,lease_until=NULL,updated_at=clock_timestamp() WHERE ${owned} RETURNING id`, [claim.id,claim.owner,claim.fence,state]);
    if (!result.rowCount) throw new MailLeaseLost();
  }
  async prepare(claim: MailClaim): Promise<RecoveryMail | undefined> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query("SET LOCAL lock_timeout = '1s'");
      await client.query("SET LOCAL statement_timeout = '5s'");
      await client.query('SELECT id FROM app.identity_recovery_deliveries WHERE id=$1 FOR UPDATE', [claim.id]);
      const result = await client.query(`SELECT *,expires_at>clock_timestamp() AS usable FROM app.identity_recovery_deliveries WHERE ${owned}`, [claim.id,claim.owner,claim.fence]);
      const row = result.rows[0];
      if (!row) throw new MailLeaseLost();
      if (!row.usable) throw new MailExpired();
      const payload = this.open(claim.id,row.payload);
      if ((payload.invitationId ?? null) !== row.invitation_id) throw new MailPayloadInvalid();
      let invitationDetails: Pick<RecoveryMail, 'invitation' | 'recipientName' | 'schoolName'> | undefined;
      if (payload.invitationId) {
        const invitation = await client.query<{ given_names: string | null; school_name: string }>(
          `SELECT i.given_names, s.name AS school_name
           FROM app.invitations i JOIN app.schools s ON s.id=i.school_id
           WHERE i.id=$1 AND lower(i.email)=$2 AND i.token_hash=$3
           AND i.revoked_at IS NULL AND i.consumed_at IS NULL AND i.expires_at>clock_timestamp()`,
          [payload.invitationId, payload.email, createHash('sha256').update(payload.token!).digest('hex')],
        );
        if (!invitation.rowCount) {
          await this.terminal(client, claim, 'IGNORED');
          await client.query('COMMIT');
          return undefined;
        }
        const { given_names, school_name } = invitation.rows[0];
        invitationDetails = {
          invitation: true,
          recipientName: given_names?.trim() || undefined,
          schoolName: school_name,
        };
      } else if (!payload.token) {
        const accounts = await client.query('SELECT id FROM app.accounts WHERE lower(email)=$1 AND active=TRUE ORDER BY id LIMIT 2 FOR UPDATE', [payload.email]);
        if (accounts.rowCount !== 1) { await this.terminal(client,claim,'IGNORED'); await client.query('COMMIT'); return undefined; }
        payload.accountId = accounts.rows[0].id; payload.token = randomBytes(32).toString('hex');
        const token = await client.query(`INSERT INTO app.account_recovery_tokens(account_id,token_hash,expires_at) VALUES($1,$2,$3) RETURNING id`,
          [payload.accountId,createHash('sha256').update(payload.token).digest('hex'),row.expires_at]);
        row.token_id = token.rows[0].id;
        await client.query(`INSERT INTO app.audit_events(school_id,actor_id,action,object_type,object_id,correlation_id,reason,details)
          VALUES(NULL,$1::uuid,'AUTH_RECOVERY_REQUESTED','ACCOUNT',$1::uuid::text,$2,'Solicitud de recuperación por correo','{}')`, [payload.accountId,row.correlation_id]);
      } else {
        const token = await client.query(`SELECT t.id FROM app.account_recovery_tokens t JOIN app.accounts a ON a.id=t.account_id
          WHERE t.id=$1 AND t.account_id=$2 AND t.token_hash=$3 AND t.consumed_at IS NULL AND t.expires_at>clock_timestamp() AND a.active=TRUE`,
          [row.token_id,payload.accountId,createHash('sha256').update(payload.token).digest('hex')]);
        if (!token.rowCount) { await this.terminal(client,claim,'IGNORED'); await client.query('COMMIT'); return undefined; }
      }
      // The final live-lease predicate rolls back token/audit creation if account locking took too long.
      const updated = await client.query(`UPDATE app.identity_recovery_deliveries SET payload=$4,token_id=$5,
        lease_until=clock_timestamp()+interval '60 seconds',updated_at=clock_timestamp() WHERE ${owned} RETURNING id`,
        [claim.id,claim.owner,claim.fence,this.seal(claim.id,payload),row.token_id]);
      if (!updated.rowCount) throw new MailLeaseLost();
      await client.query('COMMIT');
      const link = new URL('/access', this.config.origin);
      link.searchParams.set('flow', payload.invitationId ? 'invitation' : 'reset');
      link.hash = `token=${payload.token}`;
      return {
        id: claim.id, to: payload.email, token: payload.token!, link: link.href,
        expiresAt: new Date(row.expires_at).toISOString(), messageId: row.message_id,
        ...invitationDetails,
      };
    } catch (error) { await client.query('ROLLBACK'); throw error; }
    finally { client.release(); }
  }
  async acknowledge(claim: MailClaim): Promise<boolean> {
    const result = await this.pool.query(`UPDATE app.identity_recovery_deliveries SET state='SENT',payload=NULL,lease_owner=NULL,lease_until=NULL,last_error=NULL,updated_at=clock_timestamp() WHERE ${owned} RETURNING id`, [claim.id,claim.owner,claim.fence]);
    return Boolean(result.rowCount);
  }
  async fail(claim: MailClaim, reason: MailFailure): Promise<boolean> {
    const result = await this.pool.query(`UPDATE app.identity_recovery_deliveries SET
      state=CASE WHEN attempts>=6 OR expires_at<=clock_timestamp() THEN 'FAILED' ELSE 'PENDING' END,
      payload=CASE WHEN attempts>=6 OR expires_at<=clock_timestamp() THEN NULL ELSE payload END,
      available_at=clock_timestamp()+(LEAST(900,5*power(2,attempts-1)) * interval '1 second'),
      lease_owner=NULL,lease_until=NULL,last_error=$4,updated_at=clock_timestamp() WHERE ${owned} RETURNING id`, [claim.id,claim.owner,claim.fence,reason]);
    return Boolean(result.rowCount);
  }
}
