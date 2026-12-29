import { runWithActionOrigin } from '@api/action-origin/action-origin.context';
import { BrandsService } from '@api/collections/brands/services/brands.service';
import { HarnessProfilesService } from '@api/collections/harness-profiles/services/harness-profiles.service';
import { toIngredientCreateData } from '@api/collections/ingredients/utils/ingredient-create-data.util';
import { assertApprovalMediaReady } from '@api/publish-approvals/publish-approval-media-gate';
import { BrandIdentityIntegrityError } from '@api/services/branded-generation-receipts/brand-identity-snapshot-projection.util';
import { GenerationHarnessSettingsService } from '@api/services/harness/generation-harness-settings.service';
import { ContentHarnessService } from '@api/services/harness/harness.service';
import { HarnessGenerationService } from '@api/services/harness/harness-generation.service';
import {
  type MediaPromptEnhancementInput,
  MediaPromptEnhancementService,
} from '@api/services/harness/media-prompt-enhancement.service';
import { MediaAssessmentService } from '@api/services/media-assessment/media-assessment.service';
import {
  PromptEnhancementResponseError,
  PromptEnhancementService,
} from '@api/services/prompt-enhancement/prompt-enhancement.service';
import { brandAccessFixture } from '@api/shared/testing/brand-access.fixture';
import { ActionOrigin, CredentialPlatform } from '@genfeedai/contracts';
import { DEFAULT_PLATFORM_FEATURE_SETTINGS } from '@genfeedai/contracts/constants';
import { brandOfferingSubjectLock } from '@genfeedai/helpers/brand/brand-offering.helper';
import { ConfigService } from '@libs/config/config.service';
import { LoggerService } from '@libs/logger/logger.service';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
} from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';

const SNAPSHOT_VOICE = {
  audience: [],
  avoid: [],
  messagingPillars: [],
  values: [],
};

function setup(enabled = true) {
  const settings = {
    get: vi.fn().mockResolvedValue({ isEnabled: enabled, source: 'brand' }),
  };
  const harness = {
    resolveBrief: vi.fn().mockResolvedValue({
      appliedPacks: ['public-pack'],
      systemDirectives: [],
      styleDirectives: [],
      guardrails: [],
      sources: [],
      metadata: { contentType: 'image' },
    }),
    formatBrief: vi.fn().mockReturnValue('Private guidance'),
  };
  const packs = {
    listLoadedPackVersions: vi.fn().mockResolvedValue([
      { id: 'public-pack', version: '1.2.3' },
      { id: 'unused', version: '1' },
    ]),
  };
  const promptEnhancement = {
    resolveModel: vi.fn().mockResolvedValue('admin/default-text'),
    enhance: vi.fn().mockResolvedValue({
      result: 'A cinematic view of a red bicycle',
      tokensUsed: 10,
      isByok: false,
    }),
  };
  const logger = { error: vi.fn(), warn: vi.fn() };
  const modes = {
    resolve: vi.fn().mockResolvedValue({ mode: 'approved_brand' }),
  };
  const snapshots = {
    preview: vi.fn().mockResolvedValue({
      revisionId: 'revision-approved',
      revisionVersion: 3,
      generationRules: {},
      identity: { name: 'Brand' },
      voice: SNAPSHOT_VOICE,
    }),
    previewProvisional: vi.fn().mockResolvedValue({
      generationRules: {},
      identity: { name: 'Brand' },
      revisionId: 'revision-draft',
      revisionVersion: 4,
      voice: SNAPSHOT_VOICE,
    }),
  };
  return {
    logger,
    modes,
    snapshots,
    settings,
    harness,
    packs,
    promptEnhancement,
    service: new MediaPromptEnhancementService(
      settings as never,
      harness as never,
      packs as never,
      promptEnhancement as never,
      modes as never,
      snapshots as never,
      logger as never,
    ),
  };
}
const input = {
  actorUserId: 'user',
  organizationId: 'org',
  brandId: 'brand',
  prompt: '  A red bicycle.\n',
  contentType: 'image' as const,
  model: 'image-model',
};

