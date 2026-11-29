import { writeFileSync } from 'node:fs';
import { UNCOVERED_FOREIGN_ID_FIELDS } from '@api/helpers/validation/foreign-id-fields/foreign-id-fields.baseline.testing';
import { COVERED_FOREIGN_ID_FIELDS } from '@api/helpers/validation/foreign-id-fields/foreign-id-fields.covered.testing';
import { getMetadataStorage } from 'class-validator';
import { describe, expect, it } from 'vitest';

const BASELINE_PATH = new URL(
  './foreign-id-fields.baseline.testing.ts',
  import.meta.url,
).pathname;

// Every write DTO of the API. Query DTOs only filter, so a foreign id there
// reaches no stored row.
const dtoModules = import.meta.glob(
  ['../../../**/*.dto.ts', '!../../../**/*query*.dto.ts'],
  {
    eager: true,
  },
);

/** `Class.property` of every `@IsEntityId()` field on a write DTO. */
function discoverForeignIdFields(): string[] {
  const found = new Set<string>();

  for (const exports of Object.values(dtoModules)) {
    for (const exported of Object.values(exports as Record<string, unknown>)) {
      if (typeof exported !== 'function') {
        continue;
      }

      const metadata = getMetadataStorage().getTargetValidationMetadatas(
        exported as never,
        '',
        false,
        false,
      );

      for (const entry of metadata) {
        if (entry.name === 'isEntityId') {
          found.add(`${exported.name}.${entry.propertyName}`);
        }
      }
    }
  }

  return [...found].sort();
}

function render(fields: readonly string[]): string {
  const entries = fields.map((field) => `  '${field}',`).join('\n');

  return `/**
 * Write-DTO id fields (\`@IsEntityId()\`) that no ownership test covers yet. An
 * id from another organization in one of these reaches a route that may store
 * it, so each entry is a field nobody has proved is checked. Cover a field in
 * \`foreign-id-fields.covered.testing.ts\` and delete its line. The list can only shrink.
 *
 * Regenerate after a fix: UPDATE_FOREIGN_ID_BASELINE=1 bun run test --filter=@genfeedai/api -- foreign-id-fields
 */

export const UNCOVERED_FOREIGN_ID_FIELDS: readonly string[] = [
${entries}
];
`;
}

describe('foreign id fields on write DTOs', () => {
  const discovered = discoverForeignIdFields();
  const covered = new Set<string>(COVERED_FOREIGN_ID_FIELDS);
  const expected = discovered.filter((field) => !covered.has(field));

  if (process.env.UPDATE_FOREIGN_ID_BASELINE === '1') {
    writeFileSync(BASELINE_PATH, render(expected));
  }

  it('finds the id fields', () => {
    expect(discovered.length).toBeGreaterThan(100);
  });

  it('has no write DTO id field that is neither covered nor baselined', () => {
    const baselined = new Set<string>(UNCOVERED_FOREIGN_ID_FIELDS);

    expect(
      discovered.filter(
        (field) => !covered.has(field) && !baselined.has(field),
      ),
    ).toEqual([]);
  });

  it('keeps no baseline entry for a field that is gone or now covered', () => {
    const present = new Set(discovered);

    expect(
      UNCOVERED_FOREIGN_ID_FIELDS.filter(
        (field) => !present.has(field) || covered.has(field),
      ),
    ).toEqual([]);
  });

  it('names no covered field that does not exist', () => {
    const present = new Set(discovered);

    expect(
      COVERED_FOREIGN_ID_FIELDS.filter((field) => !present.has(field)),
    ).toEqual([]);
  });
});
