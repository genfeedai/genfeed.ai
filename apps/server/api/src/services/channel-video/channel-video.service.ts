import { replacePostIngredientLinks } from '@api/collections/posts/services/post-ingredient-links.util';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import {
  CHANNEL_VIDEO_GENERATION_SOURCE,
  channelVideoActionId,
  readChannelVideoConversion,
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
import {
  type ChannelVideoSetting,
  type ChannelVideoStatus,
  type MediaReadinessDiagnostic,
  mediaProbeSchema,
} from '@genfeedai/contracts/api-types/contracts';
import { getPlatformMediaSpec } from '@genfeedai/contracts/constants';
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
  mediaProbe: true,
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
  /** One conversion per video and channel, however many requests ask at once. */
  private readonly inFlight = new Map<string, Promise<string | null>>();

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
  ): Promise<ChannelVideoSetting> {
    const credential = await this.requireCredential(
      organizationId,
      credentialId,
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
  ): Promise<ChannelVideoSetting> {
    const credential = await this.requireCredential(
      organizationId,
      credentialId,
    );
    const isAvailable = this.isAvailable(credential.platform);
    if (isAutoConvertEnabled && !isAvailable) {
      throw new BadRequestException(
        'Videos cannot be converted for this channel yet.',
      );
    }
    await this.prisma.credential.updateMany({
      data: { isVideoAutoConvertEnabled: isAutoConvertEnabled },
      where: scopedWhere(organizationId, { id: credentialId }),
    });
    return { isAutoConvertEnabled, isAvailable };
  }

  async getStatus(request: IChannelVideoRequest): Promise<ChannelVideoStatus> {
    const { organizationId } = request;
    const credential = await this.requireCredential(
      organizationId,
      request.credentialId,
    );
    const source = await this.requireSource(
      organizationId,
      request.assetId,
      credential.platform,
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
    );
    const source = await this.requireSource(
      organizationId,
      request.assetId,
      credential.platform,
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
  private findOrStartCopy(
    request: IStartChannelVideoConversion,
  ): Promise<string | null> {
    const key = `${request.organizationId}:${channelVideoActionId(request.platform, request.sourceId)}`;
    const running = this.inFlight.get(key);
    if (running !== undefined) {
      return running;
    }
    const started = this.startCopy(request).finally(() => {
      this.inFlight.delete(key);
    });
    this.inFlight.set(key, started);
    return started;
  }

  private async startCopy(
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
    const { target } = await this.check(organizationId, sourceId, platform);
    const source = await this.findVideo(organizationId, sourceId);
    if (!target || !source?.s3Key || !brandId) {
      return null;
    }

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
    const copyId = ingredientData.id;
    // An approval pins the file's location and type, so both are final before
    // the copy is attached to a post, not filled in when the encode ends.
    await this.prisma.ingredient.updateMany({
      data: {
        mimeType: 'video/mp4',
        s3Key: `ingredients/videos/${copyId}`,
      },
      where: scopedWhere(organizationId, { id: copyId }),
    });

    try {
      await this.fileQueueService.processVideo({
        id: copyId,
        ingredientId: copyId,
        organizationId,
        params: { channelVideoTarget: target, s3Key: source.s3Key },
        type: 'convert-for-channel',
        userId,
      });
    } catch (error: unknown) {
      this.loggerService.error('Channel video conversion not queued', error, {
        copyId,
        platform,
        reason: getErrorMessage(error),
      });
      await this.prisma.ingredient.updateMany({
        data: {
          generationError: DISPATCH_FAILURE_REASON,
          status: IngredientStatus.FAILED,
        },
        where: scopedWhere(organizationId, {
          id: copyId,
          status: IngredientStatus.PROCESSING,
        }),
      });
    }
    return copyId;
  }

  private async check(
    organizationId: string,
    assetId: string,
    platform: CredentialPlatform,
  ): Promise<ConversionCheck> {
    const report = await this.mediaReadinessService.evaluatePublishReadiness({
      assetIds: [assetId],
      organizationId,
      platforms: [platform],
    });
    const diagnostics = readBlockingDiagnostics(report);
    // The evaluation above stored the probe it measured.
    const measured = await this.findVideo(organizationId, assetId);
    const probe = mediaProbeSchema.safeParse(measured?.mediaProbe);
    return {
      diagnostics,
      target: planChannelVideoConversion({
        blockers: diagnostics,
        probe: probe.success ? probe.data : null,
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
    return row.parentId &&
      row.generationSource === CHANNEL_VIDEO_GENERATION_SOURCE &&
      row.sourceActionId === channelVideoActionId(platform, row.parentId)
      ? row.parentId
      : row.id;
  }

  private findVideo(
    organizationId: string,
    id: string,
  ): Promise<VideoRow | null> {
    return this.prisma.ingredient.findFirst({
      select: VIDEO_SELECT,
      where: scopedWhere(organizationId, { id }),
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
  ): Promise<VideoRow> {
    const row = await this.findVideo(organizationId, assetId);
    const sourceId = row && this.readSourceId(row, platform);
    const source =
      row && sourceId !== row.id
        ? await this.findVideo(organizationId, sourceId ?? '')
        : row;
    if (!source || !isVideo(source)) {
      throw new NotFoundException('Video', assetId);
    }
    return source;
  }

  private async requireCredential(
    organizationId: string,
    credentialId: string,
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
      where: scopedWhere(organizationId, { id: credentialId }),
    });
    const platform = Object.values(CredentialPlatform).find(
      (value) => value === credential?.platform.toLowerCase(),
    );
    if (!credential || !platform) {
      throw new NotFoundException('Credential', credentialId);
    }
    return {
      brandId: credential.brandId,
      isAutoConvertEnabled: credential.isVideoAutoConvertEnabled,
      platform,
    };
  }
}
