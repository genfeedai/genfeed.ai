import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { CreateVideoDto } from '@api/collections/videos/dto/create-video.dto';
import { CrunVideoGenerationService } from '@api/collections/videos/services/crun-video-generation.service';
import { billsMinimaxH3ReferenceSeconds } from '@api/collections/videos/services/minimax-h3-reference.util';
import {
  assertPreparedSeedanceReferenceUrls,
  assertSeedanceReferenceBinding,
  bindSeedanceVideoReferences,
  seedanceVideoReferenceLimit,
} from '@api/collections/videos/services/seedance-reference-evidence.util';
import type {
  ResolvedVideoGenerationRequest,
  VideoGenerationContext,
} from '@api/collections/videos/services/video-generation.types';
import { VideoGenerationCompletionService } from '@api/collections/videos/services/video-generation-completion.service';
import { VideoGenerationCreditsService } from '@api/collections/videos/services/video-generation-credits.service';
import {
  VideoGenerationAlreadyClaimedError,
  VideoGenerationDispatchClaimService,
} from '@api/collections/videos/services/video-generation-dispatch-claim.service';
import { VideoGenerationExecutionService } from '@api/collections/videos/services/video-generation-execution.service';
import { VideoGenerationPreparationService } from '@api/collections/videos/services/video-generation-preparation.service';
import { VideosService } from '@api/collections/videos/services/videos.service';
import type {
  GenerationPlaceholderCreatedCallback,
  GenerationPlaceholderScope,
} from '@api/common/interfaces/generation-placeholder-lifecycle.interface';
import type { RequestWithContext as Request } from '@api/common/middleware/request-context.middleware';
import { PersistedVideoGenerationException } from '@api/helpers/exceptions/persisted-video-generation/persisted-video-generation.exception';
import type { GenerationCreditReservationRequest } from '@api/helpers/utils/credits/generation-credit-reservation.util';
import { serializeSingle } from '@api/helpers/utils/response/response.util';
import { getProviderVideoInputLimits } from '@api/services/generation-brief/provider-video-input-limits';
import { GenerationKindAccessService } from '@api/shared/services/generation-kind-access/generation-kind-access.service';
import { PopulatePatterns } from '@api/shared/utils/populate/populate.util';
import { IngredientCategory, IngredientStatus } from '@genfeedai/contracts';
import type { GenerationBriefReference } from '@genfeedai/contracts/api-types/contracts/generation-brief.contract';
import { hasSourceVideoEdit } from '@genfeedai/contracts/constants';
import type { JsonApiSingleResponse } from '@genfeedai/contracts/interfaces';
import { VideoSerializer } from '@genfeedai/serializers';
import { Traced } from '@libs/tracing/traced';
import { BadRequestException, Injectable } from '@nestjs/common';

const VIDEO_POPULATE = [
  PopulatePatterns.promptFull,
  PopulatePatterns.metadataFull,
  PopulatePatterns.userMinimal,
  PopulatePatterns.brandMinimal,
];

/**
 * Coordinates the stable video-generation stages. Validation/model resolution,
 * deferred credits, persistence/provider execution, and completion each remain
 * independently testable behind a bounded service.
 */
@Traced()
@Injectable()
export class VideoGenerationService {
  constructor(
    private readonly generationKinds: GenerationKindAccessService,
    private readonly completionService: VideoGenerationCompletionService,
    private readonly creditsService: VideoGenerationCreditsService,
    private readonly executionService: VideoGenerationExecutionService,
    private readonly preparationService: VideoGenerationPreparationService,
    private readonly videosService: VideosService,
    private readonly crun: CrunVideoGenerationService,
    private readonly dispatchClaims: VideoGenerationDispatchClaimService,
  ) {}

  private assertSourceVideoModel(createVideoDto: CreateVideoDto): void {
    if (
      createVideoDto.sourceVideoId &&
      !createVideoDto.autoSelectModel &&
      (!createVideoDto.model ||
        !hasSourceVideoEdit(createVideoDto.model) ||
        !getProviderVideoInputLimits(createVideoDto.model))
    )
      throw new BadRequestException(
        'Source-video editing requires a supported edit model (Kling 4.0, Kling 4.0 Flash, or Muse Video 2), or autoSelectModel.',
      );
  }

  private assertPreparedDispatchReferences(
    context: Pick<
      VideoGenerationContext,
      'modelEndpoint' | 'nativeVideoReferences' | 'preparedFalDispatch'
    >,
  ): void {
    if (
      seedanceVideoReferenceLimit(context.modelEndpoint ?? '') &&
      context.preparedFalDispatch?.input.video_urls !== undefined
    )
      assertPreparedSeedanceReferenceUrls(
        context.nativeVideoReferences ?? [],
        context.preparedFalDispatch.input.video_urls,
      );
  }

