/**
 * The two statements that hide replies a comment has replaced, and bring them
 * back (#13112). Nothing is ever deleted: a reply is hidden only when its comment
 * exists and its pointer to that comment is committed.
 */
const TABLES = ['source_posts', 'posts'] as const;
export type ReplyTable = (typeof TABLES)[number];

/** Both tables or neither, and never a long wait on a busy one. */
export const HIDE_LIMITS = [
  `SET LOCAL lock_timeout = '5s'`,
  `SET LOCAL statement_timeout = '60s'`,
];

// MATERIALIZED: with stale statistics the planner otherwise joins row by row.
const hide = (table: ReplyTable) => `
WITH copied AS MATERIALIZED (
  SELECT "id", "organizationId", "brandId", "replacedByMessageId" FROM "${table}"
  WHERE "replacedByMessageId" IS NOT NULL AND NOT "isDeleted"
), confirmed AS MATERIALIZED (
  SELECT c."id" FROM copied c WHERE EXISTS (SELECT 1 FROM "social_messages" m
    WHERE m."id" = c."replacedByMessageId" AND m."organizationId" = c."organizationId" AND m."brandId" = c."brandId")
)
UPDATE "${table}" SET "isDeleted" = true, "replacedAt" = now(), "updatedAt" = now()
WHERE "id" IN (SELECT "id" FROM confirmed) AND NOT "isDeleted"`;

// A reply whose comment a person has deleted since stays hidden.
const undo = (table: ReplyTable) => `
WITH hidden AS MATERIALIZED (
  SELECT "id", "organizationId", "replacedByMessageId" FROM "${table}" WHERE "replacedAt" IS NOT NULL
), restorable AS MATERIALIZED (
  SELECT h."id" FROM hidden h WHERE NOT EXISTS (SELECT 1 FROM "social_messages" m
    WHERE m."id" = h."replacedByMessageId" AND m."organizationId" = h."organizationId" AND m."isDeleted")
)
UPDATE "${table}" SET "isDeleted" = false, "replacedAt" = NULL, "updatedAt" = now()
WHERE "id" IN (SELECT "id" FROM restorable) AND "replacedAt" IS NOT NULL`;

export const HIDE_SQL = TABLES.map((table) => ({ sql: hide(table), table }));
export const UNDO_SQL = TABLES.map((table) => ({ sql: undo(table), table }));
