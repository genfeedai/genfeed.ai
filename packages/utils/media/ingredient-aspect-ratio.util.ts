import type { IIngredient } from '@genfeedai/contracts/interfaces';

const ASPECT_RATIO_PAIR_PATTERN =
  /^\s*(\d+(?:\.\d+)?)\s*[:/]\s*(\d+(?:\.\d+)?)\s*$/;

function isPositiveFinite(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0;
}

/**
 * Resolves a CSS `aspect-ratio` string (e.g. `"1080 / 1920"`) from stored
 * ingredient dimensions so the tile reserves its final height before media
 * bytes or lazy tile chunks load. Pass the metadata when the caller holds a
 * fresher copy than the record.
 */
export function resolveIngredientAspectRatio(
  ingredient: IIngredient,
  ingredientMetadata: IIngredient['metadata'] | null = ingredient.metadata,
): string | undefined {
  const metadata = ingredientMetadata as
    | { aspectRatio?: unknown; height?: unknown; width?: unknown }
    | null
    | undefined;
  if (isPositiveFinite(metadata?.width) && isPositiveFinite(metadata?.height)) {
    return `${metadata.width} / ${metadata.height}`;
  }

  const record = ingredient as unknown as {
    aspectRatio?: unknown;
    height?: unknown;
    width?: unknown;
  };
  if (isPositiveFinite(record.width) && isPositiveFinite(record.height)) {
    return `${record.width} / ${record.height}`;
  }

  const rawRatio = metadata?.aspectRatio ?? record.aspectRatio;
  if (isPositiveFinite(rawRatio)) {
    return `${rawRatio}`;
  }
  if (typeof rawRatio === 'string') {
    const match = ASPECT_RATIO_PAIR_PATTERN.exec(rawRatio);
    if (match) {
      const width = Number(match[1]);
      const height = Number(match[2]);
      if (isPositiveFinite(width) && isPositiveFinite(height)) {
        return `${width} / ${height}`;
      }
    }
  }

  return undefined;
}
