import type {
  AvatarGenerationFunding,
  AvatarGenerationPrice,
  AvatarVideoGenerationContext,
  AvatarVideoGenerationParams,
  AvatarVideoGenerationResult,
  AvatarVideoSpeechInput,
  ResolvableVoiceDocument,
  ResolvedAudioSource,
  ResolvedIdentity,
} from '@api/collections/videos/services/avatar-video-generation.types';
import { resolveAvatarIdentityInputs } from '@api/collections/videos/services/avatar-video-identity.util';
import { withAvatarSpeech } from '@api/collections/videos/utils/avatar-speech-data.util';
import type {
  AvatarGenerationQuote,
  HeyGenGenerationProvider,
} from '@genfeedai/contracts/interfaces';
import { toPrismaJson } from '@genfeedai/prisma';

export type { AvatarGenerationPrice } from '@api/collections/videos/services/avatar-video-generation.types';

import { randomUUID } from 'node:crypto';
import { type BrandDocument } from '@api/collections/brands/schemas/brand.schema';
import { BrandsService } from '@api/collections/brands/services/brands.service';
import { type GenerationBillingRequest } from '@api/collections/credits/services/generation-billing.service';
import { MetadataEntity } from '@api/collections/metadata/entities/metadata.entity';
import { MetadataService } from '@api/collections/metadata/services/metadata.service';
import { OrganizationSettingsService } from '@api/collections/organization-settings/services/organization-settings.service';
import { AvatarVideoBillingService } from '@api/collections/videos/services/avatar-video-billing.service';
import { AvatarVideoReferenceService } from '@api/collections/videos/services/avatar-video-reference.service';
import { isMaterializableSavedVoice } from '@api/collections/videos/services/saved-voice-materialization';
import { VideosService } from '@api/collections/videos/services/videos.service';
import { type VoiceDocument } from '@api/collections/voices/schemas/voice.schema';
import { VoicesService } from '@api/collections/voices/services/voices.service';
import type {
  GenerationPlaceholderCreatedCallback,
  GenerationPlaceholderScope,
} from '@api/common/interfaces/generation-placeholder-lifecycle.interface';
import { WebSocketPaths } from '@api/helpers/utils/websocket/websocket.util';
import { ElevenLabsService } from '@api/services/integrations/elevenlabs/services/elevenlabs.service';
import { HeyGenSubmissionRejectedError } from '@api/services/integrations/heygen/errors/heygen-submission-rejected.error';
import { HeyGenService } from '@api/services/integrations/heygen/services/heygen.service';
import { ManagedInferenceRuntimeService } from '@api/services/integrations/managed-inference-runtime/managed-inference-runtime.service';
import { DefaultVoiceRef } from '@api/shared/default-voice-ref/default-voice-ref.schema';
import { FailedGenerationService } from '@api/shared/services/failed-generation/failed-generation.service';
import { SharedService } from '@api/shared/services/shared/shared.service';
import {
  ActivityKey,
  ActivitySource,
  ByokProvider,
  IngredientCategory,
  IngredientOrigin,
  IngredientStatus,
  MetadataExtension,
  VoiceProvider,
} from '@genfeedai/contracts';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { CallerUtil } from '@libs/utils/caller/caller.util';
import { getUserRoomName } from '@libs/websockets/room-name.util';
import { HttpException, HttpStatus, Injectable } from '@nestjs/common';
import { AvatarVideoLifecycleService } from './avatar-video-lifecycle.service';

@Traced()
@Injectable()
export class AvatarVideoGenerationService {
  private readonly constructorName = String(this.constructor.name);

