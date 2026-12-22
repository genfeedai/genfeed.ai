import {
  isYoutubeHiddenFromWebhooks,
  isYoutubePlatform,
} from '@api/action-origin/youtube-app-only.policy';
import { PUBLISHED_AND_LIVE_WHERE } from '@api/collections/posts/services/post-provider-draft.filter';
import { PostsService } from '@api/collections/posts/services/posts.service';
import { customLabels } from '@api/helpers/utils/pagination.util';
import { ServerFunnelCaptureService } from '@api/services/analytics/server-funnel-capture.service';
import {
  PUBLISH_WEBHOOK_JOB_ID_PREFIX,
  WebhookDispatchService,
} from '@api/services/webhook-client/webhook-dispatch.service';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { scopedWhere } from '@api/tenancy/scoped-where';
import { ReleaseStatus, TargetExecutionState } from '@genfeedai/contracts';
import {
  classifyPublishWebhookError,
  createPublishWebhookEventId,
  PUBLISH_WEBHOOK_SCHEMA_VERSION,
  type PublishWebhookPayload,
  type PublishWebhookRelease,
  type PublishWebhookTarget,
  publishWebhookPayloadSchema,
  redactPublishWebhookText,
} from '@genfeedai/contracts/api-types/contracts/publish-webhook-events.contract';
import {
  deriveReleaseStatusProjectionFromTargets,
  isProviderDraftDelivered,
} from '@genfeedai/contracts/api-types/contracts/scheduler.contract';
import {
  FIRST_SUCCESSFUL_PUBLISH_EVENT,
  POST_PUBLISHED_EVENT,
} from '@genfeedai/contracts/constants';
import type { IWebhookDeliveryStatus } from '@genfeedai/contracts/interfaces';
import { readNonBlankStringOrNull } from '@genfeedai/utils/data/extract.util';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { Injectable, Optional } from '@nestjs/common';
import * as Sentry from '@sentry/nestjs';

type PublishWebhookPostSnapshot = {
  brand?: unknown;
  credential?: unknown;
  credentialId?: unknown;
  externalId?: unknown;
  externalShortcode?: unknown;
  groupId?: unknown;
  id?: unknown;
  isDeleted?: unknown;
  organization?: unknown;
  organizationId?: unknown;
  platform?: unknown;
  publicationDate?: unknown;
  publishedAt?: unknown;
  scheduledDate?: unknown;
  status?: unknown;
  targetExecutionState?: unknown;
  url?: unknown;
  user?: unknown;
  userId?: unknown;
};

type PublishOutcomeInput = {
  errorCode?: string | null;
  errorMessage?: string | null;
  externalProviderId?: string | null;
  externalShortcode?: string | null;
  occurredAt?: Date;
  platform?: string | null;
  post: PublishWebhookPostSnapshot;
  publishedAt?: Date | string | null;
  retryable?: boolean;
  url?: string | null;
};

type TerminalTargetResolution =
  | {
      reason: 'terminal';
      targets: PublishWebhookTarget[];
    }
  | {
      reason: 'non-terminal';
    };

@Traced()
@Injectable()
export class PublishEventWebhookService {
  private readonly constructorName = 'PublishEventWebhookService';

  constructor(
    private readonly logger: LoggerService,
    private readonly postsService: PostsService,
    private readonly webhookDispatchService: WebhookDispatchService,
    @Optional()
    private readonly prisma?: PrismaService,
    @Optional()
    private readonly funnelCaptureService?: ServerFunnelCaptureService,
  ) {}

  async emitPostPublished(input: PublishOutcomeInput): Promise<void> {
    await this.emitPostOutcome(input, TargetExecutionState.PUBLISHED);
    this.capturePostPublishedBestEffort(input);
    this.captureFirstSuccessfulPublishBestEffort(input);
  }

