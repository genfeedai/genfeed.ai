import * as PageModule from '@app/(public)/login/start/page';
import { runPageModuleTests } from '@shared/pages/pageTestUtils';
import { describe, expect, it, vi } from 'vitest';

vi.mock('next-intl/server', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return {
    getTranslations: async (namespace: string) =>
      translateFromCatalog(namespace),
  };
});

runPageModuleTests('app/(public)/login/start/page', PageModule);

describe('signed-out start metadata', () => {
  it('has a translated title and stays out of search results', async () => {
    const metadata = await PageModule.generateMetadata();

    expect(metadata.title).toBe('Start | Genfeed');
    expect(metadata.robots).toEqual({ follow: false, index: false });
  });
});
