import { DEFAULT_TEXT_MODEL } from '@api/constants/default-text-model.constant';
import { TEXT_GENERATION_LIMITS } from '@api/constants/text-generation-limits.constant';
import { loadCinematicLexiconGuidance } from '@api/endpoints/ai-actions/prompts/cinematic-enhancement';
import {
  MEDIA_PROMPT_OUTPUT_CONTRACT,
  VIDEO_PROMPT_OUTPUT_CONTRACT,
} from '@api/services/prompt-enhancement/media-prompt-output.util';
import { PromptEnhancementService } from '@api/services/prompt-enhancement/prompt-enhancement.service';
import { delegateFindOneSelect } from '@api-test/mocks/service.mocks';
import { PromptStatus } from '@genfeedai/contracts';
import { describe, expect, it, vi } from 'vitest';

const input = {
  organizationId: 'org',
  brandId: 'selected-brand',
  userPrompt: '  Original creative intent\n',
};
function setup() {
  const openRouter = {
    chatCompletion: vi.fn().mockResolvedValue({
      choices: [{ message: { content: '  Enhanced creative prompt  ' } }],
      usage: { total_tokens: 15 },
    }),
  };
  const templates = {
    getRenderedPrompt: vi.fn().mockResolvedValue('Existing Studio template'),
  };
  const skills = {
    recordPromptEvidence: vi.fn().mockResolvedValue(undefined),
    resolveGenerationSkillPromptSections: vi.fn().mockResolvedValue(''),
  };
  const prompts = {
    findOne: vi.fn().mockResolvedValue(null),
    findOneSelect: delegateFindOneSelect(),
  };
  const modelRegistry = {
    resolveModelKey: vi.fn().mockResolvedValue('admin/default-text'),
  };
  const service = new PromptEnhancementService(
    openRouter as never,
    prompts as never,
    modelRegistry as never,
    templates as never,
    skills as never,
  );
  return { service, openRouter, templates, skills, prompts, modelRegistry };
}

