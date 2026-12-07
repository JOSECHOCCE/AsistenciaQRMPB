import { afterEach, describe, expect, it, vi } from 'vitest';
import { GET } from '../../src/app/login/route.js';
afterEach(() => vi.unstubAllEnvs());
describe('local login canonical entry', () => {
  it('redirects the loopback alias to the configured canonical local origin before credentials are entered', async () => {
    vi.stubEnv('NODE_ENV','development'); vi.stubEnv('APP_URL','http://localhost:3000');
    const result = await GET(new Request('http://localhost:3000/login',{headers:{Host:'127.0.0.1:3000'}}));
    expect(result.status).toBe(307);
    expect(result.headers.get('location')).toBe('http://localhost:3000/login');
    expect(result.headers.get('set-cookie')).toBeNull();
  });
  it('keeps canonical entry and production behavior unchanged', async () => {
    vi.stubEnv('NODE_ENV','development'); vi.stubEnv('APP_URL','http://localhost:3000');
    expect((await GET(new Request('http://localhost:3000/login',{headers:{Host:'localhost:3000'}}))).status).toBe(200);
    vi.stubEnv('NODE_ENV','production');
    expect((await GET(new Request('http://127.0.0.1:3000/login',{headers:{Host:'127.0.0.1:3000'}}))).status).toBe(200);
  });
  it('does not turn a foreign host or different port into a trusted origin', async () => {
    vi.stubEnv('NODE_ENV','development'); vi.stubEnv('APP_URL','http://localhost:3000');
    for (const host of ['evil.example.test:3000','127.0.0.1:4000']) expect((await GET(new Request('http://localhost:3000/login',{headers:{Host:host}}))).status).toBe(200);
  });
});
