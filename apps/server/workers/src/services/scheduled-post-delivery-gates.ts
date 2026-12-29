import type { CredentialPublishingReadinessService } from '@api/collections/credentials/services/credential-publishing-readiness.service';
import type { OrganizationDocument } from '@api/collections/organizations/schemas/organization.schema';
import type { OrganizationsService } from '@api/collections/organizations/services/organizations.service';
import {
  assertBreakoutPublicationDispatch,
  isBreakoutPublicationHold,
} from '@api/collections/outliers/services/breakout-publication-fence.util';
import type { PostEntity } from '@api/collections/posts/entities/post.entity';
import type { ScheduledPostWorkflowInput } from '@api/collections/posts/services/scheduled-post-workflow-definition';
import type { PostLinkShortenerService } from '@api/collections/tracked-links/services/post-link-shortener.service';
import {
  type CredentialDocument,
  type ServerCredentialStore,
  type ServerPublisherFactory,
  TIKTOK_APP_HANDOFF_SETTING,
  WORKFLOW_APPROVED_SCHEDULE_SETTING,
} from '@api/index';
import type { MediaReadinessService } from '@api/services/media-readiness/media-readiness.service';
import type { QuotaService } from '@api/services/quota/quota.service';
import {
  CredentialPlatform,
  fromPrismaCredentialPlatform,
  type Platform,
  PublishErrorKind,
} from '@genfeedai/contracts';
import {
  isXArticleTargetSettings,
  resolveChannelTargetSettings,
  validateChannelTargetSettings,
} from '@genfeedai/contracts/api-types/contracts';
import {
  PUBLISHING_PAYMENT_REQUIRED_CODE,
  publishingPaymentMessage,
  publishingPaymentUrl,
} from '@genfeedai/contracts/api-types/contracts/publishing-payment.contract';
import { resolvePostVisibility } from '@genfeedai/contracts/api-types/contracts/scheduler.contract';
import {
  TIKTOK_DELIVERY_MODE_APP,
  TIKTOK_DELIVERY_MODE_SETTING_KEY,
} from '@genfeedai/contracts/api-types/contracts/tiktok-publishing.contract';
import { PublishError } from '@genfeedai/contracts/interfaces';
import type { LoggerService } from '@libs/logger/logger.service';
import type { PrismaService } from '@libs/prisma/prisma.service';
import { getErrorMessage } from '@libs/utils/error/get-error-message.util';
import {
  createQuotaExceededActivity,
  type QuotaCheckResult,
} from '@workers/crons/posts/post-publish-error.util';
import { createPostLinkShortener } from '@workers/services/post-link-shortener.factory';
import {
  PUBLISH_MEDIA_CONVERTING_CODE,
  SCHEDULED_POST_MISSED_CODE,
  SCHEDULED_POST_MISSED_MESSAGE,
} from '@workers/services/scheduled-post.constants';
import { readPostString } from '@workers/services/scheduled-post.utils';
import type {
  DeliveryGateFailure,
  DeliveryLoad,
  PostDeliveryIds,
  PreparedPostDelivery,
} from '@workers/services/scheduled-post-delivery.types';
import {
  collectMediaGateAssetIds,
  MAX_UNCHECKED_MEDIA_HOLDS,
  readMediaGateOutcome,
  readThreadChildren,
  toValidationMedia,
} from '@workers/services/scheduled-post-media-gate.util';
import {
  createScheduledTimeMissedActivity,
  isScheduledTimeMissed,
} from '@workers/services/scheduled-post-missed.util';
import type { ScheduledPostXBilling } from '@workers/services/scheduled-post-x-billing';

function toDomainPlatform(
  platform: CredentialDocument['platform'] | string | null | undefined,
): string {
  return (
    fromPrismaCredentialPlatform(String(platform ?? '')) ??
    String(platform ?? '')
  );
}

export function readDeliveryIds(post: PostEntity): PostDeliveryIds {
  return {
    brandId: readPostString(post, ['brandId']),
    credentialId: readPostString(post, ['credentialId']),
    organizationId: readPostString(post, ['organizationId']),
    userId: readPostString(post, ['userId']),
  };
}

