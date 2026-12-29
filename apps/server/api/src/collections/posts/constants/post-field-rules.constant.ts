import type { Post } from '@genfeedai/prisma';

/**
 * The one declaration of every column on a post (#11697).
 *
 * - `writable`: an update or create may write it. Derives `POST_SCALAR_FIELDS`.
 * - `material`: it changes what reaches the network (text, media, target,
 *   timing, audience, thread shape). Derives the content digest an approval is
 *   bound to and the set of edits refused while a publish is executing.
 * - `digestOmits`: the stored values that read as "not set", so a post that
 *   never used the field keeps the digest it had before the field counted.
 *
 * `satisfies Record<keyof Post, ...>` makes a new column on the Prisma `Post`
 * model a type error until it is classified here, so the three lists that used
 * to be kept by hand cannot drift apart again.
 *
 * Not material, on purpose: ids that link a post to its origin (agent thread,
 * strategy, workflow, review, receipt, content run, campaign, persona,
 * generation, listening), analytics and retry bookkeeping, the provider's
 * answer (`externalId`, `url`, `publishedAt`), SEO scores, soft delete, and
 * `targetValidation*`/`targetReadiness`/`targetError`, which are derived from
 * the material fields.
 */
type PostFieldRule = {
  readonly digestOmits?: (value: unknown) => boolean;
  readonly material: boolean;
  readonly writable: boolean;
};

export const POST_FIELD_RULES = {
  agentContextSource: { material: false, writable: true },
  agentContextVersion: { material: false, writable: true },
  agentStrategyId: { material: false, writable: true },
  agentThreadId: { material: false, writable: true },
  analyticsCollectedAt: { material: false, writable: true },
  analyticsCollectionAttemptKey: { material: false, writable: true },
  analyticsCollectionError: { material: false, writable: true },
  analyticsCollectionRequestedAt: { material: false, writable: true },
  analyticsCollectionState: { material: false, writable: true },
  analyticsFailureCount: { material: false, writable: false },
  analyticsNextCollectAt: { material: false, writable: true },
  brandId: { material: true, writable: true },
  brandedReceiptId: { material: false, writable: true },
  brandedReceiptState: { material: false, writable: true },
  breakoutOutputId: { material: false, writable: false },
  campaignId: { material: false, writable: true },
  category: { material: true, writable: true },
  contentRunId: { material: false, writable: true },
  createdAt: { material: false, writable: false },
  creativeVersion: { material: false, writable: true },
  credentialId: { material: true, writable: true },
  description: { material: true, writable: true },
  entityArticleId: { material: true, writable: true },
  entityIngredientId: { material: true, writable: true },
  entityModel: { material: true, writable: true },
  entityNewsletterId: {
    material: true,
    writable: false,
    digestOmits: (value) => value === null || value === undefined,
  },
  externalId: { material: false, writable: true },
  externalShortcode: { material: false, writable: true },
  format: {
    material: true,
    writable: true,
    digestOmits: (value) =>
      value === null || value === undefined || value === 'standard',
  },
  generationId: { material: false, writable: true },
  groupId: { material: true, writable: true },
  hookVersion: { material: false, writable: true },
  id: { material: false, writable: false },
  isAnalyticsEnabled: { material: false, writable: true },
  isDeleted: { material: false, writable: true },
  isHiddenFromProfile: { material: false, writable: true },
  isLinkTrackingEnabled: { material: false, writable: true },
  isRepeat: { material: true, writable: true },
  isShareToFeedSelected: { material: true, writable: true },
  knowledgeReceipts: { material: false, writable: true },
  label: { material: true, writable: true },
  language: { material: false, writable: true },
  lastAttemptAt: { material: false, writable: true },
  learningDecisionId: { material: false, writable: false },
  listeningEvidenceIds: { material: false, writable: false },
  listeningThemeId: { material: false, writable: false },
  listeningTopicId: { material: false, writable: false },
  maxRepeats: { material: true, writable: true },
  missingFromPlatformSince: { material: false, writable: false },
  nextScheduledDate: { material: true, writable: true },
  order: { material: true, writable: true },
  organizationId: { material: false, writable: true },
  originalPostId: { material: true, writable: true },
  parentId: { material: true, writable: true },
  personaId: { material: false, writable: true },
  platform: { material: true, writable: true },
  policyViolations: { material: false, writable: false },
  promptUsed: { material: false, writable: true },
  publicationDate: { material: false, writable: true },
  publishApprovalId: { material: false, writable: true },
  publishIntent: { material: true, writable: true },
  publishedAt: { material: false, writable: true },
  qualityCheck: { material: false, writable: false },
  qualityCheckedAt: { material: false, writable: false },
  quoteTweetId: { material: true, writable: true },
  removedFromPlatformAt: { material: false, writable: false },
  replacedAt: { material: false, writable: false },
  replacedByMessageId: { material: false, writable: false },
  repeatCount: { material: false, writable: true },
  repeatDaysOfWeek: { material: true, writable: true },
  repeatEndDate: { material: true, writable: true },
  repeatFrequency: { material: true, writable: true },
  repeatInterval: { material: true, writable: true },
  retryCount: { material: false, writable: true },
  reviewDecision: { material: false, writable: true },
  reviewEvents: { material: false, writable: true },
  reviewFeedback: { material: false, writable: true },
  reviewItemId: { material: false, writable: true },
  reviewTurboRunId: { material: false, writable: true },
  reviewVersionPinId: { material: false, writable: true },
  reviewedAt: { material: false, writable: true },
  scheduleSlot: { material: true, writable: true },
  scheduledDate: { material: true, writable: true },
  seoBreakdown: { material: false, writable: true },
  seoScore: { material: false, writable: true },
  source: { material: false, writable: true },
  sourceActionId: { material: false, writable: true },
  sourceWorkflowId: { material: false, writable: true },
  sourceWorkflowName: { material: false, writable: true },
  status: { material: false, writable: false },
  targetAttachments: { material: true, writable: true },
  targetError: { material: false, writable: true },
  targetExecutionState: { material: false, writable: true },
  targetIdempotencyKey: { material: false, writable: true },
  targetReadiness: { material: false, writable: true },
  targetSettings: { material: true, writable: true },
  targetValidationIssues: { material: false, writable: true },
  targetValidationState: { material: false, writable: true },
  threadDelayMinutes: {
    material: true,
    writable: true,
    digestOmits: (value) => !value,
  },
  timezone: { material: true, writable: true },
  updatedAt: { material: false, writable: false },
  uploadedAt: { material: false, writable: true },
  url: { material: false, writable: true },
  userId: { material: false, writable: true },
  variantId: { material: true, writable: true },
  visibility: {
    material: true,
    writable: true,
    digestOmits: (value) =>
      value === null || value === undefined || value === 'public',
  },
  workflowExecutionId: { material: false, writable: true },
} as const satisfies Record<keyof Post, PostFieldRule>;

