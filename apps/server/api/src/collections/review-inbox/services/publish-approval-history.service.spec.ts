import { PublishApprovalHistoryService } from '@api/collections/review-inbox/services/publish-approval-history.service';
import {
  ActionOrigin,
  CredentialPlatform,
  PublishApprovalMethod,
  PublishApprovalPolicyId,
  PublishApprovalStatus,
} from '@genfeedai/contracts';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { describe, expect, it, vi } from 'vitest';

const ACCESS = {
  brandIds: undefined,
  canApprovePosts: true,
  canResolveMcpApprovals: true,
  canResolveWorkflowGates: true,
};

function row(overrides: Record<string, unknown> = {}) {
  return {
    actorUser: {
      email: 'ada@example.com',
      firstName: 'Ada',
      lastName: 'Lovelace',
    },
    actorUserId: 'user-1',
    artifactVersionPinId: 'pin-1',
    brand: { label: 'Acme' },
    brandId: 'brand-1',
    contextVersion: 1,
    createdAt: new Date('2026-12-15T10:00:00.000Z'),
    destinations: [
      { credentialId: 'cred-1', platform: CredentialPlatform.LINKEDIN },
      { credentialId: 'cred-2', platform: CredentialPlatform.LINKEDIN },
    ],
    executedAt: null,
    id: 'approval-1',
    invalidatedAt: null,
    invalidationReason: null,
    organizationId: 'org-1',
    operationId: 'operation-1',
    policy: { id: PublishApprovalPolicyId.VERSION_BOUND_V1, version: 1 },
    post: { description: 'A long caption', label: 'Launch post' },
    postId: 'post-1',
    provenance: { isConfirmedInConversation: true, origin: ActionOrigin.MCP },
    scheduleIntent: { kind: 'immediate' },
    scopeDigest: 'digest-1',
    status: PublishApprovalStatus.PUBLISHED,
    statusTransitions: [],
    updatedAt: new Date('2026-12-15T10:00:00.000Z'),
    ...overrides,
  };
}

function setup(rows: ReturnType<typeof row>[] = []) {
  const findMany = vi.fn().mockResolvedValue(rows);
  const service = new PublishApprovalHistoryService(
    asPrismaService({ publishApproval: { findMany } }),
  );
  return { findMany, service };
}

describe('PublishApprovalHistoryService', () => {
  it('says an agent reported the yes rather than that the member gave it', async () => {
    const { service } = setup([row()]);

    expect(
      await service.listRecent(
        { brandId: 'brand-1', organizationId: 'org-1' },
        ACCESS,
      ),
    ).toEqual([
      {
        actorLabel: 'Ada Lovelace',
        approvedAt: '2026-12-15T10:00:00.000Z',
        brandId: 'brand-1',
        brandLabel: 'Acme',
        id: 'approval-1',
        method: PublishApprovalMethod.AGENT_REPORTED,
        platforms: [CredentialPlatform.LINKEDIN],
        postId: 'post-1',
        postLabel: 'Launch post',
        scheduledAt: null,
        status: PublishApprovalStatus.PUBLISHED,
      },
    ]);
  });

  it('falls back to the caption and the email, and carries the schedule', async () => {
    const { service } = setup([
      row({
        actorUser: {
          email: 'ada@example.com',
          firstName: null,
          lastName: null,
        },
        post: { description: 'A long caption', label: null },
        provenance: { origin: ActionOrigin.UI },
        scheduleIntent: {
          kind: 'scheduled',
          scheduledAt: '2026-12-20T09:00:00.000Z',
          timezone: 'UTC',
        },
      }),
    ]);

    const [item] = await service.listRecent(
      { organizationId: 'org-1' },
      ACCESS,
    );

    expect(item).toMatchObject({
      actorLabel: 'ada@example.com',
      method: PublishApprovalMethod.APP,
      postLabel: 'A long caption',
      scheduledAt: '2026-12-20T09:00:00.000Z',
    });
  });

  it.each([
    ['the selected brand', 'brand-1', undefined, { in: ['brand-1'] }],
    [
      'the brands a member may see',
      undefined,
      ['brand-2'],
      { in: ['brand-2'] },
    ],
    [
      'nothing for a brand they may not see',
      'brand-1',
      ['brand-2'],
      { in: [] },
    ],
    ['every brand for an unrestricted member', undefined, undefined, undefined],
  ])('reads %s', async (_label, brandId, brandIds, expected) => {
    const { findMany, service } = setup();

    await service.listRecent(
      { brandId, organizationId: 'org-1' },
      { ...ACCESS, brandIds },
    );

    const { where } = findMany.mock.calls[0][0];
    // Approvals carry no `isDeleted` of their own, so only the post's counts.
    expect(where).toEqual({
      ...(expected ? { brandId: expected } : {}),
      organizationId: 'org-1',
      post: { is: { isDeleted: false, organizationId: 'org-1' } },
    });
  });
});
