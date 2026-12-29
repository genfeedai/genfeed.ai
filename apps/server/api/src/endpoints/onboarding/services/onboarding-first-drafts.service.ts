import { randomUUID } from 'node:crypto';
import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { BrandDataMapper } from '@api/collections/brands/services/brand-data.mapper';
import { BrandVoiceCorpusService } from '@api/collections/brands/services/brand-voice-corpus.service';
import { BrandsService } from '@api/collections/brands/services/brands.service';
import {
  buildDraftVoiceBlock,
  pickPromptSamples,
} from '@api/collections/brands/utils/brand-voice-corpus.util';
import { readOnboardingAnswersProgress } from '@api/collections/brands/utils/onboarding-answers-progress.util';
import { PostGenerationService } from '@api/collections/posts/services/post-generation.service';
import type {
  OnboardingDraftContextDto,
  OnboardingDraftsDto,
} from '@api/endpoints/onboarding/dto/onboarding-first-drafts.dto';
import type {
  OnboardingImageBriefInput,
  OnboardingMissingMedia,
} from '@api/endpoints/onboarding/onboarding.interfaces';
import { OnboardingDraftRunsService } from '@api/endpoints/onboarding/services/onboarding-draft-runs.service';
import { OnboardingTextCreditsService } from '@api/endpoints/onboarding/services/onboarding-text-credits.service';
import { buildCampaignImagePromptPrefix } from '@api/endpoints/onboarding/utils/onboarding-campaign-image.util';
import {
  buildOnboardingBrandFacts,
  GROUNDING_RULE,
  MIN_DRAFT_CHARACTERS,
  PLATFORM_ANGLE,
} from '@api/endpoints/onboarding/utils/onboarding-draft-brief.util';
import {
  buildDraftsFunnelProperties,
  buildScanFunnelProperties,
} from '@api/endpoints/onboarding/utils/onboarding-funnel-events.util';
import { buildOnboardingImageBrief } from '@api/endpoints/onboarding/utils/onboarding-image-brief.util';
import { reportMissingFirstPosts } from '@api/endpoints/onboarding/utils/onboarding-missing-posts.util';
import { BusinessLogicException } from '@api/exceptions/business-logic.exception';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import { BrandedGenerationBlockedException } from '@api/helpers/exceptions/branded-generation-blocked/branded-generation-blocked.exception';
import { buildFirstRunOnboardingImageBody } from '@api/helpers/utils/first-run-image-generation/first-run-image-generation.util';
import {
  AGENT_GENERATION_GATEWAY,
  type IAgentGenerationGateway,
} from '@api/services/agent-orchestrator/gateway/agent-generation-gateway.interface';
import {
  readMediaResponseString,
  readUsableCdnAssetUrl,
  toMediaResponseRecord,
} from '@api/services/agent-orchestrator/tools/agent-media-generation-response-readers';
import { ServerFunnelCaptureService } from '@api/services/analytics/server-funnel-capture.service';
import { BrandWebsiteParserService } from '@api/services/brand-scraper/brand-website-parser.service';
import { SignupPrefillService } from '@api/services/signup-prefill/signup-prefill.service';
import { normalizeOnboardingUrl } from '@api/services/signup-prefill/utils/normalize-onboarding-url.util';
import { Platform } from '@genfeedai/contracts';
import { describeChannelHashtagRule } from '@genfeedai/contracts/api-types/contracts/channel-hashtags.contract';
import {
  DEFAULT_AGENT_IMAGE_ASPECT_RATIO,
  ONBOARDING_BRAND_SCANNED_EVENT,
  ONBOARDING_CAMPAIGN_IMAGE_SLOTS,
  ONBOARDING_DRAFT_PLATFORMS,
  ONBOARDING_DRAFTS_GENERATED_EVENT,
  resolveAgentGenerationDimensions,
} from '@genfeedai/contracts/constants';
import type {
  IOnboardingCampaignImage,
  IOnboardingFirstDraft,
  IOnboardingFirstDraftsResult,
  IOnboardingScanResult,
  OnboardingDraftPlatform,
} from '@genfeedai/contracts/interfaces';
import { INSTAGRAM_FIRST_COMMENT_MARKER } from '@genfeedai/harness';
import { normalizeBrandAudience } from '@genfeedai/helpers/brand-audience.helper';
import { ConfigService } from '@libs/config/config.service';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  RequestTimeoutException,
} from '@nestjs/common';

