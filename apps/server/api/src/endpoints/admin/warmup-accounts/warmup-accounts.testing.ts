import {
  createInMemoryPrisma,
  createInMemoryTables,
  type Row,
} from '@api/shared/testing/in-memory-tables';
import type { IWarmupPreparation } from '@genfeedai/contracts/interfaces';
import type { Prisma, WarmupAccount } from '@genfeedai/prisma';

const ALIVE = { isDeleted: false };
const LINKED = { ...ALIVE, status: 'LINKED' };

/** The tables a warm-up workspace lives in, with their real unique indexes. */
export function createWarmupTables() {
  return createInMemoryTables({
    defaults: {
      billingAccountOrganization: { status: 'LINKED' },
      contentPreview: {
        claimedAt: null,
        ctaClickCount: 0,
        firstViewedAt: null,
        lastViewedAt: null,
        revokedAt: null,
        viewCount: 0,
      },
      creditBalance: { balance: 0, heldAmount: 0, version: 0 },
      organizationSetting: { hasEverHadCredits: false, isFirstLogin: true },
      setting: { isFirstLogin: true },
    },
    relations: {
      workflowExecution: {
        nodeResults: {
          from: 'id',
          isMany: true,
          table: 'workflowNodeResult',
          to: 'executionId',
        },
      },
    },
    unique: {
      billingAccountMember: ['billingAccountId', 'userId'],
      billingAccountOrganization: {
        columns: ['organizationId'],
        where: LINKED,
      },
      creditBalance: [
        { columns: ['organizationId'] },
        { columns: ['billingAccountId'], where: ALIVE },
      ],
      creditTransaction: { columns: ['idempotencyKey'], where: ALIVE },
      organizationSetting: ['organizationId'],
      setting: ['userId'],
    },
  });
}

type Tables = ReturnType<typeof createWarmupTables>;

/** A client that reports its locks and queries: transactions run in turn. */
export function createWarmupClient(
  tables: Tables,
  onLock: (key: unknown) => void,
  onQuery?: (statement: string) => void,
) {
  return createInMemoryPrisma(tables, {
    methods: () => ({
      $queryRaw: async (_sql: unknown, key: unknown) => {
        onLock(key);
        return [];
      },
    }),
    onQuery,
  }) as Prisma.TransactionClient;
}

/**
 * One customer's workspace, prepared and ready to hand over. Every id ends in
 * the suffix, so two of them share nothing but the operator.
 */
export function addReadyWarmup(
  tables: Tables,
  suffix = '1',
  preparation: IWarmupPreparation = {},
) {
  const ids = {
    billingAccountId: `billing-${suffix}`,
    brandId: `brand-${suffix}`,
    customerUserId: `customer-${suffix}`,
    operatorUserId: 'operator',
    organizationId: `org-${suffix}`,
  };
  const { billingAccountId, brandId, customerUserId, organizationId } = ids;
  const add = (table: string, values: Row) => tables.insert(table, values);
  const member = (userId: string, isActive: boolean) =>
    add('member', { isActive, organizationId, roleKey: 'creator', userId });
  const starter = { brandId, organizationId, userId: 'operator' };
  const grantKey = `warmup:warmup-${suffix}:grant`;

  if (tables.table('role').length === 0)
    add('role', { id: 'role-admin', key: 'admin' });
  return {
    account: add('warmupAccount', {
      auditEvents: [],
      brandId,
      customerUserId,
      // Stored as JSON, which has no undefined values.
      diagnostics: JSON.parse(
        JSON.stringify({
          preparation: {
            articleId: `article-${suffix}`,
            assetId: `asset-${suffix}`,
            contextReviewedAt: '2026-09-08T00:00:00.000Z',
            grant: {
              actorUserId: 'operator',
              amount: 500,
              grantedAt: '2026-09-08T00:00:00.000Z',
              reason: 'Evaluation',
              transactionId: `grant-${suffix}`,
            },
            ...preparation,
          },
          steps: [],
        }),
      ),
      id: `warmup-${suffix}`,
      invitationId: `invite-${suffix}`,
      operatorUserId: 'operator',
      organizationId,
      status: 'INVITED',
    }) as Row & WarmupAccount,
    article: add('article', {
      ...starter,
      category: 'linkedin-article',
      id: `article-${suffix}`,
      publishedAt: null,
      scope: 'ORGANIZATION',
      status: 'DRAFT',
    }),
    asset: add('asset', {
      cloudObjectKey: 'assets/starter.png',
      id: `asset-${suffix}`,
      parentBrandId: brandId,
      parentOrgId: organizationId,
      parentType: 'BRAND',
      userId: 'operator',
    }),
    billing: add('billingAccount', { id: billingAccountId }),
    brand: add('brand', {
      id: brandId,
      organizationId,
      slug: `brand-${suffix}`,
    }),
    customer: add('user', { id: customerUserId }),
    customerMember: member(customerUserId, false),
    grant: add('creditTransaction', {
      amount: 500,
      billingAccountId,
      id: `grant-${suffix}`,
      idempotencyKey: grantKey,
      organizationId,
    }),
    ids,
    link: add('billingAccountOrganization', {
      billingAccountId,
      organizationId,
    }),
    operatorMember: member('operator', true),
    organization: add('organization', {
      billingAccountId,
      id: organizationId,
      label: `Prepared ${suffix}`,
      slug: `org-${suffix}`,
    }),
    owner: add('billingAccountMember', {
      billingAccountId,
      role: 'OWNER',
      userId: customerUserId,
    }),
    settings: add('organizationSetting', { organizationId }),
    userSettings: add('setting', { userId: customerUserId }),
    wallet: add('creditBalance', {
      balance: 500,
      billingAccountId,
      organizationId,
      version: 1,
    }),
  };
}
