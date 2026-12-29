import type { IngredientDocument } from '@api/collections/ingredients/schemas/ingredient.schema';
import {
  IngredientPerformanceService,
  type LibraryListQuery,
  resolvePerformanceScope,
} from '@api/collections/ingredients/services/ingredient-performance.service';
import type { IngredientsService } from '@api/collections/ingredients/services/ingredients.service';
import type { WinnerClassificationService } from '@api/collections/outliers/services/winner-classification.service';
import type { CacheService } from '@api/services/cache/cache.service';
import { LIBRARY_PERFORMANCE_SORT } from '@genfeedai/contracts/constants';
import type { IWinnerPost } from '@genfeedai/contracts/interfaces';
import { asPrismaService } from '@libs/prisma/prisma.mock';

const ORG = 'org-a';
const SCOPE = { brandId: 'brand-a', organizationId: ORG };

type IdCondition = { id?: { in?: string[]; notIn?: string[] } };

function winner(postId: string, ratio: number): IWinnerPost {
  return {
    evidence: [
      {
        baseline: 100,
        ratio,
        sampleSize: 8,
        signal: 'views',
        tier: ratio >= 10 ? 'breakout' : 'outlier',
        value: ratio * 100,
      },
    ],
    platform: 'instagram',
    postId,
  } as IWinnerPost;
}

/** A Library of `assetIds`, newest first, and the posts its assets went out in. */
function createService(
  assetIds: string[],
  winners: IWinnerPost[],
  links: { ingredientId: string; postId: string }[],
) {
  const ingredients = {
    findAll: async (
      { where }: { where: { AND: IdCondition[] } },
      options: { limit?: number; page?: number; pagination?: boolean },
    ) => {
      const matched = assetIds.filter((id) =>
        where.AND.every(
          (condition) =>
            (!condition.id?.in || condition.id.in.includes(id)) &&
            !condition.id?.notIn?.includes(id),
        ),
      );
      const { limit = 20, page = 1 } = options;
      const docs =
        options.pagination === false
          ? matched
          : matched.slice((page - 1) * limit, page * limit);
      return { docs: docs.map((id) => ({ id })), totalDocs: matched.length };
    },
  };
  return new IngredientPerformanceService(
    asPrismaService({
      postIngredient: {
        findMany: async ({
          where,
        }: {
          where: { organizationId: string; postId: { in: string[] } };
        }) =>
          where.organizationId === ORG
            ? links.filter(({ postId }) => where.postId.in.includes(postId))
            : [],
      },
    }),
    {
      classifyAll: async (query: { organizationId: string }) =>
        query.organizationId === ORG ? winners : [],
    } as unknown as WinnerClassificationService,
    ingredients as unknown as IngredientsService,
    {
      getOrSet: (_key: string, read: () => Promise<unknown>) => read(),
    } as unknown as CacheService,
  );
}

const query = {
  include: {},
  orderBy: [{ createdAt: 'desc' }],
  where: { AND: [] },
} as LibraryListQuery;

const readPage = async (
  service: IngredientPerformanceService,
  page: number,
  limit: number,
) => {
  const result = await service.findSortedPage(
    query,
    { limit, page, sort: LIBRARY_PERFORMANCE_SORT },
    SCOPE,
  );
  return {
    ...result,
    ids: result?.docs.map((doc: IngredientDocument) => doc.id),
  };
};

describe('IngredientPerformanceService', () => {
  it('marks every asset of a winning post with its strongest result', async () => {
    const service = createService(
      ['a', 'b', 'c'],
      [winner('big', 12), winner('small', 4)],
      [
        { ingredientId: 'a', postId: 'small' },
        { ingredientId: 'a', postId: 'big' },
        { ingredientId: 'b', postId: 'small' },
      ],
    );

    const { docs } = await service.attachToPage(
      { docs: [{ id: 'a' }, { id: 'b' }, { id: 'c' }] },
      SCOPE,
    );

    expect(docs.map((doc) => doc.performance)).toEqual([
      expect.objectContaining({ postId: 'big', ratio: 12, tier: 'breakout' }),
      expect.objectContaining({ postId: 'small', ratio: 4, tier: 'outlier' }),
      null,
    ]);
  });

  it('says nothing about results to a caller without a scope', async () => {
    const service = createService(
      ['a'],
      [winner('big', 12)],
      [{ ingredientId: 'a', postId: 'big' }],
    );

    const { docs } = await service.attachToPage(
      { docs: [{ id: 'a' }] },
      undefined,
    );

    expect(docs).toEqual([{ id: 'a' }]);
    await expect(
      service.findSortedPage(
        query,
        { sort: LIBRARY_PERFORMANCE_SORT },
        undefined,
      ),
    ).resolves.toBeUndefined();
  });

  it('leaves every other sort to the normal list read', async () => {
    await expect(
      createService(['a'], [], []).findSortedPage(
        query,
        { sort: 'createdAt: -1' },
        SCOPE,
      ),
    ).resolves.toBeUndefined();
  });

  it.each([1, 2, 3, 4, 10])(
    'pages winners first, then the rest, without a gap or repeat (%i a page)',
    async (limit) => {
      const service = createService(
        ['new', 'weak', 'mid', 'strong', 'older', 'old', 'oldest'],
        [winner('p1', 12), winner('p2', 5), winner('p3', 3)],
        [
          { ingredientId: 'strong', postId: 'p1' },
          { ingredientId: 'weak', postId: 'p2' },
          // Trashed or filtered out: it wins, but this list does not hold it.
          { ingredientId: 'not-listed', postId: 'p3' },
        ],
      );

      const ids: string[] = [];
      let page = 1;
      let hasNextPage = true;
      while (hasNextPage) {
        const result = await readPage(service, page, limit);
        expect(result.totalDocs).toBe(7);
        ids.push(...(result.ids ?? []));
        hasNextPage = result.hasNextPage === true;
        page += 1;
      }

      expect(ids).toEqual([
        'strong',
        'weak',
        'new',
        'mid',
        'older',
        'old',
        'oldest',
      ]);
    },
  );
});

describe('resolvePerformanceScope', () => {
  it('scopes a member to the organization and the brand they asked for', () => {
    expect(resolvePerformanceScope({}, ORG, 'brand-a')).toEqual(SCOPE);
  });

  it('spans every brand when the list is not narrowed to one', () => {
    expect(resolvePerformanceScope({}, ORG, { not: null })).toEqual({
      brandId: undefined,
      organizationId: ORG,
    });
  });

  it('gives API keys and the all-organizations view no results', () => {
    expect(
      resolvePerformanceScope({ isApiKey: true }, ORG, 'brand-a'),
    ).toBeUndefined();
    expect(resolvePerformanceScope({}, undefined, 'brand-a')).toBeUndefined();
  });
});
