import { existsSync, readdirSync, rmSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { FILES_TMP_ROOT } from '@files/constants/path.constants';
import type { S3Service } from '@files/services/s3/s3.service';
import { YoutubeService } from '@files/services/youtube/youtube.service';
import { PostStatus } from '@genfeedai/contracts';
import { asConfigService } from '@libs/config/config.mock';
import { createMockLogger } from '@libs/logger/logger.mock';
import type { OAuth2Client } from 'google-auth-library';

interface Upload {
  accessToken?: string | null;
  refreshToken?: string | null;
  requestBody: {
    snippet: { description: string; tags: string[]; title: string };
    status: object;
  };
  video: string;
}

/** YouTube: the videos it received, each with the account that sent it. */
const channel = vi.hoisted(() => ({
  error: undefined as Error | undefined,
  id: 'youtube-video-1' as string | undefined,
  uploads: [] as unknown[],
}));

vi.mock('@googleapis/youtube', () => ({
  youtube: ({ auth }: { auth: OAuth2Client }) => ({
    videos: {
      insert: async (request: {
        media: { body: AsyncIterable<Buffer> };
        requestBody: Upload['requestBody'];
      }) => {
        const chunks: Buffer[] = [];
        for await (const chunk of request.media.body) chunks.push(chunk);
        if (channel.error) throw channel.error;
        channel.uploads.push({
          accessToken: auth.credentials.access_token,
          refreshToken: auth.credentials.refresh_token,
          requestBody: request.requestBody,
          video: Buffer.concat(chunks).toString('utf8'),
        });
        return { data: { id: channel.id } };
      },
    },
  }),
}));

const INGREDIENT = `youtube-spec-${process.pid}`;
const STORED_KEY = 'ingredients/videos/raw%2Fsource?#.mp4';
const TOMORROW = new Date(Date.now() + 86_400_000);
const YESTERDAY = new Date(Date.now() - 86_400_000);

const credentialOf = (account: string) => ({
  accessToken: `access-${account}`,
  clientId: 'client',
  clientSecret: 'secret',
  redirectUri: 'http://localhost/callback',
  refreshToken: `refresh-${account}`,
});

const REQUEST = {
  credential: credentialOf('a'),
  description: 'Test video description',
  ingredientId: INGREDIENT,
  status: PostStatus.PUBLIC,
  tags: ['test', 'video'],
  title: 'Test Video Title',
};

describe('YoutubeService', () => {
  /** The CDN, by path. */
  const files = new Map<string, string>();
  let server: Server;
  let origin: string;
  /** Keeps the next download open until the promise it returns settles. */
  let holdNextDownload: (() => Promise<void>) | undefined;

  const uploads = () => channel.uploads as Upload[];
  const downloads = path.join(FILES_TMP_ROOT, 'youtube');
  const downloadsLeft = () =>
    existsSync(downloads)
      ? readdirSync(downloads).filter((name) => name.startsWith(INGREDIENT))
      : [];

  const createService = (isAuthorizedMediaDeliveryEnabled = false) =>
    new YoutubeService(
      asConfigService({
        ingredientsEndpoint: `${origin}/ingredients`,
        isAuthorizedMediaDeliveryEnabled,
      }),
      createMockLogger(),
      {
        getPresignedDownloadUrlForStoredKey: async (
          key: string,
          seconds: number,
        ) => `${origin}/signed/${encodeURIComponent(key)}?expires=${seconds}`,
      } as unknown as S3Service,
    );

  beforeAll(async () => {
    server = createServer(async (request, response) => {
      const body = files.get(request.url ?? '');
      response.statusCode = body === undefined ? 404 : 200;
      response.flushHeaders();
      await holdNextDownload?.();
      response.end(body);
    });
    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', resolve);
    });
    origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    await new Promise((resolve) => server.close(resolve));
  });

  beforeEach(() => {
    channel.error = undefined;
    channel.id = 'youtube-video-1';
    channel.uploads = [];
    holdNextDownload = undefined;
    files.clear();
    files.set(`/ingredients/videos/${INGREDIENT}`, 'the video');
  });

  afterEach(() => {
    for (const name of downloadsLeft()) {
      rmSync(path.join(downloads, name), { force: true, recursive: true });
    }
  });

  it('uploads the video of the ingredient with its texts and returns the YouTube id', async () => {
    await expect(createService().uploadVideo(REQUEST)).resolves.toBe(
      'youtube-video-1',
    );

    expect(uploads()).toEqual([
      {
        accessToken: 'access-a',
        refreshToken: 'refresh-a',
        requestBody: {
          snippet: {
            description: 'Test video description',
            tags: ['test', 'video'],
            title: 'Test Video Title',
          },
          status: { privacyStatus: 'public' },
        },
        video: 'the video',
      },
    ]);
    expect(downloadsLeft()).toEqual([]);
  });

  it('names a video without a title and accepts no tags', async () => {
    await createService().uploadVideo({
      ...REQUEST,
      description: '',
      tags: [],
      title: '',
    });

    expect(uploads()[0].requestBody.snippet).toEqual({
      description: '',
      tags: [],
      title: 'Genfeed.ai Video',
    });
  });

  it.each([
    ['public', { status: PostStatus.PUBLIC }, { privacyStatus: 'public' }],
    ['private', { status: PostStatus.PRIVATE }, { privacyStatus: 'private' }],
    [
      'unlisted',
      { status: PostStatus.UNLISTED },
      { privacyStatus: 'unlisted' },
    ],
    [
      'private when the status is unknown',
      { status: 'unknown-status' },
      { privacyStatus: 'private' },
    ],
    [
      'private until its date when it is scheduled',
      { scheduledDate: TOMORROW, status: PostStatus.SCHEDULED },
      { privacyStatus: 'private', publishAt: TOMORROW.toISOString() },
    ],
    [
      'public when its scheduled date has passed',
      { scheduledDate: YESTERDAY, status: PostStatus.SCHEDULED },
      { privacyStatus: 'public' },
    ],
    [
      'public with the AI label and the audience declaration',
      { containsSyntheticMedia: true, selfDeclaredMadeForKids: false },
      {
        containsSyntheticMedia: true,
        privacyStatus: 'public',
        selfDeclaredMadeForKids: false,
      },
    ],
    [
      'scheduled with the AI label',
      { containsSyntheticMedia: true, scheduledDate: TOMORROW },
      {
        containsSyntheticMedia: true,
        privacyStatus: 'private',
        publishAt: TOMORROW.toISOString(),
      },
    ],
  ])('uploads a video as %s', async (_name, change, status) => {
    await createService().uploadVideo({ ...REQUEST, ...change });

    expect(uploads()[0].requestBody.status).toEqual(status);
  });

  it('uploads two videos at once, each to its own account', async () => {
    const other = `${INGREDIENT}-other`;
    files.set(`/ingredients/videos/${other}`, 'the other video');
    const service = createService();

    await Promise.all([
      service.uploadVideo(REQUEST),
      service.uploadVideo({
        ...REQUEST,
        credential: credentialOf('b'),
        ingredientId: other,
      }),
    ]);

    expect(
      uploads()
        .map(({ accessToken, video }) => [accessToken, video])
        .sort(),
    ).toEqual([
      ['access-a', 'the video'],
      ['access-b', 'the other video'],
    ]);
  });

  it('uploads one video to two accounts, one of them while the other still downloads it', async () => {
    const service = createService();
    let finishDownload = () => {};
    const downloading = new Promise<void>((started) => {
      holdNextDownload = () => {
        holdNextDownload = undefined;
        started();
        return new Promise((resolve) => {
          finishDownload = resolve;
        });
      };
    });

    const slow = service.uploadVideo({
      ...REQUEST,
      credential: credentialOf('b'),
    });
    await downloading;
    await service.uploadVideo(REQUEST);
    finishDownload();
    await slow;

    expect(
      uploads().map(({ accessToken, video }) => [accessToken, video]),
    ).toEqual([
      ['access-a', 'the video'],
      ['access-b', 'the video'],
    ]);
    expect(downloadsLeft()).toEqual([]);
  });

  it.each([
    [
      'YouTube refuses it',
      () => {
        channel.error = new Error('quota exceeded');
      },
      'quota exceeded',
    ],
    [
      'YouTube returns no id',
      () => {
        channel.id = undefined;
      },
      'Failed to upload video to YouTube',
    ],
    ['the video is gone', () => files.clear(), 'status code 404'],
  ])(
    'fails and leaves no file behind when %s',
    async (_name, arrange, message) => {
      arrange();

      await expect(createService().uploadVideo(REQUEST)).rejects.toThrow(
        message,
      );

      expect(downloadsLeft()).toEqual([]);
    },
  );

  it('reads an authorized video through a short-lived link to its exact key', async () => {
    files.set(
      `/signed/${encodeURIComponent(STORED_KEY)}?expires=300`,
      'the private video',
    );

    await createService(true).uploadVideo({
      ...REQUEST,
      sourceStorageKey: STORED_KEY,
    });

    expect(uploads()).toMatchObject([{ video: 'the private video' }]);
  });

  it('reads the stored file of an upload, which is not named after its asset', async () => {
    files.clear();
    files.set(
      `/ingredients/videos/${encodeURIComponent('raw%2Fsource?#.mp4')}`,
      'the uploaded video',
    );

    await createService().uploadVideo({
      ...REQUEST,
      sourceStorageKey: STORED_KEY,
    });

    expect(uploads()).toMatchObject([{ video: 'the uploaded video' }]);
  });

  it('uploads nothing when an authorized video has no stored key', async () => {
    await expect(createService(true).uploadVideo(REQUEST)).rejects.toThrow(
      'no authorized stored key',
    );

    expect(uploads()).toEqual([]);
  });
});
