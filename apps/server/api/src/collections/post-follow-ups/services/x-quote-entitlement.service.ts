import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { TargetExecutionState } from '@genfeedai/contracts';
import {
  PostFollowUpAction,
  PostFollowUpStatus,
  type XQuoteEntitlement,
} from '@genfeedai/contracts/api-types/contracts/post-follow-up.contract';
import { postExecutionStateReadFilter } from '@genfeedai/contracts/api-types/contracts/scheduler.contract';
import { X_QUOTE_REFUSED_CODE } from '@genfeedai/contracts/api-types/contracts/x-quote-post.contract';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

const REFUSAL_EVIDENCE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

/** Whose quotes count as evidence: one organization's, or everyone's. */
type EvidenceScope = { organizationId: string } | Record<string, never>;

/**
 * What the Genfeed X developer app is entitled to, read from what happened,
 * never guessed. X documents quote posts as Enterprise-API-only, and every
 * organization's X calls go through the one app, so the evidence is
 * app-wide: a quote that published proves it, and a quote X refused disproves
 * it, whichever happened last. With neither, it is unknown. A refusal is
 * trusted for a week, so an upgraded plan is found by trying again.
 */
@Injectable()
@Traced()
export class XQuoteEntitlementService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * The app-wide answer the delivery sweep acts on. It reads every
   * organization, so it only runs outside a request.
   */
  resolve(): Promise<XQuoteEntitlement> {
    return this.resolveFrom({});
  }

  /**
   * What a request may show: the answer from the organization's own quotes.
   * Without any it is unknown, and the sweep settles it at delivery.
   */
  resolveForOrganization(organizationId: string): Promise<XQuoteEntitlement> {
    return this.resolveFrom({ organizationId });
  }

  private async resolveFrom(scope: EvidenceScope): Promise<XQuoteEntitlement> {
    const [published, refused] = await Promise.all([
      this.latestPublishedQuote(scope),
      this.latestRefusedQuote(scope),
    ]);
    const isRefusalCurrent =
      refused !== null &&
      Date.now() - refused.getTime() < REFUSAL_EVIDENCE_TTL_MS;
    if (!published && !isRefusalCurrent) {
      return null;
    }
    if (published && (!isRefusalCurrent || !refused || published >= refused)) {
      return true;
    }
    return false;
  }

  private async latestPublishedQuote(
    scope: EvidenceScope,
  ): Promise<Date | null> {
    const [post, followUp] = await Promise.all([
      // tenant-scope-ignore: scoped for a request; the sweep reads the shared X app's evidence
      this.prisma.post.findFirst({
        orderBy: { publishedAt: 'desc' },
        select: { publishedAt: true },
        where: {
          ...scope,
          ...postExecutionStateReadFilter(TargetExecutionState.PUBLISHED),
          externalId: { not: null },
          platform: 'twitter',
          publishedAt: { not: null },
          quoteTweetId: { not: null },
        },
      }),
      // tenant-scope-ignore: scoped for a request; the sweep reads the shared X app's evidence
      this.prisma.postFollowUp.findFirst({
        orderBy: { publishedAt: 'desc' },
        select: { publishedAt: true },
        where: {
          ...scope,
          action: PostFollowUpAction.QUOTE,
          externalId: { not: null },
          publishedAt: { not: null },
          status: PostFollowUpStatus.PUBLISHED,
        },
      }),
    ]);
    return latest(post?.publishedAt, followUp?.publishedAt);
  }

  private async latestRefusedQuote(scope: EvidenceScope): Promise<Date | null> {
    const [post, followUp] = await Promise.all([
      // tenant-scope-ignore: scoped for a request; the sweep reads the shared X app's evidence
      this.prisma.post.findFirst({
        orderBy: { lastAttemptAt: 'desc' },
        select: { lastAttemptAt: true },
        where: {
          ...scope,
          lastAttemptAt: { not: null },
          platform: 'twitter',
          targetError: {
            equals: X_QUOTE_REFUSED_CODE,
            path: ['code'],
          },
        },
      }),
      // tenant-scope-ignore: scoped for a request; the sweep reads the shared X app's evidence
      this.prisma.postFollowUp.findFirst({
        orderBy: { lastAttemptAt: 'desc' },
        select: { lastAttemptAt: true },
        where: {
          ...scope,
          failureCode: X_QUOTE_REFUSED_CODE,
          lastAttemptAt: { not: null },
        },
      }),
    ]);
    return latest(post?.lastAttemptAt, followUp?.lastAttemptAt);
  }
}

function latest(...dates: Array<Date | null | undefined>): Date | null {
  const present = dates.filter((date): date is Date => date instanceof Date);
  return present.length
    ? new Date(Math.max(...present.map((date) => date.getTime())))
    : null;
}
