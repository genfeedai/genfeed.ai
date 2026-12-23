import { describe, expect, it, vi } from 'vitest';

// A future artwork change edits only this constant.
vi.mock('@helpers/media/metadata/metadata.helper', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('@helpers/media/metadata/metadata.helper')
  >()),
  SOCIAL_CARD_VERSION: 'next-artwork',
}));

vi.mock('@services/external/public.service', () => ({
  PublicService: {
    getInstance: () => ({
      findPublicProfileBySlug: async () => null,
      getPublicArticleBySlug: async () => ({
        coverImageUrl:
          'https://cdn.genfeed.ai/assets/cards/articles/card-0003.webp',
        id: 'article-1',
        label: 'AI image prompt templates',
        slug: 'ai-image-prompt-templates',
        summary: 'Prompts to copy.',
      }),
    }),
  },
}));

import { buildPublicArticleMetadata } from './article-metadata';

describe('article preview artwork version', () => {
  it('gives article covers a new address when the shared version changes', async () => {
    const metadata = await buildPublicArticleMetadata(
      'genfeedai',
      'ai-image-prompt-templates',
    );
    const url = 'https://genfeed.ai/og/card-0003?v=next-artwork';

    expect(metadata.openGraph?.images).toMatchObject({ url });
    expect(metadata.twitter?.images).toEqual([url]);
  });
});
