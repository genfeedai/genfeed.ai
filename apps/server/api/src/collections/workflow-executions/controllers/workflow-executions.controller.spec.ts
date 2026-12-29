import { runWithActionOrigin } from '@api/action-origin/action-origin.context';
import {
  IN_APP_CALLERS,
  OUTSIDE_CALLERS,
} from '@api/action-origin/youtube-app-only.testing';
import { WorkflowExecutionQueryDto } from '@api/collections/workflow-executions/dto/create-workflow-execution.dto';
import {
  buildCancellableExecutionWhere,
  buildCustomerExecutionWhere,
  buildReadableExecutionWhere,
} from '@api/collections/workflow-executions/services/workflow-execution-query.util';
import { delegateFindOneSelect } from '@api-test/mocks/service.mocks';

vi.mock('@api/helpers/utils/response/response.util', () => ({
  serializeCollection: vi.fn((_req, _serializer, data) => data.docs || data),
  serializeSingle: vi.fn((_req, _serializer, data) => data),
}));

import { WorkflowExecutionsController } from '@api/collections/workflow-executions/controllers/workflow-executions.controller';
import { WorkflowExecutionsService } from '@api/collections/workflow-executions/services/workflow-executions.service';
import { BatchWorkflowResultsService } from '@api/collections/workflows/services/batch-workflow-results.service';
import { WorkflowExecutionAuthorizationService } from '@api/collections/workflows/services/workflow-execution-authorization.service';
import { WorkflowExecutorService } from '@api/collections/workflows/services/workflow-executor.service';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import { RolesGuard } from '@api/helpers/guards/roles/roles.guard';
import { serializeSingle } from '@api/helpers/utils/response/response.util';
import {
  ActionOrigin,
  type ActionOriginContext,
  AgentFailureReason,
  WorkflowExecutionStatus,
} from '@genfeedai/contracts';
import { testId } from '@helpers/testing/test-id.helper';
import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { Test, TestingModule } from '@nestjs/testing';

const organizationId = testId('org');

