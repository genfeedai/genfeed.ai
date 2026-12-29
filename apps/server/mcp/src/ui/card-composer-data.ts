import type {
  McpCardComposer,
  McpCardGeneration,
} from '@mcp/shared/interfaces/mcp-app.interface';
import { record, safeUrl, text } from '@mcp/ui/card-urls';

const MAX_MODELS = 12;
const MAX_COUNT = 4;
const MAX_SAMPLES = 4;
const MAX_CHOICES = 60;

/** The brief card's prompt bar, read from a card row; nothing usable gives none. */
export function readComposer(value: unknown): McpCardComposer | undefined {
  const row = record(value);
  const briefId = text(row.briefId);
  const format = row.format === 'image' ? 'image' : 'video';
  if (!briefId || !text(row.prompt)) return undefined;
  const count = Number(row.versionCount);
  const length = Number(row.lengthSeconds);
  return {
    aspect: text(row.aspect) || undefined,
    briefId,
    context: text(row.context),
    format,
    lengthSeconds: Number.isFinite(length) && length > 0 ? length : undefined,
    models: Array.isArray(row.models)
      ? row.models.slice(0, MAX_MODELS).flatMap((value) => {
          const model = record(value);
          return text(model.value)
            ? [
                {
                  label: text(model.label) || text(model.value),
                  value: text(model.value),
                },
              ]
            : [];
        })
      : [],
    prompt: text(row.prompt),
    versionCount: Number.isFinite(count)
      ? Math.min(MAX_COUNT, Math.max(1, Math.trunc(count)))
      : 3,
  };
}

/** A quoted generation, read from a card row. */
export function readGeneration(value: unknown): McpCardGeneration | undefined {
  const row = record(value);
  if (!Array.isArray(row.choices)) return undefined;
  const model = record(row.model);
  const duration = Number(row.durationSeconds);
  return {
    aspectRatio: text(row.aspectRatio) || undefined,
    choices: row.choices.slice(0, MAX_CHOICES).flatMap((value) => {
      const choice = record(value);
      return text(choice.key) && text(choice.prompt)
        ? [
            {
              key: text(choice.key),
              label: text(choice.label) || text(choice.key),
              prompt: text(choice.prompt).slice(0, 600),
              type: text(choice.type),
            },
          ]
        : [];
    }),
    durationSeconds:
      Number.isFinite(duration) && duration > 0 ? duration : undefined,
    format: text(row.format),
    isAutoPick: row.isAutoPick === true,
    isEnhanced:
      typeof row.isEnhanced === 'boolean' ? row.isEnhanced : undefined,
    model: text(model.key)
      ? { key: text(model.key), label: text(model.label) || text(model.key) }
      : undefined,
    samples: (Array.isArray(row.samples) ? row.samples : [])
      .slice(0, MAX_SAMPLES)
      .flatMap((value) => {
        const sample = record(value);
        const url = safeUrl(sample.url);
        return url && (sample.kind === 'image' || sample.kind === 'video')
          ? [
              {
                id: text(sample.id) || url,
                kind: sample.kind,
                thumbnailUrl: safeUrl(sample.thumbnailUrl),
                url,
              },
            ]
          : [];
      }),
  };
}
