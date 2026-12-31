import {
  assertPlatformAvailable,
  hiddenYoutubePostRowSql,
  hiddenYoutubeSql,
} from '@api/action-origin/youtube-app-only.policy';
import { derivedMetricsSql } from '@api/analytics/derived-metrics.policy';
import { AnalyticsMetric } from '@genfeedai/contracts';
import { Prisma } from '@genfeedai/prisma';
import { brandLimitSql } from '@libs/prisma/brand-limit.sql';

export interface AnalyticsPeriodSelection {
  credentialId?: string;
  platform?: string;
  postId?: string;
}

export function analyticsSelectionSql(
  selection: AnalyticsPeriodSelection,
  alias = 'p',
): Prisma.Sql {
  assertPlatformAvailable(selection.platform);
  return Prisma.sql`
    ${selection.credentialId ? Prisma.sql`AND ${Prisma.raw(`${alias}."credentialId"`)} = ${selection.credentialId}` : Prisma.empty}
    ${selection.platform ? Prisma.sql`AND ${Prisma.raw(`${alias}.platform`)} = ${selection.platform}` : Prisma.empty}
    ${
      selection.postId
        ? Prisma.sql`AND COALESCE(${Prisma.raw(`${alias}."originalPostId"`)}, ${Prisma.raw(`${alias}.id`)}) = (
      SELECT COALESCE(selected."originalPostId", selected.id) FROM posts selected
      WHERE selected.id = ${selection.postId} AND selected."isDeleted" = false
        AND selected."organizationId" = ${Prisma.raw(`${alias}."organizationId"`)}
        AND selected."brandId" = ${Prisma.raw(`${alias}."brandId"`)})`
        : Prisma.empty
    }
  `;
}

/** Conditions on "posts" for what was published in a period, for this caller. */
export function publishedPostsSql(startDate: Date, endDate: Date): Prisma.Sql {
  return Prisma.sql`"isDeleted" = false
    AND "publishedAt" IS NOT NULL
    AND "publishedAt" >= ${startDate}
    AND "publishedAt" <= ${endDate}
    ${brandLimitSql('"posts"."brandId"')}
    ${hiddenYoutubePostRowSql('"posts"')}`;
}

function gainExpression(column: string, previous: string): Prisma.Sql {
  return Prisma.raw(
    `CASE WHEN "${column}" IS NULL THEN NULL WHEN ${previous} IS NULL THEN CASE WHEN "publishedAt" >= period_start THEN "${column}" ELSE NULL END WHEN "${column}" < ${previous} THEN 0 ELSE "${column}" - ${previous} END`,
  );
}

/**
 * What engagement rates divide by, the SQL side of `engagementExposure`:
 * impressions gained on X, where views count only video plays, views elsewhere,
 * and nothing for a platform we may not derive a rate for.
 */
const RATE_EXPOSURE_GAIN = Prisma.sql`CASE
  WHEN NOT (${derivedMetricsSql('"platform"')}) THEN NULL
  WHEN lower("platform"::text) = 'twitter' AND "impressions" > 0
    THEN ${gainExpression('impressions', 'prev_impressions')}
  ELSE ${gainExpression('totalViews', 'prev_views')} END`;

/** Engagement that may count toward a rate, summed over the same rows. */
const RATE_ENGAGEMENT_GAIN = Prisma.sql`CASE WHEN ${derivedMetricsSql('"platform"')} THEN
  COALESCE(${gainExpression('totalLikes', 'prev_likes')}, 0) +
  COALESCE(${gainExpression('totalComments', 'prev_comments')}, 0) +
  COALESCE(${gainExpression('totalShares', 'prev_shares')}, 0) +
  COALESCE(${gainExpression('totalSaves', 'prev_saves')}, 0) END`;

/** Legacy positive counts are evidence; a legacy zero alone is not. */
const OBSERVED_VIEWS_SQL = `CASE
  WHEN "metricAvailability"->>'views' = 'unavailable' THEN NULL
  WHEN "metricAvailability"->>'views' = 'observed' THEN "totalViews"
  WHEN "videoViews" IS NOT NULL THEN "videoViews"
  WHEN "totalViews" > 0 THEN "totalViews"
  ELSE NULL END`;

