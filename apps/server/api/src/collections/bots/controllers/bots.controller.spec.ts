import { runWithActionOrigin } from '@api/action-origin/action-origin.context';
import {
  IN_APP_CALLERS,
  OUTSIDE_CALLERS,
} from '@api/action-origin/youtube-app-only.testing';
import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { BotsController } from '@api/collections/bots/controllers/bots.controller';
import type { BotDocument } from '@api/collections/bots/schemas/bot.schema';
import { BotsService } from '@api/collections/bots/services/bots.service';
import { BotsLivestreamService } from '@api/collections/bots/services/bots-livestream.service';
import { BotsRestreamChatService } from '@api/collections/bots/services/bots-restream-chat.service';
import { createMockLogger } from '@libs/logger/logger.mock';
import { ForbiddenException } from '@nestjs/common';

describe('BotsController identity gates', () => {
  const organizationId = 'org-1';
  const userId = 'user-1';
  const controller = new BotsController(
    {} as BotsService,
    {} as BotsLivestreamService,
    {} as BotsRestreamChatService,
    createMockLogger(),
  );

  const mockUser = {
    organizationId: organizationId,
    userId: userId,
  } as unknown as User;

  describe('canUserModifyEntity', () => {
    it('allows modification when canonical user and organization ids match', () => {
      expect(
        controller.canUserModifyEntity(mockUser, {
          organizationId,
          userId,
        } as BotDocument),
      ).toBe(true);
    });

    it('does not authorize from the legacy organization or user aliases', () => {
      expect(
        controller.canUserModifyEntity(mockUser, {
          organization: organizationId,
          user: userId,
        } as unknown as BotDocument),
      ).toBe(false);
    });

    it('denies when organizationId is missing and user/brand do not match', () => {
      expect(
        controller.canUserModifyEntity(mockUser, {
          userId: 'other-user',
        } as BotDocument),
      ).toBe(false);
    });

    it('denies when caller and entity ids are both missing', () => {
      const emptyUser = {} as unknown as User;

      expect(controller.canUserModifyEntity(emptyUser, {} as BotDocument)).toBe(
        false,
      );
    });
  });

  describe('buildFindAllQuery', () => {
    it.each(OUTSIDE_CALLERS)(
      'leaves YouTube bots out of the list for %s',
      (_name, context) => {
        const query = runWithActionOrigin(context, () =>
          controller.buildFindAllQuery(mockUser, {} as never),
        );

        expect(query.where).toMatchObject({
          NOT: { platforms: { has: 'youtube' } },
          organizationId,
        });
      },
    );

    it.each(IN_APP_CALLERS)('lists YouTube bots for %s', (_name, context) => {
      const query = runWithActionOrigin(context, () =>
        controller.buildFindAllQuery(mockUser, {} as never),
      );

      expect(query.where).not.toHaveProperty('NOT');
    });

    it('scopes organization listings to organizationId', () => {
      expect(
        controller.buildFindAllQuery(mockUser, {
          scope: 'organization',
        } as never),
      ).toEqual(
        expect.objectContaining({
          where: expect.objectContaining({ organizationId }),
        }),
      );
    });

    it('lists the caller bots inside the active organization by default', () => {
      expect(controller.buildFindAllQuery(mockUser, {} as never)).toEqual(
        expect.objectContaining({
          where: expect.objectContaining({ organizationId, userId }),
        }),
      );
    });

    it('keeps a brand-only listing inside the active organization', () => {
      expect(
        controller.buildFindAllQuery(mockUser, {
          brandId: 'brand-1',
        } as never),
      ).toEqual(
        expect.objectContaining({
          where: expect.objectContaining({
            brandId: 'brand-1',
            organizationId,
          }),
        }),
      );
    });

    it('fails closed when organization scope has no organization id', () => {
      const emptyUser = {
        organizationId: '',
        userId: userId,
      } as unknown as User;

      expect(() =>
        controller.buildFindAllQuery(emptyUser, {
          scope: 'organization',
        } as never),
      ).toThrow("Bot listing is missing a resolvable 'organization' id");
    });

    it('rejects a member organization filter outside the session org', () => {
      const call = () =>
        controller.buildFindAllQuery(mockUser, {
          organizationId: 'org-other',
          scope: 'organization',
        } as never);

      expect(call).toThrow(ForbiddenException);
      try {
        call();
        expect.unreachable('expected a ForbiddenException');
      } catch (error) {
        expect((error as ForbiddenException).getResponse()).toEqual({
          detail: 'Access denied to this organization',
          title: 'Forbidden',
        });
      }
    });

    it('rejects a member user filter for a different user', () => {
      const call = () =>
        controller.buildFindAllQuery(mockUser, {
          scope: 'user',
          userId: 'user-other',
        } as never);

      expect(call).toThrow(ForbiddenException);
      try {
        call();
        expect.unreachable('expected a ForbiddenException');
      } catch (error) {
        expect((error as ForbiddenException).getResponse()).toEqual({
          detail: 'Access denied to this user',
          title: 'Forbidden',
        });
      }
    });
  });
});
