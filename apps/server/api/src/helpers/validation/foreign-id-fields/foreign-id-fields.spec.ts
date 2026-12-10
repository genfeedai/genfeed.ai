import { existsSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { UNCOVERED_FOREIGN_ID_FIELDS } from '@api/helpers/validation/foreign-id-fields/foreign-id-fields.baseline.testing';
import {
  COVERED_FOREIGN_ID_FIELD_GROUPS,
  COVERED_FOREIGN_ID_FIELDS,
} from '@api/helpers/validation/foreign-id-fields/foreign-id-fields.covered.testing';
import { PROVIDER_ID_FIELD_RULES } from '@api/helpers/validation/foreign-id-fields/foreign-id-fields.provider.testing';
import { UNREVIEWED_STRING_ID_FIELDS } from '@api/helpers/validation/foreign-id-fields/string-id-fields.baseline.testing';
import { getMetadataStorage } from 'class-validator';
import { describe, expect, it } from 'vitest';

const BASELINE_PATH = new URL(
  './foreign-id-fields.baseline.testing.ts',
  import.meta.url,
).pathname;

// Every write DTO of the API. Query DTOs only filter, so a foreign id there
// reaches no stored row.
const STRING_BASELINE_PATH = new URL(
  './string-id-fields.baseline.testing.ts',
  import.meta.url,
).pathname;

const API_SRC = new URL('../../../', import.meta.url).pathname;

const dtoModules = import.meta.glob(
  ['../../../**/*.dto.ts', '!../../../**/*query*.dto.ts'],
  {
    eager: true,
  },
);

const ID_PROPERTY = /Ids?$/;

/**
 * `Class.property` of every write DTO field that `pick` accepts, given the
 * names of the validators set on that property.
 */
function discoverFields(
  pick: (propertyName: string, validators: ReadonlySet<string>) => boolean,
): string[] {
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

      const validators = new Map<string, Set<string>>();

      for (const entry of metadata) {
        const names = validators.get(entry.propertyName) ?? new Set<string>();
        names.add(entry.name ?? entry.type);
        validators.set(entry.propertyName, names);
      }

      for (const [propertyName, names] of validators) {
        if (pick(propertyName, names)) {
          found.add(`${exported.name}.${propertyName}`);
        }
      }
    }
  }

  return [...found].sort();
}

/** `Class.property` of every `@IsEntityId()` field on a write DTO. */
function discoverForeignIdFields(): string[] {
  return discoverFields((_property, validators) =>
    validators.has('isEntityId'),
  );
}

/**
 * `Class.property` of every field named `...Id` or `...Ids` that is a plain
 * `@IsString()`. A bare string takes any id, so the field above cannot be seen
 * by the discovery of `@IsEntityId()` and a row of another organization could
 * be named through it without anything noticing.
 */
function discoverStringIdFields(): string[] {
  return discoverFields(
    (property, validators) =>
      ID_PROPERTY.test(property) &&
      validators.has('isString') &&
      !validators.has('isEntityId'),
  );
}

function appliesTo(
  rule: (typeof PROVIDER_ID_FIELD_RULES)[number],
  field: string,
): boolean {
  const dot = field.indexOf('.');

  return (
    rule.pattern.test(field.slice(dot + 1)) &&
    (!rule.onlyIn || rule.onlyIn.test(field.slice(0, dot)))
  );
}

function isProviderId(field: string): boolean {
  return PROVIDER_ID_FIELD_RULES.some((rule) => appliesTo(rule, field));
}

function renderStringBaseline(fields: readonly string[]): string {
  const entries = fields.map((field) => `  '${field}',`).join('\n');

  return `/**
 * Write-DTO fields named \`...Id\` or \`...Ids\` that are a plain \`@IsString()\`
 * and not an id of a provider's system (see \`foreign-id-fields.provider.testing.ts\`).
 * Each one is a field nobody has decided about: either it names one of our own
 * rows, and it becomes \`@IsEntityId()\` with an ownership test, or it is an id
 * of another system, and it gets a reasoned rule. The list can only shrink.
 *
 * Regenerate after a fix: UPDATE_FOREIGN_ID_BASELINE=1 bun run test --filter=@genfeedai/api -- foreign-id-fields
 */

export const UNREVIEWED_STRING_ID_FIELDS: readonly string[] = [
${entries}
];
`;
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

  const discoveredStrings = discoverStringIdFields();
  const expectedStrings = discoveredStrings.filter(
    (field) => !isProviderId(field),
  );

  if (process.env.UPDATE_FOREIGN_ID_BASELINE === '1') {
    writeFileSync(BASELINE_PATH, render(expected));
    writeFileSync(STRING_BASELINE_PATH, renderStringBaseline(expectedStrings));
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

  it('names a spec that exists for every covered group', () => {
    expect(
      COVERED_FOREIGN_ID_FIELD_GROUPS.filter(
        (group) => !existsSync(resolve(API_SRC, group.spec)),
      ).map((group) => group.spec),
    ).toEqual([]);
  });

  it('finds the string id fields', () => {
    expect(discoveredStrings.length).toBeGreaterThan(100);
  });

  it('has no new plain-string id field that is neither an id of a provider nor baselined', () => {
    const baselined = new Set<string>(UNREVIEWED_STRING_ID_FIELDS);

    expect(expectedStrings.filter((field) => !baselined.has(field))).toEqual(
      [],
    );
  });

  it('keeps no string baseline entry for a field that is gone, now an entity id or a provider id', () => {
    const present = new Set(expectedStrings);

    expect(
      UNREVIEWED_STRING_ID_FIELDS.filter((field) => !present.has(field)),
    ).toEqual([]);
  });

  it('keeps every provider rule used by at least one field', () => {
    expect(
      PROVIDER_ID_FIELD_RULES.filter(
        (rule) => !discoveredStrings.some((field) => appliesTo(rule, field)),
      ).map((rule) => rule.pattern.source),
    ).toEqual([]);
  });
});
