import { describe, expect, it, vi } from 'vitest';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import { createAuthHandlers } from '../../src/server/auth/auth_http.js';
import type { SessionView } from '../../src/server/contracts/dtos/auth.js';
const pending: SessionView = { accountId:'00000000-0000-4000-8000-000000000001', roles:['ADMIN'],mfaRequired:true,mfaVerified:false,expiresAt:'2099-01-01T00:00:00Z' };
function fixture() {
  const service = { login:vi.fn(),logout:vi.fn(),getMe:vi.fn(async (token: string) => ({...pending,mfaVerified:token==='verified.token'})),verifyMfa:vi.fn().mockResolvedValue({ack:{status:'OK'},sessionToken:'verified.token'}) };
  const allowMfa = vi.fn().mockResolvedValue(0),claimMfa = vi.fn().mockResolvedValue(true);
  return { service,allowMfa,claimMfa,handlers:createAuthHandlers({service:()=>service,allowLogin:async()=>0,allowMfa,claimMfa,secure:true}) };
}
function request(body: unknown={code:'123456'},origin='https://school.example.test',cookie='school_session=pending.token') {
  return new Request('https://school.example.test/api/v1/auth/mfa/verify',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json',Cookie:cookie},body:JSON.stringify(body)});
}
describe('real MFA HTTP and login transport',()=>{
  it('returns the contracted Ack and rotates a protected verified cookie without exposing tokens',async()=>{
    const {handlers,service,claimMfa}=fixture();
    const response=await handlers.verifyMfa(request());
    expect(response.status).toBe(200); expect(await response.json()).toEqual({status:'OK'});
    expect(response.headers.get('set-cookie')).toMatch(/school_session=verified.token;.*HttpOnly;.*SameSite=Lax;.*Secure/);
    expect(service.verifyMfa).toHaveBeenCalledWith('pending.token',{code:'123456'},expect.any(String));
    expect(claimMfa).toHaveBeenCalledWith(pending.accountId,'123456');
  });
  it('rejects foreign origins, absent sessions and extra fields before verifying a code',async()=>{
    const {handlers,service}=fixture();
    expect((await handlers.verifyMfa(request(undefined,'https://evil.example.test'))).status).toBe(403);
    expect((await handlers.verifyMfa(request(undefined,'https://school.example.test',''))).status).toBe(401);
    for(const body of [{code:'abc'},{code:'123456',role:'ADMIN'}]) expect((await handlers.verifyMfa(request(body))).status).toBe(422);
    expect(service.verifyMfa).not.toHaveBeenCalled();
  });
  it('limits attempts by the authenticated account and rejects code reuse without setting a cookie',async()=>{
    const {handlers,service,allowMfa,claimMfa}=fixture();
    allowMfa.mockResolvedValueOnce(60);
    const limited=await handlers.verifyMfa(request());
    expect(limited.status).toBe(429);expect(limited.headers.get('retry-after')).toBe('60');
    expect(service.verifyMfa).not.toHaveBeenCalled();
    claimMfa.mockResolvedValueOnce(false);
    const replay=await handlers.verifyMfa(request());
    expect(replay.status).toBe(429);expect(replay.headers.get('set-cookie')).toBeNull();
  });
  it('refreshes canonical session state after Ack and never treats an unverified session as MFA success',async()=>{
    const fetcher=vi.fn().mockResolvedValueOnce(Response.json({status:'OK'})).mockResolvedValueOnce(Response.json({...pending,mfaVerified:true}));
    const context:Record<string,any>={document:undefined};
    runInNewContext(await readFile('public/login/login.js','utf8'),context);
    const api=context.SchoolLogin.createClient(fetcher);
    expect(await api.verifyMfa('123456')).toEqual({state:'authenticated',session:{...pending,mfaVerified:true}});
    expect(fetcher.mock.calls.map(([url])=>url)).toEqual(['/api/v1/auth/mfa/verify','/api/v1/me']);
    fetcher.mockResolvedValueOnce(Response.json({status:'OK'})).mockResolvedValueOnce(Response.json(pending));
    expect((await api.verifyMfa('123456')).state).toBe('unavailable');
  });
});
