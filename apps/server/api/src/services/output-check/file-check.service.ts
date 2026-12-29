import { NotFoundException } from '@api/exceptions/not-found.exception';
import { FilesClientService } from '@api/services/files-microservice/client/files-client.service';
import type { VideoQaInspectionParams } from '@api/services/files-microservice/client/video-qa-inspection.types';
import { buildGenerationJudgeVerdict } from '@api/services/generation-judge/generation-judge-verdict.util';
import { MediaVendorCostLedgerService } from '@api/services/media-vendor-cost/media-vendor-cost-ledger.service';
import {
  buildClipVerdict,
  buildFinishedVideoVerdict,
  buildImageVerdict,
  buildVoiceVerdict,
  hasAudibleSound,
  shotOverlapSeconds,
  withSpokenWords,
} from '@api/services/output-check/file-check.util';
import {
  isCostAccepted,
  notStarted,
} from '@api/services/output-check/output-check-paid-part.util';
import { readVideoMergeSettings } from '@api/services/video-stitch/video-stitch.util';
import { WhisperService } from '@api/services/whisper/whisper.service';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { scopedWhere } from '@api/tenancy/scoped-where';
import { IngredientCategory } from '@genfeedai/contracts';
import { srtToText } from '@genfeedai/contracts/constants/ad-dialogue-diff';
import { TRANSCRIPTION_MODEL_KEY } from '@genfeedai/contracts/constants/system-model-pins.constant';
import type {
  GenerationHarnessReceipt,
  IVideoMergeSettings,
  OutputFileCheckReport,
  OutputFileVerdict,
  RequestedFile,
} from '@genfeedai/contracts/interfaces';
import type { VideoQaReport } from '@genfeedai/contracts/types';
import {
  buildVideoQaReport,
  DEFAULT_VIDEO_QA_BLACK_DURATION_SECONDS,
  DEFAULT_VIDEO_QA_FREEZE_DURATION_SECONDS,
  DEFAULT_VIDEO_QA_LOUDNESS_TARGET_LUFS,
  DEFAULT_VIDEO_QA_LOUDNESS_TOLERANCE_LUFS,
} from '@genfeedai/workflows/video-qa';
import { LoggerService } from '@libs/logger/logger.service';
import { readIngredientMediaUrl } from '@libs/media/media-url.util';
import { Traced } from '@libs/tracing/traced';
import {
  BadRequestException,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';

const KINDS = {
  [IngredientCategory.AVATAR]: 'clip',
  [IngredientCategory.IMAGE]: 'image',
  [IngredientCategory.VIDEO]: 'clip',
  [IngredientCategory.VOICE]: 'voice',
} as const;
type CheckedCategory = keyof typeof KINDS;

/**
 * The provider bills machine time and reports no price per call. One run is
 * listed at about $0.02 to $0.04, and the time hardly grows with the audio.
 */
const TRANSCRIPTION_EXPECTED_MICROS = 40_000;
const TRANSCRIPTION_MAXIMUM_MICROS = 100_000;
const TRANSCRIPTION_MAXIMUM_SECONDS = 30 * 60;
const PAID_PART =
  'The speech is transcribed and compared with its script. The provider reports no price per run, so this is an estimate.';

export interface FileCheckInput {
  acceptedCostUsd?: number;
  /** The clips of a joined video, in the order they were joined. */
  clipIds?: string[];
  ingredientId: string;
  organizationId: string;
  requested?: RequestedFile;
  /** What is said in a voice or a clip; the receipt is read when this is absent. */
  script?: string;
}

interface SpokenFile {
  brandId: string | null;
  id: string;
  organizationId: string;
  s3Key: string | null;
  url: string;
}

function readReceipt(value: unknown): Partial<GenerationHarnessReceipt> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Partial<GenerationHarnessReceipt>)
    : {};
}

/**
 * Checks one finished file because a person asked for it; nothing else may call
 * this. Looking at the file is free. Only comparing speech with its script
 * costs money, and that runs when the caller accepted its maximum cost. The
 * result is returned and stored nowhere, so the file and its owner see nothing.
 */
