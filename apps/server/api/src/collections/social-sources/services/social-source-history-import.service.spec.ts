vi.mock('@genfeedai/prisma', async () => {
  const { canonicalPrismaMock } = await import(
    '@api/shared/testing/prisma-mock'
  );
  return canonicalPrismaMock();
});

import { runWithActionOrigin } from '@api/action-origin/action-origin.context';
import {
  IN_APP_CALLERS,
  OUTSIDE_CALLERS,
} from '@api/action-origin/youtube-app-only.testing';
import {
  SOCIAL_HISTORY_IMPORT_LIMIT,
  SOCIAL_HISTORY_IMPORT_WINDOW_DAYS,
  SocialSourceHistoryImportService,
} from '@api/collections/social-sources/services/social-source-history-import.service';
import {
  ActivityKey,
  SocialSourceHistoryImportStatus,
  SocialSourceType,
} from '@genfeedai/contracts';
import { createMockLogger } from '@libs/logger/logger.mock';
import { asPrismaService } from '@libs/prisma/prisma.mock';

describe('SocialSourceHistoryImportService', () => {
  const logger = createMockLogger();
  const activitiesService = { record: vi.fn() };
  const queue = { queueSystemWorkflow: vi.fn() };
  const credential = { findFirst: vi.fn() };
  const brand = { findFirst: vi.fn() };
  const socialSource = {
    create: vi.fn(),
    findFirst: vi.fn(),
    updateMany: vi.fn(),
  };
  const prisma = asPrismaService({
    brand,
    credential,
    socialSource,
  });

  const connectedCredential = {
    brandId: 'brand-1',
    externalAvatar: 'https://cdn/avatar.png',
    externalHandle: '@BrandHandle',
    externalId: 'ig-123',
    externalName: 'Brand',
    id: 'cred-1',
    isHistoryImportRequested: true,
    organizationId: 'org-1',
    platform: 'INSTAGRAM',
    userId: 'user-1',
    username: null,
  };

  let service: SocialSourceHistoryImportService;

  beforeEach(() => {
    vi.clearAllMocks();
    credential.findFirst.mockResolvedValue(connectedCredential);
    brand.findFirst.mockResolvedValue({ id: 'brand-1' });
    socialSource.findFirst.mockResolvedValue(null);
    socialSource.create.mockImplementation(async ({ data }) => ({
      id: 'source-1',
      ...data,
    }));
    activitiesService.record.mockResolvedValue({});
    queue.queueSystemWorkflow.mockResolvedValue('job-1');
    service = new SocialSourceHistoryImportService(
      prisma,
      activitiesService as never,
      queue as never,
      logger,
    );
  });

  it('creates an own-account source and queues the import after connect', async () => {
    const result = await service.scheduleForCredential({
      credentialId: 'cred-1',
      organizationId: 'org-1',
    });

    expect(result).toEqual({ sourceId: 'source-1', status: 'scheduled' });
    expect(socialSource.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        brandId: 'brand-1',
        credentialId: 'cred-1',
        handle: 'brandhandle',
        metadata: {
          historyImport: expect.objectContaining({
            credentialId: 'cred-1',
            status: SocialSourceHistoryImportStatus.SCHEDULED,
            windowDays: SOCIAL_HISTORY_IMPORT_WINDOW_DAYS,
          }),
        },
        organizationId: 'org-1',
        platform: 'instagram',
        sourceType: SocialSourceType.OWN_ACCOUNT,
        userId: 'user-1',
      }),
    });
    expect(queue.queueSystemWorkflow).toHaveBeenCalledWith(
      expect.objectContaining({
        canonicalId: 'social-source.history-import',
        inputValues: {
          request: expect.objectContaining({
            limit: SOCIAL_HISTORY_IMPORT_LIMIT,
            sourceId: 'source-1',
            windowDays: SOCIAL_HISTORY_IMPORT_WINDOW_DAYS,
          }),
        },
        organizationId: 'org-1',
        userId: 'user-1',
      }),
      'social-source-history-import-source-1',
      expect.any(Object),
    );
    expect(activitiesService.record).toHaveBeenCalledWith(
      expect.objectContaining({
        key: ActivityKey.SOCIAL_HISTORY_IMPORT_SCHEDULED,
        organizationId: 'org-1',
      }),
    );
  });

  it('skips and audits when the import was declined at connect', async () => {
    credential.findFirst.mockResolvedValue({
      ...connectedCredential,
      isHistoryImportRequested: false,
    });

    const result = await service.scheduleForCredential({
      credentialId: 'cred-1',
      organizationId: 'org-1',
    });

    expect(result).toEqual({
      skipReason: 'not_requested',
      status: 'skipped',
    });
    expect(socialSource.create).not.toHaveBeenCalled();
    expect(queue.queueSystemWorkflow).not.toHaveBeenCalled();
    expect(activitiesService.record).toHaveBeenCalledWith(
      expect.objectContaining({
        key: ActivityKey.SOCIAL_HISTORY_IMPORT_SKIPPED,
      }),
    );
  });

  it('imports by default when no choice was made at connect', async () => {
    credential.findFirst.mockResolvedValue({
      ...connectedCredential,
      isHistoryImportRequested: null,
    });

    const result = await service.scheduleForCredential({
      credentialId: 'cred-1',
      organizationId: 'org-1',
    });

    expect(result).toEqual({ sourceId: 'source-1', status: 'scheduled' });
  });

  it('imports on an explicit request even when declined at connect', async () => {
    credential.findFirst.mockResolvedValue({
      ...connectedCredential,
      isHistoryImportRequested: false,
    });

    const result = await service.scheduleForCredential({
      brandId: 'brand-1',
      credentialId: 'cred-1',
      isRequestedByUser: true,
      organizationId: 'org-1',
      userId: 'user-2',
    });

    expect(result).toEqual({ sourceId: 'source-1', status: 'scheduled' });
    expect(queue.queueSystemWorkflow).toHaveBeenCalledOnce();
  });

  it('refuses an account that belongs to another brand', async () => {
    const result = await service.scheduleForCredential({
      brandId: 'brand-2',
      credentialId: 'cred-1',
      isRequestedByUser: true,
      organizationId: 'org-1',
    });

    expect(result).toEqual({
      skipReason: 'credential_unavailable',
      status: 'skipped',
    });
    expect(queue.queueSystemWorkflow).not.toHaveBeenCalled();
  });

  it.each(['FACEBOOK', 'THREADS'])(
    'skips %s, which has no timeline collector',
    async (platform) => {
      credential.findFirst.mockResolvedValue({
        ...connectedCredential,
        platform,
      });

      const result = await service.scheduleForCredential({
        credentialId: 'cred-1',
        organizationId: 'org-1',
      });

      expect(result).toEqual({
        skipReason: 'unsupported_platform',
        status: 'skipped',
      });
      expect(queue.queueSystemWorkflow).not.toHaveBeenCalled();
    },
  );

  it('revives a tombstoned own-account source instead of duplicating it', async () => {
    const tombstone = {
      avatarUrl: null,
      brandId: 'brand-1',
      credentialId: 'cred-1',
      displayName: null,
      externalId: null,
      handle: 'brandhandle',
      id: 'source-9',
      isDeleted: true,
      metadata: { keep: true },
      organizationId: 'org-1',
    };
    socialSource.findFirst
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(tombstone)
      .mockResolvedValueOnce({ ...tombstone, isDeleted: false });

    const result = await service.scheduleForCredential({
      credentialId: 'cred-1',
      organizationId: 'org-1',
    });

    expect(result).toEqual({ sourceId: 'source-9', status: 'scheduled' });
    expect(socialSource.create).not.toHaveBeenCalled();
    expect(socialSource.updateMany).toHaveBeenCalledWith({
      data: expect.objectContaining({
        isActive: true,
        isDeleted: false,
        metadata: expect.objectContaining({
          historyImport: expect.objectContaining({
            status: SocialSourceHistoryImportStatus.SCHEDULED,
          }),
          keep: true,
        }),
      }),
      where: expect.objectContaining({
        id: 'source-9',
        isDeleted: true,
        organizationId: 'org-1',
      }),
    });
  });

  it('records completion counts on the source and as an activity', async () => {
    socialSource.updateMany.mockResolvedValue({ count: 1 });
    const source = {
      brandId: 'brand-1',
      credentialId: 'cred-1',
      handle: 'brandhandle',
      id: 'source-1',
      metadata: {
        historyImport: {
          credentialId: 'cred-1',
          requestedAt: '2026-09-06T00:00:00.000Z',
          status: SocialSourceHistoryImportStatus.RUNNING,
          windowDays: 90,
        },
      },
      organizationId: 'org-1',
      platform: 'instagram',
      userId: 'user-1',
    };

    await service.markCompleted(source as never, {
      importedCount: 42,
      provider: 'brand-oauth',
      rejectedCount: 1,
    });

    expect(socialSource.updateMany).toHaveBeenCalledWith({
      data: {
        metadata: {
          historyImport: expect.objectContaining({
            importedCount: 42,
            provider: 'brand-oauth',
            rejectedCount: 1,
            status: SocialSourceHistoryImportStatus.COMPLETED,
          }),
        },
      },
      where: expect.objectContaining({
        id: 'source-1',
        isDeleted: false,
        organizationId: 'org-1',
      }),
    });
    expect(activitiesService.record).toHaveBeenCalledWith(
      expect.objectContaining({
        key: ActivityKey.SOCIAL_HISTORY_IMPORT_COMPLETED,
        value: expect.stringContaining('"importedCount":42'),
      }),
    );
  });

  describe('a YouTube account', () => {
    const schedule = () =>
      service.scheduleForCredential({
        credentialId: 'cred-1',
        organizationId: 'org-1',
      });

    beforeEach(() => {
      credential.findFirst.mockResolvedValue({
        ...connectedCredential,
        platform: 'YOUTUBE',
      });
    });

    it.each(OUTSIDE_CALLERS)(
      'refuses %s a history import',
      async (_name, caller) => {
        await expect(
          runWithActionOrigin(caller, schedule),
        ).rejects.toMatchObject({ response: { code: 'youtube_app_only' } });
        expect(queue.queueSystemWorkflow).not.toHaveBeenCalled();
      },
    );

    it.each(IN_APP_CALLERS)('does not refuse %s', async (_name, caller) => {
      await expect(
        runWithActionOrigin(caller, schedule),
      ).resolves.toBeDefined();
    });
  });
});