function isInsufficientCredits(error: unknown): boolean {
  if (!(error instanceof HttpException)) return false;
  return (
    error.getStatus() === HttpStatus.PAYMENT_REQUIRED ||
    (error instanceof BusinessLogicException &&
      error.errorCode === 'INSUFFICIENT_CREDITS')
  );
}

const PLATFORM_BY_DRAFT: Record<OnboardingDraftPlatform, Platform> = {
  instagram: Platform.INSTAGRAM,
  linkedin: Platform.LINKEDIN,
  tiktok: Platform.TIKTOK,
  twitter: Platform.TWITTER,
};

/** The format each channel's draft is written in. */
const PLATFORM_FORMAT_BRIEF: Record<
  Exclude<OnboardingDraftPlatform, 'twitter'>,
  string
> = {
  instagram: `Write an Instagram caption: a hook on the first line and two or three short lines. End with a line "${INSTAGRAM_FIRST_COMMENT_MARKER}" followed by hashtags that name what the post shows (${describeChannelHashtagRule(Platform.INSTAGRAM)}); they are posted as the first comment.`,
  linkedin:
    'Write a LinkedIn post: a plain-spoken opener, a few short paragraphs, and no hashtags or emoji.',
  tiktok:
    'Write a short TikTok caption: one strong hook, a few concise lines, and no stage directions.',
};

/** Own posts quoted to the draft prompt: enough to show the voice, few enough to stay cheap. */
/** What a brand's colours are before anyone sets them (the Brand column defaults). */
const DEFAULT_BRAND_PRIMARY_COLOR = '#000000';
const DEFAULT_BRAND_SECONDARY_COLOR = '#ffffff';
const VOICE_EVIDENCE_SAMPLE_LIMIT = 6;

const TONE_DIRECTION: Record<
  NonNullable<OnboardingDraftContextDto['tone']>,
  string
> = {
  casual: 'Make the tone more casual and conversational.',
  keep: '',
  professional: 'Make the tone more professional and precise.',
};

/**
 * The first-run campaign: one post each for X, Instagram and LinkedIn
 * from a cheap text model, one master image from the brand kit, and a platform
 * image derived from that master for each channel. Every draft is saved as a
 * DRAFT post bound to a branded-generation receipt; nothing is published and no
 * account needs to be connected.
 */
@Traced()
@Injectable()
export class OnboardingFirstDraftsService {
  constructor(
    private readonly loggerService: LoggerService,
    private readonly configService: ConfigService,
    private readonly brandsService: BrandsService,
    private readonly brandDataMapper: BrandDataMapper,
    private readonly postGenerationService: PostGenerationService,
    private readonly signupPrefillService: SignupPrefillService,
    @Inject(AGENT_GENERATION_GATEWAY)
    private readonly generationGateway: IAgentGenerationGateway,
    private readonly runs: OnboardingDraftRunsService,
    private readonly brandVoiceCorpusService: BrandVoiceCorpusService,
    private readonly textCredits: OnboardingTextCreditsService,
    private readonly serverFunnelCapture?: ServerFunnelCaptureService,
  ) {}

  /** Best-effort analytics: a dropped event never fails the onboarding step. */
  private captureFunnel(
    user: User,
    event:
      | typeof ONBOARDING_BRAND_SCANNED_EVENT
      | typeof ONBOARDING_DRAFTS_GENERATED_EVENT,
    properties: Record<string, unknown>,
  ): void {
    void this.serverFunnelCapture
      ?.capture({
        distinctId: String(user.id),
        event,
        organizationId: String(user.organizationId),
        properties,
      })
      .catch(() => undefined);
  }

  /** Reads a public link and prefills the brand. Failures are reported, never thrown. */
  async scan(
    user: User,
    brandId: string,
    url: string,
  ): Promise<IOnboardingScanResult> {
    const result = await this.readLink(user, brandId, url);
    this.captureFunnel(
      user,
      ONBOARDING_BRAND_SCANNED_EVENT,
      buildScanFunnelProperties(result),
    );
    return result;
  }