@Traced()
@Injectable()
export class FileCheckService {
  private readonly context = { service: FileCheckService.name };

  constructor(
    private readonly prisma: PrismaService,
    private readonly files: FilesClientService,
    private readonly whisper: WhisperService,
    private readonly costLedger: MediaVendorCostLedgerService,
    private readonly logger: LoggerService,
  ) {}

  async check(input: FileCheckInput): Promise<OutputFileCheckReport> {
    const { ingredientId, organizationId, requested } = input;
    const row = await this.prisma.ingredient.findFirst({
      where: scopedWhere(organizationId, {
        category: { in: Object.keys(KINDS) as CheckedCategory[] },
        id: ingredientId,
      }),
    });
    const url = readIngredientMediaUrl(row);
    if (!row || !url)
      throw new NotFoundException('Finished file', ingredientId);
    const kind = KINDS[row.category as CheckedCategory];
    if (kind === 'image') {
      const { inspection, report } = await this.inspect({
        isStill: true,
        videoUrl: url,
      });
      return {
        ...buildImageVerdict(inspection.detectLog, report, requested),
        kind,
        paid: null,
      };
    }
    const receipt = readReceipt(row.generationHarness);
    const file: SpokenFile = {
      brandId: row.brandId,
      id: row.id,
      organizationId,
      s3Key: row.s3Key,
      url,
    };
    if (kind === 'voice') {
      const { inspection, report } = await this.inspect({
        isAudio: true,
        videoUrl: url,
      });
      const spoken = await this.compareWords(
        buildVoiceVerdict(report, inspection.decodeOk),
        report,
        file,
        input.script ?? receipt.enhancedPrompt,
        input.acceptedCostUsd,
      );
      return { ...spoken, kind };
    }

    const settings = readVideoMergeSettings(row.mergeSettings);
    const shots = await this.plannedShots(
      organizationId,
      input.clipIds,
      settings,
    );
    const endFrameUrl = await this.endFrameUrl(
      organizationId,
      receipt.requestedEndFrameId,
    );
    const { inspection, report } = await this.inspect({
      ...(endFrameUrl ? { endFrameUrl } : {}),
      isBorderCheckEnabled: true,
      ...(shots ? { shots } : {}),
      videoUrl: url,
    });
    const clip = buildClipVerdict(
      buildGenerationJudgeVerdict(
        {
          ...inspection,
          isEndFrameRequired: Boolean(receipt.requestedEndFrameId),
        },
        report,
        new Date().toISOString(),
      ).checks,
      report,
      requested,
    );
    const isJoined = Boolean(shots) || Object.keys(settings).length > 0;
    const verdict = isJoined
      ? buildFinishedVideoVerdict(clip, report, {
          isMusicAdded: Boolean(settings.music),
          isMuted: settings.isMuteVideoAudio === true,
          shots: inspection.shots,
        })
      : clip;
    const spoken = await this.compareWords(
      verdict,
      report,
      file,
      input.script ?? receipt.adDialogue?.script,
      input.acceptedCostUsd,
    );
    return { ...spoken, kind: isJoined ? 'finished_video' : kind };
  }

  /** Adds the paid part, or nothing when there is no speech or no script to compare. */
  private async compareWords(
    verdict: OutputFileVerdict,
    report: VideoQaReport,
    file: SpokenFile,
    script: string | undefined,
    acceptedCostUsd: number | undefined,
  ): Promise<Omit<OutputFileCheckReport, 'kind'>> {
    const seconds = report.durationSeconds ?? 0;
    if (
      !script?.trim() ||
      !hasAudibleSound(report) ||
      seconds > TRANSCRIPTION_MAXIMUM_SECONDS
    )
      return { ...verdict, paid: null };

    const quote = notStarted(
      PAID_PART,
      TRANSCRIPTION_EXPECTED_MICROS,
      TRANSCRIPTION_MAXIMUM_MICROS,
    );
    if (!isCostAccepted(quote, acceptedCostUsd))
      return {
        ...withSpokenWords(verdict, { script, transcript: null }),
        paid: quote,
      };
    const transcript = await this.transcribe(file, seconds);
    return {
      ...withSpokenWords(verdict, { script, transcript }),
      paid: { ...quote, state: transcript === null ? 'unavailable' : 'done' },
    };
  }

