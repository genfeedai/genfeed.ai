import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { BrandsService } from '@api/collections/brands/services/brands.service';
import type { GenerationBillingRequest } from '@api/collections/credits/services/generation-billing.service';
import { MetadataService } from '@api/collections/metadata/services/metadata.service';
import type { ModelDocument } from '@api/collections/models/schemas/model.schema';
import { ModelsService } from '@api/collections/models/services/models.service';
import { isModelMetadataString } from '@api/collections/models/utils/model-key.util';
import { CreateMusicDto } from '@api/collections/musics/dto/create-music.dto';
import type {
  MusicModelResolutionRequest,
  ResolvedMusicModel,
} from '@api/collections/musics/services/music-generation.types';
import { MusicGenerationCreditsService } from '@api/collections/musics/services/music-generation-credits.service';
import {
  fitMusicPrompt,
  type MusicPromptParts,
} from '@api/collections/musics/services/music-generation-direction.util';
import { MusicGenerationNotificationsService } from '@api/collections/musics/services/music-generation-notifications.service';
import { MusicGenerationProviderRegistryService } from '@api/collections/musics/services/music-generation-provider-registry.service';
import { MusicPromptService } from '@api/collections/musics/services/music-prompt.service';
import { OrganizationSettingsService } from '@api/collections/organization-settings/services/organization-settings.service';
import { PromptEntity } from '@api/collections/prompts/entities/prompt.entity';
import { PromptsService } from '@api/collections/prompts/services/prompts.service';
import {
  canonicalPromptSlotColumns,
  promptRenderRecord,
} from '@api/collections/prompts/utils/prompt-slots.util';
import { WebhooksService } from '@api/endpoints/webhooks/webhooks.service';
import type { RequestWithSelectedModel } from '@api/helpers/guards/models/request-with-selected-model.interface';
import { readHttpExceptionDetail } from '@api/helpers/utils/error-response/http-exception-detail.util';
import { serializeSingle } from '@api/helpers/utils/response/response.util';
import { WebSocketPaths } from '@api/helpers/utils/websocket/websocket.util';
import { RouterService } from '@api/services/router/router.service';
import { GenerationKindAccessService } from '@api/shared/services/generation-kind-access/generation-kind-access.service';
import { IngredientCompletionService } from '@api/shared/services/poll-until/ingredient-completion.service';
import { PollTimeoutException } from '@api/shared/services/poll-until/poll-until.exception';
import { SharedService } from '@api/shared/services/shared/shared.service';
import { PopulatePatterns } from '@api/shared/utils/populate/populate.util';
import {
  IngredientCategory,
  IngredientOrigin,
  IngredientStatus,
  MetadataExtension,
  ModelCategory,
  PromptCategory,
} from '@genfeedai/contracts';
import { normalizeMusicSettings } from '@genfeedai/contracts/constants';
import type {
  GenerationHarnessReceipt,
  JsonApiSingleResponse,
} from '@genfeedai/contracts/interfaces';
import { MusicSerializer } from '@genfeedai/serializers';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import {
  BadRequestException,
  HttpException,
  HttpStatus,
  Injectable,
} from '@nestjs/common';

const MUSIC_COMPLETION_TIMEOUT_MS = 180_000;
const MUSIC_COMPLETION_POLL_INTERVAL_MS = 3_000;
const MUSIC_COMPLETION_POPULATE = [
  PopulatePatterns.promptFull,
  PopulatePatterns.metadataFull,
  PopulatePatterns.userMinimal,
  PopulatePatterns.brandMinimal,
];

type MusicDispatchParams = {
  brandId: string;
  createMusicDto: CreateMusicDto;
  ingredientId: string;
  metadataId: string;
  model: string;
  modelDocument: ModelDocument;
  generationHarness?: GenerationHarnessReceipt;
  outputs: number;
  /** The composed prompt, the same for every output. */
  prompt: string;
  promptData: Awaited<ReturnType<PromptsService['create']>>;
  request: RequestWithSelectedModel;
  url: string;
  user: User;
};

/**
 * Owns the music-generation workflow formerly implemented by
 * `MusicsOperationsController.create` while the controller retains the stable
 * HTTP transport contract.
 */
@Traced()
@Injectable()
export class MusicGenerationService {
  private readonly orchestrationSource = 'MusicsOperationsController';

