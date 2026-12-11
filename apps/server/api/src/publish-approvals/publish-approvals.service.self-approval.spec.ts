import type { AgentArtifactReferenceService } from '@api/agent-artifacts/agent-artifact-reference.service';
import { PublishApprovalsService } from '@api/publish-approvals/publish-approvals.service';
import { PublishApprovalPolicyId } from '@genfeedai/contracts';
import { ForbiddenException } from '@nestjs/common';

const ORGANIZATION_ID = 'org-1';
const AUTHOR_ID = 'user-author';
const OTHER_ID = 'user-other';

interface MemberRow {
  isActive: boolean;
  roleKey: string;
  userId: string;
}

type WhereClause = {
  id?: string;
  isActive?: boolean;
  isDeleted?: boolean;
  organizationId?: string;
  role?: { key: { in: string[] } };
  userId?: string | { not: string };
};

/** Answers the two lookups the check makes from in-memory rows. */
function buildService(input: { members: MemberRow[]; postAuthorId: string }) {
  const prisma = {
    member: {
      findFirst: async ({ where }: { where: WhereClause }) => {
        const match = input.members.find(
          (member) =>
            member.isActive === where.isActive &&
            where.role?.key.in.includes(member.roleKey) &&
            typeof where.userId === 'object' &&
            member.userId !== where.userId.not,
        );
        return match ? { id: `member-${match.userId}` } : null;
      },
    },
    post: {
      findFirst: async ({ where }: { where: WhereClause }) =>
        where.id === 'post-1' && where.organizationId === ORGANIZATION_ID
          ? { userId: input.postAuthorId }
          : null,
    },
  };
  return new PublishApprovalsService(
    prisma as never,
    {} as AgentArtifactReferenceService,
  );
}

const body = {
  contextVersion: 1,
  policy: { id: PublishApprovalPolicyId.VERSION_BOUND_V1, version: 1 },
  postId: 'post-1',
  scheduleIntent: { kind: 'immediate' },
};

function assertAs(service: PublishApprovalsService, actorUserId: string) {
  return service.assertApproverIsNotAuthor({
    actorUserId,
    body,
    organizationId: ORGANIZATION_ID,
  });
}

describe('PublishApprovalsService.assertApproverIsNotAuthor', () => {
  it('refuses the author approving their own post when another approver exists', async () => {
    const service = buildService({
      members: [
        { isActive: true, roleKey: 'admin', userId: AUTHOR_ID },
        { isActive: true, roleKey: 'creator', userId: OTHER_ID },
      ],
      postAuthorId: AUTHOR_ID,
    });

    await expect(assertAs(service, AUTHOR_ID)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });

  it('lets the author approve when they are the only owner, admin or creator', async () => {
    const service = buildService({
      members: [
        { isActive: true, roleKey: 'owner', userId: AUTHOR_ID },
        { isActive: true, roleKey: 'user', userId: OTHER_ID },
        { isActive: true, roleKey: 'analytics', userId: 'user-analyst' },
      ],
      postAuthorId: AUTHOR_ID,
    });

    await expect(assertAs(service, AUTHOR_ID)).resolves.toBeUndefined();
  });

  it('ignores an approver who is no longer active', async () => {
    const service = buildService({
      members: [
        { isActive: true, roleKey: 'admin', userId: AUTHOR_ID },
        { isActive: false, roleKey: 'admin', userId: OTHER_ID },
      ],
      postAuthorId: AUTHOR_ID,
    });

    await expect(assertAs(service, AUTHOR_ID)).resolves.toBeUndefined();
  });

  it('lets someone other than the author approve the post', async () => {
    const service = buildService({
      members: [
        { isActive: true, roleKey: 'admin', userId: AUTHOR_ID },
        { isActive: true, roleKey: 'creator', userId: OTHER_ID },
      ],
      postAuthorId: AUTHOR_ID,
    });

    await expect(assertAs(service, OTHER_ID)).resolves.toBeUndefined();
  });

  it('leaves a missing post to the approval itself to report', async () => {
    const service = buildService({
      members: [{ isActive: true, roleKey: 'admin', userId: OTHER_ID }],
      postAuthorId: AUTHOR_ID,
    });

    await expect(
      service.assertApproverIsNotAuthor({
        actorUserId: AUTHOR_ID,
        body: { ...body, postId: 'post-missing' },
        organizationId: ORGANIZATION_ID,
      }),
    ).resolves.toBeUndefined();
  });
});
