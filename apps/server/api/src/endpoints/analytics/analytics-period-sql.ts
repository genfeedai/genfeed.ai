import { Prisma } from '@genfeedai/prisma';

export interface AnalyticsPeriodSelection {
  credentialId?: string;
  platform?: string;
  postId?: string;
}

export function analyticsSelectionSql(
  selection: AnalyticsPeriodSelection,
  alias = 'p',
): Prisma.Sql {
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

function gainExpression(column: string, previous: string): Prisma.Sql {
  return Prisma.raw(
    `CASE WHEN "${column}" IS NULL THEN NULL WHEN ${previous} IS NULL THEN CASE WHEN "publishedAt" >= period_start THEN "${column}" ELSE NULL END WHEN "${column}" < ${previous} THEN 0 ELSE "${column}" - ${previous} END`,
  );
}

/** Legacy positive counts are evidence; a legacy zero alone is not. */
const OBSERVED_VIEWS_SQL = `CASE
  WHEN "metricAvailability"->>'views' = 'unavailable' THEN NULL
  WHEN "metricAvailability"->>'views' = 'observed' THEN "totalViews"
  WHEN "videoViews" IS NOT NULL THEN "videoViews"
  WHEN "totalViews" > 0 THEN "totalViews"
  ELSE NULL END`;

const SNAPSHOT_COLUMNS = Prisma.raw(
  '"postId", "platform", "date", "totalViews", "impressions", "totalLikes", "totalComments", "totalShares", "totalSaves"',
);

/**
 * `history` CTE shared by the period queries: each post and platform's
 * in-window snapshots plus the latest snapshot before the window, with the
 * previous counters attached by LAG. Only that one pre-window row can be the
 * LAG predecessor of an in-window row, so older history is never read; the
 * cost follows the window and the number of posts, not the account's age.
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
      SELECT * FROM "post_analytics"
      WHERE "isDeleted" = false AND "date" <= ${options.endDate}
        ${options.brandFilter} ${platformFilter} ${options.orgFilter}
    ), destination_observations AS NOT MATERIALIZED (
      SELECT o.*, COALESCE(identity.id, o."postId") AS destination_id
      FROM scoped_observations o
      INNER JOIN posts p ON p.id = o."postId" AND p."organizationId" = o."organizationId"
        AND p."brandId" = o."brandId" AND p."isDeleted" = false
      LEFT JOIN LATERAL (
        SELECT candidate.id FROM posts candidate
        WHERE p."externalId" IS NOT NULL AND p."credentialId" IS NOT NULL
          AND candidate."externalId" = p."externalId" AND candidate."credentialId" = p."credentialId"
          AND candidate.platform = p.platform AND candidate."brandId" = p."brandId"
          AND candidate."organizationId" = p."organizationId" AND candidate."isDeleted" = false
        ORDER BY (COALESCE(candidate.source, '') = 'extension'), candidate.id LIMIT 1
      ) identity ON true
    ), in_window AS (
      SELECT DISTINCT ON (destination_id, "platform", "date")
        destination_id AS "postId", "platform", "date",
        ${Prisma.raw(OBSERVED_VIEWS_SQL)} AS "totalViews", "impressions",
        "totalLikes", "totalComments", "totalShares", "totalSaves"
      FROM destination_observations
      WHERE "date" >= ${options.startDate} AND "date" <= ${options.endDate}
      ORDER BY destination_id, "platform", "date", ("postId" = destination_id) DESC
    ), baseline AS (
      SELECT b.* FROM (SELECT DISTINCT "postId", "platform" FROM in_window) k
      CROSS JOIN LATERAL (
        SELECT destination_id AS "postId", "platform", "date",
          (SELECT ${Prisma.raw(OBSERVED_VIEWS_SQL)} FROM destination_observations v
            WHERE v.destination_id = k."postId" AND v.platform = k.platform AND v.date < ${options.startDate}
              AND (${Prisma.raw(OBSERVED_VIEWS_SQL)}) IS NOT NULL
            ORDER BY v.date DESC, (v."postId" = v.destination_id) DESC LIMIT 1) AS "totalViews",
          (SELECT v.impressions FROM destination_observations v
            WHERE v.destination_id = k."postId" AND v.platform = k.platform AND v.date < ${options.startDate}
              AND v.impressions IS NOT NULL
            ORDER BY v.date DESC, (v."postId" = v.destination_id) DESC LIMIT 1) AS impressions,
          "totalLikes", "totalComments", "totalShares", "totalSaves"
        FROM destination_observations
        WHERE destination_id = k."postId" AND "platform" = k."platform"
          AND "date" < ${options.startDate}
        ORDER BY "date" DESC, ("postId" = destination_id) DESC LIMIT 1
      ) b
    ), snapshots AS (
      SELECT ${SNAPSHOT_COLUMNS} FROM baseline
      UNION ALL
      SELECT ${SNAPSHOT_COLUMNS} FROM in_window
    ), history AS (
      SELECT
        "postId",
        "platform",
        "date",
        "totalViews",
        "impressions",
        (SELECT p."publishedAt" FROM posts p WHERE p.id = snapshots."postId" AND p."isDeleted" = false) AS "publishedAt",
        ${options.startDate}::timestamp AS period_start,
        previous_impressions.observed_impressions AS prev_impressions,
        "totalLikes",
        "totalComments",
        "totalShares",
        "totalSaves",
        previous.observed_views AS prev_views,
        LAG("totalLikes") OVER w AS prev_likes,
        LAG("totalComments") OVER w AS prev_comments,
        LAG("totalShares") OVER w AS prev_shares,
        LAG("totalSaves") OVER w AS prev_saves
      FROM snapshots
      LEFT JOIN LATERAL (
        SELECT prior."totalViews" AS observed_views FROM snapshots prior
        WHERE prior."postId" = snapshots."postId" AND prior.platform = snapshots.platform
          AND prior.date < snapshots.date AND prior."totalViews" IS NOT NULL
        ORDER BY prior.date DESC LIMIT 1
      ) previous ON true
      LEFT JOIN LATERAL (
        SELECT prior.impressions AS observed_impressions FROM snapshots prior
        WHERE prior."postId" = snapshots."postId" AND prior.platform = snapshots.platform
          AND prior.date < snapshots.date AND prior.impressions IS NOT NULL
        ORDER BY prior.date DESC LIMIT 1
      ) previous_impressions ON true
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
        COALESCE(SUM(${gainExpression('totalViews', 'prev_views')}), 0) AS total_views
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
        WHEN total_views > 0
          THEN ((total_likes + total_comments + total_shares + total_saves)::float / total_views) * 100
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
      CASE WHEN SUM(g."totalViews") > 0 THEN
        (SUM(g."totalLikes" + g."totalComments" + g."totalShares" + g."totalSaves")::float / SUM(g."totalViews")) * 100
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
      CASE WHEN pa."totalViews" > 0 THEN
        ((pa."totalLikes" + pa."totalComments" + pa."totalShares" + pa."totalSaves")::float / pa."totalViews") * 100
        ELSE 0 END AS engagement_rate
    FROM post_gains pa INNER JOIN posts p ON p.id = pa."postId"
    WHERE p."organizationId" = ${options.organizationId} AND p."isDeleted" = false
      AND p."credentialId" = ${options.credentialId} AND p."publishedAt" IS NOT NULL
    ORDER BY pa."totalViews" DESC NULLS LAST, p.id ASC LIMIT ${options.limit}
  `;
}
