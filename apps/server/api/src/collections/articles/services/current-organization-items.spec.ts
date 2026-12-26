import type { AuthenticatedUser } from '@api/auth/interfaces/authenticated-user.interface';
import { ArticlesTransformationsController } from '@api/collections/articles/controllers/transformations/articles-transformations.controller';
import { ArticleInsightsService } from '@api/collections/articles/services/article-insights.service';
import { ArticleRemixService } from '@api/collections/articles/services/article-remix.service';
import { ArticleVersionService } from '@api/collections/articles/services/article-version.service';
import { ArticlesService } from '@api/collections/articles/services/articles.service';
import { applyPublishStateTransition } from '@api/collections/articles/utils/article-revision-write.util';
import { PromptsController } from '@api/collections/prompts/controllers/prompts.controller';
import { PromptTransformationService } from '@api/collections/prompts/services/prompt-transformation.service';

type Where = Record<string, unknown>;

/** Works in organization B now; made the `a-mine` record while in A. */
const user: AuthenticatedUser = {
  brandId: 'brand-b',
  id: 'user-1',
  isSuperAdmin: false,
  organizationId: 'org-b',
  userId: 'user-1',
};

const FOREIGN = '550e8400-e29b-41d4-a716-446655440001';
const CURRENT = '550e8400-e29b-41d4-a716-446655440002';
const rows = [
  { id: FOREIGN, organizationId: 'org-a', userId: 'user-1' },
  { id: CURRENT, organizationId: 'org-b', userId: 'user-3' },
];

const OWNER_FIELDS = ['id', 'organizationId', 'userId'] as const;

/** Applies the ownership part of a Prisma filter to the made-up rows. */
function matches(row: (typeof rows)[number], where: Where): boolean {
  const or = where.OR as Where[] | undefined;
  return (
    (!or || or.some((part) => matches(row, part))) &&
    OWNER_FIELDS.every(
      (field) => where[field] === undefined || where[field] === row[field],
    )
  );
}

/** Records which rows a lookup handed to the code under test. */
function table() {
  const read: string[] = [];
  const find = async (where: Where) => {
    const row = rows.find((candidate) => matches(candidate, where));
    if (row) read.push(row.id);
    return (row ?? null) as never;
  };
  return { find, read };
}

const prototypeOf = <T>(type: { prototype: T }, fields: object = {}): T =>
  Object.assign(Object.create(type.prototype as object), fields) as T;

const logger = {
  debug: () => undefined,
  error: () => undefined,
  log: () => undefined,
};

type Finder = ReturnType<typeof table>['find'];

const actions: [string, (id: string, find: Finder) => unknown][] = [
  [
    'remixes an article',
    (id, find) =>
      prototypeOf(ArticleRemixService, { logger }).createRemix(
        id,
        'user-1',
        'org-b',
        'brand-b',
        undefined,
        find,
        async () => ({ id: 'remix' }) as never,
      ),
  ],
  [
    'lists the versions of an article',
    (id, find) =>
      prototypeOf(ArticleVersionService, { logger }).getArticleVersions(
        id,
        'user-1',
        'org-b',
        'brand-b',
        find,
      ),
  ],
  [
    'restores a version of an article',
    (id, find) =>
      prototypeOf(ArticleVersionService, { logger }).restoreArticleVersion(
        id,
        'prompt-1',
        'user-1',
        'org-b',
        find,
        async () => ({}) as never,
      ),
  ],
  [
    'analyzes the virality of an article',
    (id, find) =>
      prototypeOf(ArticleInsightsService, { logger }).analyzeVirality(
        id,
        'org-b',
        find,
        async () => ({}) as never,
      ),
  ],
  [
    'turns an article into a thread',
    (id, find) =>
      prototypeOf(ArticlesService, {
        articlesContentService: { convertToTwitterThread: async () => ({}) },
        findOne: find,
        publicArticleScope: {},
      }).convertToTwitterThread(id, 'org-b'),
  ],
  [
    'reviews an article',
    (id, find) =>
      prototypeOf(ArticlesService, { findOne: find })[
        'loadArticleReviewContext'
      ](id, 'user-1', 'org-b'),
  ],
  [
    'reads the publish date of an article',
    (id, find) =>
      applyPublishStateTransition(find, {
        id,
        organizationId: 'org-b',
        updateData: {},
      }),
  ],
  [
    'prepares an image for an article',
    (id, find) =>
      prototypeOf(ArticlesTransformationsController, {
        articlesService: { findOne: find },
      }).generateImageFromArticle(id, {}, user),
  ],
  [
    'prepares a video for an article',
    (id, find) =>
      prototypeOf(ArticlesTransformationsController, {
        articlesService: { findOne: find },
      }).generateVideoFromArticle(id, {}, user),
  ],
  [
    'updates a prompt',
    (id, find) =>
      prototypeOf(PromptsController, {
        promptsService: {
          findOne: async () => null,
          findOneSelect: find,
          patch: async () => ({}),
        },
      }).update({} as never, id, {}, user),
  ],
  [
    'uses a brand while parsing a prompt',
    (id, find) =>
      prototypeOf(PromptTransformationService, {
        brandsService: { findOne: find },
      }).parse({ brandId: id, original: 'A mountain' } as never, user),
  ],
];

describe('single records of the current organization', () => {
  it.each(actions)('%s only in its own organization', async (_name, run) => {
    const { find, read } = table();
    // Work after the lookup has no services here; only the lookup counts.
    const attempt = async (id: string) => {
      try {
        await run(id, find);
      } catch {
        // The refused or unfinished action is not what this checks.
      }
    };

    await attempt(FOREIGN);
    expect(read).toEqual([]);

    await attempt(CURRENT);
    expect(new Set(read)).toEqual(new Set([CURRENT]));
  });
});
