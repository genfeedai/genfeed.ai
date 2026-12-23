import { isHeldToAssignedBrands } from '@api/authorization/brand-access/held-to-assigned-brands.util';
import { AgentReportDeliveryService } from '@api/services/agent-reports/agent-report-delivery.service';
import { EmailMediaUrlService } from '@api/services/email-media/email-media-url.service';
import { EmailPerformanceService } from '@api/services/email-performance/email-performance.service';
import {
  ChannelDeliveryError,
  EmailDeliveryError,
  NotificationsService,
  PushDeliveryError,
} from '@api/services/notifications/notifications.service';
import { ExpoPushDeliveryService } from '@api/services/notifications/workflow-notifications/expo-push-delivery.service';
import { readTopicEmail } from '@api/services/notifications/workflow-notifications/topic-email.util';
import {
  AGENT_STATUS_NOTIFICATION_TOPIC,
  type AgentReviewNotificationPayload,
  type AlertEmailAccount,
  COLLABORATION_NOTIFICATION_TOPIC,
  EMAIL_NOTIFICATION_CHANNEL,
  INTEGRATION_STATUS_NOTIFICATION_TOPIC,
  PUBLISHING_STATUS_NOTIFICATION_TOPIC,
  WORKFLOW_STATUS_NOTIFICATION_TOPIC,
  type WorkflowStatusNotificationPayload,
} from '@api/services/notifications/workflow-notifications/workflow-notification.constants';
import { readWorkflowNotificationPayload } from '@api/services/notifications/workflow-notifications/workflow-notification-payload.util';
import { WorkflowNotificationQueueService } from '@api/services/notifications/workflow-notifications/workflow-notification-queue.service';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { scopedWhere } from '@api/tenancy/scoped-where';
import {
  ActivityKey,
  fromPrismaCredentialPlatform,
  NotificationDeliveryStatus,
} from '@genfeedai/contracts';
import {
  APP_ROUTES,
  CONNECTORS_MODAL_PARAM,
  createBrandAppRoute,
} from '@genfeedai/contracts/constants';
import {
  CHANNEL_MESSAGE_TYPES,
  type IChannelMessage,
} from '@genfeedai/contracts/interfaces';
import type { Prisma } from '@genfeedai/prisma';
import { buildSystemEmailHtml } from '@helpers/email/system-email.helper';
import {
  buildAgentReviewStatusEmailBody,
  buildWorkflowStatusEmailBody,
} from '@helpers/email/system-email-templates.helper';
import { formatAccountHandle } from '@helpers/publisher/connected-account.helper';
import { ConfigService } from '@libs/config/config.service';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { getErrorMessage } from '@libs/utils/error/get-error-message.util';
import { BadRequestException, Injectable, Optional } from '@nestjs/common';

type ClaimedDelivery = Prisma.NotificationDeliveryGetPayload<{
  include: {
    event: true;
    user: { select: { email: true; isDeleted: true } };
  };
}>;

type RecipientDelivery = ClaimedDelivery & {
  organizationId: string;
  user: NonNullable<ClaimedDelivery['user']>;
  userId: string;
};

const LOCK_LEASE_MS = 10 * 60 * 1000;
const MAX_ATTEMPTS = 5;
const MAX_RECOVERY_BATCH = 100;

@Traced()
@Injectable()
export class WorkflowNotificationDeliveryService {
  private readonly context = {
    service: WorkflowNotificationDeliveryService.name,
  };

  constructor(
    private readonly prisma: PrismaService,
    private readonly notificationsService: NotificationsService,
    private readonly queueService: WorkflowNotificationQueueService,
    private readonly logger: LoggerService,
    @Optional() private readonly emailPerformance?: EmailPerformanceService,
    @Optional() private readonly configService?: ConfigService,
    @Optional()
    private readonly agentReportDelivery?: AgentReportDeliveryService,
    @Optional()
    private readonly expoPushDelivery?: ExpoPushDeliveryService,
    @Optional()
    private readonly emailMedia?: EmailMediaUrlService,
  ) {}