  private async readLink(
    user: User,
    brandId: string,
    url: string,
  ): Promise<IOnboardingScanResult> {
    const organizationId = String(user.organizationId);
    const userId = String(user.id);
    const startedAt = new Date().toISOString();
    let sourceUrl = '';
    try {
      sourceUrl = normalizeOnboardingUrl(url);
      const state = await this.signupPrefillService.scanBrandUrl(
        { brandId, organizationId, userId },
        sourceUrl,
      );
      if (state.scrapeStatus !== 'scraped' || !state.summary) {
        const reason = state.scrapeReason ?? 'scrape_failed';
        this.loggerService.log('Onboarding brand scan', {
          brandId,
          outcome: 'failed',
          reason,
        });
        return { reason, status: 'failed' };
      }
      await this.replaceTypedOffer(
        brandId,
        organizationId,
        startedAt,
        state.summary.suggestions?.offers ?? [],
      );
      this.loggerService.log('Onboarding brand scan', {
        brandId,
        outcome: 'scanned',
      });
      return { status: 'scanned', summary: state.summary };
    } catch (error: unknown) {
      this.loggerService.warn('Onboarding brand scan failed', {
        brandId,
        error: error instanceof Error ? error.message : String(error),
        organizationId,
        sourceUrl: new BrandWebsiteParserService().sanitizeProvenanceUrl(
          sourceUrl,
        ),
      });
      return {
        reason:
          error instanceof RequestTimeoutException
            ? 'timeout'
            : error instanceof BadRequestException
              ? 'invalid_url'
              : error instanceof ConflictException
                ? 'scan_in_progress'
                : error instanceof ForbiddenException
                  ? 'forbidden'
                  : error instanceof NotFoundException
                    ? 'brand_not_found'
                    : 'scan_failed',
        status: 'failed',
      };
    }
  }

  read(user: User, brandId: string) {
    return this.runs.latest(user, brandId);
  }

  async generate(
    user: User,
    brandId: string,
    dto: OnboardingDraftsDto,
  ): Promise<IOnboardingFirstDraftsResult> {
    const options = {
      hasContext: Boolean(dto.context),
      isRedo: Boolean(dto.previousRequestKey),
    };
    // A replayed run or a reservation conflict never calls the generator, so
    // it reports nothing; a run that did generate is reported once, after its
    // final save, as ready, partial, unavailable or failed.
    let didGenerate = false;
    try {
      const result = await this.runs.execute(
        user,
        brandId,
        dto.previousRequestKey,
        (save) => {
          didGenerate = true;
          return this.generateOnce(user, brandId, dto, save);
        },
      );
      if (didGenerate) {
        reportMissingFirstPosts(this.loggerService, brandId, result);
        this.captureFunnel(
          user,
          ONBOARDING_DRAFTS_GENERATED_EVENT,
          buildDraftsFunnelProperties(result, options),
        );
      }
      return result;
    } catch (error: unknown) {
      if (didGenerate)
        this.captureFunnel(
          user,
          ONBOARDING_DRAFTS_GENERATED_EVENT,
          buildDraftsFunnelProperties(null, options),
        );
      throw error;
    }
  }

