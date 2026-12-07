import { describe, it, expect, beforeEach } from 'vitest';
import { getAppPool } from '../../src/server/db/pool.js';
import { ControlledTestClock } from '../../src/server/utils/clock.js';
import { AuthService } from '../../src/server/auth/auth_service.js';
import {
  ScopeGrantInputSchema,
  AccountPatchSchema,
} from '../../src/server/contracts/dtos/auth.js';
import { VersionedReasonSchema } from '../../src/server/contracts/dtos/common.js';
import {
  ForbiddenError,
  ValidationError,
  ConflictError,
  NotFoundError,
} from '../../src/server/contracts/errors.js';

describe('T-IAM-03: Roles, Grants y Revocación (RF-IAM-03, TC-IAM-03-P/N)', () => {
  const pool = getAppPool();
  let clock: ControlledTestClock;
  let authService: AuthService;

  const adminEmail = 'admin.grants@colegio.edu.pe';
  let adminAccountId: string;

  const teacherEmail = 'docente.grants@colegio.edu.pe';
  let teacherAccountId: string;

  const nonAdminEmail = 'otro.personal@colegio.edu.pe';
  let nonAdminAccountId: string;

  const schoolId = '00000000-0000-4000-8000-000000000001';
  const sectionAId = '11111111-1111-4000-8000-000000000001';
  const sectionBId = '22222222-2222-4000-8000-000000000002';

  beforeEach(async () => {
    clock = new ControlledTestClock('2026-05-15T12:00:00.000Z');
    authService = new AuthService(pool, clock, 'test-secret-key-for-session-tokens-min-32-chars');

    // Preparar colegio
    await pool.query(
      `INSERT INTO app.schools (id, name, timezone, status)
       VALUES ($1, 'Colegio IAM Grants Test', 'America/Lima', 'ACTIVE')
       ON CONFLICT (id) DO NOTHING`,
      [schoolId]
    );

    // Limpiar cuentas y grants de prueba
    await pool.query(
      `DELETE FROM app.scope_grants WHERE account_id IN (
         SELECT id FROM app.accounts WHERE email IN ($1, $2, $3)
       )`,
      [adminEmail, teacherEmail, nonAdminEmail]
    );
    await pool.query(
      `DELETE FROM app.accounts WHERE email IN ($1, $2, $3)`,
      [adminEmail, teacherEmail, nonAdminEmail]
    );

    // 1. Crear ADMIN
    const adminHashed = authService.hashPassword('AdminSegura2026!');
    const adminRes = await pool.query(
      `INSERT INTO app.accounts (
        auth_provider, auth_subject, email, given_names, family_names, active, session_epoch, password_hash
      ) VALUES ('LOCAL', $1, $1, 'Admin', 'Roles', TRUE, 1, $2)
      RETURNING id`,
      [adminEmail, adminHashed]
    );
    adminAccountId = adminRes.rows[0].id;
    await pool.query(
      `INSERT INTO app.account_roles (account_id, school_id, role, valid_from)
       VALUES ($1, $2, 'ADMIN', '2026-03-01')`,
      [adminAccountId, schoolId]
    );

    // 2. Crear Docente
    const teacherHashed = authService.hashPassword('DocenteSegura2026!');
    const teacherRes = await pool.query(
      `INSERT INTO app.accounts (
        auth_provider, auth_subject, email, given_names, family_names, active, session_epoch, password_hash
      ) VALUES ('LOCAL', $1, $1, 'Docente', 'Matemática', TRUE, 1, $2)
      RETURNING id`,
      [teacherEmail, teacherHashed]
    );
    teacherAccountId = teacherRes.rows[0].id;
    await pool.query(
      `INSERT INTO app.account_roles (account_id, school_id, role, valid_from)
       VALUES ($1, $2, 'TEACHER', '2026-03-01')`,
      [teacherAccountId, schoolId]
    );

    // 3. Crear Personal Ordinario (sin rol ADMIN)
    const nonAdminHashed = authService.hashPassword('PersonalSeguro2026!');
    const nonAdminRes = await pool.query(
      `INSERT INTO app.accounts (
        auth_provider, auth_subject, email, given_names, family_names, active, session_epoch, password_hash
      ) VALUES ('LOCAL', $1, $1, 'Personal', 'Control', TRUE, 1, $2)
      RETURNING id`,
      [nonAdminEmail, nonAdminHashed]
    );
    nonAdminAccountId = nonAdminRes.rows[0].id;
    await pool.query(
      `INSERT INTO app.account_roles (account_id, school_id, role, valid_from)
       VALUES ($1, $2, 'CONTROL_STAFF', '2026-03-01')`,
      [nonAdminAccountId, schoolId]
    );
  });

  describe('1. Escenario Positivo (TC-IAM-03-P)', () => {
    it('ADMIN puede listar cuentas y actualizar roles con versión y motivo', async () => {
      // Listar cuentas
      const accountsPage = await authService.listAccounts(adminAccountId, schoolId, { limit: 100 });
      expect(accountsPage.items.length).toBeGreaterThanOrEqual(3);

      const target = accountsPage.items.find((a) => a.id === teacherAccountId);
      expect(target).toBeDefined();
      expect(target?.roles).toContain('TEACHER');

      // Actualizar cuenta agregando rol o suspendiendo con motivo y versión
      const updated = await authService.updateAccount(
        adminAccountId,
        teacherAccountId,
        {
          expectedVersion: target!.version,
          reason: 'Actualización administrativa anual de roles',
          roles: ['TEACHER'],
          active: true,
        },
        schoolId
      );

      expect(updated.id).toBe(teacherAccountId);
      expect(updated.version).toBe(target!.version + 1);
    });

    it('Docente autorizado opera solo su sección en la vigencia y pierde acceso al revocar grant', async () => {
      const today = clock.todaySchoolDay();

      // 1. ADMIN otorga concesión explícita para la sección A
      const grant = await authService.grantScope(adminAccountId, schoolId, {
        accountId: teacherAccountId,
        permission: 'class.scan',
        scopeType: 'SECTION',
        scopeId: sectionAId,
        validFrom: today,
        validTo: null,
        reason: 'Asignación de registro para Sección A del primer docente',
      });

      expect(grant.id).toBeDefined();
      expect(grant.permission).toBe('class.scan');
      expect(grant.scopeId).toBe(sectionAId);
      expect(grant.version).toBe(1);

      // 2. Verificar autorización en tiempo real
      // Docente PUEDE operar en su sección A autorizada
      const canScanA = await authService.canPerform(teacherAccountId, 'class.scan', {
        scopeType: 'SECTION',
        scopeId: sectionAId,
      });
      expect(canScanA).toBe(true);

      // Docente NO PUEDE operar en la sección B ajena (aislamiento IDOR)
      const canScanB = await authService.canPerform(teacherAccountId, 'class.scan', {
        scopeType: 'SECTION',
        scopeId: sectionBId,
      });
      expect(canScanB).toBe(false);

      // 3. ADMIN revoca la concesión de ámbito
      const revokeRes = await authService.revokeScope(
        adminAccountId,
        grant.id,
        {
          expectedVersion: grant.version,
          reason: 'Cese de asignación de registro por reemplazo docente',
        },
        schoolId
      );
      expect(revokeRes.status).toBe('OK');

      // 4. Inmediatamente después de la revocación, el docente pierde acceso a la sección A
      const canScanAfterRevocation = await authService.canPerform(teacherAccountId, 'class.scan', {
        scopeType: 'SECTION',
        scopeId: sectionAId,
      });
      expect(canScanAfterRevocation).toBe(false);
    });
  });

  describe('2. Escenario Negativo (TC-IAM-03-N)', () => {
    it('Grant vencido no concede autorización para operar', async () => {
      // Otorgar grant con vigencia que ya venció ayer
      const grant = await authService.grantScope(adminAccountId, schoolId, {
        accountId: teacherAccountId,
        permission: 'class.scan',
        scopeType: 'SECTION',
        scopeId: sectionAId,
        validFrom: '2026-05-01',
        validTo: '2026-05-14', // Reloj está en 2026-05-15
        reason: 'Asignación temporal ya expirada',
      });

      const canScan = await authService.canPerform(teacherAccountId, 'class.scan', {
        scopeType: 'SECTION',
        scopeId: sectionAId,
      });
      expect(canScan).toBe(false);
    });

    it('Cuenta suspendida pierde autorización aunque tenga grant vigente', async () => {
      const today = clock.todaySchoolDay();

      // Otorgar grant vigente
      await authService.grantScope(adminAccountId, schoolId, {
        accountId: teacherAccountId,
        permission: 'class.scan',
        scopeType: 'SECTION',
        scopeId: sectionAId,
        validFrom: today,
        validTo: null,
        reason: 'Asignación ordinaria de sección',
      });

      // Suspender cuenta del docente
      await pool.query(`UPDATE app.accounts SET active = FALSE WHERE id = $1`, [teacherAccountId]);

      const canScan = await authService.canPerform(teacherAccountId, 'class.scan', {
        scopeType: 'SECTION',
        scopeId: sectionAId,
      });
      expect(canScan).toBe(false);
    });

    it('Usuario sin rol ADMIN no puede invocar operaciones privilegiadas de IAM', async () => {
      await expect(
        authService.listAccounts(nonAdminAccountId, schoolId)
      ).rejects.toThrow(ForbiddenError);

      await expect(
        authService.grantScope(nonAdminAccountId, schoolId, {
          accountId: teacherAccountId,
          permission: 'class.scan',
          scopeType: 'SECTION',
          scopeId: sectionAId,
          validFrom: '2026-05-15',
          validTo: null,
          reason: 'Intento no autorizado de otorgar ámbito',
        })
      ).rejects.toThrow(ForbiddenError);

      await expect(
        authService.updateAccount(
          nonAdminAccountId,
          teacherAccountId,
          {
            expectedVersion: 1,
            reason: 'Intento de modificar cuenta sin privilegios',
            active: false,
          },
          schoolId
        )
      ).rejects.toThrow(ForbiddenError);
    });

    it('Mismatches de versión en updateAccount o revokeScope deben fallar con ConflictError (concurrencia optimista)', async () => {
      const today = clock.todaySchoolDay();

      const grant = await authService.grantScope(adminAccountId, schoolId, {
        accountId: teacherAccountId,
        permission: 'class.scan',
        scopeType: 'SECTION',
        scopeId: sectionAId,
        validFrom: today,
        validTo: null,
        reason: 'Asignación ordinaria para prueba de concurrencia',
      });

      // Revocar con expectedVersion incorrecta
      await expect(
        authService.revokeScope(
          adminAccountId,
          grant.id,
          {
            expectedVersion: 999,
            reason: 'Intento de revocación con versión desactualizada',
          },
          schoolId
        )
      ).rejects.toThrow(ConflictError);

      // Actualizar cuenta con expectedVersion incorrecta
      await expect(
        authService.updateAccount(
          adminAccountId,
          teacherAccountId,
          {
            expectedVersion: 999,
            reason: 'Intento de actualización con versión desactualizada',
            active: true,
          },
          schoolId
        )
      ).rejects.toThrow(ConflictError);
    });

    it('Validación estricta de DTOs rechaza motivos < 10 caracteres o campos extra', () => {
      expect(() =>
        VersionedReasonSchema.parse({
          expectedVersion: 1,
          reason: 'corto',
        })
      ).toThrow();

      expect(() =>
        ScopeGrantInputSchema.parse({
          accountId: teacherAccountId,
          permission: 'class.scan',
          scopeType: 'SECTION',
          scopeId: sectionAId,
          validFrom: '2026-05-15',
          validTo: null,
          reason: 'Asignación válida de prueba',
          extraField: 'no permitido',
        } as any)
      ).toThrow();
    });

    it('Intentar revocar un grant inexistente debe retornar NotFoundError', async () => {
      await expect(
        authService.revokeScope(
          adminAccountId,
          '99999999-9999-4000-8000-999999999999',
          {
            expectedVersion: 1,
            reason: 'Intento de revocar grant que no existe',
          },
          schoolId
        )
      ).rejects.toThrow(NotFoundError);
    });
  });
});