  constructor(
    private readonly brandsService: BrandsService,
    private readonly avatarBilling: AvatarVideoBillingService,
    private readonly elevenlabsService: ElevenLabsService,
    private readonly failedGenerationService: FailedGenerationService,
    private readonly managedInferenceRuntimeService: ManagedInferenceRuntimeService,
    private readonly heygenService: HeyGenService,
    private readonly loggerService: LoggerService,
    private readonly metadataService: MetadataService,
    private readonly orgSettingsService: OrganizationSettingsService,
    private readonly sharedService: SharedService,
    private readonly videosService: VideosService,
    private readonly voicesService: VoicesService,
    private readonly lifecycleService: AvatarVideoLifecycleService,
    private readonly referenceService: AvatarVideoReferenceService,
  ) {}

  /** Quote the same resolved identity and funding sources generation will use. */
  async quoteCredits(
    params: AvatarVideoGenerationParams,
    context: AvatarVideoGenerationContext,
  ): Promise<AvatarGenerationPrice> {
    const { billingMode, credits, modelKey } = await this.quote(
      params,
      context,
    );
    return { billingMode, credits, modelKey };
  }

  /**
   * The read-only Studio quote: the price {@link quoteCredits} holds plus the
   * clip length a per-second hold is estimated at.
   */
  async quote(
    params: AvatarVideoGenerationParams,
    context: AvatarVideoGenerationContext,
  ): Promise<AvatarGenerationQuote> {
    const brand = await this.findBrandForContext(context);
    const identity = await this.resolveIdentityInputs(params, context, brand);
    await this.admitCharacter(identity, brand.id, context);
    this.assertUsableVoiceSource(params, identity);
    await this.admitIdentity(params, identity, context);
    const { billingMode, credits, durationQuote, modelKey } =
      await this.resolveFunding(params, identity, context);
    return {
      billingMode,
      credits,
      estimatedSeconds: durationQuote?.estimatedSeconds ?? null,
      modelKey,
    };
  }

  /**
   * The photo may be a character's reference image; a character the brand can
   * no longer use is refused before funding (#6040).
   */
  private admitCharacter(
    identity: ResolvedIdentity,
    brandId: string,
    context: AvatarVideoGenerationContext,
  ): Promise<string | null> {
    return this.referenceService.admitCharacter(
      identity.photoIngredientId,
      brandId,
      context.organizationId,
    );
  }

  /**
   * The price a run-level caller accepted, without the pinned keys. The frozen
   * per-second quote rides along so its hold settles to HeyGen's clip length.
   */
  private acceptedPrice({
    billingMode,
    credits,
    durationQuote,
    modelKey,
  }: AvatarGenerationFunding): AvatarGenerationPrice {
    return {
      billingMode,
      credits,
      modelKey,
      ...(durationQuote ? { durationQuote } : {}),
    };
  }

  /** Pin provider keys and the engine row before reserving. */
  private resolveFunding(
    params: AvatarVideoGenerationParams,
    identity: ResolvedIdentity,
    context: AvatarVideoGenerationContext,
  ): Promise<AvatarGenerationFunding> {
    return this.avatarBilling.resolveFunding(
      params,
      identity,
      context.organizationId,
    );
  }

  /**
   * The photo-animation price of a script from the per-second `heygen/avatar`
   * row. A row with no price fails closed: zero would mean a free render.
   */
  async quotePlatformCredits(script: string): Promise<number> {
    return this.avatarBilling.quotePlatformCredits(script);
  }

