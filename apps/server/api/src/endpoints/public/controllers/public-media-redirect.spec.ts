import { PublicImagesController } from '@api/endpoints/public/controllers/images/public.images.controller';
import { PublicMusicsController } from '@api/endpoints/public/controllers/musics/public.musics.controller';
import { PublicVideosController } from '@api/endpoints/public/controllers/videos/public.videos.controller';
import { AuthorizedMediaUrlService } from '@api/services/media-urls/authorized-media-url.service';
import { testId } from '@helpers/testing/test-id.helper';
import { ConfigService } from '@libs/config/config.service';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import helmet from 'helmet';
import request from 'supertest';

const publicId = testId('public');
const privateId = testId('private');
const signedUrl = 'https://cdn.genfeed.ai/public/media/a.bin?Signature=fresh';

describe('permanent address of public media', () => {
  let app: INestApplication;

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [
        PublicImagesController,
        PublicMusicsController,
        PublicVideosController,
      ],
      providers: [
        {
          provide: AuthorizedMediaUrlService,
          useValue: {
            projectPublicIngredients: async (ids: readonly string[]) =>
              ids.includes(publicId) ? [{ grant: { url: signedUrl } }] : [],
          },
        },
        {
          provide: ConfigService,
          useValue: { isAuthorizedMediaDeliveryEnabled: true },
        },
      ],
    })
      .useMocker(() => ({}))
      .compile();
    app = module.createNestApplication();
    // The same default the API sets, which the route has to lift.
    app.use(helmet({ crossOriginEmbedderPolicy: false }));
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  const paths = [
    ['image', (id: string) => `/public/images/${id}/image.jpg`],
    ['video', (id: string) => `/public/videos/${id}/video.mp4`],
    ['music', (id: string) => `/public/musics/${id}/audio.mp3`],
  ] as const;

  it.each(paths)('lets the website embed a public %s', async (_kind, path) => {
    const response = await request(app.getHttpServer()).get(path(publicId));

    expect(response.status).toBe(302);
    expect(response.headers.location).toBe(signedUrl);
    expect(response.headers['cross-origin-resource-policy']).toBe(
      'cross-origin',
    );
    expect(response.headers['cache-control']).toBe('private, max-age=60');
  });

  it.each(paths)(
    'gives no link to a %s that is not public',
    async (_kind, path) => {
      const response = await request(app.getHttpServer()).get(path(privateId));

      expect(response.status).toBe(404);
      expect(response.headers.location).toBeUndefined();
      expect(response.headers['cache-control']).toBeUndefined();
    },
  );
});