const COUNTER_COLUMNS = Prisma.raw(
  '"totalLikes", "totalComments", "totalShares", "totalSaves"',
);

const SNAPSHOT_COLUMNS = Prisma.sql`"postId", "platform", "date", "publishedAt", "totalViews", "impressions", ${COUNTER_COLUMNS}`;

/**
 * Same tenant on both sides. Written as IS NOT DISTINCT FROM because it is not
 * indexable: the joins then go through the selective id next to it. With plain
 * equality the planner can pick a tenant index and read a whole brand per row.
 */
export function sameTenant(left: string, right: string): Prisma.Sql {
  return Prisma.raw(
    ['organizationId', 'brandId']
      .map((key) => `${left}."${key}" IS NOT DISTINCT FROM ${right}."${key}"`)
      .join(' AND '),
  );
}

/** Latest pre-window value of a column; a measured-only one skips null rows. */
function latestBaseline(column: string, isMeasuredOnly = false): Prisma.Sql {
  return Prisma.raw(
    `(ARRAY_AGG(o."${column}" ORDER BY o."date" DESC, (o."postId" = d.destination_id) DESC, o."postId")${isMeasuredOnly ? ` FILTER (WHERE o."${column}" IS NOT NULL)` : ''})[1]`,
  );
}

/**
 * Last measured value strictly before the current row. The date leads the
 * array, so MAX picks the most recent measurement, not the highest value.
 */
function previousMeasured(column: string): Prisma.Sql {
  return Prisma.raw(
    `((MAX(ARRAY[EXTRACT(EPOCH FROM "date"), "${column}"]) FILTER (WHERE "${column}" IS NOT NULL) OVER (w ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING))[2])::int`,
  );
}

/**
 * `history` CTE shared by the period queries: each destination and platform's
 * in-window snapshots plus one baseline row from before the window, with the
 * previous counters attached by window functions. Every step is one set-based
 * pass, so the cost follows the rows of the posts measured in the window:
 *
 * - `destinations` resolves, once per post, the canonical post for a provider
 *   publication (native before extension import). It includes duplicates with
 *   no in-window rows, because they can hold the baseline.
 * - `baseline` is the latest pre-window row per destination. Views and
 *   impressions each come from their own latest measured row.
 *
 * Gains are emitted for in-window rows only, counter decreases count as 0.
 * Views and impressions retain their own units and availability. Missing
 * predecessors do not manufacture a baseline for older posts. Across a gap,
 * a gain belongs to the next measured snapshot; the missing day stays null.
 */