  async generateAvatarVideo(
    params: AvatarVideoGenerationParams,
    context: AvatarVideoGenerationContext,
    onPlaceholderCreated?: GenerationPlaceholderCreatedCallback,
    placeholderScope?: GenerationPlaceholderScope,
    onCreditsPrepared?: (price: AvatarGenerationPrice) => Promise<void>,
  ): Promise<AvatarVideoGenerationResult> {
    const url = `${this.constructorName} ${CallerUtil.getCallerName()}`;
    let ingredientId: string | null = null;
    let billing: GenerationBillingRequest | undefined;
    let ownsBillingPool = false;
    let providerAccepted = false;
    let providerSubmissionStarted = false;

    try {
      const brand = await this.findBrandForContext(context);
      const resolvedIdentity = await this.resolveIdentityInputs(
        params,
        context,
        brand,
      );
      const personaId = await this.admitCharacter(
        resolvedIdentity,
        brand.id,
        context,
      );
      this.assertUsableVoiceSource(params, resolvedIdentity);
      await this.admitIdentity(params, resolvedIdentity, context);
      const funding = await this.resolveFunding(
        params,
        resolvedIdentity,
        context,
      );
      billing =
        funding.billingMode === 'byok'
          ? context.request
          : await this.avatarBilling.openBilling(
              funding,
              context,
              placeholderScope,
            );
      ownsBillingPool = billing !== undefined && billing !== context.request;

      const { ingredientData, metadataData } = await this.createAvatarDocuments(
        brand.id,
        resolvedIdentity,
        context,
        funding.modelKey,
        placeholderScope,
        personaId,
      );

      ingredientId = String(ingredientData.id);
      await this.lifecycleService.announceProcessing({
        brandId: brand.id,
        ingredientId,
        organizationId: context.organizationId,
        userId: context.userId,
      });
      await onPlaceholderCreated?.(ingredientId);
      await this.avatarBilling.assertPlaceholderCredits(
        context,
        funding.credits,
        placeholderScope,
      );
      await onCreditsPrepared?.(this.acceptedPrice(funding));

      await this.metadataService.patch(
        metadataData.id,
        new MetadataEntity({ externalProvider: ByokProvider.HEYGEN }),
      );
      const materializedIdentity = await this.materializeSavedVoice(
        resolvedIdentity,
        params.text,
        context.organizationId,
      );
      const { audioDuration, audioUrl, heygenVoiceId, wordTimings } =
        await this.resolveAudioSource(
          params,
          context,
          materializedIdentity,
          funding,
        );

      // Bind the render to its hold before its provider id is
      // persisted, so a webhook that races this request always finds it.
      if (billing)
        await this.avatarBilling.bindRender(billing, funding, ingredientId);

      await this.freezeSubmission(resolvedIdentity, context, ingredientId, {
        audioUrl,
        heygenVoiceId,
        text: params.text,
        wordTimings,
      });
      const connection = resolvedIdentity.heygenConnection;
      if (!connection)
        throw new Error('HeyGen admission did not resolve a connection');
      const speech = audioUrl
        ? { audioUrl }
        : { inputText: params.text, voiceId: heygenVoiceId };
      providerSubmissionStarted = true;
      const externalId = await this.submitResolvedAvatar(
        resolvedIdentity,
        context,
        params,
        ingredientId,
        speech,
        connection.apiKey,
        funding,
      );

      providerAccepted = true;

      await this.persistAcceptedAvatar(
        context,
        metadataData.id,
        ingredientId,
        externalId,
        audioDuration,
      );

      return {
        externalId,
        ingredientId,
        status: 'processing',
      };
    } catch (error: unknown) {
      this.loggerService.error(`${url} failed`, error);

      await this.failUnsubmittedOrRejectedAvatar(
        ingredientId,
        context,
        error,
        providerSubmissionStarted,
        providerAccepted,
      );

      throw this.generationFailure(error);
    } finally {
      // Credits no accepted render claimed (a failure before HeyGen took the
      // job) go back; a fully bound hold makes this a no-op.
      if (ownsBillingPool && billing) {
        await this.avatarBilling.releasePool(billing);
      }
    }
  }

