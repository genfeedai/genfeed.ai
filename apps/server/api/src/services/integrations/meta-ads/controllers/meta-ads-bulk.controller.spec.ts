import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import type { CreativeSource } from '@api/collections/ad-bulk-upload-jobs/schemas/ad-bulk-upload-job.schema';
import { AdBulkUploadJobsService } from '@api/collections/ad-bulk-upload-jobs/services/ad-bulk-upload-jobs.service';
import { RolesGuard } from '@api/helpers/guards/roles/roles.guard';
import type { ServerPrisma } from '@api/server.dependencies';
import { MetaAdsBulkController } from '@api/services/integrations/meta-ads/controllers/meta-ads-bulk.controller';
import { AdBulkUploadService } from '@api/services/integrations/meta-ads/services/ad-bulk-upload.service';
import { testId } from '@helpers/testing/test-id.helper';
import { createMockLogger } from '@libs/logger/logger.mock';
import { LoggerService } from '@libs/logger/logger.service';
import { Test, type TestingModule } from '@nestjs/testing';

describe('MetaAdsBulkController workflow dispatch', () => {
  let controller: MetaAdsBulkController;
  let adBulkUploadService: { createBulkUpload: ReturnType<typeof vi.fn> };

  const organizationId = testId('org');
  const userId = testId('user');
  const credentialId = testId('credential');

  const mockUser = {
    organizationId,
    userId,
  } as unknown as User;

  const rows = [
    { data: { receipt: 'private' }, id: 'draft' },
    { data: { status: 'completed' }, id: 'done' },
    { data: {}, id: 'empty' },
    { data: null, id: 'null' },
  ];

  const body = {
    adAccountId: 'act_123',
    adSetId: 'adset_1',
    bodyCopies: ['Body'],
    campaignId: 'camp_1',
    creativeSource: 'manual-upload' as CreativeSource,
    credentialId,
    headlines: ['Headline'],
    images: ['image-1'],
    linkUrl: 'https://example.com',
    videos: [] as string[],
  };

  beforeEach(async () => {
    vi.clearAllMocks();

    adBulkUploadService = {
      createBulkUpload: vi.fn().mockResolvedValue({
        jobId: 'bulk-job-1',
        workflowJobId: 'workflow-job-1',
      }),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        MetaAdsBulkController,
        {
          provide: AdBulkUploadJobsService,
          // The real service over fake rows, so stored shapes pass through it.
          useValue: new AdBulkUploadJobsService(
            {
              adBulkUploadJob: {
                findFirst: async ({ where }: { where: { id: string } }) =>
                  rows.find((row) => row.id === where.id) ?? null,
                findMany: async () => rows,
              },
            } as unknown as Pick<ServerPrisma, 'adBulkUploadJob'>,
            createMockLogger(),
          ),
        },
        { provide: AdBulkUploadService, useValue: adBulkUploadService },
        { provide: LoggerService, useValue: { error: vi.fn(), log: vi.fn() } },
      ],
    })
      .overrideGuard(RolesGuard)
      .useValue({ canActivate: () => true })
      .compile();

    controller = module.get(MetaAdsBulkController);
  });

  it('keeps draft receipts out of bulk reads and status updates', async () => {
    const jobs = await controller.listJobs(mockUser);
    expect(jobs.map((job) => job.id)).toEqual(['done', 'empty', 'null']);
    await expect(controller.getJobStatus(mockUser, 'draft')).rejects.toThrow(
      'Bulk upload job',
    );
    await expect(
      controller.updateJob(mockUser, 'draft', { status: 'cancelled' }),
    ).rejects.toThrow('Bulk upload job');
  });
  it('still reads an existing job whose stored data is empty or null', async () => {
    for (const id of ['empty', 'null'])
      expect(await controller.getJobStatus(mockUser, id)).toMatchObject({
        data: {},
        id,
        status: 'pending',
      });
  });
  it('dispatches a credential reference to the workflow boundary', async () => {
    await expect(controller.createBulkUpload(mockUser, body)).resolves.toEqual({
      jobId: 'bulk-job-1',
      workflowJobId: 'workflow-job-1',
    });

    expect(adBulkUploadService.createBulkUpload).toHaveBeenCalledWith({
      adAccountId: 'act_123',
      adSetId: 'adset_1',
      bodyCopies: ['Body'],
      brandId: undefined,
      callToAction: undefined,
      campaignId: 'camp_1',
      creativeSource: 'manual-upload',
      credentialId,
      headlines: ['Headline'],
      images: ['image-1'],
      linkUrl: 'https://example.com',
      organizationId,
      userId,
      videos: [],
    });
    expect(
      adBulkUploadService.createBulkUpload.mock.calls[0]?.[0],
    ).not.toHaveProperty('accessToken');
  });
});
