import type {
  AdminModelPricingReport,
  AdminModelPricingRow,
  IHarnessActivationReport,
  ISystemNotificationOverview,
} from '@genfeedai/contracts/interfaces';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  addOrganizationMember,
  approveModel,
  createOrganizationBrand,
  createWarmupAccount,
  fetchProviderModel,
  filterPricingRows,
  findMissingDiscordChannels,
  findMissingExternalPacks,
  findModelRow,
  findPendingVersion,
  findPricingFixTargets,
  fixModelPricing,
  grantOrganizationCredits,
  listOperatorKeys,
  mintOperatorKey,
  mintPartnerApiKey,
  parsePartnerKeyLevels,
  prepareWarmupAccount,
  readHarnessActivation,
  readNotificationStatus,
  readOnboardingDrafts,
  readOnboardingFunnel,
  readOrganizationAppsReport,
  readOrganizationBrand,
  readOrganizationCreditLedger,
  readOrganizationsReport,
  readOutputQuality,
  readPublishPipeline,
  readTrainingsReport,
  restoreProvider,
  retireModel,
  retireProvider,
  revokeOperatorKey,
  scanOrganizationBrand,
  seedArticles,
  seedTemplates,
  seedWorkflows,
  syncProviderPrices,
  updateOrganizationBrand,
} from '../../src/operations/admin';

const { adminDelete, adminPatch, adminPost, mockAdminGet } = vi.hoisted(() => ({
  adminDelete: vi.fn(),
  adminPatch: vi.fn(),
  adminPost: vi.fn(),
  mockAdminGet: vi.fn(),
}));

vi.mock('../../src/api/admin-client', () => ({
  adminDelete,
  adminGet: (path: string) => mockAdminGet(path),
  adminPatch,
  adminPost,
}));

vi.mock('../../src/api/json-api', () => ({
  extractPagination: (response: { pagination?: unknown }) => response.pagination,
  flattenCollection: <T>(response: { data: T[] }) => response.data,
  flattenSingle: <T>(response: { data: T }) => response.data,
}));

function row(overrides: Partial<AdminModelPricingRow>): AdminModelPricingRow {
  return {
    attentionLevel: null,
    id: 'model-1',
    isRateApprovalAvailable: false,
    key: 'owner/model',
    pending: null,
    provider: 'replicate',
    ...overrides,
  } as AdminModelPricingRow;
}

function report(rows: AdminModelPricingRow[]): AdminModelPricingReport {
  return { rows } as AdminModelPricingReport;
}

