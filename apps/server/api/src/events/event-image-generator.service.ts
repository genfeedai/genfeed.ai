import { ReplicateService } from '@api/services/integrations/replicate/services/replicate.service';
import { MODEL_KEYS } from '@genfeedai/contracts/constants';
import { LoggerService } from '@libs/logger/logger.service';
import { downloadBounded } from '@libs/security/bounded-download';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

/**
 * What one generated photo costs us, in cents: the reviewed Replicate rate for
 * `google/nano-banana-pro` at 1K and 2K (packages/pricing reviewed rate sheet).
 */
export const EVENT_IMAGE_COST_CENTS = 15;

const POLL_INTERVAL_MS = 2_000;
const POLL_DEADLINE_MS = 5 * 60_000;
const DOWNLOAD_MAX_BYTES = 25 * 1024 * 1024;

/** The image models an event look may name, and how each is called. */
const EVENT_IMAGE_MODELS: Record<string, string> = {
  'nano-banana-pro': MODEL_KEYS.REPLICATE_GOOGLE_NANO_BANANA_PRO,
};

export interface EventImageRequest {
  model: string;
  negativePrompt?: string;
  prompt: string;
  /** Prediction to resume instead of starting a new one, after a restart. */
  resumePredictionId?: string | null;
  sourceUrl: string;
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
    const outputUrl = await this.waitForOutput(predictionId);
    const { data } = await downloadBounded(outputUrl, {
      createError: (reason) =>
        new Error(
          reason === 'failed'
            ? 'Generated photo download failed'
            : 'Generated photo is too large',
        ),
      deadlineMs: 60_000,
      destination: { allowedSchemes: ['https:'] },
      maxBytes: DOWNLOAD_MAX_BYTES,
      timeoutError: new Error('Generated photo download timed out'),
    });
    return { data, extension: 'jpg' };
  }

  private async submit(request: EventImageRequest): Promise<string> {
    const identifier = Object.hasOwn(EVENT_IMAGE_MODELS, request.model)
      ? EVENT_IMAGE_MODELS[request.model]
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
        aspect_ratio: 'match_input_image',
        image_input: [request.sourceUrl],
        output_format: 'jpg',
        prompt,
        resolution: '2K',
        safety_filter_level: 'block_only_high',
      },
      undefined,
      undefined,
      undefined,
      false,
    );
    await request.onSubmitted(predictionId);
    return predictionId;
  }

  private async waitForOutput(predictionId: string): Promise<string> {
    const deadline = Date.now() + POLL_DEADLINE_MS;
    while (Date.now() < deadline) {
      const prediction = (await this.replicateService.getPrediction(
        predictionId,
      )) as ReplicatePredictionState;

      if (prediction.status === 'succeeded') {
        const url = readOutputUrl(prediction.output);
        if (!url) {
          throw new Error('Replicate returned no image');
        }
        return url;
      }
      if (prediction.status === 'failed' || prediction.status === 'canceled') {
        this.loggerService.warn('Event image prediction did not succeed', {
          predictionId,
          status: prediction.status,
        });
        throw new Error(
          typeof prediction.error === 'string' && prediction.error
            ? prediction.error
            : `Image generation ${prediction.status}`,
        );
      }
      await new Promise((resolve) => setTimeout(resolve, POLL_INTERVAL_MS));
    }
    throw new Error('Image generation timed out');
  }
}