  /**
   * Best-effort PostHog capture for `post_published`: one event per confirmed
   * publish on every platform and delivery path (the client only ever emitted
   * it from the newsletter editor). Same identity rules as
   * `captureFirstSuccessfulPublishBestEffort`: keyed on the post's owning
   * user, skipped when the post carries none. Never throws.
   */
  private capturePostPublishedBestEffort(input: PublishOutcomeInput): void {
    const { funnelCaptureService } = this;
    const organizationId = readReferenceId(input.post.organizationId);
    const userId = readReferenceId(input.post.userId);
    if (!funnelCaptureService || !organizationId || !userId) {
      return;
    }

    void funnelCaptureService
      .capture({
        distinctId: userId,
        event: POST_PUBLISHED_EVENT,
        organizationId,
        properties: {
          $groups: { organization: organizationId },
          platform: input.platform ?? 'unknown',
          surface: 'social',
        },
      })
      .catch((error: unknown) => {
        this.logger.warn(
          `${this.constructorName} post_published funnel capture skipped`,
          { error: error instanceof Error ? error.message : error },
        );
      });
  }

  /**
   * Best-effort PostHog capture for `first_successful_publish`
   * (genfeedai/genfeed.ai#4969), added to this existing dependency of
   * `ScheduledPostDeliveryService` (and the YouTube/TikTok status crons, and
   * the YouTube upload-completion service — every caller of
   * `emitPostPublished`) rather than as a new dependency of any of
   * them, to stay off the runtime-complexity ratchet those files are already
   * near. `emitPostPublished` fires once a post is confirmed published
   * by the provider on every platform and delivery path, so this is a
   * strictly better hook than any single caller alone.
   *
   * Identity mirrors the client SDK: `identifyAnalyticsUser` (posthog-client.ts)
   * calls `client.identify(user.id, ...)` — the same canonical user id
   * `OnboardingCreditGrantsService.captureOnboardingCompletedBestEffort` uses
   * as `distinctId` — and `AnalyticsOrganizationSync` calls
   * `client.group('organization', orgId)` rather than putting the org on the
   * person. A PostHog funnel only joins steps sharing one person's
   * `distinct_id`, so this must key off the post's owning user, not the
   * organization, or it can never join `signup_completed` /
   * `onboarding_completed` into the same funnel. Skips the capture — never
   * invents an identity — when the post carries no `userId`. Fires once per
   * organization, gated on a `prisma.post.count` "first ever" check — the
   * same best-effort idempotency style `markOnboardingCompleteFromInvoice`
   * uses for its once-per-user flag. Never throws.
   */
  private captureFirstSuccessfulPublishBestEffort(
    input: PublishOutcomeInput,
  ): void {
    const { funnelCaptureService, prisma } = this;
    if (!funnelCaptureService || !prisma) {
      return;
    }

    const organizationId = readReferenceId(input.post.organizationId);
    const postId = readReferenceId(input.post.id);
    const userId = readReferenceId(input.post.userId);
    if (!organizationId || !postId || !userId) {
      return;
    }

    void (async () => {
      const priorPublishCount = await prisma.post.count({
        where: scopedWhere(organizationId, {
          id: { not: postId },
          ...PUBLISHED_AND_LIVE_WHERE,
        }),
      });
      if (priorPublishCount > 0) {
        return;
      }
      await funnelCaptureService.capture({
        distinctId: userId,
        event: FIRST_SUCCESSFUL_PUBLISH_EVENT,
        organizationId,
        properties: {
          $groups: { organization: organizationId },
          platform: input.platform ?? 'unknown',
          surface: 'social',
        },
      });
    })().catch((error: unknown) => {
      this.logger.warn(
        `${this.constructorName} first-publish funnel capture skipped`,
        {
          error: error instanceof Error ? error.message : error,
          organizationId,
          postId,
        },
      );
      Sentry.captureException(error, { extra: { organizationId, postId } });
    });
  }

  async emitPostFailed(input: PublishOutcomeInput): Promise<void> {
    await this.emitPostOutcome(input, TargetExecutionState.FAILED);
  }