  private submitResolvedAvatar(
    identity: ResolvedIdentity,
    context: AvatarVideoGenerationContext,
    params: AvatarVideoGenerationParams,
    ingredientId: string,
    speech: AvatarVideoSpeechInput,
    apiKey: string,
    funding: AvatarGenerationFunding,
  ): Promise<string> {
    return identity.avatarRef
      ? this.heygenService.generateNativeAvatarVideo(
          ingredientId,
          identity.avatarRef,
          speech,
          apiKey,
          params.aspectRatio ?? '9:16',
          funding.engine,
          funding.resolution,
          params.motion,
        )
      : this.heygenService.generatePhotoAvatarVideo(
          ingredientId,
          identity.photoUrl ?? '',
          speech,
          context.organizationId,
          context.userId,
          apiKey,
          params.aspectRatio ?? '9:16',
          funding.engine ?? 'avatar_iv',
          funding.resolution,
          params.motion,
        );
  }

  private async freezeSubmission(
    resolvedIdentity: ResolvedIdentity,
    context: AvatarVideoGenerationContext,
    ingredientId: string,
    speech: Pick<
      ResolvedAudioSource,
      'audioUrl' | 'heygenVoiceId' | 'wordTimings'
    > & { text: string },
  ): Promise<void> {
    const { audioUrl, heygenVoiceId, text, wordTimings } = speech;
    const connection = resolvedIdentity.heygenConnection;
    if (!connection)
      throw new Error('HeyGen admission did not resolve a connection');
    const receipt: HeyGenGenerationProvider = {
      version: 1,
      provider: 'heygen',
      organizationId: context.organizationId,
      connection: connection.binding,
      avatar: resolvedIdentity.avatarRef ?? {
        source: 'photo',
        ingredientId: resolvedIdentity.photoIngredientId,
      },
      speech: {
        provider: audioUrl
          ? resolvedIdentity.elevenlabsVoiceId
            ? 'elevenlabs'
            : 'audio'
          : 'heygen',
        externalVoiceId: heygenVoiceId ?? resolvedIdentity.elevenlabsVoiceId,
        audioIngredientId: resolvedIdentity.audioIngredientId,
      },
      submissionId: ingredientId,
    };
    const where = {
      id: ingredientId,
      organizationId: context.organizationId,
      isDeleted: false,
    };
    const stored = text.trim()
      ? await this.videosService.prisma.ingredient.findFirst({
          where,
          select: { providerData: true },
        })
      : null;
    await this.videosService.prisma.ingredient.update({
      where,
      data: {
        generationProvider: toPrismaJson(receipt),
        ...(text.trim()
          ? {
              providerData: toPrismaJson(
                withAvatarSpeech(stored?.providerData, text, wordTimings),
              ),
            }
          : {}),
        ...(resolvedIdentity.audioIngredientId
          ? {
              sources: {
                connect: { id: resolvedIdentity.audioIngredientId },
              },
            }
          : {}),
      },
    });
  }

  private async failUnsubmittedOrRejectedAvatar(
    ingredientId: string | null,
    context: AvatarVideoGenerationContext,
    error: unknown,
    providerSubmissionStarted: boolean,
    providerAccepted: boolean,
  ): Promise<void> {
    if (
      !ingredientId ||
      providerAccepted ||
      (providerSubmissionStarted &&
        !(error instanceof HeyGenSubmissionRejectedError))
    )
      return;
    if (error instanceof HeyGenSubmissionRejectedError) {
      await this.avatarBilling.recordSubmissionRejection(
        ingredientId,
        context.organizationId,
      );
    }
    await this.recordGenerationFailure(ingredientId, context, error);
    await this.avatarBilling.releaseGenerationHold(
      ingredientId,
      context.organizationId,
    );
  }

  /**
   * Chooses what pays for a platform-funded render: the request's own hold when
   * the credits guard reserved one, otherwise a hold the service opens itself.
   * Runs before any provider work so an unaffordable render fails first.
   */
  private generationFailure(error: unknown): HttpException {
    if (error instanceof HttpException) {
      return error;
    }

    return new HttpException(
      {
        detail:
          error instanceof Error
            ? error.message
            : 'An error occurred while generating avatar video',
        title: 'Avatar video generation failed',
      },
      HttpStatus.INTERNAL_SERVER_ERROR,
    );
  }

