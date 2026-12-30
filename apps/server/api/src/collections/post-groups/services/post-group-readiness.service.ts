import { CredentialPublishingReadinessService } from '@api/collections/credentials/services/credential-publishing-readiness.service';
import { TikTokBookingAudienceService } from '@api/collections/credentials/services/tiktok-booking-audience.service';
import type {
  SchedulerPostTarget,
  SchedulerTx,
} from '@api/collections/post-groups/services/post-group.types';
import {
  isXPlatform,
  XPostingBillingGate,
} from '@api/common/subscriptions/x-posting-billing-gate.service';
import { XPostingBillingException } from '@api/exceptions/business-logic.exception';
import { CHILD_STATES_SENT_WITH_POST } from '@api/post-lifecycle/child-posts.util';
import { scopedWhere } from '@api/tenancy/scoped-where';
import { CredentialPlatform, formatPlatformLabel } from '@genfeedai/contracts';
import type { IPublishingProviderReadiness } from '@genfeedai/contracts/interfaces';
import { ConfigService } from '@libs/config/config.service';
import { Traced } from '@libs/tracing/traced';
import { BadRequestException, Injectable } from '@nestjs/common';

export type SchedulerReadinessTarget = {
  credentialId: string;
  platform: string;
};

const DEFAULT_APP_URL = 'https://app.genfeed.ai';

// Far more replies than a release has. The worker counts them all again before
// it sends, so a longer thread is still never sent unpaid.
const MAX_COUNTED_REPLIES = 500;

@Traced()
@Injectable()
export class PostGroupReadinessService {
  constructor(
    private readonly readinessService: CredentialPublishingReadinessService,
    private readonly xPostingGate: XPostingBillingGate,
    private readonly configService: ConfigService,
    /** Asked before a booking opens its transaction. */
    readonly tiktokAudience: TikTokBookingAudienceService,
  ) {}

  /**
   * Refuses X targets the organization cannot pay for together, with their
   * replies and first comments, while the caller is still on the request: a
   * thread goes out whole or not at all. Without
   * this the request answers 200 and the worker fails the post later, where a
   * script never looks. A scheduled post is not checked here, because the
   * wallet is read again when it is sent.
   */
  async assertXPostingAllowed(
    organizationId: string,
    targets: ReadonlyArray<
      Pick<SchedulerPostTarget, 'description' | 'id' | 'platform'>
    >,
    tx: SchedulerTx,
  ): Promise<void> {
    const xTargets = targets.filter(({ platform }) => isXPlatform(platform));
    if (xTargets.length === 0) return;
    const children = await tx.post.findMany({
      select: { description: true },
      take: MAX_COUNTED_REPLIES,
      where: scopedWhere(organizationId, {
        isDeleted: false,
        parentId: { in: xTargets.map(({ id }) => id) },
        targetExecutionState: { in: [...CHILD_STATES_SENT_WITH_POST] },
      }),
    });
    const refusal = await this.xPostingGate.check({
      appUrl: this.configService.get('GENFEEDAI_APP_URL') ?? DEFAULT_APP_URL,
      organizationId,
      posts: [...xTargets, ...children].map(({ description }) => ({
        platform: CredentialPlatform.TWITTER,
        text: description,
      })),
      tx,
    });
    if (refusal) {
      throw new XPostingBillingException(refusal);
    }
  }

  /**
   * Readiness for every credential backing a channel target, resolved inside
   * the scheduler's write transaction so the verdict and the rows it gates
   * come from one snapshot. The derivation itself is shared with every read
   * surface — see `CredentialPublishingReadinessService.resolveForCredentials`.
   */
  async resolveForCredentials(
    tx: Pick<SchedulerTx, 'credential'>,
    organizationId: string,
    credentialIds: readonly string[],
  ): Promise<Map<string, IPublishingProviderReadiness>> {
    return this.readinessService.resolveForCredentials(
      tx,
      organizationId,
      credentialIds,
    );
  }

  /**
   * Blocks a target before any publish work is queued when its provider
   * readiness says the channel cannot publish.
   *
   * Every payload carries an explicit `message`: Nest's `HttpException` only
   * adopts a response object's message when that key holds a string, so
   * omitting it degrades `error.message` to the literal
   * `'Bad Request Exception'`. The HTTP surface never saw that — the filter
   * renders `detail` — but in-process callers such as the agent publish tool
   * report `error.message` verbatim to the user.
   */
  assertSchedulable(
    target: SchedulerReadinessTarget,
    readiness: IPublishingProviderReadiness | undefined,
  ): void {
    const channel = formatPlatformLabel(target.platform) ?? target.platform;

    if (!readiness) {
      throw new BadRequestException({
        credentialId: target.credentialId,
        detail: `Publishing readiness for ${target.credentialId} on ${target.platform} could not be resolved.`,
        message: `${channel}: publishing readiness could not be resolved for this channel.`,
        platform: target.platform,
        title: 'Channel readiness unavailable',
      });
    }

    if (readiness.canSchedule) {
      return;
    }

    const blocking = readiness.diagnostics.find(
      (diagnostic) => diagnostic.severity === 'error',
    );
    const detail =
      blocking?.message ??
      `Target ${target.credentialId} on ${target.platform} is not ready to publish.`;

    throw new BadRequestException({
      classification: blocking?.classification ?? 'unknown',
      credentialId: target.credentialId,
      detail,
      diagnostics: readiness.diagnostics,
      isRetryable: readiness.isRetryable,
      // The corrective action is the half a user can act on, so it belongs in
      // the sentence that reaches them — not only in the structured payload.
      message: [`${channel}: ${detail}`, readiness.requiredAction]
        .filter(Boolean)
        .join(' '),
      platform: target.platform,
      readinessState: readiness.state,
      requiredAction: readiness.requiredAction,
      title: 'Channel not ready to publish',
    });
  }
}
