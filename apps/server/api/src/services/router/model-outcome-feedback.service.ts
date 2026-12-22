import {
  computeOutcomeAdjustments,
  type ModelOutcomeTally,
} from '@api/services/router/model-outcome-feedback.util';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { ModelCategory } from '@genfeedai/contracts';
import { Prisma } from '@genfeedai/prisma';
import { LoggerService } from '@libs/logger/logger.service';
import {
  BrandGuardedMap,
  runHandledRawSql,
} from '@libs/prisma/brand-limit.context';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

/** Ingredient categories whose outcomes say how a routed model performs. */
const INGREDIENT_CATEGORY_BY_MODEL_CATEGORY: Partial<
  Record<ModelCategory, string>
> = {
  [ModelCategory.IMAGE]: 'IMAGE',
  [ModelCategory.VIDEO]: 'VIDEO',
};

const FEEDBACK_WINDOW_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_CACHED_CATEGORIES = 8;

interface TallyRow {
  failed: number;
  favorited: number;
  model: string;
  rejected: number;
  settled: number;
}

/**
 * What the platform's own runs say about each model: failures, rejected
 * outputs and favorites over the last 30 full UTC days, as a score nudge per
 * model for the router.
 *
 * Quote and run must pick the same model, so the window ends at the start of
 * the UTC day and is cached under that day: every pod reads the same days of
 * data all day, however late it computes them. The numbers are counts, never
 * content, and read across workspaces on purpose: they rate models.
 */
@Traced()
@Injectable()
export class ModelOutcomeFeedbackService {
  private readonly constructorName = String(this.constructor.name);
  private readonly cache = new BrandGuardedMap<
    string,
    { adjustments: Promise<Map<string, number>> }
  >();

  constructor(
    private readonly prisma: PrismaService,
    private readonly logger: LoggerService,
  ) {}

  /** Score adjustment per model key; empty when there is no usable signal. */
  async getAdjustments(
    category: ModelCategory,
    now: Date = new Date(),
  ): Promise<ReadonlyMap<string, number>> {
    const ingredientCategory = INGREDIENT_CATEGORY_BY_MODEL_CATEGORY[category];
    if (!ingredientCategory) {
      return new Map();
    }

    const until = new Date(now);
    until.setUTCHours(0, 0, 0, 0);
    const cacheKey = `${category}:${until.toISOString().slice(0, 10)}`;
    const cached = this.cache.get(cacheKey);
    if (cached) {
      return cached.adjustments;
    }

    const pending = this.load(ingredientCategory, until).catch(
      (error: unknown) => {
        // A failed read must not stay cached, and never blocks a routing call.
        this.cache.delete(cacheKey);
        this.logger.warn(`${this.constructorName} outcome read failed`, {
          category,
          error,
        });
        return new Map<string, number>();
      },
    );
    this.remember(cacheKey, pending);
    return pending;
  }

  private remember(key: string, value: Promise<Map<string, number>>): void {
    // One entry per category and day, so only yesterday's entries pile up.
    while (this.cache.size >= MAX_CACHED_CATEGORIES) {
      const oldest = this.cache.keys().next().value;
      if (oldest === undefined) break;
      this.cache.delete(oldest);
    }
    this.cache.set(key, { adjustments: value });
  }

  private async load(
    ingredientCategory: string,
    until: Date,
  ): Promise<Map<string, number>> {
    const since = new Date(until.getTime() - FEEDBACK_WINDOW_DAYS * DAY_MS);
    // Platform-wide counts per model, no tenant content: they rate the models.
    // sql-risk-audit: ignore raw-sql-review -- One grouped scan bounded by the createdAt window (ingredients_deleted_category_created_at_idx); one row per model.
    // tenant-scope-ignore: platform-wide per-model outcome counts; no organization data leaves the query
    const rows = await runHandledRawSql('organization-wide', () =>
      this.prisma.$queryRaw<TallyRow[]>(Prisma.sql`
      SELECT "modelUsed" AS model,
        count(*) FILTER (WHERE status::text IN ('GENERATED', 'VALIDATED', 'REJECTED', 'FAILED'))::int AS settled,
        count(*) FILTER (WHERE status::text = 'FAILED')::int AS failed,
        count(*) FILTER (WHERE status::text = 'REJECTED')::int AS rejected,
        count(*) FILTER (WHERE "isFavorite" = true AND status::text IN ('GENERATED', 'VALIDATED'))::int AS favorited
      FROM ingredients
      WHERE "isDeleted" = false
        AND category::text = ${ingredientCategory}
        AND "isDraftRender" = false
        AND "modelUsed" IS NOT NULL
        AND "createdAt" >= ${since}
        AND "createdAt" < ${until}
      GROUP BY "modelUsed"
    `),
    );

    const tallies = new Map<string, ModelOutcomeTally>(
      rows.map((row) => [
        row.model,
        {
          failed: row.failed,
          favorited: row.favorited,
          rejected: row.rejected,
          settled: row.settled,
        },
      ]),
    );
    return computeOutcomeAdjustments(tallies);
  }
}
