import {
  createPostGroupsWorld,
  DUE,
  draft,
  MEMBER,
  NOW,
  ORG,
  type PostGroupsWorld,
  target,
} from '@api/collections/post-groups/services/post-groups.world.testing';
import { CredentialPlatform, TargetExecutionState } from '@genfeedai/contracts';

vi.unmock('@genfeedai/prisma');

const { DRAFT, SCHEDULED } = TargetExecutionState;
/** Threads takes 500 characters. */
const TOO_LONG = 'a'.repeat(501);

describe('PostGroupsService sending a draft post', () => {
  let world: PostGroupsWorld;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    world = createPostGroupsWorld();
    world.connect('cred-threads', { platform: CredentialPlatform.THREADS });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  describe.each([
    [
      'scheduled for later',
      (id: string, postId: string) =>
        world.service.scheduleTarget(ORG, MEMBER, id, postId, DUE),
    ],
    [
      'published now',
      (id: string, postId: string) =>
        world.service.publishTargetNow(ORG, MEMBER, id, postId),
    ],
    [
      'published now with its release',
      (id: string) => world.service.publishNow(ORG, MEMBER, id),
    ],
  ])('%s', (_name, send) => {
    const createThreadsDraft = async (baseContent: string, caption: string) => {
      const { id } = await world.service.create(
        ORG,
        MEMBER,
        draft({
          baseContent,
          targets: [
            target({
              caption,
              credentialId: 'cred-threads',
              platform: CredentialPlatform.THREADS,
            }),
          ],
        }),
      );
      return { id, post: world.rows('post')[0] };
    };

    it('accepts a caption that fits its channel when the shared text does not', async () => {
      const { id, post } = await createThreadsDraft(TOO_LONG, 'Short note');

      await send(id, String(post.id));

      expect(post).toMatchObject({
        description: 'Short note',
        targetExecutionState: SCHEDULED,
      });
    });

    it('refuses a caption that is too long for its channel when the shared text fits', async () => {
      const { id, post } = await createThreadsDraft('Short note', TOO_LONG);

      await expect(send(id, String(post.id))).rejects.toMatchObject({
        response: {
          detail: expect.stringContaining('500 characters or fewer'),
          title: 'Invalid channel target',
        },
      });
      expect(post.targetExecutionState).toBe(DRAFT);
      expect(world.jobs).toEqual([]);
    });
  });
});
