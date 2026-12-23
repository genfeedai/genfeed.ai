import {
  assertActorPublishesBrand,
  assertSenderPublishesBrand,
} from '@api/publish-approvals/publish-approval-authorization';
import { PublishApprovalsService } from '@api/publish-approvals/publish-approvals.service';
import {
  CredentialPlatform,
  MemberRole,
  PublishApprovalStatus,
} from '@genfeedai/contracts';
import { ForbiddenException } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const runtime = vi.hoisted(() => ({ cloud: true }));
vi.mock('@genfeedai/config', async (original) => ({
  ...(await original<typeof import('@genfeedai/config')>()),
  isCloudDeployment: () => runtime.cloud,
}));

const RESTRICTED_ROLES = [
  MemberRole.CREATOR,
  MemberRole.ANALYTICS,
  MemberRole.USER,
  MemberRole.SUPPORT,
];
const ASSIGNMENTS = [
  ['one brand', ['brand-1']],
  ['several brands', ['brand-1', 'brand-2']],
  ['no brand', []],
] as const;

/** A live membership read, so a role or assignment change applies at once. */
function membership(role: MemberRole, brandIds: readonly string[]) {
  const state = { brandIds: [...brandIds], isMember: true, role };
  const findFirst = vi.fn(async () =>
    state.isMember
      ? {
          brands: state.brandIds.map((id) => ({ id })),
          id: 'member-1',
          role: { key: state.role },
        }
      : null,
  );
  return { member: { findFirst }, state };
}

function publishes(
  prisma: { member: unknown },
  brandId: string,
): Promise<void> {
  return assertActorPublishesBrand(prisma as never, {
    actorUserId: 'user-1',
    brandId,
    organizationId: 'org-1',
  });
}

beforeEach(() => {
  runtime.cloud = true;
});

describe.each(RESTRICTED_ROLES)('publishing as a %s', (role) => {
  it.each(ASSIGNMENTS)(
    'hosted: publishes only to the assigned brands with %s',
    async (_label, brandIds) => {
      const prisma = membership(role, brandIds);
      for (const brandId of ['brand-1', 'brand-2', 'brand-3']) {
        if ((brandIds as readonly string[]).includes(brandId)) {
          await expect(publishes(prisma, brandId)).resolves.toBeUndefined();
        } else {
          await expect(publishes(prisma, brandId)).rejects.toThrow(
            ForbiddenException,
          );
        }
      }
    },
  );

  it.each(ASSIGNMENTS)(
    'self-hosted: ignores assignments with %s',
    async (_label, brandIds) => {
      runtime.cloud = false;
      const prisma = membership(role, brandIds);
      for (const brandId of ['brand-1', 'brand-3']) {
        await expect(publishes(prisma, brandId)).resolves.toBeUndefined();
      }
      expect(prisma.member.findFirst).not.toHaveBeenCalled();
    },
  );
});

describe('a send that needs no publish approval', () => {
  const send = (
    prisma: { member: unknown },
    actorUserId: string | null,
    brandId: string | null = 'brand-1',
  ) =>
    assertSenderPublishesBrand(prisma as never, {
      actorUserId,
      brandId,
      organizationId: 'org-1',
    });

  it('goes out for a member assigned the brand', async () => {
    const prisma = membership(MemberRole.CREATOR, ['brand-1']);

    await expect(send(prisma, 'user-1')).resolves.toBeUndefined();
  });

  it.each([
    ['another brand', 'user-1', 'brand-2'],
    ['no brand on the account', 'user-1', null],
    ['nobody to send for', null, 'brand-1'],
  ])('is refused with %s', async (_label, actorUserId, brandId) => {
    const prisma = membership(MemberRole.CREATOR, ['brand-1']);

    await expect(send(prisma, actorUserId, brandId)).rejects.toThrow(
      ForbiddenException,
    );
  });

  it('is refused for someone who is no longer a member', async () => {
    const prisma = membership(MemberRole.CREATOR, ['brand-1']);
    prisma.state.isMember = false;

    await expect(send(prisma, 'user-1')).rejects.toThrow(ForbiddenException);
  });

  it('is refused when membership cannot be read', async () => {
    await expect(
      assertSenderPublishesBrand(undefined, {
        actorUserId: 'user-1',
        brandId: 'brand-1',
        organizationId: 'org-1',
      }),
    ).rejects.toThrow(ForbiddenException);
  });

  it('is not limited on self-hosted', async () => {
    runtime.cloud = false;
    const prisma = membership(MemberRole.CREATOR, []);

    await expect(send(prisma, null)).resolves.toBeUndefined();
  });
});

