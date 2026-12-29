import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { mergeBrandAgentConfig } from '@api/collections/brands/utils/brand-config-merge.util';
import { buildVoiceCorpus } from '@api/collections/brands/utils/brand-voice-corpus.util';
import { readOnboardingAnswersProgress } from '@api/collections/brands/utils/onboarding-answers-progress.util';
import { OnboardingFirstDraftsService } from '@api/endpoints/onboarding/services/onboarding-first-drafts.service';
import { InsufficientCreditsException } from '@api/exceptions/business-logic.exception';
import { BrandedGenerationBlockedException } from '@api/helpers/exceptions/branded-generation-blocked/branded-generation-blocked.exception';
import { createInsufficientCreditsException } from '@api/helpers/utils/credits/insufficient-credits.util';
import { ONBOARDING_CAMPAIGN_IMAGE_SLOTS } from '@genfeedai/contracts/constants';
import type {
  IOnboardingCampaignImage,
  IOnboardingFirstDraftsResult,
} from '@genfeedai/contracts/interfaces';
import { BadRequestException } from '@nestjs/common';

vi.mock(
  '@api/helpers/utils/first-run-image-generation/first-run-image-generation.util',
  () => ({
    buildFirstRunOnboardingImageBody: vi.fn().mockResolvedValue({}),
  }),
);
vi.mock(
  '@api/services/agent-orchestrator/tools/agent-media-generation-response-readers',
  () => ({
    readMediaResponseString: vi.fn(
      (value: { data?: { id?: string } }) => value.data?.id,
    ),
    readUsableCdnAssetUrl: vi.fn(),
    toMediaResponseRecord: vi.fn((value: unknown) => value),
  }),
);

import { buildFirstRunOnboardingImageBody } from '@api/helpers/utils/first-run-image-generation/first-run-image-generation.util';
import { readUsableCdnAssetUrl } from '@api/services/agent-orchestrator/tools/agent-media-generation-response-readers';

