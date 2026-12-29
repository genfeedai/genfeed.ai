import type { InvitationService } from '@api/collections/members/services/invitation.service';
import {
  PROFILE_CLAIM_EMAIL_COOLDOWN_MS,
  ProfileClaimService,
} from '@api/endpoints/admin/warmup-accounts/profile-claim.service';
import type { AdminWarmupAccountsService } from '@api/endpoints/admin/warmup-accounts/warmup-accounts.service';
import { warmupReadiness } from '@api/endpoints/admin/warmup-accounts/warmup-workspace';
import type { WarmupAccount } from '@genfeedai/prisma';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock(
  '@api/endpoints/admin/warmup-accounts/warmup-workspace',
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import('@api/endpoints/admin/warmup-accounts/warmup-workspace')
    >()),
    warmupReadiness: vi.fn(),
  }),
);

const BRAND_ID = '0b5e7c7e-8a43-4d2f-9a51-0c4d1f9b2a11';

interface Row {
  [key: string]: unknown;
}

/** Brands and warm-up accounts in memory, and every email the service asked for. */
function createWorld() {
  const state = {
    account: {
      brandId: BRAND_ID,
      id: 'warmup_1',
      invitationId: null as string | null,
      isDeleted: false,
      operatorUserId: 'operator_1',
      organizationId: 'org_1',
      status: 'PROVISIONED',
    } as Row | null,
    brand: {
      id: BRAND_ID,
      isDeleted: false,
      organizationId: 'org_1',
      scope: 'PUBLIC',
    } as Row | null,
    invitation: {
      acceptedAt: null as Date | null,
      revokedAt: null as Date | null,
      status: 'delivered',
      updatedAt: new Date(Date.now() - 60 * 60 * 1000),
    },
  };
  const emails: string[] = [];
  const matches = (row: Row, where: Row) =>
    Object.entries(where).every(([key, value]) =>
      value && typeof value === 'object' && 'in' in value
        ? (value.in as unknown[]).includes(row[key])
        : row[key] === value,
    );
  const prisma = {
    brand: {
      findFirst: async ({ where }: { where: Row }) =>
        state.brand && matches(state.brand, where) ? state.brand : null,
    },
    warmupAccount: {
      findFirst: async ({ where }: { where: Row }) =>
        state.account && matches(state.account, where) ? state.account : null,
    },
  };
  const warmupAccounts = {
    resendInvitation: async (id: string) => {
      emails.push(`resend:${id}`);
    },
    sendInvitation: async (id: string) => {
      emails.push(`send:${id}`);
    },
  };
  const invitations = {
    getInvitation: async () => state.invitation,
  };
  const service = new ProfileClaimService(
    asPrismaService(prisma),
    warmupAccounts as unknown as AdminWarmupAccountsService,
    invitations as unknown as InvitationService,
  );
  return { emails, service, state };
}

describe('ProfileClaimService', () => {
  let world: ReturnType<typeof createWorld>;

  beforeEach(() => {
    world = createWorld();
    vi.mocked(warmupReadiness).mockResolvedValue({
      blockers: [],
      ready: true,
    } as never);
  });

  it('offers a claim on a public brand whose prepared workspace is ready', async () => {
    await expect(world.service.isClaimable(BRAND_ID)).resolves.toBe(true);
  });

  it('offers no claim while the workspace still needs preparation', async () => {
    vi.mocked(warmupReadiness).mockResolvedValue({
      blockers: ['Prepare starter content'],
      ready: false,
    } as never);
    await expect(world.service.isClaimable(BRAND_ID)).resolves.toBe(false);
  });

  it('offers no claim once claimed, on a private brand, or for a bad id', async () => {
    (world.state.account as Row).status = 'CLAIMED';
    await expect(world.service.isClaimable(BRAND_ID)).resolves.toBe(false);

    world = createWorld();
    (world.state.brand as Row).scope = 'BRAND';
    await expect(world.service.isClaimable(BRAND_ID)).resolves.toBe(false);

    await expect(world.service.isClaimable('not-an-id')).resolves.toBe(false);
  });

  it('sends the first invitation from the button, with no operator step first', async () => {
    await world.service.requestClaim(BRAND_ID);
    expect(world.emails).toEqual(['send:warmup_1']);
  });

  it('sends the invitation again once it is out, but not twice within the cooldown', async () => {
    Object.assign(world.state.account as Row, {
      invitationId: 'invite_1',
      status: 'INVITED',
    });
    await world.service.requestClaim(BRAND_ID);
    expect(world.emails).toEqual(['resend:warmup_1']);

    world.state.invitation.updatedAt = new Date(
      Date.now() - PROFILE_CLAIM_EMAIL_COOLDOWN_MS / 2,
    );
    await world.service.requestClaim(BRAND_ID);
    expect(world.emails).toEqual(['resend:warmup_1']);
  });

  it('answers 404 when the profile has nothing to claim', async () => {
    world.state.account = null;
    await expect(world.service.requestClaim(BRAND_ID)).rejects.toMatchObject({
      status: 404,
    });
    expect(world.emails).toEqual([]);
  });

  // A private link already holds its own account: the brand stays private.
  describe('an account reached by a private link', () => {
    const account = () => world.state.account as unknown as WarmupAccount;

    beforeEach(() => {
      (world.state.brand as Row).scope = 'BRAND';
    });

    it('claims a private brand without loosening the public lookup', async () => {
      await expect(world.service.isAccountClaimable(account())).resolves.toBe(
        true,
      );
      await world.service.claim(account());
      expect(world.emails).toEqual(['send:warmup_1']);

      await expect(world.service.requestClaim(BRAND_ID)).rejects.toMatchObject({
        status: 404,
      });
    });

    it('shares the cooldown with the public button', async () => {
      Object.assign(world.state.account as Row, {
        invitationId: 'invite_1',
        status: 'INVITED',
      });
      world.state.invitation.updatedAt = new Date();

      await world.service.claim(account());

      expect(world.emails).toEqual([]);
    });

    it('tells a visitor nothing about what still blocks the claim', async () => {
      vi.mocked(warmupReadiness).mockResolvedValue({
        blockers: ['Prepare one private LinkedIn article draft'],
        ready: false,
      } as never);

      const failure = await world.service
        .claim(account())
        .catch((error: { response: unknown }) => error.response);

      expect(failure).toMatchObject({ detail: 'Nothing to claim' });
      expect(JSON.stringify(failure)).not.toMatch(/LinkedIn|blocker/i);
      expect(world.emails).toEqual([]);
    });
  });
});
