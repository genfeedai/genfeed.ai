import type { LlmDispatcherService } from '@api/services/integrations/llm/llm-dispatcher.service';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { describe, expect, it, vi } from 'vitest';
import { VideoQaContinuityResolverService } from './video-qa-continuity-resolver.service';

function createHarness() {
  const llm = { chatCompletion: vi.fn() };
  const prisma = {
    model: { findMany: vi.fn() },
    organizationSetting: { findUnique: vi.fn() },
  };
  const service = new VideoQaContinuityResolverService(
    llm as unknown as LlmDispatcherService,
    asPrismaService(prisma),
  );
  return { llm, prisma, service };
}

const input = {
  characterReferenceUrls: ['https://cdn.test/face.png'],
  contactSheetUrl: 'https://cdn.test/sheet.png',
  organizationId: 'org-1',
  productReferenceUrls: [],
  runId: 'run-1',
  videoUrl: 'https://cdn.test/video.mp4',
};

function visionModel(id: string, key: string) {
  return {
    capabilities: ['vision'],
    description: null,
    id,
    isActive: true,
    isProviderVariant: false,
    isPublic: true,
    key,
    lifecycle: 'AVAILABLE',
    organizationId: null,
    recommendedFor: [],
    supportsFeatures: [],
  };
}

describe('VideoQaContinuityResolverService', () => {
  it('skips a vision model the organization turned off', async () => {
    const { llm, prisma, service } = createHarness();
    prisma.organizationSetting.findUnique.mockResolvedValue({
      defaultModel: null,
      disabledModelKeys: ['openai/vision'],
      enabledModelKeys: [],
    });
    prisma.model.findMany.mockResolvedValue([
      visionModel('model-1', 'openai/vision'),
    ]);

    await expect(service.resolve(input)).resolves.toEqual({
      skipReason: 'vision_model_unavailable',
    });
    expect(llm.chatCompletion).not.toHaveBeenCalled();
  });

  it('never sends the review to an image-reading model', async () => {
    const { llm, prisma, service } = createHarness();
    prisma.organizationSetting.findUnique.mockResolvedValue({
      defaultModel: 'openai/brand-reader',
      disabledModelKeys: [],
      enabledModelKeys: [],
    });
    prisma.model.findMany.mockResolvedValue([
      {
        ...visionModel('model-1', 'openai/brand-reader'),
        capabilities: ['vision', 'brand-ocr'],
      },
    ]);

    await expect(service.resolve(input)).resolves.toEqual({
      skipReason: 'vision_model_unavailable',
    });
    expect(llm.chatCompletion).not.toHaveBeenCalled();
  });

  it('returns an observable skip when no enabled vision model exists', async () => {
    const { llm, prisma, service } = createHarness();
    prisma.organizationSetting.findUnique.mockResolvedValue({
      defaultModel: null,
      disabledModelKeys: [],
      enabledModelKeys: [],
    });
    prisma.model.findMany.mockResolvedValue([]);

    await expect(service.resolve(input)).resolves.toEqual({
      skipReason: 'vision_model_unavailable',
    });
    expect(llm.chatCompletion).not.toHaveBeenCalled();
  });

  it('uses the configured vision model and returns structured findings', async () => {
    const { llm, prisma, service } = createHarness();
    prisma.organizationSetting.findUnique.mockResolvedValue({
      defaultModel: 'openai/vision',
      disabledModelKeys: [],
      enabledModelKeys: [],
    });
    prisma.model.findMany.mockResolvedValue([
      visionModel('model-1', 'openai/vision'),
    ]);
    llm.chatCompletion.mockResolvedValue({
      choices: [
        {
          message: {
            content: JSON.stringify({
              character: {
                confidence: 0.9,
                summary: 'Consistent.',
                verdict: 'consistent',
              },
              outfit: {
                confidence: 0.8,
                summary: 'Consistent.',
                verdict: 'consistent',
              },
              product: {
                confidence: null,
                summary: 'Not assessed.',
                verdict: 'not_assessed',
              },
            }),
          },
        },
      ],
    });

    await expect(service.resolve(input)).resolves.toEqual(
      expect.objectContaining({
        finding: expect.objectContaining({
          character: expect.objectContaining({ verdict: 'consistent' }),
          videoUrl: 'https://cdn.test/video.mp4',
        }),
        modelKey: 'openai/vision',
      }),
    );
  });
});
