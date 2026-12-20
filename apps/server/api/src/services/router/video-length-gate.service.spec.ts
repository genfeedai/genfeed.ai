import type { ToolExecutionContext } from '@api/services/agent-orchestrator/tools/agent-tool-executor.service';
import { testMediaTaskModel } from '@api/services/router/media-task-model.fixture';
import { VideoLengthGateService } from '@api/services/router/video-length-gate.service';
import { VideoLengthUnavailableException } from '@api/services/router/video-length-unavailable.exception';
import { MODEL_KEYS } from '@genfeedai/contracts/constants';
import { BadRequestException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';

const ctx = {
  brandId: 'brand-1',
  organizationId: 'org-1',
  threadId: 'thread-1',
  userId: 'user-1',
} as unknown as ToolExecutionContext;

const VEO = MODEL_KEYS.REPLICATE_GOOGLE_VEO_3_1;

function build(options?: { canPlan?: boolean; routerError?: Error }) {
  const selectModel = options?.routerError
    ? vi.fn().mockRejectedValue(options.routerError)
    : vi.fn().mockResolvedValue({ selectedModel: 'any' });
  const gate = new VideoLengthGateService(
    testMediaTaskModel(),
    { selectModel } as never,
    {
      canStartWork: vi.fn().mockResolvedValue(options?.canPlan ?? true),
    } as never,
  );
  return { gate, selectModel };
}

describe('VideoLengthGateService', () => {
  const tooLong = new VideoLengthUnavailableException(60, 45);

  it('refuses a 60 second clip and points to a several-clip plan', async () => {
    const { gate } = build({ routerError: tooLong });

    const refusal = await gate.refusal({ duration: 60, prompt: 'A film' }, ctx);

    expect(refusal).toMatchObject({ creditsUsed: 0, success: false });
    expect(refusal?.error).toContain('45 seconds, and 60 seconds');
    expect(refusal?.error).toContain('action=plan_video');
    expect(refusal?.error).toContain('45 seconds or less');
  });

  it('offers only the longest length when the workspace cannot plan clips', async () => {
    const { gate } = build({ canPlan: false, routerError: tooLong });

    const refusal = await gate.refusal({ duration: 60 }, ctx);

    expect(refusal?.error).toContain('Offer 45 seconds or less.');
    expect(refusal?.error).not.toContain('plan_video');
  });

  it('checks the length set in the composer before the one the agent passes', async () => {
    const { gate } = build({ routerError: tooLong });

    const refusal = await gate.refusal({ duration: 8 }, {
      ...ctx,
      generationSettings: { duration: 60 },
    } as ToolExecutionContext);

    expect(refusal?.success).toBe(false);
  });

  it('refuses a named model at a length it cannot run', async () => {
    const { gate } = build();

    const refusal = await gate.refusal({ duration: 15, model: VEO }, ctx);

    expect(refusal?.error).toContain(
      `${VEO} makes clips of up to 8 seconds, and 15 seconds were requested`,
    );
  });

  it.each([
    ['a named model within its range', { duration: 8, model: VEO }],
    ['a named model and no length', { model: VEO }],
    ['a model with no known lengths', { duration: 60, model: 'acme/unknown' }],
    ['an edit of an existing video', { duration: 60, sourceVideoId: 'video' }],
  ])('lets %s through', async (_name, params) => {
    const { gate } = build({ routerError: tooLong });

    await expect(gate.refusal(params, ctx)).resolves.toBeNull();
  });

  it('lets a length some model reaches through', async () => {
    const { gate } = build();

    await expect(gate.refusal({ duration: 30 }, ctx)).resolves.toBeNull();
  });

  it('checks the length on the balanced Auto table the chat video runs on', async () => {
    const { gate, selectModel } = build();

    await gate.refusal({ duration: 30 }, {
      ...ctx,
      generationPriority: 'quality',
    } as ToolExecutionContext);
    expect(selectModel).toHaveBeenLastCalledWith(
      expect.objectContaining({ duration: 30, prioritize: 'balanced' }),
    );

    await gate.refusal({ duration: 30 }, {
      ...ctx,
      isBestQualityRequested: true,
    } as ToolExecutionContext);
    expect(selectModel).toHaveBeenLastCalledWith(
      expect.objectContaining({ prioritize: 'quality' }),
    );
  });

  it('leaves any other routing failure to the run', async () => {
    const { gate } = build({
      routerError: new BadRequestException('No active models'),
    });

    await expect(gate.refusal({ duration: 60 }, ctx)).resolves.toBeNull();
  });
});
