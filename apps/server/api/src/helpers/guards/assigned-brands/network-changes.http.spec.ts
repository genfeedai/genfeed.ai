/**
 * HTTP-level proof that a member limited to some brands changes nothing on the
 * network accounts of another brand (#14151). The controllers, the guard, the
 * brand-access service and the post removal are the real ones; the networks,
 * the rows and the guard that authenticates are stand-ins.
 */

import { BrandAccessService } from '@api/authorization/brand-access/brand-access.service';
import { BrandsService } from '@api/collections/brands/services/brands.service';
import { CredentialsService } from '@api/collections/credentials/services/credentials.service';
import { IngredientsService } from '@api/collections/ingredients/services/ingredients.service';
import { PostsPlatformEditController } from '@api/collections/posts/controllers/operations/posts-platform-edit.controller';
import { PostsRemovalController } from '@api/collections/posts/controllers/operations/posts-removal.controller';
import { PostPlatformDeletionService } from '@api/collections/posts/services/post-platform-deletion.service';
import { PostPlatformEditService } from '@api/collections/posts/services/post-platform-edit.service';
import { PostRemovalService } from '@api/collections/posts/services/post-removal.service';
import { PostsService } from '@api/collections/posts/services/posts.service';
import { SocialTimelineController } from '@api/collections/social-sources/controllers/social-timeline.controller';
import { AssignedBrandsGuard } from '@api/helpers/guards/assigned-brands/assigned-brands.guard';
import { RolesGuard } from '@api/helpers/guards/roles/roles.guard';
import { BrandLimitInterceptor } from '@api/helpers/interceptors/brand-limit/brand-limit.interceptor';
import { DevtoController } from '@api/services/integrations/devto/controllers/devto.controller';
import { DevtoService } from '@api/services/integrations/devto/services/devto.service';
import { FacebookLiveController } from '@api/services/integrations/facebook/controllers/facebook-live.controller';
import { FacebookLivePostService } from '@api/services/integrations/facebook/services/facebook-live-post.service';
import { WhatsappController } from '@api/services/integrations/whatsapp/controllers/whatsapp.controller';
import { WhatsappService } from '@api/services/integrations/whatsapp/services/whatsapp.service';
import { SocialTimelineService } from '@api/services/social-timeline/social-timeline.service';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { MemberRole } from '@genfeedai/contracts';
import { createMockLogger } from '@libs/logger/logger.mock';
import { LoggerService } from '@libs/logger/logger.service';
import { getBrandLimit } from '@libs/prisma/brand-limit.context';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { EncryptionUtil } from '@libs/utils/encryption/encryption.util';
import type {
  CanActivate,
  ExecutionContext,
  INestApplication,
} from '@nestjs/common';
import { APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import request from 'supertest';

const runtime = vi.hoisted(() => ({ cloud: true }));
vi.mock('@genfeedai/config', async (original) => ({
  ...(await original<typeof import('@genfeedai/config')>()),
  isCloudDeployment: () => runtime.cloud,
}));

const OWN_BRAND = 'clh1111111111111111111111';
const OTHER_BRAND = 'clh3333333333333333333333';
const OWN = { brandId: OWN_BRAND, postId: 'clp1111111111111111111111' };
const OTHER = { brandId: OTHER_BRAND, postId: 'clp3333333333333333333333' };
type Target = typeof OWN;

const membership = { brandIds: [] as string[], role: MemberRole.CREATOR };

interface PostRow {
  brandId: string;
  id: string;
  isDeleted: boolean;
  organizationId: string;
  platform: string;
}
let posts: PostRow[] = [];
/** What reached a network, and for which brand. */
let network: string[] = [];
const reach = (call: string, brandId: string) => {
  network.push(`${call} ${brandId}`);
};

class HeaderAuthGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest();
    req.user = {
      brandId: OTHER_BRAND,
      id: 'user-1',
      isSuperAdmin: req.headers['x-super-admin'] === 'true',
      organizationId: 'org-1',
      userId: 'user-1',
    };
    return true;
  }
}

function matches(value: string, filter: unknown): boolean {
  if (filter === undefined) return true;
  if (typeof filter === 'string') return value === filter;
  const { in: within, notIn } = filter as { in?: string[]; notIn?: string[] };
  return (within?.includes(value) ?? true) && !notIn?.includes(value);
}

