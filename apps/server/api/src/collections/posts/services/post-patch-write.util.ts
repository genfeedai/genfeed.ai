import {
  POST_PUBLISH_GUARDED_KEYS,
  POST_WRITABLE_FIELDS,
} from '@api/collections/posts/constants/post-field-rules.constant';
import type { PostDocument } from '@api/collections/posts/post.schema';
import {
  assertPublishTarget,
  assertValidChannelTargetSchedule,
  assertVisibilitySupported,
} from '@api/collections/posts/services/channel-target-schedule-validation.util';
import {
  assertPostExecutionTransition,
  storedExecutionState,
} from '@api/collections/posts/services/post-execution-transition.util';
import { replacePostIngredientLinks } from '@api/collections/posts/services/post-ingredient-links.util';
import {
  assertPostReferencesInOrganization,
  type PostReferenceClient,
} from '@api/collections/posts/services/post-reference-scope.util';
import type { PostUpdateInput } from '@api/collections/posts/services/posts.service';
import {
  assertBookableChannelTarget,
  changesBooking,
} from '@api/collections/posts/services/tiktok-booking-check.util';
import type { PublishApprovalsService } from '@api/collections/publish-approvals/services/publish-approvals.service';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { pickDefinedFields } from '@api/shared/utils/object/pick-defined-fields.util';
import { TimezoneUtil } from '@api/shared/utils/timezone/timezone.util';
import {
  fromPrismaCredentialPlatform,
  TargetExecutionState,
} from '@genfeedai/contracts';
import { resolvePostVisibility } from '@genfeedai/contracts/api-types/contracts/scheduler.contract';
import type { Prisma } from '@genfeedai/prisma';
import type { LoggerService } from '@libs/logger/logger.service';
import { traced } from '@libs/tracing/traced';
import { BadRequestException, ConflictException } from '@nestjs/common';

export const POST_SCALAR_FIELDS = POST_WRITABLE_FIELDS;

// Fields that can turn an otherwise-valid scheduled target invalid: a media
// swap, a credential swap onto a different platform, a caption edit, or a
// settings change. `visibility` is handled separately (`requestedVisibility`
// already triggers a re-check). Touching any of these on a post that is
// already SCHEDULED — not just one this call is newly scheduling — must
// re-run the channel contract (#5193 acceptance: "editing media or the
// credential on a scheduled post re-validates it").
const SCHEDULE_REVALIDATION_FIELDS = new Set<string>([
  'category',
  'credentialId',
  'description',
  'ingredients',
  'platform',
  'targetSettings',
]);

// Edits refused while an approved publish is executing: derived from
// `POST_FIELD_RULES`, the one place a post column is classified.
const PUBLISH_APPROVAL_MATERIAL_FIELDS = POST_PUBLISH_GUARDED_KEYS;

/** What a running delivery records on its own post; nobody approves these. */
const DELIVERY_RECORD_KEYS: ReadonlySet<string> = new Set([
  'externalShortcode',
]);

function isDeliveryRecord(dto: PostUpdateInput): boolean {
  const keys = Object.keys(dto);
  return keys.length > 0 && keys.every((key) => DELIVERY_RECORD_KEYS.has(key));
}

/** Refuses a patch of a post, or its replies, while a delivery is sending it. */
export const assertPatchedPostsMutable = traced(
  'assertPatchedPostsMutable',
  async (
    approvals: Pick<PublishApprovalsService, 'assertPostMutable'> | undefined,
    plan: {
      organizationId: string;
      rows: readonly { id: string; publishApprovalId: string | null }[];
    },
    patchedIds: readonly string[],
    dto: PostUpdateInput,
    tx: Prisma.TransactionClient,
  ): Promise<void> => {
    if (!approvals || isDeliveryRecord(dto)) return;
    for (const row of plan.rows)
      if (row.publishApprovalId && patchedIds.includes(row.id))
        await approvals.assertPostMutable(plan.organizationId, row.id, tx);
  },
);

/**
 * The `PostsService` collaborators `preparePostPatchWrite` needs. Passed
 * explicitly rather than reached through `this` so the patch-time validation
 * and write planning stay outside the service file, which is at its
 * runtime-complexity ceiling.
 */
export type PostPatchServiceContext = {
  findOne: (params: Record<string, unknown>) => Promise<PostDocument | null>;
  logger: Pick<LoggerService, 'log'>;
  prisma: Pick<PrismaService, 'post'> & PostReferenceClient;
  transaction?: Prisma.TransactionClient;
  organizationId: string;
  childIds?: readonly string[];
  /** The caller fences the move itself; see `generationPlaceholderWhere`. */
  isGenerationPlaceholder?: boolean;
  publishApprovalsService?: Pick<PublishApprovalsService, 'assertPostMutable'>;
};

type PatchApprovalContext = {
  organizationId: string;
  publishApprovalId: string | null;
} | null;

