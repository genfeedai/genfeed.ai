#!/usr/bin/env node
/**
 * Regenerates `src/enum-field-map.ts` (PRISMA_MODEL_METADATA) from
 * `prisma/schema.prisma`.
 *
 * BaseService relies on this static map for `modelHasField()` and enum
 * app-form → Prisma-form normalization, because the PrismaPg driver adapter
 * does not populate `_runtimeDataModel` under Prisma 7. The map therefore has
 * to be kept in lock-step with the schema — a stale entry silently drops
 * `isDeleted`/`OR` clauses from generated `where` filters (soft-delete bypass)
 * and skips enum normalization.
 *
 * Wired into `db:generate` so it regenerates (and biome-formats) on every
 * `prisma generate`. The `check:model-metadata` script re-runs the same
 * pipeline and `git diff --exit-code`s the result, failing CI when the
 * committed file has drifted from the schema.
 *
 * Rules (match the historical hand-maintained shape):
 *   - allFields: every scalar, enum, FK, and single-object relation field.
 *   - listFields: every list field (`Type[]`), including scalar lists.
 *   - enumFields: fields whose (non-list) type is a Prisma enum, with the
 *     enum type name and whether the column is required (no `?`).
 *   - relationIdFields: relation field -> canonical scalar FK for relations
 *     whose field list contains the conventional `<relation>Id` scalar.
 *   - Keys (models + fields) sorted alphabetically for a stable diff.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const PRISMA_ENUM_BLOCKS_PATTERN = /^enum\s+(\w+)\s*\{/gm;
const PRISMA_MODEL_BLOCKS_PATTERN = /^model\s+(\w+)\s*\{([\s\S]*?)^\}/gm;
const PRISMA_FIELD_LINE_PATTERN = /^(\w+)\s+([A-Za-z0-9_]+)\s*(\[\]|\?)?/;
const PRISMA_RELATION_FIELDS_PATTERN = /@relation\([^)]*fields:\s*\[([^\]]+)\]/;
const PRISMA_RELATION_REFERENCES_PATTERN =
  /@relation\([^)]*references:\s*\[([^\]]+)\]/;
const BRAND_COLUMN_PATTERN = /brandIds?$/i;
const PRISMA_TABLE_NAME_PATTERN = /^\s*@@map\("([^"]+)"\)/m;

const HERE = dirname(fileURLToPath(import.meta.url));
const SCHEMA = resolve(HERE, '../prisma/schema.prisma');
const OUT = resolve(HERE, '../src/enum-field-map.ts');

const HEADER = `/**
 * GENERATED — do not edit by hand.
 * Source: packages/prisma/prisma/schema.prisma
 * Regenerate: \`cd packages/prisma && bun run db:generate\`
 *
 * Static model/field metadata for BaseService enum normalisation.
 * Replaces runtime \`_runtimeDataModel\` lookup which is not populated
 * by the PrismaPg driver adapter under Prisma 7.
 */

/** Per-field enum metadata (used by BaseService). */
export interface EnumFieldMeta {
  /** Prisma enum type name, e.g. "IngredientCategory". */
  enumType: string;
  /** True when the column is NOT NULL in the schema. */
  isRequired: boolean;
}

/** Per-model field metadata. */
export interface ModelFieldMeta {
  /**
   * All scalar + enum field names present on the model.
   * Used by modelHasField().
   */
  allFields: ReadonlyArray<string>;
  /**
   * List field names present on the model, including scalar lists.
   * Used by modelHasField() for list-valued Prisma columns.
   */
  listFields: ReadonlyArray<string>;
  /**
   * Enum fields: fieldName -> EnumFieldMeta.
   * Only fields whose type is a Prisma enum appear here.
   */
  enumFields: Readonly<Record<string, EnumFieldMeta>>;
  /** Relation alias -> canonical scalar foreign-key field. */
  relationIdFields: Readonly<Record<string, string>>;
}

/**
 * Where a relation field points: \`[model, cardinality, key?, reference?]\`.
 * \`key\` is the foreign key scalar on the side that holds one; \`reference\` is
 * the related column it matches, when that is not \`id\`.
 */
export type RelationFieldMeta = readonly [
  model: string,
  cardinality: 'list' | 'optional' | 'required',
  key?: string,
  reference?: string,
];

export type BrandColumnKind = 'list' | 'optional' | 'required';

/**
 * Complete model metadata map.
 * Key = PascalCase model name matching Prisma.ModelName.
 */
`;

const FOOTER = `
/**
 * Returns model metadata for a given model name (camelCase or PascalCase).
 * Returns undefined when the model is not in the schema.
 */
