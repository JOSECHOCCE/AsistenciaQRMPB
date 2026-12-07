import { readFileSync, existsSync } from 'node:fs';
import { describe,it,expect,vi } from 'vitest';
import { randomUUID,createHash } from 'node:crypto';
import { createAccessHandlers } from '../../src/server/auth/access_http.js';
import { AuthService } from '../../src/server/auth/auth_service.js';
import { getAppPool } from '../../src/server/db/pool.js';
import { ControlledTestClock } from '../../src/server/utils/clock.js';
import { GET } from '../../src/app/access/route.js';
import { POST as invitation } from '../../src/app/api/v1/invitations/accept/route.js';
import { POST as recovery } from '../../src/app/api/v1/auth/recovery/route.js';
import { POST as complete } from '../../src/app/api/v1/auth/recovery/complete/route.js';
import { POST as setup } from '../../src/app/api/v1/auth/mfa/setup/route.js';
describe('ST-02 HTTP and rejected-write boundaries',()=>{
 it('exposes handlers and coherent local document resources under CSP',async()=>{
  for(const fn of [invitation,recovery,complete,setup])expect(typeof fn).toBe('function');
  const page=await GET(new Request('http://localhost:3000/access')),html=await page.text();expect(page.headers.get('cache-control')).toContain('no-store');expect(page.headers.get('content-security-policy')).toContain("form-action 'self'");
  for(const [,url] of html.matchAll(/(?:src|href)="(\/[^"?]+)"/g))if(url.includes('.'))expect(existsSync('public'+url)).toBe(true);
  expect((html.match(/<form method="post"/g)||[]).length).toBe(5);
  const js=readFileSync('public/access/access.js','utf8');expect(js).not.toMatch(/localStorage|sessionStorage|console\./);
 });
 it('rejects foreign origins, oversized/malformed/extra JSON without service mutation',async()=>{
  const service={acceptInvite:vi.fn(),completeRecovery:vi.fn(),getMe:vi.fn(),setupMfa:vi.fn()};const allowAttempt=vi.fn();const h=createAccessHandlers({service:()=>service,allowAttempt});
  const req=(body:string,origin='https://school.example.test')=>new Request('https://school.example.test/api/v1/access',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body});
  for(const fn of [h.acceptInvite,h.requestRecovery,h.completeRecovery,h.setupMfa]){
   expect((await fn(req('{}','https://foreign.example.test'))).status).toBe(403);
   for(const body of ['{','['+' '.repeat(4096)+']',JSON.stringify({extra:'secret-synthetic'})]){
    const response=await fn(req(body));expect(response.status).toBe(422);expect(await response.text()).not.toContain('secret-synthetic');
   }
  }
  for(const spy of Object.values(service))expect(spy).not.toHaveBeenCalled();expect(allowAttempt).not.toHaveBeenCalled();
 });
 it('leaves account, token, MFA and audit state identical after rejected recovery commands',async()=>{
  const pool=getAppPool(),clock=new ControlledTestClock('2026-10-28T12:00:00Z'),auth=new AuthService(pool,clock,'independent-synthetic-secret-more-than-32-characters');
  const id=randomUUID(),email=`verify-${id}@example.test`,password='SyntheticPassword2026!';
  try{
   await pool.query(`INSERT INTO app.accounts(id,auth_provider,auth_subject,email,given_names,family_names,active,session_epoch,password_hash) VALUES($1,'LOCAL',$2,$2,'Synthetic','Verifier',TRUE,1,$3)`,[id,email,auth.hashPassword(password)]);
   const token=await auth.requestRecovery({email});
   await pool.query('UPDATE app.account_recovery_tokens SET expires_at=$1 WHERE account_id=$2',[new Date(clock.now().getTime()-1),id]);
   const snapshot=async()=>{
    const tables=['accounts','account_recovery_tokens','account_mfa','mfa_enrollments'];const values:any={};
    for(const t of tables)values[t]=(await pool.query(`SELECT row_to_json(t) v FROM app.${t} t WHERE ${t==='accounts'?'id':'account_id'}=$1`,[id])).rows;
    values.audit=(await pool.query('SELECT row_to_json(t) v FROM app.audit_events t WHERE actor_id=$1 ORDER BY id',[id])).rows;
    return createHash('sha256').update(JSON.stringify(values)).digest('hex');
   };
   const before=await snapshot();
   for(const value of [{token:token.rawToken!,newPassword:password},{token:'x'.repeat(32),newPassword:password},{token:token.rawToken!,newPassword:'short'}])await expect(auth.completeRecovery(value)).rejects.toThrow();
   expect(await snapshot()).toBe(before);
  }finally{await pool.query('DELETE FROM app.accounts WHERE id=$1',[id]);}
 });
});
