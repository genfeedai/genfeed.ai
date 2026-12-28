import {
  SOURCE_VIDEO_CATEGORIES,
  sourceVideoStorageType,
} from '@api/collections/videos/utils/source-video-category.util';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import { scopedWhere } from '@api/index';
import { FilesClientService } from '@api/services/files-microservice/client/files-client.service';
import { AuthorizedMediaUrlService } from '@api/services/media-urls/authorized-media-url.service';
import { resolveAssetProcessingUrl } from '@api/services/media-urls/processing-media-url.util';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { ConfigService } from '@libs/config/config.service';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

/** Puts the original's own sound back on an edited version of it. */
@Traced()
@Injectable()
export class AdMultiplierSoundService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly files: FilesClientService,
    private readonly authorizedMediaUrls: AuthorizedMediaUrlService,
    private readonly config: ConfigService,
  ) {}

  /** Reads the file itself: uploads do not always record whether they have sound. */
  async hasSound(
    organizationId: string,
    brandId: string,
    videoId: string,
  ): Promise<boolean> {
    const { url } = await this.locate(organizationId, brandId, videoId);
    return Boolean((await this.files.extractMetadataFromUrl(url)).hasAudio);
  }

  /**
   * Replaces the edit's sound in place, so the version stays one Library
   * asset. Running it twice gives the same file.
   */
  async restore(
    organizationId: string,
    brandId: string,
    sourceVideoId: string,
    editedVideoId: string,
  ): Promise<void> {
    const [source, edited] = await Promise.all([
      this.locate(organizationId, brandId, sourceVideoId),
      this.locate(organizationId, brandId, editedVideoId),
    ]);
    const result = await this.files.audioOverlay({
      audioUrl: source.url,
      mixMode: 'replace',
      outputKey: edited.s3Key.split('/').at(-1),
      videoUrl: edited.url,
    });
    await this.prisma.ingredient.updateMany({
      where: scopedWhere(organizationId, { brandId, id: editedVideoId }),
      data: { s3Key: result.s3Key },
    });
    if (edited.metadataId)
      await this.prisma.metadata.updateMany({
        where: { id: edited.metadataId, isDeleted: false },
        data: { hasAudio: true },
      });
  }

  private async locate(
    organizationId: string,
    brandId: string,
    videoId: string,
  ) {
    const video = await this.prisma.ingredient.findFirst({
      select: { category: true, id: true, metadataId: true, s3Key: true },
      where: scopedWhere(organizationId, {
        brandId,
        id: videoId,
        category: { in: [...SOURCE_VIDEO_CATEGORIES] },
      }),
    });
    if (!video?.s3Key) throw new NotFoundException('Video file', videoId);
    const url = await resolveAssetProcessingUrl(
      {
        authorizedMediaUrls: this.authorizedMediaUrls,
        configService: this.config,
        filesClientService: this.files,
      },
      organizationId,
      {
        id: video.id,
        objectKey: video.s3Key,
        storageKey: video.id,
        storageType: sourceVideoStorageType(video.category),
      },
    );
    return { metadataId: video.metadataId, s3Key: video.s3Key, url };
  }
}
