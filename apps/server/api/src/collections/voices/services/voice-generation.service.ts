import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { ActivitiesService } from '@api/collections/activities/services/activities.service';
import type { IngredientDocument } from '@api/collections/ingredients/schemas/ingredient.schema';
import type { GenerateVoiceDto } from '@api/collections/voices/dto/generate-voice.dto';
import { ElevenLabsSpeechBindingService } from '@api/collections/voices/services/elevenlabs-speech-binding.service';
import {
  requireSpeechModel,
  SpeechModelService,
  type SpeechScope,
} from '@api/collections/voices/services/speech-model.service';
import { VoiceActionClaimService } from '@api/collections/voices/services/voice-action-claim.service';
import { VoiceCreditsService } from '@api/collections/voices/services/voice-credits.service';
import { VoicePromptPreparationService } from '@api/collections/voices/services/voice-prompt-preparation.service';
import { chosenVoiceSpeed } from '@api/collections/voices/services/voice-prompt-preparation.util';
import { VoicesService } from '@api/collections/voices/services/voices.service';
import { readSpeechReceipt } from '@api/collections/voices/utils/elevenlabs-voice-binding.schema';
import {
  assertSameRequest,
  readSpeechRequest,
  SPEECH_REQUEST_KEY,
  type SpeechRequest,
  speechRequestHash,
} from '@api/collections/voices/utils/speech-request.util';
import { AGENT_RUNTIME_ACTION_IDS } from '@api/collections/workflows/services/agent-runtime-workflow-definitions';
import { SystemWorkflowRunnerService } from '@api/collections/workflows/system-workflow-runner.service';
import { scopedWhere } from '@api/index';
import {
  MEDIA_READY_EVENT,
  type MediaReadyEvent,
} from '@api/services/output-check/output-check.constants';
import { ActivityRecorderService } from '@api/services/activity-recording/activity-recorder.service';
import { FilesClientService } from '@api/services/files-microservice/client/files-client.service';
import { toElevenLabsActionableError } from '@api/services/integrations/elevenlabs/elevenlabs-error.util';
import {
  packSpeechWordTimings,
  SPEECH_WORD_TIMINGS_KEY,
  type SpeechWordTiming,
} from '@api/services/integrations/elevenlabs/elevenlabs-word-timings.util';
import { ElevenLabsService } from '@api/services/integrations/elevenlabs/services/elevenlabs.service';
import type { ResolvedElevenLabsConnection } from '@api/services/integrations/elevenlabs/services/elevenlabs-connection.service';
import { countHeyGenSpeechCharacters } from '@api/services/integrations/heygen/helpers/heygen-speech';
import { HeyGenService } from '@api/services/integrations/heygen/services/heygen.service';
import { HeyGenSpeechVoicesService } from '@api/services/integrations/heygen/services/heygen-speech-voices.service';
import { NotificationsPublisherService } from '@api/services/notifications/publisher/notifications-publisher.service';
import { PopulatePatterns } from '@api/shared/utils/populate/populate.util';
import {
  ActivityEntityModel,
  ActivityKey,
  ActivitySource,
  FileInputType,
  IngredientCategory,
  IngredientOrigin,
  IngredientStatus,
  MetadataExtension,
  VoiceProvider,
} from '@genfeedai/contracts';
import {
  countSpeechCharacters,
  getVoiceSpeechModel,
  type VoiceSpeechModel,
} from '@genfeedai/contracts/constants';
import type { ElevenLabsSpeechReceipt } from '@genfeedai/contracts/interfaces';
import { SystemWorkflowDispatchClass } from '@genfeedai/contracts/queue';
import { toPrismaJson } from '@genfeedai/prisma';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { CallerUtil } from '@libs/utils/caller/caller.util';
import {
  BadRequestException,
  HttpException,
  HttpStatus,
  Injectable,
  type OnModuleInit,
  Optional,
} from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';

export type VoiceGenerationActionResult = {
  cdnUrl?: string;
  duration?: number;
  id: string;
  s3Key?: string;
  status: string;
};

