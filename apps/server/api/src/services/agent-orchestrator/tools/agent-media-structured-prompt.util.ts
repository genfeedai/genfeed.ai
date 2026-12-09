import type { StructuredPromptAssetType } from '@genfeedai/contracts/api-types/contracts/structured-asset-prompt.contract';
import { SCENE_FACT_SLOTS } from '@genfeedai/harness';
import { isRecord, readString } from '@genfeedai/utils/data/extract.util';

function readStringArray(
  record: Record<string, unknown>,
  key: string,
): string[] | undefined {
  const value = record[key];
  if (!Array.isArray(value)) return undefined;
  const items = value
    .filter((entry): entry is string => typeof entry === 'string')
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0);
  return items.length > 0 ? items : undefined;
}

function pickStrings(
  source: Record<string, unknown>,
  keys: readonly string[],
): Record<string, string> {
  const result: Record<string, string> = {};
  for (const key of keys) {
    const value = readString(source[key])?.trim();
    if (value) result[key] = value;
  }
  return result;
}

/**
 * Unpack an agent/MCP tool call's optional `structuredPrompt` object into the
 * typed DTO fields accepted by the target media generation endpoint.
 */
export function pickStructuredPromptDtoFields(
  type: StructuredPromptAssetType,
  params: Record<string, unknown>,
): Record<string, unknown> {
  const raw = params.structuredPrompt;
  if (!isRecord(raw)) {
    return type === 'voice' && typeof params.isVerbatim === 'boolean'
      ? { isVerbatim: params.isVerbatim }
      : {};
  }
  const slots = raw;

  switch (type) {
    case 'image': {
      const avoid = readStringArray(slots, 'avoid');
      return {
        ...pickStrings(slots, [
          'intent',
          'subject',
          'action',
          'scene',
          'camera',
          'lens',
          'lighting',
          'style',
          'mood',
          'theme',
          ...SCENE_FACT_SLOTS,
        ]),
        ...(avoid ? { blacklists: avoid } : {}),
      };
    }
    case 'video': {
      const avoid = readStringArray(slots, 'avoid');
      const sounds = readStringArray(slots, 'sounds');
      return {
        ...pickStrings(slots, [
          'intent',
          'subject',
          'action',
          'scene',
          'camera',
          'cameraMovement',
          'lens',
          'lighting',
          'style',
          'mood',
          'theme',
          'speech',
          ...SCENE_FACT_SLOTS,
        ]),
        ...(sounds ? { sounds } : {}),
        ...(avoid ? { blacklists: avoid } : {}),
      };
    }
    case 'music': {
      const instruments = readStringArray(slots, 'instruments');
      const avoid = readStringArray(slots, 'avoid');
      return {
        ...pickStrings(slots, [
          'intent',
          'genre',
          'mood',
          'tempo',
          'structure',
          'vocals',
        ]),
        ...(instruments ? { instruments } : {}),
        ...(avoid ? { avoid } : {}),
      };
    }
    case 'voice': {
      const emphasis = readStringArray(slots, 'emphasis');
      const isVerbatim =
        typeof params.isVerbatim === 'boolean'
          ? params.isVerbatim
          : typeof slots.isVerbatim === 'boolean'
            ? slots.isVerbatim
            : undefined;
      return {
        ...pickStrings(slots, ['intent', 'delivery', 'pacing']),
        ...(emphasis ? { emphasis } : {}),
        ...(isVerbatim !== undefined ? { isVerbatim } : {}),
      };
    }
  }
}
