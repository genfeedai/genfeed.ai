import type { ActivityDocument } from '@api/collections/activities/schemas/activity.schema';
import { loadChargeOutputs } from '@api/collections/activities/utils/charge-output.util';
import {
  ActivitySource,
  ChargeOutputState,
  CreditTransactionCategory,
} from '@genfeedai/contracts';
import {
  MEDIA_GENERATION_GROUP_WORKLOAD_TYPE,
  MEDIA_GENERATION_WORKLOAD_TYPE,
  WORKFLOW_GENERATION_WORKLOAD_TYPE,
} from '@genfeedai/contracts/constants';
import { asPrismaService } from '@libs/prisma/prisma.mock';

interface ChargeRow {
  id: string;
  category?: string;
  metadata?: unknown;
  organizationId?: string;
  referenceId?: string | null;
  referenceType?: string | null;
  reservation?: {
    metadata?: unknown;
    workloadId: string | null;
    workloadType: string;
  } | null;
  source?: string;
}

interface AssetRow {
  id: string;
  brandId?: string | null;
  isDeleted?: boolean;
  organizationId?: string;
  sourceActionId?: string | null;
}

interface ChargeWhere {
  category: { in: string[] };
  id: { in: string[] };
  organizationId: { in: string[] };
}

interface AssetWhere {
  OR: [{ id: { in: string[] } }, { sourceActionId: { in: string[] } }];
  isDeleted: boolean;
  organizationId: { in: string[] };
}

/** Tables that filter the way Postgres would for the queries the util makes. */
function database(
  charges: ChargeRow[],
  assets: AssetRow[],
  { isOrganizationFiltered = true } = {},
) {
  return asPrismaService({
    creditTransaction: {
      findMany: async ({ where }: { where: ChargeWhere }) =>
        charges
          .map((charge) => ({
            category: CreditTransactionCategory.DEDUCT as string,
            metadata: {},
            organizationId: 'org-1',
            referenceId: null,
            referenceType: null,
            reservation: null,
            source: ActivitySource.VIDEO_GENERATION as string,
            ...charge,
          }))
          .filter(
            (charge) =>
              where.id.in.includes(charge.id) &&
              where.category.in.includes(charge.category) &&
              where.organizationId.in.includes(charge.organizationId),
          ),
    },
    ingredient: {
      findMany: async ({ where }: { where: AssetWhere }) =>
        assets
          .map((asset) => ({
            brandId: 'brand-1',
            isDeleted: false,
            organizationId: 'org-1',
            sourceActionId: null,
            ...asset,
          }))
          .filter(
            (asset) =>
              asset.isDeleted === where.isDeleted &&
              (where.OR[0].id.in.includes(asset.id) ||
                where.OR[1].sourceActionId.in.includes(
                  asset.sourceActionId ?? '',
                )) &&
              (!isOrganizationFiltered ||
                where.organizationId.in.includes(asset.organizationId)),
          ),
    },
  });
}

function chargeActivity(
  entityId: string,
  overrides: Partial<ActivityDocument> = {},
): ActivityDocument {
  return {
    brandId: 'brand-1',
    entityId,
    entityModel: 'CreditTransaction',
    id: `activity-${entityId}`,
    key: 'credits-remove',
    organizationId: 'org-1',
    ...overrides,
  } as ActivityDocument;
}

async function outputOf(
  charge: ChargeRow,
  assets: AssetRow[],
  options: {
    activity?: Partial<ActivityDocument>;
    isOrganizationFiltered?: boolean;
  } = {},
) {
  const outputs = await loadChargeOutputs(database([charge], assets, options), [
    chargeActivity(charge.id, options.activity),
  ]);
  const output = outputs.get(`activity-${charge.id}`);
  return output && { assetId: output.ingredient?.id, state: output.state };
}