type PostColumn = keyof typeof POST_FIELD_RULES;

function columnsWhere(
  predicate: (rule: PostFieldRule) => boolean,
): readonly PostColumn[] {
  return (Object.keys(POST_FIELD_RULES) as PostColumn[]).filter((column) =>
    predicate(POST_FIELD_RULES[column]),
  );
}

/** Columns an update or create may write. */
export const POST_WRITABLE_FIELDS = columnsWhere((rule) => rule.writable);

/** Columns whose value is part of what an approval is bound to. */
const POST_MATERIAL_COLUMNS = columnsWhere((rule) => rule.material);

/**
 * Keys outside the columns that also make an edit "material" for the guard
 * that refuses edits while a publish executes: the post's media (a relation,
 * covered by the digest through `ingredients`), its internal tags (Genfeed's
 * own labels, never sent to a provider, so not in the digest) and its
 * execution state (a state change is never a content edit).
 */
const POST_GUARDED_NON_COLUMN_KEYS = [
  'ingredients',
  'tags',
  'targetExecutionState',
] as const;

/** Edits refused while the post's approved publish is in flight. */
export const POST_PUBLISH_GUARDED_KEYS: ReadonlySet<string> = new Set<string>([
  ...POST_MATERIAL_COLUMNS.filter(
    (column) => POST_FIELD_RULES[column].writable,
  ),
  ...POST_GUARDED_NON_COLUMN_KEYS,
]);

/** Columns the content digest reads, `id` first as the record's identity. */
export const POST_DIGEST_COLUMNS: readonly string[] = [
  'id',
  ...POST_MATERIAL_COLUMNS,
];

/** True when a stored value reads as "not set" and stays out of the digest. */
export function isPostDigestOmitted(column: string, value: unknown): boolean {
  const rule = (POST_FIELD_RULES as Record<string, PostFieldRule | undefined>)[
    column
  ];
  return rule?.digestOmits?.(value) ?? false;
}
