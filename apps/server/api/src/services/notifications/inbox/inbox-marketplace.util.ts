import { managesMarketplace } from '@api/marketplace-integration/marketplace-access';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { scopedWhere } from '@api/tenancy/scoped-where';
import type { INotificationInboxItem } from '@genfeedai/contracts/interfaces';
import type { MarketplacePurchaseRequest, Prisma } from '@genfeedai/prisma';
import { isRecord } from '@genfeedai/utils/data/extract.util';
import { traced } from '@libs/tracing/traced';

type Request = Pick<
  MarketplacePurchaseRequest,
  | 'id'
  | 'listingSlug'
  | 'listingTitle'
  | 'creditPrice'
  | 'status'
  | 'requesterId'
>;
type Row = {
  id: string;
  topic: string;
  occurredAt: Date;
  readAt: Date | null;
  event: { sourceId: string; sourceType: string; payload: Prisma.JsonValue };
};

// A former admin's inbox copies must disappear as soon as the role changes.
export function visibleInboxEvent(organizationId: string, role: string) {
  return scopedWhere(
    organizationId,
    managesMarketplace(role)
      ? {}
      : { sourceType: { not: 'marketplace_request' } },
  );
}

export const loadMarketplaceRequests = traced(
  'loadMarketplaceRequests',
  async (
    prisma: PrismaService,
    organizationId: string,
    userId: string,
    role: string,
    page: Row[],
  ): Promise<Map<string, Request>> => {
    const ids = page
      .filter((row) => row.topic === 'marketplace.purchase')
      .map((row) => row.event.sourceId);
    if (!ids.length) return new Map();
    const requests = await prisma.marketplacePurchaseRequest.findMany({
      where: scopedWhere(organizationId, {
        id: { in: ids },
        ...(managesMarketplace(role) ? {} : { requesterId: userId }),
      }),
      select: {
        id: true,
        listingSlug: true,
        listingTitle: true,
        creditPrice: true,
        status: true,
        requesterId: true,
      },
    });
    return new Map(requests.map((request) => [request.id, request]));
  },
);

export function marketplaceInboxItem(
  row: Row,
  request: Request | undefined,
  userId: string,
  role: string,
) {
  if (!request) return null;
  const { status } = request;
  if (status === 'pending' || status === 'processing') {
    if (
      !managesMarketplace(role) ||
      row.event.sourceType !== 'marketplace_request'
    )
      return null;
  } else {
    if (
      status !== 'bought' &&
      status !== 'declined' &&
      status !== 'refunded' &&
      status !== 'changed'
    )
      return null;
    if (
      request.requesterId !== userId ||
      row.event.sourceType !== 'marketplace_decision'
    )
      return null;
  }
  const { payload } = row.event;
  const requester =
    isRecord(payload) && typeof payload.requesterName === 'string'
      ? payload.requesterName
      : '';
  return {
    id: row.id,
    topic: row.topic,
    occurredAt: row.occurredAt,
    readAt: row.readAt,
    outcome: 'completed' as const,
    severity: 'info' as const,
    sourceHref: null,
    sourceLabel: null,
    activity: null,
    failure: null,
    marketplaceRequest: {
      id: request.id,
      title: request.listingTitle,
      slug: request.listingSlug,
      credits: request.creditPrice,
      requester,
      status,
    } satisfies INotificationInboxItem['marketplaceRequest'],
  };
}
