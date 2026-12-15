import { PostWritingModelService } from '@api/collections/posts/services/post-writing-model.service';
import { LLM_DEFAULTS } from '@genfeedai/contracts/constants';
import { beforeEach, describe, expect, it, vi } from 'vitest';

describe('PostWritingModelService', () => {
  const registry = {
    resolveModelKey: vi.fn(async (key?: string) => key ?? 'agent-chat-default'),
  };
  const brands = { findOne: vi.fn() };
  const settings = { findOne: vi.fn() };
  const service = new PostWritingModelService(
    registry as never,
    brands as never,
    settings as never,
  );
  const resolve = (platform = 'twitter') =>
    service.resolveModelKey({
      brandId: 'brand-1',
      organizationId: 'org-1',
      platform,
    });

  beforeEach(() => {
    brands.findOne.mockResolvedValue({
      agentConfig: {
        defaultModel: 'openai/brand',
        platformOverrides: { twitter: { defaultModel: 'openai/twitter' } },
      },
    });
    settings.findOne.mockResolvedValue({ defaultModel: 'openai/org' });
  });

  it('uses the platform override, then the brand model', async () => {
    await expect(resolve('twitter')).resolves.toBe('openai/twitter');
    await expect(resolve('linkedin')).resolves.toBe('openai/brand');
  });

  it('uses the organization model when the brand choice was cleared', async () => {
    brands.findOne.mockResolvedValue({
      agentConfig: {
        defaultModel: '',
        platformOverrides: { twitter: { defaultModel: '' } },
      },
    });

    await expect(resolve()).resolves.toBe('openai/org');
  });

  it('uses the content writing model when nothing is saved', async () => {
    brands.findOne.mockResolvedValue({ agentConfig: {} });
    settings.findOne.mockResolvedValue(null);

    await expect(resolve()).resolves.toBe(LLM_DEFAULTS.contentWriting);
  });

  it('reads the brand and settings of the calling organization only', async () => {
    await resolve();

    expect(brands.findOne).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'brand-1', organizationId: 'org-1' }),
      'none',
    );
    expect(settings.findOne).toHaveBeenCalledWith({ organizationId: 'org-1' });
  });
});