  /**
   * Takes the lease on one delivery. The conditional update is the claim: it
   * succeeds for a due pending/retrying row, or for a processing row whose
   * lease has expired, and never for a row another worker currently holds.
   */
  private async claimDelivery(deliveryId: string): Promise<boolean> {
    const now = new Date();
    const leaseExpiredAt = new Date(now.getTime() - LOCK_LEASE_MS);
    // tenant-scope-ignore: system worker claims an opaque globally unique delivery id whose durable row retains organizationId
    const claim = await this.prisma.notificationDelivery.updateMany({
      data: {
        attemptCount: { increment: 1 },
        lockedAt: now,
        status: NotificationDeliveryStatus.PROCESSING,
      },
      where: {
        id: deliveryId,
        isDeleted: false,
        OR: [
          {
            nextAttemptAt: { lte: now },
            status: {
              in: [
                NotificationDeliveryStatus.PENDING,
                NotificationDeliveryStatus.RETRY_PENDING,
              ],
            },
          },
          {
            lockedAt: { lte: leaseExpiredAt },
            status: NotificationDeliveryStatus.PROCESSING,
          },
        ],
      },
    });

    return claim.count === 1;
  }

  async deliverAgentReport(
    organizationId: string,
    deliveryId: string,
    channel: 'email' | 'telegram' | 'discord',
  ): Promise<{ status: string; deliveryId: string }> {
    const where = {
      id: deliveryId,
      organizationId,
      isDeleted: false,
      topic: AGENT_STATUS_NOTIFICATION_TOPIC,
      channel,
      event: { sourceType: 'agent_run', organizationId, isDeleted: false },
    };
    const delivery = await this.prisma.notificationDelivery.findFirst({
      where,
      select: { id: true },
    });
    if (!delivery)
      throw new BadRequestException('Agent report delivery unavailable');
    await this.deliver(delivery.id);
    const outcome = await this.prisma.notificationDelivery.findFirst({
      where,
      select: { status: true },
    });
    if (!outcome)
      throw new BadRequestException('Agent report delivery unavailable');
    return { deliveryId: delivery.id, status: outcome.status };
  }

  async deliver(deliveryId: string): Promise<void> {
    if (!(await this.claimDelivery(deliveryId))) {
      return;
    }

    // tenant-scope-ignore: claimed opaque delivery id resolves organizationId and is never sourced from an end-user query
    const delivery = await this.prisma.notificationDelivery.findUnique({
      include: {
        event: true,
        user: { select: { email: true, isDeleted: true } },
      },
      where: { id: deliveryId },
    });

    if (!delivery) {
      return;
    }

    if (delivery.event.sourceType === 'system_email' && this.emailPerformance) {
      await this.emailPerformance.deliverClaimed(deliveryId);
      return;
    }

    if (delivery.attemptCount > MAX_ATTEMPTS) {
      await this.failPermanently(
        deliveryId,
        delivery.organizationId,
        'Retry limit exceeded after interrupted delivery',
      );
      return;
    }

    if (delivery.message) {
      await this.deliverChannelMessage(deliveryId, delivery);
      return;
    }

    const { user, userId } = delivery;
    if (!userId || !user) {
      await this.failPermanently(
        deliveryId,
        delivery.organizationId,
        'Delivery has no recipient',
      );
      return;
    }
    const organizationId = delivery.organizationId;
    if (!organizationId) {
      await this.failPermanently(
        deliveryId,
        null,
        'User delivery has no organization',
      );
      return;
    }
    const recipient = { ...delivery, organizationId, user, userId };

    await this.deliverToRecipient(deliveryId, recipient);
  }

