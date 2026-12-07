import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { appPool, migrationPool, checkConnection } from '../../src/server/db/pool';
import { Migrator } from '../../src/server/db/migrator';

describe('Integración PostgreSQL 18 — T-FND-03 Fundación de Base de Datos', () => {
  const migrator = new Migrator();

  beforeAll(async () => {
    // Asegurar que las migraciones estén aplicadas antes de iniciar pruebas
    await migrator.up();
  });

  afterAll(async () => {
    await appPool.end();
    await migrationPool.end();
  });

  it('debe conectar exitosamente con el rol de aplicación sin privilegios de superusuario', async () => {
    const connected = await checkConnection(appPool);
    expect(connected).toBe(true);

    const client = await appPool.connect();
    try {
      const res = await client.query('SELECT current_user, usesuper FROM pg_user WHERE usename = current_user');
      expect(res.rows[0].current_user).toBe('asistencia_app');
      expect(res.rows[0].usesuper).toBe(false); // NO es superusuario
    } finally {
      client.release();
    }
  });

  it('debe impedir que el rol de aplicación ejecute operaciones DDL de estructura (DROP / CREATE TABLE)', async () => {
    const client = await appPool.connect();
    try {
      let threwError = false;
      try {
        await client.query('CREATE TABLE app.malicious_test (id INT)');
      } catch (err) {
        threwError = true;
        expect((err as Error).message).toMatch(/permission denied|permiso denegado/i);
      }
      expect(threwError).toBe(true);
    } finally {
      client.release();
    }
  });

  it('debe permitir al rol de aplicación realizar operaciones DML sobre entidades base (schools, accounts)', async () => {
    const client = await appPool.connect();
    try {
      // 1. Insertar escuela
      const schoolRes = await client.query(`
        INSERT INTO app.schools (name, timezone, status)
        VALUES ('Colegio Nacional San Martín', 'America/Lima', 'ACTIVE')
        RETURNING id, name, timezone, status, version
      `);
      expect(schoolRes.rows[0].name).toBe('Colegio Nacional San Martín');
      const schoolId = schoolRes.rows[0].id;

      // 2. Insertar cuenta de administrador
      const accountRes = await client.query(`
        INSERT INTO app.accounts (auth_provider, auth_subject, email, given_names, family_names)
        VALUES ('LOCAL', 'admin-01', 'admin@sanmartin.edu.pe', 'Carlos', 'Mendoza')
        RETURNING id, email
      `);
      expect(accountRes.rows[0].email).toBe('admin@sanmartin.edu.pe');
      const accountId = accountRes.rows[0].id;

      // 3. Asignar rol ADMIN
      const roleRes = await client.query(`
        INSERT INTO app.account_roles (account_id, school_id, role, valid_from)
        VALUES ($1, $2, 'ADMIN', CURRENT_DATE)
        RETURNING id, role
      `, [accountId, schoolId]);
      expect(roleRes.rows[0].role).toBe('ADMIN');

      // 4. Leer
      const checkRes = await client.query(`
        SELECT a.email, r.role, s.name as school_name
        FROM app.accounts a
        JOIN app.account_roles r ON r.account_id = a.id
        JOIN app.schools s ON s.id = r.school_id
        WHERE a.id = $1
      `, [accountId]);
      expect(checkRes.rows[0].email).toBe('admin@sanmartin.edu.pe');
      expect(checkRes.rows[0].role).toBe('ADMIN');
      expect(checkRes.rows[0].school_name).toBe('Colegio Nacional San Martín');

      // Limpieza controlada
      await client.query('DELETE FROM app.account_roles WHERE account_id = $1', [accountId]);
      await client.query('DELETE FROM app.accounts WHERE id = $1', [accountId]);
      await client.query('DELETE FROM app.schools WHERE id = $1', [schoolId]);
    } finally {
      client.release();
    }
  });

  it('debe asegurar que los eventos de auditoría son append-only para la app (permite INSERT, bloquea UPDATE y DELETE)', async () => {
    const client = await appPool.connect();
    try {
      // Insertar evento de auditoría
      const auditRes = await client.query(`
        INSERT INTO app.audit_events (action, object_type, object_id, correlation_id, reason)
        VALUES ('LOGIN', 'ACCOUNT', 'acc-123', 'corr-abc-999', 'Inicio de sesión exitoso')
        RETURNING id
      `);
      const eventId = auditRes.rows[0].id;
      expect(eventId).toBeDefined();

      // Intentar UPDATE en auditoría -> DEBE FALLAR por permisos
      let updateFailed = false;
      try {
        await client.query('UPDATE app.audit_events SET reason = \'modificado\' WHERE id = $1', [eventId]);
      } catch (err) {
        updateFailed = true;
        expect((err as Error).message).toMatch(/permission denied|permiso denegado/i);
      }
      expect(updateFailed).toBe(true);

      // Intentar DELETE en auditoría -> DEBE FALLAR por permisos
      let deleteFailed = false;
      try {
        await client.query('DELETE FROM app.audit_events WHERE id = $1', [eventId]);
      } catch (err) {
        deleteFailed = true;
        expect((err as Error).message).toMatch(/permission denied|permiso denegado/i);
      }
      expect(deleteFailed).toBe(true);
    } finally {
      client.release();
    }
  });

  it('debe verificar que el mecanismo de migraciones registra checksums sha256 inmutables', async () => {
    const statuses = await migrator.status();
    const foundation = statuses.find((s) => s.version === '001_initial_foundation');
    expect(foundation).toBeDefined();
    expect(foundation?.applied).toBe(true);

    const client = await migrationPool.connect();
    try {
      const res = await client.query('SELECT checksum FROM app.schema_migrations WHERE version = $1', ['001_initial_foundation']);
      expect(res.rows[0].checksum).toBeDefined();
      expect(res.rows[0].checksum.length).toBe(64); // SHA256 hex string
    } finally {
      client.release();
    }
  });
});