  private async emitPostOutcome(
    input: PublishOutcomeInput,
    status: TargetExecutionState.PUBLISHED | TargetExecutionState.FAILED,
  ): Promise<void> {
    try {
      const organizationId = readReferenceId(input.post.organizationId);
      const targetId = readReferenceId(input.post.id);

      if (!organizationId || !targetId) {
        this.logger.warn(`${this.constructorName} skipped publish webhook`, {
          hasOrganizationId: Boolean(organizationId),
          hasTargetId: Boolean(targetId),
        });
        return;
      }

      const occurredAt = input.occurredAt ?? new Date();
      const occurredAtIso = occurredAt.toISOString();
      const releaseId = readReleaseId(input.post, targetId);
      const target = this.buildTarget(input, targetId, status, occurredAtIso);
      if (isWebhookHiddenTarget(target)) {
        // The YouTube target sends no event of its own; the release event
        // still reports the other networks once every target is done.
        await this.emitReleaseOutcomeIfTerminal({
          currentTarget: target,
          occurredAtIso,
          organizationId,
          post: input.post,
          releaseId,
        });
        return;
      }
      const targetEvent =
        status === TargetExecutionState.PUBLISHED
          ? 'target.published'
          : 'target.failed';
      const targetReleaseStatus =
        status === TargetExecutionState.PUBLISHED
          ? ReleaseStatus.PUBLISHED
          : ReleaseStatus.FAILED;

      const targetPayload = publishWebhookPayloadSchema.parse({
        event: targetEvent,
        eventId: createPublishWebhookEventId({
          event: targetEvent,
          releaseId,
          status,
          targetId,
        }),
        occurredAt: occurredAtIso,
        release: this.buildRelease(
          releaseId,
          targetReleaseStatus,
          [target],
          input.post,
        ),
        schemaVersion: PUBLISH_WEBHOOK_SCHEMA_VERSION,
        target,
        timestamp: occurredAtIso,
      });

      await this.queuePublishWebhook(organizationId, targetPayload);
      await this.emitReleaseOutcomeIfTerminal({
        currentTarget: target,
        occurredAtIso,
        organizationId,
        post: input.post,
        releaseId,
      });
    } catch (error: unknown) {
      this.logger.error(
        `${this.constructorName} failed to emit publish event`,
        {
          error: redactPublishWebhookText(
            (error as Error)?.message || 'Publish webhook emission failed',
          ),
          postId: readReferenceId(input.post.id),
        },
      );
    }
  }

  private async emitReleaseOutcomeIfTerminal(input: {
    currentTarget: PublishWebhookTarget;
    occurredAtIso: string;
    organizationId: string;
    post: PublishWebhookPostSnapshot;
    releaseId: string;
  }): Promise<void> {
    const targetResolution = await this.resolveTerminalReleaseTargets(
      input.post,
      input.currentTarget,
    );

    if (targetResolution.reason !== 'terminal') {
      return;
    }

    const targets = targetResolution.targets.filter(
      (target) => !isWebhookHiddenTarget(target),
    );
    if (targets.length === 0) {
      return;
    }

    const projection = deriveReleaseStatusProjectionFromTargets(
      targets.map((target) => target.status),
    );
    for (const diagnostic of projection.diagnostics) {
      this.logger.warn(
        `${this.constructorName} release status derivation failed closed`,
        { ...diagnostic, releaseId: input.releaseId },
      );
    }
    const releaseStatus = projection.status;
    if (
      releaseStatus !== ReleaseStatus.PUBLISHED &&
      releaseStatus !== ReleaseStatus.PARTIALLY_PUBLISHED &&
      releaseStatus !== ReleaseStatus.FAILED
    ) {
      return;
    }

    const releaseEvent =
      releaseStatus === ReleaseStatus.PUBLISHED
        ? 'release.published'
        : releaseStatus === ReleaseStatus.PARTIALLY_PUBLISHED
          ? 'release.partially_published'
          : 'release.failed';

    const releasePayload = publishWebhookPayloadSchema.parse({
      event: releaseEvent,
      eventId: createPublishWebhookEventId({
        event: releaseEvent,
        releaseId: input.releaseId,
        status: releaseStatus,
      }),
      occurredAt: input.occurredAtIso,
      release: this.buildRelease(
        input.releaseId,
        releaseStatus,
        targets,
        input.post,
      ),
      schemaVersion: PUBLISH_WEBHOOK_SCHEMA_VERSION,
      targets,
      timestamp: input.occurredAtIso,
    });

    await this.queuePublishWebhook(input.organizationId, releasePayload);
  }

