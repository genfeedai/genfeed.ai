import { createHash } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import type { AuthenticatedUser } from '@api/auth/interfaces/authenticated-user.interface';
import { BrandAccessService } from '@api/authorization/brand-access/brand-access.service';
import type { CreateNewsletterSendDto } from '@api/collections/newsletter-sends/dto/create-newsletter-send.dto';
import { NewsletterDeliveryLinksService } from '@api/collections/newsletter-sends/services/newsletter-delivery-links.service';
import {
  type NewsletterBrandLook,
  type NewsletterDeliveryMessage,
  NewsletterEmailService,
} from '@api/collections/newsletter-sends/services/newsletter-email.service';
import { NewsletterProviderEventsService } from '@api/collections/newsletter-sends/services/newsletter-provider-events.service';
import { NewsletterRecipientAccessService } from '@api/collections/newsletter-sends/services/newsletter-recipient-access.service';
import { NewsletterUsageService } from '@api/collections/newsletter-sends/services/newsletter-usage.service';
import { personalizeNewsletterEmail } from '@api/collections/newsletter-sends/utils/newsletter-email-template.util';
import { subscriberEmailHash } from '@api/collections/newsletter-sends/utils/newsletter-token.util';
import { NewslettersService } from '@api/collections/newsletters/services/newsletters.service';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import { EmailDeliveryError } from '@api/services/notifications/notifications.service';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { scopedWhere } from '@api/tenancy/scoped-where';
import type {
  NewsletterAccessLevel,
  NewsletterSendAction,
} from '@genfeedai/contracts/constants';
import { isNewsletterAccessLevel } from '@genfeedai/contracts/constants';
import type {
  EmailBatchDeliveryResult,
  INewsletterEmailPreview,
} from '@genfeedai/contracts/interfaces';
import { type NewsletterSend, Prisma } from '@genfeedai/prisma';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';

/** Recipients delivered per batch; each batch re-checks pause and cancel. */
const RECIPIENT_BATCH_SIZE = 50;
// Space requests within a send for Resend's two requests/second tier.
const BATCH_INTERVAL_MS = 500;
const UNCONFIRMED_BATCH = 'batch_unconfirmed/';
/** One claim works this long, then hands the rest to the next tick. */
const CLAIM_BUDGET_MS = 45_000;
/** A claim older than this belongs to a worker that died mid-send. */
const STALE_LOCK_MS = 5 * 60_000;
const MAX_ATTEMPTS = 5;
const DUE_SENDS_PER_TICK = 5;
const SENDABLE_ISSUE_STATUSES = new Set(['approved', 'published']);
const CLAIMABLE_STATUSES = ['scheduled', 'sending'];
const MATERIALIZE_PAGE_SIZE = 1_000;
const SENDER_ACCESS_LOST =
  'The person who scheduled this send can no longer publish to its brand. Someone who can has to resume it.';

class SendLimitError extends Error {}

type ClaimedRecipient = Prisma.NewsletterSendRecipientGetPayload<{
  include: {
    subscriber: {
      select: { email: true; id: true; isDeleted: true; status: true };
    };
  };
}>;

/**
 * The newsletter delivery engine (#9726). An issue is sent once: the send row
 * is unique per issue, each subscriber gets exactly one recipient row, and the
 * provider key stays with the batch until its outcome is known.
 * The workers app drives `processDueSends` every minute.
 */
