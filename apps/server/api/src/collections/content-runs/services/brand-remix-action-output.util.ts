/**
 * Drops keys whose value is `undefined` at any depth. Zod keeps such keys, and
 * the action contracts refuse them inside a JSON document field. Dates and
 * prototypes are kept, because later steps read the same objects.
 */
export function omitUndefinedDeep<T>(value: T): T {
  if (Array.isArray(value)) return value.map(omitUndefinedDeep) as T;
  if (value === null || typeof value !== 'object' || value instanceof Date) {
    return value;
  }
  return Object.assign(
    Object.create(Object.getPrototypeOf(value)),
    Object.fromEntries(
      Object.entries(value)
        .filter(([, entry]) => entry !== undefined)
        .map(([key, entry]) => [key, omitUndefinedDeep(entry)]),
    ),
  ) as T;
}
