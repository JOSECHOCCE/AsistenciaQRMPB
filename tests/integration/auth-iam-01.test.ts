import { describe, it, expect, beforeEach } from 'vitest';
import { getAppPool } from '../../src/server/db/pool.js';
import { ControlledTestClock } from '../../src/server/utils/clock.js';
import { AuthService } from '../../src/server/auth/auth_service.js';
import { LoginInputSchema } from '../../src/server/contracts/dtos/auth.js';
import {
  AuthenticationError,
  ForbiddenError,
  ValidationError,
} from '../../src/server/contracts/errors.js';

describe('T-IAM-01: Autenticación y Sesión Individual (RF-IAM-01, TC-IAM-01-P/N)', () => {
  const pool = getAppPool();
  let clock: ControlledTestClock;
  let authService: AuthService;

  const testEmail = 'profesor.prueba@colegio.edu.pe';
  const testPassword = 'PasswordSegura2026!';
  let testAccountId: string;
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

    // Limpiar y preparar cuenta de prueba con contraseña hasheada
    await pool.query(`DELETE FROM app.accounts WHERE email = $1`, [testEmail]);

    const hashedPassword = authService.hashPassword(testPassword);
    const accRes = await pool.query(
      `INSERT INTO app.accounts (
        auth_provider, auth_subject, email, given_names, family_names, active, session_epoch, password_hash
      ) VALUES ('LOCAL', $1, $1, 'Docente', 'Prueba', TRUE, 1, $2)
      RETURNING id`,
      [testEmail, hashedPassword]
    );
    testAccountId = accRes.rows[0].id;

    // Asignar rol TEACHER válido
    await pool.query(
      `INSERT INTO app.account_roles (account_id, school_id, role, valid_from)
       VALUES ($1, $2, 'TEACHER', '2026-03-01')
       ON CONFLICT DO NOTHING`,
      [testAccountId, schoolId]
    );
  });

  describe('1. Escenario Positivo (TC-IAM-01-P)', () => {
    it('login con credenciales válidas debe retornar SessionView conforme al contrato y token firmado', async () => {
      const loginPayload = {
        email: testEmail,
        password: testPassword,
      };

      // Validar DTO con Zod
      const validated = LoginInputSchema.parse(loginPayload);
      const result = await authService.login(validated);

      expect(result.sessionView).toBeDefined();
      expect(result.sessionView.accountId).toBe(testAccountId);
      expect(result.sessionView.roles).toContain('TEACHER');
      expect(result.sessionView.mfaRequired).toBe(false);
      expect(result.sessionView.mfaVerified).toBe(false);
      expect(result.sessionView.expiresAt).toBeDefined();
      expect(typeof result.sessionToken).toBe('string');
    });

    it('getMe con token de sesión válido debe devolver SessionView sin exponer contraseñas', async () => {
      const { sessionToken } = await authService.login({
        email: testEmail,
        password: testPassword,
      });

      const me = await authService.getMe(sessionToken);

      expect(me.accountId).toBe(testAccountId);
      expect(me.roles).toContain('TEACHER');
      // No contiene campos sensibles
      expect((me as Record<string, unknown>).password_hash).toBeUndefined();
      expect((me as Record<string, unknown>).password).toBeUndefined();
    });

    it('logout debe invalidar la sesión y revocar accesos posteriores', async () => {
      const { sessionToken } = await authService.login({
        email: testEmail,
        password: testPassword,
      });

      // Verificar que getMe funciona antes de logout
      const meBefore = await authService.getMe(sessionToken);
      expect(meBefore.accountId).toBe(testAccountId);

      // Ejecutar logout
      const ack = await authService.logout(sessionToken);
      expect(ack.status).toBe('OK');

      // Intentar getMe después de logout debe fallar con 401 UNAUTHORIZED
      await expect(authService.getMe(sessionToken)).rejects.toThrow(AuthenticationError);
    });
  });

  describe('2. Escenario Negativo (TC-IAM-01-N)', () => {
    it('login con contraseña incorrecta debe fallar con 401 UNAUTHORIZED', async () => {
      await expect(
        authService.login({
          email: testEmail,
          password: 'PasswordIncorrecta!',
        })
      ).rejects.toThrow(AuthenticationError);
    });

    it('login con email inexistente debe fallar con 401 sin enumerar cuentas', async () => {
      try {
        await authService.login({
          email: 'no.existe@colegio.edu.pe',
          password: 'PasswordCualquiera123!',
        });
        expect.unreachable('Debe lanzar AuthenticationError');
      } catch (err) {
        expect(err instanceof AuthenticationError).toBe(true);
        // Mensaje genérico seguro que no revela existencia de cuenta
        expect((err as AuthenticationError).message).toBe('Credenciales inválidas');
      }
    });

    it('login con cuenta suspendida/desactivada (active = false) debe fallar con 403 FORBIDDEN', async () => {
      await pool.query(`UPDATE app.accounts SET active = FALSE WHERE id = $1`, [testAccountId]);

      await expect(
        authService.login({
          email: testEmail,
          password: testPassword,
        })
      ).rejects.toThrow(ForbiddenError);
    });

    it('getMe con token alterado o con firma HMAC inválida debe fallar con 401 UNAUTHORIZED', async () => {
      const { sessionToken } = await authService.login({
        email: testEmail,
        password: testPassword,
      });

      const tamperedToken = sessionToken.slice(0, -4) + 'abcd';
      await expect(authService.getMe(tamperedToken)).rejects.toThrow(AuthenticationError);
    });

    it('getMe con token expirado debe fallar con 401 UNAUTHORIZED', async () => {
      const { sessionToken } = await authService.login({
        email: testEmail,
        password: testPassword,
      });

      // Avanzar el reloj 9 horas (la sesión expira a las 8 horas)
      clock.advance(9 * 60 * 60 * 1000);

      await expect(authService.getMe(sessionToken)).rejects.toThrow(AuthenticationError);
    });

    it('incrementar session_epoch en la BD debe invalidar inmediatamente todas las sesiones existentes', async () => {
      const { sessionToken } = await authService.login({
        email: testEmail,
        password: testPassword,
      });

      // Sesión válida antes del cambio de epoch
      const meBefore = await authService.getMe(sessionToken);
      expect(meBefore.accountId).toBe(testAccountId);

      // Incrementar epoch para forzar cierre de sesión en todos los dispositivos
      await pool.query(
        `UPDATE app.accounts SET session_epoch = session_epoch + 1 WHERE id = $1`,
        [testAccountId]
      );

      // Sesión previa debe ser rechazada inmediatamente
      await expect(authService.getMe(sessionToken)).rejects.toThrow(AuthenticationError);
    });

    it('payload de login malformado o con campos adicionales debe ser rechazado por LoginInputSchema', () => {
      // Falta password
      expect(() => LoginInputSchema.parse({ email: testEmail })).toThrow();
      // Email inválido
      expect(() => LoginInputSchema.parse({ email: 'no-es-email', password: '123' })).toThrow();
      // Campos no permitidos (.strict())
      expect(() =>
        LoginInputSchema.parse({
          email: testEmail,
          password: testPassword,
          extraField: 'hacker',
        })
      ).toThrow();
    });
  });
});