  /** Email and agent-report delivery to one member, after the claim. */
  private async deliverToRecipient(
    deliveryId: string,
    recipient: RecipientDelivery,
  ): Promise<void> {
    if (recipient.channel === 'push') {
      await this.deliverPush(deliveryId, recipient);
      return;
    }
    if (await this.deliverAgentMessagingReport(deliveryId, recipient)) return;
    if (
      recipient.topic === COLLABORATION_NOTIFICATION_TOPIC ||
      recipient.topic === PUBLISHING_STATUS_NOTIFICATION_TOPIC ||
      recipient.topic === INTEGRATION_STATUS_NOTIFICATION_TOPIC
    ) {
      await this.deliverTopicEmail(deliveryId, recipient);
      return;
    }

    const isAgentRun = recipient.topic === AGENT_STATUS_NOTIFICATION_TOPIC;
    const isAgentReview =
      isAgentRun && recipient.event.sourceType === 'agent_strategy';
    if (
      recipient.channel !== EMAIL_NOTIFICATION_CHANNEL ||
      (recipient.topic !== WORKFLOW_STATUS_NOTIFICATION_TOPIC && !isAgentRun) ||
      (!isAgentReview &&
        recipient.event.sourceType !==
          (isAgentRun ? 'agent_run' : 'workflow_execution'))
    ) {
      await this.failPermanently(
        deliveryId,
        recipient.organizationId,
        'Invalid notification source or topic',
      );
      return;
    }

    // tenant-scope-ignore: preferences are globally user-owned; recipient.userId comes from the organization-scoped claimed delivery above
    const preference = await this.prisma.notificationPreference.findFirst({
      select: { isEnabled: true },
      where: {
        channel: EMAIL_NOTIFICATION_CHANNEL,
        isDeleted: false,
        isEnabled: true,
        topic: recipient.topic,
        userId: recipient.userId,
      },
    });

    if (!preference || recipient.user.isDeleted || !recipient.user.email) {
      await this.skip(
        deliveryId,
        recipient.organizationId,
        'recipient_disabled_or_unavailable',
      );
      return;
    }

    const payload = readWorkflowNotificationPayload(recipient.event.payload);
    if (
      !payload ||
      'kind' in payload !== isAgentReview ||
      ('kind' in payload &&
        (payload.strategyId !== recipient.event.sourceId ||
          recipient.event.eventKey !==
            (payload.expired
              ? ActivityKey.AGENT_REVIEW_EXPIRED
              : ActivityKey.AGENT_REVIEW_CHANGED))) ||
      (isAgentRun &&
        !('kind' in payload) &&
        payload.status === 'failed' &&
        !payload.failure)
    ) {
      await this.failPermanently(
        deliveryId,
        recipient.organizationId,
        'Invalid workflow notification payload',
      );
      return;
    }

    if (
      isAgentRun &&
      !(await this.canReceiveAgentOutcome(
        recipient.organizationId,
        recipient.userId,
        payload.strategyId,
        !isAgentReview,
      ))
    ) {
      await this.skip(
        deliveryId,
        recipient.organizationId,
        'recipient_membership_or_agent_access_revoked',
      );
      return;
    }

    try {
      const email = this.buildEmail(payload, isAgentRun);
      const providerMessageId = await this.notificationsService.deliverEmail({
        ...email,
        idempotencyKey: recipient.idempotencyKey,
        to: recipient.user.email,
      });

      await this.markDelivered(
        deliveryId,
        recipient.organizationId,
        providerMessageId,
      );
    } catch (error: unknown) {
      if (error instanceof EmailDeliveryError && !error.retryable) {
        await this.failPermanently(
          deliveryId,
          recipient.organizationId,
          error.message,
        );
        return;
      }
      await this.recordFailure(
        deliveryId,
        recipient.organizationId,
        recipient.attemptCount,
        error,
      );
    }
  }

  private async deliverPush(
    deliveryId: string,
    recipient: RecipientDelivery,
  ): Promise<void> {
    if (!this.expoPushDelivery) {
      await this.skip(
        deliveryId,
        recipient.organizationId,
        'push_delivery_unavailable',
      );
      return;
    }
    try {
      const outcome = await this.expoPushDelivery.deliver(recipient);
      if (outcome.status === 'skipped') {
        await this.skip(deliveryId, recipient.organizationId, outcome.reason);
        return;
      }
      await this.markDelivered(
        deliveryId,
        recipient.organizationId,
        outcome.providerMessageId,
      );
    } catch (error: unknown) {
      if (error instanceof PushDeliveryError && !error.retryable) {
        await this.failPermanently(
          deliveryId,
          recipient.organizationId,
          error.message,
        );
        return;
      }
      await this.recordFailure(
        deliveryId,
        recipient.organizationId,
        recipient.attemptCount,
        error,
      );
    }
  }

