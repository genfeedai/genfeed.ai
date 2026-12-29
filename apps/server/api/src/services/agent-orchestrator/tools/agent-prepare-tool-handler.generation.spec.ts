import { AgentMessagesService } from '@api/collections/agent-messages/services/agent-messages.service';
import { AgentPrepareToolHandler } from '@api/services/agent-orchestrator/tools/agent-prepare-tool-handler.service';
import type { ToolExecutionContext } from '@api/services/agent-orchestrator/tools/agent-tool-executor.service';
import { requireUiAction } from '@api-test/helpers/agent-ui-action';
import { AgentGenerationMode } from '@genfeedai/contracts';
import { DEFAULT_AGENT_VIDEO_DURATION_SECONDS } from '@genfeedai/contracts/constants';
import { describe, expect, it, vi } from 'vitest';

type PrepareHandlerCtor = ConstructorParameters<typeof AgentPrepareToolHandler>;

const ctx = {
  organizationId: 'org-1',
  threadId: 'thread-1',
  userId: 'user-1',
} as ToolExecutionContext;

function createHandler(
  getRecentMessages?: ReturnType<typeof vi.fn>,
  isCodedMotionAvailable = true,
  lengthRefusal: unknown = null,
): AgentPrepareToolHandler {
  const messagesService = {
    getRecentMessages: getRecentMessages ?? vi.fn().mockResolvedValue([]),
  };

  return new AgentPrepareToolHandler(
    {} as PrepareHandlerCtor[0],
    {} as PrepareHandlerCtor[1],
    {} as PrepareHandlerCtor[2],
    { isAvailable: async () => isCodedMotionAvailable } as never,
    { refusal: async () => lengthRefusal } as never,
    undefined,
    undefined,
    undefined,
    messagesService as unknown as AgentMessagesService,
  );
}