describe('publishing as an owner or admin', () => {
  it.each([MemberRole.OWNER, MemberRole.ADMIN])(
    '%s publishes to every brand without an assignment',
    async (role) => {
      await expect(
        publishes(membership(role, []), 'brand-3'),
      ).resolves.toBeUndefined();
    },
  );

  it('applies a lower role from the next publish on', async () => {
    const prisma = membership(MemberRole.ADMIN, ['brand-1']);
    await expect(publishes(prisma, 'brand-3')).resolves.toBeUndefined();

    prisma.state.role = MemberRole.CREATOR;

    await expect(publishes(prisma, 'brand-3')).rejects.toThrow(
      ForbiddenException,
    );
    await expect(publishes(prisma, 'brand-1')).resolves.toBeUndefined();
  });
});

function approvalRow() {
  return {
    actorUserId: 'user-1',
    artifactVersionPinId: 'pin-1',
    brandId: 'brand-1',
    contextVersion: 4,
    createdAt: new Date(),
    destinations: [
      {
        credentialId: 'credential-1',
        platform: CredentialPlatform.TWITTER,
      },
    ],
    id: 'approval-1',
    operationId: 'operation-1',
    organizationId: 'org-1',
    postId: 'post-1',
    provenance: {},
    scheduleIntent: { kind: 'immediate' },
    status: PublishApprovalStatus.QUEUED,
    statusTransitions: [],
    updatedAt: new Date(),
  };
}

function service(role: MemberRole, brandIds: string[]) {
  const post = {
    agentContextVersion: 4,
    brandId: 'brand-1',
    credentialId: 'credential-1',
    id: 'post-1',
    ingredients: [],
    isDeleted: false,
    organizationId: 'org-1',
    platform: CredentialPlatform.TWITTER,
    publishApprovalId: 'approval-1',
    status: 'scheduled',
    targetExecutionState: 'scheduled',
    timezone: 'UTC',
  };
  const approval = approvalRow();
  const publishApproval = {
    create: vi.fn(),
    findFirst: vi.fn().mockResolvedValue(approval),
    findMany: vi.fn().mockResolvedValue([approval]),
    update: vi.fn().mockResolvedValue(approval),
    updateMany: vi.fn().mockResolvedValue({ count: 0 }),
  };
  const prisma = {
    $transaction: vi.fn(async (callback: (tx: unknown) => unknown) =>
      callback({
        post: { updateMany: vi.fn().mockResolvedValue({ count: 1 }) },
        publishApproval,
      }),
    ),
    member: membership(role, brandIds).member,
    organization: {
      findFirst: vi.fn().mockResolvedValue({ userId: 'owner-1' }),
    },
    post: { findFirst: vi.fn().mockResolvedValue(post) },
    publishApproval,
  };
  return {
    publishApproval,
    service: new PublishApprovalsService(prisma as never, {} as never),
  };
}

describe('the publish approval every delivery goes through', () => {
  it('refuses to approve a publish for an unassigned brand', async () => {
    const harness = service(MemberRole.CREATOR, ['brand-2']);

    await expect(
      harness.service.createForCurrentPost({
        actorUserId: 'user-1',
        mode: 'immediate',
        organizationId: 'org-1',
        postId: 'post-1',
        provenance: { surface: 'posts-service' },
      }),
    ).rejects.toThrow('Brand access denied');

    expect(harness.publishApproval.create).not.toHaveBeenCalled();
  });

  it('invalidates a saved approval when its approver lost the brand', async () => {
    const harness = service(MemberRole.CREATOR, []);

    await expect(
      harness.service.claimForExecution({
        approvalId: 'approval-1',
        operationId: 'operation-1',
        organizationId: 'org-1',
        postId: 'post-1',
        versionPinId: 'pin-1',
      }),
    ).rejects.toThrow('Brand access denied');

    expect(harness.publishApproval.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: PublishApprovalStatus.INVALIDATED,
        }),
      }),
    );
    expect(harness.publishApproval.updateMany).not.toHaveBeenCalled();
  });
});
