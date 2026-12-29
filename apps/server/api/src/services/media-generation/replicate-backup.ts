import { waitForReplicatePrediction } from '@api/collections/images/services/providers/replicate-prediction-waiter.util';
import { FalOutOfCreditError } from '@api/services/integrations/fal/errors/fal-out-of-credit.error';
import type { ReplicateService } from '@api/services/integrations/replicate/services/replicate.service';
import {
  FAL_FLUX_LORA_ENDPOINT,
  FAL_MINIMAX_LIVE_ENDPOINT,
  MODEL_KEYS,
  REPLICATE_BACKUP_MODELS,
} from '@genfeedai/contracts/constants';
import type { LoggerService } from '@libs/logger/logger.service';
import { traced } from '@libs/tracing/traced';

const IMAGE_WAIT_MS = 3 * 60_000;
const VIDEO_WAIT_MS = 20 * 60_000;

/** The shapes Replicate lists for FLUX.1 dev, with or without a LoRA. */
const FLUX_RATIOS = [
  '1:1',
  '16:9',
  '21:9',
  '3:2',
  '2:3',
  '4:5',
  '5:4',
  '3:4',
  '4:3',
  '9:16',
  '9:21',
];
const RATIO_TOLERANCE = 0.02;

interface FalRequest {
  endpoint: string;
  input: Record<string, unknown>;
}

interface ReplicateBackupRequest {
  input: Record<string, unknown>;
  model: string;
  waitMs: number;
}

function fluxRatio(size: unknown): string | undefined {
  if (typeof size !== 'object' || size === null) return undefined;
  const { height, width } = size as { height?: unknown; width?: unknown };
  if (typeof height !== 'number' || typeof width !== 'number') return undefined;
  const wanted = width / height;
  return FLUX_RATIOS.find((name) => {
    const [across, down] = name.split(':').map(Number);
    return Math.abs(across / down - wanted) / wanted <= RATIO_TOLERANCE;
  });
}

/**
 * Only a link to a weights file means the same on both. Replicate reads a bare
 * `owner/name` as one of its own models, fal reads it as Hugging Face.
 */
function isWeightsLink(path: unknown): path is string {
  if (typeof path !== 'string' || !URL.canParse(path)) return false;
  const { pathname, protocol } = new URL(path);
  return protocol === 'https:' && pathname.endsWith('.safetensors');
}

/**
 * The same model at Replicate, for the work fal refuses when our account there
 * has no credit. Null when Replicate cannot make the same output.
 */
export function replicateBackupRequest({
  endpoint,
  input,
}: FalRequest): ReplicateBackupRequest | null {
  if (endpoint === FAL_MINIMAX_LIVE_ENDPOINT)
    return {
      input: { first_frame_image: input.image_url, prompt: input.prompt },
      model: REPLICATE_BACKUP_MODELS[FAL_MINIMAX_LIVE_ENDPOINT],
      waitMs: VIDEO_WAIT_MS,
    };
  if (
    endpoint !== MODEL_KEYS.FAL_FLUX_DEV &&
    endpoint !== FAL_FLUX_LORA_ENDPOINT
  )
    return null;

  const aspect_ratio = fluxRatio(input.image_size);
  if (!aspect_ratio) return null;
  const picture = {
    aspect_ratio,
    // The faster mode changes the picture and strengthens a LoRA by half.
    go_fast: false,
    output_format: 'png',
    prompt: input.prompt,
  };
  const loras = Array.isArray(input.loras) ? input.loras : [];
  if (loras.length === 0)
    return {
      input: picture,
      model: REPLICATE_BACKUP_MODELS[MODEL_KEYS.FAL_FLUX_DEV],
      waitMs: IMAGE_WAIT_MS,
    };
  const [lora] = loras as { path?: unknown; scale?: unknown }[];
  if (loras.length > 1 || !isWeightsLink(lora.path)) return null;
  return {
    input: { ...picture, lora_scale: lora.scale, lora_weights: lora.path },
    model: REPLICATE_BACKUP_MODELS[FAL_FLUX_LORA_ENDPOINT],
    waitMs: IMAGE_WAIT_MS,
  };
}

/**
 * Runs a request on our fal account, or the same model at Replicate when fal
 * refuses because the account has no credit. A refused request started no work,
 * so the output is never paid for twice.
 */
export const runFalWithReplicateBackup = traced(
  'runFalWithReplicateBackup',
  async (
    {
      logger,
      replicate,
    }: {
      logger: Pick<LoggerService, 'warn'>;
      replicate: ReplicateService;
    },
    request: FalRequest,
    run: (
      endpoint: string,
      input: Record<string, unknown>,
    ) => Promise<{ url: string }>,
  ): Promise<string> => {
    try {
      return (await run(request.endpoint, request.input)).url;
    } catch (error: unknown) {
      if (!(error instanceof FalOutOfCreditError) || !error.providerBalance)
        throw error;
      const backup = replicateBackupRequest(request);
      if (!backup) throw error;
      logger.warn('fal has no credit, the job goes to Replicate', {
        endpoint: request.endpoint,
        model: backup.model,
      });
      const predictionId = await replicate.runModel(
        backup.model,
        backup.input,
        undefined,
        undefined,
        undefined,
        false,
      );
      const [url] = await waitForReplicatePrediction(replicate, {
        predictionId,
        timeoutMs: backup.waitMs,
      });
      if (!url) throw new Error('Replicate returned no output.');
      return url;
    }
  },
);
