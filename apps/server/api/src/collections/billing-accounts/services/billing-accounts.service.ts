import { walletMergeUpdate } from '@api/collections/billing-accounts/services/wallet-merge.util';
import {
  creditUsageSignBuckets,
  creditUsageWhere,
  netCreditUsage,
} from '@api/collections/credits/services/credit-usage.util';
import { PlanLimitExceededException } from '@api/exceptions/business-logic.exception';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import {
  type BillingAccountScope,
  billingAccountScopedWhere,
  resolveBillingAccountAccess,
  resolveLiveBillingAccount,
  scopedWhere,
} from '@api/index';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import {
  BillingAccountBudgetPolicy,
  BillingAccountMemberRole,
  BillingAccountOrganizationStatus,
  BillingAccountStatus,
  billingAccountRoleSatisfies,
  CreditReservationStatus,
  MemberRole,
  parseBillingAccountMemberRole,
  parseBillingAccountOrganizationStatus,
  parseBillingAccountStatus,
  SubscriptionTier,
} from '@genfeedai/contracts';
import type {
  IBillingAccountCapabilities,
  IBillingAccountOrganizationLink,
  IBillingAccountOwnOrganizationView,
  IBillingAccountSnapshot,
} from '@genfeedai/contracts/interfaces';
import {
  getOrganizationLimitForTier,
  getUpgradeTierForLimit,
} from '@genfeedai/pricing';
import type { Prisma } from '@genfeedai/prisma';
import { LoggerService } from '@libs/logger/logger.service';
import {
  crossOrgUnsafe,
  runWithTenantContext,
  withBillingAccountScopeRollback,
} from '@libs/prisma/tenant-context';
import { Traced } from '@libs/tracing/traced';
import {
  ConflictException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';

const MUTATING_ROLE = BillingAccountMemberRole.ADMINISTRATOR;
const OWNER_ROLE = BillingAccountMemberRole.OWNER;
const OWNER_OR_ADMIN_MESSAGE =
  'An owner or admin of this workspace can do this.';

@Traced()
@Injectable()
export class BillingAccountsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly logger: LoggerService,
  ) {}

  /**
   * `resolveLiveBillingAccount` (`@api/tenancy/billing-account-scope`, #5217),
   * kept on this service because callers depend on the full `BillingAccount`
   * row, not just a scope. Inside a transaction, pass the transaction's
   * client: any other client takes a second pool connection, which a busy
   * pool may never hand out while the transaction waits for it.
   */
  async resolveForOrganization(
    organizationId: string,
    client: Prisma.TransactionClient = this.prisma,
  ) {
    return resolveLiveBillingAccount(organizationId, client);
  }

  async ensureForOrganization(input: {
    organizationId: string;
    userId: string;
    label?: string;
    billingAccountId?: string;
    isSeparateAccount?: boolean;
    planTier?: string | null;
  }) {
    const organization = await this.prisma.organization.findFirst({
      where: { id: input.organizationId, isDeleted: false },
    });
    if (!organization) {
      throw new NotFoundException('Organization');
    }

    if (organization.billingAccountId && !input.billingAccountId) {
      return this.resolveForOrganization(input.organizationId);
    }

    if (input.billingAccountId) {
      return this.linkOrganization({
        actorUserId: input.userId,
        billingAccountId: input.billingAccountId,
        organizationId: input.organizationId,
      });
    }

    // Platform-admin organization creation uses an independent billing account
    // so a capped existing wallet cannot block provisioning or gain extra links.
    const owned = input.isSeparateAccount
      ? []
      : await this.prisma.billingAccountMember.findMany({
          where: {
            isDeleted: false,
            role: BillingAccountMemberRole.OWNER,
            userId: input.userId,
          },
          include: { billingAccount: true },
        });
    const liveOwned = owned.filter((row) => !row.billingAccount.isDeleted);
    if (liveOwned.length === 1) {
      const candidate = liveOwned[0].billingAccount;
      const linkedCount = await this.countLinkedOrganizations(candidate.id);
      const limit = this.organizationLimitForTier(candidate.planTier);
      if (limit === null || linkedCount < limit) {
        return this.linkOrganization({
          actorUserId: input.userId,
          billingAccountId: candidate.id,
          organizationId: input.organizationId,
        });
      }
      throw new PlanLimitExceededException({
        currentCount: linkedCount,
        limit,
        resource: 'organizations',
        upgradeTier: getUpgradeTierForLimit(
          'organizations',
          this.parseTier(candidate.planTier),
        ),
      });
    }

    const account = await this.prisma.billingAccount.create({
      data: {
        label: input.label ?? organization.label,
        planTier: input.planTier ?? null,
        status: BillingAccountStatus.UNPROVISIONED,
      },
    });

    await this.prisma.billingAccountMember.create({
      data: {
        billingAccountId: account.id,
        role: BillingAccountMemberRole.OWNER,
        userId: input.userId,
      },
    });

    return this.linkOrganization({
      actorUserId: input.userId,
      billingAccountId: account.id,
      organizationId: input.organizationId,
    });
  }

  /**
   * The full snapshot (every linked organization's label/budget/usage, plus
   * the shared wallet and subscription status) requires a `BillingAccountMember`
   * role — VIEWER and above — on this billing account. A caller who is only
   * an active member of an organization linked to the account, with no role
   * on the account itself, gets `getOwnOrganizationView` instead: their own
   * organization's usage/budget and whether it's linked, nothing about any
   * other linked organization, and no wallet internals (#5374). Enforced
   * here, in the service, rather than only via the `capabilities` flags the
   * full snapshot also carries.
   */
  async getSnapshot(
    organizationId: string,
    userId: string,
  ): Promise<IBillingAccountSnapshot> {
    const account = await this.resolveForOrganization(organizationId);
    // Guard-visible proof (#5217) that this organization may read this
    // billing account's shared rows, independent of `resolveForOrganization`
    // returning the same account above — see `resolveBillingAccountAccess`.
    const scope = await resolveBillingAccountAccess(
      organizationId,
      this.prisma,
    );
    const callerRole = await this.findRole(account.id, userId);
    if (!callerRole) {
      return this.getOwnOrganizationView(
        scope,
        account,
        organizationId,
        userId,
      );
    }
    const [links, wallet, usageByOrg, subscription] = await Promise.all([
      this.prisma.billingAccountOrganization.findMany({
        where: billingAccountScopedWhere(scope, {
          status: BillingAccountOrganizationStatus.LINKED,
        }),
        include: { organization: true },
      }),
      this.prisma.creditBalance.findFirst({
        where: billingAccountScopedWhere(scope, {}),
      }),
      this.usageByOrganization(scope),
      this.prisma.subscription.findFirst({
        where: billingAccountScopedWhere(scope, {}),
      }),
    ]);
    const settled = wallet?.balance ?? 0;
    const held = wallet?.heldAmount ?? 0;
    const status = parseBillingAccountStatus(account.status);
    const linkedOrganizations: IBillingAccountOrganizationLink[] = links.map(
      (link) => ({
        budgetPolicy: this.parseBudgetPolicy(link.budgetPolicy),
        label: link.organization.label,
        monthlyBudgetCredits: link.monthlyBudgetCredits,
        organizationId: link.organizationId,
        status: parseBillingAccountOrganizationStatus(link.status),
        usage: usageByOrg.get(link.organizationId) ?? 0,
      }),
    );
    const capabilities = this.capabilitiesFor(
      callerRole,
      status,
      await this.isOwnerOrAdmin(organizationId, userId),
    );

    return {
      callerRole,
      capabilities,
      createdAt: account.createdAt.toISOString(),
      currentPeriodEnd: subscription?.currentPeriodEnd?.toISOString() ?? null,
      id: account.id,
      isDeleted: account.isDeleted,
      isIdentityStale: status === BillingAccountStatus.STALE,
      kind: 'account',
      label: account.label,
      linkedOrganizations,
      planTier: account.planTier,
      status,
      subscriptionStatus: subscription?.status ?? null,
      updatedAt: account.updatedAt.toISOString(),
      wallet: {
        available: settled - held,
        held,
        settled,
      },
    };
  }

  /**
   * The reduced view for a caller with no `BillingAccountMember` role on this
   * billing account (#5374): only `organizationId`'s own usage and budget,
   * and whether it is actively linked. Every read below is scoped both by
   * `scope` (proving the billing account) and by `organizationId` (this
   * caller's own organization, already proven to match the tenant context by
   * `resolveBillingAccountAccess`) — never a cross-organization query whose
   * result is merely filtered client-side before returning.
   */
  private async getOwnOrganizationView(
    scope: BillingAccountScope,
    account: { status: string },
    organizationId: string,
    userId: string,
  ): Promise<IBillingAccountOwnOrganizationView> {
    // A detach-then-relink-to-the-same-account cycle can leave more than one
    // non-deleted row for this (billingAccountId, organizationId) pair — the
    // stale DETACHED one and a fresh LINKED one — so order by `linkedAt` to
    // read the current row rather than an arbitrary one.
    const link = await this.prisma.billingAccountOrganization.findFirst({
      orderBy: { linkedAt: 'desc' },
      where: billingAccountScopedWhere(scope, { organizationId }),
    });
    const usage = await this.usageForOrganization(scope, organizationId);
    const status = parseBillingAccountStatus(account.status);
    const capabilities = this.capabilitiesFor(
      null,
      status,
      await this.isOwnerOrAdmin(organizationId, userId),
    );

    return {
      budgetPolicy: this.parseBudgetPolicy(link?.budgetPolicy ?? null),
      callerRole: null,
      capabilities,
      isLinked:
        parseBillingAccountOrganizationStatus(link?.status) ===
        BillingAccountOrganizationStatus.LINKED,
      id: scope.billingAccountId,
      kind: 'organization',
      monthlyBudgetCredits: link?.monthlyBudgetCredits ?? null,
      organizationId,
      usage,
    };
  }

  async requireRole(
    billingAccountId: string,
    userId: string,
    required: BillingAccountMemberRole,
  ): Promise<BillingAccountMemberRole> {
    const role = await this.findRole(billingAccountId, userId);
    if (!role || !billingAccountRoleSatisfies(role, required)) {
      throw new ForbiddenException('Billing permission required');
    }
    return role;
  }

  /**
   * Who may spend an organization's credits on the marketplace: its owners and
   * admins. A key is checked as the member it belongs to.
   */
  async requirePurchaser(
    organizationId: string,
    userId: string,
  ): Promise<void> {
    if (!(await this.isOwnerOrAdmin(organizationId, userId))) {
      throw new ForbiddenException(OWNER_OR_ADMIN_MESSAGE);
    }
  }

  /**
   * Who may pay for an organization's plan and credits: its owners and admins,
   * and whoever administers its billing account. Paying gives no billing role,
   * so the portal and invoices stay with those who have one.
   */
  async requirePayer(input: {
    billingAccountId: string | null | undefined;
    organizationId: string;
    userId: string;
  }): Promise<void> {
    if (await this.isOwnerOrAdmin(input.organizationId, input.userId)) return;
    if (
      !input.billingAccountId ||
      !(await this.canAdminister(input.billingAccountId, input.userId))
    ) {
      throw new ForbiddenException(OWNER_OR_ADMIN_MESSAGE);
    }
  }

  /** Whether somebody may change how an account pays, not only pay for it. */
  async canAdminister(
    billingAccountId: string,
    userId: string,
  ): Promise<boolean> {
    return billingAccountRoleSatisfies(
      await this.findRole(billingAccountId, userId),
      MUTATING_ROLE,
    );
  }

  private async isOwnerOrAdmin(
    organizationId: string,
    userId: string,
  ): Promise<boolean> {
    const member = await this.prisma.member.findFirst({
      select: { role: { select: { key: true } } },
      where: scopedWhere(organizationId, { isActive: true, userId }),
    });
    const roleKey = member?.role.key;
    return roleKey === MemberRole.OWNER || roleKey === MemberRole.ADMIN;
  }

  async linkOrganization(input: {
    billingAccountId: string;
    organizationId: string;
    actorUserId: string;
  }) {
    const account = await this.prisma.billingAccount.findFirst({
      where: { id: input.billingAccountId, isDeleted: false },
    });
    if (!account) {
      throw new NotFoundException('BillingAccount');
    }

    // Proven against the CALLER's own tenant context (the session
    // organization's billing account) — this check happens BEFORE the
    // cross-org switch below and is never skipped by it.
    await this.requireRole(account.id, input.actorUserId, MUTATING_ROLE);

    // The organization being linked (input.organizationId) is not
    // necessarily the caller's own session organization — an owner who
    // administers both attaches a second org to the billing account they
    // already administer on the first (#5296). Every guard-visible read and
    // write below needs proof scoped to the TARGET organization
    // (assertOrganizationLinkable's org-admin-on-target check, and
    // resolveBillingAccountAccess re-resolving the scope once the link
    // lands), which is only reachable by explicitly authorizing this one
    // cross-org step: switch the tenant context to the target organization
    // now that the billing-account-admin check above has passed.
    //
    // This switch grants no rights by itself — assertOrganizationLinkable's
    // org-admin-on-target check is the very first statement that runs once
    // the context switches, before any write, so a caller who administers
    // billing-account access on their own org but not the target org is
    // still rejected. Neither check can be skipped.
    const linkedAccount = await runWithTenantContext(
      { organizationId: input.organizationId },
      () =>
        // resolveBillingAccountAccess registers its scope as active for the
        // rest of the request the instant it resolves, even though it ran
        // inside this still-uncommitted transaction. If the transaction
        // later rolls back (any throw below), that registration must not
        // outlive it (#5217, minor) — the org was never durably linked, so
        // the scope was never really proven.
        withBillingAccountScopeRollback(() =>
          this.prisma.$transaction(
            (tx) => this.runLinkOrganizationTransaction(tx, input, account.id),
            { isolationLevel: 'Serializable' },
          ),
        ),
    );

    this.logger.log('Linked organization to billing account', {
      billingAccountId: linkedAccount.id,
      organizationId: input.organizationId,
    });

    return linkedAccount;
  }

  /**
   * The transactional body of `linkOrganization` (#5217) — split out purely
   * to keep the orchestrating method and each phase under the runtime
   * complexity ratchet. Order matters: eligibility must be proven before the
   * link is created, the link must exist before `organization.billingAccountId`
   * is rewritten, and that rewrite must land before `resolveBillingAccountAccess`
   * re-reads it to mint the scope the credit-balance and cascade phases need.
   */
  private async runLinkOrganizationTransaction(
    tx: Prisma.TransactionClient,
    input: {
      billingAccountId: string;
      organizationId: string;
      actorUserId: string;
    },
    billingAccountId: string,
  ) {
    const currentAccount = await tx.billingAccount.findFirst({
      where: { id: billingAccountId, isDeleted: false },
    });
    if (!currentAccount) {
      throw new NotFoundException('BillingAccount');
    }

    await this.assertOrganizationLinkable(
      tx,
      input.organizationId,
      input.actorUserId,
      currentAccount.id,
    );
    await this.ensureBillingAccountOrganizationLink(
      tx,
      currentAccount,
      input.organizationId,
    );

    await tx.organization.update({
      data: { billingAccountId: currentAccount.id },
      where: { id: input.organizationId },
    });

    // Re-read the organization's updated billingAccountId in this transaction
    // to prove billing account access (#5217).
    const scope = await resolveBillingAccountAccess(input.organizationId, tx);

    await this.reconcileCreditBalanceForLink(
      tx,
      scope,
      currentAccount,
      input.organizationId,
    );
    await this.cascadeBillingOwnershipToRelatedRecords(
      tx,
      currentAccount.id,
      input.organizationId,
    );

    return currentAccount;
  }

  /**
   * Validates that `organizationId` may be linked to `currentAccountId`:
   * the organization exists, the actor holds org-admin permission on it,
   * and it isn't already tied — by FK or by an active
   * BillingAccountOrganization row — to a different billing account.
   */
  private async assertOrganizationLinkable(
    tx: Prisma.TransactionClient,
    organizationId: string,
    actorUserId: string,
    currentAccountId: string,
  ): Promise<void> {
    const organization = await tx.organization.findFirst({
      select: { billingAccountId: true, id: true },
      where: { id: organizationId, isDeleted: false },
    });
    if (!organization) {
      throw new NotFoundException('Organization');
    }
    const targetMembership = await tx.member.findFirst({
      select: { role: { select: { key: true } } },
      where: {
        isActive: true,
        isDeleted: false,
        organizationId,
        userId: actorUserId,
      },
    });
    const targetRole = targetMembership?.role.key;
    if (targetRole !== MemberRole.OWNER && targetRole !== MemberRole.ADMIN) {
      throw new ForbiddenException(
        'Organization administration permission required',
      );
    }
    if (
      organization.billingAccountId &&
      organization.billingAccountId !== currentAccountId
    ) {
      throw new ConflictException(
        'Organization already belongs to another billing account',
      );
    }

    const conflictingLink = await tx.billingAccountOrganization.findFirst({
      where: {
        billingAccountId: { not: currentAccountId },
        isDeleted: false,
        organizationId,
        status: BillingAccountOrganizationStatus.LINKED,
      },
    });
    if (conflictingLink) {
      throw new ConflictException(
        'Organization already belongs to another billing account',
      );
    }
  }

  /**
   * Creates the LINKED `BillingAccountOrganization` row for `organizationId`
   * if one doesn't already exist, enforcing the plan's linked-organization
   * limit first. No-ops when the link is already there (idempotent re-link).
   */
  private async ensureBillingAccountOrganizationLink(
    tx: Prisma.TransactionClient,
    currentAccount: { id: string; planTier: string | null },
    organizationId: string,
  ): Promise<void> {
    const alreadyLinked = await tx.billingAccountOrganization.findFirst({
      where: {
        billingAccountId: currentAccount.id,
        isDeleted: false,
        organizationId,
        status: BillingAccountOrganizationStatus.LINKED,
      },
      select: { id: true },
    });
    if (alreadyLinked) {
      return;
    }

    // The plan-limit count runs before this organization is linked
    // (that's what the rest of this transaction is about to do), so
    // there is no organizationId-based proof to resolve yet — this
    // is authorized instead by the actor's BillingAccountMember role
    // on currentAccount.id, already verified by requireRole in
    // linkOrganization before this transaction opened.
    const linkedCount = await crossOrgUnsafe(
      async () =>
        // tenant-scope-ignore: billing account plan limits intentionally count linked organizations across the shared account
        await tx.billingAccountOrganization.count({
          where: {
            billingAccountId: currentAccount.id,
            isDeleted: false,
            status: BillingAccountOrganizationStatus.LINKED,
          },
        }),
    );
    const limit = this.organizationLimitForTier(currentAccount.planTier);
    if (limit !== null && linkedCount >= limit) {
      throw new PlanLimitExceededException({
        currentCount: linkedCount,
        limit,
        resource: 'organizations',
        upgradeTier: getUpgradeTierForLimit(
          'organizations',
          this.parseTier(currentAccount.planTier),
        ),
      });
    }

    await tx.billingAccountOrganization.create({
      data: {
        billingAccountId: currentAccount.id,
        organizationId,
        status: BillingAccountOrganizationStatus.LINKED,
      },
    });
  }

  /**
   * Merges, attaches, or creates the billing account's shared CreditBalance
   * for `organizationId`, depending on whether the organization already had
   * its own wallet and whether the billing account already has one from a
   * previously linked organization.
   */
  private async reconcileCreditBalanceForLink(
    tx: Prisma.TransactionClient,
    scope: BillingAccountScope,
    currentAccount: { id: string },
    organizationId: string,
  ): Promise<void> {
    const orgBalance = await tx.creditBalance.findFirst({
      where: { isDeleted: false, organizationId },
    });
    const accountBalance = await tx.creditBalance.findFirst({
      where: billingAccountScopedWhere(scope, {}),
    });

    if (
      orgBalance?.billingAccountId &&
      orgBalance.billingAccountId !== currentAccount.id
    ) {
      throw new ConflictException(
        'Organization credit balance belongs to another billing account',
      );
    }

    if (orgBalance && accountBalance && orgBalance.id !== accountBalance.id) {
      const mergedBalance = await tx.creditBalance.updateMany({
        data: walletMergeUpdate(orgBalance, accountBalance),
        where: billingAccountScopedWhere(scope, {
          id: accountBalance.id,
          version: accountBalance.version,
        }),
      });
      if (mergedBalance.count !== 1) {
        throw new ConflictException(
          'Billing account credit balance changed during organization link',
        );
      }

      const retiredBalance = await tx.creditBalance.updateMany({
        data: { isDeleted: true },
        where: {
          id: orgBalance.id,
          isDeleted: false,
          organizationId,
          OR: [
            { billingAccountId: null },
            { billingAccountId: currentAccount.id },
          ],
        },
      });
      if (retiredBalance.count !== 1) {
        throw new ConflictException(
          'Organization credit balance changed during billing account link',
        );
      }
    } else if (orgBalance && !orgBalance.billingAccountId) {
      const attachedBalance = await tx.creditBalance.updateMany({
        data: { billingAccountId: currentAccount.id },
        where: {
          billingAccountId: null,
          id: orgBalance.id,
          isDeleted: false,
          organizationId,
        },
      });
      if (attachedBalance.count !== 1) {
        throw new ConflictException(
          'Organization credit balance changed during billing account link',
        );
      }
    } else if (!orgBalance && !accountBalance) {
      await tx.creditBalance.create({
        data: {
          balance: 0,
          billingAccountId: currentAccount.id,
          heldAmount: 0,
          organizationId,
          version: 0,
        },
      });
    }
  }

  /**
   * Repoints the organization's remaining billing-owned records — customer,
   * subscription, unattributed credit transactions, and open reservations —
   * to the newly linked billing account.
   */
  private async cascadeBillingOwnershipToRelatedRecords(
    tx: Prisma.TransactionClient,
    billingAccountId: string,
    organizationId: string,
  ): Promise<void> {
    await tx.customer.updateMany({
      data: { billingAccountId },
      where: { isDeleted: false, organizationId },
    });
    await tx.subscription.updateMany({
      data: { billingAccountId },
      where: { isDeleted: false, organizationId },
    });
    await tx.creditTransaction.updateMany({
      data: { billingAccountId },
      where: {
        billingAccountId: null,
        isDeleted: false,
        organizationId,
      },
    });
    await tx.creditReservation.updateMany({
      data: { billingAccountId },
      where: {
        isDeleted: false,
        organizationId,
        status: CreditReservationStatus.RESERVED,
      },
    });
  }

  async detachOrganization(input: {
    billingAccountId: string;
    organizationId: string;
    actorUserId: string;
  }) {
    await this.requireRole(
      input.billingAccountId,
      input.actorUserId,
      OWNER_ROLE,
    );

    // The detached org is usually a sibling, not the session org: scope the
    // writes to it, as linkOrganization does (OWNER role proven above).
    return runWithTenantContext({ organizationId: input.organizationId }, () =>
      this.prisma.$transaction(
        async (tx) => {
          const membership = await tx.member.findFirst({
            select: { role: { select: { key: true } } },
            where: {
              isActive: true,
              isDeleted: false,
              organizationId: input.organizationId,
              userId: input.actorUserId,
            },
          });
          const organizationRole = membership?.role.key;
          if (
            organizationRole !== MemberRole.OWNER &&
            organizationRole !== MemberRole.ADMIN
          ) {
            throw new ForbiddenException(
              'Organization administration permission required',
            );
          }

          const activeReservation = await tx.creditReservation.findFirst({
            where: {
              billingAccountId: input.billingAccountId,
              isDeleted: false,
              organizationId: input.organizationId,
              status: CreditReservationStatus.RESERVED,
            },
            select: { id: true },
          });
          if (activeReservation) {
            throw new ConflictException(
              'Organization has unsettled credit reservations',
            );
          }

          const detached = await tx.billingAccountOrganization.updateMany({
            data: {
              detachedAt: new Date(),
              status: BillingAccountOrganizationStatus.DETACHED,
            },
            where: {
              billingAccountId: input.billingAccountId,
              isDeleted: false,
              organizationId: input.organizationId,
              status: BillingAccountOrganizationStatus.LINKED,
            },
          });
          if (detached.count !== 1) {
            throw new ConflictException(
              'Organization is not actively linked to this billing account',
            );
          }

          const replacement = await tx.billingAccount.create({
            data: {
              label: null,
              status: BillingAccountStatus.UNPROVISIONED,
            },
          });
          await tx.billingAccountMember.create({
            data: {
              billingAccountId: replacement.id,
              role: BillingAccountMemberRole.OWNER,
              userId: input.actorUserId,
            },
          });
          await tx.billingAccountOrganization.create({
            data: {
              billingAccountId: replacement.id,
              organizationId: input.organizationId,
              status: BillingAccountOrganizationStatus.LINKED,
            },
          });
          await tx.organization.update({
            data: { billingAccountId: replacement.id },
            where: { id: input.organizationId },
          });

          const wallet = await tx.creditBalance.findFirst({
            where: scopedWhere(input.organizationId, {
              billingAccountId: input.billingAccountId,
            }),
            select: { id: true, organizationId: true },
          });
          if (wallet?.organizationId === input.organizationId) {
            // `{ not }` and the sibling handoff carry no tenant proof; OWNER proven.
            await crossOrgUnsafe(async () => {
              // tenant-scope-ignore: sibling org lookup on the shared billing account
              const remaining = await tx.billingAccountOrganization.findFirst({
                where: {
                  billingAccountId: input.billingAccountId,
                  isDeleted: false,
                  organizationId: { not: input.organizationId },
                  status: BillingAccountOrganizationStatus.LINKED,
                },
              });
              // tenant-scope-ignore: hands the shared wallet to the sibling org
              await tx.creditBalance.update({
                data: { organizationId: remaining?.organizationId ?? null },
                where: scopedWhere(input.organizationId, { id: wallet.id }),
              });
            });
          }

          await tx.creditBalance.create({
            data: {
              balance: 0,
              billingAccountId: replacement.id,
              heldAmount: 0,
              organizationId: input.organizationId,
              version: 0,
            },
          });

          return replacement;
        },
        { isolationLevel: 'Serializable' },
      ),
    );
  }

  async grantRole(input: {
    billingAccountId: string;
    actorUserId: string;
    userId: string;
    role: BillingAccountMemberRole;
  }) {
    await this.requireRole(
      input.billingAccountId,
      input.actorUserId,
      OWNER_ROLE,
    );
    await this.prisma.billingAccountMember.upsert({
      create: {
        billingAccountId: input.billingAccountId,
        role: input.role,
        userId: input.userId,
      },
      update: { isDeleted: false, role: input.role },
      where: {
        billingAccountId_userId: {
          billingAccountId: input.billingAccountId,
          userId: input.userId,
        },
      },
    });
  }

  async revokeRole(input: {
    billingAccountId: string;
    actorUserId: string;
    userId: string;
  }) {
    await this.requireRole(
      input.billingAccountId,
      input.actorUserId,
      OWNER_ROLE,
    );
    if (input.actorUserId === input.userId) {
      throw new ForbiddenException(
        'Owners cannot revoke their own billing role',
      );
    }
    await this.prisma.billingAccountMember.updateMany({
      data: { isDeleted: true },
      where: {
        billingAccountId: input.billingAccountId,
        isDeleted: false,
        userId: input.userId,
      },
    });
  }

  async markStatus(billingAccountId: string, status: BillingAccountStatus) {
    await this.prisma.billingAccount.update({
      data: { status },
      where: { id: billingAccountId },
    });
  }

  async attachStripeCustomer(
    billingAccountId: string,
    stripeCustomerId: string,
  ) {
    const attached = await this.prisma.billingAccount.updateMany({
      data: {
        status: BillingAccountStatus.ACTIVE,
        stripeCustomerId,
      },
      where: {
        id: billingAccountId,
        isDeleted: false,
        OR: [{ stripeCustomerId: null }, { stripeCustomerId }],
      },
    });
    if (attached.count !== 1) {
      throw new ConflictException(
        'Billing account is already attached to another Stripe customer',
      );
    }
  }

  private async findRole(
    billingAccountId: string,
    userId: string,
  ): Promise<BillingAccountMemberRole | null> {
    const member = await this.prisma.billingAccountMember.findFirst({
      where: { billingAccountId, isDeleted: false, userId },
      select: { role: true },
    });
    return parseBillingAccountMemberRole(member?.role);
  }

  private capabilitiesFor(
    role: BillingAccountMemberRole | null,
    status: BillingAccountStatus,
    isOwnerOrAdmin: boolean,
  ): IBillingAccountCapabilities {
    const canAdmin = billingAccountRoleSatisfies(role, MUTATING_ROLE);
    const canOwn = billingAccountRoleSatisfies(role, OWNER_ROLE);
    const isUsable =
      status === BillingAccountStatus.ACTIVE ||
      status === BillingAccountStatus.UNPROVISIONED;
    return {
      canCheckout: (canAdmin || isOwnerOrAdmin) && isUsable,
      canDetachOrganization: canOwn,
      canLinkOrganization: canOwn,
      canManageBudgets: canAdmin,
      canManageMembers: canOwn,
      canOpenPortal: canAdmin && status === BillingAccountStatus.ACTIVE,
    };
  }

  /**
   * Called only from `ensureForOrganization`, before the candidate org is
   * linked — the actor's ownership of `billingAccountId` was already proven
   * via `billingAccountMember.findMany({where:{role: OWNER, userId}})` a few
   * lines up, not via any organizationId, so there is no scope to resolve
   * yet either.
   */
  private async countLinkedOrganizations(billingAccountId: string) {
    return crossOrgUnsafe(
      async () =>
        // tenant-scope-ignore: billing account plan limits intentionally count linked organizations across the shared account
        await this.prisma.billingAccountOrganization.count({
          where: {
            billingAccountId,
            isDeleted: false,
            status: BillingAccountOrganizationStatus.LINKED,
          },
        }),
    );
  }

  private async usageByOrganization(scope: BillingAccountScope) {
    const buckets = await Promise.all(
      creditUsageSignBuckets().map((sign) =>
        this.prisma.creditTransaction.groupBy({
          by: ['organizationId', 'category'],
          _sum: { amount: true },
          where: billingAccountScopedWhere(scope, {
            ...creditUsageWhere(),
            ...sign,
          }),
        }),
      ),
    );
    const usage = new Map<string, number>();
    for (const row of buckets.flat()) {
      usage.set(
        row.organizationId,
        (usage.get(row.organizationId) ?? 0) + netCreditUsage([row]),
      );
    }
    return usage;
  }

  /**
   * Usage for exactly one organization on this billing account (#5374) —
   * unlike `usageByOrganization`, this never reads another linked
   * organization's rows: the `where` is narrowed by `organizationId` on top
   * of the guard-visible `billingAccountScopedWhere(scope, …)` proof.
   */
  private async usageForOrganization(
    scope: BillingAccountScope,
    organizationId: string,
  ): Promise<number> {
    const buckets = await Promise.all(
      creditUsageSignBuckets().map((sign) =>
        this.prisma.creditTransaction.groupBy({
          by: ['category'],
          _sum: { amount: true },
          where: billingAccountScopedWhere(scope, {
            ...creditUsageWhere(),
            ...sign,
            organizationId,
          }),
        }),
      ),
    );
    return netCreditUsage(buckets.flat());
  }

  private organizationLimitForTier(planTier: string | null) {
    return getOrganizationLimitForTier(this.parseTier(planTier));
  }

  private parseTier(planTier: string | null): SubscriptionTier {
    const values = Object.values(SubscriptionTier);
    if (planTier && values.includes(planTier as SubscriptionTier)) {
      return planTier as SubscriptionTier;
    }
    return SubscriptionTier.FREE;
  }

  private parseBudgetPolicy(
    value: string | null,
  ): BillingAccountBudgetPolicy | null {
    if (value === BillingAccountBudgetPolicy.WARNING) {
      return BillingAccountBudgetPolicy.WARNING;
    }
    if (value === BillingAccountBudgetPolicy.HARD_LIMIT) {
      return BillingAccountBudgetPolicy.HARD_LIMIT;
    }
    return null;
  }
}
