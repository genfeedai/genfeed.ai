import { assertPlatformAvailable } from '@api/action-origin/youtube-app-only.policy';
import { replacePostIngredientLinks } from '@api/collections/posts/services/post-ingredient-links.util';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import {
  type BrandRestrictedCaller,
  brandRestrictionWhere,
} from '@api/helpers/utils/auth/api-key-brand-restriction.util';
import {
  channelVideoActionId,
  readChannelVideoConversion,
  readChannelVideoPlatform,
} from '@api/services/channel-video/channel-video.constants';
import type {
  IChannelVideoRequest,
  IConvertChannelVideoRequest,
  IPreparePostMediaInput,
  IPublishApprovalMediaPreparer,
  IStartChannelVideoConversion,
} from '@api/services/channel-video/channel-video.types';
import { planChannelVideoConversion } from '@api/services/channel-video/channel-video-conversion.plan';
import { FileQueueService } from '@api/services/files-microservice/queue/file-queue.service';
import { readBlockingDiagnostics } from '@api/services/media-readiness/media-readiness.evaluator';
import { MediaReadinessService } from '@api/services/media-readiness/media-readiness.service';
import { SharedService } from '@api/shared/services/shared/shared.service';
import { scopedWhere } from '@api/tenancy/scoped-where';
import {
  CredentialPlatform,
  INGREDIENT_UNUSABLE_STATUSES,
  IngredientCategory,
  IngredientOrigin,
  IngredientRelationKind,
  IngredientStatus,
  MetadataExtension,
  TransformationCategory,
} from '@genfeedai/contracts';
import type {
  ChannelVideoSetting,
  ChannelVideoStatus,
  MediaReadinessDiagnostic,
} from '@genfeedai/contracts/api-types/contracts';
import { getPlatformMediaSpec } from '@genfeedai/contracts/constants';
import { CHANNEL_VIDEO_GENERATION_SOURCE } from '@genfeedai/contracts/constants/channel-video.constant';
import type { IChannelVideoTarget } from '@genfeedai/contracts/interfaces';
import type { Prisma } from '@genfeedai/prisma';
import { LoggerService } from '@libs/logger/logger.service';
import { PrismaService } from '@libs/prisma/prisma.service';
import { Traced } from '@libs/tracing/traced';
import { getErrorMessage } from '@libs/utils/error/get-error-message.util';
import { BadRequestException, Injectable } from '@nestjs/common';

const VIDEO_SELECT = {
  brandId: true,
  category: true,
  generationError: true,
  generationSource: true,
  id: true,
  metadata: { select: { label: true } },
  parentId: true,
  s3Key: true,
  sourceActionId: true,
  status: true,
} satisfies Prisma.IngredientSelect;

type VideoRow = Prisma.IngredientGetPayload<{ select: typeof VIDEO_SELECT }>;

type ConversionCheck = {
  diagnostics: MediaReadinessDiagnostic[];
  target: IChannelVideoTarget | null;
};

const COPY_LOCK_TIMEOUT_MS = 15_000;
const DISPATCH_FAILURE_REASON = 'The conversion could not be started.';

function isVideo(row: Pick<VideoRow, 'category'>): boolean {
  return row.category === IngredientCategory.VIDEO;
}

/**
 * The copies of a video that fit one channel's limits (#13626).
 *
 * A copy is an ingredient of its own, derived from the original. The original
 * and every other channel's post keep the file they had.
 */
@Traced()
@Injectable()
export class ChannelVideoService implements IPublishApprovalMediaPreparer {
  constructor(
    private readonly prisma: PrismaService,
    private readonly mediaReadinessService: MediaReadinessService,
    private readonly sharedService: SharedService,
    private readonly fileQueueService: FileQueueService,
    private readonly loggerService: LoggerService,
  ) {}

  async getSetting(
    organizationId: string,
    credentialId: string,
    caller?: BrandRestrictedCaller,
  ): Promise<ChannelVideoSetting> {
    const credential = await this.requireCredential(
      organizationId,
      credentialId,
      caller,
    );
    return {
      isAutoConvertEnabled: credential.isAutoConvertEnabled,
      isAvailable: this.isAvailable(credential.platform),
    };
  }

