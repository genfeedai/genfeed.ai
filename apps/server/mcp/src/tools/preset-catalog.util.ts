import { McpToolInputError } from '@genfeedai/actions';
import {
  adPresetParamsSchema,
  adPresetSchema,
} from '@genfeedai/contracts/api-types/contracts/ad-preset.contract';
import { b2bPlaybookSchema } from '@genfeedai/contracts/api-types/contracts/b2b-playbook.contract';
import {
  cinematicShortSchema,
  cinematicShortSlotsSchema,
} from '@genfeedai/contracts/api-types/contracts/cinematic-short.contract';
import { compileCinematicShort } from '@genfeedai/contracts/constants/cinematic-short-compiler';
import { isRecord } from '@genfeedai/utils/data/extract.util';
import type { PresetKind } from '@mcp/tools/presets.schemas';
import { z } from 'zod';

export interface PresetSummary {
  description: string;
  key: string;
  kind: PresetKind;
  label: string;
  aspectRatio?: string;
  durationSeconds?: number;
}

function text(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value : undefined;
}

/** A preset row is JSON:API `{ id, attributes }` or already flat. */
function attributesOf(row: unknown): Record<string, unknown> {
  if (!isRecord(row)) return {};
  return isRecord(row.attributes) ? row.attributes : row;
}

function kindOf(attributes: Record<string, unknown>): PresetKind | undefined {
  if (attributes.cinematicShort) return 'cinematic-short';
  if (attributes.adPreset) return 'ad';
  if (attributes.playbook) return 'playbook';
  if (attributes.category === 'image') return 'image';
  if (attributes.category === 'image-edit') return 'image-edit';
  if (attributes.category === 'video') return 'video';
  return undefined;
}

function summarizeRow(row: unknown): PresetSummary | undefined {
  const attributes = attributesOf(row);
  const kind = kindOf(attributes);
  const key = text(attributes.key);
  const label = text(attributes.label);
  if (!kind || !key || !label) return undefined;
  const aspectRatio = text(attributes.aspectRatio);
  const duration = attributes.duration;
  return {
    description: text(attributes.description) ?? '',
    key,
    kind,
    label,
    ...(aspectRatio ? { aspectRatio } : {}),
    ...(typeof duration === 'number' ? { durationSeconds: duration } : {}),
  };
}

/**
 * One row per preset key: the caller's own row wins over a platform row with
 * the same key. `get_preset` and the catalog both resolve through this, so a
 * preset is advertised the way it is retrieved.
 */
function resolveRowsByKey(rows: readonly unknown[]): Record<string, unknown>[] {
  const resolved = new Map<string, Record<string, unknown>>();
  for (const row of rows) {
    const attributes = attributesOf(row);
    const key = text(attributes.key);
    if (!key) continue;
    const current = resolved.get(key);
    // The first row of a key stands until a caller-owned row replaces it.
    if (
      !current ||
      (!text(current.organizationId) && text(attributes.organizationId))
    )
      resolved.set(key, attributes);
  }
  return [...resolved.values()];
}

/**
 * Filter after resolving overrides so an organization row that
 * changes a preset's kind or wording is judged as itself, never as the
 * platform row it replaces.
 */
export function listPresetSummaries(
  rows: readonly unknown[],
  filter: { kind?: PresetKind; search?: string },
): PresetSummary[] {
  const needle = filter.search?.toLowerCase();
  return resolveRowsByKey(rows)
    .flatMap((row) => summarizeRow(row) ?? [])
    .filter(
      (preset) =>
        (!filter.kind || preset.kind === filter.kind) &&
        (!needle ||
          `${preset.key} ${preset.label} ${preset.description}`
            .toLowerCase()
            .includes(needle)),
    );
}

export class PresetNotFoundError extends McpToolInputError {
  constructor(key: string) {
    super(
      `No preset with key "${key}". Call get_generation_catalog(action=presets) to list the keys.`,
      'key',
    );
    this.name = 'PresetNotFoundError';
  }
}

export class PresetSlotsError extends McpToolInputError {
  constructor(message: string) {
    super(message, 'slots');
    this.name = 'PresetSlotsError';
  }
}

/** One preset by key. The caller's own row wins over a platform row, as in the API. */
export function describePreset(
  rows: readonly unknown[],
  input: {
    brandName?: string;
    key: string;
    slots?: Record<string, unknown>;
  },
): Record<string, unknown> {
  const attributes = resolveRowsByKey(rows).find(
    (candidate) => candidate.key === input.key,
  );

  if (!attributes) throw new PresetNotFoundError(input.key);

  const summary = summarizeRow(attributes);
  if (!summary) throw new PresetNotFoundError(input.key);

  if (attributes.cinematicShort) {
    const preset = cinematicShortSchema.safeParse(attributes.cinematicShort);
    if (!preset.success)
      throw new Error(
        `The stored preset "${input.key}" is not a valid cinematic short.`,
      );
    const detail = {
      ...summary,
      example: preset.data.example,
      fps: preset.data.fps,
      maxRuntimeSeconds: preset.data.maxRuntimeSeconds,
      qaPassLimit: preset.data.qaPassLimit,
      shots: preset.data.shots.map(
        ({ endSeconds, key, startSeconds, title }) => ({
          endSeconds,
          key,
          startSeconds,
          title,
        }),
      ),
      slotSchema: z.toJSONSchema(cinematicShortSlotsSchema),
    };
    if (!input.slots) return detail;
    const slots = cinematicShortSlotsSchema.safeParse(input.slots);
    if (!slots.success)
      throw new PresetSlotsError(
        `Invalid slots: ${slots.error.issues
          .map((issue) => `${issue.path.join('.') || 'slots'} ${issue.message}`)
          .join('; ')}`,
      );
    return {
      ...detail,
      compiled: compileCinematicShort({
        preset: preset.data,
        slots: slots.data,
        ...(input.brandName ? { brandName: input.brandName } : {}),
      }),
    };
  }

  if (input.slots)
    throw new PresetSlotsError(
      'Slots are only compiled for cinematic-short presets.',
    );
  if (attributes.adPreset) {
    const preset = adPresetSchema.safeParse(attributes.adPreset);
    return {
      ...summary,
      paramsSchema: z.toJSONSchema(adPresetParamsSchema),
      ...(preset.success ? { sections: preset.data.sections } : {}),
    };
  }
  if (attributes.playbook) {
    const playbook = b2bPlaybookSchema.safeParse(attributes.playbook);
    return {
      ...summary,
      ...(playbook.success ? { playbook: playbook.data } : {}),
    };
  }
  const {
    aspectRatio,
    blacklists,
    camera,
    cameraMovement,
    duration,
    lens,
    lighting,
    mood,
    prompt,
    promptTemplate,
    scene,
    style,
  } = attributes;
  return {
    ...summary,
    prompt,
    values: {
      aspectRatio,
      blacklists,
      camera,
      cameraMovement,
      duration,
      lens,
      lighting,
      mood,
      promptTemplate,
      scene,
      style,
    },
  };
}