  /**
   * Email that follows the topic's own rules instead of the workflow or agent
   * ones: a review request, a review decision or a mention (#9947), and the
   * publishing and channel alerts that must reach the owner off screen. A
   * stored preference wins; without one the topic's default applies.
   */
  private async deliverTopicEmail(
    deliveryId: string,
    recipient: RecipientDelivery,
  ): Promise<void> {
    const topicEmail = readTopicEmail(recipient);
    if (!topicEmail) {
      await this.failPermanently(
        deliveryId,
        recipient.organizationId,
        'Invalid notification payload',
      );
      return;
    }

    // tenant-scope-ignore: preferences are globally user-owned; recipient.userId comes from the organization-scoped claimed delivery
    const preference = await this.prisma.notificationPreference.findFirst({
      select: { isEnabled: true },
      where: {
        channel: EMAIL_NOTIFICATION_CHANNEL,
        isDeleted: false,
        topic: recipient.topic,
        userId: recipient.userId,
      },
    });
    const isEnabled = preference?.isEnabled ?? topicEmail.isEnabledByDefault;
    if (!isEnabled || recipient.user.isDeleted || !recipient.user.email) {
      await this.skip(
        deliveryId,
        recipient.organizationId,
        'recipient_disabled_or_unavailable',
      );
      return;
    }
    if (
      !(await this.canReceiveAgentOutcome(
        recipient.organizationId,
        recipient.userId,
      ))
    ) {
      await this.skip(
        deliveryId,
        recipient.organizationId,
        'recipient_membership_revoked',
      );
      return;
    }

    try {
      const account = topicEmail.credentialId
        ? await this.readAlertAccount(
            recipient.organizationId,
            recipient.userId,
            topicEmail.credentialId,
          ).catch((error: unknown) => {
            // The account card is an extra: the alert goes out without it.
            this.logger.warn('Alert account could not be read', {
              ...this.context,
              deliveryId,
              error: getErrorMessage(error),
            });
            return null;
          })
        : null;
      const email = topicEmail.build(
        this.agentReportHref(
          this.configService?.get('GENFEEDAI_APP_URL'),
          topicEmail.sourcePath ?? account?.reconnectPath ?? undefined,
        ),
        account,
      );
      const providerMessageId = await this.notificationsService.deliverEmail({
        ...email,
        idempotencyKey: recipient.idempotencyKey,
        to: recipient.user.email,
      });
      await this.markDelivered(
        deliveryId,
        recipient.organizationId,
        providerMessageId,
      );
    } catch (error: unknown) {
      if (error instanceof EmailDeliveryError && !error.retryable) {
        await this.failPermanently(
          deliveryId,
          recipient.organizationId,
          error.message,
        );
        return;
      }
      await this.recordFailure(
        deliveryId,
        recipient.organizationId,
        recipient.attemptCount,
        error,
      );
    }
  }

  /**
   * The account an alert names, or null once it was deleted or the recipient
   * no longer reaches its brand.
   */
  private async readAlertAccount(
    organizationId: string,
    userId: string,
    credentialId: string,
  ): Promise<AlertEmailAccount | null> {
    const credential = await this.prisma.credential.findFirst({
      select: {
        brand: { select: { slug: true } },
        brandId: true,
        externalAvatar: true,
        externalHandle: true,
        externalName: true,
        id: true,
        label: true,
        organization: { select: { slug: true } },
        platform: true,
      },
      where: scopedWhere(organizationId, { id: credentialId }),
    });
    if (
      !credential ||
      !(await this.canReachBrand(organizationId, userId, credential.brandId))
    )
      return null;
    const { brand, organization } = credential;
    return {
      avatarUrl: this.emailMedia?.avatarUrl(credential, organizationId) ?? null,
      handle: formatAccountHandle(credential.externalHandle),
      name: credential.label || credential.externalName || null,
      platform:
        fromPrismaCredentialPlatform(credential.platform) ??
        credential.platform,
      reconnectPath:
        organization?.slug && brand?.slug
          ? createBrandAppRoute(
              organization.slug,
              brand.slug,
              `${APP_ROUTES.PUBLISHING.OVERVIEW}?${CONNECTORS_MODAL_PARAM}=socials`,
            )
          : null,
    };
  }

  private async canReachBrand(
    organizationId: string,
    userId: string,
    brandId: string | null,
  ): Promise<boolean> {
    const member = await this.prisma.member.findFirst({
      select: {
        brands: {
          select: { id: true },
          where: { isDeleted: false, organizationId },
        },
        role: { select: { key: true } },
      },
      where: scopedWhere(organizationId, { isActive: true, userId }),
    });
    if (!member) return false;
    return (
      !isHeldToAssignedBrands(member.role.key, member.brands.length) ||
      member.brands.some((brand) => brand.id === brandId)
    );
  }