function periodHistoryCte(options: {
  brandFilter: Prisma.Sql;
  endDate: Date;
  orgFilter: Prisma.Sql;
  platformFilter?: Prisma.Sql;
  startDate: Date;
}): Prisma.Sql {
  const platformFilter = options.platformFilter ?? Prisma.empty;
  return Prisma.sql`
    WITH scoped_observations AS NOT MATERIALIZED (
      SELECT "postId", "organizationId", "brandId", "platform", "date",
        ${Prisma.raw(OBSERVED_VIEWS_SQL)} AS "totalViews", "impressions", ${COUNTER_COLUMNS}
      FROM "post_analytics"
      WHERE "isDeleted" = false AND "date" <= ${options.endDate}
        ${options.brandFilter} ${platformFilter} ${options.orgFilter}
        ${brandLimitSql('"brandId"')}
        ${hiddenYoutubeSql('"platform"')}
    ), window_observations AS MATERIALIZED (
      SELECT * FROM scoped_observations WHERE "date" >= ${options.startDate}
    ), window_posts AS MATERIALIZED (
      SELECT p.id, p."organizationId", p."brandId", p."credentialId", p.platform, p."externalId", p."publishedAt"
      FROM (SELECT DISTINCT "postId", "organizationId", "brandId" FROM window_observations) o
      INNER JOIN posts p ON p.id = o."postId" AND ${sameTenant('p', 'o')} AND p."isDeleted" = false
    ), destinations AS MATERIALIZED (
      SELECT id AS "postId", "organizationId", "brandId", id AS destination_id, "publishedAt"
      FROM window_posts
      WHERE "externalId" IS NULL OR "credentialId" IS NULL OR platform IS NULL
      UNION ALL
      SELECT member.id, member."organizationId", member."brandId",
        FIRST_VALUE(member.id) OVER identity, FIRST_VALUE(member."publishedAt") OVER identity
      FROM (
        SELECT DISTINCT "externalId", "credentialId", platform, "brandId", "organizationId" FROM window_posts
        WHERE "externalId" IS NOT NULL AND "credentialId" IS NOT NULL AND platform IS NOT NULL
      ) k
      INNER JOIN posts member ON member."externalId" = k."externalId" AND member."isDeleted" = false
        AND member."credentialId" IS NOT DISTINCT FROM k."credentialId" AND member.platform IS NOT DISTINCT FROM k.platform
        AND ${sameTenant('member', 'k')}
      WINDOW identity AS (
        PARTITION BY member."externalId", member."credentialId", member.platform, member."brandId", member."organizationId"
        ORDER BY (COALESCE(member.source, '') = 'extension'), member.id
      )
    ), in_window AS (
      SELECT DISTINCT ON (d.destination_id, o."platform", o."date")
        d.destination_id AS "postId", o."platform", o."date", d."publishedAt",
        o."totalViews", o."impressions", ${COUNTER_COLUMNS}
      FROM window_observations o
      INNER JOIN destinations d ON d."postId" = o."postId"
        AND d."organizationId" = o."organizationId" AND d."brandId" = o."brandId"
      ORDER BY d.destination_id, o."platform", o."date", (o."postId" = d.destination_id) DESC, o."postId"
    ), baseline AS (
      SELECT d.destination_id AS "postId", o."platform", MAX(o."date") AS "date", d."publishedAt",
        ${latestBaseline('totalViews', true)} AS "totalViews",
        ${latestBaseline('impressions', true)} AS "impressions",
        ${latestBaseline('totalLikes')} AS "totalLikes",
        ${latestBaseline('totalComments')} AS "totalComments",
        ${latestBaseline('totalShares')} AS "totalShares",
        ${latestBaseline('totalSaves')} AS "totalSaves"
      FROM scoped_observations o
      INNER JOIN destinations d ON d."postId" = o."postId" AND ${sameTenant('d', 'o')}
      WHERE o."date" < ${options.startDate}
      GROUP BY d.destination_id, d."publishedAt", o."platform"
    ), snapshots AS (
      SELECT ${SNAPSHOT_COLUMNS} FROM baseline
      UNION ALL
      SELECT ${SNAPSHOT_COLUMNS} FROM in_window
    ), history AS (
      SELECT
        ${SNAPSHOT_COLUMNS},
        ${options.startDate}::timestamp AS period_start,
        ${previousMeasured('totalViews')} AS prev_views,
        ${previousMeasured('impressions')} AS prev_impressions,
        LAG("totalLikes") OVER w AS prev_likes,
        LAG("totalComments") OVER w AS prev_comments,
        LAG("totalShares") OVER w AS prev_shares,
        LAG("totalSaves") OVER w AS prev_saves
      FROM snapshots
      WINDOW w AS (PARTITION BY "postId", "platform" ORDER BY "date")
    )`;
}

/**
 * Period totals from window-boundary snapshots (see {@link periodHistoryCte}).
 */
