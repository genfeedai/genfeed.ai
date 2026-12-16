import type { MembersService } from '@api/collections/members/services/members.service';
import { PostsTranslationController } from '@api/collections/posts/controllers/operations/posts-translation.controller';
import { CreditsGuard } from '@api/helpers/guards/credits/credits.guard';
import { RolesGuard } from '@api/helpers/guards/roles/roles.guard';
import { CreditsInterceptor } from '@api/helpers/interceptors/credits/credits.interceptor';
import { MemberRole } from '@genfeedai/contracts';
import { testId } from '@helpers/testing/test-id.helper';
import { RequestMethod } from '@nestjs/common';
import {
  GUARDS_METADATA,
  INTERCEPTORS_METADATA,
  METHOD_METADATA,
  PATH_METADATA,
} from '@nestjs/common/constants';
import { Reflector } from '@nestjs/core';

const handler = PostsTranslationController.prototype.translatePost;

function admit(role: MemberRole): Promise<boolean> {
  const membersService = {
    findOne: vi.fn().mockResolvedValue({ id: 'member-1', role: { key: role } }),
  };
  const guard = new RolesGuard(
    new Reflector(),
    membersService as unknown as MembersService,
  );
  return guard.canActivate({
    getClass: () => PostsTranslationController,
    getHandler: () => handler,
    switchToHttp: () => ({
      getRequest: () => ({
        body: {},
        params: {},
        user: {
          id: testId('user-translator'),
          organizationId: testId('org-translator'),
          userId: testId('user-translator'),
        },
      }),
    }),
  } as never);
}

describe('PostsTranslationController', () => {
  it('serves POST /posts/:postId/translations behind the credit guards', () => {
    expect(Reflect.getMetadata(PATH_METADATA, PostsTranslationController)).toBe(
      'posts',
    );
    expect(Reflect.getMetadata(PATH_METADATA, handler)).toBe(
      ':postId/translations',
    );
    expect(Reflect.getMetadata(METHOD_METADATA, handler)).toBe(
      RequestMethod.POST,
    );
    expect(Reflect.getMetadata(GUARDS_METADATA, handler)).toEqual([
      CreditsGuard,
    ]);
    expect(Reflect.getMetadata(INTERCEPTORS_METADATA, handler)).toEqual([
      CreditsInterceptor,
    ]);
  });

  it.each([
    MemberRole.OWNER,
    MemberRole.ADMIN,
    MemberRole.CREATOR,
    MemberRole.USER,
  ])('lets a %s member translate a post', async (role) => {
    await expect(admit(role)).resolves.toBe(true);
  });

  it.each([MemberRole.ANALYTICS, MemberRole.SUPPORT])(
    'refuses a read-only %s member',
    async (role) => {
      await expect(admit(role)).rejects.toMatchObject({ status: 403 });
    },
  );
});
