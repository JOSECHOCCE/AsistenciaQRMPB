import { randomUUID } from 'node:crypto';
import { afterAll,beforeAll,describe,it,expect } from 'vitest';
import type { Pool,PoolClient } from 'pg';
import { getAppPool } from '../../src/server/db/pool.js';
import { RecoveryMailQueue } from '../../src/server/auth/identity_mail_queue.js';
import { readIdentityMailConfig } from '../../src/server/auth/identity_mail_config.js';
import { createAccessHandlers } from '../../src/server/auth/access_http.js';

// Guard before any database query. No private configuration files are loaded.
for (const key of ['DATABASE_URL','DATABASE_MIGRATION_URL']) {
  if (process.env[key] && !['127.0.0.1','localhost','[::1]','::1'].includes(new URL(process.env[key]!).hostname)) throw new Error('Loopback database required');
}
const pool=getAppPool();
const config=readIdentityMailConfig({NODE_ENV:'test',APP_URL:'http://localhost:3000',IDENTITY_MAIL_ENABLED:'true',IDENTITY_MAIL_KEY:Buffer.alloc(32,9).toString('base64'),SMTP_HOST:'127.0.0.1',SMTP_PORT:'2525',SMTP_TLS_MODE:'local',SMTP_FROM:'access@example.test'})!;
describe('ST-02 identity recovery invariants',()=>{
  let suiteLock:PoolClient;
  beforeAll(async()=>{suiteLock=await pool.connect();await suiteLock.query('SELECT pg_advisory_lock(440902::bigint)');});
  afterAll(async()=>{if(suiteLock){await suiteLock.query('SELECT pg_advisory_unlock(440902::bigint)');suiteLock.release();}});
  it('claims an unrelated ready message despite an expired row locked by another transaction',async()=>{
    const queue=new RecoveryMailQueue(pool,config),jobs:string[]=[],locker=await pool.connect();let pending:ReturnType<typeof queue.claim>|undefined;
    try{
      jobs.push(await queue.enqueue(`locked-${randomUUID()}@example.test`,randomUUID()));
      await pool.query(`UPDATE app.identity_recovery_deliveries SET expires_at=clock_timestamp()-interval '1 second' WHERE id=$1`,[jobs[0]]);
      jobs.push(await queue.enqueue(`ready-${randomUUID()}@example.test`,randomUUID()));
      await locker.query('BEGIN');await locker.query('SELECT id FROM app.identity_recovery_deliveries WHERE id=$1 FOR UPDATE',[jobs[0]]);
      pending=queue.claim(randomUUID());
      const result=await Promise.race([pending,new Promise<'blocked'>(resolve=>setTimeout(()=>resolve('blocked'),350))]);
      expect(result,'A locked expired row must not obstruct an unrelated SKIP LOCKED claim').not.toBe('blocked');
      expect(typeof result==='object'&&result?.id).toBe(jobs[1]);
    }finally{await locker.query('ROLLBACK');locker.release();await pending;await pool.query('DELETE FROM app.identity_recovery_deliveries WHERE id=ANY($1::uuid[])',[jobs]);}
  });
  it('rolls token, audit and queue preparation back together when audit persistence fails',async()=>{
    const id=randomUUID(),email=`independent-${id}@example.test`;
    await pool.query(`INSERT INTO app.accounts(id,auth_provider,auth_subject,email,given_names,family_names,active,session_epoch) VALUES($1,'LOCAL',$2,$2,'Synthetic','Independent',TRUE,1)`,[id,email]);
    const queue=new RecoveryMailQueue(pool,config), job=await queue.enqueue(email,randomUUID()), claim=(await queue.claim(randomUUID()))!;
    const snapshot=async()=>JSON.stringify((await pool.query(`SELECT (SELECT row_to_json(q) FROM app.identity_recovery_deliveries q WHERE id=$1) queue,(SELECT count(*) FROM app.account_recovery_tokens WHERE account_id=$2) tokens,(SELECT count(*) FROM app.audit_events WHERE actor_id=$2) audit`,[job,id])).rows);
    const before=await snapshot();
    const interrupted={connect:async()=>{const client=await pool.connect();return {query:(sql:string,args?:unknown[])=>{if(sql.includes('INSERT INTO app.audit_events'))throw new Error('synthetic persistence failure');return client.query(sql,args);},release:()=>client.release()};}} as unknown as Pool;
    try {await expect(new RecoveryMailQueue(interrupted,config).prepare(claim)).rejects.toThrow('synthetic persistence failure');expect(await snapshot()).toBe(before);expect((await queue.prepare(claim))?.token).toMatch(/^[a-f0-9]{64}$/);}
    finally {await pool.query('DELETE FROM app.identity_recovery_deliveries WHERE id=$1',[job]);await pool.query('DELETE FROM app.accounts WHERE id=$1',[id]);}
  });
  it('bounds preparation lock waits and rolls back before retrying a busy account',async()=>{
    const id=randomUUID(),email=`busy-${id}@example.test`,queue=new RecoveryMailQueue(pool,config),locker=await pool.connect();
    let job:string|undefined,pending:Promise<string>|undefined;
    try{
      await pool.query(`INSERT INTO app.accounts(id,auth_provider,auth_subject,email,given_names,family_names,active,session_epoch) VALUES($1,'LOCAL',$2,$2,'Synthetic','Busy',TRUE,1)`,[id,email]);
      job=await queue.enqueue(email,randomUUID());const claim=(await queue.claim(randomUUID()))!;
      const snapshot=async()=>JSON.stringify((await pool.query(`SELECT (SELECT row_to_json(q) FROM app.identity_recovery_deliveries q WHERE id=$1) queue,(SELECT count(*) FROM app.account_recovery_tokens WHERE account_id=$2) tokens,(SELECT count(*) FROM app.audit_events WHERE actor_id=$2) audit`,[job,id])).rows);
      const before=await snapshot();
      await locker.query('BEGIN');await locker.query('SELECT id FROM app.accounts WHERE id=$1 FOR UPDATE',[id]);
      pending=queue.prepare(claim).then(()=> 'unexpected-success',()=> 'rejected');
      const outcome=await Promise.race([pending,new Promise<string>(resolve=>setTimeout(()=>resolve('blocked'),1800))]);
      expect(outcome).toBe('rejected');expect(await snapshot()).toBe(before);
      expect(await queue.fail(claim,'PROCESSING_UNAVAILABLE')).toBe(true);
      expect((await pool.query('SELECT state,last_error FROM app.identity_recovery_deliveries WHERE id=$1',[job])).rows[0]).toEqual({state:'PENDING',last_error:'PROCESSING_UNAVAILABLE'});
    }finally{await locker.query('ROLLBACK');locker.release();await pending;if(job)await pool.query('DELETE FROM app.identity_recovery_deliveries WHERE id=$1',[job]);await pool.query('DELETE FROM app.accounts WHERE id=$1',[id]);}
  });
  it('authenticates encrypted payload against the job identity and rejects ciphertext bit flips',async()=>{
    const queue=new RecoveryMailQueue(pool,config), jobs:string[]=[];
    try {for(let mode=0;mode<2;mode++){
      const first=await queue.enqueue(`unknown-${randomUUID()}@example.test`,randomUUID());jobs.push(first);
      const original=(await pool.query('SELECT payload FROM app.identity_recovery_deliveries WHERE id=$1',[first])).rows[0].payload;
      const second=await queue.enqueue(`unknown-${randomUUID()}@example.test`,randomUUID());jobs.push(second);
      const payload=Buffer.from(original);if(mode)payload[payload.length-1]^=1;
      await pool.query('UPDATE app.identity_recovery_deliveries SET payload=$2 WHERE id=$1',[second,payload]);
      const firstClaim=(await queue.claim(randomUUID()))!;await queue.prepare(firstClaim);
      const secondClaim=(await queue.claim(randomUUID()))!;expect(secondClaim.id).toBe(second);
      await expect(queue.prepare(secondClaim)).rejects.toThrow('MAIL_PAYLOAD_INVALID');
      await pool.query(`UPDATE app.identity_recovery_deliveries SET attempts=6,lease_until=clock_timestamp()-interval '1 second' WHERE id=$1`,[second]);
      await queue.claim(randomUUID());expect((await pool.query('SELECT state,payload FROM app.identity_recovery_deliveries WHERE id=$1',[second])).rows[0]).toEqual({state:'FAILED',payload:null});
    }}finally{await pool.query('DELETE FROM app.identity_recovery_deliveries WHERE id=ANY($1::uuid[])',[jobs]);}
  });
  it('accepts only durable enqueue without looking up account state through its public dependencies',async()=>{
    let queued=0;
    const handlers=createAccessHandlers({service:()=>{throw new Error('account lookup forbidden');},allowAttempt:async()=>0,queueRecovery:async()=>{queued++;}});
    const request=(email:string)=>new Request('http://localhost:3000/api/v1/auth/recovery',{method:'POST',headers:{Origin:'http://localhost:3000','Content-Type':'application/json'},body:JSON.stringify({email})});
    for(const email of ['known@example.test','unknown@example.test']){const response=await handlers.requestRecovery(request(email));expect(response.status).toBe(202);expect(await response.json()).toEqual({status:'ACCEPTED'});}expect(queued).toBe(2);
    const failing=createAccessHandlers({service:()=>{throw new Error();},allowAttempt:async()=>0,queueRecovery:async()=>{throw new Error('private-synthetic-database-details');}});
    const rejected=await failing.requestRecovery(request('unknown@example.test'));expect(rejected.status).toBe(503);expect(await rejected.text()).not.toContain('private-synthetic');
  });
});
