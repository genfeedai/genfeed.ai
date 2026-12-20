import type { ActivityDocument } from '@api/collections/activities/schemas/activity.schema';
import {
  type Row,
  table,
} from '@api/collections/activities/utils/activity-feed.fixture';
import { collapsePostActivities } from '@api/collections/activities/utils/activity-post-groups.util';
import { standaloneRows } from '@api/collections/activities/utils/folded-rows.util';
import {
  type FoldingClient,
  foldActivities,
} from '@api/services/activity-recording/activity-folding';
import { ActivityKey } from '@genfeedai/contracts';
import { asPrismaService } from '@libs/prisma/prisma.mock';

interface Where {
  AND?: Array<Where & { userId?: string }>;
  action?: { in: string[] };
  entityId?: string | { in: string[] };
  id?: { in: string[] };
  isDeleted: boolean;
  organizationId: string;
}

function event(
  id: string,
  postId: string,
  key: ActivityKey,
  at: string,
  value: string,
  extra: Partial<ActivityDocument> = {},
): ActivityDocument {
  return {
    action: key,
    createdAt: new Date(at),
    data: { isRead: false, key, value },
    entityId: postId,
    entityModel: 'post',
    id,
    isDeleted: false,
    key,
    organizationId: 'org-1',
    value,
    ...extra,
  } as unknown as ActivityDocument;
}

const transition = (
  id: string,
  postId: string,
  from: string,
  to: string,
  at: string,
  extra: Partial<ActivityDocument> = {},
  error?: string,
) =>
  event(
    id,
    postId,
    ActivityKey.POST_LIFECYCLE_TRANSITION,
    at,
    JSON.stringify({ from, to, ...(error ? { error } : {}) }),
    extra,
  );

const published = (id: string, postId: string, at: string, url: string) =>
  event(
    id,
    postId,
    ActivityKey.POST_PUBLISHED,
    at,
    `Published to instagram: ${url}`,
  );

const ingredient = {
  brandId: 'brand-1',
  category: 'IMAGE',
  id: 'media-1',
  isDeleted: false,
  organizationId: 'org-1',
  s3Key: 'ingredients/images/media-1',
  status: 'GENERATED',
};

const POSTS = [
  {
    credential: {
      externalAvatar: 'https://cdn.example/avatar.png',
      externalHandle: '@northwind.coffee',
      externalName: 'Northwind Coffee',
      platform: 'instagram',
    },
    description: 'Cold brew season is here.',
    id: 'post-1',
    ingredientLinks: [{ ingredient }],
    label: null,
    organizationId: 'org-1',
    platform: 'instagram',
    publishedAt: new Date('2026-11-26T08:45:33Z'),
    url: null,
  },
  {
    credential: null,
    description: 'Weekly batch shipped.',
    id: 'post-2',
    ingredientLinks: [],
    label: null,
    organizationId: 'org-1',
    platform: 'twitter',
    publishedAt: null,
    url: 'https://x.com/status/2',
  },
  {
    credential: null,
    description: 'Another organization’s post.',
    id: 'post-1',
    ingredientLinks: [],
    label: null,
    organizationId: 'org-2',
    platform: 'twitter',
    publishedAt: null,
    url: null,
  },
];

type PostRow = Omit<(typeof POSTS)[number], 'ingredientLinks'> & {
  ingredientLinks: Array<{ ingredient: typeof ingredient }>;
};

function prismaWith(events: ActivityDocument[], posts: PostRow[] = POSTS) {
  const matches = (
    where: Where & { userId?: string },
    row: Record<string, unknown>,
  ): boolean =>
    (!where.AND || where.AND.every((part) => matches(part, row))) &&
    (where.organizationId === undefined ||
      row.organizationId === where.organizationId) &&
    (where.userId === undefined || row.userId === where.userId) &&
    row.isDeleted !== true &&
    (!where.entityId ||
      (typeof where.entityId === 'string'
        ? where.entityId === String(row.entityId)
        : where.entityId.in.includes(String(row.entityId)))) &&
    (!where.action || where.action.in.includes(String(row.action))) &&
    (!where.id || where.id.in.includes(String(row.id)));
  return asPrismaService({
    activity: {
      findMany: async ({ take, where }: { take?: number; where: Where }) =>
        events.filter((row) => matches(where, row)).slice(0, take),
    },
    post: {
      findMany: async ({
        select,
        where,
      }: {
        select: {
          ingredientLinks: { where: { ingredient: { isDeleted?: boolean } } };
        };
        where: Where;
      }) => {
        const media = select.ingredientLinks.where.ingredient;
        return posts
          .filter((row) => matches({ ...where, isDeleted: false }, row))
          .map((row) => ({
            ...row,
            ingredientLinks: row.ingredientLinks.filter(
              (link) =>
                media.isDeleted === undefined ||
                link.ingredient.isDeleted === media.isDeleted,
            ),
          }));
      },
    },
  });
}