export function analyticsPeriodTotalsSql(options: {
  brandFilter: Prisma.Sql;
  endDate: Date;
  orgFilter: Prisma.Sql;
  startDate: Date;
  publishedFilter?: Prisma.Sql;
}): Prisma.Sql {
  return Prisma.sql`
    ${periodHistoryCte(options)}, publication_scope AS (
      SELECT DISTINCT ON ("organizationId", "brandId", COALESCE(CASE WHEN "credentialId" IS NOT NULL AND "externalId" IS NOT NULL THEN json_build_array("credentialId", platform, "externalId")::text END, id))
        id, "originalPostId", "publishedAt", "parentId", "organizationId", "brandId"
      FROM posts WHERE "isDeleted" = false AND "publishedAt" <= ${options.endDate}
        ${options.publishedFilter ?? Prisma.sql`${options.brandFilter} ${options.orgFilter}`}
        ${brandLimitSql('"brandId"')}
        ${hiddenYoutubePostRowSql('posts')}
      ORDER BY "organizationId", "brandId", COALESCE(CASE WHEN "credentialId" IS NOT NULL AND "externalId" IS NOT NULL THEN json_build_array("credentialId", platform, "externalId")::text END, id), (COALESCE(source, '') = 'extension'), id
    )
    SELECT
      COALESCE(SUM(${gainExpression('totalComments', 'prev_comments')}), 0) AS total_comments,
      COALESCE(SUM(${gainExpression('totalLikes', 'prev_likes')}), 0) AS total_likes,
      (SELECT COUNT(DISTINCT COALESCE(p."originalPostId", p.id)) FROM publication_scope p
        WHERE p."parentId" IS NULL AND CASE WHEN p."originalPostId" IS NULL THEN p."publishedAt"
          ELSE (SELECT root."publishedAt" FROM posts root WHERE root.id = p."originalPostId"
            AND root."organizationId" = p."organizationId" AND root."brandId" = p."brandId" AND root."isDeleted" = false)
          END >= ${options.startDate}) AS total_posts,
      (SELECT COUNT(*) FROM publication_scope WHERE "publishedAt" >= ${options.startDate}) AS published_destinations,
      (SELECT COUNT(*) FROM publication_scope) AS eligible_destinations,
      COALESCE(SUM(${gainExpression('totalSaves', 'prev_saves')}), 0) AS total_saves,
      COALESCE(SUM(${gainExpression('totalShares', 'prev_shares')}), 0) AS total_shares,
      COALESCE(SUM(${gainExpression('totalViews', 'prev_views')}), 0) AS total_views,
      SUM(${gainExpression('impressions', 'prev_impressions')}) AS total_impressions,
      COALESCE(SUM(${RATE_EXPOSURE_GAIN}), 0) AS rate_exposures,
      COALESCE(SUM(${RATE_ENGAGEMENT_GAIN}), 0) AS rate_engagement,
      COUNT(DISTINCT ("postId", "platform")) AS covered_destinations,
      COUNT(DISTINCT ("postId", "platform")) FILTER (WHERE ${gainExpression('totalViews', 'prev_views')} IS NOT NULL) AS view_destinations,
      0 AS total_engagement
    FROM history
    WHERE "date" >= ${options.startDate}
      AND "date" <= ${options.endDate}
  `;
}

export function analyticsPeriodSeriesSql(options: {
  brandFilter: Prisma.Sql;
  endDate: Date;
  orgFilter: Prisma.Sql;
  startDate: Date;
}): Prisma.Sql {
  return Prisma.sql`
    ${periodHistoryCte(options)}
    SELECT
      TO_CHAR("date", 'YYYY-MM-DD') AS day,
      "platform"::text AS platform,
      SUM(${gainExpression('totalComments', 'prev_comments')}) AS comments,
      SUM(${gainExpression('totalLikes', 'prev_likes')}) AS likes,
      SUM(${gainExpression('totalSaves', 'prev_saves')}) AS saves,
      SUM(${gainExpression('totalShares', 'prev_shares')}) AS shares,
      SUM(${gainExpression('totalViews', 'prev_views')}) AS views,
      SUM(${gainExpression('impressions', 'prev_impressions')}) AS impressions
    FROM history
    WHERE "date" >= ${options.startDate}
      AND "date" <= ${options.endDate}
    GROUP BY TO_CHAR("date", 'YYYY-MM-DD'), "platform"
    ORDER BY day ASC
  `;
}