export type PreparedPostPatch = {
  approvalContext: PatchApprovalContext;
  currentPost: PostDocument | null;
  isPublishingPost: boolean;
  prismaWriteData: Record<string, unknown>;
  requestedExecutionState: TargetExecutionState | undefined;
};

async function readPostPatchApprovalContext(
  context: PostPatchServiceContext,
  id: string,
  changesApprovalScope: boolean,
): Promise<PatchApprovalContext> {
  const approvalContext = changesApprovalScope
    ? await context.prisma.post.findFirst({
        select: { organizationId: true, publishApprovalId: true },
        where: {
          id,
          isDeleted: false,
          organizationId: context.organizationId,
        },
      })
    : null;
  if (approvalContext?.publishApprovalId && context.publishApprovalsService) {
    await context.publishApprovalsService.assertPostMutable(
      approvalContext.organizationId,
      id,
      context.transaction,
    );
  }
  return approvalContext;
}

/**
 * Resolve every piece of state `patch()` needs before it writes — the
 * approval context, the credential-derived platform, the current row (when
 * an edit could affect an already-scheduled target), the channel-contract
 * re-check (#5193), the Prisma write payload, and the child-post schedule
 * cascade — and perform the cascade write itself. `patch()` only applies the
 * resulting payload to the post itself and runs its post-write side effects.
 */
export async function preparePostPatchWrite(
  context: PostPatchServiceContext,
  id: string,
  dto: PostUpdateInput,
): Promise<PreparedPostPatch> {
  const requestedExecutionState = dto.targetExecutionState;
  const requestedVisibility = dto.visibility;
  const isPublishingPost =
    requestedExecutionState === TargetExecutionState.PUBLISHED;
  const isPublishingTarget =
    isPublishingPost ||
    requestedExecutionState === TargetExecutionState.PUBLISHING;
  const changesApprovalScope = Object.keys(dto).some((key) =>
    PUBLISH_APPROVAL_MATERIAL_FIELDS.has(key),
  );
  const approvalContext = await readPostPatchApprovalContext(
    context,
    id,
    changesApprovalScope,
  );

  let resolvedPlatform: string | undefined;
  if (dto.credentialId && approvalContext) {
    const credential = await context.prisma.credential.findFirst({
      select: { platform: true },
      where: {
        id: dto.credentialId,
        isConnected: true,
        isDeleted: false,
        organizationId: approvalContext.organizationId,
      },
    });
    if (!credential) {
      throw new BadRequestException(
        'The selected publishing credential is unavailable for this organization.',
      );
    }
    const domainPlatform = fromPrismaCredentialPlatform(credential.platform);
    if (!domainPlatform) {
      throw new BadRequestException(
        `Unknown credential platform: ${credential.platform}`,
      );
    }
    resolvedPlatform = domainPlatform;
  }

  const requestedPlatform = resolvedPlatform ?? dto.platform;
  let currentPost: PostDocument | null = null;
  // Broader than the credential/platform-presence check below: also loads
  // the current row when the edit could invalidate an *already* scheduled
  // target (media, credential, caption, settings), not only when this call
  // is the one newly setting SCHEDULED.
  const touchesScheduleRevalidationFields = Object.keys(dto).some((key) =>
    SCHEDULE_REVALIDATION_FIELDS.has(key),
  );

  if (
    requestedExecutionState !== undefined ||
    isPublishingTarget ||
    requestedVisibility !== undefined ||
    touchesScheduleRevalidationFields
  ) {
    currentPost = await context.findOne({ id });
    if (
      currentPost &&
      requestedExecutionState !== undefined &&
      !context.isGenerationPlaceholder
    ) {
      assertPostExecutionTransition(
        storedExecutionState(currentPost.targetExecutionState),
        requestedExecutionState,
        'system',
      );
    }
    if (currentPost) {
      const targetCredentialId = dto.credentialId ?? currentPost.credentialId;
      const targetPlatform = requestedPlatform ?? currentPost.platform;
      assertPublishTarget(
        requestedExecutionState,
        targetCredentialId,
        targetPlatform,
      );
    }
  }

  const targetPlatform = requestedPlatform ?? currentPost?.platform;
  const effectiveExecutionState =
    requestedExecutionState ?? currentPost?.targetExecutionState;
  if (
    currentPost &&
    (requestedVisibility !== undefined ||
      isPublishingTarget ||
      (requestedPlatform !== undefined &&
        effectiveExecutionState === TargetExecutionState.DRAFT))
  ) {
    assertVisibilitySupported(
      requestedVisibility ?? resolvePostVisibility(currentPost.visibility),
      targetPlatform,
    );
  }

  const { ingredients, tags } = dto;
  const linkedMedia = await assertPostReferencesInOrganization(
    context.prisma,
    context.organizationId,
    {
      contentRunId: dto.contentRunId,
      ingredients,
      personaId: dto.personaId,
      tags,
    },
    id,
  );

  // Choke point for #5193: this covers both a PATCH that newly schedules a
  // post and one that edits material fields (media, credential, caption,
  // settings) on a post that is already SCHEDULED — the latter is the
  // "editing media or the credential on a scheduled post re-validates it"
  // acceptance criterion, since `patch()` writes directly and never routes
  // through `PostLifecycleService`.
  let bookedColumns: Record<string, unknown> = {};
  if (
    currentPost &&
    effectiveExecutionState === TargetExecutionState.SCHEDULED
  ) {
    const fields = {
      brandId: dto.brandId ?? currentPost.brandId,
      caption: dto.description ?? currentPost.description,
      category: (dto.category as string | undefined) ?? currentPost.category,
      credentialId: dto.credentialId ?? currentPost.credentialId,
      ingredients:
        ingredients === undefined ? currentPost.ingredients : linkedMedia,
      platform: targetPlatform,
      publishMode: 'scheduled' as const,
      settings:
        (dto.targetSettings as Record<string, unknown> | undefined) ??
        (currentPost.targetSettings as Record<string, unknown> | undefined),
      visibility: requestedVisibility ?? currentPost.visibility,
    };
    if (changesBooking(dto)) {
      bookedColumns = await assertBookableChannelTarget(
        context.prisma,
        context.organizationId,
        fields,
      );
    } else {
      assertValidChannelTargetSchedule(fields);
    }
  }

  const dtoRecord = dto as unknown as Record<string, unknown>;

  const prismaWriteData: Record<string, unknown> = {
    ...pickDefinedFields(dtoRecord, POST_SCALAR_FIELDS),
    ...bookedColumns,
    ...(resolvedPlatform !== undefined && { platform: resolvedPlatform }),
    ...(ingredients !== undefined && {
      ingredientLinks: replacePostIngredientLinks(ingredients),
    }),
    ...(tags !== undefined && {
      tags: { set: tags.map((entryId) => ({ id: entryId })) },
    }),
  };
  if (requestedExecutionState) {
    prismaWriteData.targetExecutionState = requestedExecutionState;
  }
  if (requestedVisibility) {
    prismaWriteData.visibility = requestedVisibility;
  }

  applyPreparedTimezone(context, dto, prismaWriteData);

  await applyPreparedChildSchedule(
    context,
    id,
    dto,
    currentPost,
    requestedExecutionState,
    resolvedPlatform,
    prismaWriteData,
  );

  return {
    approvalContext,
    currentPost,
    isPublishingPost,
    prismaWriteData,
    requestedExecutionState,
  };
}

