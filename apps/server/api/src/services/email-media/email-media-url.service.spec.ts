import {
  EMAIL_MEDIA_TOKEN_TTL_MS,
  EMAIL_PREVIEW_MAX_EDGE_PX,
  EmailMediaUrlService,
} from '@api/services/email-media/email-media-url.service';
import type { FilesClientService } from '@api/services/files-microservice/client/files-client.service';
import { fakeProcessImage } from '@api/services/files-microservice/client/image-process.fixture';
import type { MediaUrlService } from '@api/services/media-urls/media-url.service';
import { asConfigService } from '@libs/config/config.mock';
import { createMockLogger } from '@libs/logger/logger.mock';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import axios from 'axios';
import sharp from 'sharp';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('axios', () => ({ default: { get: vi.fn() } }));

const NOW = Date.parse('2026-11-23T12:00:00Z');

interface Row {
  id: string;
  organizationId: string;
  isDeleted: boolean;
  category: string;
  s3Key: string | null;
  thumbnailKey: string | null;
}

interface AccountRow {
  externalAvatar: string | null;
  id: string;
  isDeleted: boolean;
  organizationId: string;
}

const logger = createMockLogger();

function fixture(
  rows: Row[],
  options: {
    accounts?: AccountRow[];
    generateThumbnail?: ReturnType<typeof vi.fn>;
    isSigned?: boolean;
    secret?: string | undefined;
  } = {},
) {
  const config = asConfigService({
    apiUrl: 'https://api.genfeed.ai',
    cdnSigningPrivateKey: 'secret' in options ? options.secret : 'k1',
    ingredientsEndpoint: 'https://cdn.genfeed.ai/ingredients',
    isAuthorizedMediaDeliveryEnabled: options.isSigned ?? true,
  });
  const prisma = asPrismaService({
    credential: {
      findFirst: ({
        where,
      }: {
        where: { id: string; isDeleted: boolean; organizationId: string };
      }) =>
        Promise.resolve(
          (options.accounts ?? []).find(
            (row) =>
              row.id === where.id &&
              row.organizationId === where.organizationId &&
              row.isDeleted === where.isDeleted,
          ) ?? null,
        ),
    },
    ingredient: {
      updateMany: ({
        data,
        where,
      }: {
        data: { thumbnailKey: string };
        where: { id: string; isDeleted: boolean; organizationId: string };
      }) => {
        const matches = rows.filter(
          (row) =>
            row.id === where.id &&
            row.organizationId === where.organizationId &&
            row.isDeleted === where.isDeleted &&
            row.thumbnailKey === null,
        );
        for (const row of matches) Object.assign(row, data);
        return Promise.resolve({ count: matches.length });
      },
      findFirst: ({
        where,
      }: {
        where: {
          id: string;
          organizationId: string;
          isDeleted: boolean;
          category: { in: string[] };
        };
      }) =>
        Promise.resolve(
          rows.find(
            (row) =>
              row.id === where.id &&
              row.organizationId === where.organizationId &&
              row.isDeleted === where.isDeleted &&
              where.category.in.includes(row.category),
          ) ?? null,
        ),
    },
  });
  const urls = {
    buildUrl: (key: string, options: { isSignable?: boolean } = {}) =>
      `https://cdn.genfeed.ai/${key}${options.isSignable === false ? '' : '?Signature=fresh'}`,
  } as unknown as MediaUrlService;
  const files = {
    generateThumbnail: options.generateThumbnail ?? vi.fn(),
    processImage: fakeProcessImage,
  } as unknown as FilesClientService;
  return new EmailMediaUrlService(config, prisma, urls, logger, files);
}

const image: Row = {
  category: 'IMAGE',
  id: 'img-1',
  isDeleted: false,
  organizationId: 'org-1',
  s3Key: 'ingredients/images/img-1',
  thumbnailKey: null,
};
const video: Row = {
  ...image,
  category: 'VIDEO',
  id: 'vid-1',
  s3Key: 'ingredients/videos/vid-1',
};

async function sourceUrlOf(
  service: EmailMediaUrlService,
  token: string,
  now: number,
): Promise<string> {
  vi.mocked(axios.get).mockRejectedValue(new Error('not fetched here'));
  return (await service.renderPreview(token, now)).sourceUrl;
}

function tokenOf(url: string | null): string {
  return decodeURIComponent((url as string).split('/v1/email-media/')[1]);
}