  private async generateOnce(
    user: User,
    brandId: string,
    dto: OnboardingDraftsDto,
    save: (result: IOnboardingFirstDraftsResult) => Promise<void>,
  ): Promise<IOnboardingFirstDraftsResult> {
    const organizationId = String(user.organizationId);
    const userId = String(user.id);
    const brand = await this.brandsService.findOne(
      { id: brandId, isDeleted: false, organizationId },
      'none',
    );
    if (!brand) throw new NotFoundException('Brand');

    if (dto.context)
      await this.saveContext(brand, brandId, organizationId, dto.context);
    const direction = this.describeContext(dto.context);
    const { brandFacts, brandName, description, imageContext } =
      this.readBrandContext(brand, dto.context);
    const identity = { brandId, organizationId, userId };
    const voiceEvidence = await this.readVoiceEvidence(brandId, organizationId);

    const xDraft = await this.generateDraft({
      brandFacts,
      direction,
      identity,
      platform: 'twitter',
      previousRequestKey: dto.previousRequestKey,
      voiceEvidence,
      prompt: this.buildDraftPrompt('twitter', direction),
    }).catch((error: unknown) => {
      this.loggerService.error('Onboarding X draft failed', error);
      return null;
    });
    const result: IOnboardingFirstDraftsResult = {
      drafts: xDraft ? [xDraft] : [],
      imageIngredientId: null,
      imageUrl: null,
      requestKey: xDraft?.requestKey ?? null,
      status: 'partial',
    };
    let isMasterShort = false;
    let writes = Promise.resolve();
    const checkpoint = () => {
      const snapshot = structuredClone(result);
      writes = writes.then(() => save(snapshot));
      return writes;
    };
    if (xDraft) await checkpoint();
    const otherPlatforms = ONBOARDING_DRAFT_PLATFORMS.filter(
      (platform): platform is Exclude<OnboardingDraftPlatform, 'twitter'> =>
        platform !== 'twitter',
    );
    const generateMaster = (post: string) =>
      this.generateImage({
        brandName,
        description,
        identity,
        imageContext,
        tweet: post,
        onPlaceholderCreated: async (ingredientId) => {
          result.imageIngredientId = ingredientId;
          await checkpoint();
        },
      }).then(async (image) => {
        result.imageIngredientId =
          image.ingredientId ?? result.imageIngredientId;
        result.imageUrl = image.url;
        isMasterShort = image.isShort;
        await checkpoint();
      });
    const platformDrafts = otherPlatforms.map(async (platform) => {
      const draft = await this.generateDraft({
        brandFacts,
        direction,
        identity,
        platform,
        voiceEvidence,
        prompt: this.buildDraftPrompt(platform, direction),
      }).catch((error: unknown) => {
        this.loggerService.warn('Onboarding platform draft failed', {
          error: error instanceof Error ? error.message : String(error),
          platform,
        });
        return null;
      });
      if (draft) {
        result.drafts.push(draft);
        await checkpoint();
      }
    });
    if (xDraft) {
      await Promise.all([generateMaster(xDraft.text), ...platformDrafts]);
    } else {
      // The channel drafts do not depend on the X post, so a refused X draft
      // costs only the X card. The master image waits for a draft to base it on.
      await Promise.all(platformDrafts);
      const [lead] = result.drafts;
      if (!lead) return this.unavailable();
      result.requestKey = lead.requestKey;
      await generateMaster(lead.text);
    }
    result.drafts.sort(
      (left, right) =>
        ONBOARDING_DRAFT_PLATFORMS.indexOf(left.platform) -
        ONBOARDING_DRAFT_PLATFORMS.indexOf(right.platform),
    );
    result.status = 'partial';
    await checkpoint();
    await this.generateCampaignImages({
      brandName,
      checkpoint,
      description,
      identity,
      imageContext,
      isMasterShort,
      result,
    });
    result.status = this.resolveStatus(result);
    return result;
  }

  /** The brief one channel's post is written from, shared by a full run and a rewrite. */
  private buildDraftPrompt(
    platform: OnboardingDraftPlatform,
    direction: string,
    previousText?: string,
  ): string {
    return [
      platform === 'twitter'
        ? "Write a useful, specific post for the brand's audience about what the brand offers."
        : PLATFORM_FORMAT_BRIEF[platform],
      PLATFORM_ANGLE[platform],
      GROUNDING_RULE,
      ...(direction ? [`Apply these requested changes: ${direction}`] : []),
      ...(previousText
        ? [
            `Write a different post from this earlier draft: take a new angle and a new opening, and do not reuse its wording.\nEarlier draft:\n${previousText}`,
          ]
        : []),
    ].join(' ');
  }

  private unavailable(): IOnboardingFirstDraftsResult {
    return {
      drafts: [],
      imageIngredientId: null,
      imageUrl: null,
      requestKey: null,
      status: 'unavailable',
    };
  }

  /**
   * Writes one channel's post again from the brand as it is saved now, as a
   * different post from the one it replaces. Nothing else in the run changes.
   */
  async rewriteDraft(
    user: User,
    brandId: string,
    platform: OnboardingDraftPlatform,
  ): Promise<IOnboardingFirstDraftsResult> {
    return this.runs.rewriteDraft(user, brandId, platform, async (previous) => {
      const organizationId = String(user.organizationId);
      const brand = await this.brandsService.findOne(
        { id: brandId, isDeleted: false, organizationId },
        'none',
      );
      if (!brand) throw new NotFoundException('Brand');
      const { brandFacts } = this.readBrandContext(brand);
      return this.generateDraft({
        brandFacts,
        direction: '',
        identity: { brandId, organizationId, userId: String(user.id) },
        platform,
        previousRequestKey: previous?.requestKey,
        prompt: this.buildDraftPrompt(platform, '', previous?.text),
        voiceEvidence: await this.readVoiceEvidence(brandId, organizationId),
      });
    });
  }

