/**
 * X Activity / Account Activity webhook intake.
 * Pipes only — subscription registration is connect-later.
 */

import { OrganizationModuleAccessService } from '@api/common/organization-modules/organization-module-access.service';
import { ReplyInboundProcessorService } from '@api/services/reply-bot/reply-inbound-processor.service';
import {
  buildXActivityCrcResponseBody,
  verifyXActivitySignature,
} from '@api/services/reply-bot/x-activity-crc.util';
import { extractInboundCandidatesFromXActivityPayload } from '@api/services/reply-bot/x-activity-event.util';
import { isXMentionDelivery } from '@api/services/reply-bot/x-mention-event.util';
import { XMentionSubscriptionService } from '@api/services/reply-bot/x-mention-subscription.service';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { toPrismaCredentialPlatform } from '@genfeedai/contracts';
import { ConfigService } from '@libs/config/config.service';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import {
  BadRequestException,
  Injectable,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';

export type XActivityIntakeResult = {
  enqueued: number;
  ignored: number;
  mode: 'live' | 'disabled' | 'missing-secret';
};

/** Acts on one mention delivery. Resolves to whether it started anything. */
export type XMentionHandler = (payload: unknown) => Promise<boolean>;

@Traced()
@Injectable()
export class XActivityWebhookService {
  private readonly constructorName = String(this.constructor.name);
  private mentionHandler?: XMentionHandler;

  constructor(
    private readonly configService: ConfigService,
    private readonly logger: LoggerService,
    private readonly prisma: PrismaService,
    private readonly replyInboundProcessorService: ReplyInboundProcessorService,
    private readonly moduleAccess: OrganizationModuleAccessService,
    private readonly xMentions: XMentionSubscriptionService,
  ) {}

  /**
   * The agent that acts on mentions cannot be imported here: its modules are
   * loaded in the API only. Where nothing is bound, mentions are just counted.
   */
  bindMentionHandler(handler: XMentionHandler): void {
    this.mentionHandler = handler;
  }

  isEnabled(): boolean {
    const flag = this.configService.get<string>('X_ACTIVITY_WEBHOOK_ENABLED');
    return flag === 'true' || flag === '1';
  }

  getConsumerSecret(): string | undefined {
    return (
      this.readConfigString('X_WEBHOOK_CONSUMER_SECRET') ||
      this.readConfigString('TWITTER_CONSUMER_SECRET') ||
      undefined
    );
  }

  private readConfigString(key: string): string | undefined {
    const value = this.configService.get(key);
    if (typeof value !== 'string') {
      return undefined;
    }
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : undefined;
  }

  /**
   * CRC challenge for webhook registration (always available when secret set).
   */
  handleCrcChallenge(crcToken: string): { response_token: string } {
    // Challenges and deliveries are signed with the same key, so only sign
    // input that cannot be read as an event: every event is a JSON object.
    if (crcToken.includes('{')) {
      throw new BadRequestException('crc_token is not a challenge token');
    }

    const secret = this.getConsumerSecret();
    if (!secret) {
      throw new Error(
        'X_WEBHOOK_CONSUMER_SECRET or TWITTER_CONSUMER_SECRET is required for CRC',
      );
    }
    return buildXActivityCrcResponseBody(crcToken, secret);
  }

  /**
   * Authenticate an event delivery against its signature, then process it.
   * Disabled intake stays a no-op; enabled intake fails closed when the
   * consumer secret is missing or the signature does not match.
   */
  async receiveEvent(
    rawBody: unknown,
    signature: string | undefined,
  ): Promise<XActivityIntakeResult> {
    if (!this.isEnabled()) {
      return await this.handleEventPayload(undefined);
    }

    const secret = this.getConsumerSecret();
    if (!secret) {
      throw new ServiceUnavailableException(
        'X webhook consumer secret is not configured',
      );
    }

    if (!Buffer.isBuffer(rawBody)) {
      throw new BadRequestException('Raw webhook body is required');
    }

    if (!verifyXActivitySignature(rawBody, signature, secret)) {
      this.logger.warn(`${this.constructorName} rejected invalid signature`);
      throw new UnauthorizedException('Invalid webhook signature');
    }

    let payload: unknown;
    try {
      payload = JSON.parse(rawBody.toString('utf8'));
    } catch {
      throw new BadRequestException('Webhook body is not valid JSON');
    }

    return await this.handleEventPayload(payload);
  }

  /**
   * Accept webhook POST, map to inbound jobs. Safe no-op when disabled.
   */
  async handleEventPayload(payload: unknown): Promise<XActivityIntakeResult> {
    if (!this.isEnabled()) {
      this.logger.log(
        `${this.constructorName} received payload while disabled (pipe ready)`,
        { enabled: false },
      );
      return { enqueued: 0, ignored: 0, mode: 'disabled' };
    }

    if (isXMentionDelivery(payload)) {
      const isBelowLimit = await this.xMentions.recordDelivery();
      const isStarted =
        isBelowLimit && this.mentionHandler
          ? await this.mentionHandler(payload)
          : false;
      return isStarted
        ? { enqueued: 1, ignored: 0, mode: 'live' }
        : { enqueued: 0, ignored: 1, mode: 'live' };
    }

    const candidates = extractInboundCandidatesFromXActivityPayload(payload);
    if (candidates.length === 0) {
      return { enqueued: 0, ignored: 0, mode: 'live' };
    }

    let enqueued = 0;
    let ignored = 0;

    for (const candidate of candidates) {
      const resolved = await this.resolveSubscription(candidate.forUserId);
      if (!resolved) {
        ignored += 1;
        this.logger.warn(
          `${this.constructorName} no credential for activity user`,
          { forUserId: candidate.forUserId },
        );
        continue;
      }

      if (
        !(await this.moduleAccess.canStartWork(
          resolved.organizationId,
          'messages',
        ))
      ) {
        ignored += 1;
        continue;
      }

      await this.replyInboundProcessorService.enqueue({
        brandId: resolved.brandId,
        commentAuthorId: candidate.commentAuthorId,
        commentAuthorUsername: candidate.commentAuthorUsername,
        commentId: candidate.commentId,
        commentText: candidate.commentText,
        credentialId: resolved.credentialId,
        organizationId: resolved.organizationId,
        parentPostId: candidate.parentPostId,
        receivedAt: new Date().toISOString(),
        source: 'xaa',
      });
      enqueued += 1;
    }

    this.logger.log(`${this.constructorName} intake complete`, {
      enqueued,
      ignored,
    });

    return { enqueued, ignored, mode: 'live' };
  }

  /**
   * Resolve X external user id → brand credential (connect-later mapping).
   */
  private async resolveSubscription(forUserId: string | undefined): Promise<{
    brandId?: string;
    credentialId: string;
    organizationId: string;
  } | null> {
    if (!forUserId) {
      return null;
    }

    const platform = toPrismaCredentialPlatform('twitter');
    if (!platform) {
      return null;
    }

    // tenant-scope-ignore: X supplies only an external user id, so this cross-tenant routing lookup returns the owning organizationId and every downstream queue operation is pinned to that resolved tenant
    const credential = await this.prisma.credential.findFirst({
      orderBy: { updatedAt: 'desc' },
      select: {
        brandId: true,
        id: true,
        organizationId: true,
      },
      where: {
        externalId: forUserId,
        isDeleted: false,
        platform,
      },
    });

    if (!credential?.organizationId) {
      return null;
    }

    return {
      brandId: credential.brandId ?? undefined,
      credentialId: credential.id,
      organizationId: credential.organizationId,
    };
  }
}
