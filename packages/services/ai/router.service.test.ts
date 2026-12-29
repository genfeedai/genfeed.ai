import { ModelCategory } from '@genfeedai/contracts';
import { installFakeHttpRoutes } from '@services/__mocks__/http-routes.fake';
import { RouterService } from '@services/ai/router.service';
import { describe, expect, it } from 'vitest';

const service = new RouterService('router-token');

describe('RouterService', () => {
  it.each([
    [
      'image',
      () =>
        service.selectImageModel('A fox', {
          height: 720,
          outputs: 2,
          prioritize: 'quality',
          width: 1280,
        }),
      {
        category: ModelCategory.IMAGE,
        dimensions: { height: 720, width: 1280 },
        outputs: 2,
        prioritize: 'quality',
        prompt: 'A fox',
      },
    ],
    [
      'video',
      () =>
        service.selectVideoModel('A fox', {
          duration: 8,
          height: 720,
          speech: 'Hello',
          width: 1280,
        }),
      {
        category: ModelCategory.VIDEO,
        dimensions: { height: 720, width: 1280 },
        duration: 8,
        prompt: 'A fox',
        speech: 'Hello',
      },
    ],
    [
      'text',
      () => service.selectTextModel('A fox', { prioritize: 'speed' }),
      { category: ModelCategory.TEXT, prioritize: 'speed', prompt: 'A fox' },
    ],
  ])(
    'asks for a %s model with the given options',
    async (_kind, select, body) => {
      const recommendation = { selectedModel: 'provider/model-1' };
      const http = installFakeHttpRoutes(service, {
        'POST /select-model': recommendation,
      });

      expect(await select()).toEqual(recommendation);
      expect(http.bodies['POST /select-model']).toEqual([body]);
    },
  );

  it('returns an unavailable quote instead of throwing', async () => {
    const quote = { isAvailable: false, unavailableReason: 'pricing_missing' };
    installFakeHttpRoutes(service, {
      'POST /estimate-generation-credits': quote,
    });

    expect(
      await service.estimateGenerationCredits(
        {} as Parameters<RouterService['estimateGenerationCredits']>[0],
      ),
    ).toEqual(quote);
  });
});
