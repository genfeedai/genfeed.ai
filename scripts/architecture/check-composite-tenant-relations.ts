/**
 * Guard: a relation between two organization-scoped models joins on
 * `(id, organizationId)`, so the database refuses a link across organizations.
 *
 * A relation whose foreign key is the id alone (`fields: [brandId]`,
 * `references: [id]`) accepts any row of any organization; whether the link is
 * safe then depends on every writer checking the ids first, and the same bug
 * has been fixed once per writer (a create route checks, the update route for
 * the same entity does not). The composite form (`fields: [postId,
 * organizationId]`, `references: [id, organizationId]`) moves the rule to the
 * database. The target needs `@@unique([id, organizationId])` for it.
 *
 * This ratchet lists the id-only relations that exist today. A new relation
 * between two models that both carry `organizationId` must be composite; a
 * baseline entry that is now composite (or gone) must be removed. The baseline
 * can only shrink.
 *
 *   bun run check:composite-tenant-relations [--update-baseline]
 */

import { readFileSync, writeFileSync } from 'node:fs';
import { COMPOSITE_TENANT_RELATION_BASELINE } from './composite-tenant-relations.baseline';

const SCHEMA_PATH = 'packages/prisma/prisma/schema.prisma';
const BASELINE_PATH =
  'scripts/architecture/composite-tenant-relations.baseline.ts';

const MODEL_PATTERN = /^model\s+(\w+)\s+\{([\s\S]*?)^\}/gmu;
const FIELD_PATTERN = /^[ \t]+(\w+)[ \t]+(\w+)(\?|\[\])?[ \t]*(.*)$/u;
const RELATION_FIELDS_PATTERN = /@relation\([^)]*fields:\s*\[([^\]]*)\]/u;
const ORGANIZATION_ID = 'organizationId';

export type IdOnlyRelation = {
  /** `Model.relationField`, the baseline key. */
  key: string;
  target: string;
};

type SchemaModel = {
  fields: Array<{ attributes: string; name: string; type: string }>;
  name: string;
};

function parseModels(schema: string): SchemaModel[] {
  const models: SchemaModel[] = [];

  for (const match of schema.matchAll(MODEL_PATTERN)) {
    const [, name, body] = match;

    if (!name || !body) {
      continue;
    }

    const fields: SchemaModel['fields'] = [];

    for (const line of body.split('\n')) {
      const field = FIELD_PATTERN.exec(line);

      if (field?.[1] && field[2]) {
        fields.push({
          attributes: field[4] ?? '',
          name: field[1],
          type: field[2],
        });
      }
    }

    models.push({ fields, name });
  }

  return models;
}

/**
 * Every relation between two models that carry `organizationId` whose foreign
 * key does not include `organizationId`. The `organization` relation itself
 * (its key is `organizationId`) is not one of them.
 */
export function findIdOnlyRelations(schema: string): IdOnlyRelation[] {
  const models = parseModels(schema);
  const scoped = new Set(
    models
      .filter((model) =>
        model.fields.some((field) => field.name === ORGANIZATION_ID),
      )
      .map((model) => model.name),
  );
  const found: IdOnlyRelation[] = [];

  for (const model of models) {
    if (!scoped.has(model.name)) {
      continue;
    }

    for (const field of model.fields) {
      const keyFields = RELATION_FIELDS_PATTERN.exec(field.attributes)?.[1];

      if (keyFields === undefined || !scoped.has(field.type)) {
        continue;
      }

      const names = keyFields.split(',').map((name) => name.trim());

      if (!names.includes(ORGANIZATION_ID)) {
        found.push({ key: `${model.name}.${field.name}`, target: field.type });
      }
    }
  }

  return found.sort((a, b) => a.key.localeCompare(b.key));
}

export type CompositeRelationReport = {
  /** Id-only relations the baseline does not list: a new one fails. */
  added: IdOnlyRelation[];
  /** Baseline entries that are no longer id-only: remove them. */
  stale: string[];
};

export function compareToBaseline(
  relations: readonly IdOnlyRelation[],
  baseline: readonly string[],
): CompositeRelationReport {
  const listed = new Set(baseline);
  const current = new Set(relations.map((relation) => relation.key));

  return {
    added: relations.filter((relation) => !listed.has(relation.key)),
    stale: baseline.filter((key) => !current.has(key)),
  };
}

export function renderBaseline(relations: readonly IdOnlyRelation[]): string {
  const entries = relations
    .map((relation) => `  '${relation.key}',`)
    .join('\n');

  return `/**
 * Relations between two organization-scoped models whose foreign key is the id
 * alone. The database accepts a link to a row of any organization, so each
 * entry depends on every writer checking the ids. Move one to
 * \`fields: [xId, organizationId], references: [id, organizationId]\` (the
 * target needs \`@@unique([id, organizationId])\`) and delete its line. The list
 * can only shrink.
 *
 * Regenerate after a fix: bun run check:composite-tenant-relations --update-baseline
 */

export const COMPOSITE_TENANT_RELATION_BASELINE: readonly string[] = [
${entries}
];
`;
}

function main(): number {
  const relations = findIdOnlyRelations(readFileSync(SCHEMA_PATH, 'utf8'));

  if (process.argv.includes('--update-baseline')) {
    writeFileSync(BASELINE_PATH, renderBaseline(relations));
    process.stdout.write(
      `Wrote ${relations.length} id-only relation(s) to ${BASELINE_PATH}\n`,
    );
    return 0;
  }

  const { added, stale } = compareToBaseline(
    relations,
    COMPOSITE_TENANT_RELATION_BASELINE,
  );

  for (const relation of added) {
    process.stderr.write(
      `- [NEW] ${relation.key} -> ${relation.target} joins on the id alone; join on (id, organizationId) instead\n`,
    );
  }

  for (const key of stale) {
    process.stderr.write(
      `- [STALE] ${key} is composite now; remove it from the baseline\n`,
    );
  }

  if (added.length > 0 || stale.length > 0) {
    process.stderr.write(
      'Composite tenant relations: a relation between two organization-scoped models joins on (id, organizationId), and the baseline only shrinks.\n',
    );
    return 1;
  }

  process.stdout.write(
    `Composite tenant relations: ${relations.length} id-only relation(s), all baselined.\n`,
  );
  return 0;
}

if (import.meta.main) {
  process.exit(main());
}
