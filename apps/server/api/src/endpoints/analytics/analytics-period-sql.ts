import { Prisma } from '@genfeedai/prisma';

function gainExpression(column: string, previous: string): Prisma.Sql {
  return Prisma.raw(
    `CASE WHEN ${previous} IS NULL THEN "${column}" WHEN "${column}" < ${previous} THEN 0 ELSE "${column}" - ${previous} END`,
  );
}

const EFFECTIVE_VIEWS_SQL =
  'CASE WHEN "totalViews" > 0 THEN "totalViews" ELSE COALESCE("impressions", 0) END';

const EFFECTIVE_VIEWS_PA_SQL =
  'CASE WHEN pa."totalViews" > 0 THEN pa."totalViews" ELSE COALESCE(pa."impressions", 0) END';

const SNAPSHOT_SELECT_COLUMNS = Prisma.raw(
  `"postId", "platform", "date", ${EFFECTIVE_VIEWS_SQL} AS "totalViews", "totalLikes", "totalComments", "totalShares", "totalSaves"`,
);

const SNAPSHOT_COLUMNS = Prisma.raw(
  '"postId", "platform", "date", "totalViews", "totalLikes", "totalComments", "totalShares", "totalSaves"',
);

/**
 * `history` CTE shared by the period queries: each post and platform's
 * in-window snapshots plus the latest snapshot before the window, with the
 * previous counters attached by LAG. Only that one pre-window row can be the
 * LAG predecessor of an in-window row, so older history is never read; the
 * cost follows the window and the number of posts, not the account's age.
 * Gains are emitted for in-window rows only, counter decreases count as 0.
 * When `totalViews` is 0 (e.g. text/image X posts), observed `impressions`
 * supplies the view count so non-video posts are not reported as 0 views.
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
    WITH in_window AS (
      SELECT ${SNAPSHOT_SELECT_COLUMNS}
      FROM "post_analytics"
      WHERE "isDeleted" = false AND "date" >= ${options.startDate}
        AND "date" <= ${options.endDate}
        ${options.brandFilter}
        ${platformFilter}
        ${options.orgFilter}
    ), baseline AS (
      SELECT b."postId", b."platform", b."date", b."totalViews", b."totalLikes",
        b."totalComments", b."totalShares", b."totalSaves"
      FROM (SELECT DISTINCT "postId", "platform" FROM in_window) k
      CROSS JOIN LATERAL (
        SELECT ${SNAPSHOT_SELECT_COLUMNS}
        FROM "post_analytics"
        WHERE "isDeleted" = false AND "postId" = k."postId"
          AND "platform" = k."platform" AND "date" < ${options.startDate}
          ${options.brandFilter}
          ${platformFilter}
          ${options.orgFilter}
        ORDER BY "date" DESC
        LIMIT 1
      ) b
    ), history AS (
      SELECT
        "postId",
        "platform",
        "date",
        "totalViews",
        "totalLikes",
        "totalComments",
        "totalShares",
        "totalSaves",
        LAG("totalViews") OVER w AS prev_views,
        LAG("totalLikes") OVER w AS prev_likes,
        LAG("totalComments") OVER w AS prev_comments,
        LAG("totalShares") OVER w AS prev_shares,
        LAG("totalSaves") OVER w AS prev_saves
      FROM (
        SELECT ${SNAPSHOT_COLUMNS} FROM baseline
        UNION ALL
        SELECT ${SNAPSHOT_COLUMNS} FROM in_window
      ) snapshots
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
}): Prisma.Sql {
  return Prisma.sql`
    ${periodHistoryCte(options)}
    SELECT
      COALESCE(SUM(${gainExpression('totalComments', 'prev_comments')}), 0) AS total_comments,
      COALESCE(SUM(${gainExpression('totalLikes', 'prev_likes')}), 0) AS total_likes,
      COUNT(DISTINCT "postId") AS total_posts,
      COALESCE(SUM(${gainExpression('totalSaves', 'prev_saves')}), 0) AS total_saves,
      COALESCE(SUM(${gainExpression('totalShares', 'prev_shares')}), 0) AS total_shares,
      COALESCE(SUM(${gainExpression('totalViews', 'prev_views')}), 0) AS total_views,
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
      SUM(${gainExpression('totalViews', 'prev_views')}) AS views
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
    WITH history AS (
      SELECT
        pa."postId",
        pa."platform",
        pa."date",
        ${Prisma.raw(EFFECTIVE_VIEWS_PA_SQL)} AS "totalViews",
        pa."totalLikes",
        pa."totalComments",
        pa."totalShares",
        pa."totalSaves",
        LAG(${Prisma.raw(EFFECTIVE_VIEWS_PA_SQL)}) OVER w AS prev_views,
        LAG(pa."totalLikes") OVER w AS prev_likes,
        LAG(pa."totalComments") OVER w AS prev_comments,
        LAG(pa."totalShares") OVER w AS prev_shares,
        LAG(pa."totalSaves") OVER w AS prev_saves
      FROM "post_analytics" pa
      INNER JOIN "posts" p ON p.id = pa."postId"
      WHERE pa."isDeleted" = false AND pa."organizationId" = ${options.organizationId}
        AND p."isDeleted" = false
        AND p."credentialId" = ${options.credentialId}
        AND pa."date" <= ${options.endDate}
      WINDOW w AS (PARTITION BY pa."postId", pa."platform" ORDER BY pa."date")
    )
    SELECT
      TO_CHAR("date", 'YYYY-MM-DD') AS day,
      SUM(${gainExpression('totalComments', 'prev_comments')}) AS comments,
      SUM(${gainExpression('totalLikes', 'prev_likes')}) AS likes,
      SUM(${gainExpression('totalSaves', 'prev_saves')}) AS saves,
      SUM(${gainExpression('totalShares', 'prev_shares')}) AS shares,
      SUM(${gainExpression('totalViews', 'prev_views')}) AS views
    FROM history
    WHERE "date" >= ${options.startDate}
      AND "date" <= ${options.endDate}
    GROUP BY TO_CHAR("date", 'YYYY-MM-DD')
    ORDER BY day ASC
  `;
}

export function analyticsEntityCurrentSql(options: {
  column: Prisma.Sql;
  endDate: Date;
  entityIds: string[];
  includePlatforms: boolean;
  startDate: Date;
}): Prisma.Sql {
  return Prisma.sql`
    WITH latest_per_post AS (
      SELECT DISTINCT ON (${options.column}, "postId", "platform")
        ${options.column} AS entity_id,
        "platform",
        CASE
          WHEN "engagementRate" > 0 THEN "engagementRate"
          WHEN (${Prisma.raw(EFFECTIVE_VIEWS_SQL)}) > 0
            THEN (("totalLikes" + "totalComments" + "totalShares")::float / (${Prisma.raw(EFFECTIVE_VIEWS_SQL)})) * 100
          ELSE 0
        END AS "engagementRate",
        ${Prisma.raw(EFFECTIVE_VIEWS_SQL)} AS effective_views,
        "totalLikes",
        "totalComments",
        "totalShares",
        "totalSaves"
      FROM "post_analytics"
      WHERE "isDeleted" = false
        AND ${options.column} = ANY(${options.entityIds}::text[])
        AND "date" >= ${options.startDate}
        AND "date" <= ${options.endDate}
      ORDER BY ${options.column}, "postId", "platform", "date" DESC
    )
    SELECT
      entity_id,
      AVG("engagementRate") AS avg_engagement_rate,
      SUM(effective_views) AS total_views,
      SUM("totalLikes") AS total_likes,
      SUM("totalComments") AS total_comments,
      SUM("totalShares") AS total_shares,
      SUM("totalSaves") AS total_saves
      ${options.includePlatforms ? Prisma.sql`, ARRAY_AGG(DISTINCT "platform"::text) AS platforms` : Prisma.empty}
    FROM latest_per_post
    GROUP BY entity_id
  `;
}

export function analyticsEntityPreviousEngagementSql(options: {
  column: Prisma.Sql;
  endDate: Date;
  entityIds: string[];
  startDate: Date;
}): Prisma.Sql {
  return Prisma.sql`
    WITH latest_per_post AS (
      SELECT DISTINCT ON (${options.column}, "postId", "platform")
        ${options.column} AS entity_id,
        ("totalLikes" + "totalComments" + "totalShares" + "totalSaves") AS engagement
      FROM "post_analytics"
      WHERE "isDeleted" = false
        AND ${options.column} = ANY(${options.entityIds}::text[])
        AND "date" >= ${options.startDate}
        AND "date" <= ${options.endDate}
      ORDER BY ${options.column}, "postId", "platform", "date" DESC
    )
    SELECT
      entity_id,
      SUM(engagement) AS total_engagement
    FROM latest_per_post
    GROUP BY entity_id
  `;
}

export function analyticsAccountTopPostsSql(options: {
  credentialId: string;
  endDate: Date;
  limit: number;
  organizationId: string;
  startDate: Date;
}): Prisma.Sql {
  return Prisma.sql`
    SELECT
      p.id AS post_id,
      p.label AS title,
      p.description AS description,
      p.platform::text AS platform,
      p."publishedAt" AS publish_date,
      p.url AS url,
      pa.effective_views AS views,
      pa."totalLikes" AS likes,
      pa."totalComments" AS comments,
      pa."totalShares" AS shares,
      CASE
        WHEN pa."engagementRate" > 0 THEN pa."engagementRate"
        WHEN pa.effective_views > 0
          THEN ((pa."totalLikes" + pa."totalComments" + pa."totalShares")::float / pa.effective_views) * 100
        ELSE 0
      END AS engagement_rate
    FROM "posts" p
    INNER JOIN LATERAL (
      SELECT
        ${Prisma.raw(EFFECTIVE_VIEWS_SQL)} AS effective_views,
        "totalLikes",
        "totalComments",
        "totalShares",
        "engagementRate"
      FROM "post_analytics"
      WHERE "isDeleted" = false AND "postId" = p.id
        AND "organizationId" = ${options.organizationId}
        AND "date" >= ${options.startDate}
        AND "date" <= ${options.endDate}
      ORDER BY "date" DESC
      LIMIT 1
    ) pa ON true
    WHERE p."organizationId" = ${options.organizationId}
      AND p."isDeleted" = false
      AND p."credentialId" = ${options.credentialId}
      AND p."publishedAt" IS NOT NULL
    ORDER BY pa.effective_views DESC NULLS LAST, p.id ASC
    LIMIT ${options.limit}
  `;
}
