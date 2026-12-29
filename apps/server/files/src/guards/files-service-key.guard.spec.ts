import { ConfigService } from '@files/config/config.service';
import { FilesStorageController } from '@files/controllers/files-storage.controller';
import { FILES_SERVICE_KEY_GUARD_PROVIDER } from '@files/guards/files-service-key.guard';
import { S3Service } from '@files/services/s3/s3.service';
import { UploadService } from '@files/services/upload/upload.service';
import { signFilesUploadToken } from '@libs/auth/files-upload-token';
import { HealthController } from '@libs/health/health.controller';
import { LoggerService } from '@libs/logger/logger.service';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';

const deployment = vi.hoisted(() => ({ isSelfHosted: false }));
vi.mock('@genfeedai/config', async (original) => ({
  ...(await original<Record<string, unknown>>()),
  isSelfHostedDeployment: () => deployment.isSelfHosted,
}));

const SERVICE_KEY = 'files-service-key';
const env: { isDevelopment: boolean; serviceKey: string | undefined } = {
  isDevelopment: false,
  serviceKey: SERVICE_KEY,
};

const DELETE_BODY = { storageKey: 'ingredients/images/a.png' };
const UPLOAD_BODY = {
  key: 'a.png',
  source: { contentType: 'image/png', data: 'aGVsbG8=', type: 'base64' },
  type: 'images',
};

/**
 * Drives real HTTP requests through the files app's global guard: every
 * route needs the service key in `x-api-key`, health stays public, and only
 * the self-hosted upload also accepts a signed upload token.
 */
