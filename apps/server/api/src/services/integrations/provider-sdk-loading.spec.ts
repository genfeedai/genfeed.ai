import { describe, expect, it, vi } from 'vitest';

const { loadedSdks, trackedSdk } = vi.hoisted(() => {
  const loaded = new Set<string>();

  return {
    loadedSdks: loaded,
    trackedSdk: (name: string, exports: Record<string, unknown>) => () => {
      loaded.add(name);
      return exports;
    },
  };
});

vi.mock(
  '@anthropic-ai/sdk',
  trackedSdk('@anthropic-ai/sdk', { default: class {} }),
);
vi.mock(
  '@googleapis/youtube',
  trackedSdk('@googleapis/youtube', { youtube: () => ({}) }),
);
vi.mock('cheerio', trackedSdk('cheerio', { load: () => ({}) }));
vi.mock(
  'linkedin-api-client',
  trackedSdk('linkedin-api-client', { AuthClient: class {} }),
);
vi.mock(
  'openai',
  trackedSdk('openai', { default: class {}, toFile: () => ({}) }),
);
vi.mock('stripe', trackedSdk('stripe', { default: class {} }));

describe('provider SDK loading', () => {
  it('loads no provider SDK when the modules that use them are imported', async () => {
    await Promise.all([
      import('@api/agent-auth/services/agent-signup-payment.service'),
      import('@api/services/brand-scraper/brand-scraper.service'),
      import('@api/services/integrations/anthropic/services/anthropic.service'),
      import(
        '@api/services/integrations/linkedin-ads/services/linkedin-ads-oauth.service'
      ),
      import('@api/services/integrations/linkedin/services/linkedin.service'),
      import(
        '@api/services/integrations/openai-llm/services/openai-llm.service'
      ),
      import('@api/services/integrations/stripe/services/stripe.service'),
      import('@api/services/integrations/youtube/services/youtube.service'),
      import('@api/services/moderation/providers/openai-moderation.provider'),
      import('@api/shared/utils/link-preview/link-preview.util'),
    ]);

    expect([...loadedSdks]).toEqual([]);
  }, 120_000);
});