/**
 * Resource loading, publisher preparation and the pre-provider gates of a
 * scheduled delivery. Gates only report a failure; the delivery decides when
 * to record it, because only the holder of a fresh reservation may fail the
 * target.
 */
export class ScheduledPostDeliveryGates {
  private readonly linkShortener: PostLinkShortenerService;

  constructor(
    private readonly logger: LoggerService,
    private readonly credentialsService: ServerCredentialStore,
    private readonly organizationsService: OrganizationsService,
    private readonly quotaService: QuotaService,
    private readonly publisherFactory: ServerPublisherFactory,
    private readonly publishingReadinessService: CredentialPublishingReadinessService,
    private readonly prisma: PrismaService,
    private readonly mediaReadinessService: MediaReadinessService,
    private readonly xBilling?: ScheduledPostXBilling,
  ) {
    this.linkShortener = createPostLinkShortener(prisma);
  }

  async loadResources(
    post: PostEntity,
    ids: PostDeliveryIds,
    url: string,
  ): Promise<
    DeliveryLoad<{
      credential: CredentialDocument;
      organization: OrganizationDocument;
    }>
  > {
    const credential = (await this.credentialsService.findOne({
      id: ids.credentialId,
      isDeleted: false,
      ...(ids.organizationId ? { organizationId: ids.organizationId } : {}),
    })) as CredentialDocument | null;
    if (!credential) {
      this.logger.error(`${url} credential not found`, { postId: post.id });
      return {
        ok: false,
        failure: {
          code: 'credential_not_found',
          isRetryable: false,
          message: 'Credential not found',
          platform: '',
        },
      };
    }

    const organization = (await this.organizationsService.findOne({
      id: ids.organizationId,
      isDeleted: false,
    })) as OrganizationDocument | null;
    if (!organization) {
      this.logger.error(`${url} organization not found`, {
        postId: post.id,
      });
      return {
        ok: false,
        failure: {
          code: 'organization_not_found',
          isRetryable: false,
          message: 'Organization not found',
          platform: '',
        },
      };
    }

    return { ok: true, value: { credential, organization } };
  }

  /**
   * Credential gates before a provider call: channel readiness, quota and, for
   * X, the credits the post costs with all its replies and comments.
   */
  async checkCredential(
    post: PostEntity,
    ids: PostDeliveryIds,
    credential: CredentialDocument,
    organization: OrganizationDocument,
    url: string,
  ): Promise<DeliveryGateFailure | null> {
    return (
      (await this.checkChannelReady(post, ids, credential, url)) ??
      (await this.checkQuota(post, credential, organization, url)) ??
      (await this.xBilling?.checkCanPublish({
        organizationId: ids.organizationId,
        platform: credential.platform,
        postId: post.id.toString(),
        texts: [post, ...readThreadChildren(post)].map(
          ({ description }) => description,
        ),
        url,
      })) ??
      null
    );
  }

  /**
   * Refuses a post that is long overdue. With an unconfirmed send neither date
   * alone says when the post was last really tried: checking the send dates the
   * post again, and a run that stopped before it sent an overdue post leaves a
   * fresh receipt. The earlier of the two is the real one.
   */
  async checkNotMissed(
    post: PostEntity,
    unconfirmedSince?: Date,
  ): Promise<DeliveryGateFailure | null> {
    const lastTriedAt =
      unconfirmedSince && post.lastAttemptAt
        ? new Date(
            Math.min(
              unconfirmedSince.getTime(),
              new Date(post.lastAttemptAt).getTime(),
            ),
          )
        : post.lastAttemptAt;
    if (!(await isScheduledTimeMissed(this.prisma, post, lastTriedAt)))
      return null;
    return {
      activity: createScheduledTimeMissedActivity(post),
      code: SCHEDULED_POST_MISSED_CODE,
      isRetryable: false,
      message: SCHEDULED_POST_MISSED_MESSAGE,
      platform: toDomainPlatform(post.platform),
    };
  }

