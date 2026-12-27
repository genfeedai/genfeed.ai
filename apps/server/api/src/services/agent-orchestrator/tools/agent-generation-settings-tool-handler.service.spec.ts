import { AgentGenerationSettingsToolHandler } from '@api/services/agent-orchestrator/tools/agent-generation-settings-tool-handler.service';
import type { ToolExecutionContext } from '@api/services/agent-orchestrator/tools/agent-tool-executor.service';
import { describe, expect, it, vi } from 'vitest';

const ctx = {
  organizationId: 'trusted-org',
  userId: 'user',
  brandId: 'thread-brand',
} as ToolExecutionContext;
function setup() {
  const settings = {
    get: vi.fn().mockResolvedValue({ isEnabled: true }),
    set: vi.fn().mockResolvedValue({ isEnabled: false }),
  };
  const enhancement = {
    enhance: vi.fn().mockResolvedValue({
      status: 'applied',
      enhancedPrompt: 'Enhanced prompt',
    }),
  };
  const voices = {
    setBrandDefault: vi.fn().mockResolvedValue({
      creditsUsed: 0,
      data: { brandId: 'thread-brand' },
      success: true,
    }),
  };
  return {
    settings,
    handler: new AgentGenerationSettingsToolHandler(
      settings as never,
      enhancement as never,
      voices as never,
      {} as never,
    ),
    enhancement,
    voices,
  };
}

describe('AgentGenerationSettingsToolHandler', () => {
  it('sets the brand default voice without touching prompt enhancement', async () => {
    const { handler, settings } = setup();

    const result = await handler.execute(
      'set_generation_settings',
      { defaultVoice: { voiceId: 'voice-1' }, scope: 'brand' },
      ctx,
    );

    expect(result.data).toEqual({ brandId: 'thread-brand' });
    expect(settings.set).not.toHaveBeenCalled();
  });

  it('refuses a call that sets both a voice and prompt enhancement', async () => {
    const { handler } = setup();

    await expect(
      handler.execute(
        'set_generation_settings',
        {
          defaultVoice: { voiceId: 'voice-1' },
          isEnabled: true,
          scope: 'brand',
        },
        ctx,
      ),
    ).rejects.toThrow('defaultVoice or isEnabled in one call');
  });

  it('previews through the shared enhancer using only authenticated scope', async () => {
    const { handler, enhancement } = setup();
    expect(handler.handles('enhance_prompt')).toBe(true);
    const result = await handler.execute(
      'enhance_prompt',
      {
        prompt: 'A bicycle',
        contentType: 'image',
        harness: true,
        organizationId: 'foreign',
        requestedSkillSlugs: ['Cinema'],
      },
      ctx,
    );
    expect(enhancement.enhance).toHaveBeenCalledWith({
      actorUserId: ctx.userId,
      organizationId: 'trusted-org',
      brandId: 'thread-brand',
      prompt: 'A bicycle',
      contentType: 'image',
      harness: true,
      model: undefined,
      requestedSkillSlugs: ['cinema'],
    });
    expect(result).toMatchObject({
      success: true,
      creditsUsed: 1,
      isBillingDelegated: false,
      data: {
        prompt: 'Enhanced prompt',
        generationHarness: { status: 'applied' },
      },
    });
  });

  it('rethrows enhancement failures', async () => {
    const { handler, enhancement } = setup();
    const failure = new Error('boom');
    enhancement.enhance.mockRejectedValue(failure);
    await expect(
      handler.enhance({ prompt: 'A bicycle', contentType: 'image' }, ctx),
    ).rejects.toBe(failure);
  });

  it('bypasses catalog billing when the preview skips enhancement', async () => {
    const { handler, enhancement } = setup();
    enhancement.enhance.mockResolvedValue({
      status: 'skipped',
      enhancedPrompt: 'A bicycle',
    });
    expect(
      await handler.enhance(
        { prompt: 'A bicycle', contentType: 'image', harness: false },
        ctx,
      ),
    ).toMatchObject({
      success: true,
      creditsUsed: 0,
      isBillingDelegated: true,
    });
  });

  it.each([
    { prompt: '', contentType: 'image' },
    {
      prompt: 'A bicycle',
      contentType: 'image',
      requestedSkillSlugs: ['bad_slug'],
    },
    { prompt: 'A bicycle', contentType: 'audio' },
    { prompt: 'A bicycle', contentType: 'image', harness: 'false' },
  ])(
    'rejects invalid preview inputs without calling the enhancer',
    async (params) => {
      const { handler, enhancement } = setup();
      await expect(handler.enhance(params, ctx)).rejects.toThrow();
      expect(enhancement.enhance).not.toHaveBeenCalled();
    },
  );

  it('leaves reads to get_generation_options', () => {
    const { handler } = setup();
    expect(handler.handles('get_generation_settings')).toBe(false);
    expect(handler.handles('get_generation_options')).toBe(false);
    expect(handler.handles('set_generation_settings')).toBe(true);
  });

  it('reads only in the authenticated tenant and uses thread brand context', async () => {
    const { handler, settings } = setup();
    expect(await handler.get({ organizationId: 'foreign' }, ctx)).toMatchObject(
      { success: true, creditsUsed: 0 },
    );
    expect(settings.get).toHaveBeenCalledWith('trusted-org', 'thread-brand');
  });

  it('writes only in the authenticated tenant with an explicit override/reset', async () => {
    const { handler, settings } = setup();
    await handler.set(
      {
        organizationId: 'foreign',
        scope: 'brand',
        brandId: 'explicit-brand',
        isEnabled: null,
      },
      ctx,
    );
    expect(settings.set).toHaveBeenCalledWith('trusted-org', 'user', {
      scope: 'brand',
      brandId: 'explicit-brand',
      isEnabled: null,
    });
  });

  it.each(['false', 1, undefined])(
    'rejects an invalid boolean before settings mutation',
    async (isEnabled) => {
      const { handler, settings } = setup();
      await expect(
        handler.set({ scope: 'organization', isEnabled }, ctx),
      ).rejects.toThrow('boolean');
      expect(settings.set).not.toHaveBeenCalled();
    },
  );
});