  private createAvatarDocuments(
    brandId: string,
    identity: ResolvedIdentity,
    context: AvatarVideoGenerationContext,
    modelKey: string,
    placeholderScope?: GenerationPlaceholderScope,
    personaId?: string | null,
  ): ReturnType<SharedService['createMediaDocumentsInternal']> {
    return this.sharedService.createMediaDocumentsInternal({
      origin: IngredientOrigin.GENERATED,
      brandId,
      category: IngredientCategory.AVATAR,
      extension: MetadataExtension.MP4,
      groupId: placeholderScope?.groupId,
      groupIndex: placeholderScope?.groupIndex,
      model: modelKey,
      organizationId: context.organizationId,
      parentId:
        identity.photoIngredientId != null
          ? identity.photoIngredientId
          : undefined,
      personaId,
      status: IngredientStatus.PROCESSING,
      userId: context.userId,
    });
  }

  private async persistAcceptedAvatar(
    context: AvatarVideoGenerationContext,
    metadataId: string,
    ingredientId: string,
    externalId: string,
    audioDuration: number,
  ): Promise<void> {
    try {
      await this.metadataService.patch(
        metadataId,
        new MetadataEntity({
          duration: audioDuration > 0 ? audioDuration : undefined,
          externalId,
        }),
      );
    } catch (error: unknown) {
      await this.avatarBilling.rememberAcceptedOutput({
        ingredientId,
        externalId,
        organizationId: context.organizationId,
        userId: context.userId,
      });
      this.loggerService.error(
        'Accepted avatar provider identity queued for recovery',
        error,
        { ingredientId },
      );
    }
    try {
      await this.lifecycleService.publishInitialStatus(
        ingredientId,
        context.userId,
      );
    } catch (error: unknown) {
      this.loggerService.error(
        'Accepted avatar initial notification failed',
        error,
        { ingredientId },
      );
    }
  }

  private resolveIdentityInputs(
    params: AvatarVideoGenerationParams,
    context: AvatarVideoGenerationContext,
    brand: BrandDocument | null,
  ): Promise<ResolvedIdentity> {
    return resolveAvatarIdentityInputs(params, context, brand, {
      orgSettingsService: this.orgSettingsService,
      findVoiceById: (id, organizationId) =>
        this.findVoiceById(id, organizationId),
      resolveSavedVoiceRef: (...args) => this.resolveSavedVoiceRef(...args),
      resolveVoiceLookup: (voice) => this.resolveVoiceLookup(voice),
      hasUsableVoiceSource: (identity) => this.hasUsableVoiceSource(identity),
      invalidSavedVoiceException: () => this.invalidSavedVoiceException(),
    });
  }

  private async resolveSavedVoiceRef(
    defaultVoiceRef: DefaultVoiceRef,
    organizationId: string,
    _text: string,
    freshSelection = false,
  ): Promise<ResolvedIdentity> {
    if (
      defaultVoiceRef.source === 'cloned' &&
      defaultVoiceRef.internalVoiceId != null
    ) {
      const clonedVoice = await this.findVoiceById(
        defaultVoiceRef.internalVoiceId.toString(),
        organizationId,
      );

      if (!clonedVoice) {
        return {};
      }

      return this.resolveVoiceLookup(clonedVoice);
    }

    if (defaultVoiceRef.source !== 'catalog') {
      return {};
    }

    if (
      defaultVoiceRef.provider === VoiceProvider.ELEVENLABS &&
      defaultVoiceRef.externalVoiceId
    ) {
      return { elevenlabsVoiceId: defaultVoiceRef.externalVoiceId };
    }

    if (
      defaultVoiceRef.provider === VoiceProvider.HEYGEN &&
      defaultVoiceRef.externalVoiceId
    ) {
      if (!defaultVoiceRef.connection && !freshSelection)
        throw new HttpException(
          'Reselect this voice to verify its connection.',
          HttpStatus.BAD_REQUEST,
        );
      if (
        defaultVoiceRef.connection &&
        defaultVoiceRef.connection.organizationId !== organizationId
      )
        throw new HttpException(
          'This voice belongs to another organization.',
          HttpStatus.BAD_REQUEST,
        );
      return {
        heygenVoiceId: defaultVoiceRef.externalVoiceId,
        voiceRef: defaultVoiceRef,
      };
    }

    return {};
  }

