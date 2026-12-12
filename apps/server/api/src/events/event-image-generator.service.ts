import { ReplicateService } from '@api/services/integrations/replicate/services/replicate.service';
import { MODEL_KEYS } from '@genfeedai/contracts/constants';
import { LoggerService } from '@libs/logger/logger.service';
import { downloadBounded } from '@libs/security/bounded-download';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

/**
 * What one generated photo costs us, in cents: the reviewed Replicate rate for
 * `google/nano-banana-3` at 2K, $0.0504 (packages/pricing reviewed rate sheet),
 * rounded to the nearest cent.
 */
export const EVENT_IMAGE_COST_CENTS = 5;

const POLL_INTERVAL_MS = 2_000;
const POLL_DEADLINE_MS = 5 * 60_000;
const DOWNLOAD_MAX_BYTES = 25 * 1024 * 1024;

/** The image models an event look may name, by their model key. */
const EVENT_IMAGE_MODELS: readonly string[] = [
  MODEL_KEYS.REPLICATE_GOOGLE_NANO_BANANA_3,
  MODEL_KEYS.REPLICATE_GOOGLE_NANO_BANANA_PRO,
];

export interface EventImageRequest {
  model: string;
  negativePrompt?: string;
  prompt: string;
  /** Prediction to resume instead of starting a new one, after a restart. */
  resumePredictionId?: string | null;
  sourceUrl?: string;
  portrait?: boolean;
  /** Called once the provider accepted the job, so a restart can resume it. */
  onSubmitted: (predictionId: string) => Promise<void>;
}

export interface EventImageResult {
  data: Buffer;
  extension: 'jpg';
}

interface ReplicatePredictionState {
  error?: unknown;
  id?: string;
  output?: unknown;
  status?: string;
}

function readOutputUrl(output: unknown): string | null {
  if (typeof output === 'string') {
    return output;
  }
  if (Array.isArray(output)) {
    const first = output.find((item) => typeof item === 'string');
    return typeof first === 'string' ? first : null;
  }
  return null;
}

/**
 * Edits the buyer's photo into a look with the platform's Replicate key. It
 * runs under no organization: an event order is paid for at checkout, so no
 * credits are held or charged anywhere.
 */
@Traced()
@Injectable()
export class EventImageGeneratorService {
  constructor(
    private readonly replicateService: ReplicateService,
    private readonly loggerService: LoggerService,
  ) {}

  async generate(request: EventImageRequest): Promise<EventImageResult> {
    const predictionId =
      request.resumePredictionId ?? (await this.submit(request));
    const data = await this.download(predictionId, false);
    return { data, extension: 'jpg' };
  }

  async animate(
    request: Pick<
      EventImageRequest,
      'prompt' | 'resumePredictionId' | 'onSubmitted'
    > & { sourceUrl: string; seconds: number },
  ): Promise<Buffer> {
    let id = request.resumePredictionId;
    if (!id) {
      id = await this.replicateService.runModel(
        MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V4_FLASH,
        {
          duration: request.seconds,
          prompt: request.prompt,
          start_image: request.sourceUrl,
        },
        undefined,
        undefined,
        undefined,
        false,
      );
      await request.onSubmitted(id);
    }
    return this.download(id, true);
  }

  private async download(predictionId: string, video: boolean) {
    const outputUrl = await this.waitForOutput(predictionId, video);
    const { data } = await downloadBounded(outputUrl, {
      createError: (reason) =>
        new Error(
          reason === 'failed'
            ? 'Generated media download failed'
            : 'Generated media is too large',
        ),
      deadlineMs: video ? 180_000 : 60_000,
      destination: { allowedSchemes: ['https:'] },
      maxBytes: video ? 150 * 1024 * 1024 : DOWNLOAD_MAX_BYTES,
      timeoutError: new Error('Generated media download timed out'),
    });
    return data;
  }

  private async submit(request: EventImageRequest): Promise<string> {
    const identifier = EVENT_IMAGE_MODELS.includes(request.model)
      ? request.model
      : undefined;
    if (!identifier) {
      throw new Error(`Event look model "${request.model}" is not supported`);
    }

    // Nano Banana takes no negative prompt field, so the exclusions ride in
    // the prompt.
    const prompt = request.negativePrompt
      ? `${request.prompt}\n\nAvoid: ${request.negativePrompt}.`
      : request.prompt;

    const predictionId = await this.replicateService.runModel(
      identifier,
      {
        aspect_ratio: request.portrait ? '9:16' : 'match_input_image',
        ...(request.sourceUrl ? { image_input: [request.sourceUrl] } : {}),
        output_format: 'jpg',
        prompt,
        // 2K keeps a phone-sized photo sharp for stories and prints.
        resolution: '2K',
      },
      undefined,
      undefined,
      undefined,
      false,
    );
    await request.onSubmitted(predictionId);
    return predictionId;
  }

  private async waitForOutput(
    predictionId: string,
    video: boolean,
  ): Promise<string> {
    const deadline = Date.now() + (video ? 25 * 60_000 : POLL_DEADLINE_MS);
    while (Date.now() < deadline) {
      const prediction = (await this.replicateService.getPrediction(
        predictionId,
      )) as ReplicatePredictionState;

      if (prediction.status === 'succeeded') {
        const url = readOutputUrl(prediction.output);
        if (!url) {
          throw new Error('Replicate returned no media');
        }
        return url;
      }
      if (prediction.status === 'failed' || prediction.status === 'canceled') {
        this.loggerService.warn('Event media prediction did not succeed', {
          predictionId,
          status: prediction.status,
        });
        throw new Error(
          typeof prediction.error === 'string' && prediction.error
            ? prediction.error
            : `Media generation ${prediction.status}`,
        );
      }
      await new Promise((resolve) => setTimeout(resolve, POLL_INTERVAL_MS));
    }
    throw new Error('Media generation timed out');
  }
}