describe('AgentPrepareToolHandler.prepareGeneration', () => {
  it('refuses a clip longer than any model makes instead of showing a card', async () => {
    const tooLong = { creditsUsed: 0, error: 'too long', success: false };

    const result = await createHandler(
      undefined,
      true,
      tooLong,
    ).prepareGeneration(
      { duration: 60, generationType: 'video', prompt: 'A film' },
      ctx,
    );

    expect(result).toBe(tooLong);
  });

  it('marks a generation review card pending without a generation charge', async () => {
    const result = await createHandler().prepareGeneration(
      { generationType: 'video', prompt: 'A synthetic blue cube' },
      ctx,
    );
    expect(result).toMatchObject({
      approvalStatus: 'pending',
      creditsUsed: 0,
      isBillingDelegated: true,
      requiresConfirmation: true,
      success: true,
    });
  });

  it('preserves normalized selections and enhancement override on the review card', async () => {
    const result = await createHandler().prepareGeneration(
      {
        generationType: 'video',
        prompt: 'A coast',
        requestedSkillSlugs: ['Cinema'],
        harness: false,
      },
      ctx,
    );
    expect(
      requireUiAction(result.nextActions, 'generation_action_card')
        .generationParams,
    ).toMatchObject({
      requestedSkillSlugs: ['cinema'],
      harness: false,
    });
    await expect(
      createHandler().prepareGeneration(
        {
          generationType: 'image',
          prompt: 'A coast',
          requestedSkillSlugs: ['bad_slug'],
        },
        ctx,
      ),
    ).rejects.toThrow();
  });

  it('prepares the first generate in a thread', async () => {
    const result = await createHandler().prepareGeneration(
      {
        generationType: 'image',
        prompt: 'A red apple on a table',
      },
      ctx,
    );

    expect(result.success).toBe(true);
    expect(result.nextActions?.[0]).toEqual(
      expect.objectContaining({
        generationType: 'image',
        title: 'Generate Image',
        type: 'generation_action_card',
      }),
    );
    expect(result.nextActions?.[0]).toEqual(
      expect.objectContaining({
        generationParams: expect.not.objectContaining({ useIdentity: true }),
      }),
    );
  });

  it('marks a generation card when the source used brand identity', async () => {
    const result = await createHandler().prepareGeneration(
      {
        generationType: 'video',
        prompt: 'Say this as the brand identity',
        useIdentity: true,
      },
      ctx,
    );

    expect(result.success).toBe(true);
    expect(result.nextActions?.[0]).toEqual(
      expect.objectContaining({
        generationParams: expect.objectContaining({ useIdentity: true }),
        generationType: 'video',
        type: 'generation_action_card',
      }),
    );
  });

  it('shows the duration the video tool will render when none is given (#7680)', async () => {
    const result = await createHandler().prepareGeneration(
      { generationType: 'video', prompt: 'Waves on a beach' },
      ctx,
    );

    expect(result.nextActions?.[0]).toEqual(
      expect.objectContaining({
        generationParams: expect.objectContaining({
          duration: DEFAULT_AGENT_VIDEO_DURATION_SECONDS,
        }),
      }),
    );
  });

  it('leaves the video card on its draft first pass unless the full render is requested (#7727)', async () => {
    const handler = createHandler();
    const byDefault = await handler.prepareGeneration(
      { generationType: 'video', prompt: 'Waves on a beach' },
      ctx,
    );
    const full = await handler.prepareGeneration(
      { generationType: 'video', isDraft: false, prompt: 'Waves on a beach' },
      ctx,
    );

    // The card reads an absent isDraft as "draft first".
    expect(byDefault.nextActions?.[0]).toMatchObject({
      generationParams: expect.not.objectContaining({ isDraft: false }),
    });
    expect(full.nextActions?.[0]).toMatchObject({
      generationParams: expect.objectContaining({ isDraft: false }),
    });
  });

  it('opens a video card on the priority the chat routes on', async () => {
    const handler = createHandler();
    const auto = await handler.prepareGeneration(
      { generationType: 'video', prompt: 'Waves on a beach' },
      ctx,
    );
    const best = await handler.prepareGeneration(
      { generationType: 'video', prompt: 'Waves on a beach' },
      { ...ctx, isBestQualityRequested: true },
    );
    const image = await handler.prepareGeneration(
      { generationType: 'image', prompt: 'A red apple' },
      ctx,
    );

    expect(auto.nextActions?.[0]).toMatchObject({
      generationParams: expect.objectContaining({ prioritize: 'balanced' }),
    });
    expect(best.nextActions?.[0]).toMatchObject({
      generationParams: expect.objectContaining({ prioritize: 'quality' }),
    });
    expect(image.nextActions?.[0]).toMatchObject({
      generationParams: expect.not.objectContaining({
        prioritize: expect.anything(),
      }),
    });
  });

  it('never marks an image card as a draft (#7727)', async () => {
    const result = await createHandler().prepareGeneration(
      { generationType: 'image', isDraft: false, prompt: 'A red apple' },
      ctx,
    );

    expect(result.nextActions?.[0]).toMatchObject({
      generationParams: expect.not.objectContaining({ isDraft: false }),
    });
  });

  it('does not prepare a provider video card for a motion-graphics request (#7680)', async () => {
    const result = await createHandler().prepareGeneration(
      {
        generationType: 'video',
        prompt:
          'Create and render a five-second branded motion graphics video using the motion/visual-code renderer',
      },
      ctx,
    );

    expect(result).toMatchObject({ creditsUsed: 0, success: false });
    expect(result.error).toContain('quote_visual_code_generation');
    expect(result.nextActions).toBeUndefined();
  });

  it('says coded motion is unavailable, and prepares no video card, while the renderer is down', async () => {
    const result = await createHandler(undefined, false).prepareGeneration(
      { generationType: 'video', prompt: 'A kinetic typography title card' },
      ctx,
    );

    expect(result).toMatchObject({ creditsUsed: 0, success: false });
    expect(result.error).toContain('not available here right now');
    expect(result.error).not.toContain('quote_visual_code_generation');
    expect(result.nextActions).toBeUndefined();
  });

  it('prepares the same prompt when the person picked Video in the composer', async () => {
    const result = await createHandler().prepareGeneration(
      {
        generationType: 'video',
        prompt: 'A motion graphics style intro for my channel',
      },
      { ...ctx, generationMode: AgentGenerationMode.VIDEO },
    );

    expect(result.success).toBe(true);
    expect(result.nextActions?.[0]).toEqual(
      expect.objectContaining({ type: 'generation_action_card' }),
    );
  });

  it('refuses video in an image conversation', async () => {
    const getRecentMessages = vi.fn().mockResolvedValue([
      {
        metadata: {
          uiActions: [
            {
              generationType: 'image',
              id: 'generation-image',
              type: 'generation_action_card',
            },
          ],
        },
      },
    ]);

    const result = await createHandler(getRecentMessages).prepareGeneration(
      {
        generationType: 'video',
        prompt: 'A red apple on a table',
      },
      ctx,
    );

    expect(result.success).toBe(false);
    expect(result.error).toBe(
      'This conversation is for image generation. Start a new chat to generate video.',
    );
    expect(result.nextActions).toBeUndefined();
  });
});
