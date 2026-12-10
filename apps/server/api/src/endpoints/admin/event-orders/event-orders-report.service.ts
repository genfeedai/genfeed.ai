import {
  pickBestTier,
  readEventAttribution,
  resolveConversionStage,
} from '@api/endpoints/admin/event-orders/event-orders-report.util';
import {
  type PageWindow,
  toPaginationParams,
} from '@api/helpers/dto/pagination-query.dto';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import type { IEventOrdersReport } from '@genfeedai/contracts/interfaces';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

export interface EventOrdersReportFilter {
  since?: Date;
  slug?: string;
}

interface BuyerAccount {
  createdAt: Date;
  tiers: (string | null)[];
}

@Traced()
@Injectable()
export class EventOrdersReportService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * One page of paid event orders, newest first, with what each buyer did in
   * Genfeed since: whether an account uses the buyer's email and whether an
   * organization that account owns is on a paid plan. Unpaid and deleted
   * orders are left out.
   */
  async getReport(
    { limit, page, skip }: PageWindow,
    filter: EventOrdersReportFilter = {},
  ): Promise<IEventOrdersReport> {
    const where = {
      isDeleted: false,
      paidAt: { not: null },
      ...(filter.slug ? { slug: filter.slug } : {}),
      ...(filter.since ? { createdAt: { gte: filter.since } } : {}),
    };

    const [orders, total] = await Promise.all([
      this.prisma.eventOrder.findMany({
        include: {
          checkouts: {
            select: { amountCents: true },
            where: { status: 'paid' },
          },
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip,
        take: limit,
        where,
      }),
      this.prisma.eventOrder.count({ where }),
    ]);

    const accounts = await this.loadBuyerAccounts(
      orders.map((order) => order.email),
    );

    return {
      generatedAt: new Date().toISOString(),
      orders: orders.map((order) => {
        const account = accounts.get(order.email.toLowerCase());

        return {
          accountCreatedAt: account?.createdAt.toISOString() ?? null,
          attribution: readEventAttribution(order.attribution),
          conversionStage: resolveConversionStage(
            Boolean(account),
            account?.tiers ?? [],
          ),
          costCents: order.costCents,
          createdAt: order.createdAt.toISOString(),
          currency: order.currency,
          email: order.email,
          id: order.id,
          locale: order.locale,
          lookKeys: order.lookKeys,
          paidAt: order.paidAt?.toISOString() ?? null,
          paidCents: order.checkouts.reduce(
            (sum, checkout) => sum + checkout.amountCents,
            0,
          ),
          readyAt: order.readyAt?.toISOString() ?? null,
          slug: order.slug,
          status: order.status,
          subscriptionTier: account ? pickBestTier(account.tiers) : null,
        };
      }),
      pagination: toPaginationParams(total, page, limit),
    };
  }

  /** The account (verified email only) and plan tiers behind each buyer email. */
  private async loadBuyerAccounts(
    emails: readonly string[],
  ): Promise<Map<string, BuyerAccount>> {
    const accounts = new Map<string, BuyerAccount>();
    const unique = [...new Set(emails.map((email) => email.toLowerCase()))];

    if (unique.length === 0) {
      return accounts;
    }

    const users = await this.prisma.user.findMany({
      select: {
        createdAt: true,
        email: true,
        organizations: {
          select: {
            isDeleted: true,
            settings: { select: { subscriptionTier: true } },
          },
        },
      },
      // One user per email, so the page of buyer emails bounds the read.
      take: unique.length,
      where: { email: { in: unique }, emailVerified: true, isDeleted: false },
    });

    for (const user of users) {
      if (!user.email) {
        continue;
      }

      accounts.set(user.email.toLowerCase(), {
        createdAt: user.createdAt,
        tiers: user.organizations
          .filter((organization) => !organization.isDeleted)
          .map(
            (organization) => organization.settings?.subscriptionTier ?? null,
          ),
      });
    }

    return accounts;
  }
}