  async updateSetting(
    organizationId: string,
    credentialId: string,
    isAutoConvertEnabled: boolean,
    caller?: BrandRestrictedCaller,
  ): Promise<ChannelVideoSetting> {
    const credential = await this.requireCredential(
      organizationId,
      credentialId,
      caller,
    );
    const isAvailable = this.isAvailable(credential.platform);
    if (isAutoConvertEnabled && !isAvailable) {
      throw new BadRequestException(
        'Videos cannot be converted for this channel yet.',
      );
    }
    await this.prisma.credential.updateMany({
      data: { isVideoAutoConvertEnabled: isAutoConvertEnabled },
      where: scopedWhere(organizationId, {
        id: credentialId,
        ...brandRestrictionWhere(caller),
      }),
    });
    return { isAutoConvertEnabled, isAvailable };
  }

  async getStatus(request: IChannelVideoRequest): Promise<ChannelVideoStatus> {
    const { organizationId } = request;
    const credential = await this.requireCredential(
      organizationId,
      request.credentialId,
      request,
    );
    const source = await this.requireSource(
      organizationId,
      request.assetId,
      credential.platform,
      request,
    );
    const { diagnostics, target } = await this.check(
      organizationId,
      source.id,
      credential.platform,
    );
    const copy = await this.findLatestCopy(
      organizationId,
      source.id,
      credential.platform,
    );
    const conversion = copy && readChannelVideoConversion(copy);
    return {
      assetId: source.id,
      conversion:
        copy && conversion ? { copyId: copy.id, ...conversion } : null,
      diagnostics,
      isAutoConvertEnabled: credential.isAutoConvertEnabled,
      isAvailable: this.isAvailable(credential.platform),
      isConvertible: target !== null,
    };
  }

  /** Makes the copy a person asked for, or returns the one that exists. */
  async convert(
    request: IConvertChannelVideoRequest,
  ): Promise<ChannelVideoStatus> {
    const { organizationId } = request;
    const credential = await this.requireCredential(
      organizationId,
      request.credentialId,
      request,
    );
    const source = await this.requireSource(
      organizationId,
      request.assetId,
      credential.platform,
      request,
    );
    const copyId = await this.findOrStartCopy({
      brandId: source.brandId ?? credential.brandId,
      organizationId,
      platform: credential.platform,
      sourceId: source.id,
      userId: request.userId,
    });
    if (!copyId) {
      throw new BadRequestException(
        'This video cannot be converted for this channel.',
      );
    }
    return this.getStatus(request);
  }

  /**
   * Whether scheduling this video on the account swaps in a converted copy, by
   * the same rule `preparePostMedia` applies. Starts nothing.
   */
  async usesConvertedCopy(request: IChannelVideoRequest): Promise<boolean> {
    const { organizationId } = request;
    const credential = await this.requireCredential(
      organizationId,
      request.credentialId,
      request,
    );
    const { platform } = credential;
    const row = await this.findVideo(organizationId, request.assetId);
    if (!row || !isVideo(row) || !this.isAvailable(platform)) {
      return false;
    }
    const sourceId = this.readSourceId(row, platform);
    if (await this.findUsableCopy(organizationId, sourceId, platform)) {
      return true;
    }
    return (
      credential.isAutoConvertEnabled &&
      (await this.check(organizationId, sourceId, platform)).target !== null
    );
  }

  /**
   * Points a post at the converted copies of its off-spec videos. A copy
   * someone already made is used; a new one is made only when the account
   * converts automatically. Anything else keeps the original, which the media
   * gate then reports.
   */
  async preparePostMedia(input: IPreparePostMediaInput): Promise<boolean> {
    const { organizationId, platform } = input;
    if (!this.isAvailable(platform) || input.assetIds.length === 0) {
      return false;
    }
    const rows = await this.prisma.ingredient.findMany({
      select: VIDEO_SELECT,
      where: scopedWhere(organizationId, { id: { in: [...input.assetIds] } }),
    });
    const videos = new Map(
      rows.filter(isVideo).map((row) => [row.id, row] as const),
    );
    if (videos.size === 0) {
      return false;
    }

    const credential = await this.requireCredential(
      organizationId,
      input.credentialId,
    );
    const nextIds: string[] = [];
    for (const assetId of input.assetIds) {
      const row = videos.get(assetId);
      nextIds.push(
        row
          ? await this.resolvePostVideo(
              row,
              input,
              credential.isAutoConvertEnabled,
            )
          : assetId,
      );
    }
    if (nextIds.every((id, index) => id === input.assetIds[index])) {
      return false;
    }

    await (input.transaction ?? this.prisma).post.update({
      data: { ingredientLinks: replacePostIngredientLinks(nextIds) },
      where: scopedWhere(organizationId, { id: input.postId }),
    });
    return true;
  }

