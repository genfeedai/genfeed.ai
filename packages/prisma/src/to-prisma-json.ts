import type { Prisma } from '../generated/prisma/client/client';

/**
 * Strip characters that PostgreSQL `jsonb` rejects with `P2007` (`22P02`):
 * NUL bytes (`\u0000`) and unpaired UTF-16 surrogates, while preserving valid
 * surrogate pairs (emojis and other astral Unicode characters).
 */
function sanitizePostgresJsonString(input: string): string {
  let result = '';
  for (let i = 0; i < input.length; i += 1) {
    const code = input.charCodeAt(i);
    if (code === 0) continue;
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = input.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        result += input[i] + input[i + 1];
        i += 1;
      }
      continue;
    }
    if (code >= 0xdc00 && code <= 0xdfff) continue;
    result += input[i];
  }
  return result;
}

function sanitizePostgresJsonValue(value: unknown): unknown {
  if (typeof value === 'string') return sanitizePostgresJsonString(value);
  if (Array.isArray(value)) return value.map(sanitizePostgresJsonValue);
  if (value !== null && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value)) {
      Object.defineProperty(out, sanitizePostgresJsonString(key), {
        configurable: true,
        enumerable: true,
        value: sanitizePostgresJsonValue(entry),
        writable: true,
      });
    }
    return out;
  }
  return value;
}

/**
 * Serialize a domain object into Prisma `InputJsonValue`.
 *
 * Json columns reject typed object literals (`nodes`, `config`, `utm`, …),
 * and PostgreSQL `jsonb` rejects NUL bytes and unpaired UTF-16 surrogates.
 * Round-tripping through JSON drops `undefined` keys, maps missing values to
 * JSON `null`, and strips Postgres-illegal characters.
 */
export function toPrismaJson(value: unknown): Prisma.InputJsonValue {
  const parsed: unknown = JSON.parse(JSON.stringify(value ?? null));
  return sanitizePostgresJsonValue(parsed) as Prisma.InputJsonValue;
}