  private async admitIdentity(
    params: AvatarVideoGenerationParams,
    identity: ResolvedIdentity,
    context: AvatarVideoGenerationContext,
  ): Promise<void> {
    if (
      (params.avatarId || params.avatarRef) &&
      (params.photoUrl || params.photoIngredientId)
    )
      throw new HttpException(
        'Choose a trained avatar or an image source, not both.',
        HttpStatus.BAD_REQUEST,
      );
    if (
      (params.audioUrl || params.audioIngredientId) &&
      (params.heygenVoiceId || params.elevenlabsVoiceId || params.clonedVoiceId)
    )
      throw new HttpException(
        'Choose audio or a voice, not both.',
        HttpStatus.BAD_REQUEST,
      );
    if (
      params.avatarRef &&
      params.avatarId &&
      params.avatarRef.lookId !== params.avatarId
    )
      throw new HttpException(
        'Conflicting avatar selections.',
        HttpStatus.BAD_REQUEST,
      );
    if (params.audioIngredientId)
      identity.audioUrl = await this.referenceService.resolveAudioIngredient(
        params.audioIngredientId,
        context.organizationId,
      );
    if (
      (params.avatarRef || params.avatarId || identity.avatarRef) &&
      params.audioUrl &&
      !params.audioIngredientId
    )
      throw new HttpException(
        'Select a saved narration asset for native avatar audio.',
        HttpStatus.BAD_REQUEST,
      );
    let candidate = params.avatarRef ?? identity.avatarRef;
    if (!candidate && params.avatarId) {
      const catalog = await this.heygenService.getAvatars(
        context.organizationId,
      );
      candidate = catalog.find(
        (item) => item.avatarId === params.avatarId,
      )?.avatarRef;
      if (!candidate)
        throw new HttpException(
          'The selected avatar is unavailable. Reselect an avatar.',
          HttpStatus.BAD_REQUEST,
        );
    }
    if (candidate) {
      const admitted = await this.heygenService.resolveAvatarSelection(
        candidate,
        context.organizationId,
      );
      identity.avatarRef = admitted.avatarRef;
      identity.heygenConnection = admitted.connection;
    } else {
      identity.photoUrl = await this.referenceService.resolvePhotoUrl(
        params,
        context,
        identity.photoIngredientId,
        identity.photoUrl,
      );
      identity.heygenConnection =
        await this.heygenService.resolveOrganizationConnection(
          context.organizationId,
          identity.voiceRef?.connection?.kind,
        );
    }
    if (identity.heygenVoiceId) {
      if (
        identity.voiceRef?.connection &&
        identity.voiceRef.connection.organizationId !== context.organizationId
      )
        throw new HttpException(
          'This voice belongs to another organization.',
          HttpStatus.BAD_REQUEST,
        );
      if (
        identity.voiceRef?.ownership === 'private' &&
        identity.heygenConnection.binding.kind !== 'byok'
      )
        throw new HttpException(
          'Choose the personal connection for this private voice.',
          HttpStatus.BAD_REQUEST,
        );
      await this.heygenService.validateVoiceSelection(
        identity.heygenVoiceId,
        identity.heygenConnection,
        identity.voiceRef?.ownership,
      );
    }
  }