describe('PromptEnhancementService', () => {
  it('bypasses saved text when new selections must be applied', async () => {
    const { service, prompts, skills, openRouter } = setup();
    prompts.findOne.mockResolvedValue({ id: 'saved' });
    await service.enhance({
      ...input,
      actorUserId: 'user',
      promptId: 'saved',
      contentType: 'video',
      requestedSkillSlugs: ['Cinema'],
    });
    expect(prompts.findOne).not.toHaveBeenCalled();
    expect(skills.resolveGenerationSkillPromptSections).toHaveBeenCalledWith(
      'org',
      'selected-brand',
      ['cinema'],
      { actorUserId: 'user', modality: 'video', sectionReceipts: [] },
    );
    expect(openRouter.chatCompletion).toHaveBeenCalledOnce();
  });
  it('returns what each skill added to the system prompt', async () => {
    const { service, skills } = setup();
    skills.resolveGenerationSkillPromptSections.mockImplementation(
      async (
        _org: string,
        _brand: string,
        _slugs: string[],
        context: { sectionReceipts: unknown[] },
      ) => {
        context.sectionReceipts.push({
          characters: 12,
          compilerVersion: 'generation-sections-v1',
          loadedSections: ['Camera movement'],
          mode: 'generation',
          omittedSections: [],
          slug: 'cinematic-prompting',
        });
        return 'Selected skill';
      },
    );
    const result = await service.enhance({ ...input, contentType: 'video' });
    expect(result.skillSections).toEqual([
      {
        characters: 12,
        compilerVersion: 'generation-sections-v1',
        loadedSections: ['Camera movement'],
        mode: 'generation',
        omittedSections: [],
        slug: 'cinematic-prompting',
      },
    ]);
  });
  it('rejects invalid or unresolved selections before a model call', async () => {
    const { service, skills, openRouter } = setup();
    await expect(
      service.enhance({ ...input, requestedSkillSlugs: ['bad_slug'] }),
    ).rejects.toThrow();
    skills.resolveGenerationSkillPromptSections.mockRejectedValue(
      new Error('Selected skill unavailable'),
    );
    await expect(
      service.enhance({ ...input, requestedSkillSlugs: ['cinema'] }),
    ).rejects.toThrow('Selected skill unavailable');
    expect(openRouter.chatCompletion).not.toHaveBeenCalled();
  });

  it('reuses only a completed enhancement with matching tenant, brand and exact text', async () => {
    const { service, prompts, openRouter } = setup();
    prompts.findOne.mockResolvedValue({ id: 'reviewed' });
    expect(await service.enhance({ ...input, promptId: 'reviewed' })).toEqual({
      result: input.userPrompt,
      tokensUsed: 0,
      isByok: false,
    });
    expect(prompts.findOne).toHaveBeenCalledWith({
      id: 'reviewed',
      organizationId: 'org',
      brandId: 'selected-brand',
      isDeleted: false,
      isSkipEnhancement: false,
      status: PromptStatus.GENERATED,
      enhanced: input.userPrompt,
    });
    expect(openRouter.chatCompletion).not.toHaveBeenCalled();
  });
  it('enhances normally when a saved prompt does not satisfy the scope and content query', async () => {
    const { service, openRouter } = setup();
    await service.enhance({ ...input, promptId: 'inaccessible-or-edited' });
    expect(openRouter.chatCompletion).toHaveBeenCalledOnce();
  });
  it('uses the existing model template, selected-brand skills, free model and Studio config', async () => {
    const { service, templates, skills, openRouter } = setup();
    skills.resolveGenerationSkillPromptSections.mockResolvedValue(
      'Selected skill',
    );
    expect(
      await service.enhance({
        ...input,
        actorUserId: 'user',
        model: 'provider/visual-model',
        requestedSkillSlugs: ['cinema'],
        contentType: 'image',
      }),
    ).toEqual({
      result: 'Enhanced creative prompt',
      tokensUsed: 15,
      isByok: false,
    });
    expect(templates.getRenderedPrompt).toHaveBeenCalledWith(
      'system.model.visual-model',
      {},
      'org',
    );
    expect(skills.resolveGenerationSkillPromptSections).toHaveBeenCalledWith(
      'org',
      'selected-brand',
      ['cinema'],
      { actorUserId: 'user', modality: 'image', sectionReceipts: [] },
    );
    expect(openRouter.chatCompletion).toHaveBeenCalledWith(
      {
        model: 'admin/default-text',
        reasoning: { enabled: false },
        max_tokens: TEXT_GENERATION_LIMITS.promptEnhancement,
        temperature: 0.8,
        messages: [
          {
            role: 'system',
            content: `Existing Studio template\n\nSelected skill\n\n${loadCinematicLexiconGuidance()}\n\n${MEDIA_PROMPT_OUTPUT_CONTRACT}`,
          },
          { role: 'user', content: input.userPrompt },
        ],
      },
      undefined,
    );
  });

  it('sends only the clean prompt of a coaching-style media reply', async () => {
    const { service, openRouter } = setup();
    openRouter.chatCompletion.mockResolvedValue({
      choices: [
        {
          message: {
            content:
              '## Image Prompt\n**Recommended model:** Flux 2 Dev\n### Prompt\nA red bicycle at dawn.\n### Negative prompt\nblurry\n### Generation settings\n- Steps: 30',
          },
        },
      ],
      usage: { total_tokens: 9 },
    });
    expect(await service.enhance({ ...input, contentType: 'image' })).toEqual({
      result: 'A red bicycle at dawn.',
      negativePrompt: 'blurry',
      tokensUsed: 9,
      isByok: false,
    });
  });

  it('rejects a media reply with no prompt left in it', async () => {
    const { service, openRouter } = setup();
    openRouter.chatCompletion.mockResolvedValue({
      choices: [{ message: { content: 'Recommended model: Flux 2 Dev' } }],
    });
    await expect(
      service.enhance({ ...input, contentType: 'image' }),
    ).rejects.toThrow('invalid response');
  });

  it('leaves text enhancement replies untouched', async () => {
    const { service, openRouter } = setup();
    openRouter.chatCompletion.mockResolvedValue({
      choices: [{ message: { content: '### Prompt\nKeep my markdown' } }],
    });
    expect((await service.enhance(input)).result).toBe(
      '### Prompt\nKeep my markdown',
    );
  });

  it.each(['image', 'video'] as const)(
    'reuses the cinematic fallback when the %s model template is unavailable',
    async (contentType) => {
      const { service, templates, openRouter } = setup();
      templates.getRenderedPrompt.mockRejectedValue(
        new Error('Template missing'),
      );
      await service.enhance({
        ...input,
        contentType,
        model: 'provider/unknown',
      });
      expect(openRouter.chatCompletion).toHaveBeenCalledWith(
        expect.objectContaining({
          messages: [
            expect.objectContaining({
              content: expect.stringContaining('Cinematography vocabulary'),
            }),
            { role: 'user', content: input.userPrompt },
          ],
        }),
        undefined,
      );
    },
  );

  it('uses the existing cinematic fallback for a blank template', async () => {
    const { service, templates, openRouter } = setup();
    templates.getRenderedPrompt.mockResolvedValue('  ');
    await service.enhance({ ...input, contentType: 'image' });
    expect(
      openRouter.chatCompletion.mock.calls[0]?.[0].messages[0].content,
    ).toContain('Cinematography vocabulary');
  });

  it.each([
    ['a custom template that replaces the default guidance', 'House style.'],
    ['the default guidance', '  '],
  ])(
    'gives the enhancer the production vocabulary once with %s',
    async (_label, template) => {
      const { service, templates, openRouter } = setup();
      templates.getRenderedPrompt.mockResolvedValue(template);
      await service.enhance({
        ...input,
        contentType: 'image',
        structuredOutput: true,
      });

      const system = String(
        openRouter.chatCompletion.mock.calls[0]?.[0].messages[0].content,
      );
      expect(system.split('- Rembrandt lighting:')).toHaveLength(2);
    },
  );

  it('preserves explicit Studio template keys without a model', async () => {
    const { service, templates } = setup();
    await service.enhance({ ...input, systemPromptKey: 'system.custom' });
    expect(templates.getRenderedPrompt).toHaveBeenCalledWith(
      'system.custom',
      {},
      'org',
    );
  });

  it('preserves server-prepared Agent context and BYOK without template replacement', async () => {
    const { service, templates, openRouter } = setup();
    expect(
      await service.enhance(input, {
        preparedSystemPrompt: 'Existing assembled Agent brand context',
        byokApiKey: 'byok-fixture',
      }),
    ).toMatchObject({ isByok: true });
    expect(templates.getRenderedPrompt).not.toHaveBeenCalled();
    expect(openRouter.chatCompletion).toHaveBeenCalledWith(
      expect.objectContaining({
        messages: [
          { role: 'system', content: 'Existing assembled Agent brand context' },
          { role: 'user', content: input.userPrompt },
        ],
      }),
      'byok-fixture',
    );
  });

  it.each(['', '  ', 'x'.repeat(8001)])(
    'rejects an invalid provider result',
    async (result) => {
      const { service, openRouter } = setup();
      openRouter.chatCompletion.mockResolvedValue({
        choices: [{ message: { content: result } }],
        usage: { total_tokens: 15 },
      });
      await expect(service.enhance(input)).rejects.toThrow('invalid response');
    },
  );

  it('propagates provider errors to the caller for its existing failure behavior', async () => {
    const { service, openRouter } = setup();
    openRouter.chatCompletion.mockRejectedValue(new Error('Provider failed'));
    await expect(service.enhance(input)).rejects.toThrow('Provider failed');
  });

  it('enhances with the Admin default TEXT model, seeded by the product text default', async () => {
    const { service, openRouter, modelRegistry } = setup();

    await service.enhance(input);

    expect(modelRegistry.resolveModelKey).toHaveBeenCalledWith(
      undefined,
      DEFAULT_TEXT_MODEL,
    );
    expect(openRouter.chatCompletion).toHaveBeenCalledWith(
      expect.objectContaining({
        model: 'admin/default-text',
        reasoning: { enabled: false },
      }),
      undefined,
    );
    expect(JSON.stringify(openRouter.chatCompletion.mock.calls)).not.toContain(
      ':free',
    );
  });

  it('tells the rewrite what is attached so it writes motion from the start frame only', async () => {
    const { service, openRouter } = setup();

    await service.enhance({
      ...input,
      contentType: 'video',
      generationContext: {
        durationSeconds: 5,
        hasStartFrame: true,
        references: [{ role: 'a reference image' }],
      },
    });

    const { messages } = openRouter.chatCompletion.mock.calls[0]?.[0] ?? {};
    const [system] = messages;
    expect(system.content).toContain('Attached to this generation (binding):');
    expect(system.content).toContain('image 1 is a reference image');
    expect(system.content).toContain('Write only the motion and the change');
    expect(system.content).toContain('Clip length: 5 seconds');
  });

  it('gives a video rewrite the clip contract, the subject rule and the binding direction', async () => {
    const { service, openRouter } = setup();

    await service.enhance({
      ...input,
      contentType: 'video',
      creativeDirection: {
        durationSeconds: 10,
        lines: ['Camera movement: static', 'Style: 3D animated'],
      },
      subjectRule: 'This brand is software. Depict the person.',
    });

    const { messages } = openRouter.chatCompletion.mock.calls[0]?.[0] ?? {};
    const [system, user] = messages;
    expect(system.content).toContain(VIDEO_PROMPT_OUTPUT_CONTRACT);
    expect(system.content).not.toContain(MEDIA_PROMPT_OUTPUT_CONTRACT);
    expect(system.content).toContain(
      'Subject rule (applies to what is depicted, never to be quoted):\nThis brand is software. Depict the person.',
    );
    expect(system.content).toContain(
      'Creative direction chosen by the user (binding):\n- Camera movement: static\n- Style: 3D animated\n- Clip length: 10 seconds',
    );
    expect(user).toEqual({ role: 'user', content: input.userPrompt });
  });

  it('puts the brand brief in the system content, before the user prompt, for a media rewrite', async () => {
    const { service, openRouter } = setup();

    await service.enhance({
      ...input,
      contentType: 'video',
      brandBrief: 'Brand brief for this media:\nPalette: red.',
    });

    const { messages } = openRouter.chatCompletion.mock.calls[0]?.[0] ?? {};
    const [system, user] = messages;
    expect(system.content).toContain(
      'Brand brief for this media:\nPalette: red.',
    );
    expect(user).toEqual({ role: 'user', content: input.userPrompt });
  });

  it('keeps the image contract for image rewrites and adds no direction block', async () => {
    const { service, openRouter } = setup();

    await service.enhance({ ...input, contentType: 'image' });

    const system = openRouter.chatCompletion.mock.calls[0]?.[0].messages[0];
    expect(system.content).toContain(MEDIA_PROMPT_OUTPUT_CONTRACT);
    expect(system.content).not.toContain('Creative direction');
    expect(system.content).not.toContain('Subject rule');
  });

  it('returns enhanced prompt without waiting on slow or failing skill evidence recording', async () => {
    const { service, skills, openRouter } = setup();
    openRouter.chatCompletion.mockResolvedValue({
      choices: [{ message: { content: 'Enhanced non-blocking prompt' } }],
    });
    skills.resolveGenerationSkillPromptSections.mockImplementation(
      async (
        _org: string,
        _brand: string,
        _slugs: string[],
        context: { sectionReceipts: unknown[] },
      ) => {
        context.sectionReceipts.push({
          characters: 22,
          compilerVersion: 'generation-sections-v1',
          loadedSections: ['Lighting'],
          mode: 'generation',
          omittedSections: [],
          slug: 'cinematic',
        });
        return 'Use moody rim lighting';
      },
    );
    skills.recordPromptEvidence.mockReturnValue(
      Promise.reject(new Error('evidence write failed')),
    );

    const result = await service.enhance({
      ...input,
      contentType: 'image',
      requestedSkillSlugs: ['cinematic'],
    });

    expect(result.result).toBe('Enhanced non-blocking prompt');
    expect(result.skillSections).toHaveLength(1);
    expect(result.skillSections?.[0]?.slug).toBe('cinematic');
  });

  it('requests strict JSON schema in structuredOutput mode, locks user picks, strips intent, and compiles clean prose', async () => {
    const { service, openRouter } = setup();
    openRouter.chatCompletion.mockResolvedValue({
      choices: [
        {
          message: {
            content: JSON.stringify({
              action: 'pausing mid-sip',
              assetType: 'image',
              avoid: ['watermarks'],
              camera: 'wide shot',
              intent: 'Instagram launch creative',
              lens: '50mm',
              lighting: 'harsh neon',
              mood: 'warm',
              scene: 'sunlit minimalist cafe',
              style: 'cartoon',
              subject: 'startup founder holding an espresso cup',
              theme: 'black and white',
              visibleText: null,
            }),
          },
        },
      ],
      usage: { total_tokens: 33 },
    });

    const result = await service.enhance({
      ...input,
      contentType: 'image',
      lockedSlots: { camera: 'close-up', lighting: 'golden-hour' },
      structuredOutput: true,
    });

    expect(openRouter.chatCompletion).toHaveBeenCalledWith(
      expect.objectContaining({
        response_format: expect.objectContaining({
          json_schema: expect.objectContaining({
            name: 'structured_image_prompt',
            strict: true,
          }),
          type: 'json_schema',
        }),
      }),
      undefined,
    );
    expect(result.structuredPrompt).toMatchObject({
      assetType: 'image',
      camera: 'close up',
      intent: 'Instagram launch creative',
      lighting: 'golden hour',
      subject: 'startup founder holding an espresso cup',
    });
    expect(result.slotProvenance).toMatchObject({
      camera: 'user',
      lighting: 'user',
      subject: 'enhanced',
    });
    expect(result.result).not.toContain('Instagram');
    expect(result.result).toContain('Close up, 50mm.');
    expect(result.result).toContain('Golden hour.');
    expect(result.negativePrompt).toBe('watermarks');
  });

  it('falls back cleanly to prose parsing when a provider ignores structuredOutput response_format', async () => {
    const { service, openRouter } = setup();
    openRouter.chatCompletion.mockResolvedValue({
      choices: [
        { message: { content: 'A clean fallback prose prompt for the bike.' } },
      ],
      usage: { total_tokens: 12 },
    });

    const result = await service.enhance({
      ...input,
      contentType: 'image',
      structuredOutput: true,
    });

    expect(result.result).toBe('A clean fallback prose prompt for the bike.');
    expect(result.structuredPrompt).toBeUndefined();
  });
});