describe('operations/admin', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('reads the organization apps report through the admin session', async () => {
    const data = {
      generatedAt: '2026-10-17T00:00:00.000Z',
      organizations: [],
      pagination: { limit: 100, page: 1, pages: 1, total: 0 },
      releaseFlags: {},
    };
    mockAdminGet.mockResolvedValue({ data });

    await expect(readOrganizationAppsReport()).resolves.toEqual(data);
    expect(mockAdminGet).toHaveBeenCalledWith('/admin/organization-apps?page=1&limit=100');
  });

  it('walks every page of the organization apps report', async () => {
    const pageOf = (page: number, id: string) => ({
      data: {
        generatedAt: '2026-10-17T00:00:00.000Z',
        organizations: [{ id }],
        pagination: { limit: 100, page, pages: 2, total: 101 },
        releaseFlags: { release_clipper: true },
      },
    });
    mockAdminGet
      .mockResolvedValueOnce(pageOf(1, 'org_1'))
      .mockResolvedValueOnce(pageOf(2, 'org_2'));

    const result = await readOrganizationAppsReport();

    expect(result.organizations).toEqual([{ id: 'org_1' }, { id: 'org_2' }]);
    expect(result.releaseFlags).toEqual({ release_clipper: true });
    expect(mockAdminGet).toHaveBeenNthCalledWith(2, '/admin/organization-apps?page=2&limit=100');
  });

  it('asks for trainings once per organization and counts them by status', async () => {
    const pageOf = (page: number, pages: number, data: Array<Record<string, unknown>>) => ({
      data,
      pagination: { limit: 100, page, pages, total: 3 },
    });
    mockAdminGet
      .mockResolvedValueOnce({
        data: {
          generatedAt: '2026-10-29T00:00:00.000Z',
          organizations: [{ id: 'org_1' }, { id: 'org_2' }],
          pagination: { limit: 100, page: 1, pages: 1, total: 2 },
        },
      })
      .mockResolvedValueOnce(
        pageOf(1, 2, [
          {
            createdAt: '2026-10-01T00:00:00.000Z',
            id: 't1',
            label: 'Shayla',
            organization: 'org_1',
            status: 'completed',
          },
        ])
      )
      .mockResolvedValueOnce(
        pageOf(2, 2, [
          {
            createdAt: '2026-10-03T00:00:00.000Z',
            id: 't2',
            label: 'Mia',
            organization: { id: 'org_1' },
            status: 'failed',
          },
        ])
      )
      .mockResolvedValueOnce(
        pageOf(1, 1, [
          {
            createdAt: '2026-10-02T00:00:00.000Z',
            id: 't3',
            label: 'Zoe',
            organization: 'org_2',
            status: 'completed',
          },
        ])
      );

    const report = await readTrainingsReport();

    expect(report.total).toBe(3);
    expect(report.byStatus).toEqual({ completed: 2, failed: 1 });
    expect(report.trainings.map((training) => training.id)).toEqual(['t2', 't3', 't1']);
    expect(mockAdminGet).toHaveBeenNthCalledWith(
      2,
      '/trainings?organizationId=org_1&page=1&limit=100'
    );
    expect(mockAdminGet).toHaveBeenNthCalledWith(
      3,
      '/trainings?organizationId=org_1&page=2&limit=100'
    );
    expect(mockAdminGet).toHaveBeenNthCalledWith(
      4,
      '/trainings?organizationId=org_2&page=1&limit=100'
    );
  });

  it('walks every page of the organizations list and can include deleted ones', async () => {
    const pageOf = (page: number, id: string) => ({
      data: {
        generatedAt: '2026-10-26T00:00:00.000Z',
        organizations: [{ id }],
        pagination: { limit: 100, page, pages: 2, total: 101 },
      },
    });
    mockAdminGet
      .mockResolvedValueOnce(pageOf(1, 'org_1'))
      .mockResolvedValueOnce(pageOf(2, 'org_2'));

    const result = await readOrganizationsReport(true);

    expect(result.organizations).toEqual([{ id: 'org_1' }, { id: 'org_2' }]);
    expect(mockAdminGet).toHaveBeenNthCalledWith(
      1,
      '/admin/organizations?page=1&limit=100&includeDeleted=true'
    );
    expect(mockAdminGet).toHaveBeenNthCalledWith(
      2,
      '/admin/organizations?page=2&limit=100&includeDeleted=true'
    );
  });

  it('reads output quality for the requested window', async () => {
    mockAdminGet.mockResolvedValueOnce({ data: { windowDays: 14 } });

    const result = await readOutputQuality(14);

    expect(result).toEqual({ windowDays: 14 });
    expect(mockAdminGet).toHaveBeenCalledWith('/admin/output-quality?days=14');
  });

  it('reads the publish pipeline for the requested window', async () => {
    mockAdminGet.mockResolvedValueOnce({ data: { windowDays: 2 } });

    const result = await readPublishPipeline(2);

    expect(result).toEqual({ windowDays: 2 });
    expect(mockAdminGet).toHaveBeenCalledWith('/admin/publish-pipeline?days=2');
  });

  it('asks the publish pipeline for any review decision when requested', async () => {
    mockAdminGet.mockResolvedValueOnce({ data: { windowDays: 5 } });

    await readPublishPipeline(5, true);

    expect(mockAdminGet).toHaveBeenCalledWith('/admin/publish-pipeline?days=5&anyDecision=true');
  });

  it('reads the onboarding funnel for the requested window', async () => {
    mockAdminGet.mockResolvedValueOnce({ data: { windowDays: 7 } });

    const result = await readOnboardingFunnel(7);

    expect(result).toEqual({ windowDays: 7 });
    expect(mockAdminGet).toHaveBeenCalledWith('/admin/onboarding-funnel?days=7');
  });

  it('reads the onboarding drafts for the requested window and limit', async () => {
    mockAdminGet.mockResolvedValueOnce({ data: { runs: [], windowDays: 3 } });

    const result = await readOnboardingDrafts(3, 10);

    expect(result).toEqual({ runs: [], windowDays: 3 });
    expect(mockAdminGet).toHaveBeenCalledWith('/admin/onboarding-funnel/drafts?days=3&limit=10');
  });

  const rows = [
    row({ attentionLevel: 'red', id: 'a', key: 'a/red' }),
    row({ attentionLevel: 'orange', id: 'b', key: 'b/orange', provider: 'fal' }),
    row({ id: 'c', key: 'c/ok' }),
  ];

  it('keeps every row without a filter', () => {
    expect(filterPricingRows(report(rows), {})).toHaveLength(3);
  });

  it('keeps only rows that need an operator', () => {
    expect(
      filterPricingRows(report(rows), { isAttentionOnly: true }).map((candidate) => candidate.id)
    ).toEqual(['a', 'b']);
  });

  it('filters by attention level and provider', () => {
    expect(filterPricingRows(report(rows), { level: 'red' }).map((r) => r.id)).toEqual(['a']);
    expect(filterPricingRows(report(rows), { provider: 'fal' }).map((r) => r.id)).toEqual(['b']);
  });

  it('finds the pending version by id or key, only when approval is available', () => {
    const approvable = row({
      id: 'x',
      isRateApprovalAvailable: true,
      key: 'x/model',
      pending: { version: 'sha256:abc' } as AdminModelPricingRow['pending'],
    });
    const stale = row({
      id: 'y',
      isRateApprovalAvailable: false,
      pending: { version: 'sha256:def' } as AdminModelPricingRow['pending'],
    });
    const data = report([approvable, stale]);

    expect(findPendingVersion(data, 'x')).toBe('sha256:abc');
    expect(findPendingVersion(data, 'x/model')).toBe('sha256:abc');
    expect(findPendingVersion(data, 'y')).toBeUndefined();
    expect(findPendingVersion(data, 'missing')).toBeUndefined();
  });

  it('finds the rows a pricing fix acts on, by id or key', () => {
    const data = report([
      row({ attentionLevel: 'red', id: 'a', key: 'x/a' }),
      row({ attentionLevel: 'orange', id: 'b', key: 'x/b' }),
      row({ id: 'c', isRateApprovalAvailable: true, key: 'x/c' }),
      row({ id: 'd', key: 'x/d' }),
    ]);

    expect(findPricingFixTargets(data).map((entry) => entry.id)).toEqual(['a', 'b', 'c']);
    expect(findPricingFixTargets(data, ['x/c', 'a', 'd']).map((entry) => entry.id)).toEqual([
      'a',
      'c',
    ]);
  });

  describe('one-off triggers', () => {
    beforeEach(() => {
      adminPost.mockReset();
    });

    it('queues the provider price import and returns the queued jobs', async () => {
      adminPost.mockResolvedValue({ queued: [{ jobId: 'job-1', provider: 'fal' }] });

      await expect(syncProviderPrices('fal')).resolves.toEqual([
        { jobId: 'job-1', provider: 'fal' },
      ]);
      expect(adminPost).toHaveBeenCalledWith('/admin/model-pricing/sync', { provider: 'fal' });
    });

    it('posts the pricing fix for the given models, or for all when none', async () => {
      const result = { approved: [], changed: [], repaired: [], syncQueued: [], unresolved: [] };
      adminPost.mockResolvedValue(result);

      await expect(fixModelPricing(['m1'])).resolves.toBe(result);
      expect(adminPost).toHaveBeenCalledWith('/admin/model-pricing/fix', { modelIds: ['m1'] });
      await fixModelPricing();
      expect(adminPost).toHaveBeenLastCalledWith('/admin/model-pricing/fix', {});
    });

    it('finds a model row by id or by key', () => {
      const rows = report([row({ id: 'm1', key: 'openai/gpt-image-1.5' }), row({ id: 'm2' })]);

      expect(findModelRow(rows, 'openai/gpt-image-1.5')?.id).toBe('m1');
      expect(findModelRow(rows, 'm2')?.key).toBe('owner/model');
      expect(findModelRow(rows, 'missing')).toBeUndefined();
    });

    it('retires a model by patching its lifecycle', async () => {
      adminPatch.mockReset();
      adminPatch.mockResolvedValue({});

      await retireModel('model/with space');

      expect(adminPatch).toHaveBeenCalledWith('/models/model%2Fwith%20space', {
        lifecycle: 'RETIRED',
      });
    });

    it('queues Fetch now for one provider endpoint', async () => {
      adminPost.mockReset();
      adminPost.mockResolvedValue({ jobId: 'job-1' });
      const input = {
        category: 'video',
        endpoint: 'acme/new-video',
        provider: 'replicate' as const,
      };

      await expect(fetchProviderModel(input)).resolves.toEqual({ jobId: 'job-1' });
      expect(adminPost.mock.calls).toEqual([['/admin/model-pricing/fetch', input]]);
    });

    it('retires a provider as a dry run or for real, and restores it', async () => {
      adminPost.mockReset();
      adminPost.mockResolvedValue({ models: [] });

      await retireProvider('voyager', true);
      await retireProvider('voyager', false);
      await restoreProvider('voyager');

      expect(adminPost.mock.calls).toEqual([
        ['/admin/model-pricing/providers/voyager/retire', { isDryRun: true }],
        ['/admin/model-pricing/providers/voyager/retire', { isDryRun: false }],
        ['/admin/model-pricing/providers/voyager/restore'],
      ]);
    });

    it('approves a model through the registry review', async () => {
      adminPatch.mockReset();
      adminPatch.mockResolvedValue({});

      await approveModel('acme/new-video');

      expect(adminPatch.mock.calls).toEqual([
        ['/models/acme%2Fnew-video', { reviewStatus: 'approved' }],
      ]);
    });

    it('posts the article seed input as given', async () => {
      const summary = { brandId: 'b', created: 3, dryRun: true, organizationId: 'o', refreshed: 0 };
      adminPost.mockResolvedValue(summary);

      await expect(seedArticles({ dryRun: true, ownerEmail: 'a@b.co' })).resolves.toBe(summary);
      expect(adminPost).toHaveBeenCalledWith('/admin/seeds/articles', {
        dryRun: true,
        ownerEmail: 'a@b.co',
      });
    });

    it('posts the workflow seed input as given', async () => {
      const summary = { dryRun: false, skipped: 0, unchanged: 4, updated: 2 };
      adminPost.mockResolvedValue(summary);

      await expect(seedWorkflows({ allBrands: true, dryRun: false })).resolves.toBe(summary);
      expect(adminPost).toHaveBeenCalledWith('/admin/seeds/workflows', {
        allBrands: true,
        dryRun: false,
      });
    });
  });

  describe('seedTemplates', () => {
    it('posts the dry-run flag to the templates seed', async () => {
      const summary = { dryRun: true, keys: ['content.video.default'], unchanged: 3, written: 1 };
      adminPost.mockResolvedValue(summary);

      await expect(seedTemplates({ dryRun: true })).resolves.toBe(summary);
      expect(adminPost).toHaveBeenCalledWith('/admin/seeds/templates', { dryRun: true });
    });
  });

  describe('notification status', () => {
    function status(missingChannels: string[] | null): ISystemNotificationOverview {
      return {
        configuration: {
          discord:
            missingChannels === null
              ? null
              : { isBotConfigured: true, isBotReady: true, missingChannels },
          enabled: true,
          eventTypes: ['user.created'],
          recordingEnabled: true,
          transportConfigured: true,
        },
        deliveries: [],
        destinations: [],
        id: 'system-notifications',
        observedSignups: 25,
        signupObservationStart: null,
      };
    }

    it('reads the overview from the admin route', async () => {
      const overview = status([]);
      mockAdminGet.mockResolvedValueOnce({ data: overview });
      await expect(readNotificationStatus()).resolves.toEqual(overview);
      expect(mockAdminGet).toHaveBeenCalledWith('/admin/system-notifications');
    });

    it('lists the channels the API reports without a channel ID', () => {
      expect(findMissingDiscordChannels(status(['deployments', 'users']))).toEqual([
        'deployments',
        'users',
      ]);
    });

    it('checks only the channels asked for', () => {
      const overview = status(['deployments']);
      expect(findMissingDiscordChannels(overview, ['users', 'posts'])).toEqual([]);
      expect(findMissingDiscordChannels(overview, ['deployments', 'posts'])).toEqual([
        'deployments',
      ]);
    });

    it('reports nothing missing when the API gave no Discord status', () => {
      expect(findMissingDiscordChannels(status(null))).toEqual([]);
    });
  });

  describe('harness activation', () => {
    const activation: IHarnessActivationReport = {
      builtInPackIds: ['core-baseline', 'platform-x'],
      external: [
        { packId: 'brand-pack', packVersion: '0.2.0', specifier: 'private-pack', state: 'loaded' },
      ],
      generatedAt: '2026-10-27T14:00:00.000Z',
      packs: [
        { id: 'core-baseline', version: '1.0.0' },
        { id: 'platform-x', version: '1.0.0' },
        { id: 'brand-pack', version: '0.2.0' },
      ],
    };

    it('reads the activation report from the admin route', async () => {
      mockAdminGet.mockResolvedValueOnce({ data: activation });
      await expect(readHarnessActivation()).resolves.toEqual(activation);
      expect(mockAdminGet).toHaveBeenCalledWith('/admin/harness/activation');
    });

    it('passes when every expected pack loaded from an external pack', () => {
      expect(findMissingExternalPacks(activation, ['brand-pack'])).toEqual([]);
    });

    it('does not count a built-in pack as an activated external pack', () => {
      expect(findMissingExternalPacks(activation, ['platform-x', 'other-pack'])).toEqual([
        'platform-x',
        'other-pack',
      ]);
    });

    it('does not count an external pack that failed to load', () => {
      const failed: IHarnessActivationReport = {
        ...activation,
        external: [{ specifier: 'private-pack', state: 'unresolvable' }],
      };
      expect(findMissingExternalPacks(failed, ['brand-pack'])).toEqual(['brand-pack']);
    });
  });

  describe('organization credit ledger', () => {
    it('reads one organization ledger window through the admin session', async () => {
      mockAdminGet.mockResolvedValue({
        data: [{ amount: -1, createdAt: '2026-10-27T07:41:00.000Z', id: 'tx-1' }],
      });

      const entries = await readOrganizationCreditLedger('org/1', {
        from: '2026-10-27T07:00:00.000Z',
        limit: 50,
        to: '2026-10-27T08:30:00.000Z',
      });

      expect(mockAdminGet).toHaveBeenCalledWith(
        '/admin/organizations/org%2F1/credits/ledger?from=2026-10-27T07%3A00%3A00.000Z&to=2026-10-27T08%3A30%3A00.000Z&limit=50'
      );
      expect(entries).toEqual([{ amount: -1, createdAt: '2026-10-27T07:41:00.000Z', id: 'tx-1' }]);
    });
  });

  describe('organization operator writes', () => {
    it('grants credits to an organization through the admin session', async () => {
      adminPost.mockResolvedValue({
        data: { balance: 500, creditsGranted: 500, expiresAt: null, organizationId: 'org/1' },
      });

      const grant = await grantOrganizationCredits('org/1', {
        amount: 500,
        reason: 'Customer setup',
      });

      expect(adminPost).toHaveBeenCalledWith('/admin/organizations/org%2F1/credits', {
        amount: 500,
        reason: 'Customer setup',
      });
      expect(grant.balance).toBe(500);
    });

    it('mints a partner key in the given organization and returns the plain key', async () => {
      adminPost.mockResolvedValue({
        data: {
          allowedBrandIds: null,
          apiKeyId: 'key-1',
          defaultBrandId: null,
          expiresAt: null,
          key: 'gf_live_partner',
          label: 'Partner app',
          organizationId: 'org/1',
          scopes: ['images:read', 'brands:read'],
          userId: 'owner-1',
        },
      });

      const minted = await mintPartnerApiKey('org/1', { label: 'Partner app' });

      expect(adminPost).toHaveBeenCalledWith('/admin/organizations/org%2F1/api-keys', {
        label: 'Partner app',
      });
      expect(minted.key).toBe('gf_live_partner');
    });

    it('mints, lists and revokes operator keys through the operator-key routes', async () => {
      const summary = { access: 'read', id: 'key-1', label: 'Grok' };
      adminPost.mockResolvedValue({ data: { ...summary, key: 'gf_live_operator' } });
      mockAdminGet.mockResolvedValue({ data: [summary] });

      const minted = await mintOperatorKey({ allowedIps: ['203.0.113.7'], label: 'Grok' });
      const listed = await listOperatorKeys();
      await revokeOperatorKey('key/1');

      expect(adminPost).toHaveBeenCalledWith('/admin/operator-keys', {
        allowedIps: ['203.0.113.7'],
        label: 'Grok',
      });
      expect(minted.key).toBe('gf_live_operator');
      expect(mockAdminGet).toHaveBeenCalledWith('/admin/operator-keys');
      expect(listed).toEqual([summary]);
      expect(adminDelete).toHaveBeenCalledWith('/admin/operator-keys/key%2F1');
    });

    it('parses resource=level pairs for a partner key', () => {
      expect(parsePartnerKeyLevels(['images=write', ' brands = read '])).toEqual({
        brands: 'read',
        images: 'write',
      });
    });

    it.each(['images', 'images=admin', 'analytics=write', 'posts=write'])(
      'rejects the partner key level %s',
      (pair) => {
        expect(() => parsePartnerKeyLevels([pair])).toThrow(/Invalid --level/);
      }
    );

    it('adds a member to the given organization without an invitation', async () => {
      adminPost.mockResolvedValue({
        data: {
          isMemberCreated: true,
          isUserCreated: true,
          memberId: 'member-1',
          organizationId: 'org-1',
          roleKey: 'admin',
          userId: 'user-1',
        },
      });

      const added = await addOrganizationMember('org-1', {
        email: 'design@example.com',
        roleKey: 'admin',
      });

      expect(adminPost).toHaveBeenCalledWith('/admin/organizations/org-1/members', {
        email: 'design@example.com',
        roleKey: 'admin',
      });
      expect(added.memberId).toBe('member-1');
    });

    it('creates a brand inside the given organization', async () => {
      adminPost.mockResolvedValue({
        data: { id: 'brand-1', label: 'Gobl', organizationId: 'org-1', slug: 'gobl' },
      });

      const brand = await createOrganizationBrand('org-1', { label: 'Gobl' });

      expect(adminPost).toHaveBeenCalledWith('/admin/organizations/org-1/brands', {
        label: 'Gobl',
      });
      expect(brand.slug).toBe('gobl');
    });

    it('reads and updates the kit fields of a brand in any organization', async () => {
      mockAdminGet.mockResolvedValue({
        data: { id: 'brand-1', label: 'Show', organizationId: 'org-1', slug: 'show' },
      });
      expect((await readOrganizationBrand('org-1', 'brand-1')).slug).toBe('show');
      expect(mockAdminGet).toHaveBeenCalledWith('/admin/organizations/org-1/brands/brand-1');

      adminPatch.mockResolvedValue({ data: { id: 'brand-1', label: 'Show' } });
      await updateOrganizationBrand('org-1', 'brand-1', {
        watermarkPosition: 'top-right',
        watermarkText: null,
      });
      expect(adminPatch).toHaveBeenCalledWith('/admin/organizations/org-1/brands/brand-1', {
        watermarkPosition: 'top-right',
        watermarkText: null,
      });
    });

    it('scans a url into the brand kit of the given brand', async () => {
      adminPost.mockResolvedValue({
        data: { brandId: 'brand-1', organizationId: 'org-1', scrapeStatus: 'scraped' },
      });

      const scan = await scanOrganizationBrand('org-1', 'brand-1', 'https://www.gobl.world/');

      expect(adminPost).toHaveBeenCalledWith('/admin/organizations/org-1/brands/brand-1/scan', {
        url: 'https://www.gobl.world/',
      });
      expect(scan.scrapeStatus).toBe('scraped');
    });

    it('creates and prepares warm-up accounts without any invitation route', async () => {
      adminPost.mockResolvedValue({ data: { id: 'warm-1' } });

      await createWarmupAccount({
        brandName: 'northwind.example',
        leadEmail: 'owner@northwind.example',
        organizationName: 'Northwind Studio',
      });
      await prepareWarmupAccount('warm-1', { action: 'fund', amount: 500, reason: 'Setup' });

      expect(adminPost).toHaveBeenNthCalledWith(1, '/admin/warmup-accounts', {
        brandName: 'northwind.example',
        leadEmail: 'owner@northwind.example',
        organizationName: 'Northwind Studio',
      });
      expect(adminPost).toHaveBeenNthCalledWith(2, '/admin/warmup-accounts/warm-1/prepare', {
        action: 'fund',
        amount: 500,
        reason: 'Setup',
      });
    });

    it('sends the reviewed asset candidate and prompt with starter-content', async () => {
      adminPost.mockResolvedValue({ data: { id: 'warm-1', type: 'warmup-accounts' } });

      await prepareWarmupAccount('warm-1', {
        action: 'starter-content',
        assetCandidateId: 'banner:2',
        prompt: 'Bold launch visual',
      });

      expect(adminPost).toHaveBeenCalledWith('/admin/warmup-accounts/warm-1/prepare', {
        action: 'starter-content',
        assetCandidateId: 'banner:2',
        prompt: 'Bold launch visual',
      });
    });

    it('sends per-field context decisions with apply-context', async () => {
      adminPost.mockResolvedValue({ data: { id: 'warm-1', type: 'warmup-accounts' } });

      await prepareWarmupAccount('warm-1', {
        action: 'apply-context',
        contextDecisions: {
          fields: { description: { action: 'accept', value: 'Public description' } },
        },
      });

      expect(adminPost).toHaveBeenCalledWith('/admin/warmup-accounts/warm-1/prepare', {
        action: 'apply-context',
        contextDecisions: {
          fields: { description: { action: 'accept', value: 'Public description' } },
        },
      });
    });
  });
});
