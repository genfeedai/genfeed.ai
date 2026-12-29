import { readFileSync } from 'node:fs';
import path from 'node:path';
import {
  buildArtifactContentDigest,
  projectPostArtifactMaterial,
} from '@api/agent-artifacts/agent-artifact-material.util';
import { learningPublicationPostScalarSelect } from '@api/collections/content-learning/services/learning-publication-source.types';
import {
  POST_DIGEST_COLUMNS,
  POST_FIELD_RULES,
  POST_PUBLISH_GUARDED_KEYS,
} from '@api/collections/posts/constants/post-field-rules.constant';
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';

/**
 * One declaration decides what an approval is bound to and which edits are
 * refused while it executes (#11697). The properties below hold for every
 * column of the real `Post` model, so a column added without thought fails
 * here with its name.
 */

const COLUMNS = Object.keys(POST_FIELD_RULES) as Array<
  keyof typeof POST_FIELD_RULES
>;
const MATERIAL = COLUMNS.filter((column) => POST_FIELD_RULES[column].material);
const NOT_MATERIAL = COLUMNS.filter(
  (column) => !POST_FIELD_RULES[column].material && column !== 'id',
);
const WRITABLE = COLUMNS.filter((column) => POST_FIELD_RULES[column].writable);

/** The three lists as they were kept by hand before the single declaration. */
const LEGACY_DIGEST_COLUMNS = [
  'brandId',
  'category',
  'credentialId',
  'description',
  'entityArticleId',
  'entityIngredientId',
  'entityModel',
  'groupId',
  'id',
  'isRepeat',
  'isShareToFeedSelected',
  'label',
  'maxRepeats',
  'nextScheduledDate',
  'order',
  'originalPostId',
  'parentId',
  'platform',
  'publishIntent',
  'quoteTweetId',
  'repeatDaysOfWeek',
  'repeatEndDate',
  'repeatFrequency',
  'repeatInterval',
  'scheduleSlot',
  'scheduledDate',
  'targetAttachments',
  'targetSettings',
  'timezone',
  'variantId',
];
const LEGACY_GUARDED_KEYS = new Set([
  'category',
  'credentialId',
  'description',
  'format',
  'ingredients',
  'isRepeat',
  'isShareToFeedSelected',
  'label',
  'maxRepeats',
  'parentId',
  'platform',
  'publishIntent',
  'repeatDaysOfWeek',
  'repeatEndDate',
  'repeatFrequency',
  'repeatInterval',
  'scheduledDate',
  'tags',
  'targetExecutionState',
  'timezone',
  'visibility',
]);

const valueArbitrary = fc.oneof(
  fc.constant(null),
  fc.string({ maxLength: 12 }),
  fc.integer({ max: 50, min: 0 }),
  fc.boolean(),
);

/** A post as the digest reads it: every column holds some stored value. */
const postArbitrary = fc.tuple(...COLUMNS.map(() => valueArbitrary)).map(
  (values): Record<string, unknown> => ({
    ...Object.fromEntries(
      COLUMNS.map((column, index) => [column, values[index]]),
    ),
    ingredients: [],
  }),
);

/** A value no column treats as "not set", so an edit to it is always visible. */
const editedValue = (n: number) => `edited-${n}`;

const FIXED = { numRuns: 300, seed: 11697 };
const RANDOM = { numRuns: 300 };

function digestOf(
  post: Record<string, unknown>,
  columns?: readonly string[],
): string {
  const material = projectPostArtifactMaterial(post);
  if (!columns) return buildArtifactContentDigest(material);
  // The pre-declaration digest: only the hand-kept column list.
  return buildArtifactContentDigest({
    ...Object.fromEntries(columns.map((column) => [column, post[column]])),
    ingredients: material.ingredients,
  });
}

