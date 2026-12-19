import type { ActivityDocument } from '@api/collections/activities/schemas/activity.schema';
import { ActivitiesService } from '@api/collections/activities/services/activities.service';
import {
  ActivityKey,
  ActivitySource,
  CreditTransactionCategory,
} from '@genfeedai/contracts';
import {
  MEDIA_GENERATION_GROUP_WORKLOAD_TYPE,
  MEDIA_GENERATION_WORKLOAD_TYPE,
} from '@genfeedai/contracts/constants';
import { createMockLogger } from '@libs/logger/logger.mock';
import { asPrismaService } from '@libs/prisma/prisma.mock';

type Row = Record<string, unknown>;

const AT = new Date('2026-12-16T10:00:00Z');
const at = (minutes: number) => new Date(AT.getTime() + minutes * 60_000);

const isObject = (value: unknown): value is Row =>
  typeof value === 'object' && value !== null && !(value instanceof Date);

/** JSONB containment, as Postgres' `@>` does it. */
function contains(actual: unknown, wanted: unknown): boolean {
  if (Array.isArray(wanted))
    return (
      Array.isArray(actual) &&
      wanted.every((item) => actual.some((other) => contains(other, item)))
    );
  if (isObject(wanted))
    return (
      isObject(actual) &&
      Object.entries(wanted).every(([key, value]) =>
        contains(actual[key], value),
      )
    );
  return actual === wanted;
}

function matchesField(actual: unknown, filter: unknown): boolean {
  if (!isObject(filter)) return (actual ?? null) === filter;
  if (Array.isArray(filter.path)) {
    const value = filter.path.reduce<unknown>(
      (node, key) => (isObject(node) ? node[key] : undefined),
      actual,
    );
    return 'equals' in filter
      ? value === filter.equals
      : contains(value, filter.array_contains);
  }
  const operators: Record<string, (bound: never) => boolean> = {
    gt: (bound) => (actual as number) > bound,
    gte: (bound) => (actual as number) >= bound,
    in: (values: unknown[]) => values.includes(actual),
    lte: (bound) => (actual as number) <= bound,
  };
  if (Object.keys(filter).every((key) => key in operators))
    return Object.entries(filter).every(([key, bound]) =>
      operators[key]?.(bound as never),
    );
  return isObject(actual) && matches(actual, filter);
}

function matches(row: Row, where: Row): boolean {
  return Object.entries(where).every(([key, filter]) => {
    if (key === 'AND')
      return (filter as Row[]).every((part) => matches(row, part));
    if (key === 'OR')
      return (filter as Row[]).some((part) => matches(row, part));
    return matchesField(row[key], filter);
  });
}

const table = (rows: Row[]) => ({
  findMany: async ({ where }: { where: Row }) =>
    rows.filter((row) => matches(row, where)),
});

const video = (id: string, extra: Row = {}) => ({
  brandId: 'brand-1',
  category: 'VIDEO',
  createdAt: AT,
  id,
  isDeleted: false,
  organizationId: 'org-1',
  sourceActionId: null,
  status: 'GENERATED',
  updatedAt: at(1),
  ...extra,
});

const charge = (id: string, amount: number, extra: Row = {}) => ({
  amount,
  brandId: 'brand-1',
  category: CreditTransactionCategory.DEDUCT,
  createdAt: at(1),
  id,
  isDeleted: false,
  metadata: {},
  organizationId: 'org-1',
  referenceId: null,
  referenceType: null,
  reservation: null,
  source: ActivitySource.VIDEO_GENERATION,
  ...extra,
});

function activity(id: string, key: string, entity: Row, extra: Row = {}) {
  return {
    brandId: 'brand-1',
    createdAt: at(2),
    data: {},
    id,
    isDeleted: false,
    isRead: false,
    key,
    organizationId: 'org-1',
    updatedAt: at(2),
    value: null,
    ...entity,
    ...extra,
  } as unknown as ActivityDocument;
}

const generationRow = (
  asset: Row,
  extra: Row = {},
  key: string = ActivityKey.VIDEO_COMPLETED,
) =>
  activity(
    `generation-${asset.id}`,
    key,
    { entityId: asset.id, entityModel: 'Ingredient', ingredient: asset },
    extra,
  );

const chargeRow = (id: string, extra: Row = {}) =>
  activity(
    `charge-${id}`,
    ActivityKey.CREDITS_REMOVE,
    { entityId: id, entityModel: 'CreditTransaction' },
    extra,
  );

const paidFor = (assetId: string) => ({ metadata: { assetId } });

interface Feed {
  assets: Row[];
  charges: Row[];
  /** Every stored activity; the page is all of them unless given. */
  stored: ActivityDocument[];
  listWhere?: Row;
  page?: ActivityDocument[];
}

async function fold({ assets, charges, listWhere, page, stored }: Feed) {
  const prisma = asPrismaService({
    // A stored row has no hydrated media.
    activity: table(
      stored.map((row) => ({ ...row, ingredient: undefined }) as Row),
    ),
    creditTransaction: table(charges),
    ingredient: table(assets),
  });
  return await new ActivitiesService(
    prisma,
    createMockLogger(),
  ).foldGenerationCharges(page ?? stored, listWhere);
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
      page: [generation],
      stored: [chargeRow('tx'), generation],
    });

    expect(creditsOf(rows[0])).toBe(78);
    expect(rows[0]?.foldedActivityIds).toEqual(['charge-tx']);
  });

  it('drops a charge whose generation row is on another page', async () => {
    const rows = await fold({
      assets: [asset],
      charges: [charge('tx', 78, paidFor('video-1'))],
      page: [chargeRow('tx')],
      stored: [chargeRow('tx'), generation],
    });

    expect(rows).toEqual([]);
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

  it('keeps a charge the list has no generation row for', async () => {
    const feed = {
      assets: [asset],
      charges: [charge('tx', 78, paidFor('video-1'))],
      page: [chargeRow('tx')],
    };

    expect(ids(await fold({ ...feed, stored: [chargeRow('tx')] }))).toEqual([
      'charge-tx',
    ]);
    expect(
      ids(
        await fold({
          ...feed,
          listWhere: { key: ActivityKey.CREDITS_REMOVE },
          stored: [chargeRow('tx'), generation],
        }),
      ),
    ).toEqual(['charge-tx']);
  });

  it.each(['PROCESSING', 'FAILED'])(
    'keeps the charge of a %s generation',
    async (status) => {
      const unfinished = video('video-1', { status });
      const rows = await fold({
        assets: [unfinished],
        charges: [charge('tx', 78, paidFor('video-1'))],
        stored: [
          chargeRow('tx'),
          generationRow(unfinished, {}, ActivityKey.VIDEO_PROCESSING),
        ],
      });

      expect(ids(rows)).toEqual(['charge-tx', 'generation-video-1']);
    },
  );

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
      page: [chargeRow('tx')],
      stored: [
        chargeRow('tx'),
        generationRow(foreignAsset, { organizationId: 'org-2' }),
      ],
    });
    expect(ids(rows)).toEqual(['charge-tx']);
  });
});
