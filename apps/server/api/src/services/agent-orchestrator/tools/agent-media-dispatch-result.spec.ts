import { AgentMediaAssetGenerationService } from '@api/services/agent-orchestrator/tools/agent-media-asset-generation.service';
import { testMediaTaskModel } from '@api/services/router/media-task-model.fixture';
import { expect, it, vi } from 'vitest';

const context = {
  brandId: 'brand-1',
  organizationId: 'org-1',
  userId: 'user-1',
};
function createHandler() {
  const gateway = {
    generateMusic: vi.fn(),
    generateImage: vi.fn(),
    generateVideo: vi.fn(),
    generateVoice: vi.fn(),
  };
  const handler = new AgentMediaAssetGenerationService(
    { error: vi.fn(), warn: vi.fn() } as never,
    { ingredientsEndpoint: 'https://cdn.example.com/ingredients' } as never,
    gateway as never,
    { completeJourneyMission: vi.fn() } as never,
    { findOne: async () => ({ id: context.brandId }) } as never,
    testMediaTaskModel(),
  );
  return { handler, gateway };
}
it.each([
  ['music', 'generateMusic'],
  ['video', 'generateVideo'],
  ['voice', 'generateVoice'],
  ['image', 'generateImage'],
] as const)(
  'reports a failed %s job with the provider reason and no preview',
  async (type, method) => {
    const { gateway, handler } = createHandler();
    gateway[method].mockResolvedValue({
      data: {
        id: 'job-1',
        attributes: {
          status: 'FAILED',
          generationError: 'Provider refused submission',
          cdnUrl: 'https://cdn.example.com/placeholder',
        },
      },
    });
    const result = await handler[method](
      {
        text: 'test',
        prompt: 'test',
        ...(type === 'voice' ? { voiceId: 'voice-1' } : {}),
      },
      context,
    );
    expect(result).toMatchObject({
      success: false,
      error: 'Provider refused submission',
      data: { id: 'job-1', status: 'failed' },
    });
    expect(result.data).not.toHaveProperty('url');
    expect(
      result.nextActions?.some(
        (action) => action.type === 'content_preview_card',
      ),
    ).not.toBe(true);
  },
);

it.each([
  ['music', 'generateMusic'],
  ['video', 'generateVideo'],
  ['voice', 'generateVoice'],
  ['image', 'generateImage'],
] as const)(
  'keeps processing %s jobs pending even with a placeholder URL',
  async (type, method) => {
    const { gateway, handler } = createHandler();
    gateway[method].mockResolvedValue({
      data: {
        id: 'job-1',
        attributes: {
          status: 'PROCESSING',
          cdnUrl: 'https://cdn.example.com/placeholder',
        },
      },
    });
    const result = await handler[method](
      {
        text: 'test',
        prompt: 'test',
        ...(type === 'voice' ? { voiceId: 'voice-1' } : {}),
      },
      context,
    );
    expect(result).toMatchObject({
      success: true,
      data: { id: 'job-1', status: 'processing' },
    });
    expect(result.data).not.toHaveProperty('url');
    expect(result.nextActions?.[0]).toMatchObject({ status: 'processing' });
  },
);

it('returns the music job for polling when no audio is ready', async () => {
  const { gateway, handler } = createHandler();
  gateway.generateMusic.mockResolvedValue({
    data: { id: 'job-1', attributes: {} },
  });
  const result = await handler.generateMusic({ text: 'test' }, context);
  expect(result).toMatchObject({
    success: true,
    data: { id: 'job-1', status: 'processing' },
  });
  expect(result.nextActions?.[0]).toMatchObject({
    title: 'Music generating',
    status: 'processing',
    audio: [],
  });
  expect(gateway.generateMusic.mock.calls[0][0].body.waitForCompletion).toBe(
    false,
  );
});

it('rejects a completed music job without a file', async () => {
  const { gateway, handler } = createHandler();
  gateway.generateMusic.mockResolvedValue({
    data: { id: 'job-1', attributes: { status: 'GENERATED' } },
  });
  expect(await handler.generateMusic({ text: 'test' }, context)).toMatchObject({
    success: false,
    data: { id: 'job-1', status: 'failed' },
    error: 'Music generation finished without a file.',
  });
});
