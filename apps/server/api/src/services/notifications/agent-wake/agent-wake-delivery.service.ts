import type {
  AgentWakeOutcome,
  AgentWakeRecipient,
} from '@api/services/notifications/agent-wake/agent-wake.types';
import { AgentWakeDeliveryError } from '@api/services/notifications/agent-wake/agent-wake-delivery.error';
import { AgentWakeTargetsService } from '@api/services/notifications/agent-wake/agent-wake-targets.service';
import { readAlertPostPath } from '@api/services/notifications/workflow-notifications/alert-email-account.util';
import {
  assertSafeWebhookEndpoint,
  createPinnedWebhookAgent,
  WebhookEndpointValidationError,
} from '@api/services/webhook-client/webhook-endpoint.validator';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { scopedWhere } from '@api/tenancy/scoped-where';
import { ActivityKey } from '@genfeedai/contracts';
import {
  APP_ROUTES,
  createOrganizationAppRoute,
} from '@genfeedai/contracts/constants';
import {
  AGENT_WAKE_RUN_STATUSES,
  type AgentWakeMessage,
  type AgentWakeRunStatus,
  type AgentWakeStatus,
} from '@genfeedai/contracts/interfaces';
import { readRecordOrNull } from '@genfeedai/utils/data/extract.util';
import { ConfigService } from '@libs/config/config.service';
import { Traced } from '@libs/tracing/traced';
import { HttpService } from '@nestjs/axios';
import { Injectable } from '@nestjs/common';
import { firstValueFrom } from 'rxjs';

const WAKE_TIMEOUT_MS = 10_000;
/** The answer is never read, so a receiver cannot make us hold a large one. */
const MAX_ANSWER_BYTES = 64 * 1024;
const TOO_MANY_REQUESTS = 429;

const RUN_TITLES: Readonly<Record<AgentWakeRunStatus, string>> = {
  awaiting_confirmation: 'A Genfeed chat is waiting for approval',
  awaiting_input: 'A Genfeed chat is waiting for an answer',
  completed: 'A Genfeed chat finished',
  failed: 'A Genfeed chat failed',
};

/** What an alert says to the agent: that something waits, never its content. */
const ALERTS: Readonly<
  Record<string, { path: string; status: AgentWakeStatus; title: string }>
> = {
  [ActivityKey.DRAFTS_READY_FOR_REVIEW]: {
    path: APP_ROUTES.PUBLISHING.APPROVALS,
    status: 'awaiting_confirmation',
    title: 'Drafts are waiting for approval in Genfeed',
  },
  [ActivityKey.MCP_APPROVAL_REQUESTED]: {
    path: APP_ROUTES.WORKSPACE.INBOX,
    status: 'awaiting_confirmation',
    title: 'An action is waiting for approval in Genfeed',
  },
  [ActivityKey.POST_FAILED]: {
    path: APP_ROUTES.PUBLISHING.POSTS,
    status: 'failed',
    title: 'A post failed to publish in Genfeed',
  },
  [ActivityKey.WORKFLOW_REVIEW_REQUESTED]: {
    path: APP_ROUTES.WORKSPACE.INBOX,
    status: 'awaiting_confirmation',
    title: 'A workflow is waiting for approval in Genfeed',
  },
};

function isRunStatus(value: unknown): value is AgentWakeRunStatus {
  return AGENT_WAKE_RUN_STATUSES.some((status) => status === value);
}