type VoiceGenerationParams = {
  brandId?: string;
  ingredientId: string;
  /** A `VOICE_SPEECH_MODELS` key, resolved at admission. */
  model: string;
  organizationId: string;
  speed?: number;
  text: string;
  userId: string;
  voiceId: string;
};

type GeneratedSpeech = {
  duration: number;
  s3Key?: string;
  /** When each spoken word starts and ends, where the provider reports it. */
  wordTimings?: SpeechWordTiming[];
};

/** Who pays for the speech; a workspace's own provider key is never debited. */
type SpeechBillingMode = 'byok' | 'platform';

/** Stored on the ingredient so a replayed job settles the same charge. */
type SpeechBillingReceipt = {
  billingMode: SpeechBillingMode;
  characters: number;
  credits: number;
  modelKey: string;
  rateVersion: string | null;
};

const SPEECH_BILLING_KEY = 'speechBilling';

/** What a finished speech keeps: its charge, and its word timings if known. */
function speechProviderData(
  receipt: SpeechBillingReceipt,
  speech: GeneratedSpeech,
  request: SpeechRequest | undefined,
) {
  return {
    ...(request ? { [SPEECH_REQUEST_KEY]: request } : {}),
    [SPEECH_BILLING_KEY]: receipt,
    ...(speech.wordTimings
      ? { [SPEECH_WORD_TIMINGS_KEY]: packSpeechWordTimings(speech.wordTimings) }
      : {}),
  };
}

/**
 * The speed a job carries: within the model's range, and left out when the
 * model ignores speed or would speak at its normal pace anyway.
 */
function withSpeed(model: string, speed: number | undefined) {
  const range = getVoiceSpeechModel(model)?.speedRange;
  if (speed === undefined || !range) return {};
  const limited = Math.min(range.max, Math.max(range.min, speed));
  return limited === 1 ? {} : { speed: limited };
}

@Traced()
@Injectable()
export class VoiceGenerationService implements OnModuleInit {
  private readonly constructorName = String(this.constructor.name);

  constructor(
    private readonly speechBinding: ElevenLabsSpeechBindingService,
    private readonly elevenLabsService: ElevenLabsService,
    private readonly heygenService: HeyGenService,
    private readonly heygenSpeechVoices: HeyGenSpeechVoicesService,
    private readonly filesClientService: FilesClientService,
    private readonly speechModels: SpeechModelService,
    private readonly loggerService: LoggerService,
    private readonly voiceCreditsService: VoiceCreditsService,
    private readonly voiceActionClaims: VoiceActionClaimService,
    private readonly voicesService: VoicesService,
    private readonly workflowRunner: SystemWorkflowRunnerService,
    private readonly activitiesService: ActivitiesService,

    private readonly activityRecorder: ActivityRecorderService,
    private readonly notifications: NotificationsPublisherService,
    @Optional()
    private readonly voicePromptPreparation?: VoicePromptPreparationService,
    @Optional() private readonly events?: EventEmitter2,
  ) {}

  onModuleInit(): void {
    this.workflowRunner.registerAction(
      AGENT_RUNTIME_ACTION_IDS.VOICE_GENERATION,
      ({ input }) => {
        // The workflow engine validates this action input before execution.
        return this.executeQueuedGeneration(
          input as unknown as VoiceGenerationParams,
        );
      },
    );
  }