export function getModelMeta(modelName: string): ModelFieldMeta | undefined {
  const pascal = modelName.charAt(0).toUpperCase() + modelName.slice(1);
  return PRISMA_MODEL_METADATA[pascal];
}
`;

function build() {
  const schema = readFileSync(SCHEMA, 'utf8');

  const enumNames = new Set(
    [...schema.matchAll(PRISMA_ENUM_BLOCKS_PATTERN)].map((m) => m[1]),
  );

  const modelNames = new Set(
    [...schema.matchAll(PRISMA_MODEL_BLOCKS_PATTERN)].map((m) => m[1]),
  );
  const relations = {};
  const brandColumns = {};
  const tableNames = {};

  const models = {};
  for (const m of schema.matchAll(PRISMA_MODEL_BLOCKS_PATTERN)) {
    const [, name, body] = m;
    tableNames[name] = body.match(PRISMA_TABLE_NAME_PATTERN)?.[1] ?? name;
    const allFields = new Set();
    const listFields = new Set();
    const enumFields = {};
    const relationIdFields = {};
    for (const rawLine of body.split('\n')) {
      const line = rawLine.trim();
      if (
        line === '' ||
        line.startsWith('//') ||
        line.startsWith('@@') ||
        line.startsWith('/*') ||
        line.startsWith('*')
      ) {
        continue;
      }
      const fm = line.match(PRISMA_FIELD_LINE_PATTERN);
      if (!fm) continue;
      const [, fname, baseType, suffix] = fm;
      if (modelNames.has(baseType)) {
        relations[name] ??= {};
        relations[name][fname] = relationMeta(line, fname, baseType, suffix);
      } else if (BRAND_COLUMN_PATTERN.test(fname)) {
        brandColumns[name] ??= {};
        brandColumns[name][fname] =
          suffix === '[]' ? 'list' : suffix === '?' ? 'optional' : 'required';
      }
      if (suffix === '[]') {
        listFields.add(fname);
        continue;
      }
      allFields.add(fname);
      if (enumNames.has(baseType)) {
        enumFields[fname] = { enumType: baseType, isRequired: suffix !== '?' };
      }

      const relationFields = line.match(PRISMA_RELATION_FIELDS_PATTERN);
      if (relationFields) {
        const scalarFields = relationFields[1]
          .split(',')
          .map((field) => field.trim());
        const conventionalScalar = `${fname}Id`;
        if (scalarFields.includes(conventionalScalar)) {
          relationIdFields[fname] = conventionalScalar;
        }
      }
    }
    models[name] = {
      allFields: [...allFields].sort(),
      enumFields,
      listFields: [...listFields].sort(),
      relationIdFields,
    };
  }

  const entries = Object.keys(models)
    .sort()
    .map((name) => {
      const { allFields, enumFields, listFields, relationIdFields } =
        models[name];
      const af = allFields.map((f) => `      '${f}',`).join('\n');
      const lf = listFields.map((f) => `      '${f}',`).join('\n');
      const enumKeys = Object.keys(enumFields).sort();
      const ef =
        enumKeys.length === 0
          ? '    enumFields: {},'
          : `    enumFields: {\n${enumKeys
              .map(
                (k) =>
                  `      ${k}: { enumType: '${enumFields[k].enumType}', isRequired: ${enumFields[k].isRequired} },`,
              )
              .join('\n')}\n    },`;
      const relationKeys = Object.keys(relationIdFields).sort();
      const rf =
        relationKeys.length === 0
          ? '    relationIdFields: {},'
          : `    relationIdFields: {\n${relationKeys
              .map((key) => `      ${key}: '${relationIdFields[key]}',`)
              .join('\n')}\n    },`;
      return `  ${name}: {\n    allFields: [\n${af}\n    ],\n    listFields: [\n${lf}\n    ],\n${ef}\n${rf}\n  },`;
    })
    .join('\n');

  return `${HEADER}export const PRISMA_MODEL_METADATA: Readonly<Record<string, ModelFieldMeta>> = {
${entries}
};

/** Model -> relation field -> where it points. */
export const PRISMA_RELATION_METADATA: Readonly<
  Record<string, Readonly<Record<string, RelationFieldMeta>>>
> = ${JSON.stringify(sortKeys(relations))};

/** Model -> scalar column naming one brand, or a list of brands. */
export const PRISMA_BRAND_COLUMNS: Readonly<
  Record<string, Readonly<Record<string, BrandColumnKind>>>
> = ${JSON.stringify(sortKeys(brandColumns))};

/** Model -> database table, as raw SQL names it. */
export const PRISMA_TABLE_NAMES: Readonly<Record<string, string>> =
  ${JSON.stringify(sortKeys(tableNames))};
${FOOTER}`;
}

/**
 * `[model, cardinality]`, followed by the scalar on this model that holds the
 * related record and, when it is not `id`, the column it matches. The side of a
 * relation that holds no foreign key has neither.
 */
function relationMeta(line, fieldName, model, suffix) {
  const cardinality =
    suffix === '[]' ? 'list' : suffix === '?' ? 'optional' : 'required';
  const fields = splitList(line.match(PRISMA_RELATION_FIELDS_PATTERN)?.[1]);
  if (fields.length === 0) {
    return [model, cardinality];
  }
  const references = splitList(
    line.match(PRISMA_RELATION_REFERENCES_PATTERN)?.[1],
  );
  const conventional = fields.indexOf(`${fieldName}Id`);
  const position =
    conventional >= 0 ? conventional : Math.max(references.indexOf('id'), 0);
  return references[position] === 'id'
    ? [model, cardinality, fields[position]]
    : [model, cardinality, fields[position], references[position]];
}

function splitList(value) {
  return value ? value.split(',').map((entry) => entry.trim()) : [];
}

function sortKeys(record) {
  return Object.fromEntries(
    Object.keys(record)
      .sort()
      .map((key) => [key, record[key]]),
  );
}

const next = build();
writeFileSync(OUT, next);
const modelCount = (next.match(/^ {2}\w+: \{$/gm) || []).length;
console.log(`Wrote ${OUT} (${modelCount} models).`);