  constructor(
    private readonly generationKinds: GenerationKindAccessService,
    private readonly brandsService: BrandsService,
    private readonly loggerService: LoggerService,
    private readonly ingredientCompletionService: IngredientCompletionService,
    private readonly metadataService: MetadataService,
    private readonly modelsService: ModelsService,
    private readonly musicGenerationCreditsService: MusicGenerationCreditsService,
    private readonly musicGenerationNotificationsService: MusicGenerationNotificationsService,
    private readonly musicProviderRegistry: MusicGenerationProviderRegistryService,
    private readonly organizationSettingsService: OrganizationSettingsService,
    private readonly promptsService: PromptsService,
    private readonly routerService: RouterService,
    private readonly sharedService: SharedService,
    private readonly webhooksService: WebhooksService,
    private readonly musicPromptService: MusicPromptService,
  ) {}

  async generateMusic(
    user: User,
    createMusicDto: CreateMusicDto,
    request: RequestWithSelectedModel,
  ): Promise<JsonApiSingleResponse> {
    const url = `${this.orchestrationSource} create`;

    if (!createMusicDto.text) {
      throw new HttpException(
        {
          detail: 'Prompt is required',
          title: 'Prompt validation failed',
        },
        HttpStatus.BAD_REQUEST,
      );
    }

    await this.generationKinds.assertGenerationKindAllowed(
      user.organizationId,
      'music',
    );

    // Genre/style has no dedicated field on any provider's schema, so it is
    // folded into the prompt text once here instead of in each adapter.
    const brandId = createMusicDto.brandId || user.brandId;
    const { generationHarness, parts } = await this.musicPromptService.compose(
      user,
      brandId,
      createMusicDto,
    );

    const { autoModel, model, modelDocument } = createMusicDto.autoSelectModel
      ? await this.routeMusicModel(user, createMusicDto, parts)
      : {
          ...(await this.resolveMusicModel({
            brandId,
            explicitModel: createMusicDto.model,
            organizationId: user.organizationId,
          })),
          autoModel: undefined,
        };
    if (generationHarness && createMusicDto.autoSelectModel) {
      generationHarness.autoModel = autoModel;
    }

    const { brandSound, normalizedDto } = this.normalizeForProvider(
      model,
      modelDocument,
      createMusicDto,
      parts,
    );
    const effectiveText = normalizedDto.text;
    if (generationHarness) {
      generationHarness.enhancedPrompt = effectiveText;
      generationHarness.brandSound = brandSound;
    }
    const outputs = Math.max(
      1,
      Math.min(Number(createMusicDto.outputs) || 1, 4),
    );
    await this.musicGenerationCreditsService.ensureDeferredCredits({
      duration: normalizedDto.duration,
      model,
      modelDocument,
      organizationId: user.organizationId,
      outputs,
      request,
    });

    const promptData = await this.promptsService.create(
      new PromptEntity({
        brandId,
        category: PromptCategory.MODELS_PROMPT_MUSIC,
        model,
        organizationId: user.organizationId,
        original: generationHarness ? createMusicDto.text : effectiveText,
        userId: user.userId ?? user.id,
        ...canonicalPromptSlotColumns(
          generationHarness?.structuredPrompt,
          generationHarness?.slotProvenance,
        ),
        ...(generationHarness ? promptRenderRecord(effectiveText) : {}),
      }),
    );

    const { metadataData, ingredientData } =
      await this.sharedService.createMediaDocuments(user, {
        origin: IngredientOrigin.GENERATED,
        brandId,
        category: IngredientCategory.MUSIC,
        duration: normalizedDto.duration,
        extension: MetadataExtension.MP3,
        generationPrompt: effectiveText,
        ...(generationHarness ? { generationHarness } : {}),
        generationSeed: createMusicDto.seed,
        isDefault: createMusicDto.isDefault,
        model,
        organizationId: user.organizationId,
        promptId: promptData.id,
        scope: createMusicDto.scope,
        status: IngredientStatus.PROCESSING,
        tagIds: createMusicDto.tags,
      });

    await this.musicGenerationNotificationsService.notifyGenerationStarted({
      brandId,
      ingredientId: ingredientData.id.toString(),
      model,
      user,
    });

    const pendingIngredientIds = await this.dispatchOutputs({
      brandId,
      createMusicDto: normalizedDto,
      generationHarness,
      ingredientId: ingredientData.id.toString(),
      metadataId: metadataData.id.toString(),
      model,
      modelDocument,
      outputs,
      prompt: effectiveText,
      promptData,
      request,
      url,
      user,
    });
    return this.serializeResult({
      createMusicDto: normalizedDto,
      ingredientData,
      pendingIngredientIds,
      request,
    });
  }

