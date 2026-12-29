import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { reply, resource, serveApi } from '../support/fake-api';
import { runGf, saveProfile } from '../support/run-gf';

const identity = {
  organization: { id: 'org-1', name: 'Org' },
  scopes: ['posts:read', 'posts:write'],
  user: { email: 'user@example.com', id: 'user-1', name: 'User' },
};

describe('gf whoami', () => {
  let accountStatus: number;
  let brandStatus: number;

  beforeEach(async () => {
    accountStatus = 200;
    brandStatus = 200;
    await saveProfile({ activeBrand: 'brand-1' });
    serveApi(({ path }) => {
      if (path === '/auth/whoami') {
        return accountStatus === 200
          ? reply({ data: identity })
          : reply({ message: 'This key was revoked' }, { status: accountStatus });
      }
      if (path === '/brands/brand-1') {
        return brandStatus === 200
          ? reply({ data: resource('brand', { id: 'brand-1', label: 'Brand one' }) })
          : reply({ message: 'Brand unavailable' }, { status: brandStatus });
      }
      return undefined;
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it('shows who is signed in, where, and with which rights', async () => {
    const { stdout } = await runGf('whoami');

    expect(stdout).toContain('Logged in as User');
    expect(stdout).toMatch(/Email.*user@example\.com/);
    expect(stdout).toMatch(/Organization.*Org/);
    expect(stdout).toMatch(/Scopes.*posts:read, posts:write/);
    expect(stdout).toMatch(/Active Brand.*Brand one/);
  });

  it('prints the same as JSON', async () => {
    expect(JSON.parse((await runGf('whoami', '--json')).stdout)).toEqual({
      activeBrand: { id: 'brand-1', label: 'Brand one' },
      ...identity,
    });
  });

  it('exits with the reason when the key is refused', async () => {
    accountStatus = 401;

    const run = await runGf('whoami', '--json');

    expect(run).toMatchObject({ exitCode: 1, stdout: '' });
    expect(run.stderr).toContain('This key was revoked');
    expect(run.stderr).toContain('gf login');
  });

  it('does not hide a brand that may not be read', async () => {
    brandStatus = 403;

    const run = await runGf('whoami', '--json');

    expect(run).toMatchObject({ exitCode: 1, stdout: '' });
    expect(run.stderr).toContain('Brand unavailable');
  });

  it('says the chosen brand is gone when it no longer exists', async () => {
    brandStatus = 404;

    expect((await runGf('whoami')).stdout).toMatch(/Active Brand.*not found/);
    expect(JSON.parse((await runGf('whoami', '--json')).stdout)).toMatchObject({
      activeBrand: null,
    });
  });

  it('says that no brand is chosen', async () => {
    await saveProfile({});

    expect((await runGf('whoami')).stdout).toMatch(/Active Brand.*none/);
  });
});