  private async resolveTerminalReleaseTargets(
    post: PublishWebhookPostSnapshot,
    currentTarget: PublishWebhookTarget,
  ): Promise<TerminalTargetResolution> {
    const groupId = readNonBlankStringOrNull(post.groupId);
    if (!groupId) {
      return { reason: 'terminal', targets: [currentTarget] };
    }

    try {
      const result = (await this.postsService.findAll(
        {
          include: { credential: true },
          where: {
            groupId,
            isDeleted: false,
            parentId: null,
          },
        },
        {
          customLabels,
          limit: 100,
          page: 1,
        },
      )) as unknown as {
        docs?: PublishWebhookPostSnapshot[];
        total?: number;
      };

      if (
        typeof result.total === 'number' &&
        result.total !== (result.docs?.length ?? 0)
      ) {
        this.logger.warn(
          `${this.constructorName} skipped incomplete release projection`,
          {
            groupId,
            loadedTargetCount: result.docs?.length ?? 0,
            totalTargetCount: result.total,
          },
        );
        return { reason: 'non-terminal' };
      }

      const targets = new Map<string, PublishWebhookTarget>();
      for (const groupPost of result.docs ?? []) {
        const targetId = readReferenceId(groupPost.id);
        if (!targetId) {
          return { reason: 'non-terminal' };
        }

        if (targetId === currentTarget.id) {
          targets.set(targetId, currentTarget);
          continue;
        }

        const terminalState = mapPostToTerminalTargetState(groupPost);
        if (!terminalState) {
          return { reason: 'non-terminal' };
        }

        targets.set(
          targetId,
          this.buildTarget(
            { post: groupPost },
            targetId,
            terminalState,
            toIsoString(groupPost.publicationDate ?? groupPost.publishedAt) ??
              new Date().toISOString(),
          ),
        );
      }

      if (!targets.has(currentTarget.id)) {
        targets.set(currentTarget.id, currentTarget);
      }

      return { reason: 'terminal', targets: [...targets.values()] };
    } catch (error: unknown) {
      this.logger.warn(
        `${this.constructorName} failed to resolve release target group`,
        {
          error: redactPublishWebhookText(
            (error as Error)?.message ||
              'Publish webhook target resolution failed',
          ),
          groupId,
          targetId: currentTarget.id,
        },
      );
      return { reason: 'non-terminal' };
    }
  }

  private buildTarget(
    input: PublishOutcomeInput,
    targetId: string,
    status: TargetExecutionState.PUBLISHED | TargetExecutionState.FAILED,
    occurredAtIso: string,
  ): PublishWebhookTarget {
    const errorMessage =
      status === TargetExecutionState.FAILED
        ? redactPublishWebhookText(input.errorMessage || 'Publish failed')
        : null;
    const errorClass = errorMessage
      ? classifyPublishWebhookError(errorMessage)
      : null;

    return {
      credential: {
        id: readReferenceId(input.post.credentialId) ?? 'unknown',
      },
      error:
        errorMessage && errorClass
          ? {
              class: errorClass,
              code: input.errorCode
                ? redactPublishWebhookText(input.errorCode)
                : errorClass,
              message: errorMessage,
              retryable: input.retryable ?? false,
            }
          : null,
      externalProviderId:
        readNonBlankStringOrNull(input.externalProviderId) ??
        readNonBlankStringOrNull(input.post.externalId),
      externalShortcode:
        readNonBlankStringOrNull(input.externalShortcode) ??
        readNonBlankStringOrNull(input.post.externalShortcode),
      id: targetId,
      platform:
        input.platform ??
        readNonBlankStringOrNull(input.post.platform) ??
        'unknown',
      publishedAt:
        status === TargetExecutionState.PUBLISHED
          ? (toIsoString(
              input.publishedAt ??
                input.post.publicationDate ??
                input.post.publishedAt,
            ) ?? occurredAtIso)
          : null,
      scheduledAt: toIsoString(input.post.scheduledDate),
      status,
      // A provider that withholds a public URL (TikTok) reports an empty string,
      // which the payload schema rejects, so a blank URL is no URL.
      url:
        readNonBlankStringOrNull(input.url) ??
        readNonBlankStringOrNull(input.post.url),
    };
  }

