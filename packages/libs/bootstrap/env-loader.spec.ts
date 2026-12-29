import { EventEmitter } from 'node:events';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Controller, Get, Module, Req } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Request } from 'express';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  bootstrap,
  type ServiceShellOptions,
  setupServiceShell,
} from './env-loader';

describe('bootstrap', () => {
  const originalDirectory = process.cwd();
  const originalMaxListeners = EventEmitter.defaultMaxListeners;
  const originalProcessMaxListeners = process.getMaxListeners();
  let root: string;

  /** Every file sets WINNER to its own name, and one variable of its own. */
  function writeEnvFiles(...files: string[]) {
    files.forEach((file, index) => {
      writeFileSync(
        path.join(root, file),
        `ENV_LOADER_WINNER=${file}\nENV_LOADER_FILE_${index}=${file}\n`,
      );
    });
  }

  function loadedFiles(): string[] {
    return Object.entries(process.env)
      .filter(([key]) => key.startsWith('ENV_LOADER_FILE_'))
      .map(([, file]) => file ?? '')
      .sort();
  }

  beforeEach(() => {
    root = mkdtempSync(path.join(tmpdir(), 'env-loader-'));
    mkdirSync(path.join(root, 'apps/server/api'), { recursive: true });
    // Services start from apps/server.
    process.chdir(path.join(root, 'apps/server'));
    vi.stubEnv('SERVICE_NAME', undefined);
  });

  afterEach(() => {
    for (const key of Object.keys(process.env)) {
      if (key.startsWith('ENV_LOADER_')) delete process.env[key];
    }
    vi.unstubAllEnvs();
    process.chdir(originalDirectory);
    rmSync(root, { force: true, recursive: true });
    EventEmitter.defaultMaxListeners = originalMaxListeners;
    process.setMaxListeners(originalProcessMaxListeners);
  });

  const LOCAL = [
    'apps/server/api/.env.local',
    'apps/server/api/.env',
    '.env.local',
    '.env',
  ];
  const deployed = (env: string) => [
    `apps/server/api/.env.${env}`,
    `.env.${env}`,
  ];

  it.each([
    ['production', deployed('production')],
    ['staging', deployed('staging')],
    ['test', deployed('test')],
    ['development', LOCAL],
    [undefined, LOCAL],
  ])('reads only the files of NODE_ENV %s', (env, files) => {
    vi.stubEnv('NODE_ENV', env);
    writeEnvFiles(
      ...LOCAL,
      ...['production', 'staging', 'test'].flatMap(deployed),
    );

    bootstrap({ app: 'api' });

    expect(loadedFiles()).toEqual([...files].sort());
    expect(process.env.ENV_LOADER_WINNER).toBe(files[0]);
  });

  it.each(LOCAL.map((file, index) => [file, LOCAL.slice(index)] as const))(
    'takes a value from %s before the files after it',
    (winner, present) => {
      vi.stubEnv('NODE_ENV', 'development');
      writeEnvFiles(...present);

      bootstrap({ app: 'api' });

      expect(process.env.ENV_LOADER_WINNER).toBe(winner);
    },
  );

  it('never overrides a value the machine already sets', () => {
    vi.stubEnv('NODE_ENV', 'development');
    vi.stubEnv('ENV_LOADER_WINNER', 'machine');
    writeEnvFiles(...LOCAL);

    bootstrap({ app: 'api' });

    expect(process.env.ENV_LOADER_WINNER).toBe('machine');
  });

  it('names the service after the app unless a name is configured', () => {
    vi.stubEnv('NODE_ENV', 'test');
    bootstrap({ app: 'notifications' });
    expect(process.env.SERVICE_NAME).toBe('notifications');

    vi.stubEnv('SERVICE_NAME', undefined);
    writeFileSync(
      path.join(root, 'apps/server/api/.env.test'),
      'SERVICE_NAME=custom-label\n',
    );
    bootstrap({ app: 'api' });
    expect(process.env.SERVICE_NAME).toBe('custom-label');
  });

  it('raises the max listener limits', () => {
    vi.stubEnv('NODE_ENV', 'test');

    bootstrap({ app: 'api', maxListeners: 77 });

    expect(EventEmitter.defaultMaxListeners).toBe(77);
    expect(process.getMaxListeners()).toBe(77);
  });
});

@Controller()
class ClientAddressController {
  @Get('address')
  read(@Req() request: Request) {
    return { address: request.ip };
  }

  @Get('broken')
  fail() {
    throw new Error('This page is broken.');
  }
}

@Module({ controllers: [ClientAddressController] })
class ShellModule {}

describe('setupServiceShell', () => {
  let app: NestExpressApplication | undefined;

  /** Starts a real service with the shell and returns its address. */
  async function startService(options?: ServiceShellOptions): Promise<string> {
    app = await NestFactory.create<NestExpressApplication>(ShellModule, {
      logger: false,
    });
    setupServiceShell(app, options);
    await app.listen(0, '127.0.0.1');
    const { port } = app.getHttpServer().address() as AddressInfo;
    return `http://127.0.0.1:${port}`;
  }

  /** The address the service sees for a client behind two proxies. */
  async function clientAddress(options?: ServiceShellOptions) {
    const url = await startService(options);
    const response = await fetch(`${url}/address`, {
      headers: { 'x-forwarded-for': '203.0.113.9, 10.0.0.7' },
    });
    return ((await response.json()) as { address: string }).address;
  }

  beforeEach(() => {
    vi.stubEnv('GENFEED_CLOUD', 'false');
    vi.stubEnv('TRUST_PROXY', '');
  });

  afterEach(async () => {
    await app?.close();
    app = undefined;
    vi.unstubAllEnvs();
  });

  it('trusts the load balancer in the cloud', async () => {
    vi.stubEnv('GENFEED_CLOUD', 'true');

    expect(await clientAddress()).toBe('10.0.0.7');
  });

  it('trusts no forwarded header on self-host by default', async () => {
    expect(await clientAddress()).toBe('127.0.0.1');
  });

  it('trusts the proxies TRUST_PROXY names', async () => {
    vi.stubEnv('TRUST_PROXY', 'loopback, 10.0.0.0/8');

    expect(await clientAddress()).toBe('203.0.113.9');
  });

  it('lets a service set its own proxy depth', async () => {
    expect(await clientAddress({ trustProxy: 2 })).toBe('203.0.113.9');
  });

  it('redirects each configured path to the target', async () => {
    const url = await startService({
      redirectPaths: ['/', '/docs'],
      redirectTarget: '/v1/health',
    });

    for (const from of ['/', '/docs']) {
      const response = await fetch(`${url}${from}`, { redirect: 'manual' });
      expect(response.status).toBe(302);
      expect(response.headers.get('location')).toBe('/v1/health');
    }
  });

  it('redirects nothing without a target', async () => {
    const url = await startService();

    expect((await fetch(url, { redirect: 'manual' })).status).toBe(404);
  });

  it('reports a failed request to the sink under the service name', async () => {
    vi.stubEnv('SERVICE_NAME', 'files');
    const events: Record<string, unknown>[] = [];
    const url = await startService({
      wideEventSink: {
        error: () => {},
        wideEvent: (event) => {
          events.push({ ...event });
        },
      },
    });

    // Successful requests are sampled, so only a failure is always reported.
    await fetch(`${url}/broken`);

    await vi.waitFor(() => expect(events).toHaveLength(1));
    expect(events[0]).toMatchObject({
      method: 'GET',
      service: 'files',
      status_code: 500,
    });
  });
});
