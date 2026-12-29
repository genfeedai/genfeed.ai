import { storyboardMaxShots } from '@api/collections/content-runs/services/storyboard-plan-draft';
import {
  buildReferenceImageSystemPrompt,
  buildReferenceVideoSystemPrompt,
  type ReferenceBrandContext,
  referenceRuntimeBudgetSeconds,
} from '@api/collections/content-runs/services/storyboard-reference-plan';
import { BRAND_WORK_SCOPES } from '@api/collections/ingredients/utils/media-sharing.util';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import { scopedWhere } from '@api/index';
import { FilesClientService } from '@api/services/files-microservice/client/files-client.service';
import { LlmDispatcherService } from '@api/services/integrations/llm/llm-dispatcher.service';
import type { OpenRouterMessageContentPart } from '@api/services/integrations/openrouter/dto/openrouter.dto';
import { MediaPerceptionService } from '@api/services/media-perception/media-perception.service';
import { MediaUrlService } from '@api/services/media-urls/media-url.service';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { createConcurrencyLimit } from '@api/shared/utils/create-concurrency-limit.util';
import type { MediaPerceptionFrame } from '@genfeedai/contracts/api-types/contracts/media-perception.contract';
import {
  REFERENCE_ANALYSIS_LIMITS,
  type ReferenceImageAnalysis,
  type ReferenceVideoAnalysis,
  referenceImageAnalysisSchema,
  referenceVideoAnalysisSchema,
} from '@genfeedai/contracts/api-types/contracts/storyboard-reference-analysis.contract';
import { LLM_DEFAULTS } from '@genfeedai/contracts/constants';
import type { IMediaPerception } from '@genfeedai/contracts/interfaces';
import { parseSceneCutSeconds } from '@genfeedai/workflows/video-qa';
import { LoggerService } from '@libs/logger/logger.service';
import { readIngredientMediaUrl } from '@libs/media/media-url.util';
import { Traced } from '@libs/tracing/traced';
import { getErrorMessage } from '@libs/utils/error/get-error-message.util';
import {
  BadRequestException,
  ConflictException,
  HttpException,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';

const RETRYABLE_MESSAGE =
  'The reference could not be analysed. Nothing was changed; try again.';
/**
 * A take can be under a second and a camera move only shows across frames, so
 * the video is read at two frames a second, spread wider once it is too long.
 */
const FRAME_INTERVAL_SECONDS = 0.5;
const MIN_FRAME_COUNT = 8;
const MAX_FRAME_COUNT = 48;
/** Frames the files service extracts at once for one reference. */
const FRAME_CONCURRENCY = 4;
const FRAME_WIDTH_PIXELS = 512;
/** Transcript text sent to the model; the rest adds cost, not signal. */
const MAX_TRANSCRIPT_CHARACTERS = 4_000;
const MAX_OUTPUT_TOKENS = 8_192;
/** Brand kit text the rewrite is written against; enough for products and voice. */
const MAX_BRAND_ABOUT_CHARACTERS = 2_000;

export interface ReferenceAnalysisRequest {
  assetId: string;
  brandId: string;
  organizationId: string;
  /** The plan's runtime, or null while it has none. */
  planBudgetSeconds: number | null;
  /** What the plan's video model renders, in seconds. */
  supportedDurationsSeconds: readonly number[];
}

export type ReferenceAnalysis = (
  | {
      analysis: ReferenceVideoAnalysis;
      kind: 'video';
      /** The reference's own length, or the plan's when that is longer. */
      runtimeBudgetSeconds: number;
    }
  | { analysis: ReferenceImageAnalysis; kind: 'image' }
) & {
  /** The imported reference's label, kept on the plan; null for own media. */
  provenance: string | null;
};

interface ReferenceSource {
  durationSeconds: number | null;
  kind: 'image' | 'video';
  provenance: string | null;
  url: string;
}

interface ReferenceFrame {
  timestampSeconds: number | null;
  url: string;
}

/**
 * Reverses a Library video or image into the shot fields of the Storyboard
 * plan (#10578). It measures the cuts, samples frames across the whole video
 * (#14583), reads the stored on-screen text, transcript and description when
 * the asset has them, asks a vision model for a schema-checked answer and returns it;
 * mapping the answer into plan shots is `storyboard-reference-plan.ts`.
 * Spend is recorded by the dispatcher in the LLM vendor-cost ledger.
 */
@Traced()
@Injectable()
export class StoryboardReferenceAnalysisService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly mediaUrls: MediaUrlService,
    private readonly files: FilesClientService,
    private readonly perception: MediaPerceptionService,
    private readonly llm: LlmDispatcherService,
    private readonly logger: LoggerService,
  ) {}

  async analyse(request: ReferenceAnalysisRequest): Promise<ReferenceAnalysis> {
    const source = await this.resolveSource(request);
    const brand = await this.resolveBrand(request);
    const { provenance } = source;
    try {
      const stored = await this.perception.getForAsset(
        request.organizationId,
        request.assetId,
      );
      const [frames, measuredCutSeconds] = await Promise.all([
        this.collectFrames(request, source),
        this.measureCuts(request, source),
      ]);
      const content = this.buildContent(
        source,
        frames,
        stored,
        measuredCutSeconds,
      );
      const callContext = { brandId: request.brandId };
      const runtimeBudgetSeconds = referenceRuntimeBudgetSeconds(
        request.planBudgetSeconds,
        source.durationSeconds ?? 0,
      );
      if (source.kind === 'image')
        return {
          kind: 'image',
          provenance,
          analysis: await this.llm.completeStructured(
            {
              max_tokens: MAX_OUTPUT_TOKENS,
              messages: [
                {
                  content: buildReferenceImageSystemPrompt({ brand }),
                  role: 'system',
                },
                { content, role: 'user' },
              ],
              model: LLM_DEFAULTS.background,
              schema: referenceImageAnalysisSchema,
              schemaName: 'storyboard_reference_image_analysis',
              temperature: 0,
            },
            request.organizationId,
            callContext,
          ),
        };
      return {
        kind: 'video',
        provenance,
        runtimeBudgetSeconds,
        analysis: await this.llm.completeStructured(
          {
            max_tokens: MAX_OUTPUT_TOKENS,
            messages: [
              {
                content: buildReferenceVideoSystemPrompt({
                  brand,
                  maxShots: storyboardMaxShots(
                    request.supportedDurationsSeconds,
                    runtimeBudgetSeconds,
                  ),
                  runtimeBudgetSeconds,
                }),
                role: 'system',
              },
              { content, role: 'user' },
            ],
            model: LLM_DEFAULTS.background,
            schema: referenceVideoAnalysisSchema,
            schemaName: 'storyboard_reference_video_analysis',
            temperature: 0,
          },
          request.organizationId,
          callContext,
        ),
      };
    } catch (error: unknown) {
      if (error instanceof HttpException) throw error;
      this.logger.error('Storyboard reference analysis failed', error, {
        assetId: request.assetId,
        brandId: request.brandId,
      });
      throw new ServiceUnavailableException(RETRYABLE_MESSAGE);
    }
  }

  /**
   * The brand the reference is rewritten for (#13240): its name, what it
   * sells and its voice. The analysis never runs without it, so a reference's
   * product and words have nothing to fall back to.
   */
  private async resolveBrand(
    request: ReferenceAnalysisRequest,
  ): Promise<ReferenceBrandContext> {
    const brand = await this.prisma.brand.findFirst({
      where: scopedWhere(request.organizationId, { id: request.brandId }),
      select: { description: true, label: true, text: true },
    });
    if (!brand) throw new NotFoundException('Brand', request.brandId);
    return {
      name: brand.label,
      about: [brand.description, brand.text]
        .map((value) => value?.trim())
        .filter(Boolean)
        .join('\n')
        .slice(0, MAX_BRAND_ABOUT_CHARACTERS),
    };
  }

  /** A video or image of this brand's Library, with a length the analysis reads. */
  private async resolveSource(
    request: ReferenceAnalysisRequest,
  ): Promise<ReferenceSource> {
    const asset = await this.prisma.ingredient.findFirst({
      where: scopedWhere(request.organizationId, {
        brandId: request.brandId,
        id: request.assetId,
        category: { in: ['VIDEO' as const, 'IMAGE' as const] },
        scope: { in: BRAND_WORK_SCOPES },
        status: {
          in: ['UPLOADED' as const, 'GENERATED' as const, 'VALIDATED' as const],
        },
      }),
      include: { metadata: { select: { label: true } } },
    });
    if (!asset || asset.sourceActionId?.startsWith('remix-source:'))
      throw new NotFoundException('Storyboard reference', request.assetId);
    const url =
      readIngredientMediaUrl(asset) ??
      (asset.s3Key ? this.mediaUrls.buildUrl(asset.s3Key) : undefined);
    if (!url)
      throw new ConflictException('The reference has no accessible media.');
    // Imported media (an ad, a post) is someone else's; the plan says so.
    const provenance =
      asset.origin === 'IMPORTED'
        ? asset.metadata?.label?.trim() || 'an imported reference'
        : null;
    if (asset.category === 'IMAGE')
      return { kind: 'image', provenance, url, durationSeconds: null };
    const probe = await this.files.probeMediaFromUrl(url, 'video');
    if (
      !probe.durationSeconds ||
      probe.durationSeconds > REFERENCE_ANALYSIS_LIMITS.maxVideoSeconds ||
      !probe.sizeBytes ||
      probe.sizeBytes > REFERENCE_ANALYSIS_LIMITS.maxVideoBytes
    )
      throw new BadRequestException(
        'A reference video must be at most 60 seconds and 100 MiB, with a known duration and size.',
      );
    return {
      kind: 'video',
      provenance,
      url,
      durationSeconds: probe.durationSeconds,
    };
  }

  /**
   * The frames the model looks at. The stored perception frames describe an
   * asset in a handful of pictures, too few to see every take, so a video is
   * always sampled here.
   */
  private async collectFrames(
    request: ReferenceAnalysisRequest,
    source: ReferenceSource,
  ): Promise<ReferenceFrame[]> {
    if (source.kind === 'image')
      return [{ timestampSeconds: null, url: source.url }];
    const durationSeconds = source.durationSeconds ?? 0;
    const frameCount = Math.min(
      MAX_FRAME_COUNT,
      Math.max(
        MIN_FRAME_COUNT,
        Math.ceil(durationSeconds / FRAME_INTERVAL_SECONDS),
      ),
    );
    const limit = createConcurrencyLimit(FRAME_CONCURRENCY);
    return Promise.all(
      Array.from({ length: frameCount }, (_, index) =>
        limit(async () => {
          const timestampSeconds =
            Math.round(((durationSeconds * (index + 0.5)) / frameCount) * 100) /
            100;
          const thumbnail = await this.files.generateThumbnail(
            source.url,
            `reverse-${request.assetId}-${index}`,
            timestampSeconds,
            FRAME_WIDTH_PIXELS,
          );
          const url = (thumbnail as { thumbnailUrl?: unknown })?.thumbnailUrl;
          if (typeof url !== 'string' || url.length === 0)
            throw new ConflictException('A reference frame could not be read.');
          return { timestampSeconds, url };
        }),
      ),
    );
  }

  /**
   * Where the picture cuts, measured on every frame. It misses dissolves and
   * other gradual changes, which the sampled frames show. The analysis still
   * works from the frames alone when the measurement fails.
   */
  private async measureCuts(
    request: ReferenceAnalysisRequest,
    source: ReferenceSource,
  ): Promise<number[]> {
    if (source.kind === 'image') return [];
    try {
      const { detectLog } = await this.files.inspectVideoQa({
        blackDurationSeconds: 0.5,
        freezeDurationSeconds: 2,
        isContactSheetEnabled: false,
        videoUrl: source.url,
      });
      return parseSceneCutSeconds(detectLog, source.durationSeconds);
    } catch (error: unknown) {
      this.logger.warn('Storyboard reference cuts could not be measured', {
        assetId: request.assetId,
        error: getErrorMessage(error),
      });
      return [];
    }
  }

  private buildContent(
    source: ReferenceSource,
    frames: readonly ReferenceFrame[],
    stored: IMediaPerception | null,
    measuredCutSeconds: readonly number[],
  ): OpenRouterMessageContentPart[] {
    const storedFrames: readonly MediaPerceptionFrame[] = stored?.frames ?? [];
    const times = new Map(
      storedFrames.map((frame) => [frame.index, frame.timestampSeconds]),
    );
    const context = {
      durationSeconds: source.durationSeconds,
      kind: source.kind,
      ...(source.kind === 'video' ? { measuredCutSeconds } : {}),
      onScreenText: (stored?.ocrStatus === 'ready' ? stored.ocr : [])
        .filter((entry) => entry.text.length > 0)
        .map((entry) => ({
          atSeconds: times.get(entry.frameIndex) ?? null,
          text: entry.text,
        })),
      summary: stored?.description?.summary ?? null,
      transcript:
        stored?.transcriptStatus === 'ready' && stored.transcript
          ? stored.transcript.text.slice(0, MAX_TRANSCRIPT_CHARACTERS)
          : null,
    };
    const content: OpenRouterMessageContentPart[] = [
      { text: JSON.stringify(context), type: 'text' },
    ];
    for (const frame of frames)
      content.push(
        {
          text:
            frame.timestampSeconds === null
              ? 'The reference image.'
              : `Frame sampled at ${frame.timestampSeconds.toFixed(2)} seconds.`,
          type: 'text',
        },
        { image_url: { url: frame.url }, type: 'image_url' },
      );
    return content;
  }
}