  /**
   * Content gates before a provider call: target settings, media and, last and closest to
   * the call, the breakout dispatch fence.
   */
  async checkContent(
    post: PostEntity,
    ids: PostDeliveryIds,
    prepared: PreparedPostDelivery,
    url: string,
  ): Promise<DeliveryGateFailure | null> {
    const targetValidation = validateChannelTargetSettings({
      caption: post.description,
      credentialId: ids.credentialId ?? undefined,
      media: toValidationMedia(post),
      platform: prepared.platform,
      publishMode: 'publish_now',
      settings: resolveChannelTargetSettings(
        prepared.platform,
        post.targetSettings,
      ),
      visibility: prepared.context.visibility,
    });
    if (!targetValidation.valid) {
      return {
        code: 'channel_target_invalid',
        isRetryable: false,
        message:
          targetValidation.errors[0]?.message ??
          'Channel target validation failed',
        platform: prepared.platform,
      };
    }

    return (
      (await this.checkMediaReady(post, ids, prepared.platform, url)) ??
      (await this.checkBreakoutPublication(post, ids, prepared.platform, url))
    );
  }

  /**
   * Dispatch fence of a breakout response, the last gate before the provider call: the
   * actor pinned on the generating execution must still be authorized and the evidence
   * current. Ordinary posts pass. A hold is terminal; an infrastructure error propagates
   * and takes the delivery's normal retry path.
   */
  private async checkBreakoutPublication(
    post: PostEntity,
    ids: PostDeliveryIds,
    platform: Platform,
    url: string,
  ): Promise<DeliveryGateFailure | null> {
    if (!ids.organizationId) return null;
    try {
      await assertBreakoutPublicationDispatch(this.prisma, {
        organizationId: ids.organizationId,
        postId: String(post.id),
      });
      return null;
    } catch (error: unknown) {
      if (!isBreakoutPublicationHold(error)) throw error;
      const message = getErrorMessage(error);
      this.logger.warn(`${url} breakout publication held`, {
        error: message,
        postId: post.id,
      });
      return {
        code: 'breakout_publication_held',
        isRetryable: false,
        message,
        platform,
      };
    }
  }

  /**
   * A breakout fence denial raised while entering PUBLISHING. Only a hold on a breakout post is
   * terminal; anything else (infrastructure, an ordinary post's error) keeps its retry path.
   */
  breakoutDispatchDenial(
    post: PostEntity,
    error: unknown,
    url: string,
  ): DeliveryGateFailure | null {
    if (
      !isBreakoutPublicationHold(error) ||
      !readPostString(post, ['breakoutOutputId'])
    )
      return null;
    const message = getErrorMessage(error);
    this.logger.warn(`${url} breakout publication held`, {
      error: message,
      postId: post.id,
    });
    return {
      code: 'breakout_publication_held',
      isRetryable: false,
      message,
      platform: '',
    };
  }

  async prepare(
    post: PostEntity,
    source: ScheduledPostWorkflowInput['source'],
    ids: PostDeliveryIds,
    credential: CredentialDocument,
    organization: OrganizationDocument,
    url: string,
  ): Promise<DeliveryLoad<PreparedPostDelivery>> {
    const prepared = this.buildPreparedDelivery(
      post,
      source,
      ids,
      credential,
      organization,
    );
    if (prepared) {
      return { ok: true, value: await this.withShortLinks(prepared, url) };
    }

    const platform = String(credential.platform ?? '');
    this.logger.error(`${url} unsupported platform`, {
      platform,
      postId: post.id,
    });
    return {
      ok: false,
      failure: {
        code: 'unsupported_platform',
        isRetryable: false,
        message: 'Unsupported platform',
        platform: fromPrismaCredentialPlatform(platform) ?? platform,
      },
    };
  }