function findPost(where: Record<string, unknown>) {
  const row = posts.find(
    (post) =>
      matches(post.id, where.id) &&
      matches(post.brandId, where.brandId) &&
      (where.isDeleted === undefined || post.isDeleted === where.isDeleted),
  );
  return row ? { ...row, ingredientLinks: [] } : null;
}

/** Every route that changes something on a network. */
const CHANGES: [
  string,
  (target: Target) => { body: object; path: string; put?: true },
][] = [
  [
    'edits a published post',
    ({ postId }) => ({
      body: { description: 'New text' },
      path: `/posts/${postId}/platform-edits`,
    }),
  ],
  [
    'deletes a published post on its network',
    ({ postId }) => ({
      body: { deleteOnPlatform: true },
      path: `/posts/${postId}/deletions`,
    }),
  ],
  [
    'ends a live video',
    ({ brandId, postId }) => ({
      body: {},
      path: `/services/facebook/credential-${brandId}/live/${postId}/end`,
    }),
  ],
  [
    'starts a live video',
    ({ brandId }) => ({
      body: { title: 'Live' },
      path: `/services/facebook/credential-${brandId}/live`,
    }),
  ],
  [
    'updates a dev.to article',
    ({ brandId }) => ({
      body: { credentialId: `credential-${brandId}`, title: 'New title' },
      path: '/services/devto/articles/42',
      put: true,
    }),
  ],
  [
    'acts on a followed post',
    ({ brandId }) => ({
      body: { action: 'like', credentialId: `credential-${brandId}` },
      path: `/social-timelines/posts/source-1/actions?brandId=${brandId}`,
    }),
  ],
  [
    'sends a WhatsApp message',
    ({ brandId }) => ({
      body: { body: 'Hello', brandId, to: '+10000000000' },
      path: '/services/whatsapp/send',
    }),
  ],
  [
    'sends a WhatsApp template',
    ({ brandId }) => ({
      body: { brandId, templateSid: 'HX1', to: '+10000000000' },
      path: '/services/whatsapp/template',
    }),
  ],
];

