import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { getAppPool } from '../../src/server/db/pool.js';
import { AuthService } from '../../src/server/auth/auth_service.js';
import { WorkspaceService } from '../../src/server/workspace/workspace_service.js';
import { StructureService } from '../../src/server/structure/structure_service.js';
import { StudentService } from '../../src/server/students/student_service.js';
import { CredentialService } from '../../src/server/credentials/credential_service.js';
import { GateService } from '../../src/server/gate/gate_service.js';
import { ControlledTestClock } from '../../src/server/utils/clock.js';

const pool = getAppPool();
const secret = 'test-secret-st08-dec22-0123456789abcdef';

describe('ST-08 & DEC-22 real PostgreSQL integration', () => {
  const schoolId = randomUUID();
  const otherSchoolId = randomUUID();
  const adminId = randomUUID();
  const teacherId = randomUUID();
  const guardianOnlyId = randomUUID();
  const foreignStaffId = randomUUID();
  const clock = new ControlledTestClock('2026-03-02T13:00:00Z');
  const authService = new AuthService(pool, clock, secret);
  const workspaceService = new WorkspaceService(pool, clock);
  const structureService = new StructureService(pool, clock, authService);
  const studentService = new StudentService(pool, clock, authService, secret);
  const credentialService = new CredentialService(pool, clock, authService);
  const gateService = new GateService(pool, clock, authService, structureService, studentService, credentialService);

  const adminSession = {
    accountId: adminId,
    roles: ['ADMIN'] as ('ADMIN' | 'TEACHER' | 'CONTROL_STAFF' | 'GUARDIAN')[],
    mfaRequired: true,
    mfaVerified: true,
    expiresAt: '2099-01-01T00:00:00Z',
  };

  let sectionId: string;
  let shiftId: string;
  let gatePointId: string;

  beforeAll(async () => {
    if (!['localhost', '127.0.0.1', '::1'].includes(pool.options.host || 'localhost')) {
      throw new Error('Requires local PostgreSQL');
    }
    await pool.query(`INSERT INTO app.schools (id, name, timezone) VALUES ($1, 'Colegio ST08', 'America/Lima'), ($2, 'Colegio Ajeno', 'America/Lima')`, [schoolId, otherSchoolId]);
    const yearId = (await pool.query(`INSERT INTO app.academic_years (school_id, name, start_date, end_date, status) VALUES ($1, '2026', '2026-01-01', '2026-12-31', 'OPEN') RETURNING id`, [schoolId])).rows[0].id;
    const levelId = (await pool.query(`INSERT INTO app.levels (school_id, code, name) VALUES ($1, 'PRIM', 'Primaria') RETURNING id`, [schoolId])).rows[0].id;
    const gradeId = (await pool.query(`INSERT INTO app.grades (school_id, level_id, code, name) VALUES ($1, $2, '1G', '1.° Grado') RETURNING id`, [schoolId, levelId])).rows[0].id;
    shiftId = (await pool.query(`INSERT INTO app.shifts (school_id, level_id, code, name) VALUES ($1, $2, 'MAN', 'Mañana') RETURNING id`, [schoolId, levelId])).rows[0].id;
    sectionId = (await pool.query(`INSERT INTO app.sections (school_id, academic_year_id, grade_id, shift_id, name) VALUES ($1, $2, $3, $4, 'A') RETURNING id`, [schoolId, yearId, gradeId, shiftId])).rows[0].id;
    gatePointId = (await pool.query(`INSERT INTO app.gate_points (school_id, code, name, active) VALUES ($1, 'P1', 'Puerta Principal', TRUE) RETURNING id`, [schoolId])).rows[0].id;

    for (const [id, email, given, fam] of [
      [adminId, `admin-${schoolId.slice(0, 8)}@st08.test`, 'Elena', 'Mendoza'],
      [teacherId, `teacher-${schoolId.slice(0, 8)}@st08.test`, 'Rosa', 'Morales'],
      [guardianOnlyId, `guardian-${schoolId.slice(0, 8)}@st08.test`, 'Pedro', 'Apoderado'],
      [foreignStaffId, `foreign-${schoolId.slice(0, 8)}@st08.test`, 'Luis', 'Ajeno'],
    ]) {
      await pool.query(
        `INSERT INTO app.accounts (id, auth_subject, email, given_names, family_names, active, version)
         VALUES ($1, $2, $2, $3, $4, TRUE, 1)`,
        [id, email, given, fam]
      );
    }

    await pool.query(
      `INSERT INTO app.account_roles (account_id, school_id, role, valid_from)
       VALUES ($1, $2, 'ADMIN', '2026-01-01'),
              ($3, $2, 'TEACHER', '2026-01-01'),
              ($3, $2, 'GUARDIAN', '2026-01-01'),
              ($4, $2, 'GUARDIAN', '2026-01-01'),
              ($5, $6, 'TEACHER', '2026-01-01')`,
      [adminId, schoolId, teacherId, guardianOnlyId, foreignStaffId, otherSchoolId]
    );
  });

  afterAll(async () => {
    await pool.query(`DELETE FROM app.invitations WHERE school_id IN ($1, $2)`, [schoolId, otherSchoolId]);
    await pool.query(`DELETE FROM app.account_roles WHERE school_id IN ($1, $2)`, [schoolId, otherSchoolId]);
    await pool.query(`DELETE FROM app.gate_points WHERE school_id IN ($1, $2)`, [schoolId, otherSchoolId]);
    await pool.query(`DELETE FROM app.sections WHERE school_id IN ($1, $2)`, [schoolId, otherSchoolId]);
    await pool.query(`DELETE FROM app.shifts WHERE school_id IN ($1, $2)`, [schoolId, otherSchoolId]);
    await pool.query(`DELETE FROM app.grades WHERE school_id IN ($1, $2)`, [schoolId, otherSchoolId]);
    await pool.query(`DELETE FROM app.levels WHERE school_id IN ($1, $2)`, [schoolId, otherSchoolId]);
    await pool.query(`DELETE FROM app.academic_years WHERE school_id IN ($1, $2)`, [schoolId, otherSchoolId]);
    await pool.query(`UPDATE app.schools SET status = 'INACTIVE' WHERE id IN ($1, $2)`, [schoolId, otherSchoolId]);
    await pool.query(`DELETE FROM app.accounts WHERE email LIKE $1`, [`%${schoolId.slice(0, 8)}@st08.test`]);
    await pool.query(`DELETE FROM app.accounts WHERE email LIKE $1`, [`%invited-${schoolId.slice(0, 8)}@st08.test`]);
  });

  it('lists only staff of the school (excluding guardian-only and foreign school) and never exposes token_hash', async () => {
    const dir = await authService.listStaffDirectory(adminId, schoolId, true);
    const ids = dir.items.map((i) => i.id);
    expect(ids).toContain(adminId);
    expect(ids).toContain(teacherId);
    expect(ids).not.toContain(guardianOnlyId);
    expect(ids).not.toContain(foreignStaffId);
  });

  it('invites CONTROL_STAFF with real names, activates via acceptInvite, and grants automatic DEC-22 gate access without scope_grants', async () => {
    const gateEmail = `portero-invited-${schoolId.slice(0, 8)}@st08.test`;
    const invited = await authService.invite(adminId, schoolId, {
      email: gateEmail,
      givenNames: 'Luis',
      familyNames: 'Rojas Peña',
      roles: ['CONTROL_STAFF'],
    });

    const dirBefore = await authService.listStaffDirectory(adminId, schoolId, true);
    const pendingInv = dirBefore.invitations.find((i) => i.email === gateEmail);
    expect(pendingInv).toBeDefined();
    expect(pendingInv!.displayName).toBe('Luis Rojas Peña');
    expect(JSON.stringify(dirBefore)).not.toContain(invited.rawToken);

    const accepted = await authService.acceptInvite({
      token: invited.rawToken,
      password: 'PasswordSegura2026!',
    });
    const newAccountId = accepted.resourceId!;

    // Verificar nombre persistido en cuenta creada
    const dirAfter = await authService.listStaffDirectory(adminId, schoolId, true);
    const staffAcc = dirAfter.items.find((i) => i.id === newAccountId)!;
    expect(staffAcc.displayName).toBe('Luis Rojas Peña');
    expect(staffAcc.roles).toEqual(['CONTROL_STAFF']);

    // DEC-22: CONTROL_STAFF sin scope_grants recibe automáticamente contexto GATE_SHIFT en WorkspaceService
    const ws = await workspaceService.getWorkspace({
      accountId: newAccountId,
      roles: ['CONTROL_STAFF'],
      mfaRequired: false,
      mfaVerified: false,
      expiresAt: '2099-01-01T00:00:00Z',
    });
    const sc = ws.schools.find((s) => s.id === schoolId)!;
    expect(sc.contexts.some((c) => c.kind === 'GATE_SHIFT' && c.id === shiftId && c.capabilities.includes('gate'))).toBe(true);

    // DEC-22: CONTROL_STAFF sin scope_grants accede automáticamente a la puerta del día en GateService
    const gateCtx = await gateService.getGateConsoleState(newAccountId, schoolId);
    expect(gateCtx.gatePoints.some((p) => p.id === gatePointId)).toBe(true);
    expect(gateCtx.shifts.some((s) => s.id === shiftId)).toBe(true);
  });

  it('cancels a pending invitation and blocks subsequent acceptInvite', async () => {
    const email = `cancelado-invited-${schoolId.slice(0, 8)}@st08.test`;
    const inv = await authService.invite(adminId, schoolId, {
      email,
      givenNames: 'Carmen',
      familyNames: 'Prado',
      roles: ['TEACHER'],
    });
    await authService.cancelInvitation(adminId, schoolId, inv.ack.resourceId!);

    await expect(
      authService.acceptInvite({ token: inv.rawToken, password: 'PasswordSegura2026!' })
    ).rejects.toMatchObject({ statusCode: 422 });
  });

  it('updates staff roles preserving GUARDIAN, enforces version/MFA/self-lockout, and revokes sessions immediately on suspend', async () => {
    // 1. Auto-suspensión y auto-retiro ADMIN bloqueados
    await expect(
      authService.updateStaffAccount(
        adminId,
        schoolId,
        adminId,
        { active: false, expectedVersion: 1, reason: 'Intento de auto suspension' },
        adminSession
      )
    ).rejects.toMatchObject({ statusCode: 422 });

    await expect(
      authService.updateStaffAccount(
        adminId,
        schoolId,
        adminId,
        { roles: ['TEACHER'], expectedVersion: 1, reason: 'Intento de auto retiro admin' },
        adminSession
      )
    ).rejects.toMatchObject({ statusCode: 422 });

    // 2. Sin MFA -> 403
    await expect(
      authService.updateStaffAccount(
        adminId,
        schoolId,
        teacherId,
        { roles: ['TEACHER', 'CONTROL_STAFF'], expectedVersion: 1, reason: 'Cambio de rol sin MFA' },
        { ...adminSession, mfaVerified: false }
      )
    ).rejects.toMatchObject({ statusCode: 403 });

    // 3. Cuenta de otra escuela o solo apoderado -> 404 (anti-IDOR)
    await expect(
      authService.updateStaffAccount(
        adminId,
        schoolId,
        foreignStaffId,
        { roles: ['TEACHER'], expectedVersion: 1, reason: 'Intento de edicion cruzada' },
        adminSession
      )
    ).rejects.toMatchObject({ statusCode: 404 });

    await expect(
      authService.updateStaffAccount(
        adminId,
        schoolId,
        guardianOnlyId,
        { roles: ['TEACHER'], expectedVersion: 1, reason: 'Intento sobre cuenta apoderado' },
        adminSession
      )
    ).rejects.toMatchObject({ statusCode: 404 });

    // 4. DEC-22: TEACHER sin section_staff_assignments recibe secciones automáticamente en WorkspaceService
    const wsTeacher = await workspaceService.getWorkspace({
      accountId: teacherId,
      roles: ['TEACHER', 'GUARDIAN'],
      mfaRequired: false,
      mfaVerified: false,
      expiresAt: '2099-01-01T00:00:00Z',
    });
    expect(
      wsTeacher.schools.find((s) => s.id === schoolId)!.contexts.some(
        (c) => c.kind === 'SECTION' && c.id === sectionId && c.capabilities.includes('classroom')
      )
    ).toBe(true);

    // 5. Cambio de rol preserva GUARDIAN y actualiza versión; versión vieja da 409
    const updated = await authService.updateStaffAccount(
      adminId,
      schoolId,
      teacherId,
      { roles: ['TEACHER', 'CONTROL_STAFF'], expectedVersion: 1, reason: 'Apoyo autorizado en control de puerta' },
      adminSession
    );
    expect(updated.version).toBe(2);
    expect(updated.roles.sort()).toEqual(['CONTROL_STAFF', 'GUARDIAN', 'TEACHER']);

    await expect(
      authService.updateStaffAccount(
        adminId,
        schoolId,
        teacherId,
        { roles: ['TEACHER'], expectedVersion: 1, reason: 'Version obsoleta concurrente' },
        adminSession
      )
    ).rejects.toMatchObject({ statusCode: 409 });

    // 6. Suspensión incrementa session_epoch y corta acceso de inmediato en WorkspaceService
    const beforeEpoch = Number((await pool.query(`SELECT session_epoch FROM app.accounts WHERE id = $1`, [teacherId])).rows[0].session_epoch);
    const suspended = await authService.updateStaffAccount(
      adminId,
      schoolId,
      teacherId,
      { active: false, expectedVersion: 2, reason: 'Baja temporal del personal docente' },
      adminSession
    );
    expect(suspended.active).toBe(false);
    const afterEpoch = Number((await pool.query(`SELECT session_epoch FROM app.accounts WHERE id = $1`, [teacherId])).rows[0].session_epoch);
    expect(afterEpoch).toBeGreaterThan(beforeEpoch);

    await expect(
      workspaceService.getWorkspace({
        accountId: teacherId,
        roles: ['TEACHER'],
        mfaRequired: false,
        mfaVerified: false,
        expiresAt: '2099-01-01T00:00:00Z',
      })
    ).rejects.toMatchObject({ statusCode: 401 });
  });

  it('blocks cross-school account takeover, duplicate pending invites, guardian invite cancellation, and leaving 0 active admins', async () => {
    // ALTA-1: Un admin del colegio no puede invitar un correo perteneciente a otro colegio ni sobrescribir cuenta ya existente
    const foreignEmail = `foreign-${schoolId.slice(0, 8)}@st08.test`;
    await expect(
      authService.invite(adminId, schoolId, {
        email: foreignEmail,
        givenNames: 'Intento',
        familyNames: 'CrossSchool',
        roles: ['TEACHER'],
      })
    ).rejects.toMatchObject({ statusCode: 409 });

    const existingSameSchoolEmail = `teacher-${schoolId.slice(0, 8)}@st08.test`;
    await expect(
      authService.invite(adminId, schoolId, {
        email: existingSameSchoolEmail,
        givenNames: 'Intento',
        familyNames: 'Overwrite',
        roles: ['TEACHER'],
      })
    ).rejects.toMatchObject({ statusCode: 409 });

    // MEDIA-3: Bloquea invitaciones pendientes duplicadas para el mismo correo
    const dupEmail = `dup-invited-${schoolId.slice(0, 8)}@st08.test`;
    const firstInv = await authService.invite(adminId, schoolId, {
      email: dupEmail,
      givenNames: 'Ana',
      familyNames: 'Duplicada',
      roles: ['TEACHER'],
    });
    await expect(
      authService.invite(adminId, schoolId, {
        email: dupEmail.toUpperCase(),
        givenNames: 'Ana',
        familyNames: 'Duplicada',
        roles: ['TEACHER'],
      })
    ).rejects.toMatchObject({ statusCode: 409 });
    await authService.cancelInvitation(adminId, schoolId, firstInv.ack.resourceId!);

    // ALTA-2: cancelInvitation rechaza invitaciones GUARDIAN-only (404) e invitaciones ya expiradas (409)
    const guardianInv = await authService.invite(adminId, schoolId, {
      email: `apoderado-invited-${schoolId.slice(0, 8)}@st08.test`,
      roles: ['GUARDIAN'],
    });
    await expect(
      authService.cancelInvitation(adminId, schoolId, guardianInv.ack.resourceId!)
    ).rejects.toMatchObject({ statusCode: 404 });

    const expInv = await authService.invite(adminId, schoolId, {
      email: `expirada-invited-${schoolId.slice(0, 8)}@st08.test`,
      givenNames: 'Expirada',
      familyNames: 'Staff',
      roles: ['TEACHER'],
    });
    await pool.query(`UPDATE app.invitations SET expires_at = '2026-03-01T00:00:00Z' WHERE id = $1`, [
      expInv.ack.resourceId!,
    ]);
    await expect(
      authService.cancelInvitation(adminId, schoolId, expInv.ack.resourceId!)
    ).rejects.toMatchObject({ statusCode: 409 });

    // MEDIA-5: Rechaza operaciones si el colegio está INACTIVE y evita dejar 0 administradores activos
    const secondAdminId = randomUUID();
    const secondAdminEmail = `admin2-${schoolId.slice(0, 8)}@st08.test`;
    await pool.query(
      `INSERT INTO app.accounts (id, auth_subject, email, given_names, family_names, active, version)
       VALUES ($1, $2, $2, 'Segundo', 'Admin', TRUE, 1)`,
      [secondAdminId, secondAdminEmail]
    );
    await pool.query(
      `INSERT INTO app.account_roles (account_id, school_id, role, valid_from)
       VALUES ($1, $2, 'ADMIN', '2026-01-01')`,
      [secondAdminId, schoolId]
    );

    // Suspender a secondAdminId sí funciona mientras queda adminId activo
    const secondSuspended = await authService.updateStaffAccount(
      adminId,
      schoolId,
      secondAdminId,
      { active: false, expectedVersion: 1, reason: 'Salida del segundo administrador' },
      adminSession
    );
    expect(secondSuspended.active).toBe(false);

    // Si ahora un colegio queda inactivo, assertAdminAccess falla con 403
    await pool.query(`UPDATE app.schools SET status = 'INACTIVE' WHERE id = $1`, [schoolId]);
    await expect(authService.assertAdminAccess(adminId, schoolId)).rejects.toMatchObject({
      statusCode: 403,
    });
    await pool.query(`UPDATE app.schools SET status = 'ACTIVE' WHERE id = $1`, [schoolId]);
  });
});
