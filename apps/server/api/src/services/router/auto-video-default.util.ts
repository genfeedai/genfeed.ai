import type { ModelDocument } from '@api/collections/models/schemas/model.schema';
import type {
  AutoVideoDefault,
  ModelSelectionOptions,
} from '@api/services/router/interfaces/router.interfaces';
import {
  canSpeak,
  getLongestDuration,
  hasResolution,
} from '@api/services/router/model-score.util';
import { ModelCategory } from '@genfeedai/contracts';
import { MODEL_KEYS } from '@genfeedai/contracts/constants';

/** Shortest first; the last one takes every longer request. */
const AUTO_VIDEO_DEFAULTS: readonly AutoVideoDefault[] = [
  {
    maxDuration: 15,
    modelKey: MODEL_KEYS.REPLICATE_MINIMAX_H3_HIGHSPEED,
  },
  {
    maxDuration: 30,
    modelKey: MODEL_KEYS.REPLICATE_ALIBABA_WAN_3,
    resolution: '720p',
  },
  {
    maxDuration: Number.POSITIVE_INFINITY,
    modelKey: MODEL_KEYS.REPLICATE_ALIBABA_HAPPYWAN,
    resolution: '720p',
  },
];

/**
 * The default a balanced Auto video starts from. Undefined when the person
 * chose a priority, or when the clip extends or edits a source video.
 */
export function getAutoVideoDefault(
  options: ModelSelectionOptions,
): AutoVideoDefault | undefined {
  const { category, duration = 0, prioritize = 'balanced', task } = options;
  if (
    category !== ModelCategory.VIDEO ||
    prioritize !== 'balanced' ||
    (task !== undefined && task !== 'generate') ||
    options.requiresSourceVideoEdit ||
    options.requiresNativeExtend
  ) {
    return undefined;
  }
  return AUTO_VIDEO_DEFAULTS.find(({ maxDuration }) => duration <= maxDuration);
}

/**
 * The resolution Auto asks for when the request names none. Left out when the
 * models that offer it would give a shorter clip or lose the speech.
 */
export function resolveAutoVideoResolution(
  models: readonly ModelDocument[],
  options: ModelSelectionOptions,
): string | undefined {
  const resolution = getAutoVideoDefault(options)?.resolution;
  if (!resolution || options.resolution) return undefined;

  const { duration = 0, speech } = options;
  const speaking = speech ? models.filter(canSpeak) : [];
  const candidates = speaking.length > 0 ? speaking : models;
  const reach = (
    offered: readonly ModelDocument[],
    at: string | undefined,
  ): number =>
    Math.min(
      duration,
      Math.max(
        ...offered.map(
          (model) => getLongestDuration(model, at) ?? Number.POSITIVE_INFINITY,
        ),
      ),
    );
  const offering = candidates.filter((model) =>
    hasResolution(model, resolution),
  );
  return reach(offering, resolution) >= reach(candidates, undefined)
    ? resolution
    : undefined;
}
