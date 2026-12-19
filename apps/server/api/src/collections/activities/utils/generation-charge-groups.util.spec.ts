import type { ActivityDocument } from '@api/collections/activities/schemas/activity.schema';
import { ActivitiesService } from '@api/collections/activities/services/activities.service';
import {
  at,
  charge,
  chargeRow,
  generationRow,
  paidFor,
  type Row,
  table,
  video,
} from '@api/collections/activities/utils/activity-feed.fixture';
import { standaloneRows } from '@api/collections/activities/utils/folded-rows.util';
import { foldActivities } from '@api/services/activity-recording/activity-folding';
import { ActivityKey, ActivitySource } from '@genfeedai/contracts';
import {
  MEDIA_GENERATION_GROUP_WORKLOAD_TYPE,
  MEDIA_GENERATION_WORKLOAD_TYPE,
} from '@genfeedai/contracts/constants';
import { createMockLogger } from '@libs/logger/logger.mock';
import { asPrismaService } from '@libs/prisma/prisma.mock';

interface Feed {
  assets: Row[];
  charges: Row[];
  /** Every stored activity, in the order they were recorded. */
  stored: ActivityDocument[];
  /** The rows one page holds; all the list shows unless given. */
  pageIds?: string[];
}

/** Records the activities, then reads the feed as the list endpoint does. */
async function fold({ assets, charges, pageIds, stored }: Feed) {
  // A stored row has no hydrated media.
  const rows = stored.map((row) => ({ ...row, ingredient: undefined }) as Row);
  const activities = table(rows);
  const prisma = asPrismaService({
    $executeRaw: async () => 0,
    activity: activities,
    creditTransaction: table(charges),
    ingredient: table(assets),
  });
  for (const row of stored) await foldActivities(prisma, [row]);

  const listed = await activities.findMany({
    where: { AND: [standaloneRows({ isDeleted: false })], isDeleted: false },
  });
  const page = listed
    .filter(({ id }) => !pageIds || pageIds.includes(String(id)))
    .map((row) => ({
      ...row,
      ingredient: stored.find(({ id }) => id === row.id)?.ingredient,
    }));
  return await new ActivitiesService(
    prisma,
    createMockLogger(),
  ).foldGenerationCharges(page as unknown as ActivityDocument[]);
}

const ids = (rows: ActivityDocument[]) => rows.map(({ id }) => id);
const creditsOf = (row?: ActivityDocument) =>
  JSON.parse(String(row?.value ?? '{}')).credits;