afterEach(() => vi.clearAllMocks());

describe('EmailMediaUrlService', () => {
  it('links under the API prefix, where the controller is mounted', () => {
    const url = fixture([image]).previewUrl(image, 'org-1', NOW);

    expect(url).toMatch(/^https:\/\/api\.genfeed\.ai\/v1\/email-media\/[^/]+$/);
  });

  it('turns a link from an email into a freshly signed still of an image', async () => {
    const service = fixture([image]);
    const url = service.previewUrl(image, 'org-1', NOW);

    expect(url).toMatch(/^https:\/\/api\.genfeed\.ai\/v1\/email-media\//);
    await expect(sourceUrlOf(service, tokenOf(url), NOW)).resolves.toBe(
      'https://cdn.genfeed.ai/ingredients/images/img-1?Signature=fresh',
    );
  });

  it('opens the stored still of a video, not the video', async () => {
    const row = { ...video, thumbnailKey: 'ingredients/thumbnails/random' };
    const service = fixture([row]);

    await expect(
      sourceUrlOf(service, tokenOf(service.previewUrl(row, 'org-1', NOW)), NOW),
    ).resolves.toBe(
      'https://cdn.genfeed.ai/ingredients/thumbnails/random?Signature=fresh',
    );
  });

  it('keeps working for weeks and stops after the claim expires', async () => {
    const service = fixture([image]);
    const token = tokenOf(service.previewUrl(image, 'org-1', NOW));

    await expect(
      sourceUrlOf(service, token, NOW + EMAIL_MEDIA_TOKEN_TTL_MS - 1000),
    ).resolves.toContain('img-1');
    await expect(
      sourceUrlOf(service, token, NOW + EMAIL_MEDIA_TOKEN_TTL_MS + 1000),
    ).rejects.toThrow('Preview is unavailable');
  });

  it('refuses a claim that was edited, signed with another key, or cut short', async () => {
    const service = fixture([image, { ...image, id: 'img-2' }]);
    const token = tokenOf(service.previewUrl(image, 'org-1', NOW));
    const [payload, signature] = token.split('.');
    const forged = Buffer.from(
      JSON.stringify({ e: 9_999_999_999, i: 'img-2', o: 'org-1' }),
    ).toString('base64url');
    const otherKey = fixture([image], { secret: 'k2' });

    for (const bad of [
      `${forged}.${signature}`,
      `${payload}.`,
      payload,
      'not-a-token',
      '',
    ])
      await expect(sourceUrlOf(service, bad, NOW)).rejects.toThrow(
        'Preview is unavailable',
      );
    await expect(sourceUrlOf(otherKey, token, NOW)).rejects.toThrow(
      'Preview is unavailable',
    );
  });

  it('opens nothing from another organization, a deleted asset or audio', async () => {
    const rows = [
      { ...image, organizationId: 'org-2' },
      { ...image, id: 'gone', isDeleted: true },
      { ...image, category: 'MUSIC', id: 'song' },
    ];
    const service = fixture(rows);

    for (const row of rows) {
      const token = tokenOf(
        fixture([{ ...row, category: 'IMAGE' }]).previewUrl(
          { category: 'IMAGE', id: row.id },
          'org-1',
          NOW,
        ),
      );
      await expect(sourceUrlOf(service, token, NOW)).rejects.toThrow(
        'Preview is unavailable',
      );
    }
    expect(service.previewUrl({ category: 'MUSIC', id: 'song' }, 'org-1')).toBe(
      null,
    );
  });

  it('shows the public CDN still where media is not signed', () => {
    const service = fixture([], { isSigned: false });

    expect(service.previewUrl(image, 'org-1')).toBe(
      'https://cdn.genfeed.ai/ingredients/images/img-1',
    );
    expect(service.previewUrl(video, 'org-1')).toBe(
      'https://cdn.genfeed.ai/ingredients/thumbnails/vid-1',
    );
  });

  it('draws a tile instead when the deployment cannot sign a claim', () => {
    expect(
      fixture([image], { secret: undefined }).previewUrl(image, 'org-1'),
    ).toBe(null);
  });

  describe('a connected account picture', () => {
    const account: AccountRow = {
      externalAvatar:
        'https://cdn.genfeed.ai/ingredients/social-avatars/cred-1-9',
      id: 'cred-1',
      isDeleted: false,
      organizationId: 'org-1',
    };

    it('opens a freshly signed copy for as long as the email is read', async () => {
      const service = fixture([], { accounts: [account] });
      const token = tokenOf(service.avatarUrl(account, 'org-1', NOW));

      await expect(
        sourceUrlOf(service, token, NOW + EMAIL_MEDIA_TOKEN_TTL_MS - 1000),
      ).resolves.toBe(
        'https://cdn.genfeed.ai/ingredients/social-avatars/cred-1-9?Signature=fresh',
      );
    });

    it('opens nothing for another organization, a deleted account or an ingredient id', async () => {
      const token = tokenOf(fixture([]).avatarUrl(account, 'org-1', NOW));

      for (const accounts of [
        [{ ...account, organizationId: 'org-2' }],
        [{ ...account, isDeleted: true }],
      ])
        await expect(
          sourceUrlOf(
            fixture([{ ...image, id: 'cred-1' }], { accounts }),
            token,
            NOW,
          ),
        ).rejects.toThrow('Preview is unavailable');
    });

    it('links an absolute picture where media is not signed, also when stored without a host', () => {
      const service = fixture([], { isSigned: false });

      for (const externalAvatar of [
        account.externalAvatar,
        '/local/ingredients/social-avatars/cred-1-9',
      ])
        expect(service.avatarUrl({ ...account, externalAvatar }, 'org-1')).toBe(
          'https://cdn.genfeed.ai/ingredients/social-avatars/cred-1-9',
        );
    });

    it('links no picture that is not our own copy', async () => {
      const service = fixture([]);

      for (const externalAvatar of [
        null,
        'not a url',
        'https://pbs.twimg.com/profile_images/1/a.jpg',
        'https://cdn.genfeed.ai/ingredients/images/private',
        'https://cdn.genfeed.ai/ingredients/social-avatars/%2e%2e%2fimages/private',
      ])
        expect(
          service.avatarUrl({ ...account, externalAvatar }, 'org-1', NOW),
        ).toBeNull();
    });
  });

  describe('renderPreview', () => {
    async function original(width: number, height: number): Promise<Buffer> {
      return sharp({
        create: {
          background: { b: 40, g: 120, r: 200 },
          channels: 3,
          height,
          width,
        },
      })
        .png()
        .toBuffer();
    }

    it('shrinks a large original to an email-sized JPEG', async () => {
      const source = await original(3000, 2000);
      vi.mocked(axios.get).mockResolvedValue({ data: source });
      const service = fixture([image]);

      const { preview, sourceUrl } = await service.renderPreview(
        tokenOf(service.previewUrl(image, 'org-1', NOW)),
        NOW,
      );

      expect(sourceUrl).toBe(
        'https://cdn.genfeed.ai/ingredients/images/img-1?Signature=fresh',
      );
      expect(axios.get).toHaveBeenCalledWith(sourceUrl, expect.anything());
      expect(preview?.contentType).toBe('image/jpeg');
      const metadata = await sharp(preview?.body).metadata();
      expect(metadata.format).toBe('jpeg');
      expect(metadata.width).toBe(EMAIL_PREVIEW_MAX_EDGE_PX);
      expect(metadata.height).toBe(Math.round(EMAIL_PREVIEW_MAX_EDGE_PX / 1.5));
      expect(preview?.body.byteLength).toBeLessThan(source.byteLength);
    });

    it('does not enlarge a small still', async () => {
      vi.mocked(axios.get).mockResolvedValue({
        data: await original(200, 100),
      });
      const service = fixture([image]);

      const { preview } = await service.renderPreview(
        tokenOf(service.previewUrl(image, 'org-1', NOW)),
        NOW,
      );

      const metadata = await sharp(preview?.body).metadata();
      expect([metadata.width, metadata.height]).toEqual([200, 100]);
    });

    it.each([
      ['host', 'https://bucket.s3.amazonaws.com/ingredients/thumbnails/r-1'],
      ['path', 'https://s3.amazonaws.com/bucket/ingredients/thumbnails/r-1'],
    ])(
      'takes a still of a video that has none, once, and saves it (%s-style URL)',
      async (_style, stored) => {
        const thumbnailUrl = `${stored}?X-Amz-Signature=s`;
        const row = { ...video };
        const generateThumbnail = vi.fn().mockResolvedValue({ thumbnailUrl });
        const service = fixture([row], { generateThumbnail });
        const token = tokenOf(service.previewUrl(row, 'org-1', NOW));
        const still = await original(720, 1280);
        vi.mocked(axios.get).mockImplementation((url) =>
          url === thumbnailUrl || url.includes('/ingredients/thumbnails/r-1?')
            ? Promise.resolve({ data: still })
            : Promise.reject(new Error(`unexpected ${url}`)),
        );

        const first = await service.renderPreview(token, NOW);
        const second = await service.renderPreview(token, NOW);

        expect(first.preview?.contentType).toBe('image/jpeg');
        expect(second.preview?.contentType).toBe('image/jpeg');
        expect(row.thumbnailKey).toBe('ingredients/thumbnails/r-1');
        expect(generateThumbnail).toHaveBeenCalledTimes(1);
      },
    );

    it('never sends the reader to the video when its still cannot be made', async () => {
      const row = { ...video };
      const service = fixture([row], {
        generateThumbnail: vi.fn().mockRejectedValue(new Error('no frame')),
      });

      await expect(
        service.renderPreview(
          tokenOf(service.previewUrl(row, 'org-1', NOW)),
          NOW,
        ),
      ).rejects.toThrow('Preview is unavailable');
      expect(row.thumbnailKey).toBeNull();
    });

    it('falls back to the signed original when the source cannot be read', async () => {
      const service = fixture([image]);
      const token = tokenOf(service.previewUrl(image, 'org-1', NOW));

      vi.mocked(axios.get).mockRejectedValue(new Error('timeout'));
      await expect(service.renderPreview(token, NOW)).resolves.toEqual({
        preview: null,
        sourceUrl:
          'https://cdn.genfeed.ai/ingredients/images/img-1?Signature=fresh',
      });

      vi.mocked(axios.get).mockResolvedValue({
        data: Buffer.from('not an image'),
      });
      await expect(service.renderPreview(token, NOW)).resolves.toMatchObject({
        preview: null,
      });
    });

    it('logs why a preview could not be rendered, with its source', async () => {
      const service = fixture([image]);
      vi.mocked(axios.get).mockRejectedValue(new Error('timeout'));

      await service.renderPreview(
        tokenOf(service.previewUrl(image, 'org-1', NOW)),
        NOW,
      );

      expect(logger.warn).toHaveBeenCalledWith(
        expect.stringContaining('could not render a preview'),
        { error: 'timeout', sourceId: 'img-1' },
      );
    });

    it('fetches and encodes a still once, however often its link is opened', async () => {
      vi.mocked(axios.get).mockResolvedValue({
        data: await original(1200, 800),
      });
      const service = fixture([image]);
      const token = tokenOf(service.previewUrl(image, 'org-1', NOW));

      const opened = await Promise.all([
        service.renderPreview(token, NOW),
        service.renderPreview(token, NOW),
        service.renderPreview(token, NOW),
      ]);
      const again = await service.renderPreview(token, NOW);

      expect(axios.get).toHaveBeenCalledTimes(1);
      expect(opened.every((entry) => entry.preview !== null)).toBe(true);
      expect(again.preview).toBe(opened[0].preview);
    });

    it('does not keep a failed render, so the next open tries again', async () => {
      const service = fixture([image]);
      const token = tokenOf(service.previewUrl(image, 'org-1', NOW));
      vi.mocked(axios.get).mockRejectedValueOnce(new Error('timeout'));
      vi.mocked(axios.get).mockResolvedValueOnce({
        data: await original(300, 200),
      });

      expect((await service.renderPreview(token, NOW)).preview).toBeNull();
      expect((await service.renderPreview(token, NOW)).preview).not.toBeNull();
      expect(axios.get).toHaveBeenCalledTimes(2);
    });

    it('stops serving a kept preview once the asset is deleted', async () => {
      vi.mocked(axios.get).mockResolvedValue({
        data: await original(300, 200),
      });
      const row: Row = { ...image };
      const service = fixture([row]);
      const token = tokenOf(service.previewUrl(image, 'org-1', NOW));
      expect((await service.renderPreview(token, NOW)).preview).not.toBeNull();

      row.isDeleted = true;

      await expect(service.renderPreview(token, NOW)).rejects.toThrow(
        'Preview is unavailable',
      );
    });

    it('fetches nothing for a claim that is not valid', async () => {
      await expect(
        fixture([image]).renderPreview('not-a-token', NOW),
      ).rejects.toThrow('Preview is unavailable');
      expect(axios.get).not.toHaveBeenCalled();
    });
  });
});