  /** Regenerates only the image or video a finished run is missing. */
  async retryMedia(
    user: User,
    brandId: string,
  ): Promise<IOnboardingFirstDraftsResult> {
    return this.runs.retryMedia(user, brandId, (missing, result, save) =>
      this.retryMediaOnce(user, brandId, missing, result, save),
    );
  }

  private async retryMediaOnce(
    user: User,
    brandId: string,
    missing: OnboardingMissingMedia,
    result: IOnboardingFirstDraftsResult,
    save: (result: IOnboardingFirstDraftsResult) => Promise<void>,
  ): Promise<IOnboardingFirstDraftsResult> {
    const organizationId = String(user.organizationId);
    const brand = await this.brandsService.findOne(
      { id: brandId, isDeleted: false, organizationId },
      'none',
    );
    if (!brand) throw new NotFoundException('Brand');
    const { brandName, description, imageContext } =
      this.readBrandContext(brand);
    const identity = { brandId, organizationId, userId: String(user.id) };
    let writes = Promise.resolve();
    const checkpoint = () => {
      const snapshot = structuredClone(result);
      writes = writes.then(() => save(snapshot));
      return writes;
    };
    await checkpoint();
    let isMasterShort = false;
    if (missing.image) {
      const image = await this.generateImage({
        brandName,
        description,
        identity,
        imageContext,
        tweet: (
          result.drafts.find((draft) => draft.platform === 'twitter') ??
          result.drafts[0]
        ).text,
        onPlaceholderCreated: async (ingredientId) => {
          result.imageIngredientId = ingredientId;
          await checkpoint();
        },
      });
      result.imageIngredientId = image.ingredientId ?? result.imageIngredientId;
      result.imageUrl = image.url;
      isMasterShort = image.isShort;
      await checkpoint();
    }
    await this.generateCampaignImages({
      brandName,
      checkpoint,
      description,
      identity,
      imageContext,
      isMasterShort,
      result,
    });
    result.status = this.resolveStatus(result);
    return result;
  }

  private readBrandContext(
    brand: {
      agentConfig?: unknown;
      description?: unknown;
      label?: unknown;
      primaryColor?: unknown;
      secondaryColor?: unknown;
    },
    context?: OnboardingDraftContextDto,
  ) {
    const savedConfig = this.brandDataMapper.readBrandAgentConfig(
      brand.agentConfig,
    );
    const strategy = savedConfig.strategy;
    const voice = savedConfig.voice;
    return {
      brandFacts:
        buildOnboardingBrandFacts({
          audience: context?.audience
            ? [context.audience]
            : normalizeBrandAudience(voice?.audience),
          goals: context?.goals ?? strategy?.goals,
          offers: context?.offer ? [context.offer] : strategy?.offers,
          taglines: voice?.taglines,
          topics: strategy?.topics?.length
            ? strategy.topics
            : voice?.messagingPillars,
          values: voice?.values,
        }) ?? undefined,
      brandName:
        typeof brand.label === 'string' && brand.label
          ? brand.label
          : 'your brand',
      description:
        typeof brand.description === 'string' ? brand.description : '',
      imageContext: {
        audience:
          context?.audience ??
          normalizeBrandAudience(savedConfig.voice?.audience)[0],
        goals: context?.goals ?? savedConfig.strategy?.goals,
        offer: context?.offer ?? savedConfig.strategy?.offers?.[0],
        palette: this.readBrandPalette(brand),
        tone:
          context?.tone && context.tone !== 'keep'
            ? context.tone
            : savedConfig.voice?.tone,
      },
    };
  }

  /**
   * The colours the brand actually chose. A brand that never set any keeps the
   * database defaults, black and white, and those say nothing about its look.
   */
  private readBrandPalette(brand: {
    primaryColor?: unknown;
    secondaryColor?: unknown;
  }): string[] | undefined {
    const colors = [brand.primaryColor, brand.secondaryColor].filter(
      (color): color is string => typeof color === 'string' && color !== '',
    );
    const isDefault =
      colors.length === 2 &&
      colors[0]?.toLowerCase() === DEFAULT_BRAND_PRIMARY_COLOR &&
      colors[1]?.toLowerCase() === DEFAULT_BRAND_SECONDARY_COLOR;
    return colors.length && !isDefault ? colors : undefined;
  }