  /**
   * The delivery with the caption's URLs swapped for tracked short links.
   * Best effort: any failure keeps the caption as written, since a missed
   * click count must never block a post.
   */
  private async withShortLinks(
    prepared: PreparedPostDelivery,
    url: string,
  ): Promise<PreparedPostDelivery> {
    const { context } = prepared;
    if (isXArticleTargetSettings(prepared.platform, context.settings)) {
      return prepared;
    }
    try {
      const description = await this.linkShortener.shortenPostLinks({
        description: context.post.description,
        organizationId: context.organizationId,
        platform: prepared.platform,
        postId: context.postId,
      });
      return description === context.post.description
        ? prepared
        : {
            ...prepared,
            context: { ...context, post: { ...context.post, description } },
          };
    } catch (error: unknown) {
      this.logger.warn(`${url} short links skipped`, {
        error: getErrorMessage(error),
        postId: context.postId,
      });
      return prepared;
    }
  }

  /**
   * Best-effort delivery context for persisting an accepted receipt. Missing
   * credentials or publishers only skip follow-up work; they never fail it.
   */
  async loadRecoveryDelivery(
    post: PostEntity,
    source: ScheduledPostWorkflowInput['source'],
    ids: PostDeliveryIds,
    url: string,
  ): Promise<PreparedPostDelivery | null> {
    try {
      const [credentialRecord, organizationRecord] = await Promise.all([
        this.credentialsService.findOne({
          id: ids.credentialId,
          isDeleted: false,
          ...(ids.organizationId ? { organizationId: ids.organizationId } : {}),
        }),
        this.organizationsService.findOne({
          id: ids.organizationId,
          isDeleted: false,
        }),
      ]);
      const credential = credentialRecord as CredentialDocument | null;
      const organization = organizationRecord as OrganizationDocument | null;
      if (!credential || !organization) return null;
      return this.buildPreparedDelivery(
        post,
        source,
        ids,
        credential,
        organization,
      );
    } catch (error: unknown) {
      this.logger.warn(`${url} recovery delivery context unavailable`, {
        error: getErrorMessage(error),
        postId: post.id.toString(),
      });
      return null;
    }
  }

  private async checkChannelReady(
    post: PostEntity,
    ids: PostDeliveryIds,
    credential: CredentialDocument,
    url: string,
  ): Promise<DeliveryGateFailure | null> {
    const readiness = (
      await this.publishingReadinessService.resolveForCredentials(
        this.prisma,
        ids.organizationId ?? '',
        [ids.credentialId ?? ''],
      )
    ).get(ids.credentialId ?? '');

    if (readiness?.canSchedule) {
      return null;
    }

    const blocking = readiness?.diagnostics.find(
      (diagnostic) => diagnostic.severity === 'error',
    );
    this.logger.error(`${url} channel not ready to publish`, {
      classification: blocking?.classification,
      credentialId: ids.credentialId,
      platform: credential.platform,
      postId: post.id,
      readinessState: readiness?.state ?? 'unresolved',
    });

    return {
      code: blocking?.code ?? 'channel_not_ready',
      isRetryable: readiness?.isRetryable ?? false,
      message: blocking?.message ?? 'Channel is not ready to publish',
      platform: toDomainPlatform(credential.platform),
    };
  }

  private async checkQuota(
    post: PostEntity,
    credential: CredentialDocument,
    organization: OrganizationDocument,
    url: string,
  ): Promise<DeliveryGateFailure | null> {
    const quotaCheck = (await this.quotaService.checkQuota(
      credential,
      organization,
    )) as QuotaCheckResult;
    if (quotaCheck.allowed) {
      return null;
    }

    const platform = toDomainPlatform(credential.platform);
    if (quotaCheck.requiresPayment) {
      // Cloud has no free tier: a post scheduled before the organization paid
      // is refused at delivery, with the way out in its message.
      this.logger.warn(`${url} publishing refused: organization never paid`, {
        platform: credential.platform,
        postId: post.id,
      });
      return {
        code: PUBLISHING_PAYMENT_REQUIRED_CODE,
        isRetryable: false,
        message: publishingPaymentMessage(
          publishingPaymentUrl(organization.slug),
        ),
        platform,
      };
    }

    this.logger.warn(`${url} quota exceeded for ${credential.platform}`, {
      currentCount: quotaCheck.currentCount,
      dailyLimit: quotaCheck.dailyLimit,
      platform: credential.platform,
      postId: post.id,
    });

    return {
      activity: createQuotaExceededActivity(post, quotaCheck, platform),
      code: 'quota_exceeded',
      isRetryable: false,
      message: 'Quota exceeded',
      platform,
    };
  }