export function analyticsPeriodPlatformComparisonSql(options: {
  brandFilter: Prisma.Sql;
  endDate: Date;
  orgFilter: Prisma.Sql;
  startDate: Date;
}): Prisma.Sql {
  return Prisma.sql`
    ${periodHistoryCte(options)},
    platform_totals AS (
      SELECT
        "platform"::text AS platform,
        COUNT(DISTINCT "postId") AS total_posts,
        COALESCE(SUM(${gainExpression('totalComments', 'prev_comments')}), 0) AS total_comments,
        COALESCE(SUM(${gainExpression('totalLikes', 'prev_likes')}), 0) AS total_likes,
        COALESCE(SUM(${gainExpression('totalSaves', 'prev_saves')}), 0) AS total_saves,
        COALESCE(SUM(${gainExpression('totalShares', 'prev_shares')}), 0) AS total_shares,
        COALESCE(SUM(${gainExpression('totalViews', 'prev_views')}), 0) AS total_views,
        COALESCE(SUM(${RATE_EXPOSURE_GAIN}), 0) AS rate_exposures
      FROM history
      WHERE "date" >= ${options.startDate}
        AND "date" <= ${options.endDate}
      GROUP BY "platform"
    )
    SELECT
      platform,
      total_posts,
      total_comments,
      total_likes,
      total_saves,
      total_shares,
      total_views,
      (total_likes + total_comments + total_shares + total_saves) AS total_engagement,
      CASE
        WHEN rate_exposures > 0
          THEN ((total_likes + total_comments + total_shares + total_saves)::float / rate_exposures) * 100
        ELSE 0
      END AS avg_engagement_rate
    FROM platform_totals
    ORDER BY total_views DESC
  `;
}

export function analyticsPeriodEngagementSql(options: {
  brandFilter: Prisma.Sql;
  endDate: Date;
  orgFilter: Prisma.Sql;
  platformFilter?: Prisma.Sql;
  startDate: Date;
}): Prisma.Sql {
  return Prisma.sql`
    ${periodHistoryCte(options)}
    SELECT
      COALESCE(SUM(${gainExpression('totalComments', 'prev_comments')}), 0) AS total_comments,
      COALESCE(SUM(${gainExpression('totalLikes', 'prev_likes')}), 0) AS total_likes,
      COALESCE(SUM(${gainExpression('totalSaves', 'prev_saves')}), 0) AS total_saves,
      COALESCE(SUM(${gainExpression('totalShares', 'prev_shares')}), 0) AS total_shares
    FROM history
    WHERE "date" >= ${options.startDate}
      AND "date" <= ${options.endDate}
  `;
}

export function analyticsPeriodGrowthSeriesSql(options: {
  brandFilter: Prisma.Sql;
  endDate: Date;
  orgFilter: Prisma.Sql;
  startDate: Date;
}): Prisma.Sql {
  return Prisma.sql`
    ${periodHistoryCte(options)}
    SELECT
      TO_CHAR("date", 'YYYY-MM-DD') AS day,
      COALESCE(SUM(${gainExpression('totalComments', 'prev_comments')}), 0) AS comments,
      COALESCE(SUM(${gainExpression('totalLikes', 'prev_likes')}), 0) AS likes,
      COUNT(DISTINCT "postId") AS posts,
      COALESCE(SUM(${gainExpression('totalSaves', 'prev_saves')}), 0) AS saves,
      COALESCE(SUM(${gainExpression('totalShares', 'prev_shares')}), 0) AS shares,
      COALESCE(SUM(${gainExpression('totalViews', 'prev_views')}), 0) AS views,
      SUM(${gainExpression('impressions', 'prev_impressions')}) AS impressions,
      COALESCE(
        SUM(
          ${gainExpression('totalLikes', 'prev_likes')} +
          ${gainExpression('totalComments', 'prev_comments')} +
          ${gainExpression('totalShares', 'prev_shares')} +
          ${gainExpression('totalSaves', 'prev_saves')}
        ),
        0
      ) AS engagement
    FROM history
    WHERE "date" >= ${options.startDate}
      AND "date" <= ${options.endDate}
    GROUP BY TO_CHAR("date", 'YYYY-MM-DD')
    ORDER BY day ASC
  `;
}

