import { youtubeExclusionKeySuffix } from '@api/action-origin/youtube-app-only.policy';
import type { AuthenticatedUser } from '@api/auth/interfaces/authenticated-user.interface';
import type { IngredientDocument } from '@api/collections/ingredients/schemas/ingredient.schema';
import { IngredientsService } from '@api/collections/ingredients/services/ingredients.service';
import { WinnerClassificationService } from '@api/collections/outliers/services/winner-classification.service';
import { CacheService } from '@api/services/cache/cache.service';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import type { AggregatePaginateResult } from '@api/types/aggregate-paginate-result';
import { LIBRARY_PERFORMANCE_SORT } from '@genfeedai/contracts/constants';
import type { IIngredientPerformance } from '@genfeedai/contracts/interfaces';
import type { Prisma } from '@genfeedai/prisma';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

/** Post stats are collected a few times a day, so a short reuse stays fresh. */
const WINNING_ASSETS_TTL_SECONDS = 300;

export interface IngredientPerformanceScope {
  /** Omitted: every brand in the organization. */
  brandId?: string | undefined;
  organizationId: string;
}

export interface LibraryListQuery {
  include: Prisma.IngredientInclude;
  orderBy: unknown;
  where: Record<string, unknown> & { AND: unknown[] };
}

interface WinningAsset extends IIngredientPerformance {
  ingredientId: string;
}

/**
 * Whose winning posts a Library read may show. Results are for members in the
 * app: a media-scoped API key never reads them, and neither does the operator
 * view across every organization (no `organizationId`).
 */
export function resolvePerformanceScope(
  user: Pick<AuthenticatedUser, 'isApiKey'>,
  organizationId: string | undefined,
  brandFilter: unknown,
): IngredientPerformanceScope | undefined {
  if (!organizationId || user.isApiKey) return undefined;
  return {
    brandId: typeof brandFilter === 'string' ? brandFilter : undefined,
    organizationId,
  };
}

/**
 * Which Library assets were used in a winning post. "Winning" is the one rule
 * Analytics uses (`WinnerClassificationService`), so an asset is marked here
 * exactly when its post is listed there. Every picture of a winning carousel
 * is marked: the platforms report results per post, not per picture.
 */