  /** The router's choice for a request that leaves the model to it. */
  private async routeMusicModel(
    user: User,
    createMusicDto: CreateMusicDto,
    parts: Parameters<typeof fitMusicPrompt>[0],
  ) {
    const { prompt } = fitMusicPrompt(parts);
    const { autoModel, reason, selectedModel } =
      await this.routerService.selectModel({
        category: ModelCategory.MUSIC,
        organizationId: user.organizationId,
        outputs: createMusicDto.outputs,
        prioritize: createMusicDto.prioritize || 'balanced',
        prompt,
      });
    this.loggerService.log('Auto model routing selected', {
      promptPreview: prompt.substring(0, 100),
      reason,
      selectedModel,
      service: this.orchestrationSource,
    });
    const modelDocument = await this.resolveExecutableMusicModel(
      selectedModel,
      user.organizationId,
    );
    return { autoModel, model: selectedModel, modelDocument };
  }

  /**
   * The one music-model resolution policy, shared by the music API and the
   * v2 content pipeline's text-to-music step:
   *
   * 1. An explicit model stays strict: a retired, inactive, or wrong-category
   *    key is rejected, never silently swapped.
   * 2. Otherwise the brand, then organization, saved default is used while
   *    the registry carries it as an active music row.
   * 3. Otherwise the registry's active music default.
   *
   * Every path returns an executable registry row, so no caller falls through
   * to a hardcoded provider model (#4679).
   */
  async resolveMusicModel(
    request: MusicModelResolutionRequest,
  ): Promise<ResolvedMusicModel> {
    const model = request.explicitModel
      ? request.explicitModel
      : await this.resolveDefaultMusicModel(
          request.organizationId,
          request.brandId,
        );
    const modelDocument = await this.resolveExecutableMusicModel(
      model,
      request.organizationId,
    );
    return { model, modelDocument };
  }

  /**
   * Brand, then organization, then the registry's music default — through the
   * router's shared resolution, so a configured default the registry no longer
   * carries as an active music row (e.g. a MusicGen pin after its retirement)
   * falls through to the active registry default instead of failing every
   * generation. The skipped pin is logged, not rewritten: it stays the
   * operator's setting to change.
   */
  private async resolveDefaultMusicModel(
    organizationId: string,
    brandId: string | undefined,
  ): Promise<string> {
    const [brand, organizationSettings] = await Promise.all([
      brandId
        ? this.brandsService.findOne({ id: brandId, organizationId })
        : Promise.resolve(null),
      this.organizationSettingsService.findOneSelect(
        { organizationId },
        { defaultMusicModel: true },
      ),
    ]);
    const brandDefault = brand?.defaultMusicModel;
    const organizationDefault = organizationSettings?.defaultMusicModel;

    const resolution = await this.routerService.resolveModelKey({
      candidates: [brandDefault, organizationDefault],
      category: ModelCategory.MUSIC,
      organizationId,
    });

    if (
      (brandDefault || organizationDefault) &&
      resolution.source !== 'candidate'
    ) {
      this.loggerService.warn(
        'Configured music default is not an active music model; using the registry default',
        {
          brandDefault,
          organizationDefault,
          organizationId,
          resolvedModel: resolution.key,
          service: this.orchestrationSource,
          source: resolution.source,
        },
      );
    }

    return resolution.key;
  }

  /**
   * The resolved model key is only a promise until it is confirmed to be an
   * active MUSIC registry row with a supported execution provider. Without
   * this gate, an unseeded, retired, or wrong-category key would otherwise
   * fall through at dispatch time.
   */
  private async resolveExecutableMusicModel(
    model: string,
    organizationId: string,
  ): Promise<ModelDocument> {
    // The resolved key is metadata, not a validated input: an empty brand or
    // organization default, or a router miss, can hand over `undefined`/`null`
    // at runtime. Reject it here — `findOne` drops an undefined filter and
    // the provider adapters lowercase the key/endpoint downstream (#4733).
    if (!isModelMetadataString(model)) {
      throw this.buildMusicModelUnavailableException(
        'A music model key is required',
      );
    }

    const modelDocument = await this.modelsService.findOne({
      key: model,
      organizationId,
    });

    // The endpoint is what the fal adapter case-normalizes, so a row missing
    // it must fail closed before any prompt/ingredient documents exist.
    const isEligible =
      !!modelDocument &&
      modelDocument.isActive &&
      modelDocument.category === ModelCategory.MUSIC &&
      isModelMetadataString(modelDocument.endpoint) &&
      this.musicProviderRegistry.supports(model, modelDocument.provider);

    if (!isEligible) {
      throw this.buildMusicModelUnavailableException(
        `No active music model is available for "${model}"`,
      );
    }

    return modelDocument as ModelDocument;
  }