describe('MediaPromptEnhancementService', () => {
  it('rejects selected skills when enhancement is disabled before any model work', async () => {
    const { service, promptEnhancement, harness } = setup(false);
    await expect(
      service.enhance({ ...input, requestedSkillSlugs: ['cinema'] }),
    ).rejects.toThrow('Enable enhancement');
    expect(promptEnhancement.enhance).not.toHaveBeenCalled();
    expect(harness.resolveBrief).not.toHaveBeenCalled();
  });
  describe('Knowledge', () => {
    const citation = {
      kind: 'TEXT',
      purpose: 'BRAND_TRUTH',
      sourceId: 'source-1',
      title: 'Brand facts',
      version: 2,
      versionId: 'version-2',
    };

    it('grounds an explicit pick even when brand enhancement is off, and records receipts', async () => {
      const { service, harness } = setup(false);
      harness.resolveBrief.mockResolvedValue({
        appliedPacks: [],
        systemDirectives: [],
        styleDirectives: [],
        guardrails: [],
        sources: [
          {
            content: 'Our mascot is a teal heron named Pim.',
            id: 'knowledge-1',
            kind: 'brand_voice',
            metadata: { citation, relevance: 0.55 },
          },
        ],
        metadata: { contentType: 'image' },
      });

      const receipt = await service.enhance({
        ...input,
        knowledgeSelection: { sourceIds: ['source-1'] },
      });

      expect(harness.resolveBrief).toHaveBeenCalledWith(
        expect.objectContaining({
          knowledgeSelection: { sourceIds: ['source-1'] },
        }),
      );
      expect(receipt.status).toBe('applied');
      expect(receipt.source).toBe('request');
      expect(receipt.enhancedPrompt).toContain(
        'Our mascot is a teal heron named Pim.',
      );
      expect(receipt.knowledgeReceipts).toEqual([
        expect.objectContaining({
          excerpt: 'Our mascot is a teal heron named Pim.',
          relevance: 0.55,
          sourceId: 'source-1',
          version: 2,
          versionId: 'version-2',
        }),
      ]);
    });

    it('treats an empty pick as automatic retrieval', async () => {
      const { service, harness } = setup();
      await service.enhance({ ...input, knowledgeSelection: {} });

      expect(harness.resolveBrief).toHaveBeenCalledWith(
        expect.not.objectContaining({ knowledgeSelection: expect.anything() }),
      );
    });

    it('rejects an explicit pick when the request turns enhancement off', async () => {
      const { service, harness } = setup();
      await expect(
        service.enhance({
          ...input,
          harness: false,
          knowledgeSelection: { sourceIds: ['source-1'] },
        }),
      ).rejects.toThrow('Enable enhancement');
      expect(harness.resolveBrief).not.toHaveBeenCalled();
    });
  });

  it('forwards normalized selections and preserves actionable selection errors', async () => {
    const { service, promptEnhancement } = setup();
    const error = new BadRequestException('Remove unavailable selection');
    promptEnhancement.enhance.mockRejectedValue(error);
    await expect(
      service.enhance({ ...input, requestedSkillSlugs: ['Cinema'] }),
    ).rejects.toBe(error);
    expect(promptEnhancement.enhance).toHaveBeenCalledWith(
      expect.objectContaining({
        requestedSkillSlugs: ['cinema'],
        contentType: 'image',
      }),
    );
  });

  it('preserves exact caller bytes and makes no enhancement calls when disabled', async () => {
    const { service, harness, promptEnhancement, packs } = setup(false);
    expect(await service.enhance(input)).toEqual({
      originalPrompt: input.prompt,
      enhancedPrompt: input.prompt,
      brandId: 'brand',
      brandMode: 'raw',
      status: 'skipped',
      source: 'brand',
      appliedPacks: [],
    });
    expect(harness.resolveBrief).not.toHaveBeenCalled();
    expect(promptEnhancement.enhance).not.toHaveBeenCalled();
    expect(packs.listLoadedPackVersions).not.toHaveBeenCalled();
  });

  it('honors explicit request overrides and exposes only contributing IDs and versions', async () => {
    const { service, promptEnhancement } = setup(false);
    const receipt = await service.enhance({ ...input, harness: true });
    expect(receipt).toMatchObject({
      originalPrompt: input.prompt,
      brandId: 'brand',
      brandMode: 'approved_brand',
      brandRevisionId: 'revision-approved',
      brandRevisionVersion: 3,
      status: 'applied',
      source: 'request',
      appliedPacks: [{ id: 'public-pack', version: '1.2.3' }],
    });
    expect(receipt.enhancedPrompt).toContain(
      'A cinematic view of a red bicycle',
    );
    expect(receipt.enhancedPrompt).toContain(
      brandOfferingSubjectLock('unknown'),
    );
    expect(JSON.stringify(receipt)).not.toContain('Private guidance');
    expect(promptEnhancement.enhance).toHaveBeenCalledWith({
      actorUserId: 'user',
      organizationId: input.organizationId,
      brandId: input.brandId,
      userPrompt: input.prompt.trim(),
      subjectRule: brandOfferingSubjectLock('unknown'),
      structuredOutput: true,
      promptId: undefined,
      model: input.model,
      contentType: input.contentType,
    });
  });

  it('announces applied media instructions but excludes non-prompt pack fields', async () => {
    const { service, harness } = setup();
    harness.resolveBrief.mockResolvedValue({
      appliedPacks: ['public-pack'],
      systemDirectives: ['Keep the product logo accurate'],
      styleDirectives: ['Use warm lighting'],
      guardrails: ['Avoid misleading product claims'],
      evaluationCriteria: ['Internal evaluation rubric'],
      providerHints: ['Internal routing hint'],
      sources: [],
      metadata: { contentType: 'image' },
    });
    const receipt = await service.enhance(input);
    expect(receipt.enhancedPrompt).toContain('Use warm lighting');
    expect(receipt.enhancedPrompt).toContain('Keep the product logo accurate');
    expect(receipt.enhancedPrompt).toContain('Avoid misleading product claims');
    expect(JSON.stringify(receipt)).not.toContain('Internal evaluation rubric');
    expect(JSON.stringify(receipt)).not.toContain('Internal routing hint');
  });

  describe('falls back to the original prompt when enhancement fails', () => {
    const sensitive = 'private prompt and brand guidance from provider error';
    const fallbackMessage =
      'Media prompt brand enhancement failed; generating with the original prompt';

    function skippedReceipt() {
      return {
        originalPrompt: input.prompt,
        enhancedPrompt: input.prompt,
        brandId: 'brand',
        brandMode: 'raw',
        status: 'skipped',
        isEnhancementFailed: true,
        source: 'brand',
        appliedPacks: [],
      };
    }

    it('returns a failed-enhancement receipt and never calls the model when the harness brief is unavailable', async () => {
      const { service, harness, promptEnhancement } = setup();
      harness.resolveBrief.mockResolvedValue(null);
      await expect(service.enhance(input)).resolves.toEqual(skippedReceipt());
      expect(promptEnhancement.enhance).not.toHaveBeenCalled();
    });

    it('warns which integrity check failed without any brand content', async () => {
      const { service, snapshots, logger } = setup();
      snapshots.preview.mockRejectedValue(
        new BrandIdentityIntegrityError(
          'rules_schema_invalid',
          'generationRules.0',
        ),
      );
      await expect(service.enhance(input)).resolves.toEqual(skippedReceipt());
      expect(logger.warn).toHaveBeenCalledWith(
        fallbackMessage,
        expect.objectContaining({
          integrityDetail: 'generationRules.0',
          integrityReason: 'rules_schema_invalid',
          stage: 'brand_identity',
        }),
      );
    });

    it('generates with the original prompt when no brand identity can be pinned and runs no enhancement work', async () => {
      const { service, snapshots, harness, promptEnhancement } = setup();
      snapshots.preview.mockRejectedValue(
        new ConflictException('brand_identity_unavailable'),
      );
      await expect(service.enhance(input)).resolves.toEqual(skippedReceipt());
      expect(harness.resolveBrief).not.toHaveBeenCalled();
      expect(promptEnhancement.enhance).not.toHaveBeenCalled();
    });

    it.each([
      'brand_identity',
      'brief',
      'provider',
      'response',
      'receipt',
    ] as const)(
      'falls back and logs only sanitized diagnostics for %s failures',
      async (stage) => {
        const { service, harness, promptEnhancement, packs, modes, logger } =
          setup();
        if (stage === 'brand_identity')
          modes.resolve.mockRejectedValue(new Error(sensitive));
        if (stage === 'brief')
          harness.resolveBrief.mockRejectedValue(new Error(sensitive));
        if (stage === 'provider')
          promptEnhancement.enhance.mockRejectedValue(new Error(sensitive));
        if (stage === 'response')
          promptEnhancement.enhance.mockRejectedValue(
            new PromptEnhancementResponseError(),
          );
        if (stage === 'receipt')
          packs.listLoadedPackVersions.mockRejectedValue(new Error(sensitive));
        const receipt = await service.enhance({
          ...input,
          prompt: sensitive,
          model: sensitive,
          contentType: 'video',
        });
        expect(receipt).toMatchObject({
          brandMode: 'raw',
          enhancedPrompt: sensitive,
          isEnhancementFailed: true,
          status: 'skipped',
        });
        const diagnostics = {
          contentType: 'video',
          model: 'admin/default-text',
          stage,
          errorName:
            stage === 'response' ? 'PromptEnhancementResponseError' : 'Error',
        };
        if (stage === 'provider') {
          // An unreachable text model is an operator configuration error.
          expect(logger.error).toHaveBeenCalledExactlyOnceWith(
            fallbackMessage,
            undefined,
            diagnostics,
          );
          expect(logger.warn).not.toHaveBeenCalled();
        } else {
          expect(logger.warn).toHaveBeenCalledExactlyOnceWith(
            fallbackMessage,
            diagnostics,
          );
          expect(logger.error).not.toHaveBeenCalled();
        }
        expect(
          JSON.stringify([
            ...logger.warn.mock.calls,
            ...logger.error.mock.calls,
          ]),
        ).not.toContain(sensitive);
      },
    );

    it('classifies shared enhancer output validation failures as response failures', async () => {
      const { service, promptEnhancement, logger } = setup();
      promptEnhancement.enhance.mockRejectedValue(
        new PromptEnhancementResponseError(),
      );
      await expect(service.enhance(input)).resolves.toEqual(skippedReceipt());
      expect(logger.warn).toHaveBeenCalledWith(
        fallbackMessage,
        expect.objectContaining({ stage: 'response' }),
      );
    });

    it('does not hide an authorization failure behind a fallback', async () => {
      const { service, modes } = setup();
      const denied = new ForbiddenException('Brand access denied');
      modes.resolve.mockRejectedValue(denied);
      await expect(service.enhance(input)).rejects.toBe(denied);
    });

    it.each<
      [
        string,
        Pick<
          MediaPromptEnhancementInput,
          'knowledgeSelection' | 'requestedSkillSlugs'
        >,
      ]
    >([
      ['a skill', { requestedSkillSlugs: ['cinema'] }],
      ['Knowledge', { knowledgeSelection: { sourceIds: ['source-1'] } }],
    ])(
      'falls back and drops the pick when the request picked %s',
      async (_label, pick) => {
        const { service, harness, promptEnhancement } = setup();
        harness.resolveBrief.mockResolvedValue(null);
        await expect(
          service.enhance({ ...input, ...pick }),
        ).resolves.toMatchObject({
          enhancedPrompt: input.prompt,
          isEnhancementFailed: true,
          status: 'skipped',
        });
        expect(promptEnhancement.enhance).not.toHaveBeenCalled();
      },
    );
  });

  describe('brand identity', () => {
    it('pins an approved revision through the snapshot seam and the brief', async () => {
      const { service, modes, snapshots, harness } = setup();
      const receipt = await service.enhance({
        ...input,
        isApiKey: true,
        apiKeyId: 'key-1',
        scopes: ['generate'],
      });
      expect(modes.resolve).toHaveBeenCalledWith(
        {
          userId: 'user',
          organizationId: 'org',
          isApiKey: true,
          apiKeyId: 'key-1',
          scopes: ['generate'],
        },
        'brand',
      );
      expect(snapshots.preview).toHaveBeenCalledWith({
        organizationId: 'org',
        brandId: 'brand',
        actorId: 'user',
        isApiKey: true,
        apiKeyId: 'key-1',
        scopes: ['generate'],
      });
      expect(snapshots.previewProvisional).not.toHaveBeenCalled();
      expect(harness.resolveBrief).toHaveBeenCalledWith(
        expect.objectContaining({ brandRevisionId: 'revision-approved' }),
      );
      expect(receipt).toMatchObject({
        brandMode: 'approved_brand',
        brandRevisionId: 'revision-approved',
        brandRevisionVersion: 3,
        status: 'applied',
      });
    });

    it('pins the live draft provisionally when no revision is approved', async () => {
      const { service, modes, snapshots, harness } = setup();
      modes.resolve.mockResolvedValue({
        mode: 'provisional_brand',
        draftRevisionId: 'revision-draft',
      });
      const receipt = await service.enhance(input);
      expect(snapshots.previewProvisional).toHaveBeenCalledWith(
        expect.objectContaining({ brandId: 'brand', actorId: 'user' }),
        'revision-draft',
      );
      expect(snapshots.preview).not.toHaveBeenCalled();
      expect(harness.resolveBrief).toHaveBeenCalledWith(
        expect.objectContaining({ brandRevisionId: 'revision-draft' }),
      );
      expect(receipt).toMatchObject({
        brandMode: 'provisional_brand',
        brandRevisionId: 'revision-draft',
        brandRevisionVersion: 4,
      });
    });
  });

  describe('explicit raw mode', () => {
    it('sends the prompt as typed with no brand work, even when enhancement is on', async () => {
      const { service, modes, snapshots, harness, promptEnhancement, packs } =
        setup();
      const receipt = await service.enhance({ ...input, brandMode: 'raw' });
      expect(receipt).toEqual({
        originalPrompt: input.prompt,
        enhancedPrompt: input.prompt,
        brandId: 'brand',
        brandMode: 'raw',
        status: 'skipped',
        source: 'request',
        appliedPacks: [],
      });
      expect(modes.resolve).not.toHaveBeenCalled();
      expect(snapshots.preview).not.toHaveBeenCalled();
      expect(harness.resolveBrief).not.toHaveBeenCalled();
      expect(promptEnhancement.enhance).not.toHaveBeenCalled();
      expect(packs.listLoadedPackVersions).not.toHaveBeenCalled();
    });

    it('records an agent-authored prompt on the receipt', async () => {
      const { service } = setup();
      const receipt = await service.enhance({
        ...input,
        brandMode: 'raw',
        promptAuthor: 'agent',
      });
      expect(receipt.promptAuthor).toBe('agent');
    });

    it('rejects selected skills and Knowledge instead of silently dropping them', async () => {
      const { service } = setup();
      await expect(
        service.enhance({
          ...input,
          brandMode: 'raw',
          requestedSkillSlugs: ['cinema'],
        }),
      ).rejects.toThrow('generate without brand');
      await expect(
        service.enhance({
          ...input,
          brandMode: 'raw',
          knowledgeSelection: { sourceIds: ['source-1'] },
        }),
      ).rejects.toThrow('generate without brand');
    });
  });
  it('hands a software brand lock to the cinematic rewrite as a rule, not as the prompt', async () => {
    const { service, harness, promptEnhancement } = setup();
    const identity =
      'A recruiting software platform with an ATS and CRM for candidates.';
    harness.resolveBrief.mockResolvedValue({
      appliedPacks: ['public-pack'],
      systemDirectives: [identity],
      styleDirectives: [],
      guardrails: [],
      sources: [],
      metadata: { contentType: 'video' },
    });
    const receipt = await service.enhance({
      ...input,
      contentType: 'video',
      prompt: 'Open on the product.',
    });
    const sent = promptEnhancement.enhance.mock.calls[0]?.[0] as {
      subjectRule?: string;
      userPrompt?: string;
    };
    expect(sent.userPrompt).toBe('Open on the product.');
    expect(sent.subjectRule).toBe(brandOfferingSubjectLock('software'));
    expect(sent.subjectRule).not.toContain('finding the right person');
    expect(sent.userPrompt).not.toContain(identity);
    // A video prompt never carries the lock text itself.
    expect(receipt.enhancedPrompt).not.toContain(
      brandOfferingSubjectLock('software'),
    );
  });

  it('adds the hiring feeling only when the prompt is about hiring', async () => {
    const { service, harness, promptEnhancement } = setup();
    harness.resolveBrief.mockResolvedValue({
      appliedPacks: ['public-pack'],
      systemDirectives: ['A recruiting software platform with an ATS.'],
      styleDirectives: [],
      guardrails: [],
      sources: [],
      metadata: { contentType: 'video' },
    });
    await service.enhance({
      ...input,
      contentType: 'video',
      prompt: 'A hiring manager meets a candidate.',
    });
    expect(promptEnhancement.enhance.mock.calls[0]?.[0]).toMatchObject({
      subjectRule: expect.stringContaining('finding the right person'),
    });
  });

  it('passes the user creative direction to the rewrite', async () => {
    const { service, promptEnhancement } = setup();
    const creativeDirection = {
      durationSeconds: 10,
      lines: ['Camera movement: static'],
    };
    await service.enhance({
      ...input,
      contentType: 'video',
      creativeDirection,
    });
    expect(promptEnhancement.enhance.mock.calls[0]?.[0]).toMatchObject({
      creativeDirection,
    });
  });

  describe('generation context and kept wording (#12697)', () => {
    const generationContext = {
      aspectRatio: '9:16',
      durationSeconds: 5,
      hasStartFrame: true,
      references: [{ role: 'a reference image' }],
    };

    it('hands the attached media to the rewrite and lists the fields on the receipt', async () => {
      const { service, promptEnhancement } = setup();
      const receipt = await service.enhance({
        ...input,
        contentType: 'video',
        generationContext,
      });
      expect(promptEnhancement.enhance.mock.calls[0]?.[0]).toMatchObject({
        generationContext,
      });
      expect(receipt.wordingMode).toBe('rewritten');
      expect(receipt.enhancerContext).toEqual([
        'references',
        'startFrame',
        'duration',
        'aspectRatio',
      ]);
    });

    it('omits the context field from the receipt when nothing was passed', async () => {
      const { service } = setup();
      const receipt = await service.enhance(input);
      expect(receipt.enhancerContext).toBeUndefined();
    });

    it('keeps the caller wording: no rewrite, reference lines appended, receipt says so', async () => {
      const { service, promptEnhancement } = setup();
      const receipt = await service.enhance({
        ...input,
        contentType: 'video',
        generationContext,
        keepWording: true,
        prompt: 'Vincent smashes the ball.',
      });
      expect(promptEnhancement.enhance).not.toHaveBeenCalled();
      expect(receipt.status).toBe('applied');
      expect(receipt.wordingMode).toBe('kept');
      expect(receipt.enhancedPrompt).toContain('Vincent smashes the ball.');
      expect(receipt.enhancedPrompt).toContain(
        'Reference images: image 1 is a reference image.',
      );
    });

    it('appends brand constraints, never brand direction, to kept wording', async () => {
      const { service, harness } = setup();
      harness.resolveBrief.mockResolvedValue({
        appliedPacks: ['public-pack'],
        systemDirectives: [],
        styleDirectives: ['One action arc and one camera move.'],
        visualDirections: ['Moody film grain.'],
        guardrails: ['Never show competitor logos.'],
        sources: [],
        metadata: { contentType: 'video' },
      });
      const request = {
        ...input,
        contentType: 'video' as const,
        prompt: 'Twelve cuts, one man, one storm.',
      };

      const kept = await service.enhance({ ...request, keepWording: true });
      expect(kept.enhancedPrompt).toBe(
        'Twelve cuts, one man, one storm.\n\nBrand constraints: Never show competitor logos.',
      );

      const rewritten = await service.enhance(request);
      expect(rewritten.enhancedPrompt).toContain(
        'Moody film grain. One action arc and one camera move.',
      );
    });

    it('turns brand enhancement on for a keep-wording request but not over an explicit harness:false', async () => {
      const off = setup(false);
      const kept = await off.service.enhance({ ...input, keepWording: true });
      expect(kept.wordingMode).toBe('kept');
      const stopped = await off.service.enhance({
        ...input,
        harness: false,
        keepWording: true,
      });
      expect(stopped.status).toBe('skipped');
      expect(stopped.enhancedPrompt).toBe(input.prompt);
    });
  });

  it('hands the media brand brief to the text enhancer and records it on the receipt', async () => {
    const { service, harness, promptEnhancement } = setup();
    const privateGuidance = 'Private brand rendering guidance';
    harness.resolveBrief.mockResolvedValue({
      appliedPacks: ['public-pack'],
      systemDirectives: [privateGuidance],
      styleDirectives: [],
      guardrails: [],
      sources: [],
      metadata: { contentType: 'video' },
    });
    const receipt = await service.enhance({
      ...input,
      brandId: 'selected-brand',
      contentType: 'video',
    });
    expect(receipt.enhancedPrompt).toContain(privateGuidance);
    expect(receipt.originalPrompt).toBe(input.prompt);
    expect(harness.resolveBrief).toHaveBeenCalledWith(
      expect.objectContaining({
        brandId: 'selected-brand',
        organizationId: input.organizationId,
      }),
    );
    expect(promptEnhancement.enhance).toHaveBeenCalledWith({
      actorUserId: 'user',
      organizationId: input.organizationId,
      brandId: 'selected-brand',
      userPrompt: input.prompt.trim(),
      subjectRule: brandOfferingSubjectLock('unknown'),
      brandBrief: expect.stringContaining(`- ${privateGuidance}.`),
      structuredOutput: true,
      promptId: undefined,
      contentType: 'video',
      model: input.model,
    });
    expect(receipt.enhancerBrief).toBe(
      promptEnhancement.enhance.mock.calls[0]?.[0].brandBrief,
    );
    expect(harness.formatBrief).not.toHaveBeenCalled();
  });

  it('forwards lockedSlots and attaches structuredPrompt and slotProvenance on enhanced and raw receipts', async () => {
    const { service, promptEnhancement } = setup(true);
    promptEnhancement.enhance.mockResolvedValue({
      isByok: false,
      result: 'Startup founder holding an espresso cup. Close up. Golden hour.',
      slotProvenance: { camera: 'user', lighting: 'user', subject: 'enhanced' },
      structuredPrompt: {
        assetType: 'image',
        camera: 'close up',
        intent: 'Candid founder lifestyle shot',
        lighting: 'golden hour',
        subject: 'startup founder holding an espresso cup',
      },
      tokensUsed: 42,
    });

    const enhanced = await service.enhance({
      ...input,
      lockedSlots: { camera: 'close-up', lighting: 'golden-hour' },
    });
    expect(promptEnhancement.enhance).toHaveBeenCalledWith(
      expect.objectContaining({
        lockedSlots: { camera: 'close-up', lighting: 'golden-hour' },
        structuredOutput: true,
      }),
    );
    expect(enhanced.structuredPrompt).toEqual({
      assetType: 'image',
      camera: 'close up',
      intent: 'Candid founder lifestyle shot',
      lighting: 'golden hour',
      subject: 'startup founder holding an espresso cup',
    });
    expect(enhanced.slotProvenance).toEqual({
      camera: 'user',
      lighting: 'user',
      subject: 'enhanced',
    });

    const raw = await service.enhance({
      ...input,
      harness: false,
      lockedSlots: { camera: 'close-up', lighting: 'golden-hour' },
    });
    expect(raw.status).toBe('skipped');
    expect(raw.structuredPrompt).toEqual({
      assetType: 'image',
      camera: 'close up',
      lighting: 'golden hour',
    });
    expect(raw.slotProvenance).toEqual({
      camera: 'user',
      lighting: 'user',
    });
  });

  describe('production vocabulary', () => {
    it('explains which terms replaced the words the user wrote', async () => {
      const { service, promptEnhancement } = setup();
      promptEnhancement.enhance.mockResolvedValue({
        isByok: false,
        result: 'A diner at night, high-angle shot.',
        slotProvenance: { camera: 'enhanced', subject: 'enhanced' },
        structuredPrompt: {
          assetType: 'image',
          camera: 'high-angle shot',
          subject: 'a diner at night',
        },
        tokensUsed: 10,
        vocabulary: [{ heard: 'seen from above', term: 'high-angle shot' }],
      });

      const receipt = await service.enhance({
        ...input,
        prompt: 'a diner at night seen from above',
      });

      expect(receipt.vocabulary).toEqual([
        {
          category: 'framing-composition',
          heard: 'seen from above',
          source: 'enhanced',
          term: 'high-angle shot',
          termId: 'high-angle-shot',
        },
      ]);
    });

    it.each([
      ['raw mode', { brandMode: 'raw' as const }],
      ['enhancement turned off', { harness: false }],
      ['kept wording', { keepWording: true }],
    ])(
      'explains typed terms and keeps the prompt as written with %s',
      async (_label, options) => {
        const { service, promptEnhancement } = setup();
        const prompt = 'a diner from above, film noir';
        const receipt = await service.enhance({ ...input, ...options, prompt });

        expect(promptEnhancement.enhance).not.toHaveBeenCalled();
        expect(receipt.enhancedPrompt.startsWith(prompt)).toBe(true);
        expect(receipt.vocabulary).toEqual([
          {
            category: 'film-genre',
            source: 'user',
            term: 'film noir',
            termId: 'film-noir',
          },
        ]);
      },
    );

    it('still explains typed terms when the enhancer fails', async () => {
      const { service, promptEnhancement } = setup();
      promptEnhancement.enhance.mockRejectedValue(
        new PromptEnhancementResponseError(),
      );
      const prompt = 'a diner, film noir';
      const receipt = await service.enhance({ ...input, prompt });

      expect(receipt.isEnhancementFailed).toBe(true);
      expect(receipt.enhancedPrompt).toBe(prompt);
      expect(receipt.vocabulary?.map(({ termId }) => termId)).toEqual([
        'film-noir',
      ]);
    });

    it('reads no visual terms from a voice script', async () => {
      const { service } = setup(false);
      const receipt = await service.enhance({
        ...input,
        contentType: 'voice',
        prompt: 'I love film noir.',
      });

      expect(receipt).not.toHaveProperty('vocabulary');
    });
  });

  it('supports music and voice structured enhancement without appending brand text onto spoken TTS scripts', async () => {
    const { service, harness, promptEnhancement } = setup(true);
    harness.resolveBrief.mockResolvedValue({
      appliedPacks: ['public-pack'],
      guardrails: ['Avoid shouting'],
      metadata: { contentType: 'script' },
      sources: [],
      styleDirectives: ['Sound warm and concise'],
      systemDirectives: ['Brand: Genfeed'],
    });
    const exactScript = 'Exact spoken words.\n\nNever append brand notes here.';
    promptEnhancement.enhance.mockResolvedValue({
      isByok: false,
      result: exactScript,
      slotProvenance: { delivery: 'enhanced', script: 'user' },
      structuredPrompt: {
        assetType: 'voice',
        delivery: 'warm, concise',
        isVerbatim: true,
        script: exactScript,
      },
      tokensUsed: 18,
    });

    const voiceReceipt = await service.enhance({
      ...input,
      contentType: 'voice',
      lockedSlots: { isVerbatim: true, script: exactScript },
      prompt: exactScript,
    });

    expect(voiceReceipt.status).toBe('applied');
    expect(voiceReceipt.enhancedPrompt).toBe(exactScript);
    expect(voiceReceipt.enhancedPrompt).not.toContain('Brand');
    expect(voiceReceipt.structuredPrompt?.assetType).toBe('voice');
  });

  it('keeps the brand sound apart from a music prompt and cites no facts', async () => {
    const { service, harness, promptEnhancement } = setup(true);
    harness.resolveBrief.mockResolvedValue({
      appliedPacks: [],
      guardrails: ['Never write: hype'],
      metadata: { contentType: 'music' },
      sources: [
        {
          content: 'Founded in 1999.',
          id: 'fact',
          kind: 'brand_voice',
          metadata: { citation: { sourceId: 'source-1', versionId: 'v-1' } },
        },
      ],
      styleDirectives: ['Tone: warm.'],
      systemDirectives: [],
    });
    promptEnhancement.enhance.mockResolvedValue({
      isByok: false,
      result: 'Slow jazz.',
      tokensUsed: 1,
    });

    const receipt = await service.enhance({
      ...input,
      contentType: 'music',
      prompt: 'a song',
    });

    expect(receipt).toMatchObject({
      brandSound: 'Tone: warm.',
      enhancedPrompt: 'Slow jazz.',
      status: 'applied',
    });
    expect(receipt).not.toHaveProperty('knowledgeReceipts');
  });

  it('applies the same visual rules to Studio and MCP image requests', async () => {
    const { service, harness } = setup();
    harness.resolveBrief.mockResolvedValue({
      appliedPacks: [],
      systemDirectives: ['Prompt guidelines: Prefer active verbs. Be concise.'],
      styleDirectives: [],
      visualDirections: ['Write the mark into the scene.'],
      palette: [{ hex: '#ff0000', usage: 'Primary' }],
      guardrails: [],
      sources: [],
      metadata: { contentType: 'image' },
    });

    const studio = await runWithActionOrigin({ origin: ActionOrigin.UI }, () =>
      service.enhance(input),
    );
    const mcp = await runWithActionOrigin({ origin: ActionOrigin.MCP }, () =>
      service.enhance({ ...input, isApiKey: true, apiKeyId: 'key' }),
    );

    expect(studio.enhancedPrompt).toContain(
      'Brand palette: red. Brand look: Write the mark into the scene.',
    );
    expect(studio.enhancerBrief).toContain(
      'Look:\n- Write the mark into the scene.',
    );
    expect(studio.enhancedPrompt).not.toContain('Prefer active verbs');
    expect(studio.enhancerBrief).not.toContain('Prefer active verbs');
    expect(mcp.enhancedPrompt).toBe(studio.enhancedPrompt);
    expect(mcp.enhancerBrief).toBe(studio.enhancerBrief);
  });

  it('keeps voice and copy rules out of the brief sent to the enhancer', async () => {
    const { service, harness, promptEnhancement } = setup();
    harness.resolveBrief.mockResolvedValue({
      appliedPacks: [],
      systemDirectives: ['Voice tone: playful and direct.'],
      styleDirectives: [
        'Primary color: #ff0000',
        'Font family: MONTSERRAT_REGULAR',
        'Soft natural light.',
      ],
      guardrails: ['Never show competitor logos.'],
      sources: [],
      metadata: { contentType: 'video' },
    });
    const receipt = await service.enhance({ ...input, contentType: 'video' });
    expect(receipt.enhancerBrief).toBe(
      [
        'Brand brief for this media (let it shape the look of the scene; never quote it or render it as text):',
        'Palette: red.',
        'Look:\n- Soft natural light.',
        'Avoid:\n- Never show competitor logos.',
      ].join('\n'),
    );
    expect(promptEnhancement.enhance.mock.calls[0]?.[0].brandBrief).toBe(
      receipt.enhancerBrief,
    );
  });

  it('tells the enhancer how the approved brand moves in video', async () => {
    const { service, harness, snapshots } = setup();
    harness.resolveBrief.mockResolvedValue({
      appliedPacks: [],
      guardrails: [],
      metadata: { contentType: 'video' },
      sources: [],
      styleDirectives: [],
      systemDirectives: [],
    });
    snapshots.preview.mockResolvedValue({
      generationRules: {
        video: {
          pacing: { tempo: 'fast' },
          shotRules: [{ text: 'Open on the product.' }],
        },
      },
      identity: { name: 'Brand' },
      revisionId: 'revision-approved',
      revisionVersion: 3,
      voice: SNAPSHOT_VOICE,
    });
    const receipt = await service.enhance({ ...input, contentType: 'video' });
    expect(receipt.enhancerBrief).toContain(
      'Pacing: fast.\nShots:\n- Open on the product.',
    );
  });

  it('sends no tone, audience or values to the enhancer or the receipt', async () => {
    const { service, snapshots, promptEnhancement } = setup();
    snapshots.preview.mockResolvedValue({
      generationRules: {},
      identity: { name: 'Acme' },
      revisionId: 'revision-approved',
      revisionVersion: 3,
      voice: {
        audience: ['founders'],
        avoid: [],
        messagingPillars: [],
        tone: 'warm',
        values: ['candor'],
      },
    });
    const receipt = await service.enhance({ ...input, contentType: 'video' });
    expect(receipt).not.toHaveProperty('brandVoice');
    expect(JSON.stringify(receipt)).not.toMatch(/warm|founders|candor/);
    expect(JSON.stringify(promptEnhancement.enhance.mock.calls)).not.toMatch(
      /warm|founders|candor/,
    );
  });

  it('sends no brand brief when the brief has nothing visual', async () => {
    const { service, promptEnhancement } = setup();
    const receipt = await service.enhance({ ...input, contentType: 'image' });
    expect(promptEnhancement.enhance.mock.calls[0]?.[0]).not.toHaveProperty(
      'brandBrief',
    );
    expect(receipt).not.toHaveProperty('enhancerBrief');
  });
  it.each(['image', 'video'] as const)(
    'requests only media-applicable packs for %s prompts',
    async (contentType) => {
      const { service, harness } = setup();
      await service.enhance({ ...input, contentType });
      expect(harness.resolveBrief).toHaveBeenCalledWith(
        expect.objectContaining({ contentType, surface: 'media' }),
      );
    },
  );

  describe('copywriting harness rules', () => {
    const LEAKED_RULES = [
      'Attach to demand that already exists',
      'Assume the first three seconds decide everything',
    ];

    async function enhanceWithRealPacks(contentType: 'image' | 'video') {
      const logger: Partial<LoggerService> = {
        error: vi.fn(),
        log: vi.fn(),
        warn: vi.fn(),
      };
      const config: Partial<ConfigService> = { get: vi.fn() };
      const brands: Partial<BrandsService> = {
        findOne: vi.fn().mockResolvedValue({ id: 'brand', label: 'Brand' }),
      };
      const profiles: Partial<HarnessProfilesService> = {
        resolveContributionForBrand: vi.fn().mockResolvedValue(null),
      };
      const settings: Partial<GenerationHarnessSettingsService> = {
        get: vi.fn().mockResolvedValue({ isEnabled: true, source: 'brand' }),
      };
      const promptEnhancement: Partial<PromptEnhancementService> = {
        enhance: vi.fn().mockResolvedValue({
          result: 'A red bicycle at dawn',
          tokensUsed: 1,
          isByok: false,
        }),
      };
      const contentHarness = new ContentHarnessService(
        config as ConfigService,
        logger as LoggerService,
      );
      const harness = new HarnessGenerationService(
        contentHarness,
        logger as LoggerService,
        brandAccessFixture(),
        brands as BrandsService,
        profiles as HarnessProfilesService,
      );
      const service = new MediaPromptEnhancementService(
        settings as GenerationHarnessSettingsService,
        harness,
        contentHarness,
        promptEnhancement as PromptEnhancementService,
        {
          resolve: vi.fn().mockResolvedValue({ mode: 'approved_brand' }),
        } as never,
        {
          preview: vi.fn().mockResolvedValue({
            revisionId: 'revision-approved',
            revisionVersion: 1,
            generationRules: {},
            identity: { name: 'Brand' },
            voice: SNAPSHOT_VOICE,
          }),
        } as never,
        logger as LoggerService,
      );
      const receipt = await service.enhance({ ...input, contentType });
      const copyBrief = await harness.resolveBrief({
        brandId: input.brandId,
        contentType: 'post',
        organizationId: input.organizationId,
        userId: input.actorUserId,
      });
      return { copyBrief, receipt };
    }

    it.each(['video', 'image'] as const)(
      'keeps persuasion rules out of the %s provider prompt',
      async (contentType) => {
        const { copyBrief, receipt } = await enhanceWithRealPacks(contentType);

        expect(receipt.status).toBe('applied');
        expect(receipt.enhancedPrompt).toContain('A red bicycle at dawn');
        for (const rule of LEAKED_RULES) {
          expect(receipt.enhancedPrompt).not.toContain(rule);
        }
        expect(receipt.appliedPacks.map((pack) => pack.id)).not.toContain(
          'viral-psychology',
        );
        // Copy generation still gets the pack.
        expect(copyBrief?.appliedPacks).toContain('viral-psychology');
      },
    );
  });
});