async function applyPreparedChildSchedule(
  context: PostPatchServiceContext,
  id: string,
  dto: PostUpdateInput,
  currentPost: PostDocument | null,
  requestedExecutionState: TargetExecutionState | undefined,
  resolvedPlatform: string | undefined,
  prismaWriteData: Record<string, unknown>,
): Promise<void> {
  // If parent post is being scheduled, automatically schedule all children
  if (
    requestedExecutionState === TargetExecutionState.SCHEDULED &&
    currentPost &&
    !currentPost.parentId
  ) {
    const updateResult = await context.prisma.post.updateMany({
      data: {
        credentialId: dto.credentialId ?? currentPost.credentialId,
        platform: resolvedPlatform ?? currentPost.platform,
        targetExecutionState: TargetExecutionState.SCHEDULED,
        ...(prismaWriteData.scheduledDate
          ? { scheduledDate: prismaWriteData.scheduledDate as Date }
          : {}),
      },
      where: {
        ...(context.childIds ? { id: { in: [...context.childIds] } } : {}),
        isDeleted: false,
        organizationId: currentPost.organizationId,
        parentId: id,
        targetExecutionState: {
          not: TargetExecutionState.PUBLISHED,
        },
      },
    });

    if (context.childIds && updateResult.count !== context.childIds.length)
      throw new ConflictException(
        'Post child schedule selection changed during mutation.',
      );
    context.logger.log(`Auto-scheduled children for parent post ${id}`, {
      childrenUpdated: updateResult.count,
      parentId: id,
      executionState: TargetExecutionState.SCHEDULED,
    });
  }
}

function applyPreparedTimezone(
  context: PostPatchServiceContext,
  dto: PostUpdateInput,
  prismaWriteData: Record<string, unknown>,
): void {
  // Convert scheduledDate from user timezone to UTC if timezone is provided
  if (dto.scheduledDate && dto.timezone) {
    const convertedDate = TimezoneUtil.convertToUTC(
      new Date(dto.scheduledDate),
      dto.timezone,
    );

    context.logger.log(
      `Converting scheduledDate from ${dto.timezone} to UTC: ${dto.scheduledDate} → ${convertedDate.toISOString()}`,
    );

    prismaWriteData.scheduledDate = convertedDate;
  }
}
