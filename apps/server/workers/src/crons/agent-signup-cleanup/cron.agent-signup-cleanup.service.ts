import { randomUUID } from 'node:crypto';
import { MAX_OPEN_AGENT_SIGNUPS } from '@api/agent-auth/agent-signup.constants';
import { scopedWhere } from '@api/index';
import { StripeService } from '@api/services/integrations/stripe/services/stripe.service';
import { LoggerService } from '@libs/logger/logger.service';
import { PrismaService } from '@libs/prisma/prisma.service';
import { getErrorMessage } from '@libs/utils/error/get-error-message.util';
import { Injectable } from '@nestjs/common';
import type {
  AgentSignupCleanupTotals,
  UnpaidSignup,
} from '@workers/crons/agent-signup-cleanup/agent-signup-cleanup.types';

/**
 * Deletes the workspaces AI agents registered that nobody paid for in time
 * (#6760). Their key has already expired. The registration row goes for good,
 * with its network hash and claim token; the workspace and its drafts are
 * marked deleted, as everywhere else.
 */
@Injectable()
export class CronAgentSignupCleanupService {
  private readonly context = 'CronAgentSignupCleanupService';

  constructor(
    private readonly logger: LoggerService,
    private readonly prisma: PrismaService,
    private readonly stripeService: StripeService,
  ) {}

  async deleteUnpaidWorkspaces(
    now = new Date(),
  ): Promise<AgentSignupCleanupTotals> {
    // Registration never lets more unpaid workspaces exist than this, so one
    // page holds them all and a row that has to stay cannot hide another.
    // tenant-scope-ignore: platform-wide expiry sweep; each workspace is then deleted on its own, by its own organization id
    const signups = await this.prisma.agentSignup.findMany({
      orderBy: { expiresAt: 'asc' },
      select: {
        checkoutSessionId: true,
        id: true,
        organizationId: true,
        userId: true,
      },
      take: MAX_OPEN_AGENT_SIGNUPS,
      where: { expiresAt: { lt: now }, paidAt: null },
    });
    const totals = { awaitingPayment: 0, deleted: 0, failed: 0 };

    for (const signup of signups) {
      try {
        if (!(await this.closeCheckout(signup))) {
          totals.awaitingPayment += 1;
        } else if (await this.deleteWorkspace(signup, now)) {
          totals.deleted += 1;
        }
      } catch (error: unknown) {
        totals.failed += 1;
        this.logger.error('Agent workspace cleanup failed', {
          agentSignupId: signup.id,
          context: this.context,
          error: getErrorMessage(error),
        });
      }
    }

    this.logger.log('CronAgentSignupCleanupService completed', {
      ...totals,
      context: this.context,
    });

    return totals;
  }

  /**
   * Makes sure nobody can still pay for the workspace. Returns false when
   * Stripe has a completed checkout our webhook has not recorded: that
   * workspace stays, or its payment would have nowhere to go.
   */
  private async closeCheckout(signup: UnpaidSignup): Promise<boolean> {
    if (!signup.checkoutSessionId) {
      return true;
    }
    const { sessions } = this.stripeService.stripe.checkout;
    const session = await sessions.retrieve(signup.checkoutSessionId);
    if (session.status === 'complete') {
      this.logger.warn('Expired agent workspace has an unrecorded checkout', {
        agentSignupId: signup.id,
        checkoutSessionId: signup.checkoutSessionId,
        context: this.context,
        paymentStatus: session.payment_status,
      });
      return false;
    }
    if (session.status === 'open') {
      await sessions.expire(signup.checkoutSessionId);
    }
    return true;
  }

  private deleteWorkspace(signup: UnpaidSignup, now: Date): Promise<boolean> {
    return this.prisma.$transaction(async (tx) => {
      // sql-risk-audit: ignore bulk-write-tenant-review -- one registration by id, only while it is still expired, unpaid and on the checkout just closed
      const { count } = await tx.agentSignup.deleteMany({
        where: {
          checkoutSessionId: signup.checkoutSessionId,
          expiresAt: { lt: now },
          id: signup.id,
          organizationId: signup.organizationId,
          paidAt: null,
        },
      });
      if (count === 0) {
        return false;
      }

      // Looked up by the placeholder user rather than the registration's
      // organization, which is missing when the setup failed half way.
      // tenant-scope-ignore: the placeholder user exists only for this registration and owns nothing else
      const organizations = await tx.organization.findMany({
        select: { id: true },
        take: MAX_OPEN_AGENT_SIGNUPS,
        where: { isDeleted: false, userId: signup.userId },
      });
      for (const { id: organizationId } of organizations) {
        await tx.apiKey.updateMany({
          data: { isRevoked: true, revokedAt: now },
          where: { isRevoked: false, organizationId },
        });
        await tx.post.updateMany({
          data: { isDeleted: true },
          where: scopedWhere(organizationId),
        });
        await tx.postGroup.updateMany({
          data: { isDeleted: true },
          where: scopedWhere(organizationId),
        });
        const brands = await tx.brand.findMany({
          select: { id: true, slug: true },
          where: scopedWhere(organizationId),
        });
        for (const brand of brands) {
          await tx.brand.update({
            data: {
              deletedSlug: brand.slug,
              isDeleted: true,
              slug: `deleted-${randomUUID()}`,
            },
            where: scopedWhere(organizationId, { id: brand.id }),
          });
        }
        await tx.member.updateMany({
          data: { isActive: false, isDeleted: true },
          where: scopedWhere(organizationId),
        });
        await tx.organization.update({
          data: { isDeleted: true, slug: `deleted-${randomUUID()}` },
          where: { id: organizationId },
        });
      }

      await tx.user.update({
        data: { isDeleted: true },
        where: { id: signup.userId },
      });
      return true;
    });
  }
}
