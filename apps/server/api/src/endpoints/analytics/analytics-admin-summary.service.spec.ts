import { runWithActionOrigin } from '@api/action-origin/action-origin.context';
import {
  IN_APP_CALLERS,
  OUTSIDE_CALLERS,
} from '@api/action-origin/youtube-app-only.testing';
import { rowsMatchingPlatformWhere } from '@api/action-origin/youtube-rows.testing';
import { AnalyticsAdminSummaryService } from '@api/endpoints/analytics/analytics-admin-summary.service';
import { BotStatus, WorkflowStatus } from '@genfeedai/contracts';

describe('AnalyticsAdminSummaryService', () => {
  const configService = { get: vi.fn() };
  const botsService = { findAll: vi.fn() };
  const brandsService = { findAll: vi.fn() };
  const ingredientsService = { findAll: vi.fn() };
  const modelsService = { findAll: vi.fn() };
  const organizationsService = { findAll: vi.fn() };
  const postsService = { findAll: vi.fn() };
  const subscriptionsService = { findAll: vi.fn() };
  const usersService = { findAll: vi.fn() };
  const workflowsService = { findAll: vi.fn() };
  const service = new AnalyticsAdminSummaryService(
    configService as never,
    botsService as never,
    brandsService as never,
    ingredientsService as never,
    modelsService as never,
    organizationsService as never,
    postsService as never,
    subscriptionsService as never,
    usersService as never,
    workflowsService as never,
  );

  beforeEach(() => {
    vi.resetAllMocks();
    configService.get.mockReturnValue('');
    botsService.findAll.mockResolvedValue({ total: 1 });
    brandsService.findAll.mockResolvedValue({ total: 3 });
    ingredientsService.findAll
      .mockResolvedValueOnce({ total: 5 })
      .mockResolvedValueOnce({ total: 9 });
    modelsService.findAll.mockResolvedValue({ total: 10 });
    organizationsService.findAll.mockResolvedValue({ total: 6 });
    postsService.findAll
      .mockResolvedValueOnce({ total: 12 })
      .mockResolvedValueOnce({ total: 7 });
    subscriptionsService.findAll.mockResolvedValue({ total: 4 });
    usersService.findAll.mockResolvedValue({ totalDocs: 8 });
    workflowsService.findAll.mockResolvedValue({ total: 2 });
  });

  it('aggregates and projects the established admin summary contract', async () => {
    const result = await service.getSummary({ limit: 25, page: 2 });

    expect(result).toEqual({
      activeBots: 1,
      activeWorkflows: 2,
      monthlyGrowth: 0,
      pendingPosts: 7,
      recentActivities: 0,
      totalBrands: 3,
      totalCredentialsConnected: 0,
      totalCredits: 0,
      totalImages: 9,
      totalModels: 10,
      totalOrganizations: 6,
      totalPosts: 12,
      totalSubscriptions: 4,
      totalUsers: 8,
      totalVideos: 5,
      totalViews: 0,
      viewsGrowth: 0,
    });

    const options = expect.objectContaining({
      customLabels: expect.any(Object),
      limit: 25,
      page: 2,
      pagination: true,
    });
    // Totals never count soft-deleted rows.
    for (const service of [subscriptionsService, usersService, brandsService]) {
      expect(service.findAll).toHaveBeenCalledWith(
        { where: { isDeleted: false } },
        options,
      );
    }
    expect(postsService.findAll.mock.calls[0]?.[0]).toEqual({
      where: { isDeleted: false },
    });
    expect(organizationsService.findAll).toHaveBeenCalledWith(
      { where: { isDeleted: false } },
      options,
    );
    expect(workflowsService.findAll).toHaveBeenCalledWith(
      { where: { isDeleted: false, status: WorkflowStatus.ACTIVE } },
      options,
    );
    expect(botsService.findAll).toHaveBeenCalledWith(
      { where: { isDeleted: false, status: BotStatus.ACTIVE } },
      options,
    );
    expect(modelsService.findAll).toHaveBeenCalledWith(
      { where: { isDeleted: false } },
      options,
    );
    expect(postsService.findAll.mock.calls[1]?.[0]).toEqual({
      where: {
        isDeleted: false,
        targetExecutionState: 'publishing',
      },
    });
    expect(botsService.findAll.mock.calls[0]?.[0]?.where).not.toHaveProperty(
      'enabled',
    );
  });

  it('leaves the internal, demo and system organizations out of the organization total', async () => {
    configService.get.mockReturnValue(
      ' org_internal, org_demo ,,genfeed-public-tools',
    );

    await service.getSummary({});

    expect(configService.get).toHaveBeenCalledWith(
      'POSTHOG_INTERNAL_ORGANIZATION_IDS',
    );
    expect(organizationsService.findAll.mock.calls[0]?.[0]).toEqual({
      where: {
        id: { notIn: ['org_internal', 'org_demo', 'genfeed-public-tools'] },
        isDeleted: false,
      },
    });
  });

  it('preserves zero fallbacks for missing or malformed totals', async () => {
    botsService.findAll.mockResolvedValueOnce(undefined);
    brandsService.findAll.mockResolvedValueOnce({ total: '3' });
    ingredientsService.findAll
      .mockReset()
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ totalDocs: Number.NaN });
    modelsService.findAll.mockResolvedValueOnce({});
    organizationsService.findAll.mockResolvedValueOnce({ totalDocs: 6 });
    postsService.findAll
      .mockReset()
      .mockResolvedValueOnce({ totalDocs: 12 })
      .mockResolvedValueOnce({ totalDocs: 7 });
    subscriptionsService.findAll.mockResolvedValueOnce({ total: 4 });
    usersService.findAll.mockResolvedValueOnce({ totalDocs: 8 });
    workflowsService.findAll.mockResolvedValueOnce({ total: 2 });

    await expect(service.getSummary({})).resolves.toMatchObject({
      activeBots: 0,
      pendingPosts: 7,
      totalBrands: 0,
      totalImages: Number.NaN,
      totalModels: 0,
      totalOrganizations: 6,
      totalPosts: 12,
      totalVideos: 0,
    });
  });

  it.each([
    ...OUTSIDE_CALLERS.map(
      ([name, origin]) => [name, origin, ['tiktok', null]] as const,
    ),
    ...IN_APP_CALLERS.map(
      ([name, origin]) => [name, origin, ['youtube', 'tiktok', null]] as const,
    ),
  ])('counts the posts %s may see', async (_caller, origin, expected) => {
    await runWithActionOrigin(origin, () => service.getSummary({}));
    expect(postsService.findAll).toHaveBeenCalledTimes(2);
    for (const [{ where }] of postsService.findAll.mock.calls) {
      expect(
        rowsMatchingPlatformWhere(
          [{ platform: 'youtube' }, { platform: 'tiktok' }, { platform: null }],
          where,
        ).map((row) => row.platform),
      ).toEqual(expected);
    }
  });
});