@Traced()
@Injectable()
export class IngredientPerformanceService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly winners: WinnerClassificationService,
    private readonly ingredients: IngredientsService,
    private readonly cache: CacheService,
  ) {}

  /** Puts `performance` on every asset of a list page. */
  async attachToPage<T extends { id: string }>(
    page: { docs: T[] },
    scope: IngredientPerformanceScope | undefined,
  ): Promise<{
    docs: (T & { performance?: IIngredientPerformance | null })[];
  }> {
    if (!scope || page.docs.length === 0) return page;
    const byAsset = new Map(
      (await this.readWinningAssets(scope)).map(
        ({ ingredientId, ...performance }) => [ingredientId, performance],
      ),
    );
    return {
      ...page,
      docs: page.docs.map((doc) => ({
        ...doc,
        performance: byAsset.get(doc.id) ?? null,
      })),
    };
  }

  /**
   * One page of the "Best performing" order: assets of winning posts first,
   * strongest first, then the rest of the list in its own order. `undefined`
   * for any other sort, or for a caller without a scope.
   */
  async findSortedPage(
    query: LibraryListQuery,
    options: { limit?: number; page?: number; sort?: string },
    scope: IngredientPerformanceScope | undefined,
  ): Promise<AggregatePaginateResult<IngredientDocument> | undefined> {
    if (!scope || options.sort !== LIBRARY_PERFORMANCE_SORT) return undefined;
    const limit = options.limit ?? 20;
    const page = options.page ?? 1;
    const skip = (page - 1) * limit;

    const rankedIds = (await this.readWinningAssets(scope)).map(
      (asset) => asset.ingredientId,
    );
    const listed = new Set(
      (
        await this.ingredients.findAll(
          {
            select: { id: true },
            where: this.narrow(query, { id: { in: rankedIds } }),
          },
          { pagination: false },
          false,
        )
      ).docs.map((doc) => doc.id),
    );
    const winnerIds = rankedIds.filter((id) => listed.has(id));
    const pageWinnerIds = winnerIds.slice(skip, skip + limit);

    const rest = await this.readRest(
      query,
      winnerIds,
      Math.max(0, skip - winnerIds.length),
      limit,
    );
    const pageIds = [...pageWinnerIds, ...rest.ids].slice(0, limit);
    const { docs } = await this.ingredients.findAll(
      {
        include: query.include,
        where: this.narrow(query, { id: { in: pageIds } }),
      },
      { pagination: false },
      false,
    );
    const byId = new Map(docs.map((doc) => [doc.id, doc]));
    const totalDocs = winnerIds.length + rest.total;
    const totalPages = Math.ceil(totalDocs / limit);
    const hasNextPage = page < totalPages;
    return {
      docs: pageIds.flatMap((id) => byId.get(id) ?? []),
      hasNextPage,
      hasPrevPage: page > 1,
      limit,
      nextPage: hasNextPage ? page + 1 : null,
      page,
      pagingCounter: skip + 1,
      prevPage: page > 1 ? page - 1 : null,
      totalDocs,
      totalPages,
    };
  }

  /**
   * Up to `limit` ids after the winners, from `skip`. The list reads whole
   * pages, so an offset that falls inside one takes the end of it and the
   * start of the next.
   */
  private async readRest(
    query: LibraryListQuery,
    winnerIds: string[],
    skip: number,
    limit: number,
  ): Promise<{ ids: string[]; total: number }> {
    const input = {
      orderBy: query.orderBy,
      select: { id: true },
      where: this.narrow(query, { id: { notIn: winnerIds } }),
    };
    const firstPage = Math.floor(skip / limit) + 1;
    const offset = skip % limit;
    const [first, second] = await Promise.all(
      [firstPage, ...(offset > 0 ? [firstPage + 1] : [])].map((page) =>
        this.ingredients.findAll(input, { limit, page }, false),
      ),
    );
    return {
      ids: [...first.docs, ...(second?.docs ?? [])]
        .slice(offset, offset + limit)
        .map((doc) => doc.id),
      total: first.totalDocs,
    };
  }

  private narrow(
    { where }: LibraryListQuery,
    condition: Prisma.IngredientWhereInput,
  ): Record<string, unknown> {
    return { ...where, AND: [...where.AND, condition] };
  }

  /** Each asset once, with its strongest winning post, strongest first. */
  private readWinningAssets({
    brandId,
    organizationId,
  }: IngredientPerformanceScope): Promise<WinningAsset[]> {
    return this.cache.getOrSet(
      `ingredients:winning:org:${organizationId}:brand:${brandId ?? 'all'}${youtubeExclusionKeySuffix()}`,
      async () => {
        const winners = await this.winners.classifyAll({
          ...(brandId ? { brandId } : {}),
          organizationId,
        });
        if (winners.length === 0) return [];
        // sql-risk-audit: ignore unbounded-read -- Bounded by the winning posts, each with a handful of media rows.
        const links = await this.prisma.postIngredient.findMany({
          orderBy: { position: 'asc' },
          select: { ingredientId: true, postId: true },
          where: {
            organizationId,
            postId: { in: [...new Set(winners.map(({ postId }) => postId))] },
          },
        });
        const assetsByPost = new Map<string, string[]>();
        for (const { ingredientId, postId } of links) {
          assetsByPost.set(postId, [
            ...(assetsByPost.get(postId) ?? []),
            ingredientId,
          ]);
        }
        const assets = new Map<string, WinningAsset>();
        for (const { evidence, platform, postId } of winners) {
          const [best] = evidence;
          if (!best) continue;
          for (const ingredientId of assetsByPost.get(postId) ?? []) {
            if (assets.has(ingredientId)) continue;
            assets.set(ingredientId, {
              ingredientId,
              platform,
              postId,
              ratio: best.ratio,
              signal: best.signal,
              tier: best.tier,
            });
          }
        }
        return [...assets.values()];
      },
      { brandId, ttl: WINNING_ASSETS_TTL_SECONDS },
    );
  }
}
