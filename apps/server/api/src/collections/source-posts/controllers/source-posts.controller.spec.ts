import type { MembersService } from '@api/collections/members/services/members.service';
import { SourcePostsController } from '@api/collections/source-posts/controllers/source-posts.controller';
import { RolesGuard } from '@api/helpers/guards/roles/roles.guard';
import { MemberRole } from '@genfeedai/contracts';
import { testId } from '@helpers/testing/test-id.helper';
import type { ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const ORGANIZATION_ID = testId('org-a');

/**
 * Saving a synced post writes a post and Library media, so the route states its roles
 * and the real guard enforces them: read-only members are refused.
 */
describe('saving a synced post: who may call it', () => {
  const members = { findOne: vi.fn() };
  let guard: RolesGuard;

  const context = (): ExecutionContext =>
    ({
      getClass: vi.fn(),
      getHandler: () => SourcePostsController.prototype.saveAsPost,
      switchToHttp: () => ({
        getRequest: () => ({
          body: {},
          params: {},
          user: { organizationId: ORGANIZATION_ID, userId: testId('user-a') },
        }),
      }),
    }) as unknown as ExecutionContext;

  const as = (role: MemberRole | null) =>
    members.findOne.mockResolvedValue(
      role === null ? null : { id: 'member-a', role: { key: role } },
    );

  beforeEach(() => {
    members.findOne.mockReset();
    guard = new RolesGuard(
      new Reflector(),
      members as unknown as MembersService,
    );
  });

  it.each([
    MemberRole.OWNER,
    MemberRole.ADMIN,
    MemberRole.CREATOR,
    MemberRole.USER,
  ])('lets an organization %s save', async (role) => {
    as(role);
    await expect(guard.canActivate(context())).resolves.toBe(true);
  });

  it.each([MemberRole.ANALYTICS, MemberRole.SUPPORT])(
    'refuses a read-only %s with 403',
    async (role) => {
      as(role);
      await expect(guard.canActivate(context())).rejects.toMatchObject({
        status: 403,
      });
    },
  );

  it('refuses someone who is not a member of the organization', async () => {
    as(null);
    await expect(guard.canActivate(context())).rejects.toMatchObject({
      status: 403,
    });
  });
});
