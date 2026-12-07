import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { describe,it,expect,vi } from 'vitest';
class Element {
  dataset:any={}; hidden=false; disabled=false; value=''; textContent=''; listeners:any={}; children:any={};
  addEventListener(n:string,fn:any){this.listeners[n]=fn;}
  querySelector(s:string){return this.children[s];}
  querySelectorAll(s:string){return this.children[s]||[];}
  setAttribute(){} removeAttribute(){} focus(){} scrollIntoView(){} after(){} reportValidity(){return true;}
}
async function page(flow:string,fetcher:any){
  const ids:any={};
  for(const id of ['setup-secret','setup-details','setup-expiry','setup-begin','setup-code','verification-code','new-password','confirm-password','reset-password','reset-confirm','recovery-email'])ids[id]=new Element();
  const view=new Element(),form=new Element(),primary=new Element(),notice=new Element();
  view.dataset.view=flow;view.children['form']=form;view.children['h1']=new Element();view.children['[data-notice]']=notice;view.children['[data-state]']=[];
  const title=new Element();notice.children['[data-notice-title]']=title;notice.children['[data-notice-copy]']=new Element();
  form.children['.primary']=primary;view.children['input[type="password"],input[inputmode="numeric"]']=Object.values(ids);
  const events:any={},timers:any[]=[];const history={replaceState:vi.fn()};
  const win={fetch:fetcher,history,location:{href:`https://school.example.test/access?flow=${flow}#token=${'t'.repeat(32)}`,replace:vi.fn()},addEventListener:(n:string,fn:any)=>events[n]=fn,setTimeout:(fn:any,delay:number)=>{const t={fn,delay};timers.push(t);return t;},clearTimeout:(t:any)=>{if(t)t.cleared=true;}};
  const doc={querySelectorAll:()=>[view],getElementById:(id:string)=>ids[id],createElement:()=>new Element()};
  runInNewContext(readFileSync('public/access/access.js','utf8'),{document:doc,window:win,URL,URLSearchParams,Date});
  return {ids,form,primary,title,events,timers,history,win,submit:()=>form.listeners.submit({preventDefault(){}}),begin:()=>ids['setup-begin'].listeners.click()};
}
describe('ST-02 DOM regressions',()=>{
 it.each(['mfa','setup'])('allows retry after a wrong MFA code with a live canonical session in %s',async(flow)=>{
   const fetcher=vi.fn();
   if(flow==='setup')fetcher.mockResolvedValueOnce(Response.json({enrollmentId:'00000000-0000-4000-8000-000000000001',provisioningUri:'otpauth://totp/School?secret=JBSWY3DPEHPK3PXP',expiresAt:new Date(Date.now()+30000).toISOString()}));
   fetcher.mockResolvedValueOnce(Response.json({error:{code:'UNAUTHORIZED'}},{status:401})).mockResolvedValue(Response.json({accountId:'00000000-0000-4000-8000-000000000001',roles:['ADMIN'],mfaRequired:true,mfaVerified:false,expiresAt:'2099-01-01T00:00:00Z'}));
   const p=await page(flow,fetcher);if(flow==='setup')await p.begin();
   const code=p.ids[flow==='setup'?'setup-code':'verification-code'];code.value='000000';await p.submit();
   expect(code.value).toBe('');expect(p.primary.disabled).toBe(false);expect(p.title.textContent).toBe('No pudimos verificar el código');
   if(flow==='setup')expect(p.ids['setup-secret'].textContent).toBe('JBSWY3DPEHPK3PXP');
 });
 it.each(['mfa','setup'])('blocks a genuinely expired session and clears setup secrets in %s',async(flow)=>{
   const fetcher=vi.fn();
   if(flow==='setup')fetcher.mockResolvedValueOnce(Response.json({enrollmentId:'00000000-0000-4000-8000-000000000001',provisioningUri:'otpauth://totp/School?secret=JBSWY3DPEHPK3PXP',expiresAt:new Date(Date.now()+30000).toISOString()}));
   fetcher.mockResolvedValue(Response.json({error:{}},{status:401}));
   const p=await page(flow,fetcher);if(flow==='setup')await p.begin();
   p.ids[flow==='setup'?'setup-code':'verification-code'].value='000000';await p.submit();
   expect(p.primary.disabled).toBe(true);expect(p.title.textContent).toBe('Tu sesión terminó');expect(p.ids['setup-secret'].textContent).toBe('');
 });
 it('scrubs fragments, clears passwords immediately and ignores duplicate submissions',async()=>{
   let resolve:any;const fetcher=vi.fn(()=>new Promise(r=>resolve=r));const p=await page('invitation',fetcher);
   expect(p.history.replaceState).toHaveBeenCalledWith(null,'','/access?flow=invitation');
   p.ids['new-password'].value=p.ids['confirm-password'].value='SyntheticPassword2026!';const pending=p.submit();
   expect(p.primary.disabled).toBe(true);expect(p.ids['new-password'].value).toBe('');await p.submit();expect(fetcher).toHaveBeenCalledTimes(1);
   resolve(Response.json({}));await pending;expect(p.form.hidden).toBe(false);expect(p.title.textContent).toBe('El servicio no está disponible');
 });
 it('cleans setup secrets on expiry and pagehide, and clears codes',async()=>{
   const fetcher=vi.fn().mockResolvedValue(Response.json({enrollmentId:'00000000-0000-4000-8000-000000000001',provisioningUri:'otpauth://totp/School?secret=JBSWY3DPEHPK3PXP',expiresAt:new Date(Date.now()+30000).toISOString()}));
   const p=await page('setup',fetcher);await p.begin();expect(p.ids['setup-secret'].textContent).toBe('JBSWY3DPEHPK3PXP');expect(p.primary.disabled).toBe(false);
   p.timers[0].fn();expect(p.ids['setup-secret'].textContent).toBe('');expect(p.primary.disabled).toBe(true);expect(p.ids['setup-begin'].hidden).toBe(false);
   await p.begin();p.ids['setup-code'].value='123456';p.events.pagehide();expect(p.ids['setup-secret'].textContent).toBe('');expect(p.ids['setup-code'].value).toBe('');
 });
});