describe('enhancement through the publish boundary', () => {
  it.each([true, false])(
    'persists enhancement failure=%s and enforces it at unattended publishing',
    async (isEnhancementFailed) => {
      const { service, promptEnhancement } = setup();
      if (isEnhancementFailed)
        promptEnhancement.enhance.mockRejectedValue(
          new Error('Enhancement unavailable'),
        );
      const receipt = await service.enhance(input);
      const persisted = toIngredientCreateData({ generationHarness: receipt });
      const findMany = vi
        .fn()
        .mockResolvedValue([
          { id: 'asset-1', category: 'IMAGE', ...persisted },
        ]);
      const gate = new MediaAssessmentService(
        {
          ingredient: { findMany },
          mediaPerception: { findMany: vi.fn().mockResolvedValue([]) },
          mediaModeration: { findMany: vi.fn().mockResolvedValue([]) },
          mediaTextDecision: { findMany: vi.fn().mockResolvedValue([]) },
        } as never,
        {
          evaluatePublishReadiness: vi.fn().mockResolvedValue({
            checkedAt: new Date().toISOString(),
            diagnostics: [],
            isBlocked: false,
          }),
        } as never,
        {} as never,
        {} as never,
        {
          getFeatureSettingsState: vi.fn().mockResolvedValue({
            isResolved: true,
            settings: {
              ...DEFAULT_PLATFORM_FEATURE_SETTINGS,
              moderationMode: 'off',
              mediaGateVisionMode: 'off',
              mediaTextGateDecisionMode: 'off',
            },
          }),
        } as never,
      );
      const post = {
        agentContextVersion: 1,
        brandId: input.brandId,
        credentialId: 'credential-1',
        id: 'post-1',
        ingredients: [{ id: 'asset-1' }],
        isDeleted: false,
        organizationId: input.organizationId,
        platform: CredentialPlatform.TWITTER,
        policyViolations: [],
        publishApprovalId: null,
        reviewDecision: null,
        reviewItemId: null,
        reviewTurboRunId: null,
        scheduledDate: null,
        status: 'draft',
        targetExecutionState: 'draft',
        timezone: 'UTC',
      };
      const attempt = () =>
        assertApprovalMediaReady({
          destinations: [],
          gate,
          logger: undefined,
          post,
        });
      if (isEnhancementFailed) {
        await expect(attempt()).rejects.toThrow('Brand enhancement failed');
        expect(receipt.enhancedPrompt).toBe(input.prompt);
        await expect(
          runWithActionOrigin({ origin: ActionOrigin.UI }, () =>
            assertApprovalMediaReady({
              destinations: [],
              gate,
              logger: undefined,
              post,
            }),
          ),
        ).resolves.toMatchObject({
          assessmentReasons: [
            expect.objectContaining({ code: 'generation:enhancement_failed' }),
          ],
        });
      } else {
        await expect(attempt()).resolves.toEqual({
          assessmentReasons: [],
          warnings: [],
        });
        expect(receipt.status).toBe('applied');
      }
      expect(findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            id: { in: ['asset-1'] },
            organizationId: input.organizationId,
            isDeleted: false,
          },
        }),
      );
    },
  );
});