  private async resolveAudioSource(
    params: AvatarVideoGenerationParams,
    context: AvatarVideoGenerationContext,
    resolvedIdentity: ResolvedIdentity,
    funding: AvatarGenerationFunding,
  ): Promise<ResolvedAudioSource> {
    if (resolvedIdentity.audioUrl) {
      return {
        audioDuration: 0,
        audioUrl: resolvedIdentity.audioUrl,
      };
    }

    if (params.audioUrl) {
      return {
        audioDuration: 0,
        audioUrl: params.audioUrl,
      };
    }

    if (resolvedIdentity.elevenlabsVoiceId) {
      if (params.text.trim().length === 0) {
        throw new HttpException(
          {
            detail: 'Text is required when using a voice',
            title: 'Validation failed',
          },
          HttpStatus.BAD_REQUEST,
        );
      }

      const audioResult = await this.elevenlabsService.generateAndUploadAudio(
        resolvedIdentity.elevenlabsVoiceId,
        params.text,
        randomUUID(),
        context.organizationId,
        context.userId,
        funding.elevenLabsApiKey,
      );

      return {
        audioDuration: audioResult.duration,
        audioUrl: audioResult.audioUrl,
        wordTimings: audioResult.wordTimings,
      };
    }

    if (resolvedIdentity.heygenVoiceId) {
      if (params.text.trim().length === 0) {
        throw new HttpException(
          {
            detail: 'Text is required when using a voice',
            title: 'Validation failed',
          },
          HttpStatus.BAD_REQUEST,
        );
      }

      return {
        audioDuration: 0,
        heygenVoiceId: resolvedIdentity.heygenVoiceId,
      };
    }

    throw new HttpException(
      {
        detail:
          'A voice or audio source is required. Provide audioUrl, clonedVoiceId, elevenlabsVoiceId, heygenVoiceId, or configure saved identity defaults.',
        title: 'Validation failed',
      },
      HttpStatus.BAD_REQUEST,
    );
  }

  private async resolveVoiceDocument(
    voiceDoc: ResolvableVoiceDocument,
    text: string,
    organizationId: string,
  ): Promise<ResolvedIdentity> {
    if (
      voiceDoc.voiceProvider === VoiceProvider.ELEVENLABS &&
      voiceDoc.externalVoiceId
    ) {
      return { elevenlabsVoiceId: voiceDoc.externalVoiceId };
    }

    if (
      voiceDoc.voiceProvider === VoiceProvider.HEYGEN &&
      voiceDoc.externalVoiceId
    ) {
      return { heygenVoiceId: voiceDoc.externalVoiceId };
    }

    if (
      voiceDoc.voiceProvider === VoiceProvider.GENFEED_AI &&
      voiceDoc.sampleAudioUrl
    ) {
      const runtimeResult =
        await this.managedInferenceRuntimeService.generateManagedVoiceForOrg({
          organizationId,
          referenceAudio: voiceDoc.sampleAudioUrl,
          text,
        });

      if (!runtimeResult?.jobId) {
        throw new HttpException(
          {
            detail: 'Failed to generate audio from saved cloned voice',
            title: 'Avatar video generation failed',
          },
          HttpStatus.BAD_REQUEST,
        );
      }

      const pollResult =
        await this.managedInferenceRuntimeService.pollManagedJobForOrg(
          organizationId,
          'voices',
          runtimeResult.jobId,
        );

      if (!pollResult?.audioUrl || typeof pollResult.audioUrl !== 'string') {
        throw new HttpException(
          {
            detail: 'Voice generation completed without an audio URL',
            title: 'Avatar video generation failed',
          },
          HttpStatus.BAD_REQUEST,
        );
      }

      return { audioUrl: pollResult.audioUrl };
    }

    return {};
  }