describe('loadChargeOutputs', () => {
  it('resolves the asset a charge recorded', async () => {
    await expect(
      outputOf({ id: 'tx', metadata: { assetId: 'video-1' } }, [
        { id: 'video-1' },
        { id: 'video-2' },
      ]),
    ).resolves.toEqual({
      assetId: 'video-1',
      state: ChargeOutputState.AVAILABLE,
    });
  });

  it.each<[string, ChargeRow]>([
    [
      'the media hold it settled',
      {
        id: 'tx',
        reservation: {
          workloadId: 'video-1',
          workloadType: MEDIA_GENERATION_WORKLOAD_TYPE,
        },
      },
    ],
    [
      'the artifacts its hold delivered',
      {
        id: 'tx',
        reservation: {
          metadata: { completedArtifacts: [{ ingredientId: 'video-1' }] },
          workloadId: 'group-1',
          workloadType: MEDIA_GENERATION_GROUP_WORKLOAD_TYPE,
        },
      },
    ],
    [
      'the workflow operation it billed, not one that cost nothing',
      {
        id: 'tx',
        metadata: {
          workflowOperations: [
            { credits: 78, operationId: 'op-1' },
            { credits: 0, operationId: 'op-2' },
          ],
        },
        reservation: {
          metadata: {
            workflowFunding: {
              operations: [
                {
                  artifacts: [{ ingredientId: 'video-1' }],
                  operationId: 'op-1',
                },
                {
                  artifacts: [{ ingredientId: 'video-2' }],
                  operationId: 'op-2',
                },
              ],
            },
          },
          workloadId: 'execution-1',
          workloadType: WORKFLOW_GENERATION_WORKLOAD_TYPE,
        },
      },
    ],
    [
      'the action id it shares with the asset',
      {
        id: 'tx',
        reservation: { workloadId: 'action-1', workloadType: 'storyboard' },
      },
    ],
  ])('resolves an older charge through %s', async (_name, charge) => {
    await expect(
      outputOf(charge, [
        { id: 'video-1', sourceActionId: 'action-1' },
        { id: 'video-2' },
      ]),
    ).resolves.toEqual({
      assetId: 'video-1',
      state: ChargeOutputState.AVAILABLE,
    });
  });

  it.each([true, false])(
    "never returns another organization's asset (query filtered: %s)",
    async (isOrganizationFiltered) => {
      const foreign = [
        {
          id: 'video-1',
          organizationId: 'org-2',
          sourceActionId: 'action-1',
        },
      ];
      await expect(
        outputOf({ id: 'tx', metadata: { assetId: 'video-1' } }, foreign, {
          isOrganizationFiltered,
        }),
      ).resolves.toEqual({
        assetId: undefined,
        state: ChargeOutputState.UNAVAILABLE,
      });
      await expect(
        outputOf(
          {
            id: 'tx',
            reservation: {
              workloadId: 'action-1',
              workloadType: WORKFLOW_GENERATION_WORKLOAD_TYPE,
            },
          },
          foreign,
          { isOrganizationFiltered },
        ),
      ).resolves.toEqual({
        assetId: undefined,
        state: ChargeOutputState.UNAVAILABLE,
      });
    },
  );

  it('keeps organizations apart on a page that lists several', async () => {
    const outputs = await loadChargeOutputs(
      database(
        [
          { id: 'tx-1', metadata: { assetId: 'video-2' } },
          {
            id: 'tx-2',
            metadata: { assetId: 'video-2' },
            organizationId: 'org-2',
          },
        ],
        [{ id: 'video-2', organizationId: 'org-2' }],
      ),
      [
        chargeActivity('tx-1'),
        chargeActivity('tx-2', { organizationId: 'org-2' }),
      ],
    );
    expect(outputs.get('activity-tx-1')).toEqual({
      state: ChargeOutputState.UNAVAILABLE,
    });
    expect(outputs.get('activity-tx-2')?.ingredient?.id).toBe('video-2');
  });

  it('never attaches a charge of another organization', async () => {
    await expect(
      outputOf(
        {
          id: 'tx',
          metadata: { assetId: 'video-1' },
          organizationId: 'org-2',
        },
        [{ id: 'video-1' }],
      ),
    ).resolves.toBeUndefined();
  });

  it("does not show another brand's asset on a brand's charge", async () => {
    const charge = { id: 'tx', metadata: { assetId: 'video-1' } };
    const assets = [{ brandId: 'brand-2', id: 'video-1' }];
    await expect(outputOf(charge, assets)).resolves.toEqual({
      assetId: undefined,
      state: ChargeOutputState.UNAVAILABLE,
    });
    await expect(
      outputOf(charge, assets, { activity: { brandId: null } }),
    ).resolves.toMatchObject({ state: ChargeOutputState.AVAILABLE });
  });

  it('says the asset was deleted instead of returning it', async () => {
    await expect(
      outputOf({ id: 'tx', metadata: { assetId: 'video-1' } }, [
        { id: 'video-1', isDeleted: true },
      ]),
    ).resolves.toEqual({
      assetId: undefined,
      state: ChargeOutputState.DELETED,
    });
  });

  it('names no single asset for a charge that covers several', async () => {
    await expect(
      outputOf(
        {
          id: 'tx',
          metadata: {
            completedArtifacts: [
              { ingredientId: 'video-1' },
              { ingredientId: 'video-2' },
            ],
          },
        },
        [{ id: 'video-1' }, { id: 'video-2' }],
      ),
    ).resolves.toEqual({
      assetId: undefined,
      state: ChargeOutputState.MULTIPLE,
    });
  });

  it('says nothing about charges that never had media', async () => {
    await expect(
      outputOf({ id: 'tx', source: 'agent-chat' }, []),
    ).resolves.toBeUndefined();
  });
});