describe('FilesServiceKeyGuard over HTTP', () => {
  let app: INestApplication;
  let baseUrl: string;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [HealthController, FilesStorageController],
      providers: [
        FILES_SERVICE_KEY_GUARD_PROVIDER,
        {
          provide: ConfigService,
          useValue: {
            get: (key: string) =>
              key === 'GENFEEDAI_API_KEY' ? env.serviceKey : undefined,
            get isDevelopment() {
              return env.isDevelopment;
            },
          },
        },
        { provide: LoggerService, useValue: { error: vi.fn(), log: vi.fn() } },
        { provide: S3Service, useValue: {} },
        {
          provide: UploadService,
          useValue: {
            deleteStoredObject: vi.fn().mockResolvedValue(undefined),
            // Echo the upload, so a test sees what would have been stored.
            uploadToS3: vi.fn(
              async (key: string, type: string, source: unknown) => ({
                key,
                source,
                type,
              }),
            ),
          },
        },
      ],
    }).compile();

    app = moduleRef.createNestApplication({ logger: false });
    app.setGlobalPrefix('v1');
    await app.listen(0, '127.0.0.1');
    baseUrl = await app.getUrl();
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => {
    deployment.isSelfHosted = false;
    env.isDevelopment = false;
    env.serviceKey = SERVICE_KEY;
  });

  function send(
    path: string,
    headers: Record<string, string> = {},
    body?: object,
  ): Promise<Response> {
    return fetch(`${baseUrl}${path}`, {
      body: body ? JSON.stringify(body) : undefined,
      headers: { 'content-type': 'application/json', ...headers },
      method: body ? 'POST' : 'GET',
    });
  }

  it.each([
    ['no key', {}, 401],
    ['a wrong key', { 'x-api-key': 'wrong-key' }, 401],
    ['a key prefix', { 'x-api-key': SERVICE_KEY.slice(0, -1) }, 401],
    [
      'the key as a bearer token',
      { authorization: `Bearer ${SERVICE_KEY}` },
      401,
    ],
    ['the service key', { 'x-api-key': SERVICE_KEY }, 201],
  ])('answers a delete with %s with %i', async (_label, headers, status) => {
    const response = await send('/v1/files/delete', headers, DELETE_BODY);

    expect(response.status).toBe(status);
  });

  it('runs the authenticated delete', async () => {
    const response = await send(
      '/v1/files/delete',
      { 'x-api-key': SERVICE_KEY },
      DELETE_BODY,
    );

    await expect(response.json()).resolves.toEqual({
      deleted: true,
      storageKey: 'ingredients/images/a.png',
    });
  });

  const grant = {
    contentType: 'image/png',
    key: 'granted-id',
    maxBytes: 5,
    type: 'images',
  };

  function uploadWithToken(
    token: string,
    body: object = UPLOAD_BODY,
  ): Promise<Response> {
    return send(`/v1/files/upload?uploadToken=${token}`, {}, body);
  }

  it.each([
    ['Cloud', false],
    ['self-hosted', true],
  ])(
    'refuses an upload with neither key nor token on %s',
    async (_label, isSelfHosted) => {
      deployment.isSelfHosted = isSelfHosted;

      const response = await send('/v1/files/upload', {}, UPLOAD_BODY);

      expect(response.status).toBe(401);
    },
  );

  it('tells a refused client how to get a working upload URL', async () => {
    deployment.isSelfHosted = true;

    const response = await send('/v1/files/upload', {}, UPLOAD_BODY);
    const { message } = (await response.json()) as { message: string };

    expect(message).toContain('update');
    expect(message.length).toBeLessThan(200);
  });

  it.each([
    ['signed with another key', signFilesUploadToken(grant, 'other-key')],
    [
      'expired',
      signFilesUploadToken(grant, SERVICE_KEY, Date.now() - 2 * 60 * 60 * 1000),
    ],
    ['altered', `x${signFilesUploadToken(grant, SERVICE_KEY)}`],
  ])('refuses an upload token that is %s', async (_label, token) => {
    deployment.isSelfHosted = true;

    const response = await uploadWithToken(token);

    expect(response.status).toBe(401);
  });

  it('stores a token upload where the token says', async () => {
    deployment.isSelfHosted = true;

    const response = await uploadWithToken(
      signFilesUploadToken(grant, SERVICE_KEY),
      {
        key: '../../other/object',
        source: {
          contentType: 'IMAGE/PNG',
          data: 'data:image/png;base64,aGVsbG8=',
          type: 'base64',
        },
        type: 'videos',
      },
    );

    expect(response.status).toBe(201);
    await expect(response.json()).resolves.toEqual({
      key: 'granted-id',
      source: { contentType: 'image/png', data: 'aGVsbG8=', type: 'base64' },
      type: 'images',
    });
  });

  it.each([
    ['a path on the server', { path: '/etc/hostname', type: 'file' }, 400],
    ['a URL to fetch', { type: 'url', url: 'http://127.0.0.1/' }, 400],
    [
      'another content type',
      { contentType: 'text/html', data: 'aGVsbG8=', type: 'base64' },
      415,
    ],
    [
      'more bytes than were granted',
      { contentType: 'image/png', data: 'aGVsbG8h', type: 'base64' },
      413,
    ],
  ])('refuses a token upload of %s', async (_label, source, status) => {
    deployment.isSelfHosted = true;

    const response = await uploadWithToken(
      signFilesUploadToken(grant, SERVICE_KEY),
      { ...UPLOAD_BODY, source },
    );

    expect(response.status).toBe(status);
  });

  it('takes no upload token on Cloud', async () => {
    const response = await uploadWithToken(
      signFilesUploadToken(grant, SERVICE_KEY),
    );

    expect(response.status).toBe(401);
  });

  it('keeps server-side uploads on self-hosted, by service key', async () => {
    deployment.isSelfHosted = true;

    const response = await send(
      '/v1/files/upload',
      { 'x-api-key': SERVICE_KEY },
      UPLOAD_BODY,
    );

    await expect(response.json()).resolves.toMatchObject({
      key: 'a.png',
      type: 'images',
    });
  });

  it('keeps other routes closed on self-hosted', async () => {
    deployment.isSelfHosted = true;

    const response = await send('/v1/files/delete', {}, DELETE_BODY);

    expect(response.status).toBe(401);
  });

  it.each([
    ['configured', SERVICE_KEY],
    ['not configured', undefined],
  ])('serves health without a key while the key is %s', async (_label, key) => {
    env.serviceKey = key;

    const response = await send('/v1/health');

    expect(response.status).toBe(200);
  });

  it('fails closed with 503 while no service key is configured', async () => {
    env.serviceKey = undefined;

    const response = await send(
      '/v1/files/delete',
      { 'x-api-key': '' },
      DELETE_BODY,
    );

    expect(response.status).toBe(503);
  });

  it.each([
    ['development without a key', true, undefined, 201],
    ['development with a key', true, SERVICE_KEY, 401],
  ])(
    'answers a keyless delete in %s with %i',
    async (_label, isDevelopment, key, status) => {
      env.isDevelopment = isDevelopment;
      env.serviceKey = key;

      const response = await send('/v1/files/delete', {}, DELETE_BODY);

      expect(response.status).toBe(status);
    },
  );
});
