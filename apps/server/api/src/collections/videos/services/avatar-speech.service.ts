import {
  readAvatarSpeech,
  withAvatarSpeech,
} from '@api/collections/videos/utils/avatar-speech-data.util';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import {
  type BrandRestrictedCaller,
  brandRestrictionWhere,
} from '@api/helpers/utils/auth/api-key-brand-restriction.util';
import { MediaVendorCostLedgerService } from '@api/services/media-vendor-cost/media-vendor-cost-ledger.service';
import { alignScriptWords } from '@api/services/whisper/speech-words.util';
import { WhisperService } from '@api/services/whisper/whisper.service';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { scopedWhere } from '@api/tenancy/scoped-where';
import {
  INGREDIENT_READY_STATUSES,
  IngredientCategory,
} from '@genfeedai/contracts';
import type { SpeechWord } from '@genfeedai/contracts/interfaces';
import { toPrismaJson } from '@genfeedai/prisma';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { getErrorMessage } from '@libs/utils/error/get-error-message.util';
import { BadRequestException, Injectable } from '@nestjs/common';

/**
 * The words a finished avatar video says and when. ElevenLabs speech carries
 * its own word times from submission; HeyGen voices and uploaded audio do not,
 * so their video is transcribed the first time and the result is kept.
 */
@Traced()
@Injectable()
export class AvatarSpeechService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly whisperService: WhisperService,
    private readonly costLedger: MediaVendorCostLedgerService,
    private readonly logger: LoggerService,
  ) {}

  async getWords(
    caller: BrandRestrictedCaller & { organizationId: string },
    videoId: string,
  ): Promise<SpeechWord[]> {
    const { organizationId } = caller;
    const where = scopedWhere(organizationId, {
      category: IngredientCategory.AVATAR,
      id: videoId,
      ...brandRestrictionWhere(caller),
    });
    const video = await this.prisma.ingredient.findFirst({
      select: {
        brandId: true,
        metadata: { select: { duration: true, result: true } },
        providerData: true,
        s3Key: true,
        status: true,
      },
      where,
    });
    if (!video) throw new NotFoundException('Video', videoId);
    if (!INGREDIENT_READY_STATUSES.some((status) => status === video.status))
      throw new BadRequestException(
        'The avatar video must finish before its words can be timed.',
      );

    const stored = readAvatarSpeech(video.providerData);
    if (stored.words) return stored.words;

    const heard = await this.whisperService.transcribeVideoWords(
      videoId,
      { metadata: video.metadata, s3Key: video.s3Key },
      organizationId,
    );
    await this.recordTranscription(organizationId, videoId, video);
    const words = stored.text ? alignScriptWords(stored.text, heard) : heard;
    await this.prisma.ingredient.update({
      data: {
        providerData: toPrismaJson(
          withAvatarSpeech(
            video.providerData,
            words.map((word) => word.text).join(' '),
            words,
          ),
        ),
      },
      where: { ...where, id: videoId },
    });
    return words;
  }

  /** Replicate reports no price for a run, so the row keeps its length only. */
  private async recordTranscription(
    organizationId: string,
    videoId: string,
    video: {
      brandId: string | null;
      metadata: { duration: number | null } | null;
    },
  ): Promise<void> {
    try {
      await this.costLedger.record({
        brandId: video.brandId,
        category: 'avatar-speech-transcription',
        costEvidence: 'unknown',
        isByok: false,
        model: 'victor-upmeet/whisperx',
        organizationId,
        pricingType: 'per-second',
        provider: 'replicate',
        units: video.metadata?.duration ?? 0,
        vendorCostMicros: 0,
      });
    } catch (error: unknown) {
      this.logger.warn(
        `Avatar speech ledger write failed: ${getErrorMessage(error)}`,
        { videoId },
      );
    }
  }
}
