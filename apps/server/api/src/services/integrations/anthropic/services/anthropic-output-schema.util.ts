/**
 * Claude structured outputs (`output_config.format`) reject numeric and
 * string constraints and require `additionalProperties: false` on every
 * object, so a JSON Schema built from Zod (`z.string().min(1)` becomes
 * `minLength: 1`) is answered with a 400. Callers still validate the answer
 * against their own Zod schema, so the dropped constraints are enforced there.
 */
const UNSUPPORTED_KEYWORDS = new Set([
  'exclusiveMaximum',
  'exclusiveMinimum',
  'maxItems',
  'maxLength',
  'maximum',
  'minItems',
  'minLength',
  'minimum',
  'multipleOf',
  'pattern',
]);

export function toAnthropicOutputSchema(schema: unknown): unknown {
  if (Array.isArray(schema)) {
    return schema.map(toAnthropicOutputSchema);
  }
  if (schema === null || typeof schema !== 'object') {
    return schema;
  }

  const result: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(schema)) {
    if (UNSUPPORTED_KEYWORDS.has(key)) {
      continue;
    }
    // Under `properties`, `$defs` and `definitions` the keys are names, not
    // keywords, so a property called `pattern` or `minimum` is kept.
    result[key] =
      key === 'properties' || key === '$defs' || key === 'definitions'
        ? mapValues(value)
        : toAnthropicOutputSchema(value);
  }
  if (result.type === 'object' || 'properties' in result) {
    result.additionalProperties = false;
  }
  return result;
}

function mapValues(value: unknown): unknown {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    return value;
  }
  return Object.fromEntries(
    Object.entries(value).map(([name, child]) => [
      name,
      toAnthropicOutputSchema(child),
    ]),
  );
}