describe.each([
  ['a fixed seed', FIXED],
  ['a random seed', RANDOM],
])('post field rules (%s)', (_name, params) => {
  it('does not change the digest when only a non-material field is edited', () => {
    fc.assert(
      fc.property(
        postArbitrary,
        fc.constantFrom(...NOT_MATERIAL),
        fc.nat(),
        (post, column, n) => {
          const edited = { ...post, [column]: editedValue(n) };

          expect(digestOf(edited), column).toBe(digestOf(post));
        },
      ),
      params,
    );
  });

  it('changes the digest when any material field is edited', () => {
    fc.assert(
      fc.property(
        postArbitrary,
        fc.constantFrom(...MATERIAL),
        fc.nat(),
        (post, column, n) => {
          const edited = { ...post, [column]: editedValue(n) };
          fc.pre(post[column] !== editedValue(n));

          expect(digestOf(edited), column).not.toBe(digestOf(post));
        },
      ),
      params,
    );
  });

  it('refuses, while a publish executes, every writable edit that changes the digest', () => {
    fc.assert(
      fc.property(
        postArbitrary,
        fc.subarray(WRITABLE, { minLength: 1 }),
        fc.nat(),
        (post, columns, n) => {
          const edited = {
            ...post,
            ...Object.fromEntries(
              columns.map((column) => [column, editedValue(n)]),
            ),
          };
          const changesDigest = digestOf(edited) !== digestOf(post);
          const isGuarded = columns.some((column) =>
            POST_PUBLISH_GUARDED_KEYS.has(column),
          );

          expect(
            !changesDigest || isGuarded,
            `${columns.join(', ')} changes the digest but is not refused`,
          ).toBe(true);
        },
      ),
      params,
    );
  });
});

describe('the lists before the single declaration', () => {
  const material = (column: string) =>
    POST_FIELD_RULES[column as keyof typeof POST_FIELD_RULES].material;

  it('missed an edit to visibility, format or threadDelayMinutes (replay)', () => {
    const outcome = fc.check(
      fc.property(
        postArbitrary,
        fc.constantFrom(...MATERIAL),
        fc.nat(),
        (post, column, n) => {
          fc.pre(post[column] !== editedValue(n));
          const edited = { ...post, [column]: editedValue(n) };

          return (
            digestOf(edited, LEGACY_DIGEST_COLUMNS) !==
            digestOf(post, LEGACY_DIGEST_COLUMNS)
          );
        },
      ),
      { seed: 11697 },
    );

    expect(outcome.failed).toBe(true);
    const column = (outcome.counterexample as unknown[])[1] as string;
    expect([
      'entityNewsletterId',
      'format',
      'threadDelayMinutes',
      'visibility',
    ]).toContain(column);
  });

  it('let a digest change through unguarded for targetSettings and its siblings (replay)', () => {
    const outcome = fc.check(
      fc.property(fc.constantFrom(...WRITABLE.filter(material)), (column) =>
        LEGACY_GUARDED_KEYS.has(column),
      ),
      { seed: 11697 },
    );

    expect(outcome.failed).toBe(true);
    const unguarded = WRITABLE.filter(material).filter(
      (column) => !LEGACY_GUARDED_KEYS.has(column),
    );
    expect(unguarded).toEqual(
      expect.arrayContaining([
        'brandId',
        'quoteTweetId',
        'targetAttachments',
        'targetSettings',
      ]),
    );
  });

  it('are all covered now: every writable material field is guarded', () => {
    for (const column of WRITABLE.filter(material)) {
      expect(POST_PUBLISH_GUARDED_KEYS.has(column), column).toBe(true);
    }
  });
});

describe('the columns of the post table', () => {
  it('leave what the network says about a removed post to the collector', () => {
    expect(WRITABLE).not.toContain('missingFromPlatformSince');
    expect(WRITABLE).not.toContain('removedFromPlatformAt');
  });

  it('leave the count of failed collections to the collector', () => {
    expect(WRITABLE).not.toContain('analyticsFailureCount');
  });
});

describe('the learning publication reader', () => {
  it('selects every column the digest reads, so a change to one is seen', () => {
    const selected = new Set(Object.keys(learningPublicationPostScalarSelect));

    expect(
      POST_DIGEST_COLUMNS.filter((column) => !selected.has(column)),
    ).toEqual([]);
  });
});

describe('the Prisma Post model', () => {
  it('has exactly the columns that are classified', () => {
    const schema = readFileSync(
      path.resolve(
        import.meta.dirname,
        '../../../../../../../packages/prisma/prisma/schema.prisma',
      ),
      'utf8',
    );
    const models = new Set(
      [...schema.matchAll(/^model (\w+) \{/gmu)].map((match) => match[1]),
    );
    const block = /^model Post \{([\s\S]*?)^\}/mu.exec(schema)?.[1] ?? '';
    const columns = block
      .split('\n')
      .map((line) => line.split('//')[0]?.trim() ?? '')
      .filter((line) => line && !line.startsWith('@@'))
      .map((line) => /^(\w+)\s+(\w+)/u.exec(line))
      .filter((match): match is RegExpExecArray => match !== null)
      .filter((match) => !models.has(match[2] as string))
      .map((match) => match[1]);

    expect([...COLUMNS].sort()).toEqual([...columns].sort());
  });
});