@Traced()
@Injectable()
export class NewsletterSendsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly brandAccess: BrandAccessService,
    private readonly newsletters: NewslettersService,
    private readonly emails: NewsletterEmailService,
    private readonly usage: NewsletterUsageService,
    private readonly access: NewsletterRecipientAccessService,
    private readonly providerEvents: NewsletterProviderEventsService,
    private readonly logger: LoggerService,
    private readonly links: NewsletterDeliveryLinksService,
  ) {}

  async create(
    user: AuthenticatedUser,
    newsletterId: string,
    dto: CreateNewsletterSendDto,
  ): Promise<NewsletterSend> {
    const issue = await this.findIssue(user, newsletterId);
    if (!issue.content?.trim()) {
      throw new BadRequestException(
        'Add content to the issue before sending it.',
      );
    }
    if (!SENDABLE_ISSUE_STATUSES.has(issue.status)) {
      throw new BadRequestException('Approve the issue before sending it.');
    }
    const brandId = issue.brandId;
    const scheduledFor = dto.scheduledFor
      ? new Date(dto.scheduledFor)
      : new Date();
    const activeSubscribers = await this.prisma.brandSubscriber.count({
      where: scopedWhere(user.organizationId, { brandId, status: 'active' }),
    });
    if (activeSubscribers === 0) {
      throw new BadRequestException(
        'This newsletter has no active subscribers yet.',
      );
    }
    await this.usage.assertSendCapacity(user.organizationId, activeSubscribers);
    const look = await this.links.getDeliveryLook(user.organizationId, brandId);
    this.emails.assertSender(look);
    if (issue.status !== 'published') {
      await this.newsletters.publishScoped(issue.id, {
        brandId,
        organizationId: user.organizationId,
        userId: user.userId,
      });
    }

    const accessLevel = this.readAccessLevel(issue.accessLevel);
    look.footer.attributionUrl = this.emails.attributionUrl(
      look.slug,
      issue.id,
    );
    const full = this.emails.renderIssue(look, issue);
    const preview =
      accessLevel === 'public'
        ? null
        : this.emails.renderIssue(look, issue, true);

    let send: NewsletterSend;
    try {
      send = await this.prisma.newsletterSend.create({
        data: {
          brandId,
          html: full.html,
          idempotencyKey: `newsletter/${issue.id}`,
          links: full.links,
          newsletterId: issue.id,
          organizationId: user.organizationId,
          previewHtml: preview?.html ?? null,
          previewText: preview?.text ?? null,
          scheduledFor,
          subject: issue.label,
          text: full.text,
          userId: user.userId,
        },
      });
    } catch (error: unknown) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw new ConflictException('This issue has already been sent.');
      }
      throw error;
    }
    if (scheduledFor.getTime() <= Date.now()) {
      void this.processSend(send.id).catch((error: unknown) =>
        this.logger.warn('Newsletter send continues on the next worker tick', {
          error: error instanceof Error ? error.message : 'unknown',
          sendId: send.id,
        }),
      );
    }
    return send;
  }

  async list(
    user: AuthenticatedUser,
    brandId: string,
    page = 1,
    limit = 20,
    newsletterId?: string,
  ): Promise<{ docs: NewsletterSend[]; total: number }> {
    await this.brandAccess.assert(user, brandId);
    const where = scopedWhere(user.organizationId, {
      brandId,
      ...(newsletterId ? { newsletterId } : {}),
    });
    const [docs, total] = await Promise.all([
      this.prisma.newsletterSend.findMany({
        omit: { html: true, previewHtml: true, previewText: true, text: true },
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
        where,
      }),
      this.prisma.newsletterSend.count({ where }),
    ]);
    return { docs: docs as NewsletterSend[], total };
  }

  async control(
    user: AuthenticatedUser,
    sendId: string,
    action: NewsletterSendAction,
  ): Promise<NewsletterSend> {
    const send = await this.prisma.newsletterSend.findFirst({
      where: scopedWhere(user.organizationId, { id: sendId }),
    });
    if (!send) throw new NotFoundException('Newsletter send', sendId);
    await this.brandAccess.assert(user, send.brandId);

    const transitions: Record<
      NewsletterSendAction,
      { from: string[]; data: Prisma.NewsletterSendUpdateManyMutationInput }
    > = {
      cancel: {
        data: { canceledAt: new Date(), lockedAt: null, status: 'canceled' },
        from: ['scheduled', 'sending', 'paused'],
      },
      pause: { data: { status: 'paused' }, from: ['scheduled', 'sending'] },
      resume: {
        data: {
          status: send.startedAt || send.lockedAt ? 'sending' : 'scheduled',
          // Delivery is authorized against this person, so whoever releases a
          // held send answers for it from then on.
          userId: user.userId,
        },
        from: ['paused'],
      },
    };
    const transition = transitions[action];
    // sql-risk-audit: ignore bulk-write-tenant-review -- scopedWhere pins this one send inside its organization; the status predicate makes the transition atomic.
    const updated = await this.prisma.newsletterSend.updateMany({
      data: transition.data,
      where: scopedWhere(user.organizationId, {
        id: sendId,
        status: { in: transition.from },
      }),
    });
    if (updated.count === 0) {
      throw new ConflictException(`A ${send.status} send cannot ${action}.`);
    }
    if (action === 'cancel') {
      // sql-risk-audit: ignore bulk-write-tenant-review -- scopedWhere pins the canceled send's undelivered recipients inside its organization.
      await this.prisma.newsletterSendRecipient.updateMany({
        data: { lastError: 'send_canceled', status: 'skipped' },
        where: scopedWhere(user.organizationId, { sendId, status: 'pending' }),
      });
      await this.refreshCounts(send.organizationId, sendId);
    }
    const result = await this.prisma.newsletterSend.findFirst({
      where: scopedWhere(user.organizationId, { id: sendId }),
    });
    if (!result) throw new NotFoundException('Newsletter send', sendId);
    return result;
  }

  /** The issue email as subscribers will see it, for the in-app preview. */
  async preview(
    user: AuthenticatedUser,
    newsletterId: string,
    isGatedPreview = false,
  ): Promise<INewsletterEmailPreview> {
    const issue = await this.findIssue(user, newsletterId);
    const look = await this.links.getDeliveryLook(
      user.organizationId,
      issue.brandId,
    );
    const template = this.emails.renderIssue(look, issue, isGatedPreview);
    const filled = personalizeNewsletterEmail(template, {
      linkUrl: (index) => template.links[index] ?? '#',
      unsubscribeUrl: '#',
    });
    return { ...filled, subject: issue.label };
  }

  /** Send the issue to the signed-in member only; nothing is recorded. */
  async sendTest(
    user: AuthenticatedUser,
    newsletterId: string,
  ): Promise<{ to: string }> {
    const issue = await this.findIssue(user, newsletterId);
    const member = await this.prisma.user.findFirst({
      select: { email: true },
      where: { id: user.userId, isDeleted: false },
    });
    if (!member?.email) {
      throw new BadRequestException('Your account has no email address.');
    }
    const look = await this.links.getDeliveryLook(
      user.organizationId,
      issue.brandId,
    );
    const unsubscribeUrl = this.links.testUnsubscribeUrl(issue.id);
    const template = this.emails.renderIssue(look, issue);
    const filled = personalizeNewsletterEmail(template, {
      linkUrl: (index) => template.links[index] ?? '#',
      unsubscribeUrl,
    });
    await this.emails.deliver({
      ...filled,
      idempotencyKey: `newsletter-test/${issue.id}/${Date.now()}`,
      look,
      subject: `[Test] ${issue.label}`,
      to: member.email,
      unsubscribeUrl,
    });
    return { to: member.email };
  }

  /** Worker entry point: continue every due send, a few per tick. */
  async processDueSends(): Promise<void> {
    const now = new Date();
    // tenant-scope-ignore: the system sweep finds due sends across organizations; each send is processed inside its own organization.
    const due = await this.prisma.newsletterSend.findMany({
      orderBy: { scheduledFor: 'asc' },
      select: { id: true },
      take: DUE_SENDS_PER_TICK,
      where: {
        OR: [
          { lockedAt: null },
          { lockedAt: { lt: new Date(now.getTime() - STALE_LOCK_MS) } },
        ],
        isDeleted: false,
        scheduledFor: { lte: now },
        status: { in: CLAIMABLE_STATUSES },
      },
    });
    for (const send of due) {
      await this.processSend(send.id);
    }
  }

  async processSend(sendId: string): Promise<void> {
    const startedAt = Date.now();
    const claimedAt = new Date();
    // sql-risk-audit: ignore bulk-write-tenant-review -- claims exactly one send by primary key; the status and lock predicates make the claim atomic.
    // tenant-scope-ignore: claims one send by opaque id for the system worker; the organization is read from the claimed row.
    const claim = await this.prisma.newsletterSend.updateMany({
      data: { lockedAt: claimedAt, status: 'sending' },
      where: {
        OR: [
          { lockedAt: null },
          { lockedAt: { lt: new Date(claimedAt.getTime() - STALE_LOCK_MS) } },
        ],
        id: sendId,
        isDeleted: false,
        scheduledFor: { lte: claimedAt },
        status: { in: CLAIMABLE_STATUSES },
      },
    });
    if (claim.count === 0) return;
    // tenant-scope-ignore: reads the send this worker just claimed by primary key.
    const send = await this.prisma.newsletterSend.findFirst({
      include: { newsletter: { select: { accessLevel: true } } },
      where: { id: sendId, isDeleted: false },
    });
    if (!send) return;
    const orgId = send.organizationId;

    try {
      if (!(await this.senderMayPublish(send))) {
        await this.holdSend(orgId, sendId, claimedAt);
        return;
      }
      if (!send.startedAt) {
        await this.prisma.$transaction(
          (tx) => this.materializeRecipients(tx, send),
          { timeout: CLAIM_BUDGET_MS },
        );
      }
      const look = await this.emails.getBrandLook(orgId, send.brandId);
      const accessLevel = this.readAccessLevel(send.newsletter.accessLevel);
      const links = Array.isArray(send.links)
        ? send.links.filter((link): link is string => typeof link === 'string')
        : [];

      let nextRequestAt = 0;
      while (Date.now() - startedAt < CLAIM_BUDGET_MS) {
        if (nextRequestAt > Date.now()) await delay(nextRequestAt - Date.now());
        const batch = await this.prepareBatch(send, look, links, accessLevel);
        if (!batch) break;
        const { key, eligible, hasMore } = batch;
        if (!eligible.length) continue;
        const stillSending = await this.prisma.newsletterSend.findFirst({
          select: { id: true },
          where: scopedWhere(orgId, {
            id: sendId,
            lockedAt: claimedAt,
            status: 'sending',
          }),
        });
        if (!stillSending) break;
        nextRequestAt = Date.now() + BATCH_INTERVAL_MS;
        await this.deliverBatch(orgId, key, eligible);
        if (!hasMore) break;
      }
      await this.finishClaim(orgId, sendId, claimedAt);
    } catch (error: unknown) {
      // sql-risk-audit: ignore bulk-write-tenant-review -- releases this worker's claim on one send; the organization comes from the claimed row.
      await this.prisma.newsletterSend.updateMany({
        data: {
          ...(error instanceof SendLimitError
            ? { completedAt: new Date(), status: 'failed' }
            : {}),
          lastError:
            error instanceof Error
              ? error.message.slice(0, 500)
              : 'send_failed',
          lockedAt: null,
        },
        where: scopedWhere(orgId, {
          id: sendId,
          lockedAt: claimedAt,
          status: 'sending',
        }),
      });
      if (error instanceof SendLimitError) return;
      throw error;
    }
  }

  /** Roles and brand assignments can change after a send is scheduled. */
  private async senderMayPublish(send: NewsletterSend): Promise<boolean> {
    try {
      await this.brandAccess.assertDistribution(
        { organizationId: send.organizationId, userId: send.userId },
        send.brandId,
      );
      return true;
    } catch (error: unknown) {
      if (error instanceof ForbiddenException) return false;
      throw error;
    }
  }

  /** Pauses the claimed send. Recipients already reached stay as sent. */
  private async holdSend(
    orgId: string,
    sendId: string,
    claimedAt: Date,
  ): Promise<void> {
    // sql-risk-audit: ignore bulk-write-tenant-review -- releases this worker's claim on one send in its own organization.
    await this.prisma.newsletterSend.updateMany({
      data: {
        lastError: SENDER_ACCESS_LOST,
        lockedAt: null,
        status: 'paused',
      },
      where: scopedWhere(orgId, {
        id: sendId,
        lockedAt: claimedAt,
        status: 'sending',
      }),
    });
  }

  /** One recipient row per active subscriber at the moment the send starts. */
  private async materializeRecipients(
    tx: Prisma.TransactionClient,
    send: NewsletterSend,
  ): Promise<void> {
    let cursor: string | undefined;
    for (;;) {
      const page = await tx.brandSubscriber.findMany({
        orderBy: { id: 'asc' },
        select: { emailHash: true, id: true },
        take: MATERIALIZE_PAGE_SIZE,
        where: scopedWhere(send.organizationId, {
          brandId: send.brandId,
          status: 'active',
          ...(cursor ? { id: { gt: cursor } } : {}),
        }),
      });
      if (page.length === 0) break;
      await tx.newsletterSendRecipient.createMany({
        data: page.map((subscriber) => ({
          organizationId: send.organizationId,
          recipientHash: subscriber.emailHash,
          sendId: send.id,
          subscriberId: subscriber.id,
        })),
        skipDuplicates: true,
      });
      cursor = page[page.length - 1]?.id;
      if (page.length < MATERIALIZE_PAGE_SIZE) break;
    }
    const recipientCount = await tx.newsletterSendRecipient.count({
      where: scopedWhere(send.organizationId, { sendId: send.id }),
    });
    // Serialize the final capacity check with other starts in this organization.
    // Throwing rolls the entire audience back before any email leaves the worker.
    const key = `newsletter-send/${send.organizationId}`;
    // sql-risk-audit: ignore raw-sql-review -- one transaction-scoped lock on a bound organization key, no table access.
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))::text`;
    const remaining = await this.usage.remainingEmails(send.organizationId, {
      tx,
      sendId: send.id,
    });
    if (remaining !== null && recipientCount > remaining) {
      throw new SendLimitError(
        `NEWSLETTER_SEND_LIMIT: needs ${recipientCount} emails, ${remaining} left this month`,
      );
    }
    // sql-risk-audit: ignore bulk-write-tenant-review -- scopedWhere pins this one send inside its organization.
    const started = await tx.newsletterSend.updateMany({
      data: { recipientCount, startedAt: new Date() },
      where: scopedWhere(send.organizationId, {
        id: send.id,
        lockedAt: send.lockedAt,
        status: { in: ['sending', 'paused'] },
      }),
    });
    if (!started.count)
      throw new ConflictException('Send is no longer claimed.');
  }

  private async prepareBatch(
    send: NewsletterSend,
    look: NewsletterBrandLook,
    links: string[],
    accessLevel: NewsletterAccessLevel,
  ) {
    const { id: sendId, organizationId: orgId } = send;
    const batch = await this.prisma.newsletterSendRecipient.findMany({
      include: {
        subscriber: {
          select: { email: true, id: true, isDeleted: true, status: true },
        },
      },
      // Keep unconfirmed batches together, even as other retries become due.
      orderBy: [{ lastError: 'asc' }, { attemptCount: 'asc' }, { id: 'asc' }],
      take: RECIPIENT_BATCH_SIZE,
      where: scopedWhere(orgId, {
        OR: [{ nextAttemptAt: null }, { nextAttemptAt: { lte: new Date() } }],
        sendId,
        send: { lockedAt: send.lockedAt, status: 'sending' },
        status: 'pending',
      }),
    });
    if (batch.length === 0) return null;
    const group = batch[0].lastError;
    const recipients = batch.filter(
      (row) =>
        row.lastError === group && row.attemptCount === batch[0].attemptCount,
    );
    const suppressed = await this.prisma.emailSuppression.findMany({
      take: RECIPIENT_BATCH_SIZE,
      select: { recipientHash: true },
      // tenant-scope-ignore: bounce and complaint suppression follows an address across organizations.
      where: {
        recipientHash: {
          in: recipients.map((row) =>
            subscriberEmailHash(row.subscriber.email),
          ),
        },
      },
    });
    const hashes = new Set(suppressed.map((row) => row.recipientHash));
    const prepared = await Promise.all(
      recipients.map((recipient) =>
        this.prepareRecipient(
          send,
          recipient,
          look,
          links,
          accessLevel,
          hashes.has(subscriberEmailHash(recipient.subscriber.email)),
        ),
      ),
    );
    const eligible = prepared.filter((item) => item !== undefined);

    const key = group?.startsWith(UNCONFIRMED_BATCH)
      ? group
      : UNCONFIRMED_BATCH +
        createHash('sha256')
          .update(
            JSON.stringify([
              sendId,
              eligible.map(({ recipient }) => [
                recipient.id,
                recipient.attemptCount + 1,
              ]),
            ]),
          )
          .digest('hex');
    // Persist membership before dispatch. A crash or lost response must
    // replay this exact key, never combine this group with fresh rows.
    if (eligible.length && key !== group) {
      // sql-risk-audit: ignore bulk-write-tenant-review -- the claimed send's eligible pending rows in this organization only.
      const marked = await this.prisma.newsletterSendRecipient.updateMany({
        data: { lastError: key },
        where: scopedWhere(orgId, {
          sendId,
          lastError: group,
          attemptCount: batch[0].attemptCount,
          id: { in: eligible.map(({ recipient }) => recipient.id) },
          status: 'pending',
        }),
      });
      if (marked.count !== eligible.length) return null;
    }
    return {
      key,
      eligible,
      hasMore:
        batch.length === RECIPIENT_BATCH_SIZE ||
        recipients.length < batch.length,
    };
  }

  private async prepareRecipient(
    send: NewsletterSend,
    recipient: ClaimedRecipient,
    look: NewsletterBrandLook,
    links: string[],
    accessLevel: NewsletterAccessLevel,
    isSuppressed: boolean,
  ) {
    const orgId = send.organizationId;
    const where = scopedWhere(orgId, { id: recipient.id, status: 'pending' });
    const subscriber = recipient.subscriber;
    if (
      subscriber.isDeleted ||
      subscriber.status !== 'active' ||
      isSuppressed
    ) {
      // sql-risk-audit: ignore bulk-write-tenant-review -- scopedWhere pins one pending recipient inside its organization.
      await this.prisma.newsletterSendRecipient.updateMany({
        data: {
          lastError: isSuppressed ? 'suppressed' : 'subscriber_inactive',
          status: 'skipped',
        },
        where,
      });
      return;
    }
    const hasFullAccess = await this.access.hasFullAccess(
      { id: subscriber.id, organizationId: orgId },
      { accessLevel, brandId: send.brandId },
    );
    const { html, text } = hasFullAccess
      ? { html: send.html, text: send.text }
      : { html: send.previewHtml, text: send.previewText };
    if (!html || !text) {
      // sql-risk-audit: ignore bulk-write-tenant-review -- one pending recipient in this organization.
      await this.prisma.newsletterSendRecipient.updateMany({
        data: { status: 'skipped', lastError: 'missing_preview' },
        where,
      });
      return;
    }
    const unsubscribeUrl = this.emails.unsubscribeUrl(
      recipient.id,
      'issue-unsubscribe',
    );
    const filled = personalizeNewsletterEmail(
      { html, text },
      {
        linkUrl: (index) =>
          links[index] ? this.emails.clickUrl(recipient.id, index) : '#',
        unsubscribeUrl,
      },
    );
    return {
      recipient,
      message: {
        ...filled,
        look,
        subject: send.subject,
        to: subscriber.email,
        unsubscribeUrl,
      },
    };
  }

  private async deliverBatch(
    orgId: string,
    key: string,
    batch: {
      recipient: ClaimedRecipient;
      message: NewsletterDeliveryMessage;
    }[],
  ): Promise<void> {
    let results: EmailBatchDeliveryResult[];
    let unconfirmed = false;
    try {
      results = await this.emails.deliverBatch(
        key,
        batch.map((item) => item.message),
      );
    } catch (error: unknown) {
      unconfirmed = !(
        error instanceof BadRequestException ||
        (error instanceof EmailDeliveryError && !error.retryable)
      );
      results = batch.map(() => ({
        message: 'Delivery failed',
        retryable: unconfirmed,
      }));
    }
    const now = new Date();
    // Commit all outcomes together so a partial database write cannot change
    // the membership of a replay. Reconciliation happens only after commit.
    await this.prisma.$transaction(
      batch.map(({ recipient }, index) => {
        const result = results[index];
        const attempts = recipient.attemptCount + 1;
        if ('emailId' in result) {
          // sql-risk-audit: ignore bulk-write-tenant-review -- one scoped recipient, including cancellation during provider acceptance.
          return this.prisma.newsletterSendRecipient.updateMany({
            data: {
              attemptCount: attempts,
              lastError: null,
              nextAttemptAt: null,
              providerMessageId: result.emailId,
              sentAt: now,
              status: 'sent',
            },
            where: scopedWhere(orgId, {
              id: recipient.id,
              OR: [
                { status: 'pending', lastError: key },
                { status: 'skipped', lastError: 'send_canceled' },
              ],
            }),
          });
        }
        const terminal = attempts >= MAX_ATTEMPTS || !result.retryable;
        // sql-risk-audit: ignore bulk-write-tenant-review -- only one pending recipient in this organization's claimed batch.
        return this.prisma.newsletterSendRecipient.updateMany({
          data: {
            attemptCount: attempts,
            lastError: terminal
              ? 'email_delivery_failed'
              : unconfirmed
                ? key
                : 'email_delivery_retry',
            nextAttemptAt: terminal
              ? null
              : new Date(
                  now.getTime() + Math.min(3_600_000, 30_000 * 2 ** attempts),
                ),
            status: terminal ? 'failed' : 'pending',
          },
          where: scopedWhere(orgId, {
            id: recipient.id,
            status: 'pending',
            lastError: key,
          }),
        });
      }),
    );
    await Promise.all(
      results.map(async (result) => {
        if ('emailId' in result)
          await this.providerEvents.reconcile(result.emailId);
      }),
    );
  }

  /** Release the claim, and complete the send once nothing is left to try. */
  private async finishClaim(
    orgId: string,
    sendId: string,
    claimedAt: Date,
  ): Promise<void> {
    const pending = await this.prisma.newsletterSendRecipient.count({
      where: scopedWhere(orgId, { sendId, status: 'pending' }),
    });
    await this.refreshCounts(orgId, sendId);
    // sql-risk-audit: ignore bulk-write-tenant-review -- scopedWhere pins this one send inside its organization.
    await this.prisma.newsletterSend.updateMany({
      data:
        pending === 0
          ? { completedAt: new Date(), lockedAt: null, status: 'completed' }
          : { lockedAt: null },
      // A send left `sending` with pending rows waits for their retries.
      where: scopedWhere(orgId, {
        id: sendId,
        lockedAt: claimedAt,
        ...(pending === 0 ? { status: { in: ['sending', 'paused'] } } : {}),
      }),
    });
  }

  private async refreshCounts(orgId: string, sendId: string): Promise<void> {
    const groups = await this.prisma.newsletterSendRecipient.groupBy({
      _count: { _all: true },
      by: ['status'],
      where: scopedWhere(orgId, { sendId }),
    });
    const count = (status: string) =>
      groups.find((group) => group.status === status)?._count._all ?? 0;
    // sql-risk-audit: ignore bulk-write-tenant-review -- scopedWhere pins this one send inside its organization.
    await this.prisma.newsletterSend.updateMany({
      data: {
        failedCount: count('failed'),
        sentCount: count('sent'),
        skippedCount: count('skipped'),
      },
      where: scopedWhere(orgId, { id: sendId }),
    });
  }

  private async findIssue(user: AuthenticatedUser, newsletterId: string) {
    const issue = await this.prisma.newsletter.findFirst({
      select: {
        accessLevel: true,
        brandId: true,
        content: true,
        id: true,
        label: true,
        status: true,
        summary: true,
      },
      where: scopedWhere(user.organizationId, { id: newsletterId }),
    });
    if (!issue?.brandId)
      throw new NotFoundException('Newsletter', newsletterId);
    await this.brandAccess.assert(user, issue.brandId);
    return { ...issue, brandId: issue.brandId };
  }

  private readAccessLevel(value: string): NewsletterAccessLevel {
    return isNewsletterAccessLevel(value) ? value : 'public';
  }
}
