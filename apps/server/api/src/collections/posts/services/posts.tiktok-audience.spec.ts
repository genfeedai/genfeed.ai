import {
  BRAND,
  createTurboRunWorld,
  LATER,
  MEMBER,
  ORG,
  OTHER_ORG,
  type TurboRunWorld,
} from '@api/services/turbo-run/turbo-run.world.testing';
import {
  CredentialPlatform,
  PostCategory,
  TargetExecutionState,
  TargetValidationState,
} from '@genfeedai/contracts';
import { runWithTenantContext } from '@libs/prisma/tenant-context';

vi.unmock('@genfeedai/prisma');

const { DRAFT, FAILED, SCHEDULED } = TargetExecutionState;
const ACCOUNT = 'cred-tiktok';
const REFUSAL = 'TikTok does not allow "Everyone" for this account.';

describe('booking a TikTok post outside a release', () => {
  let world: TurboRunWorld;
  const post = () => world.row('post', 'post-1');
  const settings = (privacyLevel: string) => ({
    musicUsageAccepted: true,
    privacyLevel,
  });

  beforeEach(() => {
    world = createTurboRunWorld();
    world.seed('credential', {
      brandId: BRAND,
      id: ACCOUNT,
      isConnected: true,
      organizationId: ORG,
      platform: 'TIKTOK',
    });
    world.seedPost('post-1', {
      category: PostCategory.VIDEO,
      credentialId: ACCOUNT,
      platform: CredentialPlatform.TIKTOK,
      scheduledDate: new Date(LATER),
      targetSettings: settings('public'),
    });
    world.row('ingredient', 'image-post-1').category = 'VIDEO';
    world.tiktok.allow(ACCOUNT, 'SELF_ONLY');
  });

  const book = () =>
    world.posts.patch(
      'post-1',
      { scheduledDate: new Date(LATER), targetExecutionState: SCHEDULED },
      [],
      undefined,
      MEMBER,
    );
  const create = (privacyLevel: string) =>
    world.posts.create(
      {
        brandId: BRAND,
        category: PostCategory.VIDEO,
        credentialId: ACCOUNT,
        description: 'A video',
        ingredients: ['image-post-1'],
        label: 'A video',
        organizationId: ORG,
        platform: CredentialPlatform.TIKTOK,
        scheduledDate: new Date(LATER),
        targetExecutionState: SCHEDULED,
        targetSettings: settings(privacyLevel),
        timezone: 'UTC',
        userId: MEMBER,
      },
      [],
    );
  const refusal = {
    response: { detail: expect.stringContaining(REFUSAL) },
  };

  it('refuses to schedule a draft with a level the account may not use', async () => {
    await expect(book()).rejects.toMatchObject(refusal);

    expect(post().targetExecutionState).toBe(DRAFT);
  });

  it('refuses to create a scheduled post with that level', async () => {
    await expect(create('public')).rejects.toMatchObject(refusal);

    expect(world.rows('post')).toHaveLength(1);
  });

  it('refuses that level on a post that is already scheduled', async () => {
    post().targetSettings = settings('private');
    await book();

    await expect(
      world.posts.patch('post-1', { targetSettings: settings('public') }, []),
    ).rejects.toMatchObject(refusal);

    expect(post().targetSettings).toEqual(settings('private'));
  });

  it('stores an allowed level as valid and an unchecked one as a warning', async () => {
    await create('private');
    world.tiktok.moduleRef.get = () => {
      throw new Error('TikTok is unreachable');
    };
    Object.assign(world.row('credential', ACCOUNT), { warmupSignals: {} });
    await book();

    expect(world.rows('post')).toMatchObject([
      {
        targetExecutionState: SCHEDULED,
        targetValidationState: TargetValidationState.WARNING,
      },
      {
        targetExecutionState: SCHEDULED,
        targetValidationState: TargetValidationState.VALID,
      },
    ]);
  });

  it('saves a draft with any level without asking TikTok', async () => {
    await world.posts.patch(
      'post-1',
      { targetSettings: settings('friends') },
      [],
    );

    expect(post().targetSettings).toEqual(settings('friends'));
    expect(world.tiktok.asked).toEqual([]);
  });

  it('does not ask TikTok again for a caption edit of a scheduled post', async () => {
    post().targetSettings = settings('private');
    await book();
    const asked = world.tiktok.asked.length;

    await world.posts.patch('post-1', { description: 'New words' }, []);

    expect(world.tiktok.asked).toHaveLength(asked);
    expect(post().targetValidationState).toBe(TargetValidationState.VALID);
  });

  it.each([
    [
      'a draft edit scoped to the caller',
      (change: Parameters<TurboRunWorld['posts']['patch']>[1]) =>
        world.posts.patch('post-1', change, [], {
          brandId: BRAND,
          organizationId: OTHER_ORG,
          userId: MEMBER,
        }),
    ],
    [
      "a request inside the caller's organization",
      (change: Parameters<TurboRunWorld['posts']['patch']>[1]) =>
        runWithTenantContext({ organizationId: OTHER_ORG }, () =>
          world.posts.patch('post-1', change, []),
        ),
    ],
  ])(
    "does not ask TikTok about another organization's post for %s",
    async (_name, edit) => {
      post().targetSettings = settings('private');
      await book();
      const asked = world.tiktok.asked.length;

      await expect(
        edit({ platform: CredentialPlatform.TIKTOK }),
      ).rejects.toThrow();

      expect(world.tiktok.asked).toHaveLength(asked);
    },
  );

  it('fails an approved review post with the reason instead of scheduling it', async () => {
    world.seedRun('run-1', [
      world.item('item-1', { postId: 'post-1', scheduledDate: LATER }),
    ]);

    await world.runs.approveItems('run-1', ['item-1'], ORG, MEMBER);

    expect(post()).toMatchObject({
      targetError: { message: expect.stringContaining(REFUSAL) },
      targetExecutionState: FAILED,
    });
  });
});
