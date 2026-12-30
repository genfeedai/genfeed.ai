import { MembersService } from '@api/collections/members/services/members.service';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import { RolesGuard } from '@api/helpers/guards/roles/roles.guard';
import { TurboRewriteCreditsGuard } from '@api/services/turbo-run/turbo-rewrite-credits.guard';
import { TurboRunController } from '@api/services/turbo-run/turbo-run.controller';
import { TurboRunService } from '@api/services/turbo-run/turbo-run.service';
import { TurboRunRewriteService } from '@api/services/turbo-run/turbo-run-rewrite.service';
import { TurboRunWorkflowService } from '@api/services/turbo-run/turbo-run-workflow.service';
import { ActivitySource, MemberRole } from '@genfeedai/contracts';
import { SystemWorkflowDispatchClass } from '@genfeedai/contracts/queue';
import { LoggerService } from '@libs/logger/logger.service';
import { Test, TestingModule } from '@nestjs/testing';
import type { Request } from 'express';

vi.mock('@api/helpers/utils/response/response.util', () => ({
  serializeCollection: vi.fn((_, __, { docs }) => docs),
  serializeSingle: vi.fn((_, __, data) => data),
}));

describe('TurboRunController', () => {
  let controller: TurboRunController;
  let service: vi.Mocked<TurboRunService>;
  let brandAccess: vi.Mocked<BrandAccessService>;
  let workflowService: { queueTurboRun: ReturnType<typeof vi.fn> };
  const rewriteService = {
    cancel: vi.fn(),
    enqueue: vi.fn(),
    getActiveJob: vi.fn(),
    getJob: vi.fn(),
  };

  const mockReq = {} as Request;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      controllers: [TurboRunController],
      providers: [
        {
          provide: BrandAccessService,
          useValue: {
            resolve: vi.fn().mockResolvedValue({ brandIds: ['brand-1'] }),
          },
        },
        {
          provide: TurboRunRewriteService,
          useValue: rewriteService,
        },
        {
          provide: MembersService,
          useValue: { find: vi.fn().mockResolvedValue([]), findOne: vi.fn() },
        },
        {
          provide: TurboRunService,
          useValue: {
            approveItems: vi.fn(),
            assignItem: vi.fn(),
            cancelTurboRun: vi.fn(),
            createTurboRun: vi.fn(),
            createManualReviewTurboRun: vi.fn(),
            getTurboRun: vi.fn(),
            getTurboRuns: vi.fn(),
            processTurboRun: vi.fn(),
            rejectItems: vi.fn(),
            requestChanges: vi.fn(),
            unassignItem: vi.fn(),
            updateTurboRun: vi.fn(),
          },
        },
        {
          provide: TurboRunWorkflowService,
          useValue: {
            queueTurboRun: vi.fn().mockResolvedValue('job-1'),
          },
        },
        {
          provide: LoggerService,
          useValue: {
            debug: vi.fn(),
            error: vi.fn(),
            log: vi.fn(),
            warn: vi.fn(),
          },
        },
      ],
    })
      .overrideGuard(TurboRewriteCreditsGuard)
      .useValue({ canActivate: () => true })
      .overrideGuard(RolesGuard)
      .useValue({ canActivate: () => true })
      .compile();

    controller = module.get<TurboRunController>(TurboRunController);
    service = module.get(TurboRunService);
    brandAccess = module.get(BrandAccessService);
    workflowService = module.get(TurboRunWorkflowService);
  });

  it('should be defined', () => {
    expect(controller).toBeDefined();
  });

  describe('createTurboRun', () => {
    it('should call service.createTurboRun', async () => {
      service.createTurboRun.mockResolvedValue({ id: 'run-new' } as never);
      const user = {
        id: 'user-123',
        organizationId: 'org',
        userId: 'usr',
      } as never;
      const created = await controller.createTurboRun(
        mockReq,
        { brandId: 'brand-1', count: 10 } as never,
        user,
      );
      expect(created).toEqual({ id: 'run-new' });
      expect(service.createTurboRun).toHaveBeenCalled();
    });
  });

  describe('createManualReviewTurboRun', () => {
    it('should call service.createManualReviewTurboRun', async () => {
      service.createManualReviewTurboRun.mockResolvedValue({
        id: 'run-1',
        items: [],
      } as never);

      const user = {
        id: 'user-123',
        organizationId: 'org',
        userId: 'usr',
      } as never;

      const result = await controller.createManualReviewTurboRun(
        mockReq,
        {
          brandId: 'test-object-id',
          items: [{ format: 'video' }],
        } as never,
        user,
      );

      expect(service.createManualReviewTurboRun).toHaveBeenCalled();
      expect(result).toBeDefined();
    });
  });

  describe('getTurboRuns', () => {
    it('should call service.getTurboRuns', async () => {
      service.getTurboRuns.mockResolvedValue({ items: [], total: 0 } as never);
      const user = {
        id: 'user-123',
        organizationId: 'org',
        userId: 'usr',
      } as never;
      const result = await controller.getTurboRuns(mockReq, user);
      expect(service.getTurboRuns).toHaveBeenCalled();
      expect(result).toBeDefined();
    });

    it('passes the requested brand through to the service', async () => {
      service.getTurboRuns.mockResolvedValue({ items: [], total: 0 } as never);
      const user = {
        id: 'user-123',
        organizationId: 'org',
        userId: 'usr',
      } as never;

      const res157 = await controller.getTurboRuns(
        mockReq,
        user,
        undefined,
        undefined,
        undefined,
        'brand-1',
      );
      expect(res157).toEqual([]);

      expect(service.getTurboRuns).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({ brandIds: ['brand-1'] }),
      );
    });
  });

  describe('getTurboRun', () => {
    it('should call service.getTurboRun with turboRunId', async () => {
      const turboRunDoc = { id: 'run-1', status: 'completed' };
      service.getTurboRun.mockResolvedValue(turboRunDoc as never);
      const user = {
        id: 'user-123',
        organizationId: 'org',
        userId: 'usr',
      } as never;
      const result = await controller.getTurboRun(mockReq, 'run-1', user);
      expect(service.getTurboRun).toHaveBeenCalled();
      expect(result).toBeDefined();
    });

    it.each([
      { brandId: undefined, allowed: ['brand-1', 'brand-2'] },
      { brandId: 'brand-2', allowed: ['brand-2'] },
      { brandId: 'brand-3', allowed: [] },
    ])(
      'fences by-ID reads to reachable brands for brand=$brandId',
      async ({ brandId, allowed }) => {
        const run = { id: 'run-2', brandId: 'brand-2' };
        const user = {
          id: 'user-123',
          organizationId: 'org',
          brandId: 'brand-1',
        } as never;
        brandAccess.resolve.mockResolvedValue({
          brandIds: ['brand-1', 'brand-2'],
          brandKitGrantBrandId: undefined,
          distributionBrandIds: ['brand-1', 'brand-2'],
          hasBrandKitGrantAllBrands: false,
          membershipRole: MemberRole.CREATOR,
          role: MemberRole.CREATOR,
          where: { organizationId: 'org', isDeleted: false },
        });
        service.getTurboRun.mockResolvedValue(run as never);

        await expect(
          controller.getTurboRun(mockReq, 'run-2', user, brandId),
        ).resolves.toEqual(run);
        expect(service.getTurboRun).toHaveBeenCalledWith(
          'run-2',
          'org',
          allowed,
        );
      },
    );
  });

  describe('processTurboRun', () => {
    it('queues the run workflow instead of processing inline', async () => {
      const user = {
        id: 'user-123',
        organizationId: 'org',
        userId: 'usr',
      } as never;

      const result = await controller.processTurboRun('run-1', user);

      expect(workflowService.queueTurboRun).toHaveBeenCalledWith(
        {
          turboRunId: 'run-1',
          organizationId: 'org',
          userId: 'usr',
        },
        SystemWorkflowDispatchClass.INTERACTIVE,
      );
      expect(service.processTurboRun).not.toHaveBeenCalled();
      expect(result).toEqual({ jobId: 'job-1', status: 'queued' });
    });

    it('queues nothing for a run outside the caller organization', async () => {
      service.getTurboRun.mockRejectedValue(new NotFoundException('Turbo run'));
      const user = { id: 'user-123', organizationId: 'org', userId: 'usr' };

      await expect(
        controller.processTurboRun('run-of-another-org', user as never),
      ).rejects.toBeInstanceOf(NotFoundException);

      expect(workflowService.queueTurboRun).not.toHaveBeenCalled();
    });
  });

  describe('patch', () => {
    it('should delegate to service.updateTurboRun to cancel a run', async () => {
      const user = {
        id: 'user-123',
        organizationId: 'org',
        userId: 'usr',
      } as never;
      (
        service as unknown as Record<string, ReturnType<typeof vi.fn>>
      ).updateTurboRun = vi.fn().mockResolvedValue({ status: 'CANCELLED' });

      const result = await controller.patch(
        mockReq,
        'run-1',
        { status: 'CANCELLED' } as never,
        user,
      );
      expect(service.updateTurboRun).toHaveBeenCalledWith(
        'run-1',
        { status: 'CANCELLED' },
        expect.any(String),
      );
      expect(result).toBeDefined();
    });
  });

  describe('itemAction', () => {
    it('passes the canonical user id, the new date and the accounts when approving items', async () => {
      service.approveItems.mockResolvedValue({ id: 'run-1' } as never);

      const res241 = await controller.itemAction(
        mockReq,
        'run-1',
        {
          action: 'approve',
          credentialIds: ['account-1'],
          itemIds: ['item-1'],
          scheduledDate: '2099-10-01T07:00:00.000Z',
        } as never,
        {
          brandId: 'test-object-id',
          id: 'auth-provider-user',
          organizationId: 'test-object-id',
          userId: 'test-object-id',
        } as never,
      );
      expect(res241).toEqual({ id: 'run-1' });

      expect(service.approveItems).toHaveBeenCalledWith(
        'run-1',
        ['item-1'],
        'test-object-id',
        'test-object-id',
        '2099-10-01T07:00:00.000Z',
        ['account-1'],
      );
    });

    it('routes request_changes actions to the requestChanges service method', async () => {
      service.requestChanges.mockResolvedValue({ id: 'run-1' } as never);

      const user = {
        brandId: 'test-object-id',
        id: 'auth-provider-user',
        organizationId: 'test-object-id',
        userId: 'test-object-id',
      } as never;

      const res274 = await controller.itemAction(
        mockReq,
        'run-1',
        {
          action: 'request_changes',
          feedback: 'Tighten the hook and shorten the caption.',
          itemIds: ['item-1'],
        } as never,
        user,
      );
      expect(res274).toEqual({ id: 'run-1' });

      expect(service.requestChanges).toHaveBeenCalledWith(
        'run-1',
        ['item-1'],
        'test-object-id',
        'Tighten the hook and shorten the caption.',
        'test-object-id',
      );
    });

    it('passes the canonical user id when rejecting items', async () => {
      service.rejectItems.mockResolvedValue({ id: 'run-1' } as never);

      const res297 = await controller.itemAction(
        mockReq,
        'run-1',
        {
          action: 'reject',
          feedback: 'Not aligned with the brief.',
          itemIds: ['item-1'],
          rejectionReason: 'weak_idea',
        } as never,
        {
          brandId: 'test-object-id',
          id: 'auth-provider-user',
          organizationId: 'test-object-id',
          userId: 'test-object-id',
        } as never,
      );
      expect(res297).toEqual({ id: 'run-1' });

      expect(service.rejectItems).toHaveBeenCalledWith(
        'run-1',
        ['item-1'],
        'test-object-id',
        'Not aligned with the brief.',
        'test-object-id',
        'weak_idea',
      );
    });
  });

  describe('rewrite jobs', () => {
    const user = {
      id: 'user-1',
      organizationId: 'org-1',
      userId: 'user-1',
    } as never;

    it('queues a rewrite priced per distinct item from the admitted credits', async () => {
      rewriteService.enqueue.mockResolvedValue({ id: 'job-1' });
      const req = {
        creditsConfig: {
          amount: 4,
          modelKey: 'openai/saved',
          description: 'Turbo rewrite (text model)',
          source: ActivitySource.POST_ENHANCEMENT,
        },
      } as never;

      await expect(
        controller.createRewriteJob(
          req,
          'run-1',
          { itemIds: ['item-1', 'item-2', 'item-1'] },
          user,
        ),
      ).resolves.toEqual({ id: 'job-1' });
      expect(rewriteService.enqueue).toHaveBeenCalledWith({
        turboRunId: 'run-1',
        credits: {
          amountPerItem: 2,
          modelKey: 'openai/saved',
          description: 'Turbo rewrite (text model)',
          source: ActivitySource.POST_ENHANCEMENT,
        },
        itemIds: ['item-1', 'item-2', 'item-1'],
        organizationId: 'org-1',
        userId: 'user-1',
      });
    });

    it('scopes progress, the active job, and cancellation to the organization', async () => {
      rewriteService.getActiveJob.mockResolvedValue(null);
      rewriteService.getJob.mockResolvedValue({
        id: 'job-1',
        status: 'running',
      });
      rewriteService.cancel.mockResolvedValue({
        id: 'job-1',
        status: 'cancelled',
      });

      await expect(
        controller.getActiveRewriteJob('run-1', user),
      ).resolves.toEqual({ job: null });
      await expect(
        controller.getRewriteJob('run-1', 'job-1', user),
      ).resolves.toEqual({ id: 'job-1', status: 'running' });
      await expect(
        controller.cancelRewriteJob('run-1', 'job-1', user),
      ).resolves.toEqual({ id: 'job-1', status: 'cancelled' });

      expect(rewriteService.getActiveJob).toHaveBeenCalledWith(
        'run-1',
        'org-1',
      );
      expect(rewriteService.getJob).toHaveBeenCalledWith(
        'run-1',
        'job-1',
        'org-1',
      );
      expect(rewriteService.cancel).toHaveBeenCalledWith(
        'run-1',
        'job-1',
        'org-1',
      );
    });
  });

  describe('assignItem', () => {
    it('assigns with the canonical user id and organization', async () => {
      service.assignItem.mockResolvedValue({ id: 'run-1' } as never);

      const res391 = await controller.assignItem(
        mockReq,
        'run-1',
        'item-1',
        { assigneeId: 'user-1' } as never,
        {
          organizationId: 'org-1',
          userId: 'actor-1',
        } as never,
      );
      expect(res391).toEqual({ id: 'run-1' });

      expect(service.assignItem).toHaveBeenCalledWith(
        'run-1',
        'item-1',
        'user-1',
        'org-1',
      );
    });
  });

  describe('unassignItem', () => {
    it('clears assignment for the tenant-scoped item', async () => {
      service.unassignItem.mockResolvedValue({ id: 'run-1' } as never);

      const res415 = await controller.unassignItem(mockReq, 'run-1', 'item-1', {
        organizationId: 'org-1',
        userId: 'actor-1',
      } as never);
      expect(res415).toEqual({ id: 'run-1' });

      expect(service.unassignItem).toHaveBeenCalledWith(
        'run-1',
        'item-1',
        'org-1',
      );
    });
  });
});

import { BrandAccessService } from '@api/authorization/brand-access/brand-access.service';