describe('OnboardingFirstDraftsService', () => {
  const user = { id: 'user_1', organizationId: 'org_1' } as unknown as User;

  const logger = { error: vi.fn(), log: vi.fn(), warn: vi.fn() };
  const config = {
    get: vi.fn().mockReturnValue('test'),
    ingredientsEndpoint: 'https://cdn.example.com',
  };
  const brandsService = {
    findOne: vi.fn(),
    resolveBrandKitAssets: vi.fn(),
    updateAgentConfig: vi.fn(),
  };
  const brandDataMapper = {
    readBrandAgentConfig: vi.fn().mockReturnValue({}),
  };
  const postGeneration = { generateDraftText: vi.fn() };
  const signupPrefill = { scanBrandUrl: vi.fn() };
  const gateway = { generateImage: vi.fn() };
  const runs = {
    execute: vi.fn(),
    retryMedia: vi.fn(),
    rewriteDraft: vi.fn(),
  };
  const voiceCorpus = { buildCorpus: vi.fn() };
  const textCredits = { assertAvailable: vi.fn(), charge: vi.fn() };

  let service: OnboardingFirstDraftsService;
  let counter = 0;

  beforeEach(() => {
    vi.clearAllMocks();
    counter = 0;
    brandsService.findOne.mockResolvedValue({
      agentConfig: {},
      description: 'Scheduling for creators',
      label: 'Acme',
    });
    postGeneration.generateDraftText.mockImplementation(
      async (input: { platform: string }) => {
        counter += 1;
        return {
          brandedReceipt: { id: `receipt_${counter}`, state: 'ready' },
          description: `${input.platform} draft`,
          postId: `post_${counter}`,
        };
      },
    );
    gateway.generateImage.mockResolvedValue({
      data: { id: 'ing_1' },
      url: 'x',
    });
    vi.mocked(readUsableCdnAssetUrl).mockReturnValue(
      'https://cdn.example.com/a.png',
    );
    service = new OnboardingFirstDraftsService(
      logger as never,
      config as never,
      brandsService as never,
      brandDataMapper as never,
      postGeneration as never,
      signupPrefill as never,
      gateway as never,
      runs as never,
      voiceCorpus as never,
      textCredits as never,
    );
    textCredits.assertAvailable.mockResolvedValue(undefined);
    textCredits.charge.mockResolvedValue(3);
    voiceCorpus.buildCorpus.mockResolvedValue({ samples: [] });
    runs.execute.mockImplementation(
      async (_user, _brand, _previous, generate) => generate(vi.fn()),
    );
  });

  describe('scan', () => {
    it('returns the scanned summary', async () => {
      signupPrefill.scanBrandUrl.mockResolvedValue({
        scrapeStatus: 'scraped',
        summary: { name: 'Acme' },
      });

      await expect(service.scan(user, 'brand_1', 'acme.co')).resolves.toEqual({
        status: 'scanned',
        summary: { name: 'Acme' },
      });
      expect(signupPrefill.scanBrandUrl).toHaveBeenCalledWith(
        { brandId: 'brand_1', organizationId: 'org_1', userId: 'user_1' },
        expect.stringContaining('acme.co'),
      );
    });

    describe('after the member described the brand', () => {
      const DESCRIBED = 'I sell handmade soy candles';
      let agentConfig: Record<string, unknown>;

      beforeEach(() => {
        agentConfig = {
          onboardingAnswers: {
            fields: {
              goals: { status: 'answered', updatedAt: '2026-01-01T00:00:00Z' },
              offer: { status: 'answered', updatedAt: '2026-01-01T00:00:00Z' },
            },
          },
          strategy: { goals: ['Find customers'], offers: [DESCRIBED] },
        };
        brandsService.findOne.mockImplementation(async () => ({
          agentConfig,
          description: 'Scheduling for creators',
          label: 'Acme',
        }));
        brandDataMapper.readBrandAgentConfig.mockImplementation(
          (config: unknown) => config,
        );
        brandsService.updateAgentConfig.mockImplementation(
          async (
            _brandId: string,
            _organizationId: string,
            patch: Record<string, unknown>,
          ) => {
            agentConfig = mergeBrandAgentConfig(agentConfig, patch);
          },
        );
        signupPrefill.scanBrandUrl.mockResolvedValue({
          scrapeStatus: 'scraped',
          summary: {
            name: 'Acme',
            suggestions: {
              audiences: [],
              competitors: [],
              offers: ['Post scheduling'],
            },
          },
        });
      });

      afterEach(() => {
        brandDataMapper.readBrandAgentConfig.mockReset().mockReturnValue({});
        brandsService.updateAgentConfig.mockReset();
      });

      it('drops the saved description, so the posts are written from the link', async () => {
        await service.scan(user, 'brand_1', 'acme.co');
        await service.generate(user, 'brand_1', {});

        expect(JSON.stringify(agentConfig)).not.toContain(DESCRIBED);
        expect(readOnboardingAnswersProgress(agentConfig).fields).toEqual({
          goals: { status: 'answered', updatedAt: '2026-01-01T00:00:00Z' },
        });
        expect(agentConfig.strategy).toEqual({
          goals: ['Find customers'],
          offers: ['Post scheduling'],
        });
        expect(
          JSON.stringify([
            postGeneration.generateDraftText.mock.calls,
            vi.mocked(buildFirstRunOnboardingImageBody).mock.calls,
          ]),
        ).not.toContain(DESCRIBED);
      });

      it('keeps it when the page could not be read', async () => {
        signupPrefill.scanBrandUrl.mockResolvedValue({
          scrapeReason: 'blocked',
          scrapeStatus: 'failed',
        });
        await service.scan(user, 'brand_1', 'acme.co');

        expect(agentConfig.strategy).toMatchObject({ offers: [DESCRIBED] });
      });

      it('keeps a description given while the link was still being read', async () => {
        signupPrefill.scanBrandUrl.mockImplementation(async () => {
          agentConfig = {
            onboardingAnswers: {
              fields: {
                offer: {
                  status: 'answered',
                  updatedAt: new Date(Date.now() + 1000).toISOString(),
                },
              },
            },
            strategy: { offers: ['A newer answer'] },
          };
          return { scrapeStatus: 'scraped', summary: { name: 'Acme' } };
        });
        await service.scan(user, 'brand_1', 'acme.co');

        expect(agentConfig.strategy).toEqual({ offers: ['A newer answer'] });
      });

      it('keeps offers the member never answered in the onboarding', async () => {
        agentConfig = { strategy: { offers: ['Set in the brand settings'] } };
        await service.scan(user, 'brand_1', 'acme.co');

        expect(agentConfig.strategy).toEqual({
          offers: ['Set in the brand settings'],
        });
      });

      it('writes from a description given after a link', async () => {
        agentConfig = {};
        await service.scan(user, 'brand_1', 'acme.co');
        await service.generate(user, 'brand_1', {
          context: { offer: DESCRIBED },
        });

        expect(agentConfig.strategy).toMatchObject({ offers: [DESCRIBED] });
        for (const [, , , options] of postGeneration.generateDraftText.mock
          .calls)
          expect(options.brandFacts).toContain(`- Offers: "${DESCRIBED}"`);
      });
    });

    it('logs each scan outcome so the onboarding funnel can be counted', async () => {
      signupPrefill.scanBrandUrl.mockResolvedValue({
        scrapeReason: 'blocked',
        scrapeStatus: 'failed',
      });

      await service.scan(user, 'brand_1', 'acme.co');

      expect(logger.log).toHaveBeenCalledWith('Onboarding brand scan', {
        brandId: 'brand_1',
        outcome: 'failed',
        reason: 'blocked',
      });
    });

    it('reports an unreadable page instead of throwing', async () => {
      signupPrefill.scanBrandUrl.mockResolvedValue({
        scrapeReason: 'blocked',
        scrapeStatus: 'failed',
      });

      await expect(service.scan(user, 'brand_1', 'acme.co')).resolves.toEqual({
        reason: 'blocked',
        status: 'failed',
      });
    });

    it('maps a rejected link to a stable reason', async () => {
      signupPrefill.scanBrandUrl.mockRejectedValue(
        new BadRequestException('bad'),
      );

      await expect(service.scan(user, 'brand_1', 'acme.co')).resolves.toEqual({
        reason: 'invalid_url',
        status: 'failed',
      });
    });
  });

  describe('rewriteDraft', () => {
    const previous = {
      isProvisional: false,
      platform: 'linkedin' as const,
      postId: 'post_old',
      receiptId: 'receipt_old',
      requestKey: 'key_old',
      text: 'The post we wrote the first time',
    };

    it('writes a different post for that channel, linked to the one it replaces', async () => {
      runs.rewriteDraft.mockImplementation(
        async (_user, _brand, _platform, write) => write(previous),
      );

      const draft = await service.rewriteDraft(user, 'brand_1', 'linkedin');

      expect(draft).toMatchObject({
        platform: 'linkedin',
        postId: 'post_1',
        receiptId: 'receipt_1',
        text: 'linkedin draft',
      });
      const [input, , , options] =
        postGeneration.generateDraftText.mock.calls[0];
      expect(input.platform).toBe('linkedin');
      expect(input.prompt).toContain('Write a LinkedIn post');
      expect(input.prompt).toContain(
        'Earlier draft:\nThe post we wrote the first time',
      );
      expect(options).toMatchObject({
        parentRequestId: 'key_old',
        surface: 'onboarding',
      });
      expect(postGeneration.generateDraftText).toHaveBeenCalledTimes(1);
    });

    it('keeps the hashtags of an Instagram post as its first comment', async () => {
      runs.rewriteDraft.mockImplementation(
        async (_user, _brand, _platform, write) => write(undefined),
      );
      postGeneration.generateDraftText.mockResolvedValueOnce({
        brandedReceipt: { id: 'receipt_ig', state: 'ready' },
        description: 'Slow mornings start here.',
        firstComment: '#specialtycoffee #homebrew',
        postId: 'post_ig',
      });

      const draft = await service.rewriteDraft(user, 'brand_1', 'instagram');

      expect(draft).toMatchObject({
        firstComment: '#specialtycoffee #homebrew',
        platform: 'instagram',
        text: 'Slow mornings start here.',
      });
      const [input] = postGeneration.generateDraftText.mock.calls[0];
      expect(input.prompt).toContain('First comment:');
    });

    it('writes a channel that had no post without an earlier draft to avoid', async () => {
      runs.rewriteDraft.mockImplementation(
        async (_user, _brand, _platform, write) => write(undefined),
      );

      await service.rewriteDraft(user, 'brand_1', 'twitter');

      const [input, , , options] =
        postGeneration.generateDraftText.mock.calls[0];
      expect(input.prompt).not.toContain('Earlier draft');
      expect(options.parentRequestId).toBeUndefined();
    });

    it('stops with not found when the brand is gone', async () => {
      brandsService.findOne.mockResolvedValue(null);
      runs.rewriteDraft.mockImplementation(
        async (_user, _brand, _platform, write) => write(previous),
      );

      await expect(
        service.rewriteDraft(user, 'brand_1', 'linkedin'),
      ).rejects.toThrow('Brand');
      expect(postGeneration.generateDraftText).not.toHaveBeenCalled();
    });
  });

  describe('generate', () => {
    it('drafts the three channels with a master image and one image per platform slot', async () => {
      const result = await service.generate(user, 'brand_1', {});

      expect(result.status).toBe('ready');
      expect(result.drafts.map((draft) => draft.platform)).toEqual([
        'twitter',
        'instagram',
        'linkedin',
      ]);
      expect(result.imageUrl).toBe('https://cdn.example.com/a.png');
      expect(result.imageIngredientId).toBe('ing_1');
      expect(result.requestKey).toBe(result.drafts[0]?.requestKey);
      expect(
        result.campaignImages?.map((image) => [image.id, image.status]),
      ).toEqual([
        ['twitter', 'ready'],
        ['instagram', 'ready'],
        ['linkedin', 'ready'],
      ]);
      expect(gateway.generateImage).toHaveBeenCalledTimes(4);
    });

    it('derives each platform image from the master at that platform size', async () => {
      await service.generate(user, 'brand_1', {});

      const bodies = vi
        .mocked(buildFirstRunOnboardingImageBody)
        .mock.calls.map(([input]) => input);
      expect(bodies[0].leadingReferenceIds).toBeUndefined();
      expect(
        bodies
          .slice(1)
          .map((input) => [
            input.leadingReferenceIds,
            input.width,
            input.height,
          ]),
      ).toEqual([
        [['ing_1'], 1024, 576],
        [['ing_1'], 1024, 1280],
        [['ing_1'], 1024, 576],
      ]);
    });

    // API-GENFEED-AI-A5: the gateway wait can time out after the image was
    // accepted. The run must keep the accepted ingredient so the readback can
    // report its eventual outcome, and must not submit the master again.
    it('keeps the accepted master image when the gateway wait times out', async () => {
      gateway.generateImage.mockImplementationOnce(
        async (input: {
          onPlaceholderCreated: (id: string) => Promise<void>;
        }) => {
          await input.onPlaceholderCreated('ing_pending_master');
          throw new Error('Request timed out');
        },
      );

      const result = await service.generate(user, 'brand_1', {});

      expect(result.imageIngredientId).toBe('ing_pending_master');
      expect(result.imageUrl).toBeNull();
      expect(result.status).toBe('partial');
      const bodies = vi
        .mocked(buildFirstRunOnboardingImageBody)
        .mock.calls.map(([input]) => input);
      expect(
        bodies.filter((input) => input.leadingReferenceIds === undefined),
      ).toHaveLength(1);
    });

    it('gives each channel its own angle, written from the brand and not from the X post', async () => {
      await service.generate(user, 'brand_1', {});

      const prompts = postGeneration.generateDraftText.mock.calls.map(
        ([input]) => input.prompt as string,
      );
      expect(prompts).toHaveLength(3);
      expect(
        new Set(prompts.map((prompt) => prompt.match(/Angle: [^.]*\./)?.[0]))
          .size,
      ).toBe(3);
      for (const prompt of prompts) {
        expect(prompt).not.toContain('twitter draft');
        expect(prompt).toContain(
          'invent no numbers, customers, results or claims',
        );
      }
    });

    it("quotes the brand's saved offers, audience and topics to every channel", async () => {
      brandDataMapper.readBrandAgentConfig.mockReturnValueOnce({
        strategy: { offers: ['Cast iron pans'], topics: ['Seasoning'] },
        voice: { audience: ['Home cooks'] },
      });

      await service.generate(user, 'brand_1', {});

      const facts = postGeneration.generateDraftText.mock.calls.map(
        ([, , , options]) => options.brandFacts as string,
      );
      expect(facts).toHaveLength(3);
      for (const block of facts) {
        expect(block).toContain('- Offers: "Cast iron pans"');
        expect(block).toContain('- Audience: "Home cooks"');
        expect(block).toContain('- Topics: "Seasoning"');
      }
    });

    it('writes drafts and image brief from saved interview answers when there is no scan or context', async () => {
      brandsService.findOne.mockResolvedValueOnce({
        agentConfig: {},
        description:
          'Small-batch botanical skincare made without synthetic fragrance.',
        label: 'Meadow Botanicals',
      });
      brandDataMapper.readBrandAgentConfig.mockReturnValueOnce({
        strategy: { goals: ['Grow my audience'] },
        voice: {
          audience: ['People with sensitive skin'],
          messagingPillars: ['Ingredient transparency'],
          tone: 'Warm and casual',
          values: ['Simplicity'],
        },
      });

      const result = await service.generate(user, 'brand_1', {});

      expect(result.status).toBe('ready');
      expect(brandsService.updateAgentConfig).not.toHaveBeenCalled();
      const facts = postGeneration.generateDraftText.mock.calls.map(
        ([, , , options]) => options.brandFacts as string,
      );
      expect(facts).toHaveLength(3);
      for (const block of facts) {
        expect(block).toContain('- Audience: "People with sensitive skin"');
        expect(block).toContain('- Topics: "Ingredient transparency"');
        expect(block).toContain('- Goals: "Grow my audience"');
        expect(block).toContain('- Values: "Simplicity"');
      }
      const [imageInput] = vi.mocked(buildFirstRunOnboardingImageBody).mock
        .calls[0];
      expect(imageInput.slots?.style).toContain('candid, relaxed framing');
      expect(imageInput.slots?.style).toContain('scroll-stopping contrast');
      expect(imageInput.slots?.subject).toContain('physical products');
    });

    it('sets a shortest finished post for each channel', async () => {
      await service.generate(user, 'brand_1', {});

      const minimums = Object.fromEntries(
        postGeneration.generateDraftText.mock.calls.map(
          ([input, , , options]) => [input.platform, options.minCharacters],
        ),
      );
      expect(minimums).toEqual({
        instagram: 80,
        linkedin: 200,
        twitter: 60,
      });
    });

    describe('imported posts', () => {
      function importedPost(
        id: string,
        text: string,
        kind: 'original' | 'reply',
      ) {
        return {
          engagement: null,
          id,
          kind,
          origin: 'own-account' as const,
          platform: 'twitter',
          publishedAt: '2026-10-20T10:00:00.000Z',
          text,
        };
      }

      it("quotes the brand's imported posts in every channel's draft", async () => {
        voiceCorpus.buildCorpus.mockResolvedValue(
          buildVoiceCorpus([
            importedPost(
              'src-1',
              'shipped the new editor. no fluff.',
              'original',
            ),
            importedPost('src-2', '@sam thanks, fixing it today', 'reply'),
          ]),
        );

        await service.generate(user, 'brand_1', {});

        expect(voiceCorpus.buildCorpus).toHaveBeenCalledTimes(1);
        const evidence = postGeneration.generateDraftText.mock.calls.map(
          ([, , , options]) => options.voiceEvidence as string,
        );
        expect(evidence).toHaveLength(3);
        for (const block of evidence) {
          expect(block).toContain('shipped the new editor. no fluff.');
          expect(block).not.toContain('thanks, fixing it today');
        }
      });

      it('falls back to replies when the account has no original posts', async () => {
        voiceCorpus.buildCorpus.mockResolvedValue(
          buildVoiceCorpus([
            importedPost('src-2', '@sam thanks, fixing it today', 'reply'),
          ]),
        );

        await service.generate(user, 'brand_1', {});

        const [, , , options] = postGeneration.generateDraftText.mock.calls[0];
        expect(options.voiceEvidence).toContain('thanks, fixing it today');
      });

      it('drafts from the brand kit alone when nothing was imported', async () => {
        voiceCorpus.buildCorpus.mockResolvedValue(buildVoiceCorpus([]));

        const result = await service.generate(user, 'brand_1', {});

        expect(result.drafts).toHaveLength(3);
        for (const [, , , options] of postGeneration.generateDraftText.mock
          .calls) {
          expect(options).not.toHaveProperty('voiceEvidence');
        }
      });

      it('still drafts when the imported posts cannot be read', async () => {
        voiceCorpus.buildCorpus.mockRejectedValue(new Error('db down'));

        const result = await service.generate(user, 'brand_1', {});

        expect(result.drafts).toHaveLength(3);
        expect(logger.warn).toHaveBeenCalledWith(
          'Onboarding drafts skipped voice evidence',
          { brandId: 'brand_1', error: 'db down' },
        );
      });
    });

    it('saves the retry round context and links the regeneration', async () => {
      await service.generate(user, 'brand_1', {
        context: { audience: 'Founders', offer: 'A tool', tone: 'casual' },
        previousRequestKey: '3f6b1e0a-2b8c-4f06-9d34-5a0f8c1d2e7b',
      });

      expect(brandsService.updateAgentConfig).toHaveBeenCalledWith(
        'brand_1',
        'org_1',
        expect.objectContaining({
          strategy: expect.objectContaining({ offers: ['A tool'] }),
        }),
      );
      const [, , , options] = postGeneration.generateDraftText.mock.calls[0];
      expect(options).toMatchObject({
        parentRequestId: '3f6b1e0a-2b8c-4f06-9d34-5a0f8c1d2e7b',
        surface: 'onboarding',
      });
      expect(options.brandFacts).toContain('- Offers: "A tool"');
    });

    it('sends the image a structured brief, not the form answers', async () => {
      brandsService.findOne.mockResolvedValue({
        agentConfig: {},
        description: 'Content brand for Acme.',
        label: 'Acme',
      });
      postGeneration.generateDraftText.mockImplementation(
        async (input: { platform: string }) => ({
          brandedReceipt: { id: 'receipt', state: 'ready' },
          description:
            input.platform === 'twitter'
              ? 'I build AI agents that automate follow-ups. Follow along. 🤖'
              : 'draft',
          postId: 'post',
        }),
      );

      await service.generate(user, 'brand_1', {
        context: { audience: 'Aryan', goals: ['Grow my audience'] },
      });

      const [input] = vi.mocked(buildFirstRunOnboardingImageBody).mock.calls[0];
      expect(input.prompt).toBe('I build AI agents that automate follow-ups');
      expect(input.slots).toMatchObject({
        camera: expect.any(String),
        lens: expect.any(String),
        lighting: expect.any(String),
        subject: expect.stringContaining('connected nodes'),
      });
      expect(JSON.stringify(input)).not.toMatch(
        /Content brand for|Write for this audience|Aryan/,
      );
    });

    it('draws the image in the colours the brand chose, as words', async () => {
      brandsService.findOne.mockResolvedValue({
        agentConfig: {},
        description: 'Scheduling for creators',
        label: 'Acme',
        primaryColor: '#1F6FEB',
        secondaryColor: '#0D1117',
      });

      await service.generate(user, 'brand_1', {});

      const [input] = vi.mocked(buildFirstRunOnboardingImageBody).mock.calls[0];
      expect(input.slots?.style).toContain('blue and black color palette');
      expect(JSON.stringify(input)).not.toContain('#1F6FEB');
    });

    it('ignores the default black and white a brand keeps until it picks colours', async () => {
      brandsService.findOne.mockResolvedValue({
        agentConfig: {},
        description: 'Scheduling for creators',
        label: 'Acme',
        primaryColor: '#000000',
        secondaryColor: '#FFFFFF',
      });

      await service.generate(user, 'brand_1', {});

      const [input] = vi.mocked(buildFirstRunOnboardingImageBody).mock.calls[0];
      expect(input.slots?.style).not.toContain('palette');
    });

    it('is partial when the image fails', async () => {
      gateway.generateImage.mockRejectedValue(new Error('no key'));

      const result = await service.generate(user, 'brand_1', {});

      expect(result.status).toBe('partial');
      expect(result.imageUrl).toBeNull();
      expect(result.drafts).toHaveLength(3);
      expect(result.campaignImages?.map((image) => image.status)).toEqual([
        'failed',
        'failed',
        'failed',
      ]);
      expect(gateway.generateImage).toHaveBeenCalledTimes(1);
      expect(logger.error).toHaveBeenCalledWith(
        'Onboarding image generation failed',
        expect.any(Error),
        { brandId: 'brand_1' },
      );
    });

    it('is partial when one channel fails', async () => {
      postGeneration.generateDraftText.mockImplementation(
        async (input: { platform: string }) => {
          if (input.platform === 'linkedin') throw new Error('boom');
          counter += 1;
          return {
            brandedReceipt: { id: `receipt_${counter}`, state: 'ready' },
            description: 'draft',
            postId: `post_${counter}`,
          };
        },
      );

      const result = await service.generate(user, 'brand_1', {});

      expect(result.status).toBe('partial');
      expect(result.drafts).toHaveLength(2);
      expect(logger.error).toHaveBeenCalledWith(
        'Onboarding finished without all first posts',
        expect.any(Error),
        expect.objectContaining({ missingPosts: ['linkedin'] }),
      );
    });

    it('keeps the other channels when only the X draft is refused', async () => {
      postGeneration.generateDraftText.mockImplementation(
        async (input: { platform: string }) => {
          if (input.platform === 'twitter') throw new Error('not a post');
          counter += 1;
          return {
            brandedReceipt: { id: `receipt_${counter}`, state: 'ready' },
            description: `${input.platform} draft`,
            postId: `post_${counter}`,
          };
        },
      );

      const result = await service.generate(user, 'brand_1', {});

      expect(result.drafts.map((draft) => draft.platform)).toEqual([
        'instagram',
        'linkedin',
      ]);
      expect(result.status).toBe('partial');
      expect(result.requestKey).toBe(result.drafts[0].requestKey);
      expect(result.imageUrl).toBe('https://cdn.example.com/a.png');
    });

    it('quotes a legacy text audience instead of failing', async () => {
      brandDataMapper.readBrandAgentConfig.mockReturnValueOnce({
        voice: { audience: 'Home cooks' },
      });

      const result = await service.generate(user, 'brand_1', {});

      expect(result.drafts).toHaveLength(3);
      const [, , , options] = postGeneration.generateDraftText.mock.calls[0];
      expect(options.brandFacts).toContain('- Audience: "Home cooks"');
    });

    it('is unavailable when the X draft cannot be written', async () => {
      postGeneration.generateDraftText.mockRejectedValue(new Error('no key'));

      await expect(service.generate(user, 'brand_1', {})).resolves.toEqual({
        drafts: [],
        imageIngredientId: null,
        imageUrl: null,
        requestKey: null,
        status: 'unavailable',
      });
      expect(gateway.generateImage).not.toHaveBeenCalled();
    });

    it('scopes the brand lookup to the caller organization', async () => {
      await service.generate(user, 'brand_1', {});

      expect(brandsService.findOne).toHaveBeenCalledWith(
        { id: 'brand_1', isDeleted: false, organizationId: 'org_1' },
        'none',
      );
    });
  });
  it('keeps the master and the other images when one platform image fails', async () => {
    gateway.generateImage
      .mockResolvedValueOnce({ data: { id: 'ing_master' } })
      .mockRejectedValueOnce(new Error('provider failed'));
    const result = await service.generate(user, 'brand_1', {});
    expect(result.campaignImages?.map((image) => image.status)).toEqual([
      'failed',
      'ready',
      'ready',
    ]);
    expect(result.imageIngredientId).toBe('ing_master');
    expect(result.drafts).toHaveLength(3);
    expect(result.status).toBe('partial');
  });

  describe.each([
    [
      'a deferred-credits payment error',
      () => createInsufficientCreditsException(12, 0),
    ],
    [
      'an insufficient-credits business error',
      () => new InsufficientCreditsException(12, 0),
    ],
  ])(
    'when the organization cannot pay for an image (%s)',
    (_label, buildError) => {
      it('stops after the images it can pay for and marks the rest needs_credits', async () => {
        gateway.generateImage
          .mockResolvedValueOnce({ data: { id: 'ing_master' } })
          .mockResolvedValueOnce({ data: { id: 'ing_twitter' } })
          .mockImplementationOnce(
            async (input: {
              onPlaceholderCreated: (id: string) => Promise<void>;
            }) => {
              await input.onPlaceholderCreated('placeholder');
              throw buildError();
            },
          );
        const result = await service.generate(user, 'brand_1', {});
        expect(
          result.campaignImages?.map((image) => [
            image.id,
            image.status,
            image.ingredientId,
          ]),
        ).toEqual([
          ['twitter', 'ready', 'ing_twitter'],
          ['instagram', 'needs_credits', null],
          ['linkedin', 'needs_credits', null],
        ]);
        expect(gateway.generateImage).toHaveBeenCalledTimes(3);
        expect(result.imageIngredientId).toBe('ing_master');
        expect(result.drafts).toHaveLength(3);
        expect(result.status).toBe('partial');
      });

      it('marks every platform image needs_credits when even the master is unaffordable', async () => {
        gateway.generateImage.mockRejectedValueOnce(buildError());
        const result = await service.generate(user, 'brand_1', {});
        expect(result.imageUrl).toBeNull();
        expect(result.campaignImages?.map((image) => image.status)).toEqual([
          'needs_credits',
          'needs_credits',
          'needs_credits',
        ]);
        expect(gateway.generateImage).toHaveBeenCalledTimes(1);
        expect(logger.error).not.toHaveBeenCalled();
      });
    },
  );

  describe('text credits', () => {
    const charged = () =>
      textCredits.charge.mock.calls.map(
        ([input]) => input as { paidCalls: number; requestKey: string },
      );

    it('charges each of the three first-run drafts once', async () => {
      const result = await service.generate(user, 'brand_1', {});

      expect(charged()).toHaveLength(3);
      expect(
        charged()
          .map((input) => input.requestKey)
          .sort(),
      ).toEqual(result.drafts.map((draft) => draft.requestKey).sort());
      expect(charged().every((input) => input.paidCalls === 1)).toBe(true);
      expect(textCredits.charge).toHaveBeenCalledWith(
        expect.objectContaining({
          identity: {
            brandId: 'brand_1',
            organizationId: 'org_1',
            userId: 'user_1',
          },
        }),
      );
    });

    it('charges every provider call a draft made, including the over-limit retry', async () => {
      postGeneration.generateDraftText.mockImplementation(
        async (
          input: { platform: string },
          _identity: unknown,
          _key: unknown,
          options: { onProviderDispatch: () => void },
        ) => {
          options.onProviderDispatch();
          options.onProviderDispatch();
          counter += 1;
          return {
            brandedReceipt: { id: `receipt_${counter}`, state: 'ready' },
            description: `${input.platform} draft`,
            model: 'writer/model',
            postId: `post_${counter}`,
          };
        },
      );

      await service.generate(user, 'brand_1', {});

      expect(charged().map((input) => input.paidCalls)).toEqual([2, 2, 2]);
      expect(textCredits.charge).toHaveBeenCalledWith(
        expect.objectContaining({ model: 'writer/model' }),
      );
    });

    it('does not charge a draft answered from a saved receipt', async () => {
      postGeneration.generateDraftText.mockImplementation(
        async (input: { platform: string }) => {
          counter += 1;
          return {
            brandedReceipt: {
              id: `receipt_${counter}`,
              isReplayed: true,
              state: 'ready',
            },
            description: `${input.platform} draft`,
            postId: `post_${counter}`,
          };
        },
      );

      await service.generate(user, 'brand_1', {});

      expect(textCredits.charge).not.toHaveBeenCalled();
    });

    it('charges a draft that stopped after the model answered', async () => {
      postGeneration.generateDraftText.mockImplementation(
        async (input: { platform: string }) => {
          if (input.platform === 'linkedin')
            throw new BrandedGenerationBlockedException(
              422,
              'draft_too_long',
              'receipt_x',
              { model: 'writer/model' },
            );
          counter += 1;
          return {
            brandedReceipt: { id: `receipt_${counter}`, state: 'ready' },
            description: 'draft',
            postId: `post_${counter}`,
          };
        },
      );

      const result = await service.generate(user, 'brand_1', {});

      expect(result.drafts).toHaveLength(2);
      expect(charged()).toHaveLength(3);
      expect(textCredits.charge).toHaveBeenCalledWith(
        expect.objectContaining({ model: 'writer/model', paidCalls: 1 }),
      );
    });

    it('does not charge a draft that never reached the model', async () => {
      postGeneration.generateDraftText.mockImplementation(
        async (input: { platform: string }) => {
          if (input.platform === 'linkedin')
            throw new BrandedGenerationBlockedException(
              403,
              'brand_not_ready',
              'receipt_x',
            );
          counter += 1;
          return {
            brandedReceipt: { id: `receipt_${counter}`, state: 'ready' },
            description: 'draft',
            postId: `post_${counter}`,
          };
        },
      );

      await service.generate(user, 'brand_1', {});

      expect(charged()).toHaveLength(2);
    });

    it('writes nothing when the wallet cannot pay for the draft', async () => {
      textCredits.assertAvailable.mockRejectedValue(
        createInsufficientCreditsException(1, 0),
      );

      const result = await service.generate(user, 'brand_1', {});

      expect(result.status).toBe('unavailable');
      expect(postGeneration.generateDraftText).not.toHaveBeenCalled();
      expect(textCredits.charge).not.toHaveBeenCalled();
    });

    it('keeps the draft when its charge cannot be queued', async () => {
      textCredits.charge.mockRejectedValue(new Error('queue down'));

      const result = await service.generate(user, 'brand_1', {});

      expect(result.drafts).toHaveLength(3);
      expect(logger.error).toHaveBeenCalledWith(
        'Onboarding draft charge failed',
        expect.any(Error),
        expect.objectContaining({ brandId: 'brand_1' }),
      );
    });

    it('charges one rewrite as one draft', async () => {
      runs.rewriteDraft.mockImplementation(
        async (_user, _brand, _platform, write) => write(undefined),
      );

      await service.rewriteDraft(user, 'brand_1', 'linkedin');

      expect(charged()).toHaveLength(1);
    });
  });

  describe('funnel events', () => {
    let events: Array<{ event: string; properties?: Record<string, unknown> }>;
    let reporting: OnboardingFirstDraftsService;

    beforeEach(() => {
      events = [];
      reporting = new OnboardingFirstDraftsService(
        logger as never,
        config as never,
        brandsService as never,
        brandDataMapper as never,
        postGeneration as never,
        signupPrefill as never,
        gateway as never,
        runs as never,
        voiceCorpus as never,
        textCredits as never,
        {
          capture: async (input: {
            event: string;
            properties?: Record<string, unknown>;
          }) => {
            events.push({ event: input.event, properties: input.properties });
          },
        } as never,
      );
    });

    it('reports a failed scan with its reason and no brand text', async () => {
      signupPrefill.scanBrandUrl.mockResolvedValue({
        scrapeReason: 'blocked',
        scrapeStatus: 'failed',
      });

      await reporting.scan(user, 'brand_1', 'acme.co');

      expect(events).toEqual([
        {
          event: 'onboarding_brand_scanned',
          properties: expect.objectContaining({
            outcome: 'failed',
            reason: 'blocked',
          }),
        },
      ]);
    });

    it('reports a finished run with its draft count and status', async () => {
      await reporting.generate(user, 'brand_1', {
        previousRequestKey: 'key_1',
      });

      expect(events).toEqual([
        {
          event: 'onboarding_drafts_generated',
          properties: expect.objectContaining({
            draftCount: 3,
            isRedo: true,
            status: 'ready',
          }),
        },
      ]);
    });

    it('reports nothing for a replayed run that never generated', async () => {
      runs.execute.mockResolvedValue({
        drafts: [],
        imageIngredientId: null,
        imageUrl: null,
        requestKey: null,
        status: 'ready',
      });

      await reporting.generate(user, 'brand_1', {});

      expect(events).toEqual([]);
    });

    it('reports a run whose final save fails as failed', async () => {
      runs.execute.mockImplementation(
        async (_user, _brand, _previous, generate) => {
          await generate(vi.fn());
          throw new Error('final save failed');
        },
      );

      await expect(reporting.generate(user, 'brand_1', {})).rejects.toThrow(
        'final save failed',
      );

      expect(events.map((event) => event.properties?.status)).toEqual([
        'failed',
      ]);
    });

    it('reports a run that throws as failed and still throws', async () => {
      runs.execute.mockImplementation(
        async (_user, _brand, _previous, generate) => generate(vi.fn()),
      );
      brandsService.findOne.mockResolvedValue(null);

      await expect(reporting.generate(user, 'brand_1', {})).rejects.toThrow();

      expect(events.map((event) => event.properties?.status)).toEqual([
        'failed',
      ]);
    });
  });

  describe('retryMedia', () => {
    const readyImage = (
      slot: (typeof slots)[number],
    ): IOnboardingCampaignImage => ({
      aspectRatio: slot.aspectRatio,
      id: slot.id,
      ingredientId: `ing_${slot.id}`,
      platform: slot.platform,
      status: 'ready',
      url: `https://cdn.example.com/${slot.id}.png`,
    });
    const slots = ONBOARDING_CAMPAIGN_IMAGE_SLOTS;
    const saved = (
      overrides: Partial<IOnboardingFirstDraftsResult> = {},
    ): IOnboardingFirstDraftsResult => ({
      drafts: (['twitter', 'instagram', 'linkedin'] as const).map(
        (platform, index) => ({
          isProvisional: false,
          platform,
          postId: `post_${index}`,
          receiptId: `receipt_${index}`,
          requestKey: `key_${index}`,
          text: `${platform} saved text`,
        }),
      ),
      campaignImages: [],
      imageIngredientId: null,
      imageUrl: null,
      requestKey: 'key_0',
      status: 'partial',
      ...overrides,
    });
    const run = (
      missing: { campaign: boolean; image: boolean },
      result = saved(),
    ) => {
      runs.retryMedia.mockImplementation(async (_user, _brand, generate) =>
        generate(missing, result, vi.fn()),
      );
      return service.retryMedia(user, 'brand_1');
    };

    it('regenerates a missing master and its platform images without writing any text again', async () => {
      const result = await run({ campaign: true, image: true });
      expect(postGeneration.generateDraftText).not.toHaveBeenCalled();
      expect(gateway.generateImage).toHaveBeenCalledTimes(4);
      expect(result.drafts.map((draft) => draft.text)).toEqual([
        'twitter saved text',
        'instagram saved text',
        'linkedin saved text',
      ]);
      expect(result.imageIngredientId).toBe('ing_1');
      expect(result.status).toBe('ready');
    });

    it('derives the new platform images from a master that already exists', async () => {
      await run(
        { campaign: true, image: false },
        saved({
          imageIngredientId: 'ing_master',
          imageUrl: 'https://cdn.example.com/master.png',
        }),
      );
      expect(gateway.generateImage).toHaveBeenCalledTimes(3);
      expect(
        vi
          .mocked(buildFirstRunOnboardingImageBody)
          .mock.calls.map(([input]) => input.leadingReferenceIds),
      ).toEqual(Array(3).fill(['ing_master']));
    });

    it('keeps the platform images that already came back', async () => {
      const result = await run(
        { campaign: true, image: false },
        saved({
          campaignImages: [readyImage(slots[0]), readyImage(slots[1])],
          imageIngredientId: 'ing_master',
          imageUrl: 'https://cdn.example.com/master.png',
        }),
      );
      expect(gateway.generateImage).toHaveBeenCalledTimes(1);
      expect(result.campaignImages?.[0].ingredientId).toBe('ing_twitter');
      expect(result.status).toBe('ready');
    });

    it('generates the images that needed credits once the wallet can pay', async () => {
      const result = await run(
        { campaign: true, image: false },
        saved({
          campaignImages: slots.map((slot) => ({
            aspectRatio: slot.aspectRatio,
            id: slot.id,
            ingredientId: null,
            platform: slot.platform,
            status: 'needs_credits' as const,
            url: null,
          })),
          imageIngredientId: 'ing_master',
          imageUrl: 'https://cdn.example.com/master.png',
        }),
      );
      expect(
        result.campaignImages?.every((image) => image.status === 'ready'),
      ).toBe(true);
    });

    it('stays partial and keeps the drafts when the master fails again', async () => {
      gateway.generateImage.mockRejectedValueOnce(new Error('provider failed'));
      const result = await run({ campaign: true, image: true });
      expect(result.imageUrl).toBeNull();
      expect(result.drafts).toHaveLength(3);
      expect(result.status).toBe('partial');
    });

    it('scopes the brand lookup to the caller organization', async () => {
      await run({ campaign: false, image: true });
      expect(brandsService.findOne).toHaveBeenCalledWith(
        { id: 'brand_1', isDeleted: false, organizationId: 'org_1' },
        'none',
      );
    });
  });
});
