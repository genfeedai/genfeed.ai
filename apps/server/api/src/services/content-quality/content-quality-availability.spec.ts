import { QualityStatus } from '@genfeedai/contracts';
import { describe, expect, it, vi } from 'vitest';
import { ContentQualityScorerService } from './content-quality-scorer.service';

function scorer() {
  const ingredients = {
    findOne: vi
      .fn()
      .mockResolvedValue({ cdnUrl: 'https://cdn.example/asset.mp3' }),
    patch: vi.fn().mockResolvedValue({}),
  };
  const dispatcher = {
    completeStructured: vi.fn().mockRejectedValue(new Error('offline')),
  };
  const logger = { log: vi.fn(), error: vi.fn() };
  return {
    dispatcher,
    ingredients,
    service: new ContentQualityScorerService(
      logger as never,
      dispatcher as never,
      ingredients as never,
      undefined as never,
    ),
  };
}

describe('content quality availability', () => {
  it('does not turn a provider outage into a quality score', async () => {
    await expect(
      scorer().service.scoreText('A draft', 'post'),
    ).rejects.toThrow();
  });

  it('clears a stale score and marks an unavailable assessment unrated', async () => {
    const { service, ingredients } = scorer();
    await expect(
      service.scoreAndTag('asset', 'image', { organizationId: 'org' }),
    ).rejects.toThrow();
    expect(ingredients.patch).toHaveBeenCalledWith(
      'asset',
      expect.objectContaining({
        qualityScore: null,
        qualityStatus: QualityStatus.UNRATED,
      }),
    );
  });

  it('does not send an audio asset to an image-only judge', async () => {
    const { service, dispatcher } = scorer();
    await expect(
      service.scoreContent('asset', 'audio', undefined, 'org'),
    ).rejects.toThrow(/audio/i);
    expect(dispatcher.completeStructured).not.toHaveBeenCalled();
  });
});
