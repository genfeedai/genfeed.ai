import type { ActivityDocument } from '@api/collections/activities/schemas/activity.schema';
import { ActivitiesService } from '@api/collections/activities/services/activities.service';
import {
  activity,
  at,
  charge,
  chargeRow,
  generationRow,
  paidFor,
  type Row,
  table,
  video,
} from '@api/collections/activities/utils/activity-feed.fixture';
import { ActivityKey } from '@genfeedai/contracts';
import { createMockLogger } from '@libs/logger/logger.mock';
import { asPrismaService } from '@libs/prisma/prisma.mock';

const LIST = { isDeleted: false, organizationId: 'org-1' };
const NEWEST_FIRST = [{ createdAt: 'desc' }, { id: 'desc' }];

/** As Postgres holds it: the key is `action`, the read state is in `data`. */
function store({ ingredient: _media, isRead, key, ...row }: Row): Row {
  return { ...row, action: key, data: isRead ? { isRead } : {} };
}

const postEvent = (id: string, minutes: number, extra: Row = {}) =>
  activity(
    id,
    ActivityKey.POST_LIFECYCLE_TRANSITION,
    { entityId: 'post-1', entityModel: 'Post' },
    { createdAt: at(minutes), ...extra },
  );

const note = (id: string, minutes: number, extra: Row = {}) =>
  activity(
    id,
    ActivityKey.CREDITS_ADD,
    { entityId: null, entityModel: null },
    { createdAt: at(minutes), ...extra },
  );

function feed(rows: ActivityDocument[], assets: Row[], charges: Row[]) {
  const stored = rows.map((row) => store(row as unknown as Row));
  const prisma = asPrismaService({
    $transaction: async (writes: Promise<unknown>[]) =>
      await Promise.all(writes),
    activity: table(stored),
    creditTransaction: table(charges),
    ingredient: table(assets),
  });
  const service = new ActivitiesService(prisma, createMockLogger());
  return {
    /** The rows of one page, as the controller serves them. */
    list: async (page: number, limit: number, where: Row = LIST) => {
      const result = await service.findVisible(
        { orderBy: NEWEST_FIRST, where },
        { limit, page },
      );
      const docs = await service.foldGenerationCharges(
        result.docs.map((row) => ({
          ...row,
          ingredient: assets.find(({ id }) => id === row.entityId),
        })) as ActivityDocument[],
        where,
      );
      return { ...result, ids: docs.map(({ id }) => id) };
    },
    service,
    stored,
  };
}

/** Two paid videos, a post with three events, and two plain rows. */
function mixedFeed() {
  return feed(
    [
      generationRow(video('video-1'), { createdAt: at(10) }),
      chargeRow('tx-1', { createdAt: at(11) }),
      generationRow(video('video-2'), { createdAt: at(8) }),
      chargeRow('tx-2a', { createdAt: at(9) }),
      chargeRow('tx-2b', { createdAt: at(9) }),
      postEvent('post-old', 4),
      postEvent('post-mid', 5),
      postEvent('post-new', 6),
      note('note-1', 3),
      note('note-2', 2),
    ],
    [video('video-1'), video('video-2')],
    [
      charge('tx-1', 78, paidFor('video-1')),
      charge('tx-2a', 70, paidFor('video-2')),
      charge('tx-2b', 8, paidFor('video-2')),
    ],
  );
}

