import type { AuthenticatedUser } from '@api/auth/interfaces/authenticated-user.interface';
import type { MembersService } from '@api/collections/members/services/members.service';
import { VideosTranslateController } from '@api/collections/videos/controllers/transformations/translate/videos-translate.controller';
import type { VideoTranslationService } from '@api/collections/videos/services/video-translation.service';
import { CREDITS_KEY } from '@api/helpers/decorators/credits/credits.decorator';
import { CreditsGuard } from '@api/helpers/guards/credits/credits.guard';
import { RolesGuard } from '@api/helpers/guards/roles/roles.guard';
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
import type { Request } from 'express';

const handler = VideosTranslateController.prototype.translateVideo;

function admit(role: MemberRole): Promise<boolean> {
  const membersService = {
    findOne: vi.fn().mockResolvedValue({ id: 'member-1', role: { key: role } }),
  };
  const guard = new RolesGuard(
    new Reflector(),
    membersService as unknown as MembersService,
  );
  return guard.canActivate({
    getClass: () => VideosTranslateController,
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

describe('VideosTranslateController', () => {
  it('names the started videos whose provider answer was lost', async () => {
    const controller = new VideosTranslateController({
      translateVideo: async () => ({
        unconfirmedIds: ['dubbed-fr'],
        videos: [
          { id: 'dubbed-de', language: 'de' },
          { id: 'dubbed-fr', language: 'fr' },
        ],
      }),
    } as unknown as VideoTranslationService);

    const response = await controller.translateVideo(
      { originalUrl: '/videos/video-1/translate' } as Request,
      {} as AuthenticatedUser,
      'video-1',
      { languages: ['de', 'fr'] },
    );

    expect(response.data.map(({ id }) => id)).toEqual([
      'dubbed-de',
      'dubbed-fr',
    ]);
    expect(response.meta).toEqual({ unconfirmedIds: ['dubbed-fr'] });
  });

  it('serves POST /videos/:videoId/translate', () => {
    expect(Reflect.getMetadata(PATH_METADATA, VideosTranslateController)).toBe(
      'videos',
    );
    expect(Reflect.getMetadata(PATH_METADATA, handler)).toBe(
      ':videoId/translate',
    );
    expect(Reflect.getMetadata(METHOD_METADATA, handler)).toBe(
      RequestMethod.POST,
    );
  });

  it('checks roles before credits, and leaves charging to the service', () => {
    expect(
      Reflect.getMetadata(GUARDS_METADATA, VideosTranslateController),
    ).toEqual([RolesGuard, CreditsGuard]);
    expect(Reflect.getMetadata(CREDITS_KEY, handler)).toBeUndefined();
    expect(Reflect.getMetadata(INTERCEPTORS_METADATA, handler)).toBeUndefined();
  });

  it.each([MemberRole.OWNER, MemberRole.ADMIN, MemberRole.CREATOR])(
    'lets a %s member translate a video',
    async (role) => {
      await expect(admit(role)).resolves.toBe(true);
    },
  );

  it.each([MemberRole.USER, MemberRole.ANALYTICS, MemberRole.SUPPORT])(
    'refuses a %s member',
    async (role) => {
      await expect(admit(role)).rejects.toMatchObject({ status: 403 });
    },
  );
});
