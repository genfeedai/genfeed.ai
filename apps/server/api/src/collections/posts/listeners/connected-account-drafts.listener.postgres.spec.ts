import { randomUUID } from 'node:crypto';
import { ConnectedAccountDraftsListener } from '@api/collections/posts/listeners/connected-account-drafts.listener';
import { PostsCoreModule } from '@api/collections/posts/posts-core.module';
import type { CacheInvalidationService } from '@api/common/services/cache-invalidation.service';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { PrismaClient } from '@genfeedai/prisma';
import { createMockLogger } from '@libs/logger/logger.mock';
import { MODULE_METADATA } from '@nestjs/common/constants';
import { PrismaPg } from '@prisma/adapter-pg';

vi.unmock('@genfeedai/prisma');
vi.unmock('@prisma/adapter-pg');
const connectionString = process.env.BILLING_ACCOUNT_SCOPE_TEST_DATABASE_URL;
if (connectionString) {
  const url = new URL(connectionString);
  if (
    !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) ||
    !url.pathname.includes('test')
  )
    throw new Error('Requires disposable local test database');
}

it('is registered with the posts module, so a connect reaches it', () => {
  expect(
    Reflect.getMetadata(MODULE_METADATA.PROVIDERS, PostsCoreModule),
  ).toContain(ConnectedAccountDraftsListener);
});

describe.skipIf(!connectionString)('ConnectedAccountDraftsListener', () => {
  const db = new PrismaClient({
    adapter: new PrismaPg({ connectionString: connectionString ?? '' }),
  });
  const listener = new ConnectedAccountDraftsListener(
    db as unknown as PrismaService,
    {
      invalidateByTags: vi.fn().mockResolvedValue(undefined),
    } as unknown as CacheInvalidationService,
    createMockLogger(),
  );
  const userId = randomUUID();
  let organizationId: string;
  let brandId: string;

  const createOrganization = async () => {
    const id = randomUUID();
    await db.organization.create({ data: { id, label: id, slug: id, userId } });
    return id;
  };
  const createBrand = async (organization: string) => {
    const id = randomUUID();
    await db.brand.create({
      data: { id, label: id, organizationId: organization, slug: id, userId },
    });
    return id;
  };
  const connect = async () => {
    const { id } = await db.credential.create({
      data: {
        brandId,
        isConnected: true,
        organizationId,
        platform: 'INSTAGRAM',
        userId,
      },
    });
    return id;
  };
  const createPost = async (data: Record<string, unknown> = {}) => {
    const { id } = await db.post.create({
      data: {
        brandId,
        description: 'Draft text',
        organizationId,
        platform: 'instagram',
        userId,
        ...data,
      },
    });
    return id;
  };
  const accountOf = async (id: string) =>
    (await db.post.findUniqueOrThrow({ where: { id } })).credentialId;
  const announce = (credentialId: string) =>
    listener.handleCredentialConnected({
      brandId,
      credentialId,
      organizationId,
      platform: 'instagram',
      userId,
    });

  beforeAll(async () => {
    await db.user.create({ data: { handle: userId, id: userId } });
  });
  beforeEach(async () => {
    organizationId = await createOrganization();
    brandId = await createBrand(organizationId);
  });
  afterAll(() => db.$disconnect());

  it('gives a waiting draft the account and leaves it a draft', async () => {
    const postId = await createPost();
    const credentialId = await connect();
    await announce(credentialId);
    expect(await db.post.findUniqueOrThrow({ where: { id: postId } })).toEqual(
      expect.objectContaining({
        credentialId,
        scheduledDate: null,
        targetExecutionState: 'draft',
      }),
    );
  });

  it('leaves other channels, brands, organizations and sent posts alone', async () => {
    const otherOrganization = await createOrganization();
    const untouched = [
      await createPost({ platform: 'linkedin' }),
      await createPost({ brandId: await createBrand(organizationId) }),
      await createPost({
        brandId: await createBrand(otherOrganization),
        organizationId: otherOrganization,
      }),
      await createPost({ targetExecutionState: 'published' }),
      await createPost({ isDeleted: true }),
    ];
    await announce(await connect());
    expect(await Promise.all(untouched.map(accountOf))).toEqual(
      untouched.map(() => null),
    );
  });

  it('keeps the account a draft already has and does not choose between two', async () => {
    const first = await connect();
    const chosen = await createPost({ credentialId: first });
    const open = await createPost();
    const second = await connect();
    await announce(second);
    expect(await accountOf(chosen)).toBe(first);
    expect(await accountOf(open)).toBeNull();
  });

  it('ignores an account that belongs to another organization', async () => {
    const credentialId = await connect();
    organizationId = await createOrganization();
    brandId = await createBrand(organizationId);
    const postId = await createPost();
    await announce(credentialId);
    expect(await accountOf(postId)).toBeNull();
  });
});