  private resolveStatus(
    result: IOnboardingFirstDraftsResult,
  ): IOnboardingFirstDraftsResult['status'] {
    return result.drafts.length === ONBOARDING_DRAFT_PLATFORMS.length &&
      result.imageUrl &&
      result.campaignImages?.length ===
        ONBOARDING_CAMPAIGN_IMAGE_SLOTS.length &&
      result.campaignImages.every((image) => image.status === 'ready')
      ? 'ready'
      : 'partial';
  }

  /**
   * One image per channel slot, derived from the master and generated one at a
   * time so each credit check sees the balance the last image left. A short
   * wallet stops the run and marks the rest `needs_credits`; the master and the
   * drafts are untouched. Slots that already came back are kept.
   */
  private async generateCampaignImages(input: {
    brandName: string;
    checkpoint: () => Promise<void>;
    description: string;
    identity: { brandId: string; organizationId: string; userId: string };
    imageContext: Pick<
      OnboardingImageBriefInput,
      'audience' | 'goals' | 'offer' | 'palette' | 'tone'
    >;
    isMasterShort: boolean;
    result: IOnboardingFirstDraftsResult;
  }): Promise<void> {
    const { result } = input;
    const kept = new Map(
      (result.campaignImages ?? []).map((image) => [image.id, image]),
    );
    const images: IOnboardingCampaignImage[] =
      ONBOARDING_CAMPAIGN_IMAGE_SLOTS.map((slot) =>
        kept.get(slot.id)?.status === 'ready'
          ? (kept.get(slot.id) as IOnboardingCampaignImage)
          : {
              aspectRatio: slot.aspectRatio,
              id: slot.id,
              ingredientId: null,
              platform: slot.platform,
              status: 'pending',
              url: null,
            },
      );
    result.campaignImages = images;
    const masterId = result.imageIngredientId;
    let isWalletShort = input.isMasterShort;
    for (const image of images) {
      if (image.status === 'ready') continue;
      const draft = result.drafts.find(
        (item) => item.platform === image.platform,
      );
      if (!masterId || !draft) {
        image.status = isWalletShort ? 'needs_credits' : 'failed';
        continue;
      }
      if (isWalletShort) {
        image.status = 'needs_credits';
        continue;
      }
      await input.checkpoint();
      const generated = await this.generateImage({
        aspectRatio: image.aspectRatio,
        brandName: input.brandName,
        description: input.description,
        identity: input.identity,
        imageContext: input.imageContext,
        leadingReferenceIds: [masterId],
        onPlaceholderCreated: async (ingredientId) => {
          image.ingredientId = ingredientId;
          await input.checkpoint();
        },
        promptPrefix: buildCampaignImagePromptPrefix(image),
        tweet: draft.text,
      });
      image.url = generated.url;
      if (generated.isShort) {
        isWalletShort = true;
        image.ingredientId = null;
        image.status = 'needs_credits';
      } else {
        image.ingredientId = generated.ingredientId ?? image.ingredientId;
        image.status = generated.url ? 'ready' : 'failed';
      }
      await input.checkpoint();
    }
    await input.checkpoint();
  }

  private describeContext(context?: OnboardingDraftContextDto): string {
    if (!context) return '';
    return [
      context.audience ? `Write for this audience: ${context.audience}.` : '',
      context.offer ? `The brand offers: ${context.offer}.` : '',
      context.goals?.length
        ? `The posts should work toward: ${context.goals.join(', ')}.`
        : '',
      context.tone ? TONE_DIRECTION[context.tone] : '',
    ]
      .filter(Boolean)
      .join(' ');
  }

  /**
   * The brand's own writing, so the drafts sound like it: posts imported from a
   * connected account plus anything it has published. Empty when there is none,
   * and the drafts then rest on the brand kit alone. Best effort: a failed read
   * must not stop the first drafts.
   */
  private async readVoiceEvidence(
    brandId: string,
    organizationId: string,
  ): Promise<string | undefined> {
    try {
      const corpus = await this.brandVoiceCorpusService.buildCorpus({
        brandId,
        organizationId,
      });
      // Replies are a different register from a standalone post, so they only
      // stand in when the brand has no original posts at all.
      const originals = corpus.samples.filter(
        (sample) => sample.kind === 'original',
      );
      const samples = pickPromptSamples(
        originals.length > 0 ? originals : corpus.samples,
        VOICE_EVIDENCE_SAMPLE_LIMIT,
      );
      return buildDraftVoiceBlock(samples) ?? undefined;
    } catch (error: unknown) {
      this.loggerService.warn('Onboarding drafts skipped voice evidence', {
        brandId,
        error: error instanceof Error ? error.message : String(error),
      });
      return undefined;
    }
  }