const POST_ONE_EVENTS = [
  published('pub-1', 'post-1', '2026-11-26T08:45:33.200Z', 'https://ig/p/1'),
  transition(
    'tr-2',
    'post-1',
    'publishing',
    'published',
    '2026-11-26T08:45:33.100Z',
  ),
  transition(
    'tr-1',
    'post-1',
    'scheduled',
    'publishing',
    '2026-11-26T08:45:03.000Z',
  ),
];

/** Records the events, then reads the feed as the list endpoint does. */
async function feedOf(
  events: ActivityDocument[],
  list: { userId?: string } = {},
) {
  const rows = events.map((row) => ({ ...row, foldedIntoId: null }));
  const activity = table(rows as unknown as Row[]);
  await foldActivities(
    { $executeRaw: async () => 0, activity } as unknown as FoldingClient,
    rows,
  );
  const listed = await activity.findMany({
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    where: { AND: [standaloneRows({ isDeleted: false, ...list })], ...list },
  });
  return await collapsePostActivities(
    prismaWith(rows),
    listed as unknown as ActivityDocument[],
  );
}

describe('collapsePostActivities', () => {
  it('keeps a long trail on one post from starving the summary of another', async () => {
    const longTrail = Array.from({ length: 1100 }, (_, index) =>
      transition(
        `long-${index}`,
        'post-1',
        'scheduled',
        'publishing',
        new Date(Date.UTC(2026, 10, 27, 12, 0, 0) - index * 1000).toISOString(),
      ),
    );
    const shortTrail = [
      transition(
        'short-1',
        'post-2',
        'scheduled',
        'publishing',
        '2026-11-20T08:00:00.000Z',
      ),
    ];
    const events = [...longTrail, ...shortTrail];

    const result = await collapsePostActivities(prismaWith(events), [
      longTrail[0] as ActivityDocument,
      shortTrail[0] as ActivityDocument,
    ]);

    const shortRow = result.find((row) => row.id === 'short-1');
    expect(shortRow?.postGroup?.eventIds).toEqual(['short-1']);
    expect(shortRow?.postGroup?.steps).toHaveLength(1);
  });

  it('shows a post once, with its trail, text, account and media', async () => {
    const other = event(
      'other-1',
      'img-1',
      ActivityKey.SOCIAL_HISTORY_IMPORT_SKIPPED,
      '2026-11-26T08:34:50Z',
      '',
      { entityModel: 'social' },
    );
    const result = await feedOf([...POST_ONE_EVENTS, other]);

    expect(result.map((row) => row.id)).toEqual(['pub-1', 'other-1']);
    expect(result[0]).toMatchObject({
      ingredient: { id: 'media-1' },
      isRead: false,
      postGroup: {
        eventIds: ['pub-1', 'tr-2', 'tr-1'],
        postId: 'post-1',
        status: 'published',
        steps: [
          {
            at: '2026-11-26T08:45:03.000Z',
            from: 'scheduled',
            to: 'publishing',
          },
          {
            at: '2026-11-26T08:45:33.100Z',
            from: 'publishing',
            to: 'published',
          },
        ],
      },
      preview: {
        authorHandle: 'northwind.coffee',
        authorName: 'Northwind Coffee',
        kind: 'post',
        platform: 'instagram',
        text: 'Cold brew season is here.',
        url: 'https://ig/p/1',
      },
    });
  });

  it.each([
    { name: 'every event read', isRead: [true, true, true], expected: true },
    {
      name: 'the newest event read, an older one not',
      isRead: [true, false, true],
      expected: false,
    },
    {
      name: 'only the newest event unread',
      isRead: [false, true, true],
      expected: false,
    },
  ])('reads the post as $expected when $name', async ({ isRead, expected }) => {
    const events = POST_ONE_EVENTS.map((row, index) => ({
      ...row,
      isRead: isRead[index],
    }));

    const [row] = await feedOf(events);

    expect(row.isRead).toBe(expected);
  });

  it('keeps the whole trail and read state of a post with more than twenty events', async () => {
    const transitions = Array.from({ length: 21 }, (_, index) =>
      transition(
        `many-${String(index).padStart(2, '0')}`,
        'post-1',
        'scheduled',
        'publishing',
        `2026-11-26T08:${String(10 + index).padStart(2, '0')}:00Z`,
        {
          foldedIntoId: index === 20 ? null : 'many-20',
          isRead: index !== 0,
        } as Partial<ActivityDocument>,
      ),
    );

    const [row] = await collapsePostActivities(prismaWith(transitions), [
      transitions[20],
    ]);

    expect(row.postGroup?.eventIds).toHaveLength(21);
    expect(row.isRead).toBe(false);
  });

  it('keeps a filtered list on its own event of a post that another user finished', async () => {
    const alicesTransition = transition(
      'alice-1',
      'post-1',
      'scheduled',
      'publishing',
      '2026-11-26T08:45:03Z',
      { userId: 'alice' } as Partial<ActivityDocument>,
    );
    const bobsPublish = {
      ...published('bob-1', 'post-1', '2026-11-26T08:45:33Z', 'https://ig/p/1'),
      userId: 'bob',
    } as ActivityDocument;
    const events = [alicesTransition, bobsPublish];
    const aliceList = await feedOf(events, { userId: 'alice' });
    const fullList = await feedOf(events);

    expect(aliceList.map((row) => row.id)).toEqual(['alice-1']);
    expect(aliceList[0].postGroup?.eventIds).toEqual(['bob-1', 'alice-1']);
    expect(fullList.map((row) => row.id)).toEqual(['bob-1']);
  });

  it('carries the failure of a post that did not go out', async () => {
    const events = [
      transition(
        'fail-2',
        'post-2',
        'publishing',
        'failed',
        '2026-11-26T09:05:41Z',
        {},
        'The platform rejected the upload.',
      ),
      transition(
        'fail-1',
        'post-2',
        'scheduled',
        'publishing',
        '2026-11-26T09:05:00Z',
      ),
    ];

    const [row] = await collapsePostActivities(prismaWith(events), events);

    expect(row.postGroup).toMatchObject({
      error: 'The platform rejected the upload.',
      status: 'failed',
    });
    expect(row.ingredient).toBeUndefined();
  });

  it('never shows another organization’s post under an activity', async () => {
    const events = [
      transition(
        'org2-1',
        'post-1',
        'scheduled',
        'publishing',
        '2026-11-26T09:00:00Z',
        { organizationId: 'org-2' },
      ),
    ];

    const [row] = await collapsePostActivities(prismaWith(events), events);

    expect(row.preview?.text).toBe('Another organization’s post.');
    expect(row.ingredient).toBeUndefined();
  });

  it('previews media that was deleted from the Library after the post used it', async () => {
    const [row] = await collapsePostActivities(
      prismaWith(POST_ONE_EVENTS, [
        {
          ...POSTS[0],
          ingredientLinks: [{ ingredient: { ...ingredient, isDeleted: true } }],
        },
      ]),
      [POST_ONE_EVENTS[0]],
    );

    expect(row).toMatchObject({ ingredient: { id: 'media-1' } });
  });

  it('leaves a post event whose post is gone as it is, without a preview', async () => {
    const events = [
      transition(
        'gone-1',
        'post-missing',
        'scheduled',
        'publishing',
        '2026-11-26T09:00:00Z',
      ),
    ];

    const [row] = await collapsePostActivities(prismaWith(events), events);

    expect(row.preview).toBeUndefined();
    expect(row.postGroup).toMatchObject({
      eventIds: ['gone-1'],
      status: 'publishing',
    });
  });

  it('batches post trail lookups across multiple posts instead of querying per post', async () => {
    const post2Events = [
      transition(
        'p2-2',
        'post-2',
        'publishing',
        'published',
        '2026-11-26T09:00:00Z',
      ),
      transition(
        'p2-1',
        'post-2',
        'scheduled',
        'publishing',
        '2026-11-26T08:50:00Z',
      ),
    ];
    const events = [...POST_ONE_EVENTS, ...post2Events];
    const db = prismaWith(events);
    const findManySpy = vi.spyOn(db.activity, 'findMany');

    const result = await collapsePostActivities(db, [
      POST_ONE_EVENTS[0],
      post2Events[0],
    ]);

    expect(result.map((row) => row.id)).toEqual(['pub-1', 'p2-2']);
    expect(result[0].postGroup?.eventIds).toEqual(['pub-1', 'tr-2', 'tr-1']);
    expect(result[1].postGroup?.eventIds).toEqual(['p2-2', 'p2-1']);
    // One batched trail query, not one per post.
    expect(findManySpy).toHaveBeenCalledTimes(1);
  });
});