export function analyticsAccountPeriodSeriesSql(options: {
  credentialId: string;
  endDate: Date;
  organizationId: string;
  startDate: Date;
}): Prisma.Sql {
  return Prisma.sql`
    ${periodHistoryCte({
      ...options,
      brandFilter: Prisma.sql`AND EXISTS (SELECT 1 FROM posts p WHERE p.id = "post_analytics"."postId" AND p."organizationId" = ${options.organizationId} AND p."credentialId" = ${options.credentialId} AND p."isDeleted" = false)`,
      orgFilter: Prisma.sql`AND "organizationId" = ${options.organizationId}`,
    })}
    SELECT
      TO_CHAR("date", 'YYYY-MM-DD') AS day,
      SUM(${gainExpression('totalComments', 'prev_comments')}) AS comments,
      SUM(${gainExpression('totalLikes', 'prev_likes')}) AS likes,
      SUM(${gainExpression('totalSaves', 'prev_saves')}) AS saves,
      SUM(${gainExpression('totalShares', 'prev_shares')}) AS shares,
      SUM(${gainExpression('totalViews', 'prev_views')}) AS views,
      SUM(${gainExpression('impressions', 'prev_impressions')}) AS impressions
    FROM history
    WHERE "date" >= ${options.startDate}
      AND "date" <= ${options.endDate}
    GROUP BY TO_CHAR("date", 'YYYY-MM-DD')
    ORDER BY day ASC
  `;
}

export function analyticsPostPeriodSql(
  options: Parameters<typeof periodHistoryCte>[0],
): Prisma.Sql {
  return Prisma.sql`${periodHistoryCte(options)}, post_gains AS (
    SELECT "postId", "platform", MAX("date") AS date,
      SUM(${gainExpression('totalViews', 'prev_views')}) AS "totalViews",
      SUM(${gainExpression('impressions', 'prev_impressions')}) AS impressions,
      SUM(${RATE_EXPOSURE_GAIN}) AS "rateExposures",
      SUM(${gainExpression('totalLikes', 'prev_likes')}) AS "totalLikes",
      SUM(${gainExpression('totalComments', 'prev_comments')}) AS "totalComments",
      SUM(${gainExpression('totalShares', 'prev_shares')}) AS "totalShares",
      SUM(${gainExpression('totalSaves', 'prev_saves')}) AS "totalSaves"
    FROM history WHERE "date" >= ${options.startDate} AND "date" <= ${options.endDate}
    GROUP BY "postId", "platform"
  )`;
}

export function analyticsEntityCurrentSql(options: {
  column: Prisma.Sql;
  endDate: Date;
  entityIds: string[];
  includePlatforms: boolean;
  startDate: Date;
}): Prisma.Sql {
  return Prisma.sql`
    ${analyticsPostPeriodSql({
      ...options,
      brandFilter: Prisma.sql`AND ${options.column} = ANY(${options.entityIds}::text[])`,
      orgFilter: Prisma.empty,
    })}
    SELECT ${options.column} AS entity_id,
      CASE WHEN SUM(g."rateExposures") > 0 THEN
        (SUM(g."totalLikes" + g."totalComments" + g."totalShares" + g."totalSaves")
          FILTER (WHERE ${derivedMetricsSql('g."platform"')})::float / SUM(g."rateExposures")) * 100
        ELSE 0 END AS avg_engagement_rate,
      SUM(g."totalViews") AS total_views,
      SUM(g.impressions) AS total_impressions,
      SUM(g."totalLikes") AS total_likes, SUM(g."totalComments") AS total_comments,
      SUM(g."totalShares") AS total_shares, SUM(g."totalSaves") AS total_saves,
      SUM(g."totalLikes" + g."totalComments" + g."totalShares" + g."totalSaves") AS total_engagement
      ${options.includePlatforms ? Prisma.sql`, ARRAY_AGG(DISTINCT g."platform"::text) AS platforms` : Prisma.empty}
    FROM post_gains g INNER JOIN posts p ON p.id = g."postId" AND p."isDeleted" = false
    GROUP BY ${options.column}
  `;
}

export function analyticsEntityPreviousEngagementSql(options: {
  column: Prisma.Sql;
  endDate: Date;
  entityIds: string[];
  startDate: Date;
}): Prisma.Sql {
  return Prisma.sql`SELECT entity_id, total_engagement FROM (${analyticsEntityCurrentSql({ ...options, includePlatforms: false })}) period`;
}