  private async resolvePostVideo(
    row: VideoRow,
    input: IPreparePostMediaInput,
    isAutoConvertEnabled: boolean,
  ): Promise<string> {
    const sourceId = this.readSourceId(row, input.platform);
    const isUsableCopy =
      sourceId !== row.id &&
      readChannelVideoConversion(row)?.state !== 'failed';
    if (isUsableCopy) {
      return row.id;
    }
    const copy = await this.findUsableCopy(
      input.organizationId,
      sourceId,
      input.platform,
    );
    if (copy) {
      return copy.id;
    }
    if (!isAutoConvertEnabled) {
      return sourceId;
    }
    const copyId = await this.findOrStartCopy({
      brandId: row.brandId ?? input.brandId,
      organizationId: input.organizationId,
      platform: input.platform,
      sourceId,
      userId: input.actorUserId,
    });
    return copyId ?? sourceId;
  }

  /** @returns the copy's id, or null when the video needs none or cannot have one. */
  private async findOrStartCopy(
    request: IStartChannelVideoConversion,
  ): Promise<string | null> {
    const { brandId, organizationId, platform, sourceId, userId } = request;
    const existing = await this.findUsableCopy(
      organizationId,
      sourceId,
      platform,
    );
    if (existing) {
      return existing.id;
    }
    // Measuring the video can take a while, so it happens before the lock.
    const { target } = await this.check(organizationId, sourceId, platform);
    const source = await this.findVideo(organizationId, sourceId);
    if (!target || !source?.s3Key || !brandId) {
      return null;
    }

    const created: { id: string | null } = { id: null };
    try {
      const reusedId = await this.withCopyLock(request, async () => {
        const copy = await this.findUsableCopy(
          organizationId,
          sourceId,
          platform,
        );
        if (copy) {
          return copy.id;
        }
        created.id = await this.createCopy(request, brandId, source);
        // An approval pins the file's location and type, so both are final
        // before the copy is attached to a post, not filled in when the encode
        // ends.
        await this.prisma.ingredient.updateMany({
          data: {
            mimeType: 'video/mp4',
            s3Key: `ingredients/videos/${created.id}`,
          },
          where: scopedWhere(organizationId, { id: created.id }),
        });
        return null;
      });
      if (reusedId || !created.id) {
        return reusedId;
      }
      await this.fileQueueService.processVideo({
        id: created.id,
        ingredientId: created.id,
        organizationId,
        params: { channelVideoTarget: target, s3Key: source.s3Key },
        type: 'convert-for-channel',
        userId,
      });
    } catch (error: unknown) {
      if (!created.id) {
        throw error;
      }
      // Left processing, the copy would be reused and never finish.
      await this.failUnstartedCopy(request, created.id, error);
    }
    return created.id;
  }