  private async inspect(
    params: Pick<
      VideoQaInspectionParams,
      | 'endFrameUrl'
      | 'isAudio'
      | 'isBorderCheckEnabled'
      | 'isStill'
      | 'shots'
      | 'videoUrl'
    >,
  ) {
    try {
      const inspection = await this.files.inspectVideoQa({
        blackDurationSeconds: DEFAULT_VIDEO_QA_BLACK_DURATION_SECONDS,
        freezeDurationSeconds: DEFAULT_VIDEO_QA_FREEZE_DURATION_SECONDS,
        isContactSheetEnabled: false,
        ...params,
      });
      return {
        inspection,
        report: buildVideoQaReport({
          contract: {
            loudnessTargetLufs: DEFAULT_VIDEO_QA_LOUDNESS_TARGET_LUFS,
            loudnessToleranceLufs: DEFAULT_VIDEO_QA_LOUDNESS_TOLERANCE_LUFS,
          },
          inspection,
        }),
      };
    } catch (error: unknown) {
      this.logger.warn('A file could not be inspected', {
        ...this.context,
        error,
      });
      throw new ServiceUnavailableException(
        'The file could not be inspected. Nothing was spent.',
      );
    }
  }

  private async endFrameUrl(
    organizationId: string,
    endFrameId: string | undefined,
  ): Promise<string | undefined> {
    if (!endFrameId) return undefined;
    const frame = await this.prisma.ingredient.findFirst({
      where: scopedWhere(organizationId, {
        category: IngredientCategory.IMAGE,
        id: endFrameId,
      }),
    });
    return readIngredientMediaUrl(frame);
  }

  private async plannedShots(
    organizationId: string,
    clipIds: string[] | undefined,
    settings: IVideoMergeSettings,
  ): Promise<{ transitionSeconds: number; urls: string[] } | undefined> {
    if (!clipIds?.length) return undefined;
    const transitionSeconds = shotOverlapSeconds(settings);
    if (transitionSeconds === null)
      throw new BadRequestException(
        'This video was cut to the beat or eased, so its clips have no fixed place. Leave clipIds out.',
      );
    const clips = await this.prisma.ingredient.findMany({
      where: scopedWhere(organizationId, { id: { in: [...new Set(clipIds)] } }),
    });
    const urlById = new Map(
      clips.map((clip) => [clip.id, readIngredientMediaUrl(clip)]),
    );
    const urls = clipIds.flatMap((id) => urlById.get(id) ?? []);
    if (urls.length !== clipIds.length)
      throw new NotFoundException(
        'Clip',
        clipIds.find((id) => !urlById.get(id)),
      );
    return { transitionSeconds, urls };
  }

  private async transcribe(
    { brandId, id, organizationId, s3Key, url }: SpokenFile,
    seconds: number,
  ): Promise<string | null> {
    let srt: string;
    try {
      srt = await this.whisper.generateCaptions(
        id,
        { metadata: { result: url }, s3Key },
        organizationId,
      );
    } catch (error: unknown) {
      this.logger.warn('Speech could not be compared with its script', {
        ...this.context,
        error,
        ingredientId: id,
        organizationId,
      });
      return null;
    }
    try {
      await this.costLedger.record({
        brandId,
        category: 'speech-check-transcription',
        costEvidence: 'unknown',
        ingredientId: id,
        isByok: false,
        model: TRANSCRIPTION_MODEL_KEY,
        organizationId,
        pricingType: 'per-second',
        provider: 'replicate',
        units: seconds,
        vendorCostMicros: 0,
      });
    } catch (error: unknown) {
      this.logger.warn('The cost of a speech check was not recorded', {
        ...this.context,
        error,
        ingredientId: id,
        organizationId,
      });
    }
    return srtToText(srt);
  }
}
