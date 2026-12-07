import { it, expect, vi } from 'vitest';
it('independent: seed refuses remote connection strings before any database query', async () => {
    vi.stubEnv('NODE_ENV', 'development');
    vi.doMock('@next/env', () => ({ default: { loadEnvConfig: vi.fn() } }));
    const query = vi.fn(async () => { throw Error('REMOTE_QUERY_ATTEMPTED'); });
    vi.doMock('../../src/server/db/pool.js', () => ({ getAppPool: () => ({ options: { connectionString: 'postgresql://synthetic:synthetic@remote.invalid:5432/synthetic' }, query }) }));
    vi.doMock('node:fs/promises', () => ({ readFile: async () => { throw Object.assign(Error('missing'), { code: 'ENOENT' }); }, mkdir: vi.fn(), writeFile: vi.fn() }));
    await expect(import('../../tools/seed_local_demos.js')).rejects.toThrow('loopback PostgreSQL');
    expect(query).not.toHaveBeenCalled();
});
it('independent: production refuses provisioning before database access', async () => {
    vi.resetModules();
    vi.stubEnv('NODE_ENV', 'production');
    vi.doMock('@next/env', () => ({ default: { loadEnvConfig: vi.fn() } }));
    await expect(import('../../tools/seed_local_demos.js')).rejects.toThrow('only in local development');
});