  /** One conversion per video and channel, whichever API process is asked. */
  private withCopyLock<T>(
    request: IStartChannelVideoConversion,
    run: () => Promise<T>,
  ): Promise<T> {
    const key = `${request.organizationId}:${channelVideoActionId(request.platform, request.sourceId)}`;
    return this.prisma.$transaction(
      async (tx) => {
        // sql-risk-audit: ignore raw-sql-review -- Takes one parameterised transaction lock and reads no table.
        await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))::text`;
        return run();
      },
      { timeout: COPY_LOCK_TIMEOUT_MS },
    );
  }

  private async createCopy(
    request: IStartChannelVideoConversion,
    brandId: string,
    source: VideoRow,
  ): Promise<string> {
    const { organizationId, platform, sourceId, userId } = request;
    const { ingredientData } =
      await this.sharedService.createMediaDocumentsInternal({
        brandId,
        category: IngredientCategory.VIDEO,
        extension: MetadataExtension.MP4,
        generationSource: CHANNEL_VIDEO_GENERATION_SOURCE,
        label: `${source.metadata?.label || 'Video'} (${platform} copy)`,
        organizationId,
        origin: IngredientOrigin.GENERATED,
        parentId: sourceId,
        relationKind: IngredientRelationKind.DERIVATIVE,
        sourceActionId: channelVideoActionId(platform, sourceId),
        status: IngredientStatus.PROCESSING,
        transformations: [TransformationCategory.EDITED],
        userId,
      });
    return ingredientData.id;
  }

  private async failUnstartedCopy(
    request: IStartChannelVideoConversion,
    copyId: string,
    error: unknown,
  ): Promise<void> {
    this.loggerService.error('Channel video conversion not started', error, {
      copyId,
      platform: request.platform,
      reason: getErrorMessage(error),
    });
    await this.prisma.ingredient.updateMany({
      data: {
        generationError: DISPATCH_FAILURE_REASON,
        status: IngredientStatus.FAILED,
      },
      where: scopedWhere(request.organizationId, {
        id: copyId,
        status: IngredientStatus.PROCESSING,
      }),
    });
  }

  private async check(
    organizationId: string,
    assetId: string,
    platform: CredentialPlatform,
  ): Promise<ConversionCheck> {
    const { probes, report } = await this.mediaReadinessService.measure({
      assetIds: [assetId],
      organizationId,
      platforms: [platform],
    });
    const diagnostics = readBlockingDiagnostics(report);
    return {
      diagnostics,
      target: planChannelVideoConversion({
        blockers: diagnostics,
        probe: probes.get(assetId) ?? null,
        spec: getPlatformMediaSpec(platform, 'video'),
      }),
    };
  }

  private isAvailable(platform: CredentialPlatform): boolean {
    return (
      getPlatformMediaSpec(platform, 'video')?.isConversionEnabled === true
    );
  }

  /** The original behind a copy made for `platform`; any other video is its own. */
  private readSourceId(row: VideoRow, platform: CredentialPlatform): string {
    return row.parentId && readChannelVideoPlatform(row) === platform
      ? row.parentId
      : row.id;
  }

  private findVideo(
    organizationId: string,
    id: string,
    caller?: BrandRestrictedCaller,
  ): Promise<VideoRow | null> {
    return this.prisma.ingredient.findFirst({
      select: VIDEO_SELECT,
      where: scopedWhere(organizationId, {
        id,
        ...brandRestrictionWhere(caller),
      }),
    });
  }

  private findUsableCopy(
    organizationId: string,
    sourceId: string,
    platform: CredentialPlatform,
  ): Promise<VideoRow | null> {
    return this.findLatestCopy(organizationId, sourceId, platform, {
      status: { notIn: [...INGREDIENT_UNUSABLE_STATUSES] },
    });
  }

  private findLatestCopy(
    organizationId: string,
    sourceId: string,
    platform: CredentialPlatform,
    match: Prisma.IngredientWhereInput = {},
  ): Promise<VideoRow | null> {
    return this.prisma.ingredient.findFirst({
      orderBy: { createdAt: 'desc' },
      select: VIDEO_SELECT,
      where: scopedWhere(organizationId, {
        ...match,
        generationSource: CHANNEL_VIDEO_GENERATION_SOURCE,
        parentId: sourceId,
        sourceActionId: channelVideoActionId(platform, sourceId),
        storageExpiredAt: null,
      }),
    });
  }

  private async requireSource(
    organizationId: string,
    assetId: string,
    platform: CredentialPlatform,
    caller: BrandRestrictedCaller,
  ): Promise<VideoRow> {
    const row = await this.findVideo(organizationId, assetId, caller);
    const sourceId = row && this.readSourceId(row, platform);
    const source =
      row && sourceId !== row.id
        ? await this.findVideo(organizationId, sourceId ?? '', caller)
        : row;
    if (!source || !isVideo(source)) {
      throw new NotFoundException('Video', assetId);
    }
    return source;
  }

  private async requireCredential(
    organizationId: string,
    credentialId: string,
    caller?: BrandRestrictedCaller,
  ): Promise<{
    brandId: string | null;
    isAutoConvertEnabled: boolean;
    platform: CredentialPlatform;
  }> {
    const credential = await this.prisma.credential.findFirst({
      select: {
        brandId: true,
        isVideoAutoConvertEnabled: true,
        platform: true,
      },
      where: scopedWhere(organizationId, {
        id: credentialId,
        ...brandRestrictionWhere(caller),
      }),
    });
    const platform = Object.values(CredentialPlatform).find(
      (value) => value === credential?.platform.toLowerCase(),
    );
    if (!credential || !platform) {
      throw new NotFoundException('Credential', credentialId);
    }
    assertPlatformAvailable(platform);
    return {
      brandId: credential.brandId,
      isAutoConvertEnabled: credential.isVideoAutoConvertEnabled,
      platform,
    };
  }
}
