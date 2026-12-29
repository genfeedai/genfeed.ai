import {
  CREDIT_USAGE_AMOUNT_SQL,
  CREDIT_USAGE_FILTER_SQL,
} from '@api/collections/credits/services/credit-usage.util';
import {
  type NumericSqlValue,
  toNumber,
} from '@api/endpoints/admin/economics/economics-report.util';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import {
  IngredientCategory,
  IngredientStatus,
  PersistedReviewDecision,
} from '@genfeedai/contracts';
import type { IOutputQualityReport } from '@genfeedai/contracts/interfaces';
import { Prisma } from '@genfeedai/prisma';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

const DAY_MS = 86_400_000;
const DEFAULT_WINDOW_DAYS = 28;

/** The kinds of file a person asks a model for; edits and uploads are left out. */
const MEASURED_CATEGORIES = [
  IngredientCategory.IMAGE,
  IngredientCategory.VIDEO,
  IngredientCategory.AVATAR,
  IngredientCategory.VOICE,
  IngredientCategory.AUDIO,
  IngredientCategory.MUSIC,
];

/** A result the person saw, whether or not they kept it. */
const DELIVERED_STATUSES = [
  IngredientStatus.GENERATED,
  IngredientStatus.VALIDATED,
  IngredientStatus.REJECTED,
  IngredientStatus.ARCHIVED,
];

interface TextWeekRow {
  approved: NumericSqlValue;
  approvedComparable: NumericSqlValue;
  approvedUnedited: NumericSqlValue;
  reviewed: NumericSqlValue;
  weekStart: string;
}

interface MediaWeekRow {
  approved: NumericSqlValue;
  category: string;
  checked: NumericSqlValue;
  failed: NumericSqlValue;
  failedThenApproved: NumericSqlValue;
  generated: NumericSqlValue;
  remade: NumericSqlValue;
  weekStart: string;
}

interface FailureReasonRow {
  category: string;
  check: string;
  files: NumericSqlValue;
}

interface CreditsWeekRow {
  creditsUsed: NumericSqlValue;
  weekStart: string;
}

/** Null when there is nothing to divide by, so an empty week never reads as 0%. */
function share(part: number, whole: number): number | null {
  return whole > 0 ? Math.round((part / whole) * 1000) / 1000 : null;
}

/** The Monday a UTC timestamp column falls in. */
function weekOf(column: Prisma.Sql): Prisma.Sql {
  return Prisma.sql`to_char(date_trunc('week', ${column}), 'YYYY-MM-DD')`;
}

/** One brief text, ignoring case and spacing (`normalizeBriefPrompt` in SQL). */
function briefText(column: Prisma.Sql): Prisma.Sql {
  return Prisma.sql`NULLIF(lower(btrim(regexp_replace(${column}, '\\s+', ' ', 'g'))), '')`;
}

/**
 * How often what Genfeed makes is used as it came, so a change to the output
 * checks can be judged by its effect. Everything is read from records that
 * already exist: review decisions, the generated text kept on the receipt, the
 * brief of each file and the automatic check's verdict. A file made again is
 * recognized by its brief, not by a stored link, which is why past weeks can be
 * measured too. Read-only.
 */
@Traced()
@Injectable()
export class OutputQualityService {
  constructor(private readonly prisma: PrismaService) {}

  async getReport(
    windowDays = DEFAULT_WINDOW_DAYS,
    now = new Date(),
  ): Promise<IOutputQualityReport> {
    const since = new Date(now.getTime() - windowDays * DAY_MS);
    const [text, media, failureReasons, credits] = await Promise.all([
      this.readText(since, now),
      this.readMedia(since, now),
      this.readFailureReasons(since, now),
      this.readCredits(since, now),
    ]);
    const approvedPosts = new Map(
      text.map((week) => [week.weekStart, week.approved]),
    );
    return {
      credits: credits.map((row) => {
        const creditsUsed = toNumber(row.creditsUsed);
        const approved = approvedPosts.get(row.weekStart) ?? 0;
        return {
          approvedPosts: approved,
          creditsPerApprovedPost:
            approved > 0
              ? Math.round((creditsUsed / approved) * 10) / 10
              : null,
          creditsUsed,
          weekStart: row.weekStart,
        };
      }),
      failureReasons: failureReasons.map((row) => ({
        ...row,
        files: toNumber(row.files),
      })),
      generatedAt: now.toISOString(),
      media,
      since: since.toISOString(),
      text,
      windowDays,
    };
  }

