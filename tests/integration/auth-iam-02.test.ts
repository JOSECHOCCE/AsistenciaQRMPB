import { describe, it, expect, beforeEach } from 'vitest';
import { getAppPool } from '../../src/server/db/pool.js';
import { ControlledTestClock } from '../../src/server/utils/clock.js';
import { AuthService } from '../../src/server/auth/auth_service.js';
import {
  InviteInputSchema,
  InviteAcceptSchema,
  RecoveryInputSchema,
  RecoveryCompleteSchema,
} from '../../src/server/contracts/dtos/auth.js';
import {
  AuthenticationError,
  ForbiddenError,
  ValidationError,
  ConflictError,
} from '../../src/server/contracts/errors.js';

describe('T-IAM-02: Invitación y Recuperación (RF-IAM-02, TC-IAM-02-P/N)', () => {
  const pool = getAppPool();
  let clock: ControlledTestClock;
  let authService: AuthService;

  const adminEmail = 'admin.institucional@colegio.edu.pe';
  const adminPassword = 'AdminPasswordSegura2026!';
  let adminAccountId: string;

  const teacherEmail = 'docente.invitado@colegio.edu.pe';
  const teacherPassword = 'DocentePassword2026!';

  const nonAdminEmail = 'profesor.sin.admin@colegio.edu.pe';
  let nonAdminAccountId: string;

  let schoolId: string;

  beforeEach(async () => {
    clock = new ControlledTestClock('2026-05-15T12:00:00.000Z');
    authService = new AuthService(pool, clock, 'test-secret-key-for-session-tokens-min-32-chars');

    // Preparar colegio de prueba
    schoolId = '00000000-0000-4000-8000-000000000001';
    await pool.query(
      `INSERT INTO app.schools (id, name, timezone, status)
       VALUES ($1, 'Colegio IAM Test', 'America/Lima', 'ACTIVE')
       ON CONFLICT (id) DO NOTHING`,
      [schoolId]
    );

    // Limpiar datos previos de prueba
    await pool.query(
      `DELETE FROM app.invitations WHERE email IN ($1, $2, $3)`,
      [adminEmail, teacherEmail, nonAdminEmail]
    );
    await pool.query(
      `DELETE FROM app.accounts WHERE email IN ($1, $2, $3)`,
      [adminEmail, teacherEmail, nonAdminEmail]
    );

    // 1. Crear cuenta ADMIN institucional
    const adminHashed = authService.hashPassword(adminPassword);
    const adminRes = await pool.query(
      `INSERT INTO app.accounts (
        auth_provider, auth_subject, email, given_names, family_names, active, session_epoch, password_hash
      ) VALUES ('LOCAL', $1, $1, 'Administrador', 'Principal', TRUE, 1, $2)
      RETURNING id`,
      [adminEmail, adminHashed]
    );
    adminAccountId = adminRes.rows[0].id;
    await pool.query(
      `INSERT INTO app.account_roles (account_id, school_id, role, valid_from)
       VALUES ($1, $2, 'ADMIN', '2026-03-01')`,
      [adminAccountId, schoolId]
    );

    // 2. Crear cuenta de usuario ordinario (sin rol ADMIN)
    const nonAdminHashed = authService.hashPassword('PassDocente1234!');
    const nonAdminRes = await pool.query(
      `INSERT INTO app.accounts (
        auth_provider, auth_subject, email, given_names, family_names, active, session_epoch, password_hash
      ) VALUES ('LOCAL', $1, $1, 'Docente', 'Ordinario', TRUE, 1, $2)
      RETURNING id`,
      [nonAdminEmail, nonAdminHashed]
    );
    nonAdminAccountId = nonAdminRes.rows[0].id;
    await pool.query(
      `INSERT INTO app.account_roles (account_id, school_id, role, valid_from)
       VALUES ($1, $2, 'TEACHER', '2026-03-01')`,
      [nonAdminAccountId, schoolId]
    );
  });

  describe('1. Escenario Positivo (TC-IAM-02-P)', () => {
    it('debe permitir a ADMIN invitar un usuario y a este aceptar la invitación con contraseña segura', async () => {
      // 1. ADMIN genera invitación para nuevo docente
      const inviteResult = await authService.invite(adminAccountId, schoolId, {
        email: teacherEmail,
        roles: ['TEACHER'],
      });

      expect(inviteResult.ack.status).toBe('ACCEPTED');
      expect(inviteResult.rawToken).toBeDefined();
      expect(inviteResult.rawToken.length).toBeGreaterThanOrEqual(32);

      // Verificar que el token crudo NO se guardó en la base de datos (seguridad estricta)
      const invRow = await pool.query(
        `SELECT token_hash, consumed_at, expires_at FROM app.invitations WHERE email = $1`,
        [teacherEmail]
      );
      expect(invRow.rows.length).toBe(1);
      expect(invRow.rows[0].consumed_at).toBeNull();
      expect(invRow.rows[0].token_hash).not.toBe(inviteResult.rawToken);

      // 2. Usuario acepta invitación con token de un solo uso
      const acceptResult = await authService.acceptInvite({
        token: inviteResult.rawToken,
        password: teacherPassword,
      });

      expect(acceptResult.status).toBe('OK');
      expect(acceptResult.resourceId).toBeDefined();

      // Verificar que la invitación quedó consumida
      const consumedInv = await pool.query(
        `SELECT consumed_at FROM app.invitations WHERE email = $1`,
        [teacherEmail]
      );
      expect(consumedInv.rows[0].consumed_at).not.toBeNull();

      // 3. Usuario recién vinculado puede iniciar sesión
      const loginRes = await authService.login({
        email: teacherEmail,
        password: teacherPassword,
      });
      expect(loginRes.sessionView.roles).toContain('TEACHER');
      expect(loginRes.sessionToken).toBeDefined();
    });

    it('debe permitir solicitar y completar recuperación de cuenta, invalidando sesiones previas', async () => {
      // Login inicial del docente
      await authService.invite(adminAccountId, schoolId, {
        email: teacherEmail,
        roles: ['TEACHER'],
      }).then((inv) =>
        authService.acceptInvite({
          token: inv.rawToken,
          password: teacherPassword,
        })
      );

      const oldLogin = await authService.login({
        email: teacherEmail,
        password: teacherPassword,
      });
      const oldSession = authService.parseSessionToken(oldLogin.sessionToken);
      expect(oldSession).not.toBeNull();

      // Solicitar recuperación institucional
      const recReq = await authService.requestRecovery({ email: teacherEmail }, schoolId);
      expect(recReq.ack.status).toBe('ACCEPTED');
      expect(recReq.rawToken).toBeDefined();

      // Completar recuperación con nueva contraseña segura
      const newPassword = 'NuevaPasswordSegura2026!';
      const completeRes = await authService.completeRecovery({
        token: recReq.rawToken!,
        newPassword,
      });
      expect(completeRes.status).toBe('OK');

      // Comprobar que la contraseña antigua ya no funciona
      await expect(
        authService.login({
          email: teacherEmail,
          password: teacherPassword,
        })
      ).rejects.toThrow(AuthenticationError);

      // Comprobar que la nueva contraseña funciona
      const newLogin = await authService.login({
        email: teacherEmail,
        password: newPassword,
      });
      expect(newLogin.sessionView.roles).toContain('TEACHER');

      // Comprobar que la sesión anterior quedó invalidada por cambio de session_epoch
      await expect(authService.getMe(oldLogin.sessionToken)).rejects.toThrow(
        AuthenticationError
      );
    });

    it('requestRecovery para email inexistente debe retornar ACCEPTED sin filtrar existencia (anti-enumeración)', async () => {
      const recReq = await authService.requestRecovery(
        { email: 'fantasma.noexiste@colegio.edu.pe' },
        schoolId
      );
      expect(recReq.ack.status).toBe('ACCEPTED');
      expect(recReq.rawToken).toBeUndefined(); // No token generado para cuentas inexistentes
    });
  });

  describe('2. Escenario Negativo (TC-IAM-02-N)', () => {
    it('reutilizar token de invitación consumido debe ser rechazado', async () => {
      const inv = await authService.invite(adminAccountId, schoolId, {
        email: teacherEmail,
        roles: ['TEACHER'],
      });

      // Primer consumo exitoso
      await authService.acceptInvite({
        token: inv.rawToken,
        password: teacherPassword,
      });

      // Segundo intento de consumo con el mismo token
      await expect(
        authService.acceptInvite({
          token: inv.rawToken,
          password: 'OtraPasswordSegura2026!',
        })
      ).rejects.toThrow(ValidationError);
    });

    it('usar token de invitación expirado debe ser rechazado', async () => {
      const inv = await authService.invite(adminAccountId, schoolId, {
        email: teacherEmail,
        roles: ['TEACHER'],
      });

      // Avanzar reloj 73 horas (expiración de invitación es 72 horas)
      clock.advance(73 * 60 * 60 * 1000);

      await expect(
        authService.acceptInvite({
          token: inv.rawToken,
          password: teacherPassword,
        })
      ).rejects.toThrow(ValidationError);
    });

    it('reutilizar token de recuperación consumido debe ser rechazado', async () => {
      const inv = await authService.invite(adminAccountId, schoolId, {
        email: teacherEmail,
        roles: ['TEACHER'],
      });
      await authService.acceptInvite({
        token: inv.rawToken,
        password: teacherPassword,
      });

      const rec = await authService.requestRecovery({ email: teacherEmail }, schoolId);
      expect(rec.rawToken).toBeDefined();

      // Primer consumo
      await authService.completeRecovery({
        token: rec.rawToken!,
        newPassword: 'NuevaPasswordSegura2026!',
      });

      // Segundo consumo
      await expect(
        authService.completeRecovery({
          token: rec.rawToken!,
          newPassword: 'TerceraPasswordSegura2026!',
        })
      ).rejects.toThrow(ValidationError);
    });

    it('usar token de recuperación expirado debe ser rechazado', async () => {
      const inv = await authService.invite(adminAccountId, schoolId, {
        email: teacherEmail,
        roles: ['TEACHER'],
      });
      await authService.acceptInvite({
        token: inv.rawToken,
        password: teacherPassword,
      });

      const rec = await authService.requestRecovery({ email: teacherEmail }, schoolId);
      expect(rec.rawToken).toBeDefined();

      // Avanzar reloj 25 horas (expiración de recuperación es 24 horas)
      clock.advance(25 * 60 * 60 * 1000);

      await expect(
        authService.completeRecovery({
          token: rec.rawToken!,
          newPassword: 'NuevaPasswordSegura2026!',
        })
      ).rejects.toThrow(ValidationError);
    });

    it('contraseña menor a 12 caracteres debe ser rechazada por validación de contrato', () => {
      expect(() =>
        InviteAcceptSchema.parse({
          token: '12345678901234567890123456789012',
          password: 'corta',
        })
      ).toThrow();

      expect(() =>
        RecoveryCompleteSchema.parse({
          token: '12345678901234567890123456789012',
          newPassword: 'corta',
        })
      ).toThrow();
    });

    it('recuperar cuenta inyectando código de alumno o campos extra debe fallar en validación (anti-autovinculación)', () => {
      expect(() =>
        RecoveryInputSchema.parse({
          email: teacherEmail,
          studentCode: 'EST-2026-0001',
        } as any)
      ).toThrow();

      expect(() =>
        RecoveryCompleteSchema.parse({
          token: '12345678901234567890123456789012',
          newPassword: 'NuevaPasswordSegura2026!',
          studentCode: 'EST-2026-0001',
        } as any)
      ).toThrow();
    });

    it('solicitar invitación sin rol ADMIN debe ser rechazado con ForbiddenError', async () => {
      await expect(
        authService.invite(nonAdminAccountId, schoolId, {
          email: 'otro.docente@colegio.edu.pe',
          roles: ['TEACHER'],
        })
      ).rejects.toThrow(ForbiddenError);
    });
  });
});
