import { randomUUID } from 'node:crypto';
import { NextRequest } from 'next/server';
import { beforeAll, describe, expect, it } from 'vitest';
import { getAppPool } from '../../src/server/db/pool.js';
import { SystemClock } from '../../src/server/utils/clock.js';
import { AuthService } from '../../src/server/auth/auth_service.js';
import {
  OperationService,
  computeCanonicalRequestHash,
} from '../../src/server/operations/operation_service.js';
import { OperationSchema } from '../../src/server/contracts/dtos/operation.js';
import { GET } from '../../src/app/api/v1/operations/[operationKey]/route.js';

describe('T-OPS-02: Endpoint HTTP GET /api/v1/operations/[operationKey]', () => {
  const pool = getAppPool();
  const clock = new SystemClock();
  const secret = 'synthetic-ops02-http-signing-secret-123456';
  process.env.SESSION_SECRET = secret;
  const authService = new AuthService(pool, clock, secret);
  const operationService = new OperationService(pool, clock, authService);

  let ownerAccountId: string;
  let otherAccountId: string;
  let ownerSessionToken: string;
  let otherSessionToken: string;
  let schoolId: string;

  beforeAll(async () => {
    schoolId = randomUUID();
    ownerAccountId = randomUUID();
    otherAccountId = randomUUID();

    await pool.query(`INSERT INTO app.schools (id, name) VALUES ($1, 'OPS-02 HTTP School')`, [
      schoolId,
    ]);

    for (const [id, email] of [
      [ownerAccountId, `${ownerAccountId}@ops02-http.example.test`],
      [otherAccountId, `${otherAccountId}@ops02-http.example.test`],
    ]) {
      await pool.query(
        `INSERT INTO app.accounts (id, auth_subject, email, given_names, family_names, password_hash)
         VALUES ($1, $2, $2, 'Synthetic', 'HTTP', $3)`,
        [id, email, authService.hashPassword('Ops02Password123!')]
      );
    }

    const ownerLogin = await authService.login({
      email: `${ownerAccountId}@ops02-http.example.test`,
      password: 'Ops02Password123!',
    });
    ownerSessionToken = ownerLogin.sessionToken;

    const otherLogin = await authService.login({
      email: `${otherAccountId}@ops02-http.example.test`,
      password: 'Ops02Password123!',
    });
    otherSessionToken = otherLogin.sessionToken;
  });

  function createRequest(
    pathKey: string,
    query = '?operationName=testOp',
    token?: string,
    correlationId?: string
  ): NextRequest {
    const url = `http://localhost:3000/api/v1/operations/${pathKey}${query}`;
    const headers = new Headers();
    if (token) {
      headers.set('cookie', `school_session=${token}`);
    }
    if (correlationId) {
      headers.set('x-correlation-id', correlationId);
    }
    return new NextRequest(url, { headers });
  }

  it('devuelve 401 UNAUTHORIZED si la cookie de sesión no está presente', async () => {
    const key = randomUUID();
    const req = createRequest(key, '?operationName=testOp');
    const res = await GET(req, { params: Promise.resolve({ operationKey: key }) });

    expect(res.status).toBe(401);
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    const body = await res.json();
    expect(body.error.code).toBe('UNAUTHORIZED');
  });

  it('devuelve 401 UNAUTHORIZED si la cookie de sesión es inválida o fue manipulada', async () => {
    const key = randomUUID();
    const req = createRequest(key, '?operationName=testOp', 'tampered-token-value');
    const res = await GET(req, { params: Promise.resolve({ operationKey: key }) });

    expect(res.status).toBe(401);
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    const body = await res.json();
    expect(body.error.code).toBe('UNAUTHORIZED');
  });

  it('devuelve 200 OK con Operation según OpenAPI para el OWNER de una operación SUCCEEDED', async () => {
    const idempotencyKey = randomUUID();
    const operationName = 'confirmGateScan';
    const resourceId = randomUUID();
    const hash = computeCanonicalRequestHash({ qr: 'scan-data' });

    await operationService.reserveOperation(pool, {
      actorId: ownerAccountId,
      operationName,
      idempotencyKey,
      requestHash: hash,
    });
    await operationService.completeOperation(pool, {
      actorId: ownerAccountId,
      operationName,
      idempotencyKey,
      httpStatus: 201,
      resourceId,
      responseBody: { status: 'OK', resourceId, version: 1 },
    });

    const customCorrelation = randomUUID();
    const req = createRequest(
      idempotencyKey,
      `?operationName=${operationName}`,
      ownerSessionToken,
      customCorrelation
    );
    const res = await GET(req, { params: Promise.resolve({ operationKey: idempotencyKey }) });

    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    expect(res.headers.get('x-correlation-id')).toBe(customCorrelation);

    const body = await res.json();
    expect(OperationSchema.parse(body)).toBeTruthy();
    expect(body.operationKey).toBe(idempotencyKey);
    expect(body.operationName).toBe(operationName);
    expect(body.status).toBe('SUCCEEDED');
    expect(body.resourceId).toBe(resourceId);
    expect(body.httpStatus).toBe(201);
    expect(body.safeResult).toEqual({
      status: 'OK',
      resourceId,
      version: 1,
    });
  });

  it('devuelve 200 OK con status PENDING y safeResult null para una operación en curso', async () => {
    const idempotencyKey = randomUUID();
    const operationName = 'inFlightOp';
    const hash = computeCanonicalRequestHash({ action: 'pending-action' });

    await operationService.reserveOperation(pool, {
      actorId: ownerAccountId,
      operationName,
      idempotencyKey,
      requestHash: hash,
    });

    const req = createRequest(idempotencyKey, `?operationName=${operationName}`, ownerSessionToken);
    const res = await GET(req, { params: Promise.resolve({ operationKey: idempotencyKey }) });

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.status).toBe('PENDING');
    expect(body.safeResult).toBeNull();
  });

  it('devuelve 403 FORBIDDEN si el usuario autenticado no es el OWNER de la operación', async () => {
    const idempotencyKey = randomUUID();
    const operationName = 'ownerOnlyAction';
    const hash = computeCanonicalRequestHash({ private: 'yes' });

    await operationService.reserveOperation(pool, {
      actorId: ownerAccountId,
      operationName,
      idempotencyKey,
      requestHash: hash,
    });

    const req = createRequest(idempotencyKey, `?operationName=${operationName}`, otherSessionToken);
    const res = await GET(req, { params: Promise.resolve({ operationKey: idempotencyKey }) });

    expect(res.status).toBe(403);
    const body = await res.json();
    expect(body.error.code).toBe('FORBIDDEN');
  });

  it('devuelve 404 NOT_FOUND si la operación no existe', async () => {
    const nonExistentKey = randomUUID();
    const req = createRequest(nonExistentKey, '?operationName=testOp', ownerSessionToken);
    const res = await GET(req, { params: Promise.resolve({ operationKey: nonExistentKey }) });

    expect(res.status).toBe(404);
    const body = await res.json();
    expect(body.error.code).toBe('NOT_FOUND');
  });

  it('devuelve 422 VALIDATION_ERROR si el parámetro operationKey de la ruta no es UUID', async () => {
    const req = createRequest('invalid-uuid', '?operationName=testOp', ownerSessionToken);
    const res = await GET(req, { params: Promise.resolve({ operationKey: 'invalid-uuid' }) });

    expect(res.status).toBe(422);
    const body = await res.json();
    expect(body.error.code).toBe('VALIDATION_ERROR');
  });

  it('devuelve 422 VALIDATION_ERROR si falta operationName o está vacío', async () => {
    const key = randomUUID();
    const req1 = createRequest(key, '', ownerSessionToken);
    const res1 = await GET(req1, { params: Promise.resolve({ operationKey: key }) });
    expect(res1.status).toBe(422);

    const req2 = createRequest(key, '?operationName=', ownerSessionToken);
    const res2 = await GET(req2, { params: Promise.resolve({ operationKey: key }) });
    expect(res2.status).toBe(422);
  });

  it('devuelve 422 VALIDATION_ERROR ante parámetros de consulta inesperados o duplicados', async () => {
    const key = randomUUID();
    const reqUnexpected = createRequest(
      key,
      '?operationName=testOp&unexpectedParam=123',
      ownerSessionToken
    );
    const resUnexpected = await GET(reqUnexpected, {
      params: Promise.resolve({ operationKey: key }),
    });
    expect(resUnexpected.status).toBe(422);

    const reqDuplicate = createRequest(
      key,
      '?operationName=testOp1&operationName=testOp2',
      ownerSessionToken
    );
    const resDuplicate = await GET(reqDuplicate, {
      params: Promise.resolve({ operationKey: key }),
    });
    expect(resDuplicate.status).toBe(422);
  });
});