  /**
   * A link read after the member described the brand replaces that description:
   * the scan keeps saved answers, so the posts would still be written from it.
   * One typed while the link was being read is newer, and stays.
   */
  private async replaceTypedOffer(
    brandId: string,
    organizationId: string,
    scanStartedAt: string,
    offers: string[],
  ): Promise<void> {
    const brand = await this.brandsService.findOne(
      { id: brandId, isDeleted: false, organizationId },
      'none',
    );
    const config = this.brandDataMapper.readBrandAgentConfig(
      brand?.agentConfig,
    );
    const progress = readOnboardingAnswersProgress(config);
    const { offer, ...fields } = progress.fields;
    if (offer?.status !== 'answered' || offer.updatedAt > scanStartedAt) return;
    await this.brandsService.updateAgentConfig(brandId, organizationId, {
      onboardingAnswers: {
        fields,
        ...(progress.voiceSource ? { voiceSource: progress.voiceSource } : {}),
      },
      strategy: { ...config.strategy, offers },
    });
  }

  /** Persists the answers on the brand so later generations keep using them. */
  private async saveContext(
    brand: { agentConfig?: unknown },
    brandId: string,
    organizationId: string,
    context: OnboardingDraftContextDto,
  ): Promise<void> {
    const config = this.brandDataMapper.readBrandAgentConfig(brand.agentConfig);
    const progress = readOnboardingAnswersProgress(config);
    const updatedAt = new Date().toISOString();
    const isToneWritten = context.tone !== undefined && context.tone !== 'keep';
    if (context.goals?.length)
      progress.fields.goals = { status: 'answered', updatedAt };
    if (context.audience)
      progress.fields.audience = { status: 'answered', updatedAt };
    if (context.offer)
      progress.fields.offer = { status: 'answered', updatedAt };
    if (context.tone) progress.fields.tone = { status: 'answered', updatedAt };
    await this.brandsService.updateAgentConfig(brandId, organizationId, {
      onboardingAnswers: {
        fields: progress.fields,
        ...(progress.voiceSource ? { voiceSource: progress.voiceSource } : {}),
      },
      strategy: {
        ...config.strategy,
        ...(context.goals?.length ? { goals: context.goals } : {}),
        ...(context.offer ? { offers: [context.offer] } : {}),
      },
      ...(isToneWritten || context.audience
        ? {
            voice: {
              ...config.voice,
              ...(isToneWritten ? { tone: context.tone } : {}),
              ...(context.audience ? { audience: [context.audience] } : {}),
            },
          }
        : {}),
    });
  }

  /** A charge that cannot be queued is logged: the customer already has the draft. */
  private async chargeText(
    identity: { brandId: string; organizationId: string; userId: string },
    requestKey: string,
    paid: { model: string | undefined; paidCalls: number },
  ): Promise<void> {
    try {
      await this.textCredits.charge({ identity, requestKey, ...paid });
    } catch (error: unknown) {
      this.loggerService.error('Onboarding draft charge failed', error, {
        brandId: identity.brandId,
        requestKey,
      });
    }
  }