  /**
   * Deterministic media readiness gate (#4878).
   *
   * The last check before the provider call, so an asset that breaks the
   * target platform's published media spec is reported as a channel failure
   * instead of bouncing back as a provider error. `warning` diagnostics are
   * recorded and let the publish proceed.
   */
  private async checkMediaReady(
    post: PostEntity,
    ids: PostDeliveryIds,
    platform: Platform,
    url: string,
  ): Promise<DeliveryGateFailure | null> {
    const assetIds = collectMediaGateAssetIds(post);
    if (assetIds.length === 0) {
      return null;
    }

    const outcome = readMediaGateOutcome(
      await this.mediaReadinessService.evaluatePublishReadiness({
        assetIds,
        organizationId: ids.organizationId ?? '',
        platforms: [platform],
      }),
    );
    const context = { platform, postId: post.id };
    if (outcome.warnings.length > 0) {
      this.logger.warn(`${url} media readiness warnings`, {
        ...context,
        diagnostics: outcome.warnings,
      });
    }
    if (outcome.blockers.length === 0) {
      if (outcome.converting.length > 0) {
        throw new PublishError(
          PublishErrorKind.RETRY_LATER,
          'The converted copy of the video is still being made; the post goes out when it is ready.',
          { providerCode: PUBLISH_MEDIA_CONVERTING_CODE },
        );
      }
      if (
        outcome.unchecked.length > 0 &&
        (post.retryCount ?? 0) < MAX_UNCHECKED_MEDIA_HOLDS
      ) {
        throw new PublishError(
          PublishErrorKind.RETRY_LATER,
          'The media could not be checked against the platform limits yet; delivery will be tried again shortly.',
        );
      }
      return null;
    }

    this.logger.error(`${url} media readiness blocked publish`, {
      ...context,
      diagnostics: outcome.blockers,
    });
    return {
      code: outcome.code,
      isRetryable: false,
      message: outcome.message,
      platform,
    };
  }

  private buildPreparedDelivery(
    post: PostEntity,
    source: ScheduledPostWorkflowInput['source'],
    ids: PostDeliveryIds,
    credential: CredentialDocument,
    organization: OrganizationDocument,
  ): PreparedPostDelivery | null {
    const platform = fromPrismaCredentialPlatform(
      String(credential.platform ?? ''),
    );
    const publisher = platform
      ? this.publisherFactory.getPublisher(platform)
      : null;
    if (!platform || !publisher) {
      return null;
    }

    const resolvedSettings = resolveChannelTargetSettings(
      platform,
      post.targetSettings,
    );
    const visibility = resolvePostVisibility(post.visibility);
    const settings =
      source === 'tiktok_app' ||
      (platform === CredentialPlatform.TIKTOK &&
        resolvedSettings[TIKTOK_DELIVERY_MODE_SETTING_KEY] ===
          TIKTOK_DELIVERY_MODE_APP)
        ? {
            ...resolvedSettings,
            [TIKTOK_APP_HANDOFF_SETTING]: true,
          }
        : platform === CredentialPlatform.BEEHIIV &&
            source !== 'publish_now' &&
            post.scheduledDate instanceof Date
          ? {
              ...resolvedSettings,
              [WORKFLOW_APPROVED_SCHEDULE_SETTING]:
                post.scheduledDate.toISOString(),
            }
          : resolvedSettings;

    return {
      context: {
        brandId: ids.brandId ?? '',
        credential,
        organization,
        organizationId: ids.organizationId ?? '',
        post,
        postId: post.id.toString(),
        settings,
        visibility,
      },
      credential,
      platform,
      publisher,
    };
  }
}
