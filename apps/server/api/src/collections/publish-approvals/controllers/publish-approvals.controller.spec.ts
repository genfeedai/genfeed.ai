import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';

vi.mock('@api/helpers/utils/response/response.util', () => ({
  serializeSingle: vi.fn((_request, _serializer, data) => data),
}));

import type { MembersService } from '@api/collections/members/services/members.service';
import { PublishApprovalsController } from '@api/collections/publish-approvals/controllers/publish-approvals.controller';
import type { PublishApprovalsService } from '@api/collections/publish-approvals/services/publish-approvals.service';
import { API_KEY_SCOPES_KEY } from '@api/helpers/guards/api-key/api-key.guard';
import { RolesGuard } from '@api/helpers/guards/roles/roles.guard';
import { ApiKeyScope, MemberRole } from '@genfeedai/contracts';
import { testId } from '@helpers/testing/test-id.helper';
import { ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';

const APPROVER_ORGANIZATION_ID = testId('org-approver');
const APPROVER_USER_ID = testId('user-approver');

function createApprovalContext(role: MemberRole) {
  const membersService = {
    findOne: vi.fn().mockResolvedValue({ id: 'member-1', role: { key: role } }),
  };
  const guard = new RolesGuard(
    new Reflector(),
    membersService as unknown as MembersService,
  );
  const context = {
    getClass: () => PublishApprovalsController,
    getHandler: () => PublishApprovalsController.prototype.create,
    switchToHttp: () => ({
      getRequest: () => ({
        body: {},
        params: {},
        user: {
          id: APPROVER_USER_ID,
          organizationId: APPROVER_ORGANIZATION_ID,
          userId: APPROVER_USER_ID,
        },
      }),
    }),
  };
  return { context, guard };
}

describe('PublishApprovalsController', () => {
  it('requires the explicit approval scope for API key callers', () => {
    expect(
      Reflect.getMetadata(
        API_KEY_SCOPES_KEY,
        PublishApprovalsController.prototype.create,
      ),
    ).toEqual([ApiKeyScope.POSTS_APPROVE]);
  });

  it.each([MemberRole.OWNER, MemberRole.ADMIN, MemberRole.CREATOR])(
    'lets a %s member approve a post',
    async (role) => {
      const { context, guard } = createApprovalContext(role);

      await expect(guard.canActivate(context as never)).resolves.toBe(true);
    },
  );

  it.each([MemberRole.USER, MemberRole.ANALYTICS, MemberRole.SUPPORT])(
    'refuses a %s member approving a post',
    async (role) => {
      const { context, guard } = createApprovalContext(role);

      await expect(guard.canActivate(context as never)).rejects.toMatchObject({
        status: 403,
      });
    },
  );

  it('stops an author approving their own post before any approval is made', async () => {
    const service = {
      assertApproverIsNotAuthor: vi
        .fn()
        .mockRejectedValue(new ForbiddenException('not the author')),
      createForPost: vi.fn(),
    };
    const controller = new PublishApprovalsController(
      service as unknown as PublishApprovalsService,
    );
    const user = {
      id: APPROVER_USER_ID,
      organizationId: APPROVER_ORGANIZATION_ID,
      userId: APPROVER_USER_ID,
    } as User;

    await expect(
      controller.create({} as Request, user, { postId: 'post-1' }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(service.createForPost).not.toHaveBeenCalled();
  });

  it('preserves organization-scoped approval creation', async () => {
    const service = {
      assertApproverIsNotAuthor: vi.fn().mockResolvedValue(undefined),
      createForPost: vi.fn().mockResolvedValue({ id: 'approval-1' }),
    };
    const controller = new PublishApprovalsController(
      service as unknown as PublishApprovalsService,
    );
    const user = {
      id: 'user-1',
      organizationId: 'org-1',
      userId: 'user-1',
    } as User;

    await controller.create({} as Request, user, { postId: 'post-1' });

    expect(service.createForPost).toHaveBeenCalledWith({
      actorUserId: 'user-1',
      body: { postId: 'post-1' },
      organizationId: 'org-1',
      provenance: { surface: 'publish-approvals-api' },
    });
  });
});