describe('changes on a network over HTTP', () => {
  let app: INestApplication;

  beforeAll(async () => {
    vi.spyOn(EncryptionUtil, 'decrypt').mockImplementation((value) => value);
    const prisma = asPrismaService({
      brand: { findFirst: async () => null },
      credential: { findFirst: async () => null },
      ingredient: { findFirst: async () => null },
      member: {
        findFirst: async () => ({
          brands: membership.brandIds.map((id) => ({ id })),
          role: { key: membership.role },
        }),
      },
      post: {
        findFirst: async ({ where }: { where: Record<string, unknown> }) =>
          findPost(where),
        findMany: async () => [],
      },
    });
    const whatsapp = async ({ brandId }: { brandId: string }) =>
      reach('whatsapp', brandId);
    const live = async (scope: { brandId: string; credentialId: string }) => {
      if (scope.credentialId === `credential-${scope.brandId}`)
        reach('live', scope.brandId);
      return {};
    };
    const module = await Test.createTestingModule({
      controllers: [
        DevtoController,
        FacebookLiveController,
        PostsPlatformEditController,
        PostsRemovalController,
        SocialTimelineController,
        WhatsappController,
      ],
      providers: [
        BrandAccessService,
        PostRemovalService,
        { provide: PrismaService, useValue: prisma },
        { provide: LoggerService, useValue: createMockLogger() },
        { provide: IngredientsService, useValue: {} },
        {
          provide: PostsService,
          useValue: {
            remove: async (id: string) => {
              const post = posts.find((row) => row.id === id);
              if (post) post.isDeleted = true;
              return post;
            },
          },
        },
        {
          provide: PostPlatformEditService,
          useValue: {
            editPost: async ({ postId }: { postId: string }) =>
              reach('edit', findPost({ id: postId })?.brandId ?? 'none'),
          },
        },
        {
          provide: PostPlatformDeletionService,
          useValue: {
            deleteOnPlatform: async (_: string, post: PostRow) => {
              reach('delete', post.brandId);
              return 'deleted';
            },
          },
        },
        {
          provide: FacebookLivePostService,
          useValue: { end: live, start: live },
        },
        {
          provide: SocialTimelineService,
          useValue: {
            act: async ({ brandId }: { brandId: string }) =>
              reach('act', brandId),
          },
        },
        {
          provide: CredentialsService,
          useValue: {
            // As the database client does, held to the brands of the request.
            findOne: async ({ id }: { id: string }) => {
              const brandId = id.replace('credential-', '');
              return (getBrandLimit()?.includes(brandId) ?? true)
                ? { accessToken: brandId }
                : null;
            },
          },
        },
        {
          provide: DevtoService,
          useValue: {
            updateArticle: async (token: string) => {
              reach('article', token);
              return { id: 42, url: 'https://dev.to/a/42' };
            },
          },
        },
        {
          provide: BrandsService,
          useValue: {
            findOneSelect: async ({ id }: { id: string }) => ({ id }),
          },
        },
        {
          provide: WhatsappService,
          useValue: {
            sendTemplateMessage: whatsapp,
            sendTextMessage: whatsapp,
          },
        },
        { provide: APP_GUARD, useClass: HeaderAuthGuard },
        { provide: APP_GUARD, useClass: AssignedBrandsGuard },
        { provide: APP_INTERCEPTOR, useClass: BrandLimitInterceptor },
      ],
    })
      .overrideGuard(RolesGuard)
      .useValue({ canActivate: () => true })
      .compile();
    app = module.createNestApplication();
    await app.init();
  });

  afterAll(async () => {
    vi.restoreAllMocks();
    await app.close();
  });

  beforeEach(() => {
    runtime.cloud = true;
    membership.role = MemberRole.CREATOR;
    membership.brandIds = [OWN_BRAND];
    network = [];
    posts = [OWN, OTHER].map(({ brandId, postId }) => ({
      brandId,
      id: postId,
      isDeleted: false,
      organizationId: 'org-1',
      platform: 'twitter',
    }));
  });

  describe.each(CHANGES)('%s', (_label, route) => {
    const send = (target: Target, isSuperAdmin = false) => {
      const { body, path, put } = route(target);
      const agent = request(app.getHttpServer());
      return (put ? agent.put(path) : agent.post(path))
        .set('x-super-admin', String(isSuperAdmin))
        .send(body);
    };
    const reachedBrands = () => network.map((call) => call.split(' ')[1]);

    it('for the brand a member is assigned', async () => {
      const response = await send(OWN);

      expect(response.status).toBeLessThan(300);
      expect(reachedBrands()).toEqual([OWN_BRAND]);
    });

    it('never for another brand of the organization', async () => {
      await send(OTHER);

      expect(network).toEqual([]);
      expect(posts.every((post) => !post.isDeleted)).toBe(true);
    });

    it('never for a member with no brand', async () => {
      membership.brandIds = [];

      const response = await send(OWN);

      expect(response.status).toBeGreaterThanOrEqual(403);
      expect(network).toEqual([]);
    });

    it.each([
      ['an owner', () => (membership.role = MemberRole.OWNER), false],
      ['an admin', () => (membership.role = MemberRole.ADMIN), false],
      ['a self-hosted member', () => (runtime.cloud = false), false],
      ['a platform administrator', () => undefined, true],
    ])('for every brand by %s', async (_who, become, isSuperAdmin) => {
      membership.brandIds = [];
      become();

      const response = await send(OTHER, isSuperAdmin);

      expect(response.status).toBeLessThan(300);
      expect(reachedBrands()).toEqual([OTHER_BRAND]);
    });
  });

  it('lets a member delete from Genfeed only the posts of their brands', async () => {
    const remove = (postId: string) =>
      request(app.getHttpServer()).post(`/posts/${postId}/deletions`).send({});

    await remove(OTHER.postId).expect(404);
    expect(posts.every((post) => !post.isDeleted)).toBe(true);

    await remove(OWN.postId).expect(201);
    expect(network).toEqual([]);
    expect(posts.map((post) => post.isDeleted)).toEqual([true, false]);
  });

  it.each(['twitter', 'facebook'])(
    'answers 404 for the live %s post of another brand',
    async (platform) => {
      for (const post of posts) post.platform = platform;
      for (const change of ['platform-edits', 'deletions']) {
        await request(app.getHttpServer())
          .post(`/posts/${OTHER.postId}/${change}`)
          .send({ deleteOnPlatform: true, description: 'New text' })
          .expect(404);
      }
      expect(network).toEqual([]);
      expect(posts.every((post) => !post.isDeleted)).toBe(true);
    },
  );
});
