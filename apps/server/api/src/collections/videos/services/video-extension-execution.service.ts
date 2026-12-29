import type { AuthenticatedUser } from '@api/auth/interfaces/authenticated-user.interface';
import { BrandAccessService } from '@api/authorization/brand-access/brand-access.service';
import { PersonasService } from '@api/collections/personas/services/personas.service';
import type { VideoExtendDto } from '@api/collections/videos/dto/video-extend.dto';
import {
  bindMuseVideoReferences,
  MUSE_VIDEO_2_TEXT_ENDPOINT,
} from '@api/collections/videos/services/muse-video-reference-evidence.util';
import {
  bindSeedanceVideoReferences,
  measuredSeedanceVideoReference,
  seedanceVideoReferenceLimit,
} from '@api/collections/videos/services/seedance-reference-evidence.util';
import {
  PLAYGROUND_FABRICATED_EXTEND_WORKFLOW_ID,
  PLAYGROUND_NATIVE_EXTEND_WORKFLOW_ID,
} from '@api/collections/workflows/services/playground-extend-workflow-definition';
import type { SystemWorkflowRunnerService } from '@api/collections/workflows/system-workflow-runner.service';
import { SYSTEM_WORKFLOW_RUNNER } from '@api/collections/workflows/workflows.tokens';
import { WebhooksService } from '@api/endpoints/webhooks/webhooks.service';
import { brandRestrictionWhere } from '@api/helpers/utils/auth/api-key-brand-restriction.util';
import { FilesClientService } from '@api/services/files-microservice/client/files-client.service';
import { RouterService } from '@api/services/router/router.service';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { SharedService } from '@api/shared/services/shared/shared.service';
import { scopedWhere } from '@api/tenancy/scoped-where';
import {
  IngredientCategory,
  IngredientOrigin,
  IngredientStatus,
  MetadataExtension,
  ModelCategory,
  ModelProvider,
} from '@genfeedai/contracts';
import { hasNativeExtend, MODEL_KEYS } from '@genfeedai/contracts/constants';
import { SystemWorkflowDispatchClass } from '@genfeedai/contracts/queue';
import { ConfigService } from '@libs/config/config.service';
import { platformOrTenantScope } from '@libs/prisma/platform-scope';
import { Traced } from '@libs/tracing/traced';
import {
  BadRequestException,
  Inject,
  Injectable,
  Optional,
} from '@nestjs/common';

const SEEDANCE_2_5_REFERENCE_TO_VIDEO_PATTERN =
  /^bytedance\/seedance-2\.5\/(?:us\/)?reference-to-video$/;

