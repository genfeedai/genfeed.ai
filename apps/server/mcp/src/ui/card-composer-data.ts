import type { McpCardComposer } from '@mcp/shared/interfaces/mcp-app.interface';
import { record, text } from '@mcp/ui/card-urls';

const MAX_MODELS = 12;
const MAX_COUNT = 4;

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