  /**
   * Apply the model's music capabilities to the request and fit the prompt to
   * its limit, then let the provider reject what it is known to refuse before
   * any document exists.
   */
  private normalizeForProvider(
    model: string,
    modelDocument: ModelDocument,
    createMusicDto: CreateMusicDto,
    parts: MusicPromptParts,
  ): { brandSound?: string; normalizedDto: CreateMusicDto } {
    const normalized = normalizeMusicSettings(model, createMusicDto);
    const lyrics = normalized.lyrics?.trim() || undefined;
    const preflight = {
      instrumental: normalized.instrumental === true,
      lyrics,
      modelEndpoint: String(modelDocument.endpoint),
    };
    const { provider } = modelDocument;
    const { brandSound, prompt } = fitMusicPrompt(
      parts,
      this.musicProviderRegistry.maxPromptLength(model, provider, preflight),
    );
    this.musicProviderRegistry.assertSupported(model, provider, {
      ...preflight,
      prompt,
    });
    return {
      brandSound,
      normalizedDto: { ...createMusicDto, ...normalized, lyrics, text: prompt },
    };
  }

  private buildMusicModelUnavailableException(
    detail: string,
  ): BadRequestException {
    return new BadRequestException({
      detail,
      title: 'Music model unavailable',
    });
  }

  private async dispatchOutputs(
    params: MusicDispatchParams,
  ): Promise<string[]> {
    const { ingredientId, metadataId, outputs } = params;
    const pendingIds = [ingredientId];
    const baseSeed =
      typeof params.createMusicDto.seed === 'number'
        ? params.createMusicDto.seed
        : -1;
    const firstGenerationId = await this.startGeneration({
      ...params,
      ingredientId,
      metadataId,
      outputIndex: 0,
      seed: baseSeed,
    });
    if (!firstGenerationId) {
      return pendingIds;
    }
    if (outputs > 1) {
      const additionalIndices = Array.from(
        { length: outputs - 1 },
        (_, offset) => offset + 1,
      );
      const additionalIds = await Promise.all(
        additionalIndices.map((index) =>
          this.prepareAdditionalOutput(params, baseSeed, index),
        ),
      );
      for (const id of additionalIds) {
        if (id) {
          pendingIds.push(id);
        }
      }
    }
    return pendingIds;
  }

  private async prepareAdditionalOutput(
    params: MusicDispatchParams,
    baseSeed: number,
    outputIndex: number,
  ): Promise<string | null> {
    let metadataId: string | null = null;
    let ingredientId: string | null = null;
    try {
      const created = await this.sharedService.createMediaDocuments(
        params.user,
        {
          origin: IngredientOrigin.GENERATED,
          brandId: params.brandId,
          category: IngredientCategory.MUSIC,
          duration: params.createMusicDto.duration,
          extension: MetadataExtension.MP3,
          generationPrompt: params.prompt,
          ...(params.generationHarness
            ? { generationHarness: params.generationHarness }
            : {}),
          generationSeed: params.createMusicDto.seed,
          model: params.model,
          organizationId: params.user.organizationId,
          promptId: params.promptData.id,
          scope: params.createMusicDto.scope,
          status: IngredientStatus.PROCESSING,
          tagIds: params.createMusicDto.tags,
        },
      );
      metadataId = created.metadataData.id.toString();
      ingredientId = created.ingredientData.id.toString();
      await this.musicGenerationNotificationsService.notifyAdditionalOutputStarted(
        {
          brandId: params.brandId,
          ingredientId,
          promptId: params.promptData.id,
          user: params.user,
        },
      );
      await this.startGeneration({
        ...params,
        ingredientId,
        metadataId,
        outputIndex,
        seed: baseSeed >= 0 ? baseSeed + outputIndex : -1,
      });
      return ingredientId;
    } catch (error: unknown) {
      this.loggerService.error(
        `${params.url} failed while preparing output ${outputIndex + 1}`,
        error,
      );
      if (ingredientId) {
        await this.handleFailedGeneration(
          params.user,
          params.brandId,
          ingredientId,
          WebSocketPaths.music(ingredientId),
          readHttpExceptionDetail(error) || 'Generation failed',
        );
      }
      if (metadataId) {
        await this.metadataService.patch(metadataId, { externalId: undefined });
      }
      return ingredientId;
    }
  }

