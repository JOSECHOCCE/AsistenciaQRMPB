import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { inflateRawSync, inflateSync } from 'node:zlib';
import { getAppPool } from '../../src/server/db/pool.js';
import { AuthService } from '../../src/server/auth/auth_service.js';
import { FamilyService } from '../../src/server/families/family_service.js';
import { runFamilyIdempotent } from '../../src/server/families/family_transactions.js';
import { WorkspaceService } from '../../src/server/workspace/workspace_service.js';
import { ControlledTestClock } from '../../src/server/utils/clock.js';
import { parseSpreadsheet } from '../../src/server/students/spreadsheet_parser.js';
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from '../../src/server/contracts/errors.js';

const pool = getAppPool();
const secret = 'test-secret-st10-dec23-0123456789abcdef';

describe('ST-10 & DEC-23 hybrid guardian onboarding real PostgreSQL integration', () => {
  const schoolId = randomUUID();
  const otherSchoolId = randomUUID();
  const adminId = randomUUID();
  const teacherId = randomUUID();
  const foreignUserId = randomUUID();
  const tag = schoolId.slice(0, 8);

  const clock = new ControlledTestClock('2026-03-02T14:00:00Z');
  const authService = new AuthService(pool, clock, secret);
  const familyService = new FamilyService(pool, clock, authService, secret);
  const workspaceService = new WorkspaceService(pool, clock);

  let section1Id: string;
  let section2Id: string;
  let stu1Id: string;
  let stu2Id: string;
  let stu3Id: string;
  let stu4Id: string;
  let foreignStudentId: string;

  beforeAll(async () => {
    if (!['localhost', '127.0.0.1', '::1'].includes(pool.options.host || 'localhost')) {
      throw new Error('Requires local PostgreSQL');
    }

    await pool.query(
      `INSERT INTO app.schools (id, name, timezone, status)
       VALUES ($1, 'I.E.P. María Parado ST10', 'America/Lima', 'ACTIVE'),
              ($2, 'Colegio Externo ST10', 'America/Lima', 'ACTIVE')`,
      [schoolId, otherSchoolId]
    );

    const yearId = (
      await pool.query(
        `INSERT INTO app.academic_years (school_id, name, start_date, end_date, status)
         VALUES ($1, '2026', '2026-01-01', '2026-12-31', 'OPEN') RETURNING id`,
        [schoolId]
      )
    ).rows[0].id;

    const levelId = (
      await pool.query(`INSERT INTO app.levels (school_id, code, name) VALUES ($1, 'PRIM', 'Primaria') RETURNING id`, [
        schoolId,
      ])
    ).rows[0].id;
    const grade1Id = (
      await pool.query(
        `INSERT INTO app.grades (school_id, level_id, code, name) VALUES ($1, $2, '1G', '1.° Grado') RETURNING id`,
        [schoolId, levelId]
      )
    ).rows[0].id;
    const grade3Id = (
      await pool.query(
        `INSERT INTO app.grades (school_id, level_id, code, name) VALUES ($1, $2, '3G', '3.° Grado') RETURNING id`,
        [schoolId, levelId]
      )
    ).rows[0].id;
    const shiftId = (
      await pool.query(
        `INSERT INTO app.shifts (school_id, level_id, code, name) VALUES ($1, $2, 'MAN', 'Mañana') RETURNING id`,
        [schoolId, levelId]
      )
    ).rows[0].id;

    section1Id = (
      await pool.query(
        `INSERT INTO app.sections (school_id, academic_year_id, grade_id, shift_id, name)
         VALUES ($1, $2, $3, $4, 'A') RETURNING id`,
        [schoolId, yearId, grade1Id, shiftId]
      )
    ).rows[0].id;
    section2Id = (
      await pool.query(
        `INSERT INTO app.sections (school_id, academic_year_id, grade_id, shift_id, name)
         VALUES ($1, $2, $3, $4, 'B') RETURNING id`,
        [schoolId, yearId, grade3Id, shiftId]
      )
    ).rows[0].id;

    for (const [id, email, given, fam] of [
      [adminId, `admin-${tag}@st10.test`, 'Elena', 'Mendoza'],
      [teacherId, `teacher-${tag}@st10.test`, 'Rosa', 'Morales'],
      [foreignUserId, `foreign-${tag}@st10.test`, 'Luis', 'Externo'],
    ]) {
      await pool.query(
        `INSERT INTO app.accounts (id, auth_provider, auth_subject, email, given_names, family_names, active, version, password_hash)
         VALUES ($1, 'LOCAL', $2, $2, $3, $4, TRUE, 1, $5)`,
        [id, email, given, fam, authService.hashPassword('ClaveInicialSegura2026!')]
      );
    }

    await pool.query(
      `INSERT INTO app.account_roles (account_id, school_id, role, valid_from)
       VALUES ($1, $2, 'ADMIN', '2026-01-01'),
              ($3, $2, 'TEACHER', '2026-01-01'),
              ($4, $5, 'ADMIN', '2026-01-01')`,
      [adminId, schoolId, teacherId, foreignUserId, otherSchoolId]
    );

    // Estudiantes con rótulos institucionales sintéticos (cero nombres reales de menores)
    stu1Id = (
      await pool.query(
        `INSERT INTO app.students (school_id, code, given_names, family_names, document_type, document_number, status)
         VALUES ($1, 'EST-2026-0101', 'Estudiante', '0101', 'DNI', '70000101', 'ACTIVE') RETURNING id`,
        [schoolId]
      )
    ).rows[0].id;
    stu2Id = (
      await pool.query(
        `INSERT INTO app.students (school_id, code, given_names, family_names, document_type, document_number, status)
         VALUES ($1, 'EST-2026-0301', 'Estudiante', '0301', 'DNI', '70000301', 'ACTIVE') RETURNING id`,
        [schoolId]
      )
    ).rows[0].id;
    stu3Id = (
      await pool.query(
        `INSERT INTO app.students (school_id, code, given_names, family_names, document_type, document_number, status)
         VALUES ($1, 'EST-2026-0202', 'Estudiante', '0202', 'DNI', '70000202', 'ACTIVE') RETURNING id`,
        [schoolId]
      )
    ).rows[0].id;
    stu4Id = (
      await pool.query(
        `INSERT INTO app.students (school_id, code, given_names, family_names, document_type, document_number, status)
         VALUES ($1, 'EST-2026-0404', 'Estudiante', '0404', 'DNI', '70000404', 'ACTIVE') RETURNING id`,
        [schoolId]
      )
    ).rows[0].id;
    foreignStudentId = (
      await pool.query(
        `INSERT INTO app.students (school_id, code, given_names, family_names, status)
         VALUES ($1, 'EST-EXT-001', 'Estudiante', 'Ext01', 'ACTIVE') RETURNING id`,
        [otherSchoolId]
      )
    ).rows[0].id;

    await pool.query(
      `INSERT INTO app.enrollments (school_id, academic_year_id, student_id, section_id, valid_from, status)
       VALUES ($1, $2, $3, $4, '2026-03-01', 'ACTIVE'),
              ($1, $2, $5, $6, '2026-03-01', 'ACTIVE'),
              ($1, $2, $7, $4, '2026-03-01', 'ACTIVE'),
              ($1, $2, $8, $6, '2026-03-01', 'ACTIVE')`,
      [schoolId, yearId, stu1Id, section1Id, stu2Id, section2Id, stu3Id, stu4Id]
    );
  });

  afterAll(async () => {
    await pool.query('DELETE FROM app.idempotency_records WHERE actor_id = $1', [adminId]);
    await pool.query('DELETE FROM app.family_flyer_batches WHERE school_id IN ($1, $2)', [schoolId, otherSchoolId]);
    await pool.query(`DELETE FROM app.family_activation_codes WHERE school_id IN ($1, $2)`, [schoolId, otherSchoolId]);
    await pool.query(`DELETE FROM app.guardian_contact_verifications WHERE school_id IN ($1, $2)`, [schoolId, otherSchoolId]);
    await pool.query(`DELETE FROM app.guardian_student_links WHERE school_id IN ($1, $2)`, [schoolId, otherSchoolId]);
    await pool.query(`DELETE FROM app.guardians WHERE school_id IN ($1, $2)`, [schoolId, otherSchoolId]);
    await pool.query(`DELETE FROM app.enrollments WHERE school_id IN ($1, $2)`, [schoolId, otherSchoolId]);
    await pool.query(`DELETE FROM app.students WHERE school_id IN ($1, $2)`, [schoolId, otherSchoolId]);
    await pool.query(`DELETE FROM app.sections WHERE school_id IN ($1, $2)`, [schoolId, otherSchoolId]);
    await pool.query(`DELETE FROM app.shifts WHERE school_id IN ($1, $2)`, [schoolId, otherSchoolId]);
    await pool.query(`DELETE FROM app.grades WHERE school_id IN ($1, $2)`, [schoolId, otherSchoolId]);
    await pool.query(`DELETE FROM app.levels WHERE school_id IN ($1, $2)`, [schoolId, otherSchoolId]);
    await pool.query(`DELETE FROM app.academic_years WHERE school_id IN ($1, $2)`, [schoolId, otherSchoolId]);
    await pool.query(`DELETE FROM app.account_roles WHERE school_id IN ($1, $2)`, [schoolId, otherSchoolId]);
    await pool.query(`UPDATE app.schools SET status = 'INACTIVE' WHERE id IN ($1, $2)`, [schoolId, otherSchoolId]);
    await pool.query(`DELETE FROM app.accounts WHERE email LIKE $1`, [`%-${tag}@st10.test`]);
  });

  function extractCodesFromPdf(pdfBuffer: Buffer): string[] {
    return pdfBuffer.toString('latin1').split('\nendobj\n').flatMap(object => {
      const stream = /\/Length (\d+) \/Filter \/FlateDecode >>\nstream\n/.exec(object);
      if (!stream) return [];
      const offset = stream.index + stream[0].length;
      const text = inflateSync(Buffer.from(object.slice(offset, offset + Number(stream[1])), 'latin1')).toString('latin1');
      return Array.from(text.matchAll(/\((MPB-[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{2})\)/g), match => match[1]);
    });
  }

  it('denies non-admin access to ST-10 family directory and flyer issuance', async () => {
    await expect(familyService.getFamilyDirectory(teacherId, schoolId, true)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(
      familyService.issueFamilyFlyers(teacherId, schoolId, { mode: 'PENDING_ONLY' }, 'http://localhost:3000')
    ).rejects.toBeInstanceOf(ForbiddenError);
  });

  it('generates scannable PDF flyers, masks codes in directory, redeems siblings under one account, and blocks passwordless takeover', async () => {
    // Emitir lote sección A (stu1Id + stu3Id)
    const batch1 = await familyService.issueFamilyFlyers(
      adminId,
      schoolId,
      { sectionId: section1Id, mode: 'PENDING_ONLY' },
      'https://asistencia.colegiompb.edu.pe'
    );
    expect(batch1.generatedCount).toBe(2);
    expect(batch1.pdfBuffer.subarray(0, 8).toString('latin1')).toContain('%PDF-1.4');
    expect(batch1.pdfBuffer.toString('latin1').match(/\/Type \/Page\b/g)).toHaveLength(2);

    const codesSec1 = extractCodesFromPdf(batch1.pdfBuffer);
    expect(codesSec1).toHaveLength(2);

    // Reemitir volante individual de stu1Id: invalida el código anterior de stu1Id
    const reissuedStu1 = await familyService.issueFamilyFlyers(
      adminId,
      schoolId,
      { studentId: stu1Id, mode: 'ALL_STUDENTS' },
      'https://asistencia.colegiompb.edu.pe'
    );
    const freshCodeStu1 = extractCodesFromPdf(reissuedStu1.pdfBuffer)[0];
    expect(freshCodeStu1).toBeDefined();

    // El código anterior de stu1Id quedó revocado
    const oldCodeStu1 = codesSec1[0];
    await expect(
      familyService.redeemFamilyCode({
        code: oldCodeStu1,
        givenNames: 'Carmen',
        familyNames: 'Rojas Quispe',
        relationship: 'Madre',
        phone: '987412309',
        email: `madre-${tag}@st10.test`,
        password: 'ClaveMadreSegura2026!',
      })
    ).rejects.toBeInstanceOf(ValidationError);

    // Directorio administrativo jamás expone el código crudo ni su hash
    const dirBefore = await familyService.getFamilyDirectory(adminId, schoolId, true);
    expect(JSON.stringify(dirBefore)).not.toContain(freshCodeStu1);
    const stu1Dir = dirBefore.students.find((s) => s.id === stu1Id)!;
    expect(stu1Dir.codeHint).toMatch(/^MPB-••••-[A-Z2-9]{2}$/);

    // Madre canjea volante vigente del primer hermano (stu1Id)
    const motherEmail = `madre-${tag}@st10.test`;
    const redeemed1 = await familyService.redeemFamilyCode({
      code: freshCodeStu1,
      givenNames: 'Carmen',
      familyNames: 'Rojas Quispe',
      relationship: 'Madre',
      phone: '987412309',
      email: motherEmail,
      password: 'ClaveMadreSegura2026!',
    });
    expect(redeemed1.status).toBe('OK');

    // Reuso del mismo volante ya consumido -> 409 ConflictError
    await expect(
      familyService.redeemFamilyCode({
        code: freshCodeStu1,
        givenNames: 'Otra',
        familyNames: 'Persona',
        relationship: 'Padre',
        phone: '999888777',
        email: `otro-${tag}@st10.test`,
        password: 'OtraClaveSegura2026!',
      })
    ).rejects.toBeInstanceOf(ConflictError);

    // Emitir volante para el segundo hermano en otra sección (stu2Id)
    const flyerStu2 = await familyService.issueFamilyFlyers(
      adminId,
      schoolId,
      { studentId: stu2Id, mode: 'ALL_STUDENTS' },
      'https://asistencia.colegiompb.edu.pe'
    );
    const codeStu2 = extractCodesFromPdf(flyerStu2.pdfBuffer)[0];

    // Intento de tercero de vincular stu2Id al correo de la madre con contraseña INCORRECTA -> bloqueado y sin consumir volante
    await expect(
      familyService.redeemFamilyCode({
        code: codeStu2,
        givenNames: 'Intruso',
        familyNames: 'Falso',
        relationship: 'Padre',
        phone: '911222333',
        email: motherEmail,
        password: 'PasswordIncorrecta999!',
      })
    ).rejects.toBeInstanceOf(ConflictError);

    // Intento con correo perteneciente a otro colegio -> bloqueado
    await expect(
      familyService.redeemFamilyCode({
        code: codeStu2,
        givenNames: 'Luis',
        familyNames: 'Externo',
        relationship: 'Padre',
        phone: '911222333',
        email: `foreign-${tag}@st10.test`,
        password: 'ClaveInicialSegura2026!',
      })
    ).rejects.toBeInstanceOf(ConflictError);

    // La madre real escanea el volante de su segundo hijo (stu2Id) con su mismo correo y su contraseña válida -> agrupa ambos hermanos
    const redeemed2 = await familyService.redeemFamilyCode({
      code: codeStu2,
      givenNames: 'Carmen',
      familyNames: 'Rojas Quispe',
      relationship: 'Madre',
      phone: '987412309',
      email: motherEmail,
      password: 'ClaveMadreSegura2026!',
    });
    expect(redeemed2.status).toBe('OK');

    const dirAfter = await familyService.getFamilyDirectory(adminId, schoolId, true);
    const motherGuardian = dirAfter.guardians.find((g) => g.email === motherEmail)!;
    expect(motherGuardian).toBeDefined();
    expect(motherGuardian.portalActive).toBe(true);
    expect(motherGuardian.phone).toBe('+51 987 412 309');

    const motherLinks = dirAfter.links.filter((l) => l.guardianId === motherGuardian.id);
    expect(motherLinks.map((l) => l.studentId).sort()).toEqual([stu1Id, stu2Id].sort());

    // Verificar que en WorkspaceService la madre ve exactamente a sus 2 hijos vinculados como contextos STUDENT
    const motherAccId = (await pool.query(`SELECT id FROM app.accounts WHERE email = $1`, [motherEmail])).rows[0].id;
    const ws = await workspaceService.getWorkspace({
      accountId: motherAccId,
      roles: ['GUARDIAN'],
      mfaRequired: false,
      mfaVerified: false,
      expiresAt: '2099-01-01T00:00:00Z',
    });
    const schoolWs = ws.schools.find((s) => s.id === schoolId)!;
    const studentContexts = schoolWs.contexts.filter((c) => c.kind === 'STUDENT');
    expect(studentContexts.map((c) => c.id).sort()).toEqual([stu1Id, stu2Id].sort());
  });

  it('imports CSV with automatic sibling grouping, rejects surname-only/unknown/formula rows, and prevents preloaded multi-sibling hijack', async () => {
    // 1. Bloqueo de inyección de fórmulas CSV
    const formulaCsv = Buffer.from(
      'codigo_estudiante,nombres_apoderado,apellidos_apoderado,celular\nEST-2026-0202,=CMD(),Paredes,976503842',
      'utf-8'
    ).toString('base64');
    await expect(
      familyService.previewGuardianImport(adminId, schoolId, { fileName: 'malicioso.csv', fileBase64: formulaCsv })
    ).rejects.toBeInstanceOf(ValidationError);

    // 2. Vista previa y commit de CSV híbrido (2 hermanos agrupados + 1 código inexistente + 1 fila sin código)
    const preloadedEmail = `precargado-${tag}@st10.test`;
    const csvContent = [
      'codigo_estudiante,nombres_apoderado,apellidos_apoderado,parentesco,celular,correo,dni_apoderado',
      `EST-2026-0202,Héctor,Vargas Soto,Padre,994820115,${preloadedEmail},41009988`,
      `EST-2026-0404,Héctor,Vargas Soto,Padre,994820115,${preloadedEmail},41009988`,
      `EST-NO-EXISTE,Lucía,Paredes,Madre,976503842,lucia-${tag}@st10.test,42001122`,
      `,Jorge,Condori,Padre,965219770,jorge-${tag}@st10.test,43001122`,
    ].join('\n');
    const fileBase64 = Buffer.from(csvContent, 'utf-8').toString('base64');

    const preview = await familyService.previewGuardianImport(adminId, schoolId, {
      fileName: 'padron-familias.csv',
      fileBase64,
    });
    expect(preview.summary).toEqual({
      totalRows: 4,
      validLinks: 2,
      groupedGuardians: 1,
      siblingsDetected: 1,
      rejectedRows: 2,
    });
    expect(preview.rows.filter((r) => r.status === 'SIBLING_GROUP')).toHaveLength(2);

    // Confirmar importación
    const committed = await familyService.commitGuardianImport(adminId, schoolId, {
      fileName: 'padron-familias.csv',
      fileBase64,
    });
    expect(committed.importedLinks).toBe(2);
    expect(committed.createdGuardians).toBe(1);
    expect(committed.rejectedRows).toBe(2);

    // Protección anti-secuestro de fichas precargadas multi-hermano:
    // Si alguien canjea ÚNICAMENTE el volante de stu3Id usando preloadedEmail (que aún no tenía app.accounts),
    // SOLO obtiene acceso a stu3Id y NUNCA hereda stu4Id sin presentar el volante de stu4Id.
    const flyerStu3 = await familyService.issueFamilyFlyers(
      adminId,
      schoolId,
      { studentId: stu3Id, mode: 'ALL_STUDENTS' },
      'http://localhost:3000'
    );
    const codeStu3 = extractCodesFromPdf(flyerStu3.pdfBuffer)[0];

    await familyService.redeemFamilyCode({
      code: codeStu3,
      givenNames: 'Héctor',
      familyNames: 'Vargas Soto',
      relationship: 'Padre',
      phone: '994820115',
      email: preloadedEmail,
      password: 'ClavePadreSegura2026!',
    });

    const accPre = (await pool.query(`SELECT id FROM app.accounts WHERE email = $1`, [preloadedEmail])).rows[0].id;
    const wsPre = await workspaceService.getWorkspace({
      accountId: accPre,
      roles: ['GUARDIAN'],
      mfaRequired: false,
      mfaVerified: false,
      expiresAt: '2099-01-01T00:00:00Z',
    });
    const ctxIds = wsPre.schools.find((s) => s.id === schoolId)!.contexts.map((c) => c.id);
    expect(ctxIds).toEqual([stu3Id]);
    expect(ctxIds).not.toContain(stu4Id);
  });

  it('accepts +51 mobile numbers without relaxing the roster parser guard', async () => {
    const file = 'codigo_estudiante,nombres_apoderado,apellidos_apoderado,celular\nEST-2026-0101,Ana,Prueba,+51 912 345 678';
    expect(() => parseSpreadsheet('padron.csv', file)).toThrow(ValidationError);
    const preview = await familyService.previewGuardianImport(adminId, schoolId, {
      fileName: 'familias.csv',
      fileBase64: Buffer.from(file).toString('base64'),
    });
    expect(preview.summary.validLinks).toBe(1);
    expect(preview.rows[0].phone).toMatch(/^\+51/);
  });

  it('groups siblings by a shared phone even when only one row contains an email', async () => {
    const file = [
      'codigo_estudiante,nombres_apoderado,apellidos_apoderado,celular,correo',
      'EST-2026-0101,Inés,Prueba,913456789,',
      `EST-2026-0301,Inés,Prueba,913456789,ines-${tag}@st10.test`,
    ].join('\n');
    const input = { fileName: 'familias.csv', fileBase64: Buffer.from(file).toString('base64') };
    const preview = await familyService.previewGuardianImport(adminId, schoolId, input);
    expect(preview.summary).toMatchObject({ validLinks: 2, groupedGuardians: 1, siblingsDetected: 1 });
    expect(preview.rows.map((row) => row.status)).toEqual(['SIBLING_GROUP', 'SIBLING_GROUP']);

    const correlationId = randomUUID();
    const result = await familyService.commitGuardianImport(adminId, schoolId, input, correlationId);
    expect(result).toMatchObject({ importedLinks: 2, createdGuardians: 1 });
    const { rows } = await pool.query(
      `SELECT action, object_id FROM app.audit_events WHERE school_id = $1 AND correlation_id = $2`,
      [schoolId, correlationId]
    );
    const linkEvents = rows.filter((row) => row.action === 'GUARDIAN_LINK_CREATED');
    expect(new Set(linkEvents.map((row) => row.object_id)).size).toBe(2);
    expect(rows.filter((row) => row.action === 'GUARDIAN_CREATED')).toHaveLength(1);
  });

  it('registers manual links blocking foreign students and enforces expectedVersion on audited revocation', async () => {
    await expect(
      familyService.registerManualGuardianWithLinks(adminId, schoolId, {
        givenNames: 'Jorge',
        familyNames: 'Condori Ramos',
        relationship: 'Apoderado legal',
        phone: '+51 965 219 770',
        isPrimaryContact: true,
        studentIds: [foreignStudentId],
      })
    ).rejects.toBeInstanceOf(NotFoundError);

    const created = await familyService.registerManualGuardianWithLinks(adminId, schoolId, {
      givenNames: 'Jorge',
      familyNames: 'Condori Ramos',
      relationship: 'Apoderado legal',
      phone: '965219770',
      email: '',
      isPrimaryContact: true,
      studentIds: [stu4Id],
    });
    expect(created.linkedCount).toBe(1);
    const linkId = created.linkIds[0];

    // Conflicto de versión obsoleta
    await expect(
      familyService.revokeGuardianLink(adminId, schoolId, linkId, {
        expectedVersion: 99,
        reason: 'Cambio de apoderado acreditado en dirección',
      })
    ).rejects.toBeInstanceOf(ConflictError);

    const revoked = await familyService.revokeGuardianLink(adminId, schoolId, linkId, {
      expectedVersion: 1,
      reason: 'Cambio de apoderado acreditado en dirección',
    });
    expect(revoked.status).toBe('REVOKED');
  });

  it('commits and replays a family mutation together with its idempotency record', async () => {
    const correlationId = randomUUID();
    const context = {
      actorId: adminId,
      schoolId,
      operationName: 'families.createManualLinks',
      idempotencyKey: randomUUID(),
      requestHash: 'a'.repeat(64),
      httpStatus: 201,
    };
    const body = {
      givenNames: 'Josefa', familyNames: 'Prueba', relationship: 'Madre', phone: '914567890',
      email: `atomic-${tag}@st10.test`, isPrimaryContact: false, studentIds: [stu4Id],
    };
    let attempts = 0;
    const register = async (client: Parameters<Parameters<typeof runFamilyIdempotent>[2]>[0]) => {
      attempts += 1;
      return familyService.registerManualGuardianWithLinks(adminId, schoolId, body, correlationId, client);
    };
    await expect(runFamilyIdempotent(pool, context, async (client) => {
      await register(client);
      throw new Error('Simulated failure before recording the result');
    })).rejects.toThrow('Simulated failure');
    expect((await pool.query('SELECT id FROM app.guardians WHERE school_id = $1 AND email = $2', [schoolId, body.email])).rowCount).toBe(0);
    expect((await pool.query('SELECT id FROM app.audit_events WHERE correlation_id = $1', [correlationId])).rowCount).toBe(0);
    expect((await pool.query('SELECT 1 FROM app.idempotency_records WHERE idempotency_key = $1', [context.idempotencyKey])).rowCount).toBe(0);

    const [first, replay] = await Promise.all([
      runFamilyIdempotent(pool, context, register),
      runFamilyIdempotent(pool, context, register),
    ]);
    expect(first).toEqual(replay);
    expect(attempts).toBe(2);
    await expect(runFamilyIdempotent(pool, { ...context, requestHash: 'b'.repeat(64) }, register))
      .rejects.toMatchObject({ code: 'IDEMPOTENCY_CONFLICT' });
    expect(attempts).toBe(2);
  });

  it('edits verified contact details and transfers the selected student’s primary contact', async () => {
    const firstGuardian = await familyService.registerManualGuardianWithLinks(adminId, schoolId, {
      givenNames: 'Contacto', familyNames: 'Primero', relationship: 'Madre',
      phone: '915123456', email: `first-${tag}@st10.test`, isPrimaryContact: true, studentIds: [stu3Id],
    });
    const secondGuardian = await familyService.registerManualGuardianWithLinks(adminId, schoolId, {
      givenNames: 'Contacto', familyNames: 'Segundo', relationship: 'Padre',
      phone: '916123456', email: `second-${tag}@st10.test`, isPrimaryContact: false, studentIds: [stu3Id, stu4Id],
    });
    const correlationId = randomUUID();
    const edit = {
      expectedVersion: 1,
      phone: '917123456',
      email: `verified-${tag}@st10.test`,
      verified: true as const,
      reason: 'Contacto verificado por administración',
      link: { id: secondGuardian.linkIds[0], expectedVersion: 1, isPrimaryContact: true },
    };
    await expect(familyService.editGuardianContact(foreignUserId, otherSchoolId, secondGuardian.guardianId, edit))
      .rejects.toBeInstanceOf(NotFoundError);
    await expect(familyService.editGuardianContact(adminId, schoolId, secondGuardian.guardianId, {
      ...edit, link: { ...edit.link, id: firstGuardian.linkIds[0] },
    })).rejects.toBeInstanceOf(NotFoundError);
    expect(await familyService.editGuardianContact(adminId, schoolId, secondGuardian.guardianId, edit, correlationId))
      .toMatchObject({ status: 'OK' });
    const directory = await familyService.getFamilyDirectory(adminId, schoolId, true);
    expect(directory.guardians.find((g) => g.id === secondGuardian.guardianId))
      .toMatchObject({ phone: '+51 917 123 456', email: edit.email });
    expect(directory.links.find((link) => link.id === firstGuardian.linkIds[0])?.isPrimaryContact).toBe(false);
    expect(directory.links.find((link) => link.id === secondGuardian.linkIds[0])?.isPrimaryContact).toBe(true);
    expect(directory.links.find((link) => link.id === secondGuardian.linkIds[1])?.isPrimaryContact).toBe(false);
    const audit = await pool.query('SELECT action, object_id FROM app.audit_events WHERE correlation_id = $1', [correlationId]);
    expect(audit.rows.filter((event) => event.action === 'FAMILY_CONTACT_VERIFIED')).toHaveLength(2);
    expect(audit.rows.filter((event) => event.action === 'GUARDIAN_LINK_UPDATED')).toHaveLength(2);
    await expect(familyService.editGuardianContact(adminId, schoolId, secondGuardian.guardianId, edit))
      .rejects.toBeInstanceOf(ConflictError);
  });

  it('revokes only the selected pending activation code and records its audit event', async () => {
    const flyer = await familyService.issueFamilyFlyers(adminId, schoolId, { studentId: stu4Id, mode: 'ALL_STUDENTS' }, 'http://localhost:3000');
    const before = await familyService.getFamilyDirectory(adminId, schoolId, true);
    const codeId = before.students.find((s) => s.id === stu4Id)?.pendingCodeId;
    expect(codeId).toBeTruthy();
    const input = { reason: 'El volante fue extraviado' };
    await expect(familyService.revokeFamilyCode(foreignUserId, otherSchoolId, codeId!, input)).rejects.toBeInstanceOf(NotFoundError);
    const correlationId = randomUUID();
    await expect(familyService.revokeFamilyCode(adminId, schoolId, codeId!, input, correlationId))
      .resolves.toMatchObject({ status: 'OK', resourceId: codeId });
    const after = await familyService.getFamilyDirectory(adminId, schoolId, true);
    expect(after.students.find((s) => s.id === stu4Id)?.pendingCodeId).toBeNull();
    expect(after.links).toEqual(before.links);
    const audit = await pool.query('SELECT action, object_id FROM app.audit_events WHERE correlation_id = $1', [correlationId]);
    expect(audit.rows).toEqual([{ action: 'FAMILY_CODE_REVOKED', object_id: codeId }]);
    await expect(familyService.redeemFamilyCode({
      code: extractCodesFromPdf(flyer.pdfBuffer)[0], givenNames: 'Contacto', familyNames: 'Sintético',
      relationship: 'Madre', phone: '918123456', email: `revoked-${tag}@st10.test`, password: 'ClaveSintetica2026!',
    })).rejects.toBeInstanceOf(ValidationError);
    await expect(familyService.revokeFamilyCode(adminId, schoolId, codeId!, input)).rejects.toBeInstanceOf(ConflictError);
  });

  it('inspects and maps custom spreadsheet headers and rejects a commit with a different preview', async () => {
    const file = {
      fileName: 'familias.csv',
      fileBase64: Buffer.from(
        `Matrícula,Responsable,Apellidos del responsable,Móvil,Contacto alternativo,Correo\nEST-2026-0101,Prueba,Muestra,919123456,920123456,versioned-${tag}@st10.test`
      ).toString('base64'),
    };
    const inspected = await familyService.inspectGuardianImport(adminId, schoolId, file);
    expect(inspected.headers).toEqual(['Matrícula', 'Responsable', 'Apellidos del responsable', 'Móvil', 'Contacto alternativo', 'Correo']);
    const mapped = {
      ...file,
      columnMapping: {
        studentCode: 'Matrícula', guardianGivenNames: 'Responsable',
        guardianFamilyNames: 'Apellidos del responsable', guardianPhone: 'Móvil',
      },
    };
    const preview = await familyService.previewGuardianImport(adminId, schoolId, mapped);
    expect(preview.rows[0]).toMatchObject({ studentId: stu1Id, phone: '+51 919 123 456', status: 'READY' });
    await expect(familyService.commitGuardianImport(adminId, schoolId, {
      ...mapped, columnMapping: { ...mapped.columnMapping, guardianPhone: 'Contacto alternativo' },
    }, undefined, undefined, preview.fingerprint)).rejects.toBeInstanceOf(ConflictError);
    await expect(familyService.commitGuardianImport(adminId, schoolId, mapped, undefined, undefined, preview.fingerprint))
      .resolves.toMatchObject({ importedLinks: 1, createdGuardians: 1 });

    const reviewed = await familyService.previewGuardianImport(adminId, schoolId, mapped);
    const directory = await familyService.getFamilyDirectory(adminId, schoolId, true);
    const updated = directory.guardians.find((guardian) => guardian.email === `versioned-${tag}@st10.test`)!;
    await familyService.editGuardianContact(adminId, schoolId, updated.id, {
      expectedVersion: updated.version, phone: '921234567', verified: true, reason: 'Nuevo celular confirmado',
    });
    await expect(familyService.commitGuardianImport(adminId, schoolId, mapped, undefined, undefined, reviewed.fingerprint))
      .rejects.toMatchObject({ code: 'IMPORT_PREVIEW_STALE' });
    expect((await familyService.getGuardian(adminId, schoolId, updated.id)).phone).toBe('+51 921 234 567');

    const reviewedLink = await familyService.previewGuardianImport(adminId, schoolId, mapped);
    const link = directory.links.find((candidate) => candidate.guardianId === updated.id)!;
    await familyService.editGuardianContact(adminId, schoolId, updated.id, {
      expectedVersion: updated.version + 1, verified: true, reason: 'Contacto principal actualizado',
      link: { id: link.id, expectedVersion: link.version, isPrimaryContact: false },
    });
    await expect(familyService.commitGuardianImport(adminId, schoolId, mapped, undefined, undefined, reviewedLink.fingerprint))
      .rejects.toMatchObject({ code: 'IMPORT_PREVIEW_STALE' });
  });
  it('reviews the exact grade, rejects a different reviewed selection and issues only the displayed students', async () => {
    const { grade_id: gradeId, academic_year_id: academicYearId } = (await pool.query(
      'SELECT grade_id, academic_year_id FROM app.sections WHERE id = $1', [section1Id]
    )).rows[0];
    const selection = { academicYearId, gradeId, mode: 'ALL_STUDENTS' as const };
    const codeState = async () => (await pool.query(
      'SELECT id, revoked_at FROM app.family_activation_codes WHERE school_id = $1 ORDER BY id', [schoolId]
    )).rows;
    const before = await codeState();
    const preview = await familyService.previewFamilyFlyers(adminId, schoolId, selection);
    expect(preview).toMatchObject({ academicYearId, pageCount: 2 });
    expect(preview.students.map(student => student.studentId)).toEqual([stu1Id, stu3Id]);
    expect(await codeState()).toEqual(before);
    await expect(familyService.issueFamilyFlyers(adminId, schoolId, {
      ...selection, previewFingerprint: '0'.repeat(64),
    }, 'https://asistencia.colegio.test')).rejects.toMatchObject({ code: 'FLYER_PREVIEW_STALE' });
    expect(await codeState()).toEqual(before);

    const issued = await familyService.issueFamilyFlyers(adminId, schoolId, {
      ...selection, previewFingerprint: preview.fingerprint,
    }, 'https://asistencia.colegio.test');
    expect(issued.items.map(item => item.studentId)).toEqual([stu1Id, stu3Id]);
  });

  it('downloads the original batch after a separate issuance and never exposes it to another school', async () => {
    const original = await familyService.issueFamilyFlyers(adminId, schoolId, {
      sectionId: section2Id, mode: 'ALL_STUDENTS',
    }, 'https://asistencia.colegio.test');
    const firstCode = extractCodesFromPdf(original.pdfBuffer)[0];
    expect(firstCode).toBeDefined();
    await familyService.issueFamilyFlyers(adminId, schoolId, {
      studentId: stu2Id, mode: 'ALL_STUDENTS',
    }, 'https://asistencia.colegio.test');

    const download = await familyService.readFamilyFlyerBatch(adminId, schoolId, original.batch.id);
    expect(download.pdfBuffer.equals(original.pdfBuffer)).toBe(true);
    const directory = await familyService.getFamilyDirectory(adminId, schoolId, true);
    expect(directory.flyerBatches).toContainEqual(original.batch);
    expect(JSON.stringify(directory.flyerBatches)).not.toContain(firstCode);
    await expect(familyService.readFamilyFlyerBatch(foreignUserId, otherSchoolId, original.batch.id)).rejects.toBeInstanceOf(NotFoundError);

    const encrypted = (await pool.query('SELECT encrypted_pdf FROM app.family_flyer_batches WHERE id = $1', [original.batch.id])).rows[0].encrypted_pdf as Buffer;
    expect(encrypted.includes(Buffer.from('%PDF-'))).toBe(false);
    expect(encrypted.includes(Buffer.from(firstCode))).toBe(false);
  });

  it('limits a ZIP to the reviewed shift and keeps the original encrypted archive', async () => {
    const { shift_id: shiftId, academic_year_id: academicYearId } = (await pool.query(
      'SELECT shift_id, academic_year_id FROM app.sections WHERE id = $1', [section1Id],
    )).rows[0];
    const selection = { academicYearId, shiftId, mode: 'ALL_STUDENTS' as const, archiveBySection: true };
    const preview = await familyService.previewFamilyFlyers(adminId, schoolId, selection);
    expect(preview.sectionCount).toBe(2);
    expect(preview.scopeLabel).toBe('Mañana');
    await expect(familyService.previewFamilyFlyers(adminId, schoolId, { ...selection, shiftId: randomUUID() }))
      .resolves.toMatchObject({ pageCount: 0, sectionCount: 0 });
    await expect(familyService.issueFamilyFlyers(adminId, schoolId, {
      ...selection, archiveBySection: false, previewFingerprint: preview.fingerprint,
    }, 'https://asistencia.colegio.test')).rejects.toMatchObject({ code: 'FLYER_PREVIEW_STALE' });

    const issued = await familyService.issueFamilyFlyers(adminId, schoolId, {
      ...selection, previewFingerprint: preview.fingerprint,
    }, 'https://asistencia.colegio.test');
    expect(issued.batch.fileName).toMatch(/\.zip$/);
    const files = new Map<string, Buffer>();
    for (let offset = 0; issued.pdfBuffer.readUInt32LE(offset) === 0x04034b50;) {
      const length = issued.pdfBuffer.readUInt32LE(offset + 18);
      const nameLength = issued.pdfBuffer.readUInt16LE(offset + 26);
      const data = offset + 30 + nameLength;
      files.set(issued.pdfBuffer.toString('utf8', offset + 30, data),
        inflateRawSync(issued.pdfBuffer.subarray(data, data + length)));
      offset = data + length;
    }
    expect([...files.keys()]).toEqual([
      'primaria/1-grado/a/volantes-a.pdf', 'primaria/3-grado/b/volantes-b.pdf',
    ]);
    expect([...files.values()].flatMap(extractCodesFromPdf)).toHaveLength(preview.pageCount);
    const latest = await familyService.readFamilyFlyerBatch(adminId, schoolId, issued.batch.id);
    expect(latest.pdfBuffer).toEqual(issued.pdfBuffer);
    const saved = (await pool.query('SELECT encrypted_pdf FROM app.family_flyer_batches WHERE id = $1', [issued.batch.id])).rows[0];
    expect(saved.encrypted_pdf.equals(issued.pdfBuffer)).toBe(false);
    await expect(familyService.readFamilyFlyerBatch(foreignUserId, otherSchoolId, issued.batch.id)).rejects.toBeInstanceOf(NotFoundError);
  });

  describe('annual roster isolation', () => {
    const currentGuardianId = randomUUID();
    const historicalGuardianId = randomUUID();
    let annualYearId: string;
    let annualSectionId: string;
    let annualStudentId: string;

    beforeAll(async () => {
      annualYearId = (await pool.query(`INSERT INTO app.academic_years (school_id, name, start_date, end_date, status)
        VALUES ($1, '2027', '2027-03-01', '2027-12-31', 'OPEN') RETURNING id`, [schoolId])).rows[0].id;
      annualSectionId = (await pool.query(`INSERT INTO app.sections (school_id, academic_year_id, grade_id, shift_id, name)
        SELECT school_id, $2, grade_id, shift_id, 'A' FROM app.sections WHERE id = $1 RETURNING id`, [section1Id, annualYearId])).rows[0].id;
      annualStudentId = (await pool.query(`INSERT INTO app.students (school_id, code, given_names, family_names, status)
        VALUES ($1, 'EST-2027-0501', 'Estudiante', '0501', 'ACTIVE') RETURNING id`, [schoolId])).rows[0].id;
      await pool.query(`INSERT INTO app.enrollments (school_id, academic_year_id, student_id, section_id, valid_from, status)
        VALUES ($1, $2, $3, $4, '2027-03-01', 'ACTIVE'), ($1, $2, $5, $4, '2027-03-01', 'ACTIVE')`,
      [schoolId, annualYearId, annualStudentId, annualSectionId, stu1Id]);
      await pool.query(`INSERT INTO app.guardians (id, school_id, given_names, family_names, phone, status)
        VALUES ($1, $3, 'Apoderado', 'Compartido', '+51 900111222', 'ACTIVE'),
               ($2, $3, 'Apoderado', 'Historico', '+51 900333444', 'ACTIVE')`, [currentGuardianId, historicalGuardianId, schoolId]);
      await pool.query(`INSERT INTO app.guardian_student_links (school_id, guardian_id, student_id, relationship, valid_from, status)
        VALUES ($1, $2, $4, 'Madre', '2026-01-01', 'ACTIVE'), ($1, $2, $5, 'Madre', '2026-01-01', 'ACTIVE'),
               ($1, $3, $5, 'Padre', '2026-01-01', 'ACTIVE')`, [schoolId, currentGuardianId, historicalGuardianId, stu1Id, stu2Id]);
      clock.set('2027-03-02T14:00:00Z');
    });

    afterAll(() => clock.set('2026-03-02T14:00:00Z'));

    it('isolates directory students, sections, links and guardians to the configured annual roster', async () => {
      const directory = await familyService.getFamilyDirectory(adminId, schoolId, true);
      expect(directory.academicYearName).toBe('2027');
      expect(directory.students.map(row => row.id).sort()).toEqual([stu1Id, annualStudentId].sort());
      expect(directory.sections.map(row => row.id)).toEqual([annualSectionId]);
      expect(directory.students.find(row => row.id === stu1Id)?.sectionId).toBe(annualSectionId);
      expect(directory.links.every(row => [stu1Id, annualStudentId].includes(row.studentId))).toBe(true);
      expect(directory.guardians.some(row => row.id === historicalGuardianId)).toBe(false);
      expect(directory.guardians.some(row => row.id === currentGuardianId)).toBe(true);
      expect((await pool.query('SELECT COUNT(*) FROM app.guardian_student_links WHERE guardian_id = $1', [currentGuardianId])).rows[0].count).toBe('2');
    });

    it('prepares the next annual roster before its start without including historical pupils', async () => {
      clock.set('2027-02-15T14:00:00Z');
      try {
        const directory = await familyService.getFamilyDirectory(adminId, schoolId, true);
        expect(directory.students.map(row => row.id).sort()).toEqual([stu1Id, annualStudentId].sort());
      } finally { clock.set('2027-03-02T14:00:00Z'); }
    });

    it('issues only annual flyers and rejects historical student and section selections without modifying codes', async () => {
      const batch = await familyService.issueFamilyFlyers(adminId, schoolId, { mode: 'ALL_STUDENTS' }, 'http://localhost:3000');
      expect(batch.items.map(row => row.studentId).sort()).toEqual([stu1Id, annualStudentId].sort());
      const before = (await pool.query('SELECT id, revoked_at, consumed_at FROM app.family_activation_codes WHERE school_id = $1 ORDER BY id', [schoolId])).rows;
      await expect(familyService.issueFamilyFlyers(adminId, schoolId, { studentId: stu2Id, mode: 'ALL_STUDENTS' }, 'http://localhost:3000')).rejects.toBeInstanceOf(NotFoundError);
      await expect(familyService.issueFamilyFlyers(adminId, schoolId, { sectionId: section2Id, mode: 'ALL_STUDENTS' }, 'http://localhost:3000')).rejects.toBeInstanceOf(NotFoundError);
      expect((await pool.query('SELECT id, revoked_at, consumed_at FROM app.family_activation_codes WHERE school_id = $1 ORDER BY id', [schoolId])).rows).toEqual(before);
    });

    it('rejects historical-only manual links and import rows while committing eligible rows', async () => {
      const count = async () => (await pool.query(`SELECT
        (SELECT COUNT(*) FROM app.guardians WHERE school_id = $1) AS guardians,
        (SELECT COUNT(*) FROM app.guardian_student_links WHERE school_id = $1) AS links`, [schoolId])).rows[0];
      const before = await count();
      await expect(familyService.registerManualGuardianWithLinks(adminId, schoolId, {
        givenNames: 'Apoderado', familyNames: 'Prueba Anual', phone: '901234567', relationship: 'Padre', studentIds: [stu2Id], isPrimaryContact: true,
      })).rejects.toBeInstanceOf(NotFoundError);
      expect(await count()).toEqual(before);
      const input = { fileName: 'familias-anuales.csv', fileBase64: Buffer.from([
        'codigo_estudiante,nombres_apoderado,apellidos_apoderado,celular',
        'EST-2026-0301,Apoderado,Historico,902345678', 'EST-2027-0501,Apoderado,Vigente,903456789',
      ].join('\n')).toString('base64') };
      const preview = await familyService.previewGuardianImport(adminId, schoolId, input);
      expect(preview.summary.validLinks).toBe(1);
      expect(preview.rows[0].status).toBe('REJECTED');
      const priorHistoricalLinks = (await pool.query('SELECT COUNT(*) FROM app.guardian_student_links WHERE student_id = $1', [stu2Id])).rows[0].count;
      expect(await familyService.commitGuardianImport(adminId, schoolId, input)).toMatchObject({ importedLinks: 1 });
      expect((await pool.query('SELECT COUNT(*) FROM app.guardian_student_links WHERE student_id = $1', [stu2Id])).rows[0].count).toBe(priorHistoricalLinks);
    });

    it('keeps the current configured year when a later open year is prepared', async () => {
      await pool.query(`INSERT INTO app.academic_years (school_id, name, start_date, end_date, status)
        VALUES ($1, '2028', '2028-03-01', '2028-12-31', 'OPEN')`, [schoolId]);
      const directory = await familyService.getFamilyDirectory(adminId, schoolId, true);
      expect(directory.academicYearName).toBe('2027');
      expect(directory.students.map(row => row.id).sort()).toEqual([stu1Id, annualStudentId].sort());
    });
  });
});
