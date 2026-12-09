import { isRecord } from '@genfeedai/utils/data/extract.util';

/**
 * One input property with its local `$ref`, `allOf` and single non-null
 * `anyOf`/`oneOf` member merged in. Provider schemas keep enums in
 * `components.schemas` (`allOf: [{ $ref: '#/components/schemas/quality' }]`);
 * keys written on the property itself win over the referenced schema.
 */
export function resolveOpenapiProperty(
  property: Record<string, unknown>,
  openapi: Record<string, unknown>,
  seen = new Set<string>(),
): Record<string, unknown> {
  let resolved = property;
  const ref = property.$ref;
  if (typeof ref === 'string' && ref.startsWith('#/') && !seen.has(ref)) {
    let value: unknown = openapi;
    for (const segment of ref.slice(2).split('/'))
      value = isRecord(value)
        ? value[segment.replaceAll('~1', '/').replaceAll('~0', '~')]
        : undefined;
    if (isRecord(value))
      resolved = {
        ...resolveOpenapiProperty(value, openapi, new Set([...seen, ref])),
        ...property,
      };
  }
  if (Array.isArray(resolved.allOf))
    for (const child of resolved.allOf)
      if (isRecord(child))
        resolved = {
          ...resolveOpenapiProperty(child, openapi, seen),
          ...resolved,
        };
  const variants = resolved.anyOf ?? resolved.oneOf;
  if (Array.isArray(variants)) {
    const nonNull = variants.filter(
      (child) => isRecord(child) && child.type !== 'null',
    );
    if (nonNull.length === 1 && isRecord(nonNull[0]))
      resolved = {
        ...resolveOpenapiProperty(nonNull[0], openapi, seen),
        ...resolved,
      };
  }
  return resolved;
}

/** Every property of an input schema, resolved against its OpenAPI document. */
export function resolveOpenapiProperties(
  properties: Record<string, unknown>,
  openapi: Record<string, unknown>,
): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(properties).map(([key, value]) => [
      key,
      isRecord(value) ? resolveOpenapiProperty(value, openapi) : value,
    ]),
  );
}

/**
 * The input schema with every property resolved against its OpenAPI document,
 * array `items` included. Replicate keeps enums behind `allOf` refs into
 * `components.schemas`; a stored input schema that keeps those refs loses
 * them, because the document they point into is not stored with it. Readers
 * of the stored schema (request builders, the Studio) need the enums inline.
 */
export function inlineOpenapiInputSchema(
  input: Record<string, unknown>,
  openapi: Record<string, unknown>,
): Record<string, unknown> {
  if (!isRecord(input.properties)) return input;
  const properties = Object.fromEntries(
    Object.entries(input.properties).map(([key, value]) => {
      if (!isRecord(value)) return [key, value];
      const resolved = withoutRefs(resolveOpenapiProperty(value, openapi));
      const items = resolved.items;
      return [
        key,
        isRecord(items)
          ? {
              ...resolved,
              items: withoutRefs(resolveOpenapiProperty(items, openapi)),
            }
          : resolved,
      ];
    }),
  );
  return { ...input, properties };
}

/** A resolved property without the pointers its keys were merged from. */
function withoutRefs(
  property: Record<string, unknown>,
): Record<string, unknown> {
  const { $ref: _ref, allOf: _allOf, ...rest } = property;
  if (typeof rest.type === 'string') {
    const { anyOf: _anyOf, oneOf: _oneOf, ...typed } = rest;
    return typed;
  }
  return rest;
}

/** Whether any input property still points at a `$ref` it cannot resolve alone. */
export function hasUnresolvedOpenapiRefs(input: unknown): boolean {
  return JSON.stringify(input ?? null).includes('"$ref"');
}
