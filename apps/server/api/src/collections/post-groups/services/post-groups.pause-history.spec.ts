import {
  createPostGroupsWorld,
  dueTarget,
  MEMBER,
  NOW,
  ORG,
  type PostGroupsWorld,
  scheduled,
} from '@api/collections/post-groups/services/post-groups.world.testing';
import { PostsService } from '@api/collections/posts/services/posts.service';
import { BrandedPublishHoldException } from '@api/services/branded-text-generation/branded-publish-hold.service';
import type { Row } from '@api/shared/testing/in-memory-tables';
import { ReleaseStatus, TargetExecutionState } from '@genfeedai/contracts';

vi.unmock('@genfeedai/prisma');

const { PAUSED, SCHEDULED } = TargetExecutionState;

/** #12143, #12453: a post never leaves the queue without a line saying why. */
describe('the history of a release with a paused post', () => {
  let world: PostGroupsWorld;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    world = createPostGroupsWorld();
    world.connect('cred-x-2');
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const twoChannels = () =>
    scheduled({
      targets: [dueTarget(), dueTarget({ credentialId: 'cred-x-2' })],
    });
  const hold = (credentialId: string) => {
    world.world.onPolicyCheck = async (post: Row) => {
      if (post.credentialId === credentialId)
        throw new BrandedPublishHoldException({
          brandId: 'brand-1',
          reason: 'policy_violation',
          violations: [{ detail: 'Names a rival.', rule: 'banned_topic' }],
        } as never);
    };
  };
  const pauses = (id: string) =>
    (world.row('postGroup', id).statusTransitions as Row[]).filter(
      ({ to }) => to === PAUSED,
    );

  it('names the held channel while the other one stays scheduled', async () => {
    hold('cred-x-2');

    await expect(
      world.service.create(ORG, MEMBER, twoChannels()),
    ).rejects.toThrow();

    const [{ id }] = world.rows('postGroup');
    const [first, second] = world.rows('post');
    expect([first, second]).toMatchObject([
      { targetExecutionState: SCHEDULED },
      { targetExecutionState: PAUSED },
    ]);
    expect(pauses(String(id))).toEqual([
      {
        actorId: MEMBER,
        at: NOW.toISOString(),
        from: SCHEDULED,
        reason: expect.stringMatching(
          /policy_violation, code brand_policy_held.*banned_topic: Names a rival\./,
        ),
        targetId: second.id,
        to: PAUSED,
      },
    ]);
    const release = await world.service.getOne(ORG, String(id));
    expect(release.status).toBe(ReleaseStatus.SCHEDULED);
    expect(release.statusTransitions).toHaveLength(2);
  });

  it('says why an edited channel was held', async () => {
    const { id } = await world.service.create(ORG, MEMBER, twoChannels());
    const [, second] = world.rows('post');
    hold('cred-x-2');

    await expect(
      world.service.updateTarget(ORG, MEMBER, id, String(second.id), {
        scheduledDate: '2026-07-10T12:00:00.000Z',
      }),
    ).rejects.toThrow();

    expect(pauses(id)).toMatchObject([
      {
        reason: expect.stringContaining('code brand_policy_held'),
        targetId: second.id,
      },
    ]);
  });

  it('says why a post was held when the calendar schedules it in a batch', async () => {
    const { id } = await world.service.create(ORG, MEMBER, twoChannels());
    const [, second] = world.rows('post');
    const posts = new PostsService(
      world.prisma,
      world.logger as never,
      {} as never,
      undefined,
      undefined,
      world.publishApprovalsService,
      undefined,
      world.postLifecycleService,
    );
    hold('cred-x-2');

    await expect(
      posts.batchSchedule(
        [
          {
            postId: String(second.id),
            scheduledDate: '2026-07-10T12:00:00.000Z',
            text: 'A new text that names a rival',
          },
        ],
        ORG,
        { credentialId: 'cred-x-2', platform: 'twitter' },
        MEMBER,
      ),
    ).rejects.toThrow();

    expect(world.row('post', String(second.id)).targetExecutionState).toBe(
      PAUSED,
    );
    expect(pauses(id)).toMatchObject([
      {
        actorId: MEMBER,
        reason: expect.stringMatching(
          /policy_violation, code brand_policy_held.*banned_topic: Names a rival\./,
        ),
        targetId: second.id,
      },
    ]);
  });

  it('writes one line for each post a member pauses', async () => {
    const { id } = await world.service.create(ORG, MEMBER, twoChannels());

    await world.service.pause(ORG, MEMBER, id);
    await world.service.pause(ORG, MEMBER, id);

    expect(pauses(id).map(({ targetId }) => targetId)).toEqual(
      world.rows('post').map((post) => post.id),
    );
  });
});
