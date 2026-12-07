import { describe, expect, it } from 'vitest';
import { readIdentityMailConfig } from '../../src/server/auth/identity_mail_config.js';
import { parseMailWorkerArgs } from '../../tools/identity_mail_worker.js';

const environment = {
  NODE_ENV: 'development', APP_URL: 'http://localhost:3000', IDENTITY_MAIL_ENABLED: 'true',
  IDENTITY_MAIL_KEY: Buffer.alloc(32, 7).toString('base64'), SMTP_HOST: '127.0.0.1',
  SMTP_PORT: '2525', SMTP_TLS_MODE: 'local', SMTP_FROM: 'access@example.test',
};
describe('identity mail configuration and worker interface', () => {
  it('stays unavailable until explicitly enabled and accepts complete loopback configuration', () => {
    expect(readIdentityMailConfig({})).toBeUndefined();
    expect(readIdentityMailConfig({ ...environment, IDENTITY_MAIL_ENABLED: 'false' })).toBeUndefined();
    expect(readIdentityMailConfig(environment)?.host).toBe('127.0.0.1');
  });
  it('requires authenticated encryption and canonical application origin without leaking invalid values', () => {
    for (const invalid of [
      { IDENTITY_MAIL_KEY: 'private-invalid-key' }, { APP_URL: 'http://external.example.test' },
      { APP_URL: 'https://user:private@example.test' }, { SMTP_FROM: 'a@example.test\r\nBcc:private@example.test' },
      { SMTP_PORT: '2525garbage' }, { SMTP_PASSWORD: 'private-password', SMTP_USER: '' },
    ]) {
      expect(() => readIdentityMailConfig({ ...environment, ...invalid })).toThrow();
      try { readIdentityMailConfig({ ...environment, ...invalid }); }
      catch (error) { expect(String(error)).not.toContain('private-'); }
    }
  });
  it('enforces verified TLS outside explicit development loopback and supports institutional STARTTLS', () => {
    expect(() => readIdentityMailConfig({ ...environment, NODE_ENV: 'production' })).toThrow();
    expect(() => readIdentityMailConfig({ ...environment, SMTP_HOST: 'external.example.test' })).toThrow();
    const config = readIdentityMailConfig({ ...environment, NODE_ENV: 'production', APP_URL: 'https://school.example.test', SMTP_HOST: 'smtp.example.test', SMTP_PORT: '587', SMTP_TLS_MODE: 'starttls', SMTP_USER: 'synthetic', SMTP_PASSWORD: 'synthetic-password' });
    expect(config?.tlsMode).toBe('starttls');
  });
  it('implements help, once, limit and polling flags and rejects unknown or ignored options', () => {
    expect(parseMailWorkerArgs(['--help']).help).toBe(true);
    expect(parseMailWorkerArgs(['--once', '--limit', '2', '--poll-ms', '1000'])).toEqual({ help: false, once: true, limit: 2, pollMs: 1000 });
    for (const args of [['--unknown'], ['--limit'], ['--limit', '0'], ['--limit', '2x'], ['--poll-ms', '20']]) expect(() => parseMailWorkerArgs(args)).toThrow();
  });
});