  /** Reviewed posts; a thread counts once, by its first post. */
  private async readText(
    since: Date,
    until: Date,
  ): Promise<IOutputQualityReport['text']> {
    // tenant-scope-ignore: platform-wide operator aggregate; counts only
    // sql-risk-audit: ignore raw-sql-review -- Operator aggregate over a window of at most 90 days, rate limited to operators; the receipt is joined by primary key and organization, and only counts are returned.
    const rows = await this.prisma.$queryRaw<TextWeekRow[]>(Prisma.sql`
      SELECT "weekStart",
        COUNT(*) AS "reviewed",
        COUNT(*) FILTER (WHERE "isApproved") AS "approved",
        COUNT(*) FILTER (WHERE "isApproved" AND "generatedHash" IS NOT NULL) AS "approvedComparable",
        COUNT(*) FILTER (WHERE "isApproved" AND "generatedHash" = "currentHash") AS "approvedUnedited"
      FROM (
        SELECT ${weekOf(Prisma.sql`p."reviewedAt"`)} AS "weekStart",
          p."reviewDecision"::text = ${PersistedReviewDecision.APPROVED} AS "isApproved",
          CASE WHEN r."projection"->'artifact'->>'id' = p."id"
            THEN r."projection"->'artifact'->>'version' END AS "generatedHash",
          'sha256:' || encode(sha256(convert_to(p."description", 'UTF8')), 'hex') AS "currentHash"
        FROM "posts" p
        LEFT JOIN "branded_generation_receipts" r
          ON r."id" = p."brandedReceiptId" AND r."organizationId" = p."organizationId"
        WHERE p."reviewedAt" >= ${since} AND p."reviewedAt" < ${until}
          AND p."reviewDecision" IS NOT NULL
          AND p."parentId" IS NULL
      ) reviewed
      GROUP BY "weekStart"
      ORDER BY "weekStart"`);
    return rows.map((row) => {
      const approvedComparable = toNumber(row.approvedComparable);
      const approvedUnedited = toNumber(row.approvedUnedited);
      return {
        approved: toNumber(row.approved),
        approvedComparable,
        approvedUnedited,
        approvedUneditedShare: share(approvedUnedited, approvedComparable),
        reviewed: toNumber(row.reviewed),
        weekStart: row.weekStart,
      };
    });
  }