export function analyticsAccountTopPostsSql(options: {
  credentialId: string;
  endDate: Date;
  limit: number;
  organizationId: string;
  startDate: Date;
}): Prisma.Sql {
  return Prisma.sql`
    ${analyticsPostPeriodSql({
      ...options,
      brandFilter: Prisma.sql`AND EXISTS (SELECT 1 FROM posts p WHERE p.id = "post_analytics"."postId" AND p."organizationId" = ${options.organizationId} AND p."credentialId" = ${options.credentialId} AND p."isDeleted" = false)`,
      orgFilter: Prisma.sql`AND "organizationId" = ${options.organizationId}`,
    })}
    SELECT p.id AS post_id, p.label AS title, p.description, p.platform::text AS platform,
      p."publishedAt" AS publish_date, p.url, pa."totalViews" AS views,
      pa.impressions, pa."totalLikes" AS likes, pa."totalComments" AS comments,
      pa."totalShares" AS shares,
      CASE WHEN pa."rateExposures" > 0 THEN
        ((pa."totalLikes" + pa."totalComments" + pa."totalShares" + pa."totalSaves")::float / pa."rateExposures") * 100
        ELSE 0 END AS engagement_rate
    FROM post_gains pa INNER JOIN posts p ON p.id = pa."postId"
    WHERE p."organizationId" = ${options.organizationId} AND p."isDeleted" = false
      AND p."credentialId" = ${options.credentialId} AND p."publishedAt" IS NOT NULL
    ORDER BY pa."totalViews" DESC NULLS LAST, p.id ASC LIMIT ${options.limit}
  `;
}

function postAnalyticsTopContentSortExpression(
  metric:
    | AnalyticsMetric.VIEWS
    | AnalyticsMetric.ENGAGEMENT
    | AnalyticsMetric.LIKES,
): Prisma.Sql {
  switch (metric) {
    case AnalyticsMetric.ENGAGEMENT:
      return Prisma.sql`(pa."totalLikes" + pa."totalComments" + pa."totalShares" + pa."totalSaves") DESC`;
    case AnalyticsMetric.LIKES:
      return Prisma.sql`pa."totalLikes" DESC`;
    default:
      return Prisma.sql`pa.effective_views DESC NULLS LAST`;
  }
}

export function analyticsTopContentPageSql(
  metric:
    | AnalyticsMetric.VIEWS
    | AnalyticsMetric.ENGAGEMENT
    | AnalyticsMetric.LIKES,
  safeLimit: number,
  selection: { page?: number; search?: string },
) {
  const search = selection.search?.trim().toLowerCase();
  const paged = selection.page !== undefined || !!search;
  const offset = ((selection.page ?? 1) - 1) * safeLimit;
  // Keep the small top-N preview and export plans. A searched page needs
  // both branches in full to rank before filtering and count before paging.
  const previewLimit = paged
    ? Prisma.empty
    : Prisma.sql`ORDER BY ${postAnalyticsTopContentSortExpression(metric)}, post_id LIMIT ${safeLimit}`;
  const column =
    metric === AnalyticsMetric.ENGAGEMENT
      ? Prisma.sql`total_engagement`
      : metric === AnalyticsMetric.LIKES
        ? Prisma.sql`total_likes`
        : Prisma.sql`total_views`;
  const order = Prisma.sql`${column} DESC NULLS LAST, post_id, platform`;
  const matches = search
    ? Prisma.sql`WHERE LOWER(post_id::text) = ${search}
      OR LOWER(content_post_id::text) = ${search}
      OR STRPOS(LOWER(REGEXP_REPLACE(label, '<[^>]*>', '', 'g')), ${search}) > 0
      OR STRPOS(LOWER(REGEXP_REPLACE(description, '<[^>]*>', '', 'g')), ${search}) > 0
      OR STRPOS(LOWER(brand_name), ${search}) > 0
      OR STRPOS(LOWER(platform), ${search}) > 0`
    : Prisma.empty;
  const resultPage = paged
    ? Prisma.sql`, ranked AS (
        SELECT combined.*, ROW_NUMBER() OVER (ORDER BY ${order}) AS global_rank FROM combined
      )
      SELECT ranked.*, COUNT(*) OVER () AS match_count FROM ranked
      ${matches}
      ORDER BY global_rank LIMIT ${safeLimit} OFFSET ${offset}`
    : Prisma.sql`SELECT * FROM combined ORDER BY ${order} LIMIT ${safeLimit}`;
  return { previewLimit, resultPage };
}
