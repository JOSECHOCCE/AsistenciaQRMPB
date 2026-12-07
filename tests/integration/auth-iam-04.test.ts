import { describe, it, expect, beforeEach } from 'vitest';
import { getAppPool } from '../../src/server/db/pool.js';
import { ControlledTestClock } from '../../src/server/utils/clock.js';
import { AuthService } from '../../src/server/auth/auth_service.js';
import { MfaInputSchema } from '../../src/server/contracts/dtos/auth.js';
import {
  ForbiddenError,
  AuthenticationError,
  ValidationError,
} from '../../src/server/contracts/errors.js';

describe('T-IAM-04: MFA y Recuperación Privilegiada (RF-IAM-04, TC-IAM-04-P/N)', () => {
  const pool = getAppPool();
  let clock: ControlledTestClock;
  let authService: AuthService;

  const adminEmail = 'admin.mfa@colegio.edu.pe';
  const adminPassword = 'AdminPasswordMfa2026!';
  let adminAccountId: string;

  const teacherEmail = 'docente.mfa@colegio.edu.pe';
  let teacherAccountId: string;

  const schoolId = '00000000-0000-4000-8000-000000000001';

  beforeEach(async () => {
    clock = new ControlledTestClock('2026-05-15T12:00:00.000Z');
    authService = new AuthService(pool, clock, 'test-secret-key-for-session-tokens-min-32-chars');

    // Preparar colegio
    await pool.query(
      `INSERT INTO app.schools (id, name, timezone, status)
       VALUES ($1, 'Colegio IAM MFA Test', 'America/Lima', 'ACTIVE')
       ON CONFLICT (id) DO NOTHING`,
      [schoolId]
    );

    // Limpiar cuentas y datos MFA previos
    await pool.query(
      `DELETE FROM app.account_mfa WHERE account_id IN (
         SELECT id FROM app.accounts WHERE email IN ($1, $2)
       )`,
      [adminEmail, teacherEmail]
    );
    await pool.query(
      `DELETE FROM app.mfa_enrollments WHERE account_id IN (
         SELECT id FROM app.accounts WHERE email IN ($1, $2)
       )`,
      [adminEmail, teacherEmail]
    );
    await pool.query(
      `DELETE FROM app.accounts WHERE email IN ($1, $2)`,
      [adminEmail, teacherEmail]
    );

    // 1. Crear ADMIN
    const adminHashed = authService.hashPassword(adminPassword);
    const adminRes = await pool.query(
      `INSERT INTO app.accounts (
        auth_provider, auth_subject, email, given_names, family_names, active, session_epoch, password_hash
      ) VALUES ('LOCAL', $1, $1, 'Admin', 'Seguridad', TRUE, 1, $2)
      RETURNING id`,
      [adminEmail, adminHashed]
    );
    adminAccountId = adminRes.rows[0].id;
    await pool.query(
      `INSERT INTO app.account_roles (account_id, school_id, role, valid_from)
       VALUES ($1, $2, 'ADMIN', '2026-03-01')`,
      [adminAccountId, schoolId]
    );

    // 2. Crear Docente (no requiere MFA obligatorio)
    const teacherHashed = authService.hashPassword('DocenteSeguro2026!');
    const teacherRes = await pool.query(
      `INSERT INTO app.accounts (
        auth_provider, auth_subject, email, given_names, family_names, active, session_epoch, password_hash
      ) VALUES ('LOCAL', $1, $1, 'Docente', 'PruebaMFA', TRUE, 1, $2)
      RETURNING id`,
      [teacherEmail, teacherHashed]
    );
    teacherAccountId = teacherRes.rows[0].id;
    await pool.query(
      `INSERT INTO app.account_roles (account_id, school_id, role, valid_from)
       VALUES ($1, $2, 'TEACHER', '2026-03-01')`,
      [teacherAccountId, schoolId]
    );
  });

  describe('1. Escenario Positivo (TC-IAM-04-P)', () => {
    it('ADMIN tiene mfaRequired: true; enrola MFA, verifica con código válido y obtiene sesión verificada', async () => {
      // 1. Login inicial de ADMIN
      const loginRes = await authService.login({
        email: adminEmail,
        password: adminPassword,
      });

      expect(loginRes.sessionView.mfaRequired).toBe(true);
      expect(loginRes.sessionView.mfaVerified).toBe(false);

      // 2. Iniciar setup de MFA
      const setupRes = await authService.setupMfa(loginRes.sessionToken);
      expect(setupRes.enrollmentId).toBeDefined();
      expect(setupRes.provisioningUri).toContain('otpauth://totp/');
      expect(setupRes.provisioningUri).toContain(encodeURIComponent(adminEmail));

      // 3. Generar código TOTP válido para el instante actual
      const code = await authService.generateTotpCodeForEnrollment(setupRes.enrollmentId);
      expect(code).toMatch(/^[0-9]{6}$/);

      // 4. Verificar código MFA
      const verifyRes = await authService.verifyMfa(loginRes.sessionToken, { code });
      expect(verifyRes.ack.status).toBe('OK');
      expect(verifyRes.sessionToken).toBeDefined();

      // 5. Comprobar que getMe con el nuevo token refleja mfaVerified: true
      const me = await authService.getMe(verifyRes.sessionToken);
      expect(me.mfaRequired).toBe(true);
      expect(me.mfaVerified).toBe(true);
    });

    it('Sesión con MFA verificado permite ejecutar acciones administrativas sensibles (updateAccount con roles)', async () => {
      // Login y verificación completa de MFA
      const loginRes = await authService.login({
        email: adminEmail,
        password: adminPassword,
      });
      const setupRes = await authService.setupMfa(loginRes.sessionToken);
      const code = await authService.generateTotpCodeForEnrollment(setupRes.enrollmentId);
      const verifyRes = await authService.verifyMfa(loginRes.sessionToken, { code });

      // Acción administrativa sensible protegida por ADMIN_MFA
      const updated = await authService.updateAccount(
        adminAccountId,
        teacherAccountId,
        {
          expectedVersion: 1,
          reason: 'Modificación autorizada de roles por administrador verificado con MFA',
          roles: ['TEACHER'],
          active: true,
        },
        schoolId,
        undefined,
        verifyRes.sessionToken // Token con mfaVerified = true
      );

      expect(updated.id).toBe(teacherAccountId);
      expect(updated.version).toBe(2);
    });
  });

  describe('2. Escenario Negativo (TC-IAM-04-N)', () => {
    it('Sesión sin MFA verificado es rechazada al intentar modificar roles (ADMIN_MFA)', async () => {
      // Login sin verificar MFA (mfaVerified = false)
      const loginRes = await authService.login({
        email: adminEmail,
        password: adminPassword,
      });

      // Intento de modificar roles con sesión sin MFA
      await expect(
        authService.updateAccount(
          adminAccountId,
          teacherAccountId,
          {
            expectedVersion: 1,
            reason: 'Intento de modificar roles sin segundo factor verificado',
            roles: ['TEACHER'],
            active: true,
          },
          schoolId,
          undefined,
          loginRes.sessionToken // Token con mfaVerified = false
        )
      ).rejects.toThrow(ForbiddenError);
    });

    it('Código MFA incorrecto es rechazado con AuthenticationError', async () => {
      const loginRes = await authService.login({
        email: adminEmail,
        password: adminPassword,
      });
      await authService.setupMfa(loginRes.sessionToken);

      await expect(
        authService.verifyMfa(loginRes.sessionToken, { code: '000000' })
      ).rejects.toThrow(AuthenticationError);
    });

    it('Código MFA con formato inválido falla en validación Zod', () => {
      expect(() => MfaInputSchema.parse({ code: '123' })).toThrow();
      expect(() => MfaInputSchema.parse({ code: 'abcdef' })).toThrow();
      expect(() => MfaInputSchema.parse({ code: '1234567' })).toThrow();
    });

    it('Enrolamiento MFA expirado debe ser rechazado', async () => {
      const loginRes = await authService.login({
        email: adminEmail,
        password: adminPassword,
      });
      const setupRes = await authService.setupMfa(loginRes.sessionToken);
      const code = await authService.generateTotpCodeForEnrollment(setupRes.enrollmentId);

      // Avanzar reloj 15 minutos (expiración de enrolamiento es 10 minutos)
      clock.advance(15 * 60 * 1000);

      await expect(
        authService.verifyMfa(loginRes.sessionToken, { code })
      ).rejects.toThrow(ValidationError);
    });

    it('Recuperación de contraseña (completeRecovery) NO elimina el control MFA para ADMIN', async () => {
      // 1. Solicitar y completar recuperación de cuenta de ADMIN
      const rec = await authService.requestRecovery({ email: adminEmail }, schoolId);
      expect(rec.rawToken).toBeDefined();

      const newPass = 'NuevaPasswordAdmin2026!';
      await authService.completeRecovery({
        token: rec.rawToken!,
        newPassword: newPass,
      });

      // 2. Login con la nueva contraseña
      const newLogin = await authService.login({
        email: adminEmail,
        password: newPass,
      });

      // 3. Comprobar que mfaRequired sigue siendo TRUE (no se eliminó por autoservicio)
      expect(newLogin.sessionView.mfaRequired).toBe(true);
      expect(newLogin.sessionView.mfaVerified).toBe(false);

      // 4. Intentar operar sin MFA sigue siendo rechazado
      await expect(
        authService.updateAccount(
          adminAccountId,
          teacherAccountId,
          {
            expectedVersion: 1,
            reason: 'Intento de operar tras recuperación sin pasar por MFA',
            roles: ['TEACHER'],
            active: true,
          },
          schoolId,
          undefined,
          newLogin.sessionToken
        )
      ).rejects.toThrow(ForbiddenError);
    });
  });
});
