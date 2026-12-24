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

/**
 * The video fields of a prepared input with each Library video replaced by the
 * URL `name` returns for it. Empty for a model that takes any URL. Run it at
 * dispatch: the prepared input is hashed, and a signed URL changes every time.
 */
export const nameWorkflowVideoSources = traced(
  'nameWorkflowVideoSources',
  async (
    model: string,
    input: Readonly<Record<string, unknown>>,
    name: (url: string) => Promise<string>,
  ): Promise<Record<string, unknown>> => {
    const named: Record<string, unknown> = {};
    for (const field of NAMED_VIDEO_FIELDS.get(model) ?? []) {
      const value = input[field];
      if (typeof value === 'string') named[field] = await name(value);
      else if (Array.isArray(value))
        named[field] = await Promise.all(
          value.map((entry: unknown) =>
            typeof entry === 'string' ? name(entry) : entry,
          ),
        );
    }
    return named;
  },
);
