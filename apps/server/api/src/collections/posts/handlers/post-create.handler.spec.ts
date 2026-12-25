import { runWithActionOrigin } from '@api/action-origin/action-origin.context';
import { YoutubeAppOnlyException } from '@api/action-origin/youtube-app-only.policy';
import { OUTSIDE_CALLERS } from '@api/action-origin/youtube-app-only.testing';
import { createPost } from '@api/collections/posts/handlers/post-create.handler';
import { YoutubeMemberApprovalRequiredException } from '@api/publish-approvals/youtube-member-approval';
import {
  ActionOrigin,
  ActivityEntityModel,
  ActivityKey,
  CredentialPlatform,
  TargetExecutionState,
} from '@genfeedai/contracts';

type Row = Record<string, unknown>;
type Dependencies = Parameters<typeof createPost>[0]['dependencies'];

const matches = (row: Row, where: Row) =>
  Object.entries(where).every(([key, value]) => {
    const allowed = (value as { in?: unknown[] } | null)?.in;
    return allowed ? allowed.includes(row[key]) : row[key] === value;
  });

describe('createPost draft boundary', () => {
  const identity = {
    brandId: 'brand-1',
    organizationId: 'org-1',
    userId: 'user-1',
  } as Parameters<typeof createPost>[0]['identity'];

  let brands: Row[];
  let credentials: Row[];
  let posts: Row[];
  let activities: Row[];
  let youtubeUploads: unknown[];
  let quotaChecks: unknown[];
  let dependencies: Dependencies;

  beforeEach(() => {
    brands = [
      { id: 'brand-1', isDeleted: false, organizationId: 'org-1' },
      { id: 'brand-2', isDeleted: false, organizationId: 'org-1' },
      { id: 'brand-selected', isDeleted: false, organizationId: 'org-1' },
      { id: 'brand-foreign', isDeleted: false, organizationId: 'org-2' },
    ];
    credentials = [
      {
        brandId: 'brand-2',
        id: 'credential-2',
        isDeleted: false,
        organizationId: 'org-1',
        platform: 'TWITTER',
      },
      {
        brandId: 'brand-1',
        id: 'credential-youtube',
        isConnected: true,
        isDeleted: false,
        organizationId: 'org-1',
        platform: 'YOUTUBE',
      },
      {
        brandId: 'brand-foreign',
        id: 'foreign',
        isDeleted: false,
        organizationId: 'org-2',
        platform: 'TWITTER',
      },
    ];
    posts = [];
    activities = [];
    youtubeUploads = [];
    quotaChecks = [];

    dependencies = {
      activityRecorder: {
        record: async (activity: Row) => {
          activities.push(activity);
        },
      },
      credentialsService: {
        findOne: async (where: Row) =>
          credentials.find((row) => matches(row, where)) ?? null,
      },
      ingredientsService: { findByIds: async () => [] },
      loggerService: { error: () => {} },
      postsService: {
        create: async (data: Row) => {
          const post = { ...data, id: `post-${posts.length + 1}` };
          posts.push(post);
          return post;
        },
        handleYoutubePost: async (...args: unknown[]) => {
          youtubeUploads.push(args);
        },
        prisma: {
          post: {
            count: async ({ where }: { where: Row }) =>
              posts.filter((row) => matches(row, where)).length,
          },
          brand: {
            findFirst: async ({ where }: { where: Row }) =>
              brands.find((row) => matches(row, where)) ?? null,
          },
        },
      },
      quotaService: {
        verifyQuota: async (...args: unknown[]) => {
          quotaChecks.push(args);
        },
      },
    } as unknown as Dependencies;
  });

  const draft = {
    description: 'A draft',
    ingredients: [],
    label: '',
    platform: CredentialPlatform.TWITTER,
    targetExecutionState: TargetExecutionState.DRAFT,
  };

  it('uses the requested workspace brand over the last-used brand', async () => {
    await createPost({
      createPostDto: { ...draft, brandId: 'brand-selected' },
      dependencies,
      identity,
    });

    expect(posts).toEqual([
      expect.objectContaining({ brandId: 'brand-selected' }),
    ]);
  });

  it('refuses a requested brand from another organization', async () => {
    await expect(
      createPost({
        createPostDto: { ...draft, brandId: 'brand-foreign' },
        dependencies,
        identity,
      }),
    ).rejects.toThrow();
    expect(posts).toEqual([]);
  });

  it('saves an account-free draft in the active brand without a quota check', async () => {
    await createPost({ createPostDto: draft, dependencies, identity });

    expect(posts).toEqual([
      expect.objectContaining({
        brandId: 'brand-1',
        organizationId: 'org-1',
        platform: 'twitter',
        targetExecutionState: TargetExecutionState.DRAFT,
      }),
    ]);
    expect(quotaChecks).toEqual([]);
  });

  it('records a saved text draft as a created post, never a scheduled video', async () => {
    const post = await createPost({
      createPostDto: draft,
      dependencies,
      identity,
    });

    expect(post.id).toBe('post-1');
    expect(activities).toEqual([
      expect.objectContaining({
        entityId: 'post-1',
        entityModel: ActivityEntityModel.POST,
        key: ActivityKey.POST_CREATED,
      }),
    ]);
    expect(youtubeUploads).toEqual([]);
  });

  it('records no activity for a reply or comment saved under a parent post', async () => {
    const post = await createPost({
      createPostDto: { ...draft, parentId: 'parent-post' },
      dependencies,
      identity,
    });

    expect(post).toEqual(expect.objectContaining({ parentId: 'parent-post' }));
    expect(activities).toEqual([]);
  });

  it.each([
    TargetExecutionState.SCHEDULED,
    TargetExecutionState.PUBLISHING,
    TargetExecutionState.PUBLISHED,
  ])('rejects account-free %s', async (targetExecutionState) => {
    await expect(
      createPost({
        createPostDto: { ...draft, targetExecutionState },
        dependencies,
        identity,
      }),
    ).rejects.toThrow('Connect an account');
    expect(posts).toEqual([]);
  });

  it.each([
    ['another organization', 'foreign'],
    ['nowhere', 'missing'],
  ])('rejects a credential that lives in %s', async (_label, credentialId) => {
    await expect(
      createPost({
        createPostDto: { ...draft, brandId: 'brand-1', credentialId },
        dependencies,
        identity,
      }),
    ).rejects.toThrow();
    expect(posts).toEqual([]);
  });

  it('uses the credential owning brand when a legacy caller omits brandId', async () => {
    await createPost({
      createPostDto: { ...draft, credentialId: 'credential-2' },
      dependencies,
      identity,
    });

    expect(posts).toEqual([expect.objectContaining({ brandId: 'brand-2' })]);
  });

  it('refuses an account outside the brands of a brand-limited key', async () => {
    await expect(
      createPost({
        createPostDto: { ...draft, credentialId: 'credential-2' },
        dependencies,
        identity: { ...identity, allowedBrandIds: ['brand-1'] },
      }),
    ).rejects.toMatchObject({
      response: { detail: 'Credential not found' },
      status: 404,
    });
    expect(posts).toEqual([]);
  });

  it('accepts an account inside the brands of a brand-limited key', async () => {
    await createPost({
      createPostDto: { ...draft, credentialId: 'credential-2' },
      dependencies,
      identity: { ...identity, allowedBrandIds: ['brand-1', 'brand-2'] },
    });

    expect(posts).toEqual([expect.objectContaining({ brandId: 'brand-2' })]);
  });

  it('does not start an upload for a YouTube draft', async () => {
    await createPost({
      createPostDto: { ...draft, platform: CredentialPlatform.YOUTUBE },
      dependencies,
      identity,
    });

    expect(posts).toHaveLength(1);
    expect(youtubeUploads).toEqual([]);
  });

  it('holds an unclaimed agent to 20 drafts, deleted ones included', async () => {
    posts = Array.from({ length: 19 }, (_, index) => ({
      id: `saved-${index}`,
      isDeleted: index === 0,
      organizationId: 'org-1',
    }));
    const save = (isUnclaimedAgent: boolean) =>
      createPost({
        createPostDto: draft,
        dependencies,
        identity: { ...identity, isUnclaimedAgent },
      });
    const saveForAgent = async () => {
      const post = await save(true);
      posts[posts.length - 1] = { ...post, organizationId: 'org-1' };
    };

    await saveForAgent();
    await expect(save(true)).rejects.toMatchObject({ status: 403 });
    expect(posts).toHaveLength(20);

    await save(false);
    expect(posts).toHaveLength(21);
  });

  describe('a YouTube post that is not a draft (YouTube API policy III.I.15)', () => {
    const scheduled = {
      ...draft,
      credentialId: 'credential-youtube',
      platform: CredentialPlatform.YOUTUBE,
      scheduledDate: new Date('2026-12-10T10:00:00.000Z'),
      targetExecutionState: TargetExecutionState.SCHEDULED,
    };

    it('saves nothing and starts no upload for an agent turn no member approved', async () => {
      await expect(
        runWithActionOrigin({ origin: ActionOrigin.AGENT }, () =>
          createPost({ createPostDto: scheduled, dependencies, identity }),
        ),
      ).rejects.toBeInstanceOf(YoutubeMemberApprovalRequiredException);

      expect(posts).toEqual([]);
      expect(youtubeUploads).toEqual([]);
    });

    it.each(OUTSIDE_CALLERS)(
      'saves nothing and starts no upload for %s (YouTube stays in the Genfeed app)',
      async (_name, origin) => {
        await expect(
          runWithActionOrigin(origin, () =>
            createPost({ createPostDto: scheduled, dependencies, identity }),
          ),
        ).rejects.toBeInstanceOf(YoutubeAppOnlyException);

        expect(posts).toEqual([]);
        expect(youtubeUploads).toEqual([]);
      },
    );

    it.each(OUTSIDE_CALLERS)(
      'saves no YouTube draft for %s either',
      async (_name, origin) => {
        await expect(
          runWithActionOrigin(origin, () =>
            createPost({
              createPostDto: {
                ...draft,
                credentialId: 'credential-youtube',
                platform: CredentialPlatform.YOUTUBE,
              },
              dependencies,
              identity,
            }),
          ),
        ).rejects.toBeInstanceOf(YoutubeAppOnlyException);

        expect(posts).toEqual([]);
      },
    );

    it('starts the upload for a member who scheduled it in the app', async () => {
      await runWithActionOrigin({ origin: ActionOrigin.UI }, () =>
        createPost({ createPostDto: scheduled, dependencies, identity }),
      );

      expect(posts).toHaveLength(1);
      expect(youtubeUploads).toHaveLength(1);
    });

    it('does not queue a video upload for a scheduled YouTube image carousel', async () => {
      dependencies.ingredientsService = {
        findByIds: async () => [
          {
            brandId: 'brand-1',
            category: 'IMAGE',
            id: 'img-1',
            organizationId: 'org-1',
          },
          {
            brandId: 'brand-1',
            category: 'IMAGE',
            id: 'img-2',
            organizationId: 'org-1',
          },
        ],
      } as unknown as Dependencies['ingredientsService'];

      await runWithActionOrigin({ origin: ActionOrigin.UI }, () =>
        createPost({
          createPostDto: {
            ...scheduled,
            ingredients: ['img-1', 'img-2'],
          },
          dependencies,
          identity,
        }),
      );

      expect(posts).toHaveLength(1);
      expect(youtubeUploads).toEqual([]);
    });

    it('refuses an MCP call even when its card was approved', async () => {
      await expect(
        runWithActionOrigin(
          { origin: ActionOrigin.MCP, youtubeApprovalId: 'mcp-approval-1' },
          () =>
            createPost({ createPostDto: scheduled, dependencies, identity }),
        ),
      ).rejects.toBeInstanceOf(YoutubeAppOnlyException);

      expect(youtubeUploads).toEqual([]);
    });
  });

  it('keeps the settings the channel declares and drops the rest', async () => {
    await createPost({
      createPostDto: {
        ...draft,
        platform: CredentialPlatform.SLACK,
        targetSettings: { channelId: 'C0123456789', isAdmin: true },
      },
      dependencies,
      identity,
    });

    expect(posts).toEqual([
      expect.objectContaining({
        platform: 'slack',
        targetSettings: { channelId: 'C0123456789' },
      }),
    ]);
  });
});
