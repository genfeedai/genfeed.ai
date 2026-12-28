import type { AdMultiplierVoicedSound } from '@api/collections/content-runs/services/ad-multiplier-state';
import {
  SOURCE_VIDEO_CATEGORIES,
  sourceVideoStorageType,
} from '@api/collections/videos/utils/source-video-category.util';
import { VoiceChangeService } from '@api/collections/voices/services/voice-change.service';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import { scopedWhere } from '@api/index';
import { ByokService } from '@api/services/byok/byok.service';
import { FilesClientService } from '@api/services/files-microservice/client/files-client.service';
import { ReplicateService } from '@api/services/integrations/replicate/services/replicate.service';
import { AuthorizedMediaUrlService } from '@api/services/media-urls/authorized-media-url.service';
import { resolveAssetProcessingUrl } from '@api/services/media-urls/processing-media-url.util';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { ByokProvider, FileInputType } from '@genfeedai/contracts';
import type { UploadSource } from '@genfeedai/contracts/interfaces';
import { ConfigService } from '@libs/config/config.service';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

const SOUND_STORAGE_TYPE = 'musics';

/** Gives an edited version the original's sound, or the same in a new voice. */
@Traced()
@Injectable()
export class AdMultiplierSoundService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly files: FilesClientService,
    private readonly authorizedMediaUrls: AuthorizedMediaUrlService,
    private readonly config: ConfigService,
    private readonly replicate: ReplicateService,
    private readonly byok: ByokService,
    private readonly voiceChange: VoiceChangeService,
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
    const { url } = await this.locate(organizationId, brandId, sourceVideoId);
    await this.overlay(organizationId, brandId, editedVideoId, {
      audioUrl: url,
      mixMode: 'replace',
    });
  }

  /**
   * Splits the original into speech and the rest, and says the speech again in
   * the new voice. Both parts are stored, so a later failure never pays the
   * voice supplier twice.
   */
  async makeVoiced(
    organizationId: string,
    brandId: string,
    input: { sourceVideoId: string; versionId: string; voiceId: string },
  ): Promise<AdMultiplierVoicedSound> {
    const { versionId } = input;
    const [voice, source, replicateKey] = await Promise.all([
      this.voiceChange.resolve(organizationId, brandId, input.voiceId),
      this.locate(organizationId, brandId, input.sourceVideoId),
      this.byok.resolveApiKey(organizationId, ByokProvider.REPLICATE),
    ]);
    const { backgroundUrl, dialogueUrl } =
      await this.replicate.separateDialogue(source.url, replicateKey?.apiKey);
    const backgroundKey = await this.store(`${versionId}-background`, {
      type: FileInputType.URL,
      url: backgroundUrl,
    });
    const speech = await this.voiceChange.change(organizationId, voice, {
      idempotencyKey: versionId,
      url: dialogueUrl,
    });
    return {
      backgroundKey,
      speechKey: await this.store(`${versionId}-speech`, speech),
    };
  }

  /** Puts the new voice on the edit, then the original's background under it. */
  async applyVoiced(
    organizationId: string,
    brandId: string,
    editedVideoId: string,
    sound: AdMultiplierVoicedSound,
  ): Promise<void> {
    const [speechUrl, backgroundUrl] = await Promise.all(
      [sound.speechKey, sound.backgroundKey].map((key) =>
        this.soundUrl(organizationId, key),
      ),
    );
    await this.overlay(organizationId, brandId, editedVideoId, {
      audioUrl: speechUrl,
      mixMode: 'replace',
    });
    await this.overlay(organizationId, brandId, editedVideoId, {
      audioUrl: backgroundUrl,
      mixMode: 'mix',
    });
  }

  private async overlay(
    organizationId: string,
    brandId: string,
    editedVideoId: string,
    sound: { audioUrl: string; mixMode: 'mix' | 'replace' },
  ): Promise<void> {
    const edited = await this.locate(organizationId, brandId, editedVideoId);
    const result = await this.files.audioOverlay({
      ...sound,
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

  private async store(name: string, source: UploadSource): Promise<string> {
    const { s3Key } = await this.files.uploadToS3(
      name,
      SOUND_STORAGE_TYPE,
      source,
    );
    if (typeof s3Key !== 'string' || !s3Key)
      throw new Error('The sound of this version could not be stored.');
    return s3Key;
  }

  private soundUrl(organizationId: string, objectKey: string): Promise<string> {
    const name = objectKey.split('/').at(-1) ?? objectKey;
    return resolveAssetProcessingUrl(
      {
        authorizedMediaUrls: this.authorizedMediaUrls,
        configService: this.config,
        filesClientService: this.files,
      },
      organizationId,
      {
        id: name,
        objectKey,
        storageKey: name,
        storageType: SOUND_STORAGE_TYPE,
      },
    );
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