  /** A rendered channel message (operator Discord, explicit email, Telegram or
   * Slack). The notifications service sends it and acknowledges acceptance;
   * the durable row records the outcome and retries transient failures.
   */
  private async deliverChannelMessage(
    deliveryId: string,
    delivery: {
      attemptCount: number;
      channel: string;
      destination: string | null;
      idempotencyKey: string;
      message: unknown;
      organizationId: string | null;
    },
  ): Promise<void> {
    const message = readChannelMessage(delivery.message);
    if (!message || message.type !== delivery.channel) {
      await this.failPermanently(
        deliveryId,
        delivery.organizationId,
        'Invalid channel message',
      );
      return;
    }
    try {
      const outcome = await this.notificationsService.deliverChannelMessage({
        destination: delivery.destination,
        idempotencyKey: delivery.idempotencyKey,
        message,
      });
      if (outcome.status === 'skipped') {
        await this.skip(deliveryId, delivery.organizationId, outcome.reason);
        return;
      }
      await this.markDelivered(
        deliveryId,
        delivery.organizationId,
        outcome.messageId,
      );
    } catch (error: unknown) {
      if (error instanceof ChannelDeliveryError && !error.retryable) {
        await this.failPermanently(
          deliveryId,
          delivery.organizationId,
          error.message,
        );
        return;
      }
      await this.recordFailure(
        deliveryId,
        delivery.organizationId,
        delivery.attemptCount,
        error,
      );
    }
  }

  private async deliverAgentMessagingReport(
    deliveryId: string,
    delivery: {
      attemptCount: number;
      channel: string;
      event: { payload: unknown; sourceType: string };
      idempotencyKey: string;
      organizationId: string;
      topic: string;
      user: { isDeleted: boolean };
      userId: string;
    },
  ): Promise<boolean> {
    if (
      delivery.topic !== AGENT_STATUS_NOTIFICATION_TOPIC ||
      delivery.event.sourceType !== 'agent_run' ||
      (delivery.channel !== 'telegram' && delivery.channel !== 'discord')
    )
      return false;
    if (delivery.user.isDeleted) {
      await this.skip(
        deliveryId,
        delivery.organizationId,
        'recipient_unavailable',
      );
      return true;
    }
    try {
      if (!this.agentReportDelivery)
        throw new Error('Agent report delivery unavailable');
      const outcome = await this.agentReportDelivery.deliver({
        organizationId: delivery.organizationId,
        userId: delivery.userId,
        channel: delivery.channel,
        idempotencyKey: delivery.idempotencyKey,
        payload: delivery.event.payload,
      });
      if (outcome.status === 'skipped')
        await this.skip(deliveryId, delivery.organizationId, outcome.reason);
      else
        await this.markDelivered(
          deliveryId,
          delivery.organizationId,
          outcome.providerMessageId,
        );
    } catch (error) {
      await this.recordFailure(
        deliveryId,
        delivery.organizationId,
        delivery.attemptCount,
        error,
      );
    }
    return true;
  }

  async recoverDueDeliveries(): Promise<number> {
    if (this.emailPerformance) {
      try {
        await this.emailPerformance.recoverProviderEvents();
      } catch {
        this.logger.warn('Provider email event recovery will retry');
      }
    }
    const now = new Date();
    const leaseExpiredAt = new Date(now.getTime() - LOCK_LEASE_MS);
    // tenant-scope-ignore: system recovery intentionally spans tenants and selects only non-deleted due delivery ids
    const deliveries = await this.prisma.notificationDelivery.findMany({
      orderBy: { nextAttemptAt: 'asc' },
      select: { id: true },
      take: MAX_RECOVERY_BATCH,
      where: {
        isDeleted: false,
        OR: [
          {
            nextAttemptAt: { lte: now },
            status: {
              in: [
                NotificationDeliveryStatus.PENDING,
                NotificationDeliveryStatus.RETRY_PENDING,
              ],
            },
          },
          {
            lockedAt: { lte: leaseExpiredAt },
            status: NotificationDeliveryStatus.PROCESSING,
          },
        ],
      },
    });

    const enqueueResults = await Promise.allSettled(
      deliveries.map(({ id }) => this.queueService.enqueue(id)),
    );
    let recoveredCount = 0;

    for (const [index, result] of enqueueResults.entries()) {
      if (result.status === 'fulfilled') {
        recoveredCount += 1;
        continue;
      }

      this.logger.error(
        'Durable notification recovery enqueue failed',
        result.reason,
        {
          ...this.context,
          deliveryId: deliveries[index]?.id,
        },
      );
    }

    return recoveredCount;
  }

