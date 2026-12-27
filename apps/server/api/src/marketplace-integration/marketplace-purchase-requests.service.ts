import { NotFoundException } from '@api/exceptions/not-found.exception';
import { marketplaceAccess } from '@api/marketplace-integration/marketplace-access';
import { MarketplaceApiClient } from '@api/marketplace-integration/marketplace-api-client';
import {
  MarketplaceCreditPurchaseService,
  MarketplaceOfferChanged,
} from '@api/marketplace-integration/marketplace-credit-purchase.service';
import { NotificationsPublisherService } from '@api/services/notifications/publisher/notifications-publisher.service';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { scopedWhere } from '@api/tenancy/scoped-where';
import { MemberRole } from '@genfeedai/contracts';
import type { MarketplacePurchaseRequest, Prisma } from '@genfeedai/prisma';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';

type Actor = { organizationId: string; userId: string };
type Outcome = 'bought' | 'declined' | 'cancelled' | 'refunded' | 'changed';
const OPEN = ['pending', 'processing'];
// Longer than the quote, record and refund timeouts together. After a crash
// an admin can settle the existing attempt, never start a second one.
const CLAIM_TIMEOUT_MS = 60_000;

@Traced()
@Injectable()
export class MarketplacePurchaseRequestsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly marketplace: MarketplaceApiClient,
    private readonly purchases: MarketplaceCreditPurchaseService,
    private readonly publisher: NotificationsPublisherService,
    private readonly logger: LoggerService,
  ) {}

  async access(actor: Actor, listingId: string) {
    const { organizationId, userId } = actor;
    const { canBuy } = await marketplaceAccess(
      this.prisma,
      organizationId,
      userId,
    );
    const request = await this.prisma.marketplacePurchaseRequest.findFirst({
      where: scopedWhere(organizationId, {
        requesterId: userId,
        listingId,
        status: { in: OPEN },
      }),
      select: { id: true, status: true, creditPrice: true },
    });
    return { canBuy, organizationId, request };
  }

  async ask(actor: Actor, listingId: string, expectedPrice: number) {
    const { organizationId, userId } = actor;
    const existing = await this.access(actor, listingId);
    if (existing.canBuy)
      throw new ConflictException('You can buy this item directly.');
    if (existing.request) return existing;
    const quote = await this.marketplace.getCreditQuote(listingId);
    if (quote.status === 'unavailable')
      throw new ServiceUnavailableException('The marketplace is unavailable.');
    if (quote.status !== 'ok' || quote.creditPrice !== expectedPrice)
      throw new MarketplaceOfferChanged();
    const { title, slug, revision, creditPrice } = quote;
    if (!title || !slug || !revision)
      throw new BadRequestException('This listing cannot be requested.');
    const recipients = await this.prisma.$transaction(async (tx) => {
      const member = await marketplaceAccess(tx, organizationId, userId);
      if (member.canBuy)
        throw new ConflictException('You can buy this item directly.');
      const admins = await tx.member.findMany({
        where: scopedWhere(organizationId, {
          isActive: true,
          role: {
            key: { in: [MemberRole.OWNER, MemberRole.ADMIN] },
            isDeleted: false,
          },
          user: { banned: false, isDeleted: false },
        }),
        select: { userId: true },
      });
      const ids = [...new Set(admins.map((admin) => admin.userId))];
      if (!ids.length)
        throw new ConflictException('No workspace administrator is available.');
      const [request] = await tx.marketplacePurchaseRequest.createManyAndReturn(
        {
          data: [
            {
              organizationId,
              requesterId: userId,
              listingId,
              creditPrice,
              listingTitle: title,
              listingSlug: slug,
              listingRevision: revision,
            },
          ],
          skipDuplicates: true,
        },
      );
      if (!request) return [];
      await this.notify(tx, request, 'pending', ids, member.name);
      return ids;
    });
    await this.refresh(organizationId, recipients);
    return this.access(actor, listingId);
  }

  async cancel({ organizationId, userId }: Actor, id: string) {
    // Cancellation remains available if a role or setting now allows direct buying.
    await marketplaceAccess(this.prisma, organizationId, userId);
    const request = await this.prisma.marketplacePurchaseRequest.findFirst({
      where: scopedWhere(organizationId, {
        id,
        requesterId: userId,
        status: 'pending',
      }),
    });
    if (!request) throw new NotFoundException('Pending request');
    return this.finish(request, 'cancelled', userId);
  }

  async decide(
    { organizationId, userId }: Actor,
    id: string,
    decision: 'buy' | 'decline',
  ) {
    if (decision !== 'buy' && decision !== 'decline')
      throw new BadRequestException('Unknown decision.');
    const admin = await marketplaceAccess(this.prisma, organizationId, userId);
    if (!admin.canManage)
      throw new ForbiddenException('Workspace owner or admin required.');
    const request = await this.prisma.marketplacePurchaseRequest.findFirst({
      where: scopedWhere(organizationId, { id }),
    });
    if (!request) throw new NotFoundException('Request');
    if (request.status === 'bought' && decision === 'buy')
      return { status: 'bought' };
    if (request.status === 'processing' && decision === 'buy') {
      if (Date.now() - request.updatedAt.getTime() < CLAIM_TIMEOUT_MS) {
        throw new ConflictException(
          'This purchase is being confirmed. Check again in a minute.',
        );
      }
      return this.reconcile(request);
    }
    if (request.status !== 'pending')
      throw new ConflictException('This request is no longer pending.');
    if (decision === 'decline') return this.finish(request, 'declined', userId);
    const member = await marketplaceAccess(
      this.prisma,
      organizationId,
      request.requesterId,
    );
    if (member.canBuy)
      throw new BadRequestException('This member can now buy directly.');
    const [claimed] =
      await this.prisma.marketplacePurchaseRequest.updateManyAndReturn({
        where: scopedWhere(organizationId, { id, status: 'pending' }),
        data: { status: 'processing', decidedByUserId: userId },
      });
    if (!claimed)
      throw new ConflictException(
        'Another person already handled this request.',
      );
    let purchaseId: string;
    try {
      const result = await this.purchases.payWithCredits({
        approval: claimed,
        idempotencyKey: id,
        listingId: claimed.listingId,
        organizationId,
        userId,
      });
      purchaseId = result.purchaseId;
    } catch (error) {
      if (error instanceof MarketplaceOfferChanged) {
        await this.finish(claimed, 'changed', userId);
      } else {
        const outcome = await this.reconcile(claimed);
        if (outcome.status !== 'pending') return outcome;
      }
      throw error;
    }
    return this.finish(claimed, 'bought', userId, purchaseId);
  }

  private async reconcile(request: MarketplacePurchaseRequest) {
    const result = await this.purchases.settleRequest(request);
    if (result.status === 'pending') {
      // No debit exists, e.g. insufficient credits. Keep the original quote.
      await this.prisma.marketplacePurchaseRequest.updateMany({
        where: scopedWhere(request.organizationId, {
          id: request.id,
          status: 'processing',
          updatedAt: request.updatedAt,
        }),
        data: { status: 'pending', decidedByUserId: null },
      });
      return result;
    }
    return this.finish(
      request,
      result.status,
      request.decidedByUserId,
      result.status === 'bought' ? result.purchaseId : undefined,
    );
  }

  private async finish(
    request: MarketplacePurchaseRequest,
    status: Outcome,
    actorId: string | null,
    purchaseId?: string,
  ) {
    const { id, organizationId, requesterId } = request;
    const recipients = await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.marketplacePurchaseRequest.updateMany({
        where: scopedWhere(organizationId, {
          id,
          status: request.status,
          updatedAt: request.updatedAt,
        }),
        data: { status, decidedByUserId: actorId, purchaseId },
      });
      if (!count)
        throw new ConflictException(
          'Another person already handled this request.',
        );
      const copies = await tx.notificationInboxItem.updateManyAndReturn({
        where: scopedWhere(organizationId, {
          event: {
            organizationId,
            sourceType: 'marketplace_request',
            sourceId: id,
          },
        }),
        data: { isDeleted: true },
        select: { userId: true },
      });
      if (status !== 'cancelled')
        await this.notify(tx, request, status, [requesterId]);
      return [...copies.map((row) => row.userId), requesterId];
    });
    await this.refresh(organizationId, recipients);
    return { status };
  }

  /** Materialize only the in-app inbox. No delivery jobs, email or push. */
  private async notify(
    tx: Prisma.TransactionClient,
    request: MarketplacePurchaseRequest,
    status: Outcome | 'pending',
    recipients: string[],
    requesterName?: string,
  ) {
    const { id, organizationId } = request;
    const occurredAt = new Date();
    const sourceType =
      status === 'pending' ? 'marketplace_request' : 'marketplace_decision';
    const topic = 'marketplace.purchase';
    const event = await tx.notificationEvent.create({
      data: {
        organizationId,
        sourceType,
        sourceId: id,
        occurredAt,
        eventKey: topic,
        deduplicationKey: `${sourceType}:${organizationId}:${id}`,
        payload: { requesterName: requesterName ?? null },
      },
    });
    await tx.notificationInboxItem.createMany({
      data: recipients.map((userId) => ({
        eventId: event.id,
        organizationId,
        userId,
        topic,
        occurredAt,
      })),
    });
  }

  private async refresh(organizationId: string, recipients: string[]) {
    try {
      await this.publisher.publishInboxUpdate(organizationId, recipients);
    } catch {
      this.logger.warn('Marketplace inbox saved, but live refresh failed', {
        organizationId,
      });
    }
  }
}
