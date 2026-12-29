import { InvitationService } from '@api/collections/members/services/invitation.service';
import { AdminWarmupAccountsService } from '@api/endpoints/admin/warmup-accounts/warmup-accounts.service';
import { warmupReadiness } from '@api/endpoints/admin/warmup-accounts/warmup-workspace';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import { isEntityId } from '@api/helpers/validation/entity-id.validator';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { scopedWhere } from '@api/tenancy/scoped-where';
import { type WarmupAccount, WarmupAccountStatus } from '@genfeedai/prisma';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

/** A claim email is not sent again inside this window, so the button cannot mail-bomb the prepared address. */
export const PROFILE_CLAIM_EMAIL_COOLDOWN_MS = 5 * 60 * 1000;

const OPEN_STATUSES = [
  WarmupAccountStatus.PROVISIONED,
  WarmupAccountStatus.INVITED,
];

/**
 * "Claim this profile", on a prepared brand's public page and behind its
 * private link. The visitor never learns who the profile was prepared for: the
 * claim link only ever goes to that address, so a click from anyone else just
 * sends that person an email. Claiming itself still happens through the
 * emailed invitation, which only that address can accept.
 */
@Traced()
@Injectable()
export class ProfileClaimService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly warmupAccounts: AdminWarmupAccountsService,
    private readonly invitations: InvitationService,
  ) {}

  /** True while a public brand has a prepared workspace that can be claimed now. */
  async isClaimable(brandId: string): Promise<boolean> {
    const account = await this.findPublicAccount(brandId);
    return account ? this.isAccountClaimable(account) : false;
  }

  /** Answers 404 when the public profile has nothing to claim. */
  async requestClaim(brandId: string): Promise<void> {
    const account = await this.findPublicAccount(brandId);
    if (!account) throw this.nothingToClaim();
    await this.claim(account);
  }

  /**
   * True when the workspace's invitation is out, or it is ready for the first
   * one. The caller decides which account a visitor may ask about.
   */
  async isAccountClaimable(account: WarmupAccount): Promise<boolean> {
    if (account.status === WarmupAccountStatus.INVITED) return true;
    if (account.status !== WarmupAccountStatus.PROVISIONED) return false;
    return (await warmupReadiness(this.prisma, account)).ready;
  }

  /**
   * Emails the claim link to the prepared address: the first invitation when
   * none went out yet, otherwise the same invitation again with a fresh link,
   * unless one went out in the last few minutes.
   */
  async claim(account: WarmupAccount): Promise<void> {
    if (account.status === WarmupAccountStatus.PROVISIONED) {
      // A visitor never sees the operator's readiness blockers.
      if (!(await this.isAccountClaimable(account)))
        throw this.nothingToClaim();
      await this.warmupAccounts.sendInvitation(
        account.id,
        account.operatorUserId,
      );
      return;
    }

    if (!account.invitationId || !account.organizationId) return;
    const invitation = await this.invitations.getInvitation(
      account.invitationId,
      account.organizationId,
    );
    if (invitation.acceptedAt || invitation.revokedAt) return;
    const isRecent =
      Date.now() - invitation.updatedAt.getTime() <
      PROFILE_CLAIM_EMAIL_COOLDOWN_MS;
    if (isRecent && invitation.status !== 'delivery-failed') return;
    await this.warmupAccounts.resendInvitation(
      account.id,
      account.operatorUserId,
    );
  }

  private nothingToClaim(): NotFoundException {
    return new NotFoundException({ message: 'Nothing to claim' });
  }

  private async findPublicAccount(
    brandId: string,
  ): Promise<WarmupAccount | null> {
    if (!isEntityId(brandId)) return null;
    // tenant-scope-ignore: a public profile is addressed by its brand id alone; every later read is scoped to that brand's organization.
    const brand = await this.prisma.brand.findFirst({
      select: { id: true, organizationId: true },
      where: { id: brandId, isDeleted: false, scope: 'PUBLIC' },
    });
    if (!brand?.organizationId) return null;
    return this.prisma.warmupAccount.findFirst({
      orderBy: { createdAt: 'desc' },
      where: scopedWhere(brand.organizationId, {
        brandId: brand.id,
        isDeleted: false,
        status: { in: OPEN_STATUSES },
      }),
    });
  }
}
