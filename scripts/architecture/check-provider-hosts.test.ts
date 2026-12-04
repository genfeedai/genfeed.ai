import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { extractHosts, runCheckProviderHosts } from './check-provider-hosts';

const directories: string[] = [];

function sourceTree(files: Record<string, string>): string {
  const root = mkdtempSync(path.join(tmpdir(), 'provider-hosts-'));
  directories.push(root);
  for (const [name, content] of Object.entries(files)) {
    const target = path.join(root, name);
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(target, content);
  }
  return root;
}

const REASON = 'Planned twin in a later issue of the epic.';

afterEach(() => {
  for (const directory of directories.splice(0)) {
    rmSync(directory, { force: true, recursive: true });
  }
});

describe('extractHosts', () => {
  const templateLiteral = ['`https://$', '{host}/path`;'].join('');

  it('reads hosts from http, https and websocket literals and ignores templates', () => {
    expect(
      extractHosts(
        `fetch('https://API.Example.io/v1'); new WebSocket('wss://stream.example.io/x'); ${templateLiteral}`,
      ).sort(),
    ).toEqual(['api.example.io', 'stream.example.io']);
  });
});

describe('provider host guard', () => {
  it('fails a new host with no twin and no baseline entry, naming the file and host', async () => {
    const rootDir = sourceTree({
      'apps/server/api/src/new.service.ts':
        "const url = 'https://api.brandnew.io/v1';",
    });

    const result = await runCheckProviderHosts({
      baseline: { hosts: {} },
      rootDir,
      twinHosts: [],
    });

    expect(result.violations).toMatchObject([
      {
        file: 'apps/server/api/src/new.service.ts',
        host: 'api.brandnew.io',
        kind: 'unlisted-host',
      },
    ]);
    expect(result.violations[0]?.message).toContain('api.brandnew.io');
    expect(result.violations[0]?.message).toContain(
      'apps/server/api/src/new.service.ts',
    );
  });

  it('accepts a host a twin serves, including a wildcard host', async () => {
    const rootDir = sourceTree({
      'packages/services/src/a.ts':
        "const a = 'https://api.stripe.com/v1'; const b = 'https://eu.storage.example.io';",
    });

    const result = await runCheckProviderHosts({
      baseline: { hosts: {} },
      rootDir,
      twinHosts: ['api.stripe.com', '*.storage.example.io'],
    });

    expect(result.violations).toEqual([]);
  });

  it('accepts a baselined host that still appears in source', async () => {
    const rootDir = sourceTree({
      'packages/services/src/a.ts': "const a = 'https://api.later.io';",
    });

    const result = await runCheckProviderHosts({
      baseline: { hosts: { 'api.later.io': REASON } },
      rootDir,
      twinHosts: [],
    });

    expect(result.violations).toEqual([]);
  });

  it('requires the baseline entry to go once a twin serves the host', async () => {
    const rootDir = sourceTree({
      'packages/services/src/a.ts': "const a = 'https://api.later.io';",
    });

    const result = await runCheckProviderHosts({
      baseline: { hosts: { 'api.later.io': REASON } },
      rootDir,
      twinHosts: ['api.later.io'],
    });

    expect(result.violations).toMatchObject([
      { host: 'api.later.io', kind: 'twinned-baseline' },
    ]);
  });

  it('requires a baseline entry to go once the host leaves the source', async () => {
    const rootDir = sourceTree({
      'packages/services/src/a.ts': 'export const a = 1;',
    });

    const result = await runCheckProviderHosts({
      baseline: { hosts: { 'api.gone.io': REASON } },
      rootDir,
      twinHosts: [],
    });

    expect(result.violations).toMatchObject([
      { host: 'api.gone.io', kind: 'stale-baseline' },
    ]);
  });

  it('refuses a baseline entry without a real reason', async () => {
    const rootDir = sourceTree({
      'packages/services/src/a.ts': "const a = 'https://api.later.io';",
    });

    const result = await runCheckProviderHosts({
      baseline: { hosts: { 'api.later.io': 'todo' } },
      rootDir,
      twinHosts: [],
    });

    expect(result.violations).toMatchObject([
      { host: 'api.later.io', kind: 'weak-reason' },
    ]);
  });

  it('ignores Genfeed hosts, placeholders, tests, seeds and browser-only packages', async () => {
    const rootDir = sourceTree({
      'apps/server/api/src/a.service.ts':
        "const own = 'https://api.genfeed.ai'; const demo = 'https://example.com'; const t = 'https://x.invalid';",
      'apps/server/api/src/a.service.spec.ts': "'https://api.only-in-tests.io'",
      'apps/server/api/src/seeds/a.ts': "'https://api.seed-data.io'",
      'apps/server/api/test/b.ts': "'https://api.test-helper.io'",
      'packages/ui/src/link.ts': "'https://docs.browser-only.io'",
    });

    const result = await runCheckProviderHosts({
      baseline: { hosts: {} },
      rootDir,
      twinHosts: [],
    });

    expect(result.violations).toEqual([]);
  });
});
