import {
  CLAIMED_AGENT_SIGNUP_EXCHANGE_TTL_MS,
  CLAIMED_AGENT_SIGNUP_SCOPES,
  MINUTE_MS,
} from '@api/agent-auth/agent-signup.constants';
import type { AgentSignupClaimDto } from '@api/agent-auth/dto/agent-auth.dto';
import { agentSignupClaimCallbackUrl } from '@api/agent-auth/utils/agent-signup-claim-url.util';
import { BetterAuthService } from '@api/auth/better-auth/better-auth.service';
import type { AuthenticatedUser } from '@api/auth/interfaces/authenticated-user.interface';
import { ApiKeysService } from '@api/collections/api-keys/services/api-keys.service';
import { OnboardingCreditGrantsService } from '@api/collections/credits/services/onboarding-credit-grants.service';
import { verifySeatAdmission } from '@api/collections/members/services/seat-admission';
import { RolesService } from '@api/collections/roles/services/roles.service';
import { resolveOrganizationCreatorRole } from '@api/collections/roles/utils/resolve-organization-creator-role.util';
import { AccessBootstrapCacheService } from '@api/common/services/access-bootstrap-cache.service';
import { maskEventEmail } from '@api/events/event-email.util';
import type { PrismaTransactionClient } from '@api/helpers/utils/transaction/transaction.util';
import { scopedWhere } from '@api/index';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { ConfigService } from '@libs/config/config.service';
import { runWithTenantContext } from '@libs/prisma/tenant-context';
import { Traced } from '@libs/tracing/traced';
import {
  BadRequestException,
  GoneException,
  Injectable,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';

const LINK_COOLDOWN_MS = 2 * MINUTE_MS;
/** The address may be mistyped, so its owner must not keep getting emails. */
const MAX_CLAIM_LINKS = 5;

type ClaimStatus = 'claimed' | 'processing' | 'ready';

type ClaimView = {
  /** Masked: whoever holds the page's link must not learn the address. */
  email: string | null;
  scopes: string[];
  status: ClaimStatus;
  workspace_name: string | null;
};

type ClaimedWorkspace = {
  has_login_bonus: boolean;
  status: 'claimed';
  workspace_path: string;
};

type ClaimRow = {
  claimLinkCount: number;
  claimRequestedAt: Date | null;
  claimedAt: Date | null;
  claimedByUserId: string | null;
  expiresAt: Date;
  id: string;
  organizationId: string;
  paidAt: Date | null;
  payerEmail: string | null;
  userId: string;
};

type Handover = {
  claimerId: string;
  role: Awaited<ReturnType<typeof resolveOrganizationCreatorRole>>;
  signup: ClaimRow;
};

/**
 * Hands a paid workspace to its person (#6760). The address typed at checkout
 * is unverified: it only decides where the sign-in link goes. Ownership passes
 * to whoever signs in with that address, never to whoever holds the page.
 */
@Traced()
@Injectable()
export class AgentSignupClaimService {
  constructor(
    private readonly accessBootstrapCacheService: AccessBootstrapCacheService,
    private readonly apiKeysService: ApiKeysService,
    private readonly betterAuthService: BetterAuthService,
    private readonly configService: ConfigService,
    private readonly onboardingCreditGrantsService: OnboardingCreditGrantsService,
    private readonly prisma: PrismaService,
    private readonly rolesService: RolesService,
  ) {}

  async inspect(dto: AgentSignupClaimDto): Promise<ClaimView> {
    const signup = await this.findSignup(dto.checkout_session);
    const organization = await runWithTenantContext(
      { organizationId: signup.organizationId },
      async () =>
        this.prisma.organization.findFirst({
          select: { label: true },
          where: { id: signup.organizationId, isDeleted: false },
        }),
    );
    return {
      email: signup.payerEmail ? maskEventEmail(signup.payerEmail) : null,
      scopes: [...CLAIMED_AGENT_SIGNUP_SCOPES],
      status: claimStatus(signup),
      workspace_name: organization?.label ?? null,
    };
  }

  /** Sends the normal sign-in email to the address used at checkout. */
  async sendLink(dto: AgentSignupClaimDto): Promise<{ email: string }> {
    const signup = await this.findSignup(dto.checkout_session);
    assertPaid(signup);
    if (signup.claimedAt) {
      throw claimError(
        'invalid_grant',
        'This workspace was already claimed. Sign in to open it.',
      );
    }
    if (!signup.payerEmail) {
      throw claimError(
        'invalid_request',
        'The payment has no email address. Contact support with your Stripe receipt.',
      );
    }
    if (signup.claimLinkCount >= MAX_CLAIM_LINKS) {
      throw claimError(
        'invalid_request',
        'We already sent several sign-in links to this address. Use the latest one, or contact support with your Stripe receipt.',
      );
    }
    const appUrl = this.configService.get('GENFEEDAI_APP_URL');
    if (!appUrl || !this.betterAuthService.isEnabled) {
      throw new ServiceUnavailableException(
        'Sign-in is not available on this server.',
      );
    }

    const email = maskEventEmail(signup.payerEmail);
    const requestedAt = new Date();
    // sql-risk-audit: ignore bulk-write-tenant-review -- one signup by id inside its own organization; the cooldown and count conditions make simultaneous requests send one email
    const { count } = await this.prisma.agentSignup.updateMany({
      data: {
        claimLinkCount: signup.claimLinkCount + 1,
        claimRequestedAt: requestedAt,
      },
      where: {
        claimLinkCount: signup.claimLinkCount,
        claimedAt: null,
        id: signup.id,
        organizationId: signup.organizationId,
        OR: [
          { claimRequestedAt: null },
          {
            claimRequestedAt: {
              lte: new Date(requestedAt.getTime() - LINK_COOLDOWN_MS),
            },
          },
        ],
      },
    });
    if (count === 0) {
      return { email };
    }

    try {
      await this.betterAuthService.requestMagicLink({
        callbackURL: agentSignupClaimCallbackUrl(appUrl, dto.checkout_session),
        email: signup.payerEmail,
      });
    } catch (error) {
      // sql-risk-audit: ignore bulk-write-tenant-review -- undoes this request's own cooldown and count so the person can retry at once
      await this.prisma.agentSignup.updateMany({
        data: {
          claimLinkCount: signup.claimLinkCount,
          claimRequestedAt: signup.claimRequestedAt,
        },
        where: {
          claimRequestedAt: requestedAt,
          id: signup.id,
          organizationId: signup.organizationId,
        },
      });
      throw new ServiceUnavailableException(
        'We could not send the sign-in link. Try again, or contact support with your Stripe receipt.',
        { cause: error },
      );
    }
    return { email };
  }

  /**
   * Makes the signed-in person the owner and ends the agent's first key, so
   * the agent collects a new one that belongs to them. Asking again returns
   * the same answer, and retries a bonus that did not go through.
   */
  async complete(
    user: AuthenticatedUser,
    dto: AgentSignupClaimDto,
  ): Promise<ClaimedWorkspace> {
    const signup = await this.findSignup(dto.checkout_session);
    assertPaid(signup);
    const claimerId = await this.requirePayer(user, signup);
    const role = await resolveOrganizationCreatorRole(this.rolesService);

    return runWithTenantContext(
      { organizationId: signup.organizationId },
      async () => {
        const revokedKeyIds = await this.prisma.$transaction((tx) =>
          this.handOver(tx, { claimerId, role, signup }),
        );
        await Promise.all([
          ...revokedKeyIds.map((keyId) =>
            this.apiKeysService.invalidateVerificationCache(keyId),
          ),
          this.accessBootstrapCacheService.invalidateForUser(claimerId),
          this.accessBootstrapCacheService.invalidateForOrganization(
            signup.organizationId,
          ),
        ]);
        const hasLoginBonus =
          await this.onboardingCreditGrantsService.grantAgentSignupClaimBonus(
            signup.organizationId,
            claimerId,
            dto.checkout_session,
          );
        return {
          has_login_bonus: hasLoginBonus,
          status: 'claimed',
          workspace_path: await this.workspacePath(signup.organizationId),
        };
      },
    );
  }

  private async findSignup(checkoutSessionId: string): Promise<ClaimRow> {
    // tenant-scope-ignore: the Checkout session id is the claim page's secret; the row names the workspace
    const signup = await this.prisma.agentSignup.findUnique({
      select: {
        claimLinkCount: true,
        claimRequestedAt: true,
        claimedAt: true,
        claimedByUserId: true,
        expiresAt: true,
        id: true,
        organizationId: true,
        paidAt: true,
        payerEmail: true,
        userId: true,
      },
      where: { checkoutSessionId },
    });
    if (!signup?.organizationId) {
      throw claimError('invalid_claim_token', 'This claim link is not valid.');
    }
    return { ...signup, organizationId: signup.organizationId };
  }

  /** The signed-in person, if they proved they control the payer's inbox. */
  private async requirePayer(
    user: AuthenticatedUser,
    signup: ClaimRow,
  ): Promise<string> {
    const claimer = user.userId
      ? await this.prisma.user.findFirst({
          select: { email: true, id: true },
          where: { emailVerified: true, id: user.userId, isDeleted: false },
        })
      : null;
    if (
      !claimer?.email ||
      claimer.email.trim().toLowerCase() !== signup.payerEmail
    ) {
      throw new UnauthorizedException(
        'The signed-in verified email does not match this claim.',
      );
    }
    return claimer.id;
  }

  /** Returns the keys it revoked; none when this person had claimed before. */
  private async handOver(
    tx: PrismaTransactionClient,
    { claimerId, role, signup }: Handover,
  ): Promise<string[]> {
    const { id, organizationId, userId: placeholderId } = signup;
    const now = new Date();
    // sql-risk-audit: ignore bulk-write-tenant-review -- one signup by id inside its own organization; only the first claim of a paid workspace matches
    const { count } = await tx.agentSignup.updateMany({
      data: {
        claimedAt: now,
        claimedByUserId: claimerId,
        expiresAt: new Date(
          now.getTime() + CLAIMED_AGENT_SIGNUP_EXCHANGE_TTL_MS,
        ),
      },
      where: {
        claimedAt: null,
        expiresAt: { gt: now },
        id,
        organizationId,
        paidAt: { not: null },
      },
    });
    if (count === 0) {
      const current = await tx.agentSignup.findFirst({
        select: { claimedByUserId: true },
        where: { id, organizationId },
      });
      if (current?.claimedByUserId === claimerId) {
        return [];
      }
      throw new GoneException('This claim is no longer available.');
    }

    await this.transferMembership(tx, { claimerId, role, signup });

    const own = { data: { userId: claimerId } };
    const placeholder = { userId: placeholderId };
    // sql-risk-audit: ignore bulk-write-tenant-review -- moves the placeholder account's rows of this one workspace to its new owner
    await tx.brand.updateMany({
      ...own,
      where: scopedWhere(organizationId, placeholder),
    });
    // sql-risk-audit: ignore bulk-write-tenant-review -- moves the placeholder account's rows of this one workspace to its new owner
    await tx.ingredient.updateMany({
      ...own,
      where: scopedWhere(organizationId, placeholder),
    });
    // sql-risk-audit: ignore bulk-write-tenant-review -- moves the placeholder account's rows of this one workspace to its new owner
    await tx.post.updateMany({
      ...own,
      where: scopedWhere(organizationId, placeholder),
    });
    // sql-risk-audit: ignore bulk-write-tenant-review -- moves the placeholder account's rows of this one workspace to its new owner
    await tx.prompt.updateMany({
      ...own,
      where: scopedWhere(organizationId, placeholder),
    });
    // sql-risk-audit: ignore bulk-write-tenant-review -- moves the placeholder account's rows of this one workspace to its new owner
    await tx.subscription.updateMany({
      ...own,
      where: scopedWhere(organizationId, placeholder),
    });

    await this.finishOnboarding(tx, organizationId, claimerId, now);

    // sql-risk-audit: ignore bulk-write-tenant-review -- revokes only the keys this signup issued, inside its own organization
    const revoked = await tx.apiKey.updateManyAndReturn({
      data: { isRevoked: true, revokedAt: now },
      select: { id: true },
      where: {
        isRevoked: false,
        metadata: { equals: id, path: ['agentSignupId'] },
        organizationId,
      },
    });
    return revoked.map((key) => key.id);
  }

  private async transferMembership(
    tx: PrismaTransactionClient,
    { claimerId, role, signup }: Handover,
  ): Promise<void> {
    const { organizationId, userId: placeholderId } = signup;
    const brand = await tx.brand.findFirst({
      orderBy: { createdAt: 'asc' },
      select: { id: true },
      where: { isDeleted: false, organizationId },
    });
    if (!brand) {
      throw new GoneException('This workspace no longer exists.');
    }
    const organization = await tx.organization.update({
      data: { onboardingCompleted: true, userId: claimerId },
      select: { billingAccountId: true },
      where: { id: organizationId },
    });

    // sql-risk-audit: ignore bulk-write-tenant-review -- frees the placeholder account's seat in this one workspace
    await tx.member.updateMany({
      data: { isActive: false, isDeleted: true },
      where: scopedWhere(organizationId, { userId: placeholderId }),
    });
    const member = await tx.member.create({
      data: {
        currentBrandId: brand.id,
        organizationId,
        roleId: role.id,
        roleKey: role.key,
        userId: claimerId,
      },
      select: { id: true },
    });
    await verifySeatAdmission(tx, organizationId, member.id);

    const { billingAccountId } = organization;
    if (!billingAccountId) {
      return;
    }
    await tx.billingAccountMember.upsert({
      create: { billingAccountId, role: 'OWNER', userId: claimerId },
      update: { isDeleted: false, role: 'OWNER' },
      where: {
        billingAccountId_userId: { billingAccountId, userId: claimerId },
      },
    });
    // sql-risk-audit: ignore bulk-write-tenant-review -- removes the placeholder account from this workspace's own billing account
    await tx.billingAccountMember.updateMany({
      data: { isDeleted: true },
      where: { billingAccountId, userId: placeholderId },
    });
  }

  /** The agent already set up the brand; the person lands in the workspace. */
  private async finishOnboarding(
    tx: PrismaTransactionClient,
    organizationId: string,
    claimerId: string,
    now: Date,
  ): Promise<void> {
    // sql-risk-audit: ignore bulk-write-tenant-review -- the one settings row of this workspace
    await tx.organizationSetting.updateMany({
      data: { isFirstLogin: false },
      where: { organizationId },
    });
    await tx.user.update({
      data: { lastUsedOrganizationId: organizationId },
      where: { id: claimerId },
    });
    // sql-risk-audit: ignore bulk-write-tenant-review -- the signed-in person's own account, only if they are new
    await tx.user.updateMany({
      data: {
        isOnboardingCompleted: true,
        onboardingCompletedAt: now,
        onboardingStepsCompleted: ['brand', 'providers', 'summary'],
      },
      where: { id: claimerId, isOnboardingCompleted: false },
    });
    // sql-risk-audit: ignore bulk-write-tenant-review -- the signed-in person's own settings row
    await tx.setting.updateMany({
      data: { isFirstLogin: false },
      where: { isDeleted: false, userId: claimerId },
    });
  }

  private async workspacePath(organizationId: string): Promise<string> {
    const brand = await this.prisma.brand.findFirst({
      orderBy: { createdAt: 'asc' },
      select: { organization: { select: { slug: true } }, slug: true },
      where: { isDeleted: false, organizationId },
    });
    return brand ? `/${brand.organization.slug}/${brand.slug}` : '/';
  }
}

function claimStatus(signup: ClaimRow): ClaimStatus {
  if (signup.claimedAt) return 'claimed';
  return signup.paidAt ? 'ready' : 'processing';
}

function assertPaid(signup: ClaimRow): void {
  if (signup.paidAt) return;
  throw claimError(
    'authorization_pending',
    'The payment is still being confirmed. Try again in a minute.',
  );
}

function claimError(error: string, description: string): BadRequestException {
  return new BadRequestException({ error, error_description: description });
}
