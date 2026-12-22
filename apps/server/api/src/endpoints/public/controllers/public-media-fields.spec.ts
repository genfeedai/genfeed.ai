import { PublicBrandsController } from '@api/endpoints/public/controllers/brands/public.brands.controller';
import { PublicImagesController } from '@api/endpoints/public/controllers/images/public.images.controller';
import { PublicMusicsController } from '@api/endpoints/public/controllers/musics/public.musics.controller';
import { PublicPostsController } from '@api/endpoints/public/controllers/posts/public.posts.controller';
import { PublicVideosController } from '@api/endpoints/public/controllers/videos/public.videos.controller';
import { testId } from '@helpers/testing/test-id.helper';
import type { Request as ExpressRequest } from 'express';

const brandId = testId('brand');
const mediaId = testId('image');

const row = {
  id: mediaId,
  brandId,
  category: 'image',
  createdAt: new Date('2026-01-02T03:04:05.000Z'),
  generationBilling: { note: 'private-billing' },
  generationHarness: { note: 'private-harness' },
  generationPrompt: 'private-generation-prompt',
  negativePrompt: 'private-negative-prompt',
  organizationId: 'private-organization-id',
  promptTemplate: 'private-template',
  providerData: { note: 'private-provider-data' },
  s3Key: 'images/public-key',
  status: 'generated',
  userId: 'private-user-id',
  viewCount: 7,
  brand: {
    id: brandId,
    description: 'private-brand-description',
    label: 'Public Creator',
    organizationId: 'private-organization-id',
    slug: 'public-creator',
    text: 'private-brand-voice',
    userId: 'private-user-id',
  },
  metadata: {
    id: testId('metadata'),
    description: 'private-metadata-description',
    height: 1024,
    label: 'Public title',
    model: 'public-model',
    prompt: 'private-metadata-prompt',
    width: 768,
  },
  prompt: { id: testId('prompt'), original: 'private-prompt-text' },
};

const request = {
  headers: {},
  originalUrl: '/public/media',
  query: {},
} as unknown as ExpressRequest;

const page = {
  docs: [row],
  hasNextPage: false,
  hasPrevPage: false,
  limit: 20,
  page: 1,
  totalDocs: 1,
  totalPages: 1,
};

const media = {
  findAll: vi.fn().mockResolvedValue(page),
  findOne: vi.fn().mockResolvedValue(row),
};
const logger = { log: vi.fn() };

const images = new PublicImagesController(
  {} as never,
  media as never,
  logger as never,
  {} as never,
  {} as never,
);
const videos = new PublicVideosController(
  {} as never,
  media as never,
  logger as never,
  {} as never,
  {} as never,
);
const musics = new PublicMusicsController(
  {} as never,
  media as never,
  logger as never,
  {} as never,
  {} as never,
);
const brands = new PublicBrandsController(
  {} as never,
  { findOne: vi.fn().mockResolvedValue({ id: brandId }) } as never,
  media as never,
  {} as never,
  {} as never,
  media as never,
  logger as never,
  {} as never,
  {} as never,
);
const posts = new PublicPostsController(
  {} as never,
  media as never,
  {} as never,
  logger as never,
);

const routes: [string, () => Promise<unknown>][] = [
  ['public/images', () => images.findPublicImages(request, {} as never)],
  ['public/images/:id', () => images.getImageMetadata(request, mediaId)],
  ['public/videos', () => videos.findPublicVideos(request, {} as never)],
  ['public/videos/:id', () => videos.getVideoMetadata(request, mediaId)],
  ['public/musics', () => musics.findPublicMusics(request, {} as never)],
  ['public/musics/:id', () => musics.getMusicMetadata(request, mediaId)],
  ['public/brands/:id/images', () => brands.findBrandImages(brandId, request)],
  ['public/brands/:id/videos', () => brands.findBrandVideos(brandId, request)],
  [
    'public/posts/ingredients',
    () => posts.findPublicIngredients(request, {} as never),
  ],
];

describe('public media responses', () => {
  it.each(routes)('%s returns the public field set only', async (_, call) => {
    const body = JSON.stringify(await call());

    expect(body).not.toContain('private-');
    for (const value of [
      mediaId,
      'images/public-key',
      '2026-01-02T03:04:05.000Z',
      'public-creator',
      'Public Creator',
      'Public title',
      'public-model',
      '"viewCount":7',
      '"width":768',
      '"height":1024',
    ]) {
      expect(body).toContain(value);
    }
  });
});
