import {
  addReadyWarmup,
  createWarmupClient,
  createWarmupTables,
} from '@api/endpoints/admin/warmup-accounts/warmup-accounts.testing';
import {
  claimWarmupWorkspace,
  creditWarmupWallet,
  reconcileWarmupWorkspace,
  warmupReadiness,
  warmupReadinessBatch,
} from '@api/endpoints/admin/warmup-accounts/warmup-workspace';
import type { Row } from '@api/shared/testing/in-memory-tables';

vi.unmock('@genfeedai/prisma');

const NOW = new Date('2026-09-10T09:00:00.000Z');

function createWorld() {
  const tables = createWarmupTables();
  const locks: unknown[] = [];
  const client = createWarmupClient(tables, (key) => locks.push(key));
  const warmup = addReadyWarmup(tables);
  const other = addReadyWarmup(tables, '2');
  /** Every row that is not part of the first workspace. */
  const outside = () =>
    structuredClone(Object.values(other).filter((row) => row !== other.ids));
  return {
    ...warmup,
    client,
    locks,
    other,
    outside,
    reconcile: () => reconcileWarmupWorkspace(client, warmup.account),
    table: tables.table,
  };
}

/** Deletes the way every workspace row is deleted. */
const remove = (row: Row) => {
  row.isDeleted = true;
};