  private async startGeneration(
    params: MusicDispatchParams & {
      ingredientId: string;
      metadataId: string;
      outputIndex: number;
      seed: number;
    },
  ): Promise<string | null> {
    try {
      const modelCategory =
        (params.request.selectedModel?.category as ModelCategory) ||
        ModelCategory.MUSIC;

      const {
        externalId: generationId,
        outputUrl,
        provider,
      } = await this.musicProviderRegistry.generate({
        organizationId: params.user.organizationId,
        quote: (params.request as unknown as GenerationBillingRequest)
          .creditsConfig?.modelQuote,
        createMusicDto: params.createMusicDto,
        duration: params.createMusicDto.duration,
        model: params.model,
        modelCategory,
        modelEndpoint: params.modelDocument.endpoint,
        modelProvider: params.modelDocument.provider,
        outputs: params.outputs,
        prompt: params.prompt,
        seed: params.seed,
      });
      if (!generationId) {
        await this.handleFailedGeneration(
          params.user,
          params.brandId,
          params.ingredientId,
          WebSocketPaths.music(params.ingredientId),
          'Generation failed to start',
        );
        return null;
      }
      // Bound before the provider id is persisted so a fast webhook finds the
      // hold; credits settle when this output completes.
      await this.musicGenerationCreditsService.bindOutput(
        params.request,
        params.ingredientId,
        params.outputs,
      );
      await this.metadataService.patch(params.metadataId, {
        externalId: generationId,
        externalProvider:
          provider ??
          this.musicProviderRegistry.providerFor(
            params.model,
            params.modelDocument.provider,
          ) ??
          undefined,
      });
      // Replicate stays async — its webhook finalizes the ingredient later.
      // fal and Mureka poll to completion inside their own adapter and hand
      // back the finished audio URL, so there is no webhook coming: finalize
      // right here through the same shared path the webhook and worker poll
      // processors use, so activity/cost/dimension updates, the
      // still-PROCESSING guard, and the completion notification all run.
      if (outputUrl) {
        await this.webhooksService.processMediaForIngredient(
          params.ingredientId,
          IngredientCategory.MUSIC,
          outputUrl,
          generationId,
        );
      }
      return generationId;
    } catch (error: unknown) {
      this.loggerService.error(
        `${params.url} failed (output ${params.outputIndex + 1})`,
        error,
      );
      await this.handleFailedGeneration(
        params.user,
        params.brandId,
        params.ingredientId,
        WebSocketPaths.music(params.ingredientId),
        readHttpExceptionDetail(error) || 'Generation failed',
      );
      return null;
    }
  }

  private async serializeResult(params: {
    createMusicDto: CreateMusicDto;
    ingredientData: Awaited<
      ReturnType<SharedService['createMediaDocuments']>
    >['ingredientData'];
    pendingIngredientIds: string[];
    request: RequestWithSelectedModel;
  }): Promise<JsonApiSingleResponse> {
    if (params.createMusicDto.waitForCompletion !== true) {
      // Submission may have failed or completed inline. Read the persisted
      // outcome once, including a concurrent cancellation or fast webhook.
      const current =
        await this.ingredientCompletionService.readCurrentIngredient(
          params.ingredientData.id.toString(),
          MUSIC_COMPLETION_POPULATE,
        );
      return serializeSingle(params.request, MusicSerializer, {
        ...current,
        pendingIngredientIds:
          current.status === IngredientStatus.FAILED
            ? params.pendingIngredientIds.slice(1)
            : params.pendingIngredientIds,
      });
    }
    try {
      const completed =
        await this.ingredientCompletionService.waitForMultipleIngredientsCompletion(
          params.pendingIngredientIds,
          MUSIC_COMPLETION_TIMEOUT_MS,
          MUSIC_COMPLETION_POLL_INTERVAL_MS,
          MUSIC_COMPLETION_POPULATE,
        );
      return serializeSingle(params.request, MusicSerializer, completed[0]);
    } catch (error: unknown) {
      if (error instanceof PollTimeoutException) {
        throw new HttpException(
          {
            detail: `Music generation did not complete within 3 minutes. Current status: ${params.ingredientData.status}`,
            title: 'Generation timeout',
          },
          HttpStatus.GATEWAY_TIMEOUT,
        );
      }
      throw error;
    }
  }

  private async handleFailedGeneration(
    user: User,
    brandId: string,
    ingredientId: string,
    websocketPath: string,
    error: string,
  ): Promise<void> {
    await this.releaseOutputCredits(user.organizationId, ingredientId);
    await this.musicGenerationNotificationsService.handleFailedGeneration(
      user,
      brandId,
      ingredientId,
      websocketPath,
      error,
    );
  }

  private async releaseOutputCredits(
    organizationId: string,
    ingredientId: string,
  ): Promise<void> {
    try {
      await this.musicGenerationCreditsService.releaseOutput(
        ingredientId,
        organizationId,
      );
    } catch (error: unknown) {
      this.loggerService.error('Music credit release failed', error, {
        ingredientId,
      });
    }
  }
}
