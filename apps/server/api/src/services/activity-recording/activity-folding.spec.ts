import {
  activity,
  at,
  charge,
  generationRow,
  paidFor,
  type Row,
  table,
  video,
} from '@api/collections/activities/utils/activity-feed.fixture';
import {
  type RecordingClient,
  recordActivitiesInTransaction,
  recordActivityInTransaction,
  updateActivityInTransaction,
} from '@api/services/activity-recording/activity-recording.core';
import type { RecordActivityInput } from '@api/services/activity-recording/activity-recording.types';
import { ActivityKey, ActivitySource } from '@genfeedai/contracts';

const SCOPE = {
  brandId: 'brand-1',
  organizationId: 'org-1',
  source: ActivitySource.VIDEO_GENERATION,
  userId: 'user-1',
};

const generated = (assetId: string): RecordActivityInput => ({
  ...SCOPE,
  entityId: assetId,
  entityModel: 'Ingredient',
  id: `generation-${assetId}`,
  key: ActivityKey.MUSIC_GENERATED,
});

const charged = (id: string): RecordActivityInput => ({
  ...SCOPE,
  entityId: id,
  entityModel: 'CreditTransaction',
  id: `charge-${id}`,
  key: ActivityKey.CREDITS_REMOVE,
});

function makeClient(feed: {
  assets?: Row[];
  charges?: Row[];
  rows?: unknown[];
}) {
  const rows = (feed.rows ?? []) as Row[];
  const locks: string[] = [];
  const client = {
    $executeRaw: async (_sql: TemplateStringsArray, id: string) => {
      locks.push(id);
      return 0;
    },
    activity: table(rows),
    creditTransaction: table(feed.charges ?? []),
    ingredient: table(feed.assets ?? []),
  } as unknown as RecordingClient;
  const marks = () =>
    Object.fromEntries(rows.map(({ foldedIntoId, id }) => [id, foldedIntoId]));
  return { client, locks, marks };
}

describe('activity folding while recording', () => {
  it.each([
    ['the charge first', [charged('tx'), generated('video-1')]],
    ['the generation first', [generated('video-1'), charged('tx')]],
  ])('folds a charge into its generation, %s', async (_name, inputs) => {
    const { client, marks } = makeClient({
      assets: [video('video-1')],
      charges: [charge('tx', 78, paidFor('video-1'))],
    });

    for (const input of inputs)
      await recordActivityInTransaction(client, input);

    expect(marks()).toEqual({
      'charge-tx': 'generation-video-1',
      'generation-video-1': null,
    });
  });

  it('finds an earlier charge whose asset id was stored with spaces', async () => {
    const { client, marks } = makeClient({
      assets: [video('video-1')],
      charges: [charge('tx', 78, paidFor(' video-1 '))],
    });

    await recordActivityInTransaction(client, charged('tx'));
    await recordActivityInTransaction(client, generated('video-1'));

    expect(marks()['charge-tx']).toBe('generation-video-1');
  });

  it('never folds a charge whose asset id only contains this one', async () => {
    const { client, marks } = makeClient({
      assets: [video('video-1'), video('video-10')],
      charges: [charge('tx', 78, paidFor('video-10'))],
    });

    await recordActivityInTransaction(client, charged('tx'));
    await recordActivityInTransaction(client, generated('video-1'));

    expect(marks()['charge-tx']).toBeNull();
  });

  it('takes each lock once and in one order, whatever the inputs', async () => {
    const recordAll = async (inputs: RecordActivityInput[]) => {
      const { client, locks, marks } = makeClient({
        assets: [video('video-1'), video('video-2')],
        charges: [
          charge('tx-1', 78, paidFor('video-1')),
          charge('tx-2', 78, paidFor('video-2')),
        ],
      });
      await recordActivitiesInTransaction(client, inputs);
      return { locks, marks: marks() };
    };
    const inputs = [
      generated('video-2'),
      charged('tx-1'),
      generated('video-1'),
      charged('tx-2'),
    ];

    const one = await recordAll(inputs);
    const other = await recordAll([...inputs].reverse());

    expect(one.locks).toEqual([
      'activity-folding:video-1',
      'activity-folding:video-2',
    ]);
    expect(other.locks).toEqual(one.locks);
    expect(one.marks).toMatchObject({
      'charge-tx-1': 'generation-video-1',
      'charge-tx-2': 'generation-video-2',
    });
    expect(other.marks).toEqual(one.marks);
  });
});

describe('activity folding when a row is updated', () => {
  const postEvent = (id: string, postId: string, minute: number) =>
    activity(
      id,
      ActivityKey.POST_PUBLISHED,
      { entityId: postId, entityModel: 'Post' },
      { createdAt: at(minute) },
    );

  it('moves a post event between the groups of two posts', async () => {
    const { client, marks } = makeClient({
      rows: [
        { ...postEvent('a-1', 'post-a', 1), foldedIntoId: 'moved' },
        { ...postEvent('a-2', 'post-a', 2), foldedIntoId: 'moved' },
        postEvent('moved', 'post-a', 5),
        postEvent('b-1', 'post-b', 3),
      ],
    });

    await updateActivityInTransaction(
      client,
      { id: 'moved', organizationId: 'org-1' },
      { entityId: 'post-b' },
    );

    expect(marks()).toEqual({
      'a-1': 'a-2',
      'a-2': null,
      'b-1': 'moved',
      moved: null,
    });
  });

  it('lets go of its charge when no other row stands for the asset', async () => {
    const { client, marks } = makeClient({
      assets: [video('video-1'), video('video-2')],
      charges: [charge('tx', 78, paidFor('video-1'))],
      rows: [
        generationRow(video('video-1')),
        activity(
          'charge-tx',
          ActivityKey.CREDITS_REMOVE,
          { entityId: 'tx', entityModel: 'CreditTransaction' },
          { foldedIntoId: 'generation-video-1' },
        ),
      ],
    });

    await updateActivityInTransaction(
      client,
      { id: 'generation-video-1', organizationId: 'org-1' },
      { entityId: 'video-2' },
    );

    expect(marks()['charge-tx']).toBeNull();
  });
});