  private async markDelivered(
    deliveryId: string,
    organizationId: string | null,
    providerMessageId: string,
  ): Promise<void> {
    await this.prisma.notificationDelivery.updateMany({
      data: {
        deliveredAt: new Date(),
        lastError: null,
        lockedAt: null,
        providerMessageId,
        status: NotificationDeliveryStatus.DELIVERED,
      },
      where: { id: deliveryId, isDeleted: false, organizationId },
    });
  }

  private async skip(
    deliveryId: string,
    organizationId: string | null,
    reason: string,
  ): Promise<void> {
    await this.prisma.notificationDelivery.updateMany({
      data: {
        lastError: reason,
        lockedAt: null,
        skippedAt: new Date(),
        status: NotificationDeliveryStatus.SKIPPED,
      },
      where: { id: deliveryId, isDeleted: false, organizationId },
    });
  }

  private async failPermanently(
    deliveryId: string,
    organizationId: string | null,
    reason: string,
  ): Promise<void> {
    await this.prisma.notificationDelivery.updateMany({
      data: {
        lastError: reason,
        lockedAt: null,
        status: NotificationDeliveryStatus.FAILED,
      },
      where: { id: deliveryId, isDeleted: false, organizationId },
    });
  }

  private async recordFailure(
    deliveryId: string,
    organizationId: string | null,
    attemptCount: number,
    error: unknown,
  ): Promise<void> {
    const message =
      error instanceof Error
        ? error.message.slice(0, 1000)
        : 'Notification delivery failed';
    const isExhausted = attemptCount >= MAX_ATTEMPTS;
    const backoffMs = Math.min(60 * 60 * 1000, 30_000 * 2 ** attemptCount);

    await this.prisma.notificationDelivery.updateMany({
      data: {
        lastError: message,
        lockedAt: null,
        nextAttemptAt: new Date(Date.now() + backoffMs),
        status: isExhausted
          ? NotificationDeliveryStatus.FAILED
          : NotificationDeliveryStatus.RETRY_PENDING,
      },
      where: { id: deliveryId, isDeleted: false, organizationId },
    });

    this.logger.warn('Workflow notification delivery failed', {
      ...this.context,
      attemptCount,
      deliveryId,
      isExhausted,
    });
  }

  private async canReceiveAgentOutcome(
    organizationId: string,
    userId: string,
    strategyId?: string,
    requireOwner = true,
  ): Promise<boolean> {
    const member = await this.prisma.member.findFirst({
      where: {
        organizationId,
        userId,
        isActive: true,
        isDeleted: false,
        organization: { is: { isDeleted: false } },
        user: { is: { isDeleted: false } },
      },
      select: {
        id: true,
        role: { select: { key: true } },
        brands: {
          where: { organizationId, isDeleted: false },
          select: { id: true },
          take: 1,
        },
      },
    });
    if (!member) return false;
    if (!strategyId) return true;
    const restrictBrands = isHeldToAssignedBrands(
      member.role.key,
      member.brands.length,
    );
    const strategy = await this.prisma.agentStrategy.findFirst({
      where: scopedWhere(organizationId, {
        id: strategyId,
        ...(requireOwner ? { userId } : {}),
        OR: [
          { brandId: null },
          {
            brand: {
              is: {
                organizationId,
                isDeleted: false,
                ...(restrictBrands
                  ? {
                      members: {
                        some: {
                          id: member.id,
                          organizationId,
                          isDeleted: false,
                        },
                      },
                    }
                  : {}),
              },
            },
          },
        ],
      }),
      select: { id: true },
    });
    return Boolean(strategy);
  }

  private agentReportHref(
    baseUrl: unknown,
    sourcePath?: string,
  ): string | null {
    if (typeof baseUrl !== 'string' || !sourcePath) return null;
    try {
      const base = new URL(baseUrl);
      if (!['https:', 'http:'].includes(base.protocol)) return null;
      const href = new URL(sourcePath, base);
      return href.origin === base.origin ? href.toString() : null;
    } catch {
      return null;
    }
  }

