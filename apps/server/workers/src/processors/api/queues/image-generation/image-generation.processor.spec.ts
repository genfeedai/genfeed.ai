import type { ImageGenerationProviderDispatchService } from '@api/collections/images/services/image-generation-provider-dispatch.service';
import { toReplicateProviderError } from '@api/services/integrations/replicate/errors/replicate-provider.error';
import type { ImageGenerationJobData } from '@genfeedai/contracts/queue';
import { createMockLogger } from '@libs/logger/logger.mock';
import { ImageGenerationProcessor } from '@workers/processors/api/queues/image-generation/image-generation.processor';
import type { Job } from 'bullmq';
import { beforeEach, describe, expect, it } from 'vitest';

describe('ImageGenerationProcessor', () => {
  let executedPayloads: ImageGenerationJobData[];
  let warnings: unknown[][];
  let nextError: Error | null;
  let processor: ImageGenerationProcessor;

  beforeEach(() => {
    executedPayloads = [];
    warnings = [];
    nextError = null;

    processor = new ImageGenerationProcessor(
      {
        executeQueuedJob: async (data: ImageGenerationJobData) => {
          if (nextError) {
            throw nextError;
          }
          executedPayloads.push(data);
        },
      } as unknown as ImageGenerationProviderDispatchService,
      createMockLogger({
        warn: (...entry: unknown[]) => {
          warnings.push(entry);
        },
      }),
    );
  });

  it('executes valid queued image generation jobs', async () => {
    const payload = {
      billing: { amount: 10, settlement: 'completion' },
      brand: { id: 'brand-1' },
      createImageDto: { model: 'fal-ai/nano-banana-2', text: 'sunrise' },
      height: 1024,
      ingredientId: 'img-1',
      metadataId: 'meta-1',
      model: 'fal-ai/nano-banana-2',
      outputs: 1,
      pendingIngredientIds: ['img-1'],
      promptBuilderBrand: { label: 'Brand' },
      promptData: { id: 'prompt-1', original: 'sunrise' },
      referenceIds: [],
      referenceImageUrl: null,
      referenceImageUrls: [],
      user: { id: 'auth-1', organizationId: 'org-1', userId: 'user-1' },
      websocketUrl: '/images/img-1',
      width: 1024,
    } as ImageGenerationJobData;

    await processor.process({
      data: payload,
      id: 'image-gen-img-1',
    } as unknown as Job<ImageGenerationJobData>);

    expect(executedPayloads).toEqual([payload]);
  });

  it('propagates execution errors so BullMQ marks the job failed', async () => {
    nextError = new Error('Provider rejected generation');

    await expect(
      processor.process({
        data: {
          ingredientId: 'img-fail',
          metadataId: 'meta-fail',
          model: 'fal-ai/nano-banana-2',
          user: { id: 'auth-1', organizationId: 'org-1', userId: 'user-1' },
        } as ImageGenerationJobData,
        id: 'image-gen-img-fail',
      } as unknown as Job<ImageGenerationJobData>),
    ).rejects.toThrow('Provider rejected generation');
  });

  it('ignores malformed payloads without failing repeatedly', async () => {
    await expect(
      processor.process({
        data: {} as ImageGenerationJobData,
        id: 'image-gen-bad',
      } as unknown as Job<ImageGenerationJobData>),
    ).resolves.toBeUndefined();

    expect(executedPayloads).toEqual([]);
    expect(warnings).toHaveLength(1);
  });

  it.each([
    [402, 'insufficient credit'],
    [429, 'rate limit'],
  ])(
    'swallows Replicate %i (%s) quota errors after dispatch finalized the failure',
    async (status) => {
      nextError = toReplicateProviderError({
        message: `status ${status}`,
        response: { status },
      });

      await expect(
        processor.process({
          data: {
            ingredientId: 'img-quota',
            metadataId: 'meta-quota',
            model: 'black-forest-labs/flux-schnell',
            user: { id: 'auth-1', organizationId: 'org-1', userId: 'user-1' },
          } as ImageGenerationJobData,
          id: 'image-gen-quota',
        } as unknown as Job<ImageGenerationJobData>),
      ).resolves.toBeUndefined();

      expect(warnings).toHaveLength(1);
    },
  );
});
