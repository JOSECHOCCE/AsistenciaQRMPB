import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { describe,expect,it } from 'vitest';

describe('identity mail worker public CLI',()=>{
  it.each([
    {name:'unknown flag',args:['--unknown-secret-synthetic']},
    {name:'invalid limit',args:['--limit','0']},
    {name:'invalid polling interval',args:['--poll-ms','NaN']},
  ])('rejects $name before DB connection with sanitized output',async({args})=>{
    try {
      await promisify(execFile)(process.execPath,['--import','tsx','tools/identity_mail_worker.ts',...args],{
        timeout:3000,
        env:{...process.env,DATABASE_URL:'postgresql://synthetic:private-synthetic@127.0.0.1:1/none',IDENTITY_MAIL_ENABLED:'false'},
      });
      throw new Error('unexpected CLI success');
    } catch(error:any) {
      expect(error.code).toBe(1); expect(error.stdout).toBe('');
      expect(error.stderr).not.toMatch(/private-synthetic|unknown-secret|ECONNREFUSED|127\.0\.0\.1/);
    }
  });
});
