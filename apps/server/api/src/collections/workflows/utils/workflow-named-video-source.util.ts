import {
  classifyInternalMediaUrl,
  internalMediaHosts,
} from '@api/helpers/utils/reference/internal-media-url.util';
import type { FilesClientService } from '@api/services/files-microservice/client/files-client.service';
import {
  authorizeProviderMediaInput,
  type ProviderMediaAuthorizer,
} from '@api/services/media-urls/provider-media-input.util';
import {
  type ProviderVideoSourceAsset,
  presignNamedProviderVideoSource,
} from '@api/services/media-urls/provider-video-source.util';
import { MODEL_KEYS } from '@genfeedai/contracts/constants';
import { traced } from '@libs/tracing/traced';

const KLING_4_VIDEO_FIELDS = ['base_video', 'reference_videos'] as const;

/**
 * Inputs whose container Kling reads from the URL path, per Replicate model. A
 * stored video has no extension in its key, so Kling refuses its plain URL
 * ("Videos must be .mp4 or .mov. Got no extension.", E006).
 */
const NAMED_VIDEO_FIELDS: ReadonlyMap<string, readonly string[]> = new Map<
  string,
  readonly string[]
>([
  [MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V4, KLING_4_VIDEO_FIELDS],
  [MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V4_FLASH, KLING_4_VIDEO_FIELDS],
  [MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V3_MOTION_CONTROL, ['video']],
]);

export function needsNamedVideoSource(model: string): boolean {
  return NAMED_VIDEO_FIELDS.has(model);
}

interface WorkflowProviderInputDelivery {
  files: () => FilesClientService;
  /** The Library video behind an internal URL; rejects one the run may not use. */
  findVideo: (assetId?: string) => Promise<ProviderVideoSourceAsset>;
  /** Mints media grants. Absent while authorized delivery is off. */
  issue?: ProviderMediaAuthorizer['issue'];
  origins: ProviderMediaAuthorizer['origins'];
}

/**
 * A prepared provider input as it is sent: grants for its internal media while
 * authorized delivery is on, and an `.mp4`-named URL for each Library video of a
 * model that needs one. Run it at dispatch: the prepared input is hashed, and a
 * signed URL changes every time.
 */
export const authorizeWorkflowProviderInput = traced(
  'authorizeWorkflowProviderInput',
  async (
    input: Record<string, unknown>,
    model: string,
    { files, findVideo, issue, origins }: WorkflowProviderInputDelivery,
  ): Promise<Record<string, unknown>> => {
    // First, so media the run may not use is refused before it is signed.
    const authorized = issue
      ? await authorizeProviderMediaInput(input, { issue, origins })
      : input;
    const fields = NAMED_VIDEO_FIELDS.get(model);
    if (!fields) return authorized;
    const hosts = internalMediaHosts(origins);
    const name = async (value: unknown): Promise<unknown> => {
      if (typeof value !== 'string') return value;
      const { assetId, isInternal } = classifyInternalMediaUrl(value, hosts);
      if (!isInternal) return value;
      return presignNamedProviderVideoSource(files(), await findVideo(assetId));
    };
    const named: Record<string, unknown> = {};
    for (const field of fields) {
      const value = input[field];
      if (value === undefined) continue;
      named[field] = Array.isArray(value)
        ? await Promise.all(value.map(name))
        : await name(value);
    }
    return { ...authorized, ...named };
  },
);
