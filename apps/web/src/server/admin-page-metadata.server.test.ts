import { describe, expect, it, vi } from 'vitest';
import { createAdminPageMetadata } from './admin-page-metadata.server';

vi.mock('next-intl/server', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return {
    getTranslations: async (namespace: string) =>
      translateFromCatalog(namespace),
  };
});

describe('createAdminPageMetadata', () => {
  it('titles the page from the admin titles catalog', async () => {
    const generateMetadata = createAdminPageMetadata('voiceLibrary');

    const result = await generateMetadata(
      {},
      Promise.resolve({ openGraph: { images: [] } }) as never,
    );

    expect(result.title).toBe('Voice Library | Genfeed.ai');
  });
});
