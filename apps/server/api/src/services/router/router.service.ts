import { type ModelDocument } from '@api/collections/models/schemas/model.schema';
import { ModelsService } from '@api/collections/models/services/models.service';
import { OrganizationSettingsService } from '@api/collections/organization-settings/services/organization-settings.service';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import { RetiredModelException } from '@api/helpers/exceptions/retired-model/retired-model.exception';
import {
  getAutoVideoDefault,
  resolveAutoVideoResolution,
} from '@api/services/router/auto-video-default.util';
import type {
  GenerationChoiceRequest,
  ModelRecommendation,
  ModelResolution,
  ModelResolutionRequest,
  ModelSelectionOptions,
  PromptAnalysis,
} from '@api/services/router/interfaces/router.interfaces';
import {
  explainModelChoice,
  type RankedModel,
  rankModels,
  readNumericCost,
  restrictToVideoSettings,
} from '@api/services/router/model-score.util';
import { resolveModelStrengths } from '@api/services/router/model-strengths.util';
import { analyzePrompt } from '@api/services/router/prompt-analysis.util';
import { GENERAL_PROMPT_FIT } from '@api/services/router/prompt-fit.service';
import {
  PRICING_PROFILE_CACHE_MAX_ENTRIES,
  type RouterCache,
  readRouterCache,
  USABLE_MODELS_CACHE_MAX_ENTRIES,
  writeRouterCache,
} from '@api/services/router/router-cache.util';
import {
  NO_OUTCOMES,
  RoutingSignalsService,
} from '@api/services/router/routing-signals.service';
import { VideoLengthUnavailableException } from '@api/services/router/video-length-unavailable.exception';
import { ModelCategory, ModelLifecycle } from '@genfeedai/contracts';
import {
  canRunWithImageInput,
  canWriteText,
  DEFAULT_CONTEXT_EMBEDDING_MODEL,
  GENERATION_CHOICE_TYPES,
  type GenerationChoiceModel,
  getModelMaxReferences,
  hasEndFrame,
  hasNativeExtend,
  hasSourceVideoEdit,
  isModelChoiceType,
  isRetiredGenerationModel,
  isSavedChoice,
  type ModelChoiceType,
  readSavedChoice,
  resolveGenerationChoice,
} from '@genfeedai/contracts/constants';
import { describeAutoModelChoice } from '@genfeedai/contracts/interfaces';
import {
  getRuntimeMarginMultiplier,
  quoteModelBillablePricing,
} from '@genfeedai/pricing';
import { LoggerService } from '@libs/logger/logger.service';
import { BrandGuardedMap } from '@libs/prisma/brand-limit.context';
import { Traced } from '@libs/tracing/traced';
import {
  ForbiddenException,
  Injectable,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';

const MODEL_CHOICE_CATEGORIES = {
  avatar: ModelCategory.AVATAR,
  conversation: ModelCategory.TEXT,
  image: ModelCategory.IMAGE,
  video: ModelCategory.VIDEO,
  voice: ModelCategory.VOICE,
} as const satisfies Record<ModelChoiceType, ModelCategory>;

function findChoiceType(category: ModelCategory): ModelChoiceType | undefined {
  return GENERATION_CHOICE_TYPES.filter(isModelChoiceType).find(
    (type) => MODEL_CHOICE_CATEGORIES[type] === category,
  );
}

/** The registry facts a choice is resolved from, as clients receive them. */
function toChoiceModel(model: ModelDocument): GenerationChoiceModel {
  return {
    cost: model.cost,
    createdAt: new Date(model.createdAt).toISOString(),
    isActive: model.isActive,
    isDefault: model.isDefault,
    isDiscovered: model.isDiscovered,
    isFree: model.isFree,
    isHighlighted: model.isHighlighted,
    isReferencesMandatory: model.isReferencesMandatory ?? undefined,
    key: model.key,
    lifecycle: model.lifecycle as GenerationChoiceModel['lifecycle'],
    qualityTier: model.qualityTier as GenerationChoiceModel['qualityTier'],
    recommendedFor: model.recommendedFor,
    reviewStatus: model.reviewStatus as GenerationChoiceModel['reviewStatus'],
    trainingId: model.trainingId ?? undefined,
  };
}

type BillablePricingProfileResult = Awaited<
  ReturnType<ModelsService['findBillablePricingProfile']>
>;

/** Registry-backed model selection and recommendation policy. */
@Traced()
@Injectable()
export class RouterService {
  /**
   * Ranking weights used when a category has no `isDefault` row — the registry
   * still has to yield one deterministic answer.
   */
  private static readonly QUALITY_TIER_RANKS: Record<string, number> = {
    basic: 1,
    high: 3,
    standard: 2,
    ultra: 4,
  };

  /** Categories whose dispatch is admitted through the authoritative quote. */
  private static readonly QUOTE_ADMITTED_CATEGORIES: ReadonlySet<ModelCategory> =
    new Set([
      ModelCategory.IMAGE,
      ModelCategory.IMAGE_EDIT,
      ModelCategory.VIDEO,
      ModelCategory.VOICE,
      ModelCategory.AVATAR,
    ]);

  /** Cheaper wins the tiebreak between two models of equal quality. */
  private static readonly COST_TIER_RANKS: Record<string, number> = {
    high: 1,
    low: 3,
    medium: 2,
  };

  private readonly usableModelsCache: RouterCache<ModelDocument[]> =
    new BrandGuardedMap();
  private readonly pricingProfileCache: RouterCache<BillablePricingProfileResult> =
    new BrandGuardedMap();

  constructor(
    private readonly logger: LoggerService,
    private readonly modelsService: ModelsService,
    private readonly orgSettingsService: OrganizationSettingsService,
    @Optional() private readonly routingSignals?: RoutingSignalsService,
  ) {}

  /** Clears cached active model lists and billable pricing profiles. */
  public invalidateCache(): void {
    this.usableModelsCache.clear();
    this.pricingProfileCache.clear();
  }

  private readString(value: unknown): string | undefined {
    return typeof value === 'string' && value.length > 0 ? value : undefined;
  }

  private requireString(value: unknown, field: string): string {
    const stringValue = this.readString(value);
    if (!stringValue) {
      throw new NotFoundException(`Model ${field} is missing`);
    }

    return stringValue;
  }

  private normalizeModelCategory(
    value: unknown,
    fallback: ModelCategory,
  ): ModelCategory {
    return (
      Object.values(ModelCategory).find((category) => category === value) ??
      fallback
    );
  }

  /**
   * The registry rows this router is allowed to pick from, for one category.
   *
   * Auto-routing only considers active, reviewed Recommended rows with known
   * non-zero pricing. Available and Legacy rows remain valid explicit choices;
   * An explicit Retired choice stops with a RetiredModelException.
   *
   * Org-private rows (customer trainings, BYO models) are only eligible for
   * their owner. `selectModel` then further restricts to the org allowlist
   * (after the empty-allowlist seed) so Auto never picks a model that
   * `validateModelForOrg` will 403. Explicit keys still go through
   * `resolveModelKey` and the downstream allowlist check.
   */
  private async getUsableModels(
    category: ModelCategory,
    organizationId?: string,
  ): Promise<ModelDocument[]> {
    const cacheKey = `${category}:${organizationId || '__global__'}`;
    const cached = readRouterCache(this.usableModelsCache, cacheKey);
    if (cached.hit) {
      return [...cached.value];
    }

    const models = await this.modelsService.findAllActive({
      category,
      lifecycle: ModelLifecycle.RECOMMENDED,
      ...(organizationId
        ? {
            OR: [{ organizationId: null }, { organizationId }],
          }
        : { organizationId: null }),
    });

    const usable = models.filter(
      (model) =>
        (!model.organizationId || model.organizationId === organizationId) &&
        model.isFree !== true &&
        (category !== ModelCategory.TEXT || canWriteText(model)) &&
        readNumericCost(model) !== null &&
        (!model.isDiscovered || model.reviewStatus === 'approved'),
    );
    writeRouterCache(
      this.usableModelsCache,
      USABLE_MODELS_CACHE_MAX_ENTRIES,
      cacheKey,
      usable,
    );
    return [...usable];
  }

  private async getBillablePricingProfile(
    modelKey: string,
    organizationId?: string,
  ): Promise<BillablePricingProfileResult> {
    const cacheKey = `${organizationId || '__global__'}:${modelKey}`;
    const cached = readRouterCache(this.pricingProfileCache, cacheKey);
    if (cached.hit) {
      return cached.value;
    }

    const profile = await this.modelsService.findBillablePricingProfile(
      modelKey,
      organizationId,
    );
    writeRouterCache(
      this.pricingProfileCache,
      PRICING_PROFILE_CACHE_MAX_ENTRIES,
      cacheKey,
      profile,
    );
    return profile;
  }

  private async resolveExplicitCandidate(
    request: ModelResolutionRequest,
    recommendedModels: ModelDocument[],
  ): Promise<Pick<ModelResolution, 'candidate' | 'key'> | undefined> {
    const { candidates, category, eligibleModelKeys, organizationId } = request;
    for (const value of candidates ?? []) {
      const candidate = this.readString(value);
      const key = isSavedChoice(candidate)
        ? await this.resolveSavedChoice(candidate, request)
        : candidate;
      if (!key) continue;

      const model =
        recommendedModels.find(
          (candidateModel) => candidateModel.key === key,
        ) ?? (await this.findVisibleModel(key, organizationId));

      // An explicit choice of a retired model stops here. It is never swapped
      // for another model; the user picks a new one.
      if (
        isRetiredGenerationModel(key) ||
        (model?.lifecycle === ModelLifecycle.RETIRED &&
          model.category === category)
      ) {
        throw new RetiredModelException(key, model?.label);
      }

      // A candidate outside the caller's eligible set is passed over, but only
      // after the retired check above: a retired model is never eligible, so
      // filtering first would silently skip it and pick another model.
      if (eligibleModelKeys && !eligibleModelKeys.includes(key)) continue;

      if (model?.isActive && model.category === category) {
        return { candidate, key: String(model.key) };
      }
    }
    return undefined;
  }

  /** A choice with no model here is passed over for the next saved default. */
  private async resolveSavedChoice(
    candidate: string | undefined,
    { category, ...request }: ModelResolutionRequest,
  ): Promise<string | undefined> {
    const type = findChoiceType(category);
    const choiceId = type ? readSavedChoice(type, candidate) : undefined;
    return type && choiceId
      ? this.resolveGenerationChoice(type, choiceId, request)
      : undefined;
  }

  private async findVisibleModel(
    key: string,
    organizationId?: string,
  ): Promise<ModelDocument | null> {
    if (organizationId) {
      const privateModel = await this.modelsService.findOne({
        key,
        organizationId,
      });
      if (privateModel) {
        return privateModel;
      }
    }
    return this.modelsService.findOne({ key, organizationId: null });
  }

  /**
   * Auto scoring stays inside the models the organization can use, so Lowest
   * Cost never picks a model dispatch would then refuse with 403.
   */
  private async restrictToEnabledModels(
    models: ModelDocument[],
    organizationId?: string,
  ): Promise<ModelDocument[]> {
    if (!organizationId) {
      return models;
    }

    const enabledModelIds = new Set(
      await this.orgSettingsService.resolveEnabledModelIds(organizationId),
    );
    return models.filter((model) => enabledModelIds.has(String(model.id)));
  }

  /**
   * Media admission prices every dispatch through the authoritative quote
   * (`ModelCreditQuoteService`) and refuses an unpriceable model with 503.
   * Auto must not pick a model admission will refuse, so drop rows whose
   * tariff cannot quote a single default output. Reviewed variant rates stay
   * eligible: their selectors come from the dispatched input, not this sample.
   */
  private async restrictToQuotableModels(
    models: ModelDocument[],
    category: ModelCategory,
    organizationId?: string,
  ): Promise<ModelDocument[]> {
    if (!RouterService.QUOTE_ADMITTED_CATEGORIES.has(category)) {
      return models;
    }

    const marginMultiplier = getRuntimeMarginMultiplier();
    const quotedAt = new Date().toISOString();
    const isQuotable = await Promise.all(
      models.map(async (model) => {
        const modelKey = this.readString(model.key);
        if (!modelKey) {
          return false;
        }
        const profile = await this.getBillablePricingProfile(
          modelKey,
          organizationId,
        );
        // A pending provider price change (orange) keeps charging its approved
        // rate, so it stays routable; only an unpriceable model is skipped.
        if (!profile) {
          return false;
        }
        if (profile.reviewedPricing) {
          return true;
        }
        return (
          quoteModelBillablePricing(
            profile,
            {
              duration: model.defaultDuration ?? model.durations?.[0] ?? 5,
              height: 1024,
              modelKey,
              provider: profile.provider,
              width: 1024,
            },
            marginMultiplier,
            quotedAt,
          ).status === 'priced'
        );
      }),
    );

    return models.filter((_, index) => isQuotable[index]);
  }

  /**
   * Rank a registry row when the category has no explicit default. Highlighted
   * rows outrank everything, then quality tier, then the cheaper option.
   */
  private rankModel(model: ModelDocument): number {
    const quality =
      RouterService.QUALITY_TIER_RANKS[String(model.qualityTier ?? '')] ?? 0;
    const cost =
      RouterService.COST_TIER_RANKS[String(model.costTier ?? '')] ?? 0;

    return (model.isHighlighted ? 100 : 0) + quality * 10 + cost;
  }

  /**
   * Highest-ranked usable row, or null when there is none. Ties break on key so
   * two pods reading the same registry always resolve to the same model.
   */
  private getHighestRankedModel(models: ModelDocument[]): ModelDocument | null {
    const ranked = models
      .filter((model) => this.readString(model.key))
      .sort((a, b) => {
        const delta = this.rankModel(b) - this.rankModel(a);
        return delta !== 0 ? delta : String(a.key).localeCompare(String(b.key));
      });

    return ranked[0] ?? null;
  }

  /**
   * First candidate key the registry actually carries as a usable row.
   * A stale brand or organization default simply falls through.
   */
  /**
   * The single policy for turning a category into a model key (#2422 Phase C).
   *
   * Precedence: caller candidates (explicit > brand > organization), then the
   * registry's Recommended `isDefault` row, then the highest-ranked
   * Recommended row. Missing registry state fails closed.
   */
  public async resolveModelKey(
    request: ModelResolutionRequest,
  ): Promise<ModelResolution> {
    const usable = await this.getUsableModels(
      request.category,
      request.organizationId,
    );
    const models = request.eligibleModelKeys
      ? usable.filter((model) =>
          request.eligibleModelKeys?.includes(String(model.key)),
        )
      : usable;

    const preferred = await this.resolveExplicitCandidate(request, models);
    if (preferred) {
      return { ...preferred, source: 'candidate' };
    }

    const registryDefault = models.find(
      (model) => model.isDefault && this.readString(model.key),
    );
    if (registryDefault) {
      return { key: String(registryDefault.key), source: 'registry-default' };
    }

    const highestRanked = this.getHighestRankedModel(models);
    if (highestRanked) {
      return { key: String(highestRanked.key), source: 'registry-best' };
    }

    throw new NotFoundException(
      `No Recommended models available for category ${request.category}`,
    );
  }

  /**
   * The model a choice such as Draft or HD runs today. It reads the same rule
   * and the same models as the picker, so the model shown is the one that runs.
   * Undefined when the organization has no recommended model for the choice.
   */
  public async resolveGenerationChoice(
    type: ModelChoiceType,
    choiceId: string,
    request: GenerationChoiceRequest,
  ): Promise<string | undefined> {
    const models = await this.restrictToEnabledModels(
      await this.getUsableModels(
        MODEL_CHOICE_CATEGORIES[type],
        request.organizationId,
      ),
      request.organizationId,
    );
    return resolveGenerationChoice(
      type,
      choiceId,
      models
        .filter(
          (model) =>
            request.eligibleModelKeys?.includes(String(model.key)) ?? true,
        )
        .map(toChoiceModel),
      { hasImageInput: request.hasImageInput ?? false },
    )?.key;
  }

  private getAlternatives(
    runnersUp: readonly RankedModel[],
    analysis: PromptAnalysis,
  ): Array<{ model: string; reason: string; score: number }> {
    const alternatives = runnersUp.flatMap(({ model, score }) => {
      const modelKey = this.readString(model.key);
      if (!modelKey) {
        return [];
      }

      const reasons: string[] = [];

      if (
        analysis.fit &&
        analysis.fit.label !== GENERAL_PROMPT_FIT &&
        resolveModelStrengths(model).includes(analysis.fit.label)
      ) {
        reasons.push(`strong at ${analysis.fit.label}`);
      }

      if (model.speedTier === 'fast') {
        reasons.push('faster generation');
      }
      if (model.costTier === 'low') {
        reasons.push('lower cost');
      }
      if (model.qualityTier === 'ultra' || model.qualityTier === 'high') {
        reasons.push('high quality');
      }
      if (model.capabilities?.includes('stylized')) {
        reasons.push('stylized output');
      }

      return [
        {
          model: modelKey,
          reason: reasons.join(', ') || 'alternative option',
          score: score.total,
        },
      ];
    });

    return alternatives.slice(0, 2);
  }

  async selectModel(
    options: ModelSelectionOptions,
  ): Promise<ModelRecommendation> {
    const url = `${RouterService.name} selectModel`;

    try {
      this.logger.debug(`${url} started`, {
        category: options.category,
        prioritize: options.prioritize,
        promptLength: options.prompt.length,
      });

      const { analysis, outcomes } = this.routingSignals
        ? await this.routingSignals.read(options)
        : { analysis: analyzePrompt(options.prompt), outcomes: NO_OUTCOMES };

      const enabledModels = await this.restrictToEnabledModels(
        await this.getUsableModels(options.category, options.organizationId),
        options.organizationId,
      );
      const requiresEdit =
        Boolean(options.requiresSourceVideoEdit) || options.task === 'edit';
      const requiresNativeExtend = Boolean(options.requiresNativeExtend);
      const isExtendTask = options.task === 'extend';
      const baseEligibleModels = enabledModels.filter(
        (model) =>
          (options.eligibleModelKeys === undefined ||
            options.eligibleModelKeys.includes(model.key)) &&
          !options.excludedModelKeys?.includes(model.key) &&
          (options.hasImageInput === undefined ||
            canRunWithImageInput(model, options.hasImageInput)) &&
          (!options.requiresEndFrame || hasEndFrame(model.key)) &&
          (!requiresEdit || hasSourceVideoEdit(model.key)) &&
          (!requiresNativeExtend || hasNativeExtend(model.key)) &&
          (!isExtendTask ||
            hasNativeExtend(model.key) ||
            getModelMaxReferences(model.key) >= 1),
      );
      const quotableModels = await this.restrictToQuotableModels(
        baseEligibleModels,
        options.category,
        options.organizationId,
      );
      // For extend tasks, prefer native continuation models (e.g. Muse Video 2,
      // Seedance 2.5) whenever the workspace has at least one quotable native
      // route enabled; fall back to fabricated-capable models otherwise.
      const nativeExtendModels = isExtendTask
        ? quotableModels.filter((model) => hasNativeExtend(model.key))
        : [];
      const candidates =
        nativeExtendModels.length > 0 ? nativeExtendModels : quotableModels;
      const autoResolution = resolveAutoVideoResolution(candidates, options);
      const models = restrictToVideoSettings(candidates, {
        ...options,
        resolution: options.resolution ?? autoResolution,
      });
      const eligibleModels = baseEligibleModels;

      if (eligibleModels.length > 0 && models.length === 0) {
        throw new ServiceUnavailableException(
          'No Recommended model enabled for this workspace can be priced right now',
        );
      }

      if (models.length === 0) {
        this.logger.warn(`${url} no models found for category`, {
          category: options.category,
          organizationId: options.organizationId,
        });

        throw new ForbiddenException(
          'No Recommended models enabled for this workspace',
        );
      }

      const ranked = rankModels(
        models,
        analysis,
        options,
        outcomes,
        getAutoVideoDefault(options)?.modelKey,
      );
      const [chosen, ...runnersUp] = ranked;
      this.logger.debug('Model scoring results', {
        category: options.category,
        prioritize: options.prioritize,
        topModels: ranked.slice(0, 5).map(({ model, score }) => ({
          costTier: model.costTier,
          key: model.key,
          qualityTier: model.qualityTier,
          score: score.total,
          speedTier: model.speedTier,
        })),
      });

      const selectedModel = chosen.model;
      const selectedModelKey = this.requireString(selectedModel.key, 'key');
      const autoModel = explainModelChoice(
        chosen,
        runnersUp[0],
        analysis,
        options,
      );
      const alternatives = this.getAlternatives(runnersUp, analysis);

      const recommendation: ModelRecommendation = {
        alternatives,
        analysis,
        autoModel,
        modelDetails: {
          category: this.normalizeModelCategory(
            selectedModel.category,
            options.category,
          ),
          cost: selectedModel.cost,
          id: String(selectedModel.id),
          key: selectedModelKey,
          provider: this.requireString(selectedModel.provider, 'provider'),
        },
        reason: describeAutoModelChoice(autoModel),
        ...(autoResolution ? { resolution: autoResolution } : {}),
        selectedModel: selectedModelKey,
      };

      this.logger.log(`${url} completed`, {
        category: options.category,
        complexity: analysis.complexity,
        modelsEvaluated: models.length,
        selectedModel: selectedModelKey,
      });

      return recommendation;
    } catch (error: unknown) {
      // The request asked for more than any model makes; nothing is broken.
      if (error instanceof VideoLengthUnavailableException) throw error;
      this.logger.error(`${url} error`, {
        context: {
          category: options.category,
          promptLength: options.prompt.length,
        },
        error,
      });
      throw error;
    }
  }

  /**
   * Default model key for a category, straight from the registry.
   *
   * Thin wrapper over `resolveModelKey` so every caller that only needs "the
   * system default" shares the same policy — including the highlighted/ranked
   * step, which the old `isDefault`-or-constant lookup skipped entirely.
   */
  public async getDefaultModel(
    category: ModelCategory,
    organizationId?: string,
  ): Promise<string> {
    if (category === ModelCategory.EMBEDDING) {
      const recommended = await this.getUsableModels(category, organizationId);
      const configured = recommended.find((model) => model.isDefault);
      if (
        configured?.key &&
        configured.key !== DEFAULT_CONTEXT_EMBEDDING_MODEL
      ) {
        this.logger.warn(
          `Ignoring embedding default ${configured.key}; context vectors require ${DEFAULT_CONTEXT_EMBEDDING_MODEL}`,
        );
      }
      return DEFAULT_CONTEXT_EMBEDDING_MODEL;
    }

    const resolution = await this.resolveModelKey({ category, organizationId });
    return resolution.key;
  }
}