describe('ActivitiesService.foldGenerationCharges', () => {
  const asset = video('video-1');
  const generation = generationRow(asset);

  it('shows a generation and its charge as one row with the credits', async () => {
    const rows = await fold({
      assets: [asset],
      charges: [charge('tx', 78, paidFor('video-1'))],
      stored: [chargeRow('tx'), generation],
    });

    expect(ids(rows)).toEqual(['generation-video-1']);
    expect(creditsOf(rows[0])).toBe(78);
    expect(rows[0]?.foldedActivityIds).toEqual(['charge-tx']);
  });

  it.each<[string, Row, Row]>([
    [
      'its reference',
      { referenceId: 'video-1', referenceType: 'agent-media:generation' },
      {},
    ],
    [
      'the media hold it settled',
      {
        reservation: {
          workloadId: 'video-1',
          workloadType: MEDIA_GENERATION_WORKLOAD_TYPE,
        },
      },
      {},
    ],
    [
      'the artifacts its hold delivered',
      {
        reservation: {
          metadata: { completedArtifacts: [{ ingredientId: 'video-1' }] },
          workloadId: 'group-1',
          workloadType: MEDIA_GENERATION_GROUP_WORKLOAD_TYPE,
        },
      },
      {},
    ],
    [
      'the workflow operation it billed',
      {
        metadata: { workflowOperations: [{ credits: 78, operationId: 'op' }] },
        reservation: {
          metadata: {
            workflowFunding: {
              operations: [
                {
                  artifacts: [{ ingredientId: 'video-1' }],
                  operationId: 'op',
                },
              ],
            },
          },
          workloadId: 'execution-1',
          workloadType: 'workflow',
        },
      },
      {},
    ],
    [
      'the action it shares with the asset',
      { reservation: { workloadId: 'action-1', workloadType: 'storyboard' } },
      { sourceActionId: 'action-1' },
    ],
  ])('finds a charge through %s', async (_name, link, assetExtra) => {
    const linked = video('video-1', assetExtra);
    const rows = await fold({
      assets: [linked],
      charges: [charge('tx', 78, link)],
      stored: [chargeRow('tx'), generationRow(linked)],
    });

    expect(ids(rows)).toEqual(['generation-video-1']);
    expect(creditsOf(rows[0])).toBe(78);
  });

  it('adds up every charge of one generation', async () => {
    const rows = await fold({
      assets: [asset],
      charges: [
        charge('tx-1', 78, paidFor('video-1')),
        charge('tx-2', 4, paidFor('video-1')),
      ],
      stored: [chargeRow('tx-1'), chargeRow('tx-2'), generation],
    });

    expect(ids(rows)).toEqual(['generation-video-1']);
    expect(creditsOf(rows[0])).toBe(82);
  });

  it('puts the credits on the newest row of a generation', async () => {
    const older = { ...generation, createdAt: at(0), id: 'generation-older' };
    const rows = await fold({
      assets: [asset],
      charges: [charge('tx', 78, paidFor('video-1'))],
      stored: [older, chargeRow('tx'), generation],
    });

    expect(ids(rows)).toEqual(['generation-older', 'generation-video-1']);
    expect(rows.map(creditsOf)).toEqual([undefined, 78]);
  });

  it('shows the credits when the charge row is on another page', async () => {
    const rows = await fold({
      assets: [asset],
      charges: [charge('tx', 78, paidFor('video-1'))],
      pageIds: ['generation-video-1'],
      stored: [chargeRow('tx'), generation],
    });

    expect(creditsOf(rows[0])).toBe(78);
    expect(rows[0]?.foldedActivityIds).toEqual(['charge-tx']);
  });

  it('folds the same way whichever row is recorded first', async () => {
    const feed = {
      assets: [asset],
      charges: [charge('tx', 78, paidFor('video-1'))],
    };

    for (const stored of [
      [chargeRow('tx'), generation],
      [generation, chargeRow('tx')],
    ])
      expect(ids(await fold({ ...feed, stored }))).toEqual([
        'generation-video-1',
      ]);
  });

  it.each([
    [true, true, true],
    [true, false, false],
    [false, true, false],
  ])(
    'is read only when both are (generation %s, charge %s)',
    async (isGenerationRead, isChargeRead, isRead) => {
      const rows = await fold({
        assets: [asset],
        charges: [charge('tx', 78, paidFor('video-1'))],
        stored: [
          chargeRow('tx', { isRead: isChargeRead }),
          generationRow(asset, { isRead: isGenerationRead }),
        ],
      });

      expect(rows[0]?.isRead).toBe(isRead);
    },
  );

  it('keeps a charge with no generation row', async () => {
    const rows = await fold({
      assets: [asset],
      charges: [charge('tx', 78, paidFor('video-1'))],
      stored: [chargeRow('tx')],
    });

    expect(ids(rows)).toEqual(['charge-tx']);
  });

  it('shows the credits of a generation still processing', async () => {
    const unfinished = video('video-1', { status: 'PROCESSING' });
    const rows = await fold({
      assets: [unfinished],
      charges: [charge('tx', 78, paidFor('video-1'))],
      stored: [
        chargeRow('tx'),
        generationRow(unfinished, {}, ActivityKey.VIDEO_PROCESSING),
      ],
    });

    expect(ids(rows)).toEqual(['generation-video-1']);
    expect(creditsOf(rows[0])).toBe(78);
  });

  it('keeps the charge of a failed generation, whose row shows no cost', async () => {
    const failed = video('video-1', { status: 'FAILED' });
    const rows = await fold({
      assets: [failed],
      charges: [charge('tx', 78, paidFor('video-1'))],
      stored: [
        chargeRow('tx'),
        generationRow(failed, {}, ActivityKey.VIDEO_FAILED),
      ],
    });

    expect(ids(rows)).toEqual(['charge-tx', 'generation-video-1']);
    expect(creditsOf(rows[1])).toBeUndefined();
  });

  it('keeps charges without one output', async () => {
    const second = video('video-2');
    const stored = [
      chargeRow('text'),
      chargeRow('several'),
      chargeRow('deleted'),
      generation,
      generationRow(second),
    ];
    const rows = await fold({
      assets: [asset, second, video('gone', { isDeleted: true })],
      charges: [
        charge('text', 1, { source: ActivitySource.SCRIPT }),
        charge('several', 9, {
          metadata: {
            completedArtifacts: [
              { ingredientId: 'video-1' },
              { ingredientId: 'video-2' },
            ],
          },
        }),
        charge('deleted', 5, paidFor('gone')),
      ],
      stored,
    });

    expect(ids(rows)).toEqual(ids(stored));
    expect(rows.some((row) => row.foldedActivityIds)).toBe(false);
  });

  it('keeps a charge filed under another brand', async () => {
    const rows = await fold({
      assets: [asset],
      charges: [
        charge('tx', 78, { ...paidFor('video-1'), brandId: 'brand-2' }),
      ],
      stored: [chargeRow('tx', { brandId: 'brand-2' }), generation],
    });

    expect(ids(rows)).toEqual(['charge-tx', 'generation-video-1']);
  });

  it("never counts another organization's charge or asset", async () => {
    const foreignCharge = await fold({
      assets: [asset],
      charges: [
        charge('tx', 78, { ...paidFor('video-1'), organizationId: 'org-2' }),
      ],
      stored: [chargeRow('tx', { organizationId: 'org-2' }), generation],
    });
    expect(ids(foreignCharge)).toEqual(['charge-tx', 'generation-video-1']);
    expect(creditsOf(foreignCharge[1])).toBeUndefined();

    const foreignAsset = video('video-1', { organizationId: 'org-2' });
    const rows = await fold({
      assets: [foreignAsset],
      charges: [charge('tx', 78, paidFor('video-1'))],
      pageIds: ['charge-tx'],
      stored: [
        chargeRow('tx'),
        generationRow(foreignAsset, { organizationId: 'org-2' }),
      ],
    });
    expect(ids(rows)).toEqual(['charge-tx']);
  });
});