describe('WorkflowExecutionsController', () => {
  let controller: WorkflowExecutionsController;

  const mockRequest = {} as never;
  const mockUser = {
    id: 'user-123',
    organizationId,
    userId: 'user-123',
  } as never;

  const mockService = {
    buildCustomerListWhere: vi.fn(
      async (organizationId: string, query: never) =>
        buildCustomerExecutionWhere(organizationId, query),
    ),
    cancelExecution: vi.fn(),
    createExecution: vi.fn(),
    findAll: vi.fn(),
    findCustomerPage: vi.fn(),
    findOneWithAccounting: vi.fn(),
    findOne: vi.fn(),
    findOneSelect: delegateFindOneSelect(),
    getExecutionStats: vi.fn(),
    getCustomerSummary: vi.fn(),
    patchOneWhere: vi.fn(),
  };
  const mockWorkflowExecutorService = {
    executeManualWorkflow: vi.fn(),
  };
  const mockBatchResults = { read: vi.fn() };
  const mockWorkflowExecutionAuthorizationService = {
    authorize: vi.fn().mockResolvedValue(undefined),
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      controllers: [WorkflowExecutionsController],
      providers: [
        {
          provide: WorkflowExecutionsService,
          useValue: mockService,
        },
        {
          provide: WorkflowExecutionAuthorizationService,
          useValue: mockWorkflowExecutionAuthorizationService,
        },
        {
          provide: ModuleRef,
          useValue: {
            get: vi.fn((token: unknown) => {
              if (token === WorkflowExecutorService) {
                return mockWorkflowExecutorService;
              }
              return token === BatchWorkflowResultsService
                ? mockBatchResults
                : undefined;
            }),
          },
        },
      ],
    })
      .overrideGuard(RolesGuard)
      .useValue({ canActivate: () => true })
      .compile();

    controller = module.get<WorkflowExecutionsController>(
      WorkflowExecutionsController,
    );
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it('should be defined', () => {
    expect(controller).toBeDefined();
  });

  describe('findAll', () => {
    it('should return paginated executions with an aggregation pipeline', async () => {
      const mockResult = { docs: [{ id: 'exec-1' }], total: 1 };
      mockService.findCustomerPage.mockResolvedValue(mockResult);

      const query = { status: 'completed' } as never;
      const result = await controller.findAll(
        mockRequest,
        mockUser,
        query,
        10,
        0,
      );

      expect(mockService.findCustomerPage).toHaveBeenCalledTimes(1);
      const [scope, findAllQuery, options] = mockService.findCustomerPage.mock
        .calls[0] as [string, Record<string, unknown>, Record<string, unknown>];

      expect(scope).toBe(organizationId);
      expect(findAllQuery).toEqual({
        include: {
          workflow: { select: { description: true, id: true, label: true } },
        },
        orderBy: { createdAt: -1, id: -1 },
        where: buildCustomerExecutionWhere(organizationId, query),
      });
      expect(options).toEqual(
        expect.objectContaining({ limit: expect.any(Number), offset: 0 }),
      );
      expect(result).toEqual([{ id: 'exec-1' }]);
    });

    const listInclude = async (
      query: Record<string, unknown>,
      context: ActionOriginContext = { origin: ActionOrigin.UI },
    ) => {
      mockService.findCustomerPage.mockResolvedValue({ docs: [], total: 0 });
      await runWithActionOrigin(context, () =>
        controller.findAll(mockRequest, mockUser, query as never),
      );
      return mockService.findCustomerPage.mock.calls.at(-1)?.[1].include;
    };

    it('leaves node inputs and outputs out of the list view', async () => {
      await expect(listInclude({ view: 'list' })).resolves.toEqual({
        nodeResults: { omit: { input: true, output: true } },
        workflow: { select: { description: true, id: true, label: true } },
      });
    });

    it('loads whole node results when no view is asked for', async () => {
      await expect(listInclude({})).resolves.not.toHaveProperty('nodeResults');
    });

    it.each(OUTSIDE_CALLERS)(
      'loads whole node results for %s, so YouTube data is still found',
      async (_name, context) => {
        await expect(
          listInclude({ view: 'list' }, context),
        ).resolves.not.toHaveProperty('nodeResults');
      },
    );

    it.each([
      ['durationMs: 1', { createdAt: -1, durationMs: 1, id: -1 }],
      ['status: -1', { createdAt: -1, id: -1, status: -1 }],
      ['createdAt: 1', { createdAt: 1, id: -1 }],
      ['label: 1', { createdAt: -1 }],
    ])('orders the run history by %j', async (sort, orderBy) => {
      mockService.findCustomerPage.mockResolvedValue({ docs: [], total: 0 });

      await controller.findAll(mockRequest, mockUser, { sort } as never);

      expect(mockService.findCustomerPage).toHaveBeenCalledWith(
        organizationId,
        expect.objectContaining({ orderBy }),
        expect.anything(),
      );
    });

    it('should use default limit and offset when not provided', async () => {
      mockService.findCustomerPage.mockResolvedValue({ docs: [], total: 0 });

      await controller.findAll(mockRequest, mockUser, {} as never);

      expect(mockService.findCustomerPage).toHaveBeenCalledWith(
        organizationId,
        expect.objectContaining({
          orderBy: { createdAt: -1, id: -1 },
          where: expect.objectContaining({
            isDeleted: false,
            organizationId: expect.any(String),
          }),
        }),
        expect.objectContaining({ limit: 20, offset: 0 }),
      );
    });

    it('scopes nested workflow brand filters to the current organization', async () => {
      mockService.findCustomerPage.mockResolvedValue({ docs: [], total: 0 });

      await controller.findAll(mockRequest, mockUser, {
        brandId: 'brand-from-another-org',
      } as never);

      expect(mockService.findCustomerPage).toHaveBeenCalledWith(
        organizationId,
        expect.objectContaining({
          where: buildCustomerExecutionWhere(organizationId, {
            brandId: 'brand-from-another-org',
          }),
        }),
        expect.any(Object),
      );
    });

    it('filters executions by strategy id in result metadata', async () => {
      mockService.findCustomerPage.mockResolvedValue({ docs: [], total: 0 });
      const strategyId = testId('strategy');

      await controller.findAll(mockRequest, mockUser, {
        strategyId,
      } as never);

      expect(mockService.findCustomerPage).toHaveBeenCalledWith(
        organizationId,
        expect.objectContaining({
          where: buildCustomerExecutionWhere(organizationId, { strategyId }),
        }),
        expect.any(Object),
      );
    });
  });

  it('returns aggregate stats without applying pagination', async () => {
    mockService.getCustomerSummary.mockResolvedValue({ total: 500 });
    const query = {
      ...new WorkflowExecutionQueryDto(),
      view: 'statistics' as const,
      brandId: 'brand-1',
      limit: 5,
      dayStart: '2026-09-24T00:00:00Z',
      dayEnd: '2026-09-25T00:00:00Z',
    };
    expect(await controller.findAll(mockRequest, mockUser, query)).toEqual({
      data: { total: 500 },
    });
    expect(mockService.getCustomerSummary).toHaveBeenCalledWith(
      organizationId,
      query,
      'user-123',
      new Date(query.dayStart),
      new Date(query.dayEnd),
    );
    expect(mockService.findCustomerPage).not.toHaveBeenCalled();
  });

  it.each([
    {},
    { dayStart: 'invalid', dayEnd: 'invalid' },
    { dayStart: '2026-09-25T00:00:00Z', dayEnd: '2026-09-24T00:00:00Z' },
    { dayStart: '2026-09-24T00:00:00Z', dayEnd: '2026-09-26T00:00:00Z' },
  ])('rejects invalid daily summary boundaries %j', async (window) => {
    await expect(
      controller.findAll(mockRequest, mockUser, {
        ...new WorkflowExecutionQueryDto(),
        view: 'statistics',
        ...window,
      }),
    ).rejects.toThrow(BadRequestException);
    expect(mockService.getCustomerSummary).not.toHaveBeenCalled();
  });

  describe('getExecutionStats', () => {
    it('should return stats for a workflow', async () => {
      const mockStats = { completed: 10, failed: 2, running: 1 };
      mockService.getExecutionStats.mockResolvedValue(mockStats);

      const result = controller.getExecutionStats(mockUser, 'wf-1');

      expect(mockService.getExecutionStats).toHaveBeenCalledWith(
        'wf-1',
        organizationId,
      );
      expect(result).toEqual(expect.any(Promise));
    });
  });

  describe('runs that handled YouTube channel data', () => {
    const youtubeRun = {
      id: 'exec-1',
      nodeResults: [
        {
          nodeId: 'trigger',
          nodeType: 'commentTrigger',
          output: {
            commentId: 'comment-1',
            platform: 'youtube',
            text: 'private comment',
          },
          status: 'completed',
        },
      ],
      status: 'completed',
    };
    const readEverywhere = async () => {
      mockService.findCustomerPage.mockResolvedValue({ docs: [youtubeRun] });
      mockService.findOneWithAccounting.mockResolvedValue(youtubeRun);
      mockService.findOne.mockResolvedValue(youtubeRun);
      mockService.findOneSelect.mockResolvedValueOnce({ id: 'exec-1' });
      mockService.cancelExecution.mockResolvedValue(youtubeRun);
      mockWorkflowExecutorService.executeManualWorkflow.mockResolvedValue({
        executionId: 'exec-1',
      });
      return [
        await controller.findAll(
          mockRequest,
          mockUser,
          new WorkflowExecutionQueryDto(),
        ),
        await controller.findOne(mockRequest, mockUser, 'exec-1'),
        await controller.create(mockRequest, mockUser, {
          workflowId: 'workflow-1',
        }),
        await controller.update(mockRequest, mockUser, 'exec-1', {
          status: WorkflowExecutionStatus.CANCELLED,
        }),
      ].map((response) => JSON.stringify(response));
    };

    it.each(OUTSIDE_CALLERS)('keep it from %s', async (_name, context) => {
      const responses = await runWithActionOrigin(context, readEverywhere);
      for (const response of responses) {
        expect(response).toContain('exec-1');
        expect(response).not.toContain('private comment');
      }
    });

    it.each(IN_APP_CALLERS)('show it to %s', async (_name, context) => {
      const responses = await runWithActionOrigin(context, readEverywhere);
      for (const response of responses) {
        expect(response).toContain('private comment');
      }
    });
  });

  describe('findOne', () => {
    it('returns a 404 before serialization when the scoped execution is missing', async () => {
      mockService.findOneWithAccounting.mockResolvedValue(null);
      const serializedBefore = vi.mocked(serializeSingle).mock.calls.length;
      const result = controller.findOne(mockRequest, mockUser, 'missing-exec');

      await expect(result).rejects.toBeInstanceOf(NotFoundException);
      await expect(result).rejects.toMatchObject({ status: 404 });
      expect(mockService.findOneWithAccounting).toHaveBeenCalledWith(
        buildReadableExecutionWhere(organizationId, 'user-123', 'missing-exec'),
      );
      expect(vi.mocked(serializeSingle).mock.calls).toHaveLength(
        serializedBefore,
      );
    });

    it('should return a single execution by id', async () => {
      const mockExecution = {
        id: 'exec-1',
        status: 'completed',
        accounting: null,
      };
      mockService.findOneWithAccounting.mockResolvedValue(mockExecution);

      const result = await controller.findOne(mockRequest, mockUser, 'exec-1');

      expect(mockService.findOneWithAccounting).toHaveBeenCalledWith(
        buildReadableExecutionWhere(organizationId, 'user-123', 'exec-1'),
      );
      expect(result).toEqual({ ...mockExecution, accounting: null });
    });
  });

  describe('getBatchResults', () => {
    it('returns the per-item results of an execution the caller can read', async () => {
      const batch = { runId: 'exec-1', itemCount: 2, items: [] };
      mockService.findOne.mockResolvedValue({ id: 'exec-1' });
      mockBatchResults.read.mockResolvedValue(batch);

      const result = await controller.getBatchResults(
        mockRequest,
        mockUser,
        'exec-1',
      );

      expect(mockService.findOne).toHaveBeenCalledWith(
        buildReadableExecutionWhere(organizationId, 'user-123', 'exec-1'),
      );
      expect(mockBatchResults.read).toHaveBeenCalledWith(
        organizationId,
        'exec-1',
      );
      expect(result).toEqual({ data: batch });
    });

    it('answers 404 without reading when the execution is not readable', async () => {
      mockService.findOne.mockResolvedValue(null);

      await expect(
        controller.getBatchResults(mockRequest, mockUser, 'exec-9'),
      ).rejects.toMatchObject({ status: 404 });
      expect(mockBatchResults.read).not.toHaveBeenCalled();
    });

    it('answers 404 when the execution is not a run over a list', async () => {
      mockService.findOne.mockResolvedValue({ id: 'exec-2' });
      mockBatchResults.read.mockResolvedValue(null);

      await expect(
        controller.getBatchResults(mockRequest, mockUser, 'exec-2'),
      ).rejects.toMatchObject({ status: 404 });
    });
  });

  describe('create', () => {
    it('should create a new execution and return serialized result', async () => {
      const mockExecution = { id: 'exec-new', status: 'pending' };
      mockWorkflowExecutorService.executeManualWorkflow.mockResolvedValue({
        executionId: 'exec-new',
      });
      mockService.findOne.mockResolvedValue(mockExecution);

      const dto = {
        inputValues: { prompt: 'hello' },
        metadata: { source: 'builder' },
        trigger: 'api',
        workflowId: 'wf-1',
      } as never;
      const result = await controller.create(mockRequest, mockUser, dto);

      expect(
        mockWorkflowExecutorService.executeManualWorkflow,
      ).toHaveBeenCalledWith(
        'wf-1',
        'user-123',
        organizationId,
        { prompt: 'hello' },
        { source: 'builder' },
        'api',
        undefined,
      );
      expect(
        mockWorkflowExecutionAuthorizationService.authorize,
      ).toHaveBeenCalledWith({
        expectedContextVersion: undefined,
        organizationId: organizationId,
        requestedBrandId: undefined,
        threadId: undefined,
        userId: 'user-123',
        workflowId: 'wf-1',
      });
      expect(mockService.findOne).toHaveBeenCalledWith({
        id: 'exec-new',
        organizationId: organizationId,
      });
      expect(mockService.createExecution).not.toHaveBeenCalled();
      expect(result).toEqual(mockExecution);
    });

    it('passes validated shell scope to the canonical workflow executor', async () => {
      const scope = {
        brandId: 'brand-1',
        contextVersion: 4,
        threadId: 'thread-1',
      };
      mockWorkflowExecutionAuthorizationService.authorize.mockResolvedValueOnce(
        scope,
      );
      mockWorkflowExecutorService.executeManualWorkflow.mockResolvedValue({
        executionId: 'exec-scoped',
      });
      mockService.findOne.mockResolvedValue({ id: 'exec-scoped' });

      await controller.create(mockRequest, mockUser, {
        expectedContextVersion: 4,
        threadId: 'thread-1',
        workflowId: 'wf-1',
      } as never);

      expect(
        mockWorkflowExecutorService.executeManualWorkflow,
      ).toHaveBeenCalledWith(
        'wf-1',
        'user-123',
        organizationId,
        {},
        undefined,
        undefined,
        scope,
      );
    });

    it('rejects invalid shell authority before the workflow engine executes', async () => {
      mockWorkflowExecutionAuthorizationService.authorize.mockRejectedValueOnce(
        new BadRequestException('stale workflow context'),
      );

      await expect(
        controller.create(mockRequest, mockUser, {
          expectedContextVersion: 2,
          threadId: 'thread-1',
          workflowId: 'wf-1',
        } as never),
      ).rejects.toBeInstanceOf(BadRequestException);

      expect(
        mockWorkflowExecutorService.executeManualWorkflow,
      ).not.toHaveBeenCalled();
    });
  });

  describe('update', () => {
    it('should cancel an execution when status is cancelled', async () => {
      const mockExecution = { id: 'exec-1', status: 'running' };
      const mockCancelled = { id: 'exec-1', status: 'cancelled' };
      mockService.findOne.mockResolvedValue(mockExecution);
      mockService.cancelExecution.mockResolvedValue(mockCancelled);

      const result = await controller.update(mockRequest, mockUser, 'exec-1', {
        status: WorkflowExecutionStatus.CANCELLED,
      });

      expect(mockService.findOne).toHaveBeenCalledWith(
        buildCancellableExecutionWhere(organizationId, 'user-123', 'exec-1'),
      );
      expect(mockService.cancelExecution).toHaveBeenCalledWith(
        'exec-1',
        organizationId,
        AgentFailureReason.CANCELLED,
      );
      expect(result).toEqual(mockCancelled);
    });

    it('should throw BadRequestException for a non-cancel status', async () => {
      const mockExecution = { id: 'exec-1', status: 'running' };
      mockService.findOne.mockResolvedValue(mockExecution);

      await expect(
        controller.update(mockRequest, mockUser, 'exec-1', {
          status: WorkflowExecutionStatus.COMPLETED,
        }),
      ).rejects.toThrow(BadRequestException);
      expect(mockService.cancelExecution).not.toHaveBeenCalled();
    });

    it('should throw NotFoundException when execution not found', async () => {
      mockService.findOne.mockResolvedValue(null);

      await expect(
        controller.update(mockRequest, mockUser, 'invalid-id', {
          status: WorkflowExecutionStatus.CANCELLED,
        }),
      ).rejects.toThrow(NotFoundException);
    });
  });
  describe('admin failure feed', () => {
    const failureProjection = async (context: ActionOriginContext) => {
      mockService.findAll.mockResolvedValue({ docs: [] });
      await runWithActionOrigin(context, () =>
        controller.findAdminFailures(
          mockRequest,
          { isSuperAdmin: true } as never,
          { limit: 20, offset: 0, resolution: 'open' },
        ),
      );
      const [query] = mockService.findAll.mock.lastCall ?? [];
      return { include: query?.include, select: query?.select };
    };

    it('reads only the columns the feed shows', async () => {
      await expect(
        failureProjection({ origin: ActionOrigin.UI }),
      ).resolves.toEqual({
        include: undefined,
        select: {
          completedAt: true,
          createdAt: true,
          error: true,
          failure: true,
          failureReason: true,
          failureResolvedAt: true,
          id: true,
          organization: { select: { id: true, label: true } },
          organizationId: true,
          status: true,
          workflow: { select: { id: true, label: true } },
          workflowId: true,
        },
      });
    });

    it.each(OUTSIDE_CALLERS)(
      'loads whole rows for %s, so YouTube data is still found',
      async (_name, context) => {
        await expect(failureProjection(context)).resolves.toEqual({
          include: {
            organization: { select: { id: true, label: true } },
            workflow: { select: { id: true, label: true } },
          },
          select: undefined,
        });
      },
    );

    it('rejects organization admins before querying other tenants', async () => {
      await expect(
        controller.findAdminFailures(mockRequest, mockUser, {
          limit: 20,
          offset: 0,
          resolution: 'open',
        }),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(mockService.findAll).not.toHaveBeenCalled();
    });

    it('rejects offsets that do not start a complete page', async () => {
      await expect(
        controller.findAdminFailures(
          mockRequest,
          { isSuperAdmin: true } as never,
          {
            limit: 20,
            offset: 10,
            resolution: 'open',
          },
        ),
      ).rejects.toThrow('Offset must be a multiple of limit');
      expect(mockService.findAll).not.toHaveBeenCalled();
    });

    it('includes unclassified historical failures in the unknown filter', async () => {
      mockService.findAll.mockResolvedValue({ docs: [] });
      await controller.findAdminFailures(
        mockRequest,
        { isSuperAdmin: true } as never,
        {
          failureReason: AgentFailureReason.UNKNOWN,
          limit: 20,
          offset: 0,
          resolution: 'open',
        },
      );
      const where = mockService.findAll.mock.calls[0][0].where;
      expect(where.OR).toEqual([
        { failureReason: AgentFailureReason.UNKNOWN },
        { failureReason: null },
      ]);
      expect(where.isDeleted).toBe(false);
      expect(JSON.stringify(where.workflow)).toContain('agent.turn.execute');
    });

    it('queries only non-deleted agent failures with stable pagination and reason filtering', async () => {
      mockService.findAll.mockResolvedValue({ docs: [] });
      await controller.findAdminFailures(
        mockRequest,
        { isSuperAdmin: true } as never,
        {
          failureReason: AgentFailureReason.RATE_LIMITED,
          limit: 20,
          offset: 40,
          resolution: 'open',
        },
      );
      expect(mockService.findAll).toHaveBeenCalledWith(
        expect.objectContaining({
          orderBy: [{ completedAt: 'desc' }, { id: 'desc' }],
          where: expect.objectContaining({
            isDeleted: false,
            status: WorkflowExecutionStatus.FAILED,
            failureReason: AgentFailureReason.RATE_LIMITED,
            workflow: {
              is: expect.objectContaining({
                isDeleted: false,
                AND: expect.any(Array),
              }),
            },
          }),
        }),
        expect.objectContaining({ limit: 20, page: 3 }),
      );
      const where = mockService.findAll.mock.calls[0][0].where;
      expect(where).not.toHaveProperty('organizationId');
      expect(JSON.stringify(where.workflow)).toContain('agent.turn.execute');
      expect(JSON.stringify(where.workflow)).not.toContain('voice.generate');
    });

    it('narrows the failure feed to runs whose ID, error, workflow or organization match the search', async () => {
      mockService.findAll.mockResolvedValue({ docs: [] });
      await controller.findAdminFailures(
        mockRequest,
        { isSuperAdmin: true } as never,
        { limit: 20, offset: 0, resolution: 'open', search: ' timeout ' },
      );

      expect(mockService.findAll.mock.calls[0][0].where.AND).toEqual([
        {
          OR: [
            { id: { contains: 'timeout', mode: 'insensitive' } },
            { error: { contains: 'timeout', mode: 'insensitive' } },
            {
              organization: {
                label: { contains: 'timeout', mode: 'insensitive' },
              },
            },
            {
              workflow: {
                label: { contains: 'timeout', mode: 'insensitive' },
              },
            },
          ],
        },
      ]);
    });

    it('lists open failures by default and resolved ones on request', async () => {
      mockService.findAll.mockResolvedValue({ docs: [] });
      const superAdmin = { isSuperAdmin: true } as never;
      await controller.findAdminFailures(mockRequest, superAdmin, {
        limit: 20,
        offset: 0,
        resolution: 'open',
      });
      await controller.findAdminFailures(mockRequest, superAdmin, {
        limit: 20,
        offset: 0,
        resolution: 'resolved',
      });
      await controller.findAdminFailures(mockRequest, superAdmin, {
        limit: 20,
        offset: 0,
        resolution: 'all',
      });
      const wheres = mockService.findAll.mock.calls.map(
        (call) => call[0].where,
      );
      expect(wheres[0].failureResolvedAt).toBeNull();
      expect(wheres[1].failureResolvedAt).toEqual({ not: null });
      expect(wheres[2]).not.toHaveProperty('failureResolvedAt');
      expect(mockService.findAll.mock.calls[0][0].select.organization).toEqual({
        select: { id: true, label: true },
      });
    });

    it('rejects resolving a failure for non-superadmins', async () => {
      await expect(
        controller.resolveAdminFailure(mockRequest, mockUser, 'run-1', {
          isResolved: true,
        }),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(mockService.patchOneWhere).not.toHaveBeenCalled();
    });

    it("marks a failed run resolved within the run's own tenant", async () => {
      mockService.findOne.mockResolvedValue({
        id: 'run-1',
        organizationId: 'org-other',
      });
      mockService.patchOneWhere.mockResolvedValue({
        id: 'run-1',
        organizationId: 'org-other',
      });
      await controller.resolveAdminFailure(
        mockRequest,
        { isSuperAdmin: true, userId: 'admin-1' } as never,
        'run-1',
        { isResolved: true },
      );
      expect(mockService.findOne).toHaveBeenCalledWith(
        expect.objectContaining({
          id: 'run-1',
          isDeleted: false,
          status: WorkflowExecutionStatus.FAILED,
        }),
      );
      expect(mockService.patchOneWhere).toHaveBeenCalledWith(
        { id: 'run-1', isDeleted: false, organizationId: 'org-other' },
        { failureResolvedAt: expect.any(Date), failureResolvedBy: 'admin-1' },
        ['organization', 'workflow'],
      );
    });

    it('reopens a resolved failure and 404s on unknown runs', async () => {
      mockService.findOne.mockResolvedValueOnce({
        id: 'run-1',
        organizationId: 'org-1',
      });
      mockService.patchOneWhere.mockResolvedValue({ id: 'run-1' });
      await controller.resolveAdminFailure(
        mockRequest,
        { isSuperAdmin: true, userId: 'admin-1' } as never,
        'run-1',
        { isResolved: false },
      );
      expect(mockService.patchOneWhere.mock.calls.at(-1)?.[1]).toEqual({
        failureResolvedAt: null,
        failureResolvedBy: null,
      });
      mockService.findOne.mockResolvedValueOnce(null);
      await expect(
        controller.resolveAdminFailure(
          mockRequest,
          { isSuperAdmin: true, userId: 'admin-1' } as never,
          'missing',
          { isResolved: true },
        ),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('declares platform-admin authorization on the cross-tenant route', () => {
      expect(
        Reflect.getMetadata(
          'roles',
          WorkflowExecutionsController.prototype.findAdminFailures,
        ),
      ).toEqual(['superadmin']);
    });
  });
});
