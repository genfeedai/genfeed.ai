import {
  createPostGroupsWorld,
  DUE,
  draft,
  MEMBER,
  NOW,
  ORG,
  type PostGroupsWorld,
  scheduled,
  target,
} from '@api/collections/post-groups/services/post-groups.world.testing';
import type { Row } from '@api/shared/testing/in-memory-tables';
import {
  CredentialPlatform,
  IngredientCategory,
  TargetExecutionState,
  TargetValidationState,
} from '@genfeedai/contracts';

vi.unmock('@genfeedai/prisma');

const { DRAFT, FAILED, PAUSED, SCHEDULED } = TargetExecutionState;
const LATER = '2026-07-20T09:00:00.000Z';
const REFUSAL =
  'TikTok does not allow "Everyone" for this account. It allows: Only me. Choose one of these and try again.';
const UNCHECKED = /could not check with TikTok .* "Everyone"/;

describe('booking a TikTok post with a privacy status', () => {
  let world: PostGroupsWorld;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    world = createPostGroupsWorld();
    world.connect('cred-tiktok', { platform: CredentialPlatform.TIKTOK });
    world.seed('ingredient', {
      category: IngredientCategory.VIDEO,
      id: 'video-1',
      organizationId: ORG,
    });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const tiktok = (privacyLevel?: string, credentialId = 'cred-tiktok') =>
    target({
      credentialId,
      platform: CredentialPlatform.TIKTOK,
      settings: {
        musicUsageAccepted: true,
        ...(privacyLevel && { privacyLevel }),
      },
    });
  const body = (...targets: Row[]) => ({
    media: [{ assetId: 'video-1', kind: 'video' }],
    targets,
  });
  const createDraft = async (privacyLevel = 'public') => {
    const { id } = await world.service.create(
      ORG,
      MEMBER,
      draft(body(tiktok(privacyLevel))),
    );
    return { id, post: world.rows('post')[0] };
  };
  /** The two ways a person books: a new release, and a saved draft. */
  const book = (...targets: Row[]) =>
    world.service.create(
      ORG,
      MEMBER,
      scheduled(
        body(...targets.map((entry) => ({ ...entry, scheduledDate: DUE }))),
      ),
    );
  const schedule = ({ id, post }: { id: string; post: Row }, at = DUE) =>
    world.service.scheduleTarget(ORG, MEMBER, id, String(post.id), at);
  /** A post booked while TikTok still allowed everyone. */
  const createBooked = async () => {
    world.tiktok.allow('cred-tiktok', 'PUBLIC_TO_EVERYONE', 'SELF_ONLY');
    const { id } = await book(tiktok('public'));
    vi.setSystemTime(new Date(NOW.getTime() + 60 * 60 * 1000));
    world.tiktok.allow('cred-tiktok', 'SELF_ONLY');
    return { id, post: world.rows('post')[0] };
  };
  const refusal = { response: { detail: expect.stringContaining(REFUSAL) } };

  describe('a level the account may not use', () => {
    beforeEach(() => {
      world.tiktok.allow('cred-tiktok', 'SELF_ONLY');
    });

    it('is refused when a release is created on a slot', async () => {
      await expect(book(tiktok('public'))).rejects.toMatchObject(refusal);
      expect(world.rows('post')).toEqual([]);
    });

    it.each([
      [
        'scheduled',
        ({ id, post }: { id: string; post: Row }) => schedule({ id, post }),
      ],
      [
        'published now on its channel',
        ({ id, post }: { id: string; post: Row }) =>
          world.service.publishTargetNow(ORG, MEMBER, id, String(post.id)),
      ],
      [
        'published now with its release',
        ({ id }: { id: string }) => world.service.publishNow(ORG, MEMBER, id),
      ],
      [
        'moved to scheduled by an edit of the release',
        ({ id }: { id: string }) =>
          world.service.update(ORG, MEMBER, id, {
            scheduledDate: DUE,
            status: 'scheduled',
          }),
      ],
      [
        'moved to scheduled by an edit of the channel',
        ({ id, post }: { id: string; post: Row }) =>
          world.service.updateTarget(ORG, MEMBER, id, String(post.id), {
            executionState: SCHEDULED,
            scheduledDate: DUE,
          }),
      ],
    ])('is refused when a draft is %s', async (_name, send) => {
      const created = await createDraft();

      await expect(send(created)).rejects.toMatchObject(refusal);

      expect(created.post).toMatchObject({
        targetExecutionState: DRAFT,
        targetSettings: { privacyLevel: 'public' },
      });
      expect(world.jobs).toEqual([]);
    });

    it('is named before a person is asked to confirm the release of an agent', async () => {
      const check = (privacyLevel: string) =>
        world.batch.validateRelease(
          ORG,
          scheduled(body({ ...tiktok(privacyLevel), scheduledDate: DUE })),
        );

      expect(await check('public')).toContain(REFUSAL);
      expect(await check('private')).toBeNull();
    });

    it('can still be saved on a draft without asking TikTok', async () => {
      const { post } = await createDraft();

      expect(post.targetSettings).toMatchObject({ privacyLevel: 'public' });
      expect(world.tiktok.asked).toEqual([]);
    });

    it('does not stop a video sent to the TikTok app, which takes no level', async () => {
      const { id, post } = await createDraft();

      await world.service.publishTargetViaTikTokApp(
        ORG,
        MEMBER,
        id,
        String(post.id),
      );

      expect(world.jobs).toMatchObject([
        { postId: post.id, source: 'tiktok_app' },
      ]);
    });

    it.each([
      [
        'its release',
        ({ id }: { id: string }) =>
          world.service.update(ORG, MEMBER, id, { scheduledDate: LATER }),
      ],
      [
        'its channel',
        ({ id, post }: { id: string; post: Row }) =>
          world.service.updateTarget(ORG, MEMBER, id, String(post.id), {
            scheduledDate: LATER,
          }),
      ],
      [
        'its slot',
        (created: { id: string; post: Row }) => schedule(created, LATER),
      ],
    ])('is refused when a new date is set on %s', async (_name, move) => {
      const booked = await createBooked();
      const before = booked.post.scheduledDate;

      await expect(move(booked)).rejects.toMatchObject(refusal);

      expect(booked.post).toMatchObject({
        scheduledDate: before,
        targetExecutionState: SCHEDULED,
      });
    });

    it('stays paused with the reason when the release is resumed', async () => {
      const { id, post } = await createBooked();
      await world.service.pause(ORG, MEMBER, id);

      await world.service.resume(ORG, MEMBER, id);

      expect(post).toMatchObject({
        targetError: { message: expect.stringContaining(REFUSAL) },
        targetExecutionState: PAUSED,
      });
    });
  });

  it('books a level the account may use and records it as valid', async () => {
    world.tiktok.allow('cred-tiktok', 'SELF_ONLY');

    await book(tiktok('private'));

    expect(world.rows('post')[0]).toMatchObject({
      targetExecutionState: SCHEDULED,
      targetSettings: { privacyLevel: 'private' },
      targetValidationState: TargetValidationState.VALID,
    });
  });

  it('refuses a booking without a level', async () => {
    world.tiktok.allow('cred-tiktok', 'SELF_ONLY');

    await expect(book(tiktok())).rejects.toMatchObject({
      response: {
        detail: expect.stringContaining('Choose a TikTok privacy status.'),
      },
    });
  });

  describe('when TikTok cannot be reached', () => {
    const warned = {
      targetExecutionState: SCHEDULED,
      targetSettings: { privacyLevel: 'public' },
      targetValidationIssues: [expect.stringMatching(UNCHECKED)],
      targetValidationState: TargetValidationState.WARNING,
    };

    it('books a new release with a warning, never as valid', async () => {
      await book(tiktok('public'));

      expect(world.rows('post')[0]).toMatchObject(warned);
    });

    it.each([
      ['scheduled', (created: { id: string; post: Row }) => schedule(created)],
      [
        'published now',
        ({ id }: { id: string }) => world.service.publishNow(ORG, MEMBER, id),
      ],
    ])('keeps the warning on a draft that is %s', async (_name, send) => {
      const created = await createDraft();

      await send(created);

      expect(created.post).toMatchObject(warned);
    });

    it('does not trust an answer from an hour ago', async () => {
      world.tiktok.allow('cred-tiktok', 'PUBLIC_TO_EVERYONE');
      await book(tiktok('public'));
      vi.setSystemTime(new Date(NOW.getTime() + 60 * 60 * 1000));
      world.tiktok.moduleRef.get = () => {
        throw new Error('TikTok is unreachable');
      };

      await book(tiktok('public'));

      expect(
        world.rows('post').map((post) => post.targetValidationState),
      ).toEqual([TargetValidationState.VALID, TargetValidationState.WARNING]);
    });
  });

  it('checks each of two TikTok accounts against its own levels', async () => {
    world.connect('cred-open', { platform: CredentialPlatform.TIKTOK });
    world.tiktok.allow('cred-tiktok', 'SELF_ONLY');
    world.tiktok.allow('cred-open', 'PUBLIC_TO_EVERYONE', 'SELF_ONLY');

    await expect(
      book(tiktok('public', 'cred-open'), tiktok('public')),
    ).rejects.toMatchObject(refusal);
    await book(tiktok('public', 'cred-open'), tiktok('private'));

    expect(
      world.rows('post').map((post) => post.targetValidationState),
    ).toEqual([TargetValidationState.VALID, TargetValidationState.VALID]);
  });

  it("never reads another organization's account", async () => {
    world.connect('cred-foreign', {
      organizationId: 'org-2',
      platform: CredentialPlatform.TIKTOK,
    });
    world.tiktok.allow('cred-foreign', 'SELF_ONLY');

    await expect(book(tiktok('public', 'cred-foreign'))).rejects.toMatchObject({
      message: expect.not.stringContaining('Only me'),
    });
    expect(world.tiktok.asked).toEqual([]);
    expect(world.rows('post')).toEqual([]);
  });

  it('asks TikTok before the booking opens its transaction', async () => {
    world.tiktok.allow('cred-tiktok', 'SELF_ONLY');
    const { moduleRef } = world.tiktok;
    const open: boolean[] = [];
    moduleRef.get = new Proxy(moduleRef.get, {
      apply: (get, self, args) => {
        open.push(world.isInTransaction());
        return Reflect.apply(get, self, args);
      },
    });
    const created = await createDraft('private');

    await schedule(created);

    expect(open).toEqual([false]);
  });

  describe('a post TikTok refused when it was sent', () => {
    const createRefused = async (
      targetError: Row = { code: 'tiktok_settings_rejected', message: REFUSAL },
    ) => {
      const { id, post } = await createBooked();
      Object.assign(post, { targetError, targetExecutionState: FAILED });
      return { id, post };
    };
    const choose = ({ id, post }: { id: string; post: Row }, level: string) =>
      world.service.updateTarget(ORG, MEMBER, id, String(post.id), {
        settings: { musicUsageAccepted: true, privacyLevel: level },
      });

    const refusals: [string, Row | undefined][] = [
      ['now', undefined],
      [
        'from before this reason had its own code',
        {
          code: 'content_rejected',
          message:
            'This privacy status is not available for this TikTok account.',
        },
      ],
    ];

    it.each(refusals)(
      'is sent again with another level: %s',
      async (_name, error) => {
        const refused = await createRefused(error);

        await choose(refused, 'private');
        await world.service.publishTargetNow(
          ORG,
          MEMBER,
          refused.id,
          String(refused.post.id),
        );

        expect(refused.post).toMatchObject({
          targetExecutionState: SCHEDULED,
          targetSettings: { privacyLevel: 'private' },
          targetValidationState: TargetValidationState.VALID,
        });
        expect(world.jobs).toMatchObject([{ postId: refused.post.id }]);
      },
    );

    it.each(refusals)(
      'can be given a new date with another level: %s',
      async (_name, error) => {
        const refused = await createRefused(error);
        await choose(refused, 'private');

        await schedule(refused, LATER);

        expect(refused.post).toMatchObject({
          scheduledDate: new Date(LATER),
          targetExecutionState: SCHEDULED,
        });
      },
    );

    it('is not given a new date when TikTok rejected the content itself', async () => {
      const refused = await createRefused({
        code: 'content_rejected',
        message: 'TikTok rejected this video.',
      });
      await choose(refused, 'private');

      await expect(schedule(refused, LATER)).rejects.toThrow();
      expect(refused.post.targetExecutionState).toBe(FAILED);
    });

    it('is refused again with the same level, and says which are allowed', async () => {
      const refused = await createRefused();

      await expect(
        world.service.publishTargetNow(
          ORG,
          MEMBER,
          refused.id,
          String(refused.post.id),
        ),
      ).rejects.toMatchObject(refusal);
      expect(refused.post.targetExecutionState).toBe(FAILED);
    });
  });
});