describe('activity totals', () => {
  it('counts the rows the list shows and fills every page', async () => {
    const { list } = mixedFeed();

    const first = await list(1, 3);
    const second = await list(2, 3);

    expect(first.ids).toEqual([
      'generation-video-1',
      'generation-video-2',
      'post-new',
    ]);
    expect(second.ids).toEqual(['note-1', 'note-2']);
    expect(first).toMatchObject({ totalDocs: 5, totalPages: 2 });
    expect(second).toMatchObject({ hasNextPage: false, totalDocs: 5 });
  });

  it('counts a charge the list has no generation row for', async () => {
    const { list } = mixedFeed();

    const charges = await list(1, 10, {
      ...LIST,
      entityModel: 'CreditTransaction',
    });

    expect(charges.ids).toHaveLength(3);
    expect(charges.totalDocs).toBe(3);
  });

  it("never hides another organization's charge", async () => {
    const { list } = feed(
      [
        generationRow(video('video-1')),
        chargeRow('tx', { organizationId: 'org-2' }),
      ],
      [video('video-1')],
      [charge('tx', 78, { ...paidFor('video-1'), organizationId: 'org-2' })],
    );

    const page = await list(1, 10, { ...LIST, organizationId: 'org-2' });

    expect(page).toMatchObject({ ids: ['charge-tx'], totalDocs: 1 });
  });
});

describe('activity unread count', () => {
  it('counts each unread row of the list once', async () => {
    const { service } = mixedFeed();

    await expect(service.countUnread(LIST)).resolves.toBe(5);
  });

  it('counts a read generation with an unread charge as one', async () => {
    const { service } = feed(
      [
        generationRow(video('video-1'), { isRead: true }),
        chargeRow('tx-1'),
        chargeRow('tx-2'),
      ],
      [video('video-1')],
      [
        charge('tx-1', 70, paidFor('video-1')),
        charge('tx-2', 8, paidFor('video-1')),
      ],
    );

    await expect(service.countUnread(LIST)).resolves.toBe(1);
  });

  it('counts a post once while any of its events is unread', async () => {
    const { service } = feed(
      [
        postEvent('post-old', 1),
        postEvent('post-mid', 2),
        postEvent('post-new', 3, { isRead: true }),
      ],
      [],
      [],
    );

    await expect(service.countUnread(LIST)).resolves.toBe(1);
  });
});

describe('marking a generation read', () => {
  const paidVideo = () => {
    const charges = [
      charge('tx-1', 70, paidFor('video-1')),
      charge('tx-2', 8, paidFor('video-1')),
      charge('tx-other', 5, paidFor('video-2')),
    ];
    return {
      ...feed(
        [
          generationRow(video('video-1')),
          chargeRow('tx-1'),
          chargeRow('tx-2'),
          generationRow(video('video-2')),
          chargeRow('tx-other'),
        ],
        [video('video-1'), video('video-2')],
        charges,
      ),
      charges,
    };
  };
  const readIds = (stored: Row[]) =>
    stored
      .filter(({ data }) => (data as Row).isRead === true)
      .map(({ id }) => id);

  const markRead = {
    bulk: async (service: ActivitiesService, id: string) =>
      await service.bulkUpdateScoped({
        ids: [id],
        isRead: true,
        organizationId: 'org-1',
        userId: 'user-1',
      }),
    single: async (service: ActivitiesService, id: string) =>
      await service.patch(id, { isRead: true }),
  };

  it.each(['single', 'bulk'] as const)(
    'reads its hidden charges too, and no others (%s)',
    async (how) => {
      const { charges, service, stored } = paidVideo();
      const ledger = structuredClone(charges);

      await markRead[how](service, 'generation-video-1');

      expect(readIds(stored)).toEqual([
        'generation-video-1',
        'charge-tx-1',
        'charge-tx-2',
      ]);
      await expect(service.countUnread(LIST)).resolves.toBe(1);

      await markRead[how](service, 'generation-video-2');
      await expect(service.countUnread(LIST)).resolves.toBe(0);
      expect(charges).toEqual(ledger);
    },
  );

  it('reports only the rows it was asked to mark', async () => {
    const { service } = paidVideo();

    await expect(markRead.bulk(service, 'generation-video-1')).resolves.toEqual(
      { failed: [], updated: ['generation-video-1'] },
    );
  });

  it('leaves the charges unread when the generation is marked unread', async () => {
    const { service, stored } = paidVideo();

    await service.patch('generation-video-1', { isRead: false });

    expect(readIds(stored)).toEqual([]);
  });
});