  async generateVideo(
    user: User,
    createVideoDto: CreateVideoDto,
    request: Request,
    onPlaceholderCreated?: GenerationPlaceholderCreatedCallback,
    placeholderScope?: GenerationPlaceholderScope,
    onCreditsPrepared?: () => Promise<void>,
    runReferences?: readonly GenerationBriefReference[],
  ): Promise<JsonApiSingleResponse> {
    this.assertSourceVideoModel(createVideoDto);
    if (createVideoDto.model?.startsWith('crun/')) {
      if (createVideoDto.adPreset)
        throw new BadRequestException({
          code: 'UNSUPPORTED_MODEL',
          message:
            'The model has no reviewed ad preset audio-reference capability.',
        });
      if (
        onPlaceholderCreated ||
        placeholderScope ||
        onCreditsPrepared ||
        runReferences
      )
        throw new BadRequestException({ code: 'CRUN_INVALID_INPUT' });
      await this.generationKinds.assertGenerationKindAllowed(
        user.organizationId,
        'video',
      );
      return this.crun.generate(user, createVideoDto, request);
    }
    const resolved = await this.preparationService.resolve(
      user,
      createVideoDto,
      request,
    );
    const replay = await this.replaySourceAction(
      { ...resolved, createVideoDto },
      request,
      onCreditsPrepared,
    );
    if (replay) return replay;
    await this.generationKinds.assertGenerationKindAllowed(
      user.organizationId,
      'video',
    );
    const context = await this.preparationService.prepare(
      resolved,
      placeholderScope,
      runReferences,
    );
    try {
      try {
        if (!(await this.dispatchClaims.claim(context))) {
          const { creditsConfig }: GenerationCreditReservationRequest = request;
          if (creditsConfig) creditsConfig.isPoolReleaseDeferred = true;
          throw new VideoGenerationAlreadyClaimedError();
        }
        await onPlaceholderCreated?.(context.ingredientData.id.toString());
        this.executionService.prepareProviderDispatch(context);
        this.assertPreparedDispatchReferences(context);
        const referenceEvidence = context.nativeVideoReferences?.length
          ? bindSeedanceVideoReferences(
              context.modelEndpoint ?? '',
              resolved.user.organizationId,
              context.nativeVideoReferences,
            )
          : undefined;
        if (context.nativeVideoReferences?.length)
          assertPreparedSeedanceReferenceUrls(
            context.nativeVideoReferences,
            context.preparedFalDispatch?.input.video_urls,
          );
        await this.creditsService.ensureDeferredCredits(
          resolved.createVideoDto,
          resolved.model,
          resolved.user.organizationId,
          request,
          context.preparedFalDispatch?.input ?? context.promptParams,
          referenceEvidence ??
            (billsMinimaxH3ReferenceSeconds(resolved.model) ||
            getProviderVideoInputLimits(resolved.model)
              ? { inputDuration: context.referenceVideoSeconds ?? 0 }
              : undefined),
        );
        await onCreditsPrepared?.();
        if (referenceEvidence || context.nativeVideoReferences?.length) {
          if (!referenceEvidence)
            throw new BadRequestException({
              code: 'SEEDANCE_REFERENCE_EVIDENCE_INVALID',
            });
          assertSeedanceReferenceBinding(
            referenceEvidence,
            bindSeedanceVideoReferences(
              context.modelEndpoint ?? '',
              resolved.user.organizationId,
              context.nativeVideoReferences ?? [],
            ),
          );
          assertPreparedSeedanceReferenceUrls(
            context.nativeVideoReferences ?? [],
            context.preparedFalDispatch?.input.video_urls,
          );
          await this.preparationService.assertFreshNativeVideoReferences(
            context,
          );
        }
      } catch (error: unknown) {
        return await this.executionService.failPlaceholderBeforeDispatch(
          context,
          error,
        );
      }
      await this.executionService.execute(context);
      return await this.completionService.complete(context);
    } catch (error: unknown) {
      throw PersistedVideoGenerationException.from(
        error,
        context.pendingIngredientIds,
        context.isFailureConfirmed,
      );
    }
  }
  private async replaySourceAction(
    resolved: ResolvedVideoGenerationRequest,
    request: Request,
    onCreditsPrepared?: () => Promise<void>,
  ): Promise<JsonApiSingleResponse | null> {
    const { createVideoDto, user } = resolved;
    if (createVideoDto.sourceActionId) {
      const replay = await this.dispatchClaims.findReplay(
        user.organizationId,
        createVideoDto.sourceActionId,
      );
      if (replay) {
        const { creditsConfig }: GenerationCreditReservationRequest = request;
        if (creditsConfig) creditsConfig.isPoolReleaseDeferred = true;
        const accepted = await this.videosService.findOne(
          {
            category: IngredientCategory.VIDEO,
            organizationId: user.organizationId,
            id: { in: replay.ingredientIds },
            isDeleted: false,
            status: {
              in: [
                IngredientStatus.PROCESSING,
                IngredientStatus.GENERATED,
                IngredientStatus.VALIDATED,
              ],
            },
          },
          VIDEO_POPULATE,
        );
        if (accepted) {
          if (
            accepted.isDeleted ||
            (accepted.status === IngredientStatus.PROCESSING &&
              !accepted.metadata?.externalId) ||
            (accepted.status !== IngredientStatus.PROCESSING &&
              accepted.status !== IngredientStatus.GENERATED &&
              accepted.status !== IngredientStatus.VALIDATED)
          )
            throw new VideoGenerationAlreadyClaimedError();
          await this.creditsService.ensureDeferredCredits(
            createVideoDto,
            resolved.model,
            resolved.user.organizationId,
            request,
          );
          await onCreditsPrepared?.();
          const { creditsConfig }: GenerationCreditReservationRequest = request;
          if (creditsConfig) creditsConfig.isPoolReleaseDeferred = true;
          return serializeSingle(request, VideoSerializer, accepted);
        }
        throw new VideoGenerationAlreadyClaimedError();
      }
    }
    return null;
  }
}
