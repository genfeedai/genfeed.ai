vi.mock('@genfeedai/prisma', async () => {
  const { canonicalPrismaMock } = await import(
    '@api/shared/testing/prisma-mock'
  );
  return canonicalPrismaMock();
});

import {
  SOCIAL_OWN_ACCOUNT_RESYNC_MAX_SOURCES_PER_RUN,
  SocialSourceOwnAccountResyncWorkflowService,
} from '@api/collections/social-sources/services/social-source-own-account-resync-workflow.service';
import { SOCIAL_SOURCE_OWN_ACCOUNT_RESYNC_ACTION_IDS } from '@api/collections/social-sources/services/social-source-own-account-resync-workflow-definition';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import { SourceCollectionFailedException } from '@api/services/source-collector/source-collection-failed.exception';
import {
  createInMemoryPrisma,
  createInMemoryTables,
} from '@api/shared/testing/in-memory-tables';
import { createMockLogger } from '@libs/logger/logger.mock';
import { asPrismaService } from '@libs/prisma/prisma.mock';

describe('SocialSourceOwnAccountResyncWorkflowService', () => {
  const logger = createMockLogger();
  const queue = { queueSystemWorkflow: vi.fn() };
  const runner = {
    registerAction: vi.fn(),
    registerWorkflow: vi.fn(),
  };
  const socialSource = {
    findFirst: vi.fn(),
    findMany: vi.fn(),
  };
  const prisma = asPrismaService({ socialSource });
  const socialSourcesService = {
    resyncOwnAccount: vi.fn(),
    syncSource: vi.fn(),
  };

  let service: SocialSourceOwnAccountResyncWorkflowService;

  beforeEach(() => {
    vi.clearAllMocks();
    queue.queueSystemWorkflow.mockResolvedValue('job-1');
    service = new SocialSourceOwnAccountResyncWorkflowService(
      prisma,
      socialSourcesService as never,
      queue as never,
      runner as never,
      logger,
    );
  });

  describe('discoverDueSources', () => {
    it('bounds the query to the configured max sources per run', async () => {
      socialSource.findMany.mockResolvedValue([]);

      await service.discoverDueSources();

      expect(socialSource.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          take: SOCIAL_OWN_ACCOUNT_RESYNC_MAX_SOURCES_PER_RUN,
          where: expect.objectContaining({
            isActive: true,
            isDeleted: false,
            OR: [
              expect.objectContaining({
                platform: 'youtube',
                sourceType: 'account',
                handle: {
                  in: expect.arrayContaining(['UCGmOuk25_FgwkH2HRAJIfqQ']),
                },
                OR: [
                  { lastSyncedAt: null },
                  { lastSyncedAt: { lte: expect.any(Date) } },
                ],
              }),
              expect.objectContaining({
                credential: {
                  is: { dataDeletionDueAt: null, isDeleted: false },
                },
                sourceType: 'own-account',
              }),
            ],
          }),
        }),
      );
    });

    it('leaves out sources whose login or brand is deleted or lost its access, until the account is connected again', async () => {
      const tables = createInMemoryTables({
        relations: {
          socialSource: {
            brand: { from: 'brandId', table: 'brand', to: 'id' },
            credential: { from: 'credentialId', table: 'credential', to: 'id' },
          },
        },
      });
      const scope = { organizationId: 'org-1', userId: 'user-1' };
      tables.insert('brand', { ...scope, id: 'live-brand' });
      tables.insert('brand', { ...scope, id: 'gone-brand', isDeleted: true });
      tables.insert('credential', { ...scope, id: 'live-login' });
      tables.insert('credential', {
        ...scope,
        id: 'gone-login',
        isDeleted: true,
      });
      tables.insert('credential', {
        ...scope,
        dataDeletionDueAt: new Date('2027-01-26T12:00:00.000Z'),
        id: 'login-removed-at-google',
      });
      const addSource = (id: string, brandId: string, credentialId: string) =>
        tables.insert('socialSource', {
          ...scope,
          brandId,
          credentialId,
          id,
          isActive: true,
          lastSyncedAt: null,
          platform: 'twitter',
          sourceType: 'own-account',
        });
      addSource('connected', 'live-brand', 'live-login');
      const disconnected = addSource('login-gone', 'live-brand', 'gone-login');
      addSource('brand-gone', 'gone-brand', 'live-login');
      addSource('access-removed', 'live-brand', 'login-removed-at-google');
      const sweep = new SocialSourceOwnAccountResyncWorkflowService(
        asPrismaService(createInMemoryPrisma(tables) as object),
        socialSourcesService as never,
        queue as never,
        runner as never,
        logger,
      );
      const dueIds = async () =>
        (await sweep.discoverDueSources()).items
          .map(({ sourceId }) => sourceId)
          .sort();

      expect(await dueIds()).toEqual(['connected']);

      disconnected.credentialId = 'live-login';
      expect(await dueIds()).toEqual(['connected', 'login-gone']);
    });

    it('maps discovered rows into resync items', async () => {
      socialSource.findMany.mockResolvedValue([
        {
          brandId: 'brand-1',
          id: 'source-1',
          organizationId: 'org-1',
          userId: 'user-1',
        },
        {
          brandId: 'brand-2',
          id: 'source-2',
          organizationId: 'org-2',
          userId: 'user-2',
        },
      ]);

      const result = await service.discoverDueSources();

      expect(result).toEqual({
        items: [
          {
            brandId: 'brand-1',
            organizationId: 'org-1',
            sourceId: 'source-1',
            userId: 'user-1',
          },
          {
            brandId: 'brand-2',
            organizationId: 'org-2',
            sourceId: 'source-2',
            userId: 'user-2',
          },
        ],
      });
    });
  });

  describe('registered run action', () => {
    function runAction(input: Record<string, unknown>) {
      service.onModuleInit();
      const call = runner.registerAction.mock.calls.find(
        ([actionId]) =>
          actionId === SOCIAL_SOURCE_OWN_ACCOUNT_RESYNC_ACTION_IDS.RUN,
      );
      if (!call) {
        throw new Error('Resync run action was not registered');
      }
      const handler = call[1] as (params: {
        input: Record<string, unknown>;
      }) => Promise<unknown>;
      return handler({ input });
    }

    it('refreshes followed streamer uploads under the original brand scope', async () => {
      const request = {
        brandId: 'brand',
        organizationId: 'org',
        sourceId: 'src',
        userId: 'user',
      };
      socialSource.findFirst.mockResolvedValue({
        id: 'src',
        sourceType: 'account',
        platform: 'youtube',
        handle: 'UCGmOuk25_FgwkH2HRAJIfqQ',
      });
      socialSourcesService.syncSource.mockResolvedValue({
        count: 12,
        provider: 'app-api-key',
        rejectedCount: 0,
      });
      expect(await runAction({ request })).toMatchObject({
        importedCount: 12,
        sourceId: 'src',
      });
      expect(socialSourcesService.syncSource).toHaveBeenCalledWith(
        'src',
        request,
        { limit: 25 },
      );
      expect(socialSourcesService.resyncOwnAccount).not.toHaveBeenCalled();
    });

    it('resyncs one source through SocialSourcesService', async () => {
      socialSource.findFirst.mockResolvedValue({
        brandId: 'brand-1',
        credentialId: 'credential-1',
        id: 'source-1',
        organizationId: 'org-1',
      });
      socialSourcesService.resyncOwnAccount.mockResolvedValue({
        count: 3,
        posts: [],
        provider: 'app-bearer',
        rejectedCount: 0,
      });

      const result = await runAction({
        request: {
          brandId: 'brand-1',
          organizationId: 'org-1',
          sourceId: 'source-1',
          userId: 'user-1',
        },
      });

      expect(socialSourcesService.resyncOwnAccount).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'source-1' }),
      );
      expect(result).toEqual({
        importedCount: 3,
        provider: 'app-bearer',
        rejectedCount: 0,
        sourceId: 'source-1',
      });
    });

    it('lets one source failure surface without touching another source', async () => {
      socialSource.findFirst
        .mockResolvedValueOnce({
          brandId: 'brand-1',
          credentialId: 'credential-1',
          id: 'source-1',
          organizationId: 'org-1',
        })
        .mockResolvedValueOnce({
          brandId: 'brand-2',
          credentialId: 'credential-2',
          id: 'source-2',
          organizationId: 'org-2',
        });
      socialSourcesService.resyncOwnAccount
        .mockRejectedValueOnce(new Error('provider unavailable'))
        .mockResolvedValueOnce({
          count: 1,
          posts: [],
          provider: 'apify',
          rejectedCount: 0,
        });

      const failing = runAction({
        request: {
          brandId: 'brand-1',
          organizationId: 'org-1',
          sourceId: 'source-1',
          userId: 'user-1',
        },
      });
      await expect(failing).rejects.toThrow('provider unavailable');

      const succeeding = await runAction({
        request: {
          brandId: 'brand-2',
          organizationId: 'org-2',
          sourceId: 'source-2',
          userId: 'user-2',
        },
      });
      expect(succeeding).toEqual({
        importedCount: 1,
        provider: 'apify',
        rejectedCount: 0,
        sourceId: 'source-2',
      });
    });

    it('treats every collector rejecting the read as a handled skip', async () => {
      socialSource.findFirst.mockResolvedValue({
        brandId: 'brand-1',
        id: 'source-1',
        organizationId: 'org-1',
      });
      socialSourcesService.resyncOwnAccount.mockRejectedValue(
        new SourceCollectionFailedException(
          'All source collectors failed for youtube/@brand',
          [
            { provider: 'brand-oauth', reason: 'not_found' },
            { provider: 'app-api-key', reason: 'error' },
          ],
        ),
      );

      const result = await runAction({
        request: {
          brandId: 'brand-1',
          organizationId: 'org-1',
          sourceId: 'source-1',
          userId: 'user-1',
        },
      });

      expect(result).toEqual({
        failure: expect.stringContaining('All source collectors failed'),
        importedCount: 0,
        provider: null,
        rejectedCount: 0,
        sourceId: 'source-1',
      });
      expect(logger.error).not.toHaveBeenCalled();
    });

    it('treats an account that is gone as a handled skip', async () => {
      socialSource.findFirst.mockResolvedValue({
        brandId: 'brand-1',
        id: 'source-1',
        organizationId: 'org-1',
      });
      socialSourcesService.resyncOwnAccount.mockRejectedValue(
        new NotFoundException('Outlier account'),
      );

      const result = await runAction({
        request: {
          brandId: 'brand-1',
          organizationId: 'org-1',
          sourceId: 'source-1',
          userId: 'user-1',
        },
      });

      expect(result).toEqual(
        expect.objectContaining({ importedCount: 0, sourceId: 'source-1' }),
      );
      expect(logger.error).not.toHaveBeenCalled();
    });

    it('throws when the source is no longer available', async () => {
      socialSource.findFirst.mockResolvedValue(null);

      await expect(
        runAction({
          request: {
            brandId: 'brand-1',
            organizationId: 'org-1',
            sourceId: 'missing-source',
            userId: 'user-1',
          },
        }),
      ).rejects.toThrow(
        'Own-account source missing-source is not available for resync',
      );
      expect(socialSourcesService.resyncOwnAccount).not.toHaveBeenCalled();
    });
  });

  describe('enqueueSweep', () => {
    it('queues nothing and persists no execution when no source is due (#5634)', async () => {
      socialSource.findMany.mockResolvedValue([]);

      await expect(service.enqueueSweep()).resolves.toBeNull();

      expect(queue.queueSystemWorkflow).not.toHaveBeenCalled();
    });

    it('queues the sweep workflow with a deduped, hour-bucketed job id', async () => {
      const now = new Date('2026-09-07T12:34:00Z');
      socialSource.findMany.mockResolvedValue([
        {
          brandId: 'brand-1',
          id: 'source-1',
          organizationId: 'org-1',
          userId: 'user-1',
        },
      ]);

      await service.enqueueSweep(now);

      expect(queue.queueSystemWorkflow).toHaveBeenCalledWith(
        expect.objectContaining({
          canonicalId: 'social-source.own-account-resync',
          trigger: 'scheduled',
        }),
        expect.stringContaining('social-source-own-account-resync-'),
        expect.any(Object),
      );
    });
  });
});