/** Source preparation is internal file work; provider funding belongs only to the queued execution. */
@Traced()
@Injectable()
export class VideoExtensionExecutionService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly brandAccess: BrandAccessService,
    private readonly personas: PersonasService,
    private readonly files: FilesClientService,
    private readonly shared: SharedService,
    private readonly media: WebhooksService,
    private readonly config: ConfigService,
    @Inject(SYSTEM_WORKFLOW_RUNNER)
    private readonly runner: SystemWorkflowRunnerService,
    @Optional()
    private readonly router?: RouterService,
  ) {}

  private async resolveExtendModelKey(
    user: AuthenticatedUser,
    dto: VideoExtendDto,
  ): Promise<string> {
    if (dto.model && !dto.autoSelectModel) return dto.model;
    if (!this.router) {
      throw new BadRequestException(
        'An extension model is required when automatic model routing is unavailable',
      );
    }
    const recommendation = await this.router.selectModel({
      category: ModelCategory.VIDEO,
      duration: dto.duration ?? 8,
      organizationId: user.organizationId,
      prioritize: dto.prioritize ?? 'balanced',
      prompt: dto.prompt,
      task: 'extend',
    });
    return recommendation.selectedModel;
  }

  private async prepareSource(
    user: AuthenticatedUser,
    sourceId: string,
    sourceKey: string,
    dto: VideoExtendDto,
    modelKey: string,
    model: { provider: string; endpoint: string | null },
  ) {
    const sourceUrl =
      await this.files.getPresignedDownloadUrlForObjectKey(sourceKey);
    const before = await this.files.fingerprintMedia(sourceUrl);
    const probe = await this.files.probeMediaFromUrl(sourceUrl, 'video');
    const after = await this.files.fingerprintMedia(sourceUrl);
    if (
      before.assetHash !== after.assetHash ||
      before.sizeBytes !== after.sizeBytes ||
      probe.sizeBytes !== after.sizeBytes ||
      !probe.durationSeconds ||
      probe.durationSeconds <= 0
    )
      throw new BadRequestException(
        'The video source changed or has no readable duration',
      );
    const sourceEvidence = {
      assetId: sourceId,
      sourceKey: sourceKey,
      sourceVersion: after.assetHash,
      sizeBytes: after.sizeBytes,
    };
    const canonicalSourceUrl = `${this.config.ingredientsEndpoint}/videos/${sourceId}`;
    const isMuseFal =
      modelKey === MODEL_KEYS.FAL_META_MUSE_VIDEO_2 ||
      (model.provider === ModelProvider.FAL &&
        model.endpoint === MUSE_VIDEO_2_TEXT_ENDPOINT);
    const native =
      hasNativeExtend(modelKey) ||
      (model.provider === ModelProvider.FAL &&
        SEEDANCE_2_5_REFERENCE_TO_VIDEO_PATTERN.test(model.endpoint ?? ''));
    if (
      native &&
      (!Number.isSafeInteger(dto.duration ?? 8) ||
        (dto.duration ?? 8) < 4 ||
        (dto.duration ?? 8) > 30)
    )
      throw new BadRequestException(
        'Native extension duration must be between 4 and 30 seconds',
      );
    if (
      isMuseFal &&
      (probe.durationSeconds < 3.8 || probe.durationSeconds > 30.2)
    )
      throw new BadRequestException(
        'Muse Video 2 native extension requires a measured source video between 4 and 30 seconds',
      );
    if (
      !isMuseFal &&
      hasNativeExtend(modelKey) &&
      (probe.durationSeconds < 1 || probe.durationSeconds > 30)
    )
      throw new BadRequestException(
        'Seedance native extension requires a measured source video between 1 and 30 seconds',
      );
    if (
      model.provider === ModelProvider.FAL &&
      seedanceVideoReferenceLimit(model.endpoint ?? '')
    ) {
      bindSeedanceVideoReferences(model.endpoint ?? '', user.organizationId, [
        measuredSeedanceVideoReference({
          assetId: sourceId,
          organizationId: user.organizationId,
          sourceKey: sourceKey,
          url: sourceUrl,
          before,
          probe,
          after,
        }),
      ]);
    } else if (isMuseFal) {
      bindMuseVideoReferences(
        model.endpoint ?? MUSE_VIDEO_2_TEXT_ENDPOINT,
        user.organizationId,
        [
          measuredSeedanceVideoReference({
            assetId: sourceId,
            organizationId: user.organizationId,
            sourceKey: sourceKey,
            url: sourceUrl,
            before,
            probe: { ...probe, frameRate: probe.frameRate ?? 24 },
            after,
          }),
        ],
      );
    }
    return {
      sourceUrl,
      durationSeconds: probe.durationSeconds,
      sourceEvidence,
      canonicalSourceUrl,
      native,
    };
  }

  private async prepareLastFrame(
    user: AuthenticatedUser,
    actorUserId: string,
    sourceId: string,
    brandId: string,
    sourceUrl: string,
    durationSeconds: number,
    sourceEvidence: Record<string, string | number>,
  ) {
    const frameUrl: unknown = await this.files.generateThumbnail(
      sourceUrl,
      sourceId,
      Math.max(0, durationSeconds - 0.05),
    );
    if (typeof frameUrl !== 'string' || !frameUrl)
      throw new BadRequestException(
        'The source last frame could not be extracted',
      );
    const { ingredientData } = await this.shared.createMediaDocumentsInternal({
      brandId: brandId,
      organizationId: user.organizationId,
      userId: actorUserId,
      category: IngredientCategory.IMAGE,
      extension: MetadataExtension.JPG,
      origin: IngredientOrigin.GENERATED,
      status: IngredientStatus.PROCESSING,
      parentId: sourceId,
      sourceIds: [sourceId],
      generationSource: 'video-extension:last-frame',
      providerData: {
        sourceEvidence,
        timestampSeconds: Math.max(0, durationSeconds - 0.05),
      },
    });
    const frameIngredientId = ingredientData.id.toString();
    try {
      await this.media.processMediaForIngredient(
        frameIngredientId,
        IngredientCategory.IMAGE,
        frameUrl,
      );
    } catch (error: unknown) {
      await this.prisma.ingredient.updateMany({
        where: {
          id: frameIngredientId,
          organizationId: user.organizationId,
          brandId: brandId,
          parentId: sourceId,
          isDeleted: false,
          status: IngredientStatus.PROCESSING,
        },
        data: { status: IngredientStatus.FAILED },
      });
      throw error;
    }
    const storedFrame = await this.prisma.ingredient.findFirst({
      where: {
        id: frameIngredientId,
        organizationId: user.organizationId,
        brandId: brandId,
        isDeleted: false,
        category: IngredientCategory.IMAGE,
        parentId: sourceId,
        status: {
          in: [IngredientStatus.GENERATED, IngredientStatus.VALIDATED],
        },
      },
      select: { s3Key: true },
    });
    if (!storedFrame?.s3Key)
      throw new BadRequestException(
        'The extracted last frame has not been stored',
      );
    const storedFrameUrl = await this.files.getPresignedDownloadUrlForObjectKey(
      storedFrame.s3Key,
    );
    const frameFingerprint = await this.files.fingerprintMedia(storedFrameUrl);
    const frameEvidence = {
      assetId: frameIngredientId,
      sourceKey: storedFrame.s3Key,
      sourceVersion: frameFingerprint.assetHash,
      sizeBytes: frameFingerprint.sizeBytes,
    };
    const image = `${this.config.ingredientsEndpoint}/images/${frameIngredientId}`;
    return { frameIngredientId, frameEvidence, image };
  }

  /** The caller's own queued execution, or null when it is gone or not theirs. */
  findQueuedExecution(user: AuthenticatedUser, executionId: string) {
    return this.prisma.workflowExecution.findFirst({
      where: {
        id: executionId,
        organizationId: user.organizationId,
        userId: user.userId ?? user.id,
        isDeleted: false,
      },
    });
  }

  async enqueue(
    user: AuthenticatedUser,
    sourceId: string,
    dto: VideoExtendDto,
  ) {
    const actorUserId = user.userId ?? user.id;
    const source = await this.prisma.ingredient.findFirst({
      where: scopedWhere(user.organizationId, {
        id: sourceId,
        ...brandRestrictionWhere(user),
        category: IngredientCategory.VIDEO,
        status: {
          in: [IngredientStatus.GENERATED, IngredientStatus.VALIDATED],
        },
      }),
      select: { brandId: true, s3Key: true },
    });
    if (!source?.s3Key || !source.brandId)
      throw new BadRequestException(
        'A stored completed video and source brand are required to extend',
      );
    await this.brandAccess.assert(
      { ...user, userId: actorUserId },
      source.brandId,
    );
    await this.personas.resolveCharacterReferences({
      brandId: source.brandId,
      ingredientIds: [sourceId],
      organizationId: user.organizationId,
      path: 'video-extend',
    });
    const modelKey = await this.resolveExtendModelKey(user, dto);
    // tenant-scope-ignore: model is a platform-or-tenant registry; platformOrTenantScope restricts reads to global rows or this organization, with isDeleted:false.
    const model = await this.prisma.model.findFirst({
      where: {
        key: modelKey,
        isActive: true,
        isDeleted: false,
        ...platformOrTenantScope(user.organizationId),
      },
    });
    if (!model)
      throw new BadRequestException('The extension model is unavailable');
    const {
      sourceUrl,
      durationSeconds,
      sourceEvidence,
      canonicalSourceUrl,
      native,
    } = await this.prepareSource(
      user,
      sourceId,
      source.s3Key,
      dto,
      modelKey,
      model,
    );
    let frameIngredientId: string | undefined;
    let image: string | undefined;
    let frameEvidence: Record<string, string | number> | undefined;
    if (!native) {
      ({ frameIngredientId, frameEvidence, image } =
        await this.prepareLastFrame(
          user,
          actorUserId,
          sourceId,
          source.brandId,
          sourceUrl,
          durationSeconds,
          sourceEvidence,
        ));
    }
    return this.runner.enqueueWorkflow(
      {
        canonicalId: native
          ? PLAYGROUND_NATIVE_EXTEND_WORKFLOW_ID
          : PLAYGROUND_FABRICATED_EXTEND_WORKFLOW_ID,
        actionType: 'video.extend',
        source: 'VideosExtendController',
        organizationId: user.organizationId,
        userId: actorUserId,
        ...(user.apiKeyId
          ? { apiKeyId: user.apiKeyId, actorScopes: user.scopes ?? [] }
          : {}),
        inputValues: {
          brandId: source.brandId,
          model: modelKey,
          prompt: dto.prompt,
          duration: dto.duration ?? 8,
          parentIngredientId: sourceId,
          sourceEvidence: {
            ...sourceEvidence,
            ...(frameEvidence ? { frame: frameEvidence } : {}),
          },
          ...(native
            ? { videoReference: canonicalSourceUrl, task: 'extension' }
            : {
                image,
                frameIngredientId,
                sourceVideo: { video: canonicalSourceUrl },
                parentId: sourceId,
              }),
        },
        metadata: {
          actionVerb: 'extend',
          dispatchMode: native ? 'native' : 'fabricated',
          sourceVideoId: sourceId,
          ...(frameIngredientId ? { frameIngredientId } : {}),
        },
      },
      { dispatchClass: SystemWorkflowDispatchClass.INTERACTIVE },
    );
  }
}