  /**
   * Files that reached the person. One counts as made again when the same
   * person asked for the same brief in the same brand within a day of this
   * result being ready. Asking after it was ready is what tells a second try
   * from the other variations of one request. Trashed files count: throwing the
   * first one away is the usual way to make it again.
   */
  private async readMedia(
    since: Date,
    until: Date,
  ): Promise<IOutputQualityReport['media']> {
    // tenant-scope-ignore: platform-wide operator aggregate; counts only
    // sql-risk-audit: ignore raw-sql-review -- Operator aggregate over a window of at most 90 days on ingredients_deleted_created_at_idx, rate limited to operators; the self-join runs inside that window and matches organization, brand and user.
    const rows = await this.prisma.$queryRaw<MediaWeekRow[]>(Prisma.sql`
      WITH made AS MATERIALIZED (
        SELECT i."id", i."organizationId", i."brandId", i."userId",
          i."category", i."status", i."createdAt",
          i."generationCompletedAt" AS "readyAt",
          i."generationHarness"->'judge'->>'state' AS "verdict",
          ${briefText(Prisma.sql`pr."original"`)} AS "typedBrief",
          ${briefText(Prisma.sql`i."generationPrompt"`)} AS "sentBrief"
        FROM "ingredients" i
        LEFT JOIN "prompts" pr
          ON pr."id" = i."promptId" AND pr."organizationId" = i."organizationId"
        WHERE i."isDeleted" IN (false, true)
          AND i."createdAt" >= ${since} AND i."createdAt" < ${until}
          AND i."origin"::text = 'GENERATED'
          AND i."isDraftRender" = false
          AND i."category"::text IN (${Prisma.join(MEASURED_CATEGORIES)})
      ), remade AS (
        SELECT DISTINCT earlier."id"
        FROM made earlier
        JOIN made later
          ON later."organizationId" = earlier."organizationId"
          AND later."brandId" = earlier."brandId"
          AND later."userId" = earlier."userId"
          AND later."category" = earlier."category"
          AND later."createdAt" > earlier."readyAt"
          AND later."createdAt" <= earlier."readyAt" + interval '24 hours'
          AND (later."typedBrief" IN (earlier."typedBrief", earlier."sentBrief")
            OR later."sentBrief" IN (earlier."typedBrief", earlier."sentBrief"))
      ), measured AS (
        SELECT made.*, remade."id" IS NOT NULL AS "isRemade",
          EXISTS (
            SELECT 1 FROM "post_ingredients" link
            JOIN "posts" p
              ON p."id" = link."postId" AND p."organizationId" = link."organizationId"
            WHERE link."ingredientId" = made."id"
              AND link."organizationId" = made."organizationId"
              AND p."reviewDecision"::text = ${PersistedReviewDecision.APPROVED}
          ) AS "isApproved"
        FROM made LEFT JOIN remade ON remade."id" = made."id"
        WHERE made."status"::text IN (${Prisma.join(DELIVERED_STATUSES)})
      )
      SELECT ${weekOf(Prisma.sql`"createdAt"`)} AS "weekStart",
        lower("category"::text) AS "category",
        COUNT(*) AS "generated",
        COUNT(*) FILTER (WHERE "isRemade") AS "remade",
        COUNT(*) FILTER (WHERE "isApproved") AS "approved",
        COUNT(*) FILTER (WHERE "verdict" IN ('passed', 'failed')) AS "checked",
        COUNT(*) FILTER (WHERE "verdict" = 'failed') AS "failed",
        COUNT(*) FILTER (WHERE "verdict" = 'failed' AND "isApproved") AS "failedThenApproved"
      FROM measured
      GROUP BY 1, 2
      ORDER BY 1, 2`);
    return rows.map((row) => {
      const generated = toNumber(row.generated);
      const remade = toNumber(row.remade);
      const checked = toNumber(row.checked);
      const failed = toNumber(row.failed);
      const failedThenApproved = toNumber(row.failedThenApproved);
      return {
        approved: toNumber(row.approved),
        category: row.category,
        checked,
        failed,
        failedShare: share(failed, checked),
        failedThenApproved,
        failedThenApprovedShare: share(failedThenApproved, failed),
        generated,
        remade,
        remadeShare: share(remade, generated),
        weekStart: row.weekStart,
      };
    });
  }

  /** Which automatic checks failed, most frequent first. */
  private async readFailureReasons(
    since: Date,
    until: Date,
  ): Promise<FailureReasonRow[]> {
    // tenant-scope-ignore: platform-wide operator aggregate; counts only
    // sql-risk-audit: ignore raw-sql-review -- Operator aggregate over a window of at most 90 days on ingredients_deleted_created_at_idx, rate limited to operators; returns check names and counts.
    return this.prisma.$queryRaw<FailureReasonRow[]>(Prisma.sql`
      SELECT lower(i."category"::text) AS "category",
        failed_check->>'code' AS "check",
        COUNT(DISTINCT i."id") AS "files"
      FROM "ingredients" i
      CROSS JOIN LATERAL jsonb_path_query(
        i."generationHarness", '$.judge.checks[*] ? (@.passed == false)'
      ) AS failed_check
      WHERE i."isDeleted" IN (false, true)
        AND i."createdAt" >= ${since} AND i."createdAt" < ${until}
        AND i."category"::text IN (${Prisma.join(MEASURED_CATEGORIES)})
      GROUP BY 1, 2
      ORDER BY 3 DESC, 1, 2`);
  }

  private async readCredits(
    since: Date,
    until: Date,
  ): Promise<CreditsWeekRow[]> {
    // tenant-scope-ignore: platform-wide operator aggregate; sums only
    // sql-risk-audit: ignore raw-sql-review -- Operator aggregate over a window of at most 90 days on credit_transactions_deleted_category_created_at_idx, rate limited to operators; returns weekly sums.
    return this.prisma.$queryRaw<CreditsWeekRow[]>(Prisma.sql`
      SELECT ${weekOf(Prisma.sql`"createdAt"`)} AS "weekStart",
        COALESCE(SUM(${CREDIT_USAGE_AMOUNT_SQL}), 0) AS "creditsUsed"
      FROM "credit_transactions"
      WHERE "isDeleted" = false
        AND "createdAt" >= ${since} AND "createdAt" < ${until}
        AND ${CREDIT_USAGE_FILTER_SQL}
      GROUP BY 1
      ORDER BY 1`);
  }
}
