/**
 * Content routes whose body can also publish or schedule. A member without a
 * brand keeps drafting there and is refused that one change, as on the publish
 * routes. The brand-access service is the real one.
 */

import type { AuthenticatedUser } from '@api/auth/interfaces/authenticated-user.interface';
import { BrandAccessService } from '@api/authorization/brand-access/brand-access.service';
import { ArticlesController } from '@api/collections/articles/controllers/articles.controller';
import type { ArticlesService } from '@api/collections/articles/services/articles.service';
import { PostsOperationsController } from '@api/collections/posts/controllers/operations/posts-operations.controller';
import type { CreatePostDto } from '@api/collections/posts/dto/create-post.dto';
import {
  ArticleStatus,
  MemberRole,
  TargetExecutionState,
} from '@genfeedai/contracts';
import { createMockLogger } from '@libs/logger/logger.mock';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import type { Request } from 'express';

vi.mock('@genfeedai/config', async (original) => ({
  ...(await original<typeof import('@genfeedai/config')>()),
  isCloudDeployment: () => true,
}));

const REFUSED = 'No brand is assigned to you';
const membership = { brandIds: [] as string[], role: MemberRole.CREATOR };
const article = { id: 'article-1', status: 'DRAFT' };
const written: string[] = [];

const prisma = asPrismaService({
  brand: { findFirst: async () => ({ id: 'brand-1' }) },
  member: {
    findFirst: async () => ({
      brands: membership.brandIds.map((id) => ({ id })),
      role: { key: membership.role },
    }),
  },
});
const brandAccess = new BrandAccessService(prisma);
const user = {
  brandId: 'brand-1',
  id: 'user-1',
  organizationId: 'org-1',
  userId: 'user-1',
} as AuthenticatedUser;
const request = { originalUrl: '/', query: {} } as unknown as Request;
const write = (label: string) => async () => {
  written.push(label);
  return article;
};

const articles = new ArticlesController(
  {
    create: write('create'),
    findOne: async () => article,
    prisma,
    update: write('update'),
  } as unknown as ArticlesService,
  {} as never,
  createMockLogger(),
  brandAccess,
);
const posts = new PostsOperationsController(
  {} as never,
  brandAccess,
  {} as never,
  {} as never,
  createMockLogger(),
  {} as never,
  {
    // Past the rule the route reads the parent post; that is far enough here.
    findOne: async () => {
      written.push('reply');
      return null;
    },
  } as never,
  {} as never,
);

const createArticle = (status?: ArticleStatus) =>
  articles.create(request, user, { label: 'A', status } as never);
const editArticle = (status?: ArticleStatus) =>
  articles.patch(request, user, article.id, { label: 'B', status } as never);
const reply = (dto: Partial<CreatePostDto>) =>
  posts.addThreadReply(request, user, 'post-1', dto as CreatePostDto);

describe('publishing through a content route', () => {
  beforeEach(() => {
    membership.brandIds = [];
    membership.role = MemberRole.CREATOR;
    article.status = 'DRAFT';
    written.length = 0;
  });

  it('refuses a member without a brand', async () => {
    await expect(createArticle(ArticleStatus.PUBLISHED)).rejects.toThrow(
      REFUSED,
    );
    await expect(editArticle(ArticleStatus.PUBLISHED)).rejects.toThrow(REFUSED);
    await expect(
      reply({ scheduledDate: new Date('2027-01-05T10:00:00Z') }),
    ).rejects.toThrow(REFUSED);
    expect(written).toEqual([]);
  });

  it('leaves their drafting as it is', async () => {
    await createArticle();
    await editArticle();
    await editArticle(ArticleStatus.DRAFT);
    await reply({ targetExecutionState: TargetExecutionState.DRAFT }).catch(
      () => undefined,
    );
    expect(written).toEqual(['create', 'update', 'update', 'reply']);
  });

  it('counts saving a published article again as an edit', async () => {
    article.status = 'PUBLISHED';
    await editArticle(ArticleStatus.PUBLISHED);
    expect(written).toEqual(['update']);
  });

  it.each([
    ['a member with a brand', MemberRole.CREATOR, ['brand-1']],
    ['a member with brands', MemberRole.CREATOR, ['brand-1', 'brand-2']],
    ['an owner', MemberRole.OWNER, []],
    ['an admin', MemberRole.ADMIN, []],
  ])('lets %s publish', async (_who, role, brandIds) => {
    membership.role = role;
    membership.brandIds = brandIds;
    await createArticle(ArticleStatus.PUBLISHED);
    await editArticle(ArticleStatus.PUBLISHED);
    expect(written).toEqual(['create', 'update']);
  });
});
