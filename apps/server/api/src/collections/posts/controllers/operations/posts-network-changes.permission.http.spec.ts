/**
 * HTTP-level proof that only a member of the organization can edit or delete a
 * published post on its network. The controllers and the roles guard are the
 * real ones; the services and the membership rows are stand-ins.
 */

import { BrandAccessService } from '@api/authorization/brand-access/brand-access.service';
import { MembersService } from '@api/collections/members/services/members.service';
import { PostsPlatformEditController } from '@api/collections/posts/controllers/operations/posts-platform-edit.controller';
import { PostsRemovalController } from '@api/collections/posts/controllers/operations/posts-removal.controller';
import { PostPlatformEditService } from '@api/collections/posts/services/post-platform-edit.service';
import { PostRemovalService } from '@api/collections/posts/services/post-removal.service';
import type {
  CanActivate,
  ExecutionContext,
  INestApplication,
} from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import request from 'supertest';

class HeaderAuthGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest();
    req.user = {
      brandId: 'brand-1',
      id: req.headers['x-user'],
      organizationId: 'clh1111111111111111111111',
      userId: req.headers['x-user'],
    };
    return true;
  }
}

describe('editing and deleting a post on its network over HTTP', () => {
  let app: INestApplication;
  const facebook = { live: true, text: 'Old text' };

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [PostsPlatformEditController, PostsRemovalController],
      providers: [
        { provide: APP_GUARD, useClass: HeaderAuthGuard },
        {
          provide: BrandAccessService,
          useValue: { distributionBrandIds: async () => undefined },
        },
        {
          provide: MembersService,
          useValue: {
            findOne: async (where: { userId?: string }) =>
              where.userId === 'member-1' ? { id: 'membership-1' } : null,
          },
        },
        {
          provide: PostPlatformEditService,
          useValue: {
            editPost: async ({ description }: { description: string }) => {
              facebook.text = description;
              return { editedOnPlatform: true };
            },
          },
        },
        {
          provide: PostRemovalService,
          useValue: {
            removePost: async () => {
              facebook.live = false;
              return { deletedOnPlatform: true };
            },
          },
        },
      ],
    }).compile();
    app = module.createNestApplication();
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => {
    facebook.live = true;
    facebook.text = 'Old text';
  });

  const edit = (userId: string) =>
    request(app.getHttpServer())
      .post('/posts/post-1/platform-edits')
      .set('x-user', userId)
      .send({ description: 'New text' });
  const remove = (userId: string) =>
    request(app.getHttpServer())
      .post('/posts/post-1/deletions')
      .set('x-user', userId)
      .send({ deleteOnPlatform: true });

  it('refuses someone who is not a member, and the live post stays as it was', async () => {
    await edit('outsider').expect(403);
    await remove('outsider').expect(403);

    expect(facebook).toEqual({ live: true, text: 'Old text' });
  });

  it('lets a member edit and delete', async () => {
    await edit('member-1').expect(201);
    expect(facebook.text).toBe('New text');

    await remove('member-1').expect(201);
    expect(facebook.live).toBe(false);
  });
});