  /**
   * A receipt-backed draft: the server decides whether it is written from the
   * approved kit or provisionally, saves it as a DRAFT post and links a
   * regeneration to the version it replaces.
   */
  private async generateDraft(input: {
    brandFacts?: string;
    direction: string;
    identity: { brandId: string; organizationId: string; userId: string };
    platform: OnboardingDraftPlatform;
    previousRequestKey?: string;
    prompt: string;
    voiceEvidence?: string;
  }): Promise<IOnboardingFirstDraft> {
    const requestKey = randomUUID();
    await this.textCredits.assertAvailable(
      input.identity,
      PLATFORM_BY_DRAFT[input.platform],
    );
    // The over-limit retry is a second paid call, and a draft that stopped
    // after the model answered still cost one, so charge what was dispatched.
    let paidCalls = 0;
    let result: Awaited<ReturnType<PostGenerationService['generateDraftText']>>;
    try {
      result = await this.postGenerationService.generateDraftText(
        {
          brandId: input.identity.brandId,
          platform: PLATFORM_BY_DRAFT[input.platform],
          prompt: input.prompt,
          requestKey,
        },
        input.identity,
        undefined,
        {
          minCharacters: MIN_DRAFT_CHARACTERS[input.platform],
          onProviderDispatch: () => {
            paidCalls += 1;
          },
          parentRequestId: input.previousRequestKey,
          surface: 'onboarding',
          ...(input.brandFacts ? { brandFacts: input.brandFacts } : {}),
          ...(input.voiceEvidence
            ? { voiceEvidence: input.voiceEvidence }
            : {}),
        },
      );
    } catch (error: unknown) {
      if (error instanceof BrandedGenerationBlockedException) {
        const billed = Math.max(paidCalls, error.providerAttempt ? 1 : 0);
        if (billed > 0)
          await this.chargeText(input.identity, requestKey, {
            model: error.providerAttempt?.model,
            paidCalls: billed,
          });
      }
      throw error;
    }
    if (!result.brandedReceipt.isReplayed)
      await this.chargeText(input.identity, requestKey, {
        model: result.model,
        paidCalls: Math.max(1, paidCalls),
      });
    const text = result.description.trim();
    if (!text) throw new Error('The text generator returned no draft.');
    return {
      ...(result.firstComment ? { firstComment: result.firstComment } : {}),
      isProvisional: result.brandedReceipt.state !== 'ready',
      platform: input.platform,
      postId: result.postId,
      receiptId: result.brandedReceipt.id,
      requestKey,
      text,
    };
  }

  /**
   * One cost-priority image; nulls when it fails. `isShort` is set when the
   * wallet cannot pay for it, which is not a failure and never charged.
   */
  private async generateImage(input: {
    aspectRatio?: string;
    brandName: string;
    description: string;
    identity: { brandId: string; organizationId: string; userId: string };
    imageContext: Pick<
      OnboardingImageBriefInput,
      'audience' | 'goals' | 'offer' | 'palette' | 'tone'
    >;
    leadingReferenceIds?: string[];
    promptPrefix?: string;
    tweet: string;
    onPlaceholderCreated?: (ingredientId: string) => Promise<void>;
  }): Promise<{
    ingredientId: string | null;
    isShort: boolean;
    url: string | null;
  }> {
    const dimensions = resolveAgentGenerationDimensions(
      input.aspectRatio ?? DEFAULT_AGENT_IMAGE_ASPECT_RATIO,
    );
    try {
      const brief = buildOnboardingImageBrief({
        ...input.imageContext,
        brandName: input.brandName,
        description: input.description,
        post: input.tweet,
      });
      const body = await buildFirstRunOnboardingImageBody({
        brandId: input.identity.brandId,
        height: dimensions.height,
        leadingReferenceIds: input.leadingReferenceIds,
        nodeEnv: this.configService.get('NODE_ENV'),
        onReferenceError: (error) =>
          this.loggerService.warn('Onboarding image skipped brand references', {
            brandId: input.identity.brandId,
            error: error instanceof Error ? error.message : String(error),
          }),
        organizationId: input.identity.organizationId,
        prompt: input.promptPrefix
          ? `${input.promptPrefix} ${brief.prompt}`
          : brief.prompt,
        resolveBrandKitAssets: this.brandsService.resolveBrandKitAssets.bind(
          this.brandsService,
        ),
        slots: brief.slots,
        width: dimensions.width,
      });
      const response = toMediaResponseRecord(
        await this.generationGateway.generateImage({
          body,
          onPlaceholderCreated: input.onPlaceholderCreated,
          principal: input.identity,
        }),
      );
      return {
        ingredientId: readMediaResponseString(response, 'id') ?? null,
        isShort: false,
        url:
          readUsableCdnAssetUrl(
            response,
            this.configService.ingredientsEndpoint,
          ) ?? null,
      };
    } catch (error: unknown) {
      if (isInsufficientCredits(error)) {
        this.loggerService.warn('Onboarding image skipped: no credits', {
          brandId: input.identity.brandId,
        });
        return { ingredientId: null, isShort: true, url: null };
      }
      this.loggerService.error('Onboarding image generation failed', error, {
        brandId: input.identity.brandId,
      });
      return { ingredientId: null, isShort: false, url: null };
    }
  }
}