  private resolveVoiceLookup(
    voiceDoc: ResolvableVoiceDocument,
  ): ResolvedIdentity {
    if (
      voiceDoc.voiceProvider === VoiceProvider.ELEVENLABS &&
      voiceDoc.externalVoiceId
    ) {
      return { elevenlabsVoiceId: voiceDoc.externalVoiceId };
    }

    if (
      voiceDoc.voiceProvider === VoiceProvider.HEYGEN &&
      voiceDoc.externalVoiceId
    ) {
      return { heygenVoiceId: voiceDoc.externalVoiceId };
    }

    if (isMaterializableSavedVoice(voiceDoc)) {
      return { savedVoice: voiceDoc };
    }

    return {};
  }

  private async materializeSavedVoice(
    identity: ResolvedIdentity,
    text: string,
    organizationId: string,
  ): Promise<ResolvedIdentity> {
    if (!identity.savedVoice) return identity;
    const { savedVoice, ...resolved } = identity;
    if (!isMaterializableSavedVoice(savedVoice)) {
      return resolved;
    }
    const materialized = await this.resolveVoiceDocument(
      savedVoice,
      text,
      organizationId,
    );
    return { ...resolved, ...materialized };
  }

  private hasUsableVoiceSource(identity: ResolvedIdentity): boolean {
    return Boolean(
      identity.audioUrl ||
        identity.audioIngredientId ||
        identity.elevenlabsVoiceId ||
        identity.heygenVoiceId ||
        isMaterializableSavedVoice(identity.savedVoice),
    );
  }

  private assertUsableVoiceSource(
    params: AvatarVideoGenerationParams,
    identity: ResolvedIdentity,
  ): void {
    if (this.hasUsableVoiceSource(identity)) {
      return;
    }
    if (params.clonedVoiceId) {
      throw this.invalidSavedVoiceException();
    }
    throw new HttpException(
      {
        detail:
          'A voice or audio source is required. Provide audioUrl, clonedVoiceId, elevenlabsVoiceId, heygenVoiceId, or configure saved identity defaults.',
        title: 'Validation failed',
      },
      HttpStatus.BAD_REQUEST,
    );
  }

  private invalidSavedVoiceException(): HttpException {
    return new HttpException(
      {
        detail: 'The selected voice must be a usable saved brand voice.',
        title: 'Validation failed',
      },
      HttpStatus.BAD_REQUEST,
    );
  }

  private async recordGenerationFailure(
    ingredientId: string,
    context: AvatarVideoGenerationContext,
    error: unknown,
  ): Promise<void> {
    await this.failedGenerationService.handleFailedVideoGeneration(
      this.videosService,
      ingredientId,
      context.organizationId,
      WebSocketPaths.video(ingredientId),
      context.userId,
      getUserRoomName(context.userId),
      {
        brandId: context.brandId,
        organizationId: context.organizationId,
        userId: context.userId,
        key: ActivityKey.VIDEO_FAILED,
        source: ActivitySource.AVATAR_GENERATION,
        // The processing activity's payload shape; the handler parses it.
        value: JSON.stringify({
          error: error instanceof Error ? error.message : 'Generation failed',
          ingredientId,
        }),
      },
    );
  }

  private async findVoiceById(
    voiceId: string,
    organizationId: string,
  ): Promise<VoiceDocument | null> {
    return (await this.voicesService.findOne({
      id: voiceId,
      isDeleted: false,
      organizationId: organizationId,
    })) as VoiceDocument | null;
  }

  private async findBrandForContext(
    context: AvatarVideoGenerationContext,
  ): Promise<BrandDocument> {
    const brand = context.brandId
      ? await this.brandsService.findOne(
          {
            id: context.brandId,
            organizationId: context.organizationId,
          },
          'none',
        )
      : await this.brandsService.findOne(
          {
            organizationId: context.organizationId,
          },
          'none',
        );

    if (!brand) {
      throw new HttpException(
        {
          detail: `No active brand found for organization ${context.organizationId}`,
          title: 'Validation failed',
        },
        HttpStatus.BAD_REQUEST,
      );
    }

    return brand;
  }
}
