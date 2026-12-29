import type { z } from 'zod';

/** How one model's native request reads on another provider's endpoint. */
export interface ReviewedOfferMapping {
  /** The reviewed subset of the endpoint's input, also used to register it. */
  schema: z.ZodObject;
  /** Native field name to endpoint field name. Others keep their name. */
  rename?: Readonly<Record<string, string>>;
  /** Rewrites for a native field whose value is spelled differently. */
  convert?: Readonly<
    Record<
      string,
      (value: unknown, native: Readonly<Record<string, unknown>>) => unknown
    >
  >;
  /** Endpoint values for what the native request leaves out. */
  defaults?: Readonly<Record<string, unknown>>;
  /**
   * Native fields the endpoint has no input for because it always behaves as
   * the listed values say. Any other value refuses the offer.
   */
  implied?: Readonly<Record<string, z.ZodType>>;
}

/**
 * Translate a native request, or refuse the offer. A field the mapping does not
 * know, or one that already carries a renamed field's name, is never dropped.
 */
export function mapReviewedOfferInput(
  mapping: ReviewedOfferMapping,
  native: Readonly<Record<string, unknown>>,
): Record<string, unknown> | null {
  const renamed = new Set(Object.values(mapping.rename ?? {}));
  const mapped: Record<string, unknown> = {};
  for (const [field, value] of Object.entries(native)) {
    if (value === undefined) continue;
    const implied = mapping.implied?.[field];
    if (implied) {
      if (!implied.safeParse(value).success) return null;
      continue;
    }
    if (renamed.has(field)) return null;
    const target = mapping.rename?.[field] ?? field;
    const convert = mapping.convert?.[field];
    mapped[target] = convert ? convert(value, native) : value;
  }
  const parsed = mapping.schema.safeParse({ ...mapping.defaults, ...mapped });
  return parsed.success ? parsed.data : null;
}