  async generate(
    user: User,
    dto: GenerateVoiceDto,
  ): Promise<IngredientDocument> {
    this.validateRequest(dto);
    const userId = user.userId ?? user.id;

    if (dto.sourceActionId) {
      const accepted = await this.voicesService.findOne(
        {
          category: IngredientCategory.VOICE,
          isDeleted: false,
          organizationId: user.organizationId,
          sourceActionId: dto.sourceActionId,
          status: {
            in: [
              IngredientStatus.PROCESSING,
              IngredientStatus.GENERATED,
              IngredientStatus.VALIDATED,
            ],
          },
        },
        [PopulatePatterns.metadataFull],
      );
      if (accepted) return this.joinVoice(user, dto, accepted);
    }

    const { billingMode, model, quote, speechModel, speechReceipt } =
      await this.prepareSpeech(user, dto);
    if (billingMode === 'platform')
      await this.voiceCreditsService.assertOrganizationCanAfford(
        user.organizationId,
        quote.credits,
      );
    const preparedPrompt = this.voicePromptPreparation
      ? await this.voicePromptPreparation.prepare(user, dto, model)
      : {
          speed: chosenVoiceSpeed(dto),
          spokenText: dto.text,
        };

    const { ingredientId, isNew } = await this.voiceActionClaims.createVoice(
      user,
      {
        origin: IngredientOrigin.GENERATED,
        brandId: user.brandId,
        category: IngredientCategory.VOICE,
        extension:
          speechModel.voiceProvider === VoiceProvider.HEYGEN
            ? MetadataExtension.WAV
            : MetadataExtension.MP3,
        ...(preparedPrompt.generationHarness
          ? {
              generationHarness: preparedPrompt.generationHarness,
              generationPrompt: preparedPrompt.spokenText,
            }
          : {}),
        model,
        organizationId: user.organizationId,
        ...(preparedPrompt.promptId
          ? { promptId: preparedPrompt.promptId }
          : {}),
        ...(dto.sourceActionId
          ? {
              providerData: {
                [SPEECH_REQUEST_KEY]: {
                  hash: speechRequestHash(dto),
                  ...withSpeed(model, preparedPrompt.speed),
                } satisfies SpeechRequest,
              },
            }
          : {}),
        status: IngredientStatus.PROCESSING,
        sourceActionId: dto.sourceActionId,
        voiceSource: 'generated',
      },
    );
    if (!isNew)
      return this.joinVoice(
        user,
        dto,
        await this.findRequiredIngredient({
          ingredientId,
          organizationId: user.organizationId,
        }),
      );
    if (speechReceipt) {
      await this.speechBinding.saveAccepted(ingredientId, speechReceipt);
    }
    await this.recordActivity(
      ingredientId,
      user.organizationId,
      userId,
      user.brandId,
      'processing',
    );

    await this.enqueueGeneration({
      brandId: user.brandId,
      ingredientId,
      model,
      speed: preparedPrompt.speed,
      organizationId: user.organizationId,
      text: preparedPrompt.spokenText,
      userId,
      voiceId: dto.voiceId,
    });
    const accepted = await this.voicesService.findOne(
      {
        id: ingredientId,
        isDeleted: false,
        organizationId: user.organizationId,
      },
      [PopulatePatterns.metadataFull],
    );
    if (!accepted) {
      throw new HttpException(
        {
          detail: `Ingredient ${ingredientId} not found after acceptance`,
          title: 'Generation error',
        },
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
    return accepted;
  }

  /**
   * Answers a repeated request with the voice it already has. Queueing it again
   * joins the voice's run, and recovers one that never reached the queue.
   */
  private async joinVoice(
    user: User,
    dto: GenerateVoiceDto,
    voice: IngredientDocument,
  ): Promise<IngredientDocument> {
    assertSameRequest(voice, dto);
    if (String(voice.status).toUpperCase() !== IngredientStatus.PROCESSING)
      return voice;
    const { organizationId } = user;
    const ingredientId = String(voice.id);
    const userId = user.userId ?? user.id;
    if (dto.sourceActionId) {
      const owner = await this.voiceActionClaims.resolveOwner({
        ingredientId,
        organizationId,
        sourceActionId: dto.sourceActionId,
      });
      if (owner !== ingredientId) {
        const owned = await this.findRequiredIngredient({
          ingredientId: owner,
          organizationId,
        });
        assertSameRequest(owned, dto);
        return owned;
      }
    }
    await this.recordActivity(
      ingredientId,
      organizationId,
      userId,
      user.brandId,
      'processing',
    );
    await this.enqueueGeneration({
      brandId: user.brandId,
      ingredientId,
      model: getVoiceSpeechModel(String(voice.modelUsed))
        ? String(voice.modelUsed)
        : await this.speechModels.resolveKey(user, dto),
      organizationId,
      speed: readSpeechRequest(voice.providerData)?.speed,
      // The script that was accepted, which enhancement may have polished.
      text: voice.generationPrompt ?? dto.text,
      userId,
      voiceId: dto.voiceId,
    });
    return voice;
  }

  /**
   * What a speech request would cost, without queueing or charging anything.
   * It runs the same model routing, voice binding and per-character quote
   * `generate` admits with, so the estimate and the charge share one path.
   * `credits` is 0 when the workspace's own provider key pays.
   */
  async estimateSpeech(
    scope: SpeechScope,
    dto: GenerateVoiceDto,
  ): Promise<{
    billingMode: SpeechBillingMode;
    characters: number;
    credits: number;
    modelKey: string;
  }> {
    this.validateRequest(dto);
    const { billingMode, characters, model, quote } = await this.prepareSpeech(
      scope,
      dto,
    );
    return {
      billingMode,
      characters,
      credits: billingMode === 'byok' ? 0 : quote.credits,
      modelKey: model,
    };
  }

  /** Model, voice binding, billing mode and the reviewed quote for one request. */
  private async prepareSpeech(scope: SpeechScope, dto: GenerateVoiceDto) {
    const { organizationId } = scope;
    const model = await this.speechModels.resolveKey(scope, dto);
    const speechModel = requireSpeechModel(model);
    // The admitted text prices the hold; dispatch re-quotes the exact script
    // sent, which enhancement may have polished.
    const characters = this.countBillableCharacters(speechModel, dto.text);
    this.assertWithinTextLimit(speechModel, characters);
    // ElevenLabs binds the voice and the account that owns it before any
    // work; the receipt is frozen on the ingredient by `generate`.
    const speechReceipt =
      speechModel.voiceProvider === VoiceProvider.HEYGEN
        ? undefined
        : await this.speechBinding.bind(organizationId, dto.voiceId);
    const billingMode: SpeechBillingMode = speechReceipt
      ? speechReceipt.connection.kind === 'byok'
        ? 'byok'
        : 'platform'
      : await this.resolveBillingMode(speechModel, organizationId, dto.voiceId);
    const quote = await this.voiceCreditsService.quoteSpeech({
      characters,
      modelKey: model,
      organizationId,
      provider: this.quoteProvider(speechModel),
    });
    return {
      billingMode,
      characters,
      model,
      quote,
      speechModel,
      speechReceipt,
    };
  }

  /** HeyGen bills its own documented count; ElevenLabs counts the same way. */
  private countBillableCharacters(
    speechModel: VoiceSpeechModel,
    text: string,
  ): number {
    return speechModel.voiceProvider === VoiceProvider.HEYGEN
      ? countHeyGenSpeechCharacters(text)
      : countSpeechCharacters(text);
  }

  private assertWithinTextLimit(
    speechModel: VoiceSpeechModel,
    characters: number,
  ): void {
    if (characters > speechModel.maxCharacters)
      throw new BadRequestException(
        `This voice model speaks at most ${speechModel.maxCharacters.toLocaleString('en-US')} characters per request.`,
      );
  }

  /** The registry provider whose reviewed rate prices the model. */
  private quoteProvider(speechModel: VoiceSpeechModel): string {
    return speechModel.voiceProvider === VoiceProvider.HEYGEN
      ? 'heygen'
      : 'elevenlabs';
  }

  /**
   * HeyGen speaks with the workspace's own key when one is connected, and
   * that key is never debited. ElevenLabs billing follows its speech receipt.
   */
  private async resolveBillingMode(
    speechModel: VoiceSpeechModel,
    organizationId: string,
    voiceId: string,
  ): Promise<SpeechBillingMode> {
    if (speechModel.voiceProvider !== VoiceProvider.HEYGEN) return 'platform';
    const connection = await this.heygenSpeechVoices.resolveSpeechConnection(
      organizationId,
      voiceId,
    );
    return connection.binding.kind === 'byok' ? 'byok' : 'platform';
  }

  private async enqueueGeneration(
    params: VoiceGenerationParams,
  ): Promise<void> {
    await this.workflowRunner.enqueueWorkflow(
      {
        actionType: 'voice.generate',
        canonicalId: 'voice.generate',
        // One run per voice: a repeated request joins the run it already has.
        idempotencyKey: `voice-generation:${params.ingredientId}`,
        inputValues: {
          ingredientId: params.ingredientId,
          model: params.model,
          organizationId: params.organizationId,
          ...withSpeed(params.model, params.speed),
          text: params.text,
          userId: params.userId,
          voiceId: params.voiceId,
        },
        metadata: {
          ingredientId: params.ingredientId,
          retentionClass: 'ephemeral-processing',
        },
        organizationId: params.organizationId,
        source: 'VoiceGenerationService.generate',
        userId: params.userId,
      },
      { dispatchClass: SystemWorkflowDispatchClass.INTERACTIVE },
    );
  }

  async executeQueuedGeneration(
    params: VoiceGenerationParams,
  ): Promise<VoiceGenerationActionResult> {
    const existing = await this.voicesService.findOne(
      {
        id: params.ingredientId,
        isDeleted: false,
        organizationId: params.organizationId,
      },
      [PopulatePatterns.metadataFull],
    );
    if (
      (existing?.cdnUrl || existing?.s3Key) &&
      ['GENERATED', 'VALIDATED'].includes(String(existing.status).toUpperCase())
    ) {
      await this.settleSpeech(this.readBillingReceipt(existing.providerData), {
        brandId: existing.brandId ?? params.brandId,
        ingredientId: params.ingredientId,
        organizationId: params.organizationId,
        userId: params.userId,
      });
      await this.recordActivity(
        params.ingredientId,
        params.organizationId,
        params.userId,
        existing.brandId ?? undefined,
        'completed',
      );
      return this.toActionResult(existing);
    }
    if (
      existing?.sourceActionId &&
      !(await this.voiceActionClaims.start({
        ingredientId: params.ingredientId,
        organizationId: params.organizationId,
        sourceActionId: existing.sourceActionId,
      }))
    )
      return this.toActionResult(existing);
    const generated = await this.executeGeneration(
      {
        ...params,
        brandId: existing?.brandId ?? undefined,
      },
      readSpeechReceipt(existing?.generationProvider),
      readSpeechRequest(existing?.providerData),
    );
    if (
      String(generated.status).toUpperCase() === IngredientStatus.PROCESSING
    ) {
      return this.toActionResult(generated);
    }
    await this.recordActivity(
      params.ingredientId,
      params.organizationId,
      params.userId,
      generated.brandId ?? existing?.brandId ?? undefined,
      'completed',
    );
    return this.toActionResult(generated);
  }

  private async recordActivity(
    ingredientId: string,
    organizationId: string,
    userId: string,
    brandId: string | undefined,
    status: 'processing' | 'completed' | 'failed',
  ): Promise<void> {
    try {
      const existing = await this.activitiesService.findOne({
        entityId: ingredientId,
        entityModel: ActivityEntityModel.INGREDIENT,
        organizationId,
        userId,
        isDeleted: false,
        action: {
          in: [
            ActivityKey.VOICE_PROCESSING,
            ActivityKey.VOICE_GENERATED,
            ActivityKey.VOICE_FAILED,
          ],
        },
      });
      if (status === 'processing' && existing) return;
      const key =
        status === 'processing'
          ? ActivityKey.VOICE_PROCESSING
          : status === 'completed'
            ? ActivityKey.VOICE_GENERATED
            : ActivityKey.VOICE_FAILED;
      if (existing?.key === key) return;
      const data = {
        brandId,
        entityId: ingredientId,
        entityModel: ActivityEntityModel.INGREDIENT,
        organizationId,
        userId,
        key,
        source: ActivitySource.VOICE_GENERATION,
        isRead: false,
        value: JSON.stringify({
          ingredientId,
          resultId: ingredientId,
          resultType: 'VOICE',
        }),
      };
      const activity = existing
        ? ((await this.activityRecorder.update(existing, data)) ?? existing)
        : await this.activityRecorder.record(data);
      await this.notifications.publishBackgroundTaskUpdate({
        activityId: String(activity.id),
        taskId: ingredientId,
        resultId: ingredientId,
        status,
        label: 'Voice generation',
        userId,
      });
    } catch (error) {
      this.loggerService.error(
        'Failed to record voice generation activity',
        error,
      );
    }
  }

  private toActionResult(
    ingredient: IngredientDocument,
  ): VoiceGenerationActionResult {
    const record = ingredient as Record<string, unknown>;
    return {
      ...(typeof record.cdnUrl === 'string' ? { cdnUrl: record.cdnUrl } : {}),
      ...(typeof record.duration === 'number'
        ? { duration: record.duration }
        : {}),
      id: String(record.id),
      ...(typeof record.s3Key === 'string' ? { s3Key: record.s3Key } : {}),
      status: String(record.status),
    };
  }

  private async executeGeneration(
    params: VoiceGenerationParams,
    storedSpeechReceipt: ElevenLabsSpeechReceipt | undefined,
    request: SpeechRequest | undefined,
  ): Promise<IngredientDocument> {
    let receipt: SpeechBillingReceipt;
    try {
      const speechModel = requireSpeechModel(params.model);
      const { text } = params;
      const characters = this.countBillableCharacters(speechModel, text);
      this.assertWithinTextLimit(speechModel, characters);
      // Dispatch guard: the exact text sent is quoted, and only a reviewed
      // per-character rate may price it.
      const isHeyGen = speechModel.voiceProvider === VoiceProvider.HEYGEN;
      const connection = isHeyGen
        ? await this.heygenSpeechVoices.resolveSpeechConnection(
            params.organizationId,
            params.voiceId,
          )
        : undefined;
      // Jobs accepted before speech receipts existed bind at execution.
      const speechReceipt = isHeyGen
        ? undefined
        : (storedSpeechReceipt ??
          (await this.speechBinding.bind(
            params.organizationId,
            params.voiceId,
          )));
      const elevenLabsConnection = speechReceipt
        ? await this.speechBinding.resolveBoundConnection(speechReceipt)
        : undefined;
      const quote = await this.voiceCreditsService.quoteSpeech({
        characters,
        modelKey: params.model,
        organizationId: params.organizationId,
        provider: this.quoteProvider(speechModel),
      });
      const bindingKind =
        connection?.binding.kind ?? speechReceipt?.connection.kind;
      receipt = {
        billingMode: bindingKind === 'byok' ? 'byok' : 'platform',
        characters,
        credits: quote.credits,
        modelKey: params.model,
        rateVersion: quote.rateVersion,
      };

      if (
        speechReceipt &&
        (await this.speechBinding.claimSubmission(
          params.ingredientId,
          speechReceipt,
          storedSpeechReceipt !== undefined,
        )) === 'in-flight'
      ) {
        // A concurrent attempt owns the provider call; it settles the asset.
        return await this.findRequiredIngredient(params);
      }

      let speech: GeneratedSpeech;
      if (connection) {
        speech = await this.generateHeyGenSpeech(
          params,
          text,
          connection.apiKey,
        );
      } else if (speechReceipt && elevenLabsConnection) {
        speech = await this.generateElevenLabsSpeech(
          params,
          text,
          speechModel,
          speechReceipt,
          elevenLabsConnection,
        );
      } else {
        throw new Error('Speech has no bound provider connection');
      }

      await this.recordDuration(params, speech.duration);
      await this.voicesService.patchAll(
        {
          id: params.ingredientId,
          isDeleted: false,
          organizationId: params.organizationId,
        },
        {
          duration: speech.duration,
          ...(speechReceipt
            ? {
                generationProvider: toPrismaJson({
                  ...speechReceipt,
                  state: 'completed',
                }),
              }
            : {}),
          providerData: speechProviderData(receipt, speech, request),
          // The object key is the stored identity; the URL is derived on read.
          ...(speech.s3Key ? { s3Key: speech.s3Key } : {}),
          status: IngredientStatus.GENERATED,
        },
      );
    } catch (error: unknown) {
      return await this.handleFailure(
        params.ingredientId,
        params.organizationId,
        error,
        params.userId,
        params.brandId,
      );
    }

    await this.recordActivity(
      params.ingredientId,
      params.organizationId,
      params.userId,
      params.brandId,
      'completed',
    );

    await this.settleSpeech(receipt, {
      brandId: params.brandId,
      ingredientId: params.ingredientId,
      organizationId: params.organizationId,
      userId: params.userId,
    });

    this.announceReady(params);

    const completedIngredient = await this.voicesService.findOne(
      {
        id: params.ingredientId,
        isDeleted: false,
        organizationId: params.organizationId,
      },
      [PopulatePatterns.metadataFull],
    );
    if (!completedIngredient) {
      throw new HttpException(
        {
          detail: `Ingredient ${params.ingredientId} not found after generation`,
          title: 'Generation error',
        },
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }

    return completedIngredient;
  }

  /** Lets the voice be checked; it is delivered whatever a listener does. */
  private announceReady(params: VoiceGenerationParams): void {
    try {
      this.events?.emit(MEDIA_READY_EVENT, {
        ingredientId: params.ingredientId,
        organizationId: params.organizationId,
      } satisfies MediaReadyEvent);
    } catch (error: unknown) {
      this.loggerService.warn('Failed to announce a finished voice', {
        error,
        ingredientId: params.ingredientId,
      });
    }
  }

  /**
   * The ingredient's metadata row is where readers look up a clip's length;
   * `patchAll` only writes the ingredient's own columns, so it is set here
   * before the speech is marked generated.
   */
  private async recordDuration(
    params: VoiceGenerationParams,
    seconds: number,
  ): Promise<void> {
    if (!(seconds > 0)) return;
    await this.voicesService.prisma.metadata.updateMany({
      data: { duration: seconds },
      where: {
        ingredients: {
          some: scopedWhere(params.organizationId, { id: params.ingredientId }),
        },
        isDeleted: false,
      },
    });
  }

  /** Speaks the bound voice through the account that owns it. */
  private async generateElevenLabsSpeech(
    params: VoiceGenerationParams,
    text: string,
    speechModel: VoiceSpeechModel,
    speechReceipt: ElevenLabsSpeechReceipt,
    connection: ResolvedElevenLabsConnection,
  ): Promise<GeneratedSpeech> {
    let result: Awaited<
      ReturnType<ElevenLabsService['generateAndUploadAudio']>
    >;
    try {
      result = await this.elevenLabsService.generateAndUploadAudio(
        speechReceipt.voice.externalVoiceId,
        text,
        params.ingredientId,
        params.organizationId,
        params.userId,
        connection.apiKey,
        {
          modelId: speechModel.providerModelId,
          ...(params.speed !== undefined ? { speed: params.speed } : {}),
        },
      );
    } catch (error: unknown) {
      throw toElevenLabsActionableError(error);
    }
    return {
      duration: result.duration,
      ...(typeof result.uploadResult.s3Key === 'string'
        ? { s3Key: result.uploadResult.s3Key }
        : {}),
      ...(result.wordTimings ? { wordTimings: result.wordTimings } : {}),
    };
  }

  /**
   * HeyGen returns a HeyGen-hosted WAV url; it is copied into our storage so
   * the ingredient never depends on HeyGen keeping the file.
   */
  private async generateHeyGenSpeech(
    params: VoiceGenerationParams,
    text: string,
    apiKey: string,
  ): Promise<GeneratedSpeech> {
    const speech = await this.heygenService.generateSpeech({
      apiKeyOverride: apiKey,
      organizationId: params.organizationId,
      speed: params.speed,
      text,
      voiceId: params.voiceId,
    });
    const uploaded = await this.filesClientService.uploadToS3(
      `${params.ingredientId}.wav`,
      // Same storage family as ElevenLabs speech, so reads resolve one way.
      'musics',
      { type: FileInputType.URL, url: speech.audioUrl },
    );
    if (typeof uploaded.s3Key !== 'string' || !uploaded.s3Key)
      throw new Error('HeyGen Voice audio could not be stored');
    return {
      duration: speech.duration ?? uploaded.duration ?? 0,
      s3Key: uploaded.s3Key,
    };
  }

  /** A workspace's own provider key is never debited for platform credits. */
  private async settleSpeech(
    receipt: SpeechBillingReceipt | undefined,
    params: {
      brandId?: string | null;
      ingredientId: string;
      organizationId: string;
      userId: string;
    },
  ): Promise<void> {
    if (!receipt) {
      this.loggerService.warn(
        `${this.constructorName} generated voice has no billing receipt`,
        { ingredientId: params.ingredientId },
      );
      return;
    }
    if (receipt.billingMode === 'byok') return;
    await this.voiceCreditsService.settleSpeechCredits({
      ...params,
      credits: receipt.credits,
    });
  }

  private readBillingReceipt(
    providerData: unknown,
  ): SpeechBillingReceipt | undefined {
    if (!providerData || typeof providerData !== 'object') return undefined;
    const receipt = (providerData as Record<string, unknown>)[
      SPEECH_BILLING_KEY
    ];
    if (!receipt || typeof receipt !== 'object') return undefined;
    const { billingMode, characters, credits, modelKey, rateVersion } =
      receipt as Record<string, unknown>;
    return (billingMode === 'byok' || billingMode === 'platform') &&
      typeof characters === 'number' &&
      typeof credits === 'number' &&
      typeof modelKey === 'string' &&
      (typeof rateVersion === 'string' || rateVersion === null)
      ? { billingMode, characters, credits, modelKey, rateVersion }
      : undefined;
  }

  private async findRequiredIngredient(
    params: Pick<VoiceGenerationParams, 'ingredientId' | 'organizationId'>,
  ): Promise<IngredientDocument> {
    const ingredient = await this.voicesService.findOne(
      {
        id: params.ingredientId,
        isDeleted: false,
        organizationId: params.organizationId,
      },
      [PopulatePatterns.metadataFull],
    );
    if (!ingredient) {
      throw new HttpException(
        {
          detail: `Ingredient ${params.ingredientId} not found`,
          title: 'Generation error',
        },
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
    return ingredient;
  }

  private validateRequest(dto: GenerateVoiceDto): void {
    if (!dto.text) {
      throw new HttpException(
        { detail: 'Text is required', title: 'Validation failed' },
        HttpStatus.BAD_REQUEST,
      );
    }

    if (!dto.voiceId) {
      throw new HttpException(
        { detail: 'voiceId is required', title: 'Validation failed' },
        HttpStatus.BAD_REQUEST,
      );
    }
  }

  private async handleFailure(
    ingredientId: string,
    organizationId: string,
    error: unknown,
    userId: string,
    brandId?: string,
  ): Promise<never> {
    const url = `${this.constructorName} ${CallerUtil.getCallerName()}`;
    this.loggerService.error(`${url} voice generation failed`, error);
    // A concurrent attempt that already stored audio keeps its result.
    await this.voicesService.patchAll(
      { id: ingredientId, isDeleted: false, organizationId, s3Key: null },
      { status: IngredientStatus.FAILED },
    );
    await this.recordActivity(
      ingredientId,
      organizationId,
      userId,
      brandId,
      'failed',
    );

    if (error instanceof HttpException) {
      throw error;
    }

    throw new HttpException(
      {
        detail: (error as Error)?.message || 'Voice generation failed',
        title: 'Generation failed',
      },
      HttpStatus.INTERNAL_SERVER_ERROR,
    );
  }
}
