import nextEnv from '@next/env';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { RoleEnum } from '../src/server/contracts/dtos/auth.js';

if (process.argv.includes('--help')) {
  console.log('demo:seed provisions isolated synthetic local accounts for all four roles. Credentials stay in ignored scratch/local-demo-access.json. demo:code prints the current admin authenticator code. Production and remote databases are refused.');
  process.exit(0);
}
nextEnv.loadEnvConfig(process.cwd(), true, { info() {}, error() {} });
if (process.env.NODE_ENV === 'production') throw new Error('Demo provisioning is available only in local development.');
const { getAppPool } = await import('../src/server/db/pool.js');
const { AuthService } = await import('../src/server/auth/auth_service.js');
const { SystemClock } = await import('../src/server/utils/clock.js');
const pool = getAppPool();
let databaseHost: string | undefined;
try {
  databaseHost = pool.options.connectionString ? new URL(pool.options.connectionString).hostname : pool.options.host;
} catch { /* An unresolved connection string must fail closed before any I/O. */ }
if (!databaseHost || !['localhost','127.0.0.1','::1','[::1]'].includes(databaseHost)) throw new Error('Demo provisioning requires a loopback PostgreSQL connection.');
const clock = new SystemClock();
const service = new AuthService(pool, clock);
const directory = join(process.cwd(),'scratch');
const file = join(directory,'local-demo-access.json');
const definitions: { role: RoleEnum; label: string; email: string }[] = [
  {role:'ADMIN',label:'Administrador Demo',email:'admin.demo@example.test'},
  {role:'TEACHER',label:'Docente Demo',email:'docente.demo@example.test'},
  {role:'CONTROL_STAFF',label:'Portero Demo',email:'portero.demo@example.test'},
  {role:'GUARDIAN',label:'Apoderado Demo',email:'apoderado.demo@example.test'},
];
interface DemoAccess { marker: string; schoolId: string; password: string; accounts: { id: string; role: RoleEnum; label: string; email: string }[]; adminTotpSecret?: string }
let access: DemoAccess;
try { access = JSON.parse(await readFile(file,'utf8')); }
catch (error) {
  if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  if (process.argv.includes('--code')) throw new Error('Run npm run demo:seed first.');
  access = {marker:'local-role-demos-v1',schoolId:randomUUID(),password:'DemoLocal!2026-'+randomBytes(4).toString('hex'),accounts:definitions.map(item=>({...item,id:randomUUID()}))};
  await mkdir(directory,{recursive:true});
  await writeFile(file,JSON.stringify(access,null,2),{mode:0o600});
}
if (access.marker !== 'local-role-demos-v1') throw new Error('Unrecognized local demo credential file.');
if (process.argv.includes('--code')) {
  if (!access.adminTotpSecret) throw new Error('Admin enrollment is not complete. Run npm run demo:seed.');
  console.log(service.generateTotpCode(access.adminTotpSecret));
  await pool.end();
  process.exit(0);
}
const existing = await pool.query('SELECT id,email FROM app.accounts WHERE email = ANY($1::text[])',[access.accounts.map(item=>item.email)]);
if (existing.rows.some(row=>!access.accounts.some(item=>item.id===row.id && item.email===row.email))) throw new Error('An existing account owns a demo email; no account was overwritten.');
if (existing.rowCount && existing.rowCount !== 4) throw new Error('Partial demo data requires inspection; no account was overwritten.');
if (!existing.rowCount) {
  const ids = Object.fromEntries(['year','level','grade','shift','section','guardian','student'].map(key=>[key,randomUUID()]));
  const today=clock.todaySchoolDay('America/Lima'),year=today.slice(0,4),end=year+'-12-31';
  const admin=access.accounts.find(item=>item.role==='ADMIN')!,teacher=access.accounts.find(item=>item.role==='TEACHER')!,guard=access.accounts.find(item=>item.role==='GUARDIAN')!,control=access.accounts.find(item=>item.role==='CONTROL_STAFF')!;
  const hash=service.hashPassword(access.password);
  const client=await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(`INSERT INTO app.schools(id,name,timezone) VALUES($1,'Demo local · datos sintéticos','America/Lima')`,[access.schoolId]);
    for(const account of access.accounts){
      await client.query(`INSERT INTO app.accounts(id,auth_subject,email,given_names,family_names,password_hash) VALUES($1,$2,$2,$3,'Prueba local',$4)`,[account.id,account.email,account.label,hash]);
      await client.query(`INSERT INTO app.account_roles(account_id,school_id,role,valid_from,valid_to) VALUES($1,$2,$3,$4,$5)`,[account.id,access.schoolId,account.role,today,end]);
    }
    await client.query(`INSERT INTO app.academic_years(id,school_id,name,start_date,end_date,status) VALUES($1,$2,$3,$4,$5,'OPEN')`,[ids.year,access.schoolId,year,year+'-01-01',end]);
    await client.query(`INSERT INTO app.levels(id,school_id,code,name) VALUES($1,$2,'PRIMARY','Primaria')`,[ids.level,access.schoolId]);
    await client.query(`INSERT INTO app.grades(id,school_id,level_id,code,name) VALUES($1,$2,$3,'4','4.°')`,[ids.grade,access.schoolId,ids.level]);
    await client.query(`INSERT INTO app.shifts(id,school_id,level_id,code,name) VALUES($1,$2,$3,'AM','Mañana')`,[ids.shift,access.schoolId,ids.level]);
    await client.query(`INSERT INTO app.sections(id,school_id,academic_year_id,grade_id,shift_id,name) VALUES($1,$2,$3,$4,$5,'B')`,[ids.section,access.schoolId,ids.year,ids.grade,ids.shift]);
    await client.query(`INSERT INTO app.section_staff_assignments(school_id,section_id,account_id,role_type,valid_from,valid_to,assigned_by) VALUES($1,$2,$3,'TUTOR',$4,$5,$6)`,[access.schoolId,ids.section,teacher.id,today,end,admin.id]);
    for(const permission of ['class.start','class.request_correction','report.export']) await client.query(`INSERT INTO app.scope_grants(account_id,permission,scope_type,scope_id,valid_from,valid_to,granted_by,reason) VALUES($1,$2,'SECTION',$3,$4,$5,$6,'Isolated local demo requested by owner')`,[teacher.id,permission,ids.section,today,end,admin.id]);
    await client.query(`INSERT INTO app.scope_grants(account_id,permission,scope_type,scope_id,valid_from,valid_to,granted_by,reason) VALUES($1,'gate.scan','SHIFT',$2,$3,$4,$5,'Isolated local gate demo requested by owner')`,[control.id,ids.shift,today,end,admin.id]);
    await client.query(`INSERT INTO app.students(id,school_id,code,given_names,family_names) VALUES($1,$2,'DEMO-001','Estudiante','Demo sintético')`,[ids.student,access.schoolId]);
    await client.query(`INSERT INTO app.guardians(id,school_id,account_id,given_names,family_names) VALUES($1,$2,$3,'Apoderado','Demo sintético')`,[ids.guardian,access.schoolId,guard.id]);
    await client.query(`INSERT INTO app.guardian_student_links(school_id,guardian_id,student_id,valid_from,valid_to) VALUES($1,$2,$3,$4,$5)`,[access.schoolId,ids.guardian,ids.student,today,end]);
    await client.query(`INSERT INTO app.enrollments(school_id,academic_year_id,student_id,section_id,valid_from,valid_to) VALUES($1,$2,$3,$4,$5,$6)`,[access.schoolId,ids.year,ids.student,ids.section,today,end]);
    await client.query(`INSERT INTO app.audit_events(school_id,action,object_type,object_id,reason,details) VALUES($1::uuid,'LOCAL_ROLE_DEMOS_CREATED','school',$1::text,'Owner requested local demos for all roles','{"synthetic":true}')`,[access.schoolId]);
    await client.query('COMMIT');
  } catch(error) { await client.query('ROLLBACK'); throw error; }
  finally { client.release(); }
}
if (!access.adminTotpSecret) {
  const admin=access.accounts.find(item=>item.role==='ADMIN')!;
  const login=await service.login({email:admin.email,password:access.password});
  const setup=await service.setupMfa(login.sessionToken);
  access.adminTotpSecret=new URL(setup.provisioningUri).searchParams.get('secret')!;
  await service.verifyMfa(login.sessionToken,{code:await service.generateTotpCodeForEnrollment(setup.enrollmentId)});
  await writeFile(file,JSON.stringify(access,null,2),{mode:0o600});
}
console.log(JSON.stringify({accounts:access.accounts.map(({role,email})=>({role,email})),password:access.password,schoolId:access.schoolId,adminMfa:'npm run demo:code',privateFile:'scratch/local-demo-access.json'}));
await pool.end();