  private buildRelease(
    releaseId: string,
    releaseStatus:
      | ReleaseStatus.PUBLISHED
      | ReleaseStatus.PARTIALLY_PUBLISHED
      | ReleaseStatus.FAILED,
    targets: PublishWebhookTarget[],
    post: PublishWebhookPostSnapshot,
  ): PublishWebhookRelease {
    const publishedTargets = targets.filter(
      (target) => target.status === TargetExecutionState.PUBLISHED,
    );

    return {
      id: releaseId,
      publishedAt:
        releaseStatus === ReleaseStatus.PUBLISHED
          ? (publishedTargets[0]?.publishedAt ?? null)
          : null,
      scheduledAt: toIsoString(post.scheduledDate),
      status: releaseStatus,
      targetSummary: {
        failed: targets.filter(
          (target) => target.status === TargetExecutionState.FAILED,
        ).length,
        published: publishedTargets.length,
        total: targets.length,
      },
    };
  }

  private async queuePublishWebhook(
    organizationId: string,
    payload: PublishWebhookPayload,
  ): Promise<IWebhookDeliveryStatus | null> {
    return this.webhookDispatchService.dispatch(organizationId, payload, {
      jobIdPrefix: PUBLISH_WEBHOOK_JOB_ID_PREFIX,
      logLabel: `${this.constructorName} publish`,
    });
  }
}

/** A YouTube target stays out of every webhook while YouTube is app-only. */
function isWebhookHiddenTarget(target: PublishWebhookTarget): boolean {
  return isYoutubePlatform(target.platform) && isYoutubeHiddenFromWebhooks();
}

function mapPostToTerminalTargetState(
  post: PublishWebhookPostSnapshot,
): TargetExecutionState.PUBLISHED | TargetExecutionState.FAILED | null {
  const executionState = readNonBlankStringOrNull(post.targetExecutionState);
  // A draft the provider holds still waits on the person: the release is not
  // finished, so no release event reports it as published.
  if (
    isProviderDraftDelivered({
      externalId: readNonBlankStringOrNull(post.externalId),
      publicationDate: toIsoString(post.publicationDate),
      publishedAt: toIsoString(post.publishedAt),
      targetExecutionState: executionState,
    })
  ) {
    return null;
  }
  if (executionState === TargetExecutionState.PUBLISHED) {
    return TargetExecutionState.PUBLISHED;
  }
  if (executionState === TargetExecutionState.FAILED) {
    return TargetExecutionState.FAILED;
  }

  switch (readNonBlankStringOrNull(post.status)) {
    case 'public':
    case 'private':
    case 'unlisted':
      return TargetExecutionState.PUBLISHED;
    case 'failed':
      return TargetExecutionState.FAILED;
    default:
      return null;
  }
}

function readReleaseId(
  post: PublishWebhookPostSnapshot,
  fallbackId: string,
): string {
  return readNonBlankStringOrNull(post.groupId) ?? fallbackId;
}

function readReferenceId(value: unknown): string | null {
  if (typeof value === 'string' && value.trim()) {
    return value;
  }

  if (!value || typeof value !== 'object') {
    return null;
  }

  return readNonBlankStringOrNull((value as Record<string, unknown>).id);
}

function toIsoString(value: unknown): string | null {
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return value.toISOString();
  }

  if (typeof value === 'string' && value.trim()) {
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? null : date.toISOString();
  }

  return null;
}