/** Wakes a member's own agent through the private link they saved. */
@Traced()
@Injectable()
export class AgentWakeDeliveryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly targets: AgentWakeTargetsService,
    private readonly http: HttpService,
    private readonly config: ConfigService,
  ) {}

  async deliver(recipient: AgentWakeRecipient): Promise<AgentWakeOutcome> {
    const { event, idempotencyKey, organizationId, user, userId } = recipient;
    const member = user.isDeleted
      ? null
      : await this.prisma.member.findFirst({
          select: { organization: { select: { slug: true } } },
          where: scopedWhere(organizationId, {
            isActive: true,
            organization: { is: { isDeleted: false } },
            userId,
          }),
        });
    if (!member) {
      return { reason: 'recipient_membership_revoked', status: 'skipped' };
    }
    const message = await this.buildMessage(
      event,
      { organizationId, userId },
      member.organization.slug,
    );
    if (!message) return { reason: 'unknown_wake_event', status: 'skipped' };
    return this.send(organizationId, userId, message, idempotencyKey);
  }

  /** Sends one wake now, so the member sees whether their agent accepts it. */
  async test(
    organizationId: string,
    userId: string,
    requestId: string,
  ): Promise<AgentWakeOutcome> {
    return this.send(
      organizationId,
      userId,
      {
        link: this.appUrl('/'),
        status: 'test',
        title: 'Genfeed can wake this agent',
      },
      requestId,
    );
  }

  private async buildMessage(
    event: AgentWakeRecipient['event'],
    recipient: { organizationId: string; userId: string },
    orgSlug: string,
  ): Promise<AgentWakeMessage | null> {
    const payload = readRecordOrNull(event.payload);
    if (payload?.kind === 'agent_wake') {
      const { runId, status, threadId } = payload;
      if (
        typeof runId !== 'string' ||
        typeof threadId !== 'string' ||
        !isRunStatus(status)
      ) {
        return null;
      }
      return {
        link: this.appUrl(
          createOrganizationAppRoute(
            orgSlug,
            `/agent/${encodeURIComponent(threadId)}`,
          ),
        ),
        runId,
        status,
        threadId,
        title: RUN_TITLES[status],
      };
    }
    const alert = ALERTS[event.eventKey];
    if (!alert) return null;
    const postPath =
      event.eventKey === ActivityKey.POST_FAILED
        ? await this.readPostPath(event.activityId, recipient)
        : undefined;
    return {
      link: this.appUrl(
        postPath ?? createOrganizationAppRoute(orgSlug, alert.path),
      ),
      status: alert.status,
      title: alert.title,
    };
  }

  private async readPostPath(
    activityId: string | null,
    recipient: { organizationId: string; userId: string },
  ): Promise<string | undefined> {
    if (!activityId) return undefined;
    const activity = await this.prisma.activity.findFirst({
      select: { entityId: true, entityModel: true },
      where: scopedWhere(recipient.organizationId, { id: activityId }),
    });
    return activity?.entityModel === 'Post' && activity.entityId
      ? readAlertPostPath(this.prisma, {
          ...recipient,
          postId: activity.entityId,
        })
      : undefined;
  }

  private appUrl(path: string): string {
    return new URL(
      path,
      String(this.config.get('GENFEEDAI_APP_URL')),
    ).toString();
  }

  private async send(
    organizationId: string,
    userId: string,
    message: AgentWakeMessage,
    deliveryId: string,
  ): Promise<AgentWakeOutcome> {
    const target = await this.targets.readSecret(organizationId, userId);
    if (!target) return { reason: 'no_connected_agent', status: 'skipped' };
    try {
      await this.post(target, message, deliveryId);
    } catch (error: unknown) {
      const failure =
        error instanceof AgentWakeDeliveryError
          ? error
          : // Never the cause itself: it can carry the private link and key.
            new AgentWakeDeliveryError('The agent could not be reached', true);
      await this.targets.recordOutcome(organizationId, userId, failure.message);
      throw failure;
    }
    await this.targets.recordOutcome(organizationId, userId, null);
    return { providerMessageId: deliveryId, status: 'delivered' };
  }

  private async post(
    target: { key: string; url: string },
    message: AgentWakeMessage,
    deliveryId: string,
  ): Promise<void> {
    const endpoint = await assertSafeWebhookEndpoint(target.url).catch(
      (error: unknown) => {
        throw error instanceof WebhookEndpointValidationError
          ? new AgentWakeDeliveryError(error.message, false)
          : error;
      },
    );
    // The key goes out only over TLS.
    if (endpoint.url.protocol !== 'https:') {
      throw new AgentWakeDeliveryError('The link must use https', false);
    }
    const httpsAgent = createPinnedWebhookAgent(endpoint);
    try {
      const { status } = await firstValueFrom(
        this.http.post(target.url, message, {
          headers: {
            Authorization: `Bearer ${target.key}`,
            'Content-Type': 'application/json',
            Host: endpoint.url.host,
            'X-Genfeed-Delivery': deliveryId,
          },
          httpsAgent,
          maxContentLength: MAX_ANSWER_BYTES,
          maxRedirects: 0,
          proxy: false,
          signal: AbortSignal.timeout(WAKE_TIMEOUT_MS),
          timeout: WAKE_TIMEOUT_MS,
          validateStatus: () => true,
        }),
      );
      if (status < 200 || status >= 300) {
        throw new AgentWakeDeliveryError(
          `The agent answered with status ${status}`,
          status >= 500 || status === TOO_MANY_REQUESTS,
        );
      }
    } finally {
      httpsAgent.destroy();
    }
  }
}