  private buildEmail(
    payload: WorkflowStatusNotificationPayload | AgentReviewNotificationPayload,
    isAgentRun: boolean,
  ): {
    html: string;
    subject: string;
    text: string;
  } {
    if ('kind' in payload) {
      const subject = `${payload.expired ? 'Agent review expired' : 'Agent review updated'}: ${payload.strategyLabel}`;
      const href = this.agentReportHref(
        this.configService?.get('GENFEEDAI_APP_URL'),
        payload.sourcePath,
      );
      return {
        subject,
        text: [subject, payload.summary, href].filter(Boolean).join('\n'),
        html: buildSystemEmailHtml({
          action: href ? { label: 'View agent', url: href } : undefined,
          title: subject,
          bodyHtml: buildAgentReviewStatusEmailBody({
            isExpired: payload.expired,
            label: payload.strategyLabel,
            summary: payload.summary,
          }),
        }),
      };
    }
    const isFailure = payload.status === 'failed';
    const subject = isFailure
      ? `${isAgentRun ? 'Agent run' : 'Workflow'} failed: ${payload.workflowLabel}`
      : `${isAgentRun ? 'Agent run' : 'Workflow'} completed: ${payload.workflowLabel}`;
    if (isAgentRun && isFailure && payload.failure) {
      const { title, summary, recovery } = payload.failure;
      const href = this.agentReportHref(
        this.configService?.get('GENFEEDAI_APP_URL'),
        payload.sourcePath,
      );
      const text = [subject, title, summary, recovery, payload.summary, href]
        .filter(Boolean)
        .join('\n');
      return {
        html: buildSystemEmailHtml({
          action: href ? { label: 'View agent', url: href } : undefined,
          bodyHtml: buildWorkflowStatusEmailBody({
            details: [title, summary, recovery, payload.summary].filter(
              (value): value is string => typeof value === 'string',
            ),
            isFailed: true,
            kind: 'agent-run',
            label: payload.workflowLabel,
          }),
          title: subject,
        }),
        subject,
        text,
      };
    }
    if (isAgentRun && !isFailure) {
      const baseUrl = this.configService?.get('GENFEEDAI_APP_URL');
      const href = this.agentReportHref(baseUrl, payload.sourcePath);
      const summary = payload.summary ?? 'Your agent run completed.';
      return {
        subject,
        text: [subject, summary, href].filter(Boolean).join('\n'),
        html: buildSystemEmailHtml({
          action: href ? { label: 'View agent', url: href } : undefined,
          title: subject,
          bodyHtml: buildWorkflowStatusEmailBody({
            details: [summary],
            isFailed: false,
            kind: 'agent-run',
            label: payload.workflowLabel,
          }),
        }),
      };
    }

    if (isFailure && !payload.error && payload.failure) {
      // A classified stop with no raw error, such as a retired model, names
      // the cause and the next step instead of a bare "Failed."
      const { title, summary, recovery } = payload.failure;
      const href = this.agentReportHref(
        this.configService?.get('GENFEEDAI_APP_URL'),
        payload.sourcePath,
      );
      return {
        html: buildSystemEmailHtml({
          action: href ? { label: 'Open workflow', url: href } : undefined,
          bodyHtml: buildWorkflowStatusEmailBody({
            details: [title, summary, recovery].filter(
              (value): value is string => typeof value === 'string',
            ),
            isFailed: true,
            kind: 'workflow',
            label: payload.workflowLabel,
          }),
          title: subject,
        }),
        subject,
        text: [subject, title, summary, recovery, href]
          .filter(Boolean)
          .join('\n'),
      };
    }

    return {
      html: buildSystemEmailHtml({
        bodyHtml: buildWorkflowStatusEmailBody({
          details: isFailure
            ? [`Failed${payload.error ? `: ${payload.error}` : '.'}`]
            : ['Completed successfully.'],
          isFailed: isFailure,
          kind: 'workflow',
          label: payload.workflowLabel,
        }),
        title: subject,
      }),
      subject,
      text: isFailure
        ? `Your workflow ${payload.workflowLabel} failed${payload.error ? `: ${payload.error}` : '.'}`
        : `Your workflow ${payload.workflowLabel} completed successfully.`,
    };
  }
}

function readChannelMessage(value: unknown): IChannelMessage | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const { action, payload, type } = value as Record<string, unknown>;
  const channel = CHANNEL_MESSAGE_TYPES.find((entry) => entry === type);
  if (
    !channel ||
    typeof action !== 'string' ||
    !payload ||
    typeof payload !== 'object' ||
    Array.isArray(payload)
  ) {
    return null;
  }
  return {
    action,
    payload: payload as IChannelMessage['payload'],
    type: channel,
  };
}