describe('warm-up workspace', () => {
  let world: ReturnType<typeof createWorld>;

  beforeEach(() => {
    vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
    world = createWorld();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  describe('repairing the resources', () => {
    /** Forgets a row for good, as if it had never been written. */
    const forget = (table: string, row: Row) => {
      const rows = world.table(table);
      rows.splice(rows.indexOf(row), 1);
    };

    it('changes nothing in a complete workspace', async () => {
      const before = world.outside();

      const result = await world.reconcile();
      await world.reconcile();

      expect(result).toMatchObject({
        balance: { balance: 500, billingAccountId: 'billing-1' },
        billingAccountId: 'billing-1',
        brand: { id: 'brand-1' },
        organization: { id: 'org-1' },
      });
      for (const table of [
        'billingAccount',
        'billingAccountMember',
        'billingAccountOrganization',
        'creditBalance',
        'organizationSetting',
        'setting',
      ])
        expect(world.table(table), table).toHaveLength(2);
      expect(world.outside()).toEqual(before);
    });

    it('adds every missing resource once', async () => {
      world.organization.billingAccountId = null;
      forget('billingAccount', world.billing);
      forget('billingAccountMember', world.owner);
      forget('billingAccountOrganization', world.link);
      forget('creditBalance', world.wallet);
      forget('organizationSetting', world.settings);
      forget('setting', world.userSettings);

      const { billingAccountId } = await world.reconcile();
      await world.reconcile();

      const own = (table: string) => world.table(table).slice(1);
      expect(own('billingAccount')).toEqual([
        expect.objectContaining({ id: billingAccountId, label: 'Prepared 1' }),
      ]);
      expect(world.organization.billingAccountId).toBe(billingAccountId);
      for (const [table, values] of Object.entries({
        billingAccountMember: {
          billingAccountId,
          role: 'OWNER',
          userId: 'customer-1',
        },
        billingAccountOrganization: {
          billingAccountId,
          organizationId: 'org-1',
        },
        creditBalance: {
          balance: 0,
          billingAccountId,
          organizationId: 'org-1',
        },
        organizationSetting: { organizationId: 'org-1' },
        setting: { userId: 'customer-1' },
      }))
        expect(own(table), table).toEqual([expect.objectContaining(values)]);
    });

    it('brings back a deleted owner and settings, and a wallet without billing', async () => {
      remove(world.owner);
      world.owner.role = 'MEMBER';
      remove(world.userSettings);
      world.wallet.billingAccountId = null;

      await world.reconcile();

      expect(world.owner).toMatchObject({ isDeleted: false, role: 'OWNER' });
      expect(world.userSettings.isDeleted).toBe(false);
      expect(world.wallet.billingAccountId).toBe('billing-1');
    });

    it.each([{ isDeleted: true }, { status: 'UNLINKED' }])(
      'links the billing again after a link with %o',
      async (values) => {
        Object.assign(world.link, values);

        await world.reconcile();
        await world.reconcile();

        expect(world.table('billingAccountOrganization').slice(2)).toEqual([
          expect.objectContaining({
            billingAccountId: 'billing-1',
            organizationId: 'org-1',
          }),
        ]);
      },
    );

    it('does not mind the deleted link and wallet of someone else', async () => {
      for (const row of [world.other.link, world.other.wallet])
        Object.assign(row, { billingAccountId: 'billing-1', isDeleted: true });

      expect((await world.reconcile()).billingAccountId).toBe('billing-1');
    });

    it('takes the billing account of the existing link', async () => {
      world.organization.billingAccountId = null;

      const { billingAccountId } = await world.reconcile();

      expect(billingAccountId).toBe('billing-1');
      expect(world.organization.billingAccountId).toBe('billing-1');
      expect(world.table('billingAccount')).toHaveLength(2);
    });

    it('keeps the customer out until the claim', async () => {
      world.customerMember.isActive = true;
      await world.reconcile();
      expect(world.customerMember.isActive).toBe(false);
      expect(world.operatorMember.isActive).toBe(true);

      world.customerMember.isActive = true;
      world.account.status = 'CLAIMED';
      await world.reconcile();
      expect(world.customerMember.isActive).toBe(true);
    });

    it.each<[string, (row: ReturnType<typeof createWorld>) => void]>([
      ['the organization is deleted', (row) => remove(row.organization)],
      ['the brand is deleted', (row) => remove(row.brand)],
      ['the customer is deleted', (row) => remove(row.customer)],
      [
        'the brand belongs to another organization',
        (row) => {
          row.brand.organizationId = 'org-2';
        },
      ],
    ])('refuses when %s', async (_, damage) => {
      remove(world.userSettings);
      damage(world);

      await expect(world.reconcile()).rejects.toThrow('missing or archived');
      expect(world.userSettings.isDeleted).toBe(true);
    });

    it.each([['organizationId'], ['brandId'], ['customerUserId']] as const)(
      'refuses an account without its %s',
      async (field) => {
        world.account[field] = null;

        await expect(world.reconcile()).rejects.toThrow(
          'Repair the missing warm-up workspace',
        );
      },
    );

    it.each<[string, string, (row: ReturnType<typeof createWorld>) => void]>([
      [
        'a deleted billing account',
        'must be dedicated',
        (row) => remove(row.billing),
      ],
      [
        'billing linked to another organization',
        'must be dedicated',
        (row) => {
          row.other.link.billingAccountId = 'billing-1';
        },
      ],
      [
        'billing another organization uses',
        'must be dedicated',
        (row) => {
          row.other.organization.billingAccountId = 'billing-1';
        },
      ],
      [
        'the wallet of another organization',
        'unrelated or shared wallet',
        (row) => {
          row.wallet.billingAccountId = null;
          row.other.wallet.billingAccountId = 'billing-1';
        },
      ],
      [
        'a wallet without an organization',
        'unrelated or shared wallet',
        (row) => {
          row.wallet.billingAccountId = null;
          row.other.wallet.billingAccountId = 'billing-1';
          row.other.wallet.organizationId = null;
        },
      ],
      [
        'a wallet of other billing',
        'different billing account',
        (row) => {
          row.wallet.billingAccountId = 'billing-3';
        },
      ],
    ])('refuses %s', async (_, message, damage) => {
      damage(world);

      await expect(world.reconcile()).rejects.toThrow(message);
      expect(world.wallet.balance).toBe(500);
    });

    it('ignores links and organizations that are gone', async () => {
      world.other.link.billingAccountId = 'billing-1';
      world.other.link.status = 'UNLINKED';
      world.other.organization.billingAccountId = 'billing-1';
      remove(world.other.organization);

      expect((await world.reconcile()).billingAccountId).toBe('billing-1');
    });
  });

  describe('adding credits', () => {
    const credit = (amount: number, key = 'warmup:warmup-1:extra') =>
      creditWarmupWallet(
        world.client,
        world.account,
        'operator',
        amount,
        key,
        'Customer evaluation',
      );

    it('books them once in the wallet, the ledger and the activity', async () => {
      const before = world.outside();

      const first = await credit(40);
      const again = await credit(40);

      expect(again.id).toBe(first.id);
      expect(world.wallet).toMatchObject({ balance: 540, version: 2 });
      expect(world.table('creditTransaction').slice(2)).toEqual([
        expect.objectContaining({
          actorUserId: 'operator',
          amount: 40,
          balanceAfter: 540,
          billingAccountId: 'billing-1',
          category: 'add',
          description: 'Customer evaluation',
          idempotencyKey: 'warmup:warmup-1:extra',
          metadata: { balanceBefore: 500, category: 'add' },
          organizationId: 'org-1',
          referenceId: 'warmup-1',
          referenceType: 'warmup-account',
          source: 'warmup-preparation',
        }),
      ]);
      expect(world.settings.hasEverHadCredits).toBe(true);
      const [activity, ...more] = world.table('activity');
      expect(more).toEqual([]);
      expect(activity).toMatchObject({
        action: 'credits-add',
        entityId: first.id,
        entityModel: 'CreditTransaction',
        organizationId: 'org-1',
      });
      expect(JSON.parse(String((activity.data as Row).value))).toEqual({
        category: 'add',
        description: 'Customer evaluation',
        transactionId: first.id,
        value: 40,
      });
      expect(world.outside()).toEqual(before);
    });

    it('names the handoff grant as its source', async () => {
      remove(world.grant);

      const { source } = await credit(500, 'warmup:warmup-1:grant');

      expect(source).toBe('warmup-handoff');
    });

    it.each([0, -5, Number.NaN, Number.POSITIVE_INFINITY])(
      'refuses %s credits',
      async (amount) => {
        await expect(credit(amount)).rejects.toThrow('must be positive');
        expect(world.wallet.balance).toBe(500);
        expect(world.table('creditTransaction')).toHaveLength(2);
      },
    );
  });

  describe('readiness', () => {
    /** The page of accounts must say the same as each account alone. */
    const readiness = async () => {
      const alone = await warmupReadiness(world.client, world.account);
      const [listed, other] = await warmupReadinessBatch(world.client, [
        world.account,
        world.other.account,
      ]);
      expect(listed).toEqual(alone);
      return { alone, other };
    };
    const preparation = () =>
      (world.account.diagnostics as { preparation: Row }).preparation;

    it('is reached by a complete workspace', async () => {
      const { alone, other } = await readiness();

      expect(alone).toEqual({
        availableCredits: 500,
        blockers: [],
        ready: true,
        workspacePath: '/org-1/brand-1',
      });
      expect(other.workspacePath).toBe('/org-2/brand-2');
    });

    const SETTINGS = 'Repair workspace and user settings';
    const WALLET = 'Repair dedicated billing and wallet';
    const OWNERSHIP = 'Repair billing ownership and organization link';
    const NO_GRANT = 'Configure the promotional handoff grant';
    const LEDGER = 'Repair the promotional grant ledger entry';
    const CREDITS = 'Reconcile preparation costs to restore handoff credits';
    const CONTEXT = 'Review and apply brand context';
    const ASSET = 'Prepare one completed private starter asset';
    const ARTICLE = 'Prepare one private LinkedIn article draft';
    const STARTER = 'Complete or repair starter generation';
    type Damage = (row: ReturnType<typeof createWorld>) => unknown;

    it.each<[string, string[], Damage]>([
      [
        'a deleted organization',
        [SETTINGS, WALLET],
        (row) => remove(row.organization),
      ],
      ['a deleted brand', [SETTINGS], (row) => remove(row.brand)],
      [
        'a brand of another organization',
        [SETTINGS],
        (row) => Object.assign(row.brand, { organizationId: 'org-2' }),
      ],
      ['deleted settings', [SETTINGS], (row) => remove(row.userSettings)],
      [
        'the settings of someone else',
        [SETTINGS],
        (row) => Object.assign(row.settings, { organizationId: 'org-3' }),
      ],
      [
        'a wallet of other billing',
        [WALLET],
        (row) => Object.assign(row.wallet, { billingAccountId: 'billing-3' }),
      ],
      ['a deleted wallet', [WALLET, CREDITS], (row) => remove(row.wallet)],
      ['deleted billing', [OWNERSHIP], (row) => remove(row.billing)],
      ['a deleted owner', [OWNERSHIP], (row) => remove(row.owner)],
      [
        'a customer who does not own the billing',
        [OWNERSHIP],
        (row) => Object.assign(row.owner, { role: 'MEMBER' }),
      ],
      [
        'an owner of other billing',
        [OWNERSHIP],
        (row) => Object.assign(row.owner, { billingAccountId: 'billing-3' }),
      ],
      [
        'billing owned by someone else',
        [OWNERSHIP],
        (row) => Object.assign(row.owner, { userId: 'customer-3' }),
      ],
      ['a deleted link', [OWNERSHIP], (row) => remove(row.link)],
      [
        'a link to other billing',
        [OWNERSHIP],
        (row) => Object.assign(row.link, { billingAccountId: 'billing-3' }),
      ],
      [
        'a link of another organization',
        [OWNERSHIP],
        (row) => Object.assign(row.link, { organizationId: 'org-3' }),
      ],
      [
        'an ended link',
        [OWNERSHIP],
        (row) => Object.assign(row.link, { status: 'UNLINKED' }),
      ],
      ['no grant', [NO_GRANT], () => delete preparation().grant],
      ['a deleted ledger entry', [LEDGER], (row) => remove(row.grant)],
      [
        'the ledger entry of another purpose',
        [LEDGER],
        (row) => Object.assign(row.grant, { idempotencyKey: 'other' }),
      ],
      [
        'a ledger entry of another amount',
        [LEDGER],
        (row) => Object.assign(row.grant, { amount: 5 }),
      ],
      [
        'a ledger entry of other billing',
        [LEDGER],
        (row) => Object.assign(row.grant, { billingAccountId: 'billing-2' }),
      ],
      [
        'a ledger entry of another organization',
        [LEDGER],
        (row) => Object.assign(row.grant, { organizationId: 'org-2' }),
      ],
      [
        'spent credits',
        [CREDITS],
        (row) => Object.assign(row.wallet, { balance: 499 }),
      ],
      [
        'held credits',
        ['Wait for outstanding generation reservations'],
        (row) => Object.assign(row.wallet, { balance: 600, heldAmount: 5 }),
      ],
      [
        'context nobody reviewed',
        [CONTEXT],
        () => delete preparation().contextReviewedAt,
      ],
      ['no asset', [ASSET], () => delete preparation().assetId],
      ['a deleted asset', [ASSET], (row) => remove(row.asset)],
      ...[
        { cloudObjectKey: null },
        { parentBrandId: 'brand-2' },
        { parentOrgId: 'org-2' },
        { parentType: 'ORGANIZATION' },
        { userId: 'customer-1' },
      ].map((values): [string, string[], Damage] => [
        `an asset with ${JSON.stringify(values)}`,
        [ASSET],
        (row) => Object.assign(row.asset, values),
      ]),
      ['no article', [ARTICLE], () => delete preparation().articleId],
      ['a deleted article', [ARTICLE], (row) => remove(row.article)],
      ...[
        { brandId: 'brand-2' },
        { category: 'post' },
        { organizationId: 'org-2' },
        { publishedAt: NOW },
        { scope: 'USER' },
        { status: 'PUBLISHED' },
        { userId: 'customer-1' },
      ].map((values): [string, string[], Damage] => [
        `an article with ${JSON.stringify(values)}`,
        [ARTICLE],
        (row) => Object.assign(row.article, values),
      ]),
      [
        'a starter still being written',
        [STARTER],
        () =>
          Object.assign(preparation(), { generation: { status: 'running' } }),
      ],
      [
        'an archived account',
        ['Account is archived'],
        (row) => Object.assign(row.account, { status: 'ARCHIVED' }),
      ],
    ])('is blocked by %s', async (_, blockers, damage) => {
      damage(world);

      const { alone, other } = await readiness();

      expect(alone).toMatchObject({ blockers, ready: false });
      expect(other.ready).toBe(true);
    });

    it('does not count held credits as available', async () => {
      Object.assign(world.wallet, { balance: 600, heldAmount: 150 });

      expect((await readiness()).alone).toMatchObject({
        availableCredits: 450,
        blockers: expect.arrayContaining([CREDITS]),
      });
    });

    it('accepts a finished starter', async () => {
      preparation().generation = { status: 'completed' };

      expect((await readiness()).alone.ready).toBe(true);
    });

    it.each(['organizationId', 'brandId', 'customerUserId'] as const)(
      'needs the %s of the account',
      async (field) => {
        world.account[field] = null;

        const { alone, other } = await readiness();

        expect(alone).toEqual({
          availableCredits: 0,
          blockers: ['Repair workspace resources'],
          ready: false,
        });
        expect(other.ready).toBe(true);
        expect(
          await warmupReadinessBatch(world.client, [world.account]),
        ).toEqual([alone]);
      },
    );
  });

  describe('the claim', () => {
    const claim = (invitation = 'invite-1', user = 'customer-1') =>
      claimWarmupWorkspace(world.client, invitation, 'org-1', user);

    it('hands the workspace to the customer and shuts the operator out', async () => {
      const before = world.outside();
      world.wallet.balance = 460;

      expect(await claim()).toBe('/org-1/brand-1');

      expect(world.locks).toEqual(['warmup:warmup-1']);
      expect(world.wallet.balance).toBe(500);
      expect(world.table('creditTransaction').slice(2)).toEqual([
        expect.objectContaining({
          actorUserId: 'operator',
          amount: 40,
          idempotencyKey: 'warmup:warmup-1:claim-reconciliation',
          source: 'warmup-preparation',
        }),
      ]);
      expect(world.customerMember).toMatchObject({
        currentBrandId: 'brand-1',
        isActive: true,
        roleId: 'role-admin',
        roleKey: 'admin',
      });
      expect(world.operatorMember).toMatchObject({
        isActive: false,
        roleKey: 'creator',
      });
      expect(world.organization.onboardingCompleted).toBe(true);
      expect(world.settings.isFirstLogin).toBe(false);
      expect(world.userSettings.isFirstLogin).toBe(false);
      expect(world.customer).toMatchObject({
        lastUsedOrganizationId: 'org-1',
        onboardingCompletedAt: NOW,
      });
      expect(world.account).toMatchObject({
        auditEvents: [
          {
            actorUserId: 'customer-1',
            message:
              'Customer claimed workspace; operator operator preparation access removed.',
            timestamp: NOW.toISOString(),
          },
        ],
        diagnostics: {
          preparation: {
            assetId: 'asset-1',
            claimedAt: NOW.toISOString(),
          },
          steps: [],
        },
        status: 'CLAIMED',
      });
      expect(world.outside()).toEqual(before);
    });

    it('marks the private links of this workspace claimed, and no other', async () => {
      const link = (id: string, organizationId: string, accountId: string) =>
        world.table('contentPreview').push({
          claimedAt: null,
          id,
          isDeleted: false,
          organizationId,
          warmupAccountId: accountId,
        });
      link('link-1', 'org-1', 'warmup-1');
      link('link-2', 'org-2', 'warmup-2');

      await claim();

      expect(world.table('contentPreview')).toEqual([
        expect.objectContaining({
          claimedAt: NOW,
          claimedByUserId: 'customer-1',
        }),
        expect.objectContaining({ claimedAt: null }),
      ]);
    });

    it('gives the admin role, whatever other roles there are', async () => {
      world.table('role').unshift({ id: 'role-x', isDeleted: false, key: 'x' });

      await claim();

      expect(world.customerMember.roleId).toBe('role-admin');
    });

    it('tells the customer what still blocks the claim', async () => {
      remove(world.article);

      await expect(claim()).rejects.toMatchObject({
        response: {
          blockers: ['Prepare one private LinkedIn article draft'],
        },
      });
    });

    it('leaves credits above the grant alone', async () => {
      world.wallet.balance = 620;

      await claim();

      expect(world.wallet.balance).toBe(620);
      expect(world.table('creditTransaction')).toHaveLength(2);
    });

    it('keeps an operator who claims their own warm-up', async () => {
      world.account.operatorUserId = 'customer-1';
      world.asset.userId = 'customer-1';
      world.article.userId = 'customer-1';

      await claim();

      expect(world.customerMember.isActive).toBe(true);
    });

    it('ignores an invitation that is no warm-up', async () => {
      const before = structuredClone(world.account);

      expect(await claim('invite-x')).toBeUndefined();
      expect(await claim('invite-2', 'customer-2')).toBeUndefined();
      remove(world.other.account);

      expect(world.account).toEqual(before);
      expect(world.locks).toEqual([]);
    });

    it.each<[string, string, () => unknown]>([
      ['another customer', 'does not match', () => claim('invite-1', 'thief')],
      [
        'an archived account',
        'does not match',
        () => {
          world.account.status = 'ARCHIVED';
          return claim();
        },
      ],
      [
        'credits still held',
        'needs operator repair',
        () => {
          Object.assign(world.wallet, { balance: 460, heldAmount: 5 });
          return claim();
        },
      ],
      [
        'a missing starter',
        'needs operator repair',
        () => {
          remove(world.article);
          return claim();
        },
      ],
      [
        'a missing admin role',
        'Admin role is unavailable',
        () => {
          remove(world.table('role')[0]);
          return claim();
        },
      ],
    ])('is refused for %s', async (_, message, attempt) => {
      await expect(attempt()).rejects.toThrow(message);

      expect(world.table('creditTransaction')).toHaveLength(2);
      expect(world.customerMember.isActive).toBe(false);
      expect(world.operatorMember.isActive).toBe(true);
      expect(world.account.status).not.toBe('CLAIMED');
    });
  });
});
