import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import type { BrandAccessService } from '@api/authorization/brand-access/brand-access.service';
import { OrganizationsService } from '@api/collections/organizations/services/organizations.service';
import { TaskCountersService } from '@api/collections/task-counters/services/task-counters.service';
import { TasksController } from '@api/collections/tasks/controllers/tasks.controller';
import { CreateTaskDto } from '@api/collections/tasks/dto/create-task.dto';
import { UpdateTaskDto } from '@api/collections/tasks/dto/update-task.dto';
import type { TaskDocument } from '@api/collections/tasks/schemas/task.schema';
import { TaskReviewAccessService } from '@api/collections/tasks/services/task-review-access.service';
import { TasksService } from '@api/collections/tasks/services/tasks.service';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import { ValidationPipe } from '@api/helpers/pipes/validation.pipe';
import { delegateFindOneSelect } from '@api-test/mocks/service.mocks';
import { MemberRole } from '@genfeedai/contracts';
import { TaskSerializer } from '@genfeedai/serializers';
import { testId } from '@helpers/testing/test-id.helper';
import { createMockLogger, type MockLogger } from '@libs/logger/logger.mock';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { BadRequestException, ForbiddenException } from '@nestjs/common';
import type { Request } from 'express';

vi.mock('@genfeedai/config', async (original) => ({
  ...(await original<typeof import('@genfeedai/config')>()),
  isCloudDeployment: () => true,
}));

const foreignBrandId = testId('brand', 9);

describe('TasksController', () => {
  const decide = vi.fn();
  const moduleRef = {
    get: () => ({
      resolveViewerAccess: async () => ({ canResolveWorkflowGates: true }),
      decide,
    }),
  };

  let controller: TasksController;
  let tasksService: {
    approve: ReturnType<typeof vi.fn>;
    areAllChildrenDone: ReturnType<typeof vi.fn>;
    create: ReturnType<typeof vi.fn>;
    dismiss: ReturnType<typeof vi.fn>;
    findByIdentifier: ReturnType<typeof vi.fn>;
    findChildren: ReturnType<typeof vi.fn>;
    findOne: ReturnType<typeof vi.fn>;
    findOneSelect: ReturnType<typeof vi.fn>;
    keepOutput: ReturnType<typeof vi.fn>;
    patch: ReturnType<typeof vi.fn>;
    requestChanges: ReturnType<typeof vi.fn>;
    trashOutput: ReturnType<typeof vi.fn>;
    unkeepOutput: ReturnType<typeof vi.fn>;
  };
  let taskCountersService: { getNextNumber: ReturnType<typeof vi.fn> };
  let organizationsService: {
    findOne: ReturnType<typeof vi.fn>;
    findOneSelect: ReturnType<typeof vi.fn>;
  };
  let taskRow: { findFirst: ReturnType<typeof vi.fn> };
  let brandAccess: {
    assert: ReturnType<typeof vi.fn>;
    resolve: ReturnType<typeof vi.fn>;
  };
  let loggerService: MockLogger;

  const organizationId = testId('org');
  const userId = testId('user');
  const brandId = testId('brand');

  const mockUser = {
    id: 'user-1',
    brandId,
    organizationId,
    userId,
  } as unknown as User;

  const mockRequest = {
    originalUrl: '/tasks',
  } as Request;

  beforeEach(() => {
    tasksService = {
      approve: vi.fn(),
      areAllChildrenDone: vi.fn(),
      create: vi.fn(),
      dismiss: vi.fn(),
      findByIdentifier: vi.fn(),
      findChildren: vi.fn().mockResolvedValue([]),
      findOne: vi.fn(),
      findOneSelect: delegateFindOneSelect(),
      keepOutput: vi.fn(),
      patch: vi.fn(),
      requestChanges: vi.fn(),
      trashOutput: vi.fn(),
      unkeepOutput: vi.fn(),
    };
    taskCountersService = {
      getNextNumber: vi.fn(),
    };
    organizationsService = {
      findOne: vi.fn(),
      findOneSelect: delegateFindOneSelect(),
    };
    loggerService = createMockLogger();

    brandAccess = {
      assert: vi.fn().mockResolvedValue(undefined),
      resolve: vi.fn().mockResolvedValue({ role: MemberRole.CREATOR }),
    };
    taskRow = { findFirst: vi.fn().mockResolvedValue({}) };

    controller = new TasksController(
      loggerService,
      tasksService as unknown as TasksService,
      taskCountersService as unknown as TaskCountersService,
      organizationsService as unknown as OrganizationsService,
      new TaskReviewAccessService(
        asPrismaService({ task: taskRow }),
        brandAccess as unknown as BrandAccessService,
      ),
      moduleRef as never,
      asPrismaService({
        brand: {
          // The organization holds every brand but the one marked foreign.
          findFirst: vi.fn(async ({ where }: { where: { id: string } }) =>
            where.id === foreignBrandId ? null : { id: where.id },
          ),
        },
      }),
    );

    vi.spyOn(TaskSerializer, 'serialize').mockImplementation(
      (data) =>
        ({
          data,
        }) as never,
    );
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.clearAllMocks();
  });

  it('should be defined', () => {
    expect(controller).toBeDefined();
  });

  describe('create', () => {
    it("refuses a brand that is not the organization's", async () => {
      organizationsService.findOne.mockResolvedValue({ prefix: 'GENA' });

      await expect(
        controller.create(mockRequest, mockUser, {
          brandId: foreignBrandId,
          title: 'Misplaced task',
        } as CreateTaskDto),
      ).rejects.toThrow(NotFoundException);
      await expect(
        controller.patch(mockRequest, mockUser, testId('task'), {
          brandId: foreignBrandId,
        } as UpdateTaskDto),
      ).rejects.toThrow(NotFoundException);

      expect(tasksService.create).not.toHaveBeenCalled();
      expect(tasksService.patch).not.toHaveBeenCalled();
    });

    it('creates a task with organization prefix and next counter number', async () => {
      const createdTask = {
        id: testId('task'),
        identifier: 'GENA-18',
        taskNumber: 18,
        title: 'Add task tests',
      } as TaskDocument;

      organizationsService.findOne.mockResolvedValue({ prefix: 'GENA' });
      taskCountersService.getNextNumber.mockResolvedValue(18);
      tasksService.create.mockResolvedValue(createdTask);

      const result = await controller.create(mockRequest, mockUser, {
        title: 'Add task tests',
      } as CreateTaskDto);

      expect(organizationsService.findOne).toHaveBeenCalledWith({
        id: organizationId,
      });
      expect(taskCountersService.getNextNumber).toHaveBeenCalledWith(
        organizationId,
      );
      expect(tasksService.create).toHaveBeenCalledWith(
        expect.objectContaining({
          brandId,
          identifier: 'GENA-18',
          organizationId,
          taskNumber: 18,
          title: 'Add task tests',
          userId,
        }),
      );
      expect('data' in result ? result.data : result).toEqual(createdTask);
    });

    it('uses an explicit canonical brand ID instead of the session default', async () => {
      const requestedBrandId = testId('brand', 2);
      organizationsService.findOne.mockResolvedValue({ prefix: 'GENA' });
      taskCountersService.getNextNumber.mockResolvedValue(19);
      tasksService.create.mockResolvedValue({
        id: testId('task', 2),
        title: 'Cross-brand task',
      });

      await controller.create(mockRequest, mockUser, {
        brandId: requestedBrandId,
        title: 'Cross-brand task',
      } as CreateTaskDto);

      expect(tasksService.create).toHaveBeenCalledWith(
        expect.objectContaining({ brandId: requestedBrandId }),
      );
    });

    describe('of a subtask', () => {
      const parentId = testId('parent');
      const parentBrandId = testId('brand', 3);
      const createSubtask = (dto: Partial<CreateTaskDto> = {}) =>
        controller.create(mockRequest, mockUser, {
          parentId,
          title: 'Subtask',
          ...dto,
        } as CreateTaskDto);

      beforeEach(() => {
        organizationsService.findOne.mockResolvedValue({ prefix: 'GENA' });
        taskCountersService.getNextNumber.mockResolvedValue(20);
        tasksService.create.mockResolvedValue({ id: testId('task', 3) });
        tasksService.findOne.mockResolvedValue({ brandId: parentBrandId });
      });

      it("takes the parent's brand when none is given", async () => {
        await createSubtask();

        expect(tasksService.create).toHaveBeenCalledWith(
          expect.objectContaining({ brandId: parentBrandId, parentId }),
        );
      });

      it('keeps the brand it is given', async () => {
        const requestedBrandId = testId('brand', 2);

        await createSubtask({ brandId: requestedBrandId });

        expect(tasksService.create).toHaveBeenCalledWith(
          expect.objectContaining({ brandId: requestedBrandId }),
        );
      });

      it('takes the current brand under a parent without one', async () => {
        tasksService.findOne.mockResolvedValue({ brandId: null });

        await createSubtask();

        expect(tasksService.create).toHaveBeenCalledWith(
          expect.objectContaining({ brandId }),
        );
      });

      it('is refused under a parent the caller cannot see', async () => {
        tasksService.findOne.mockResolvedValue(null);

        await expect(createSubtask()).rejects.toThrow(NotFoundException);
        expect(tasksService.create).not.toHaveBeenCalled();
      });
    });

    it('rejects creation when the organization is missing a prefix', async () => {
      organizationsService.findOne.mockResolvedValue({ prefix: undefined });

      await expect(
        controller.create(mockRequest, mockUser, {
          title: 'Blocked task',
        } as CreateTaskDto),
      ).rejects.toThrow(
        'Organization must have a prefix set before creating tasks',
      );

      expect(taskCountersService.getNextNumber).not.toHaveBeenCalled();
      expect(tasksService.create).not.toHaveBeenCalled();
    });
  });

  describe('buildFindAllQuery', () => {
    it('adds organization scope and optional filters to the match stage', () => {
      const parentId = testId('parent');
      const query = controller.buildFindAllQuery(mockUser, {
        assigneeAgentId: 'agent-1',
        assigneeUserId: 'user-2',
        goalId: 'goal-1',
        parentId,
        priority: 'high',
        projectId: 'project-1',
        status: 'todo',
      } as never);

      const matchStage = query as { where: Record<string, unknown> };

      expect(matchStage.where).toMatchObject({
        assigneeAgentId: 'agent-1',
        assigneeUserId: 'user-2',
        goalId: 'goal-1',
        isDeleted: false,
        priority: 'high',
        projectId: 'project-1',
        status: 'todo',
      });
      expect(matchStage.where.organizationId).toBe(organizationId);
      expect(matchStage.where.parentId).toEqual(expect.any(String));
      expect((matchStage.where.parentId as string).toString()).toBe(parentId);
    });
  });

  describe('canUserModifyEntity', () => {
    it('allows modification when the canonical organization ID matches', () => {
      const entity = {
        organizationId,
      } as TaskDocument;

      expect(controller.canUserModifyEntity(mockUser, entity)).toBe(true);
    });

    it('does not authorize from the legacy organization relation alias', () => {
      const entity = {
        organization: {
          id: organizationId,
        },
      } as unknown as TaskDocument;

      expect(controller.canUserModifyEntity(mockUser, entity)).toBe(false);
    });

    it('rejects modification when organizations differ', () => {
      const entity = {
        organizationId: testId('org', 2),
      } as TaskDocument;

      expect(controller.canUserModifyEntity(mockUser, entity)).toBe(false);
    });
  });

  describe('findByIdentifier', () => {
    it('returns a serialized task when found', async () => {
      const task = {
        id: testId('task'),
        identifier: 'GENA-18',
      } as TaskDocument;
      tasksService.findByIdentifier.mockResolvedValue(task);

      const result = await controller.findByIdentifier(
        mockRequest,
        mockUser,
        'GENA-18',
      );

      expect(tasksService.findByIdentifier).toHaveBeenCalledWith(
        'GENA-18',
        organizationId,
      );
      expect('data' in result ? result.data : result).toEqual(task);
    });

    it('throws when the identifier does not exist', async () => {
      tasksService.findByIdentifier.mockResolvedValue(null);

      await expect(
        controller.findByIdentifier(mockRequest, mockUser, 'GENA-404'),
      ).rejects.toThrow(NotFoundException);
    });
  });

  describe('findChildren', () => {
    it('loads children in the current organization scope', async () => {
      const taskId = testId('task');
      const children = [
        {
          id: taskId,
          title: 'Child task',
        },
      ] as TaskDocument[];
      tasksService.findChildren.mockResolvedValue(children);

      const result = await controller.findChildren(
        mockRequest,
        mockUser,
        taskId,
      );

      expect(tasksService.findChildren).toHaveBeenCalledWith(
        taskId,
        organizationId,
      );
      expect('data' in result ? result.data : result).toEqual(children);
    });
  });

  describe('review transitions via patch', () => {
    const taskId = testId('task');
    const task = {
      id: taskId,
      title: 'Review task',
    } as TaskDocument;

    beforeEach(() => {
      // A task nobody is assigned to: the open rule applies.
      taskRow.findFirst.mockResolvedValue({
        assigneeUserId: null,
        brandId: null,
        userId: null,
      });
    });

    it.each(['approved', 'dismissed', 'changes_requested'] as const)(
      'resolves a linked %s decision only through the gate',
      async (reviewState) => {
        const config = {
          source: 'review-gate',
          workflowId: 'wf',
          workflowExecutionId: 'run',
          nodeId: 'gate',
        };
        const approved = reviewState === 'approved';
        const closed = {
          ...task,
          reviewState: approved ? 'approved' : 'dismissed',
        };
        tasksService.findOneSelect.mockResolvedValue({ config });
        tasksService.findOne.mockResolvedValue(closed);
        decide
          .mockResolvedValueOnce({ status: approved ? 'approved' : 'rejected' })
          .mockRejectedValueOnce(new Error('already resolved'));
        const submit = () =>
          controller.patch(mockRequest, mockUser, taskId, {
            reviewState,
            reason: 'review',
          } as UpdateTaskDto);
        await expect(submit()).resolves.toMatchObject({ data: closed });
        expect(decide).toHaveBeenCalledWith(
          mockUser,
          expect.objectContaining({ canResolveWorkflowGates: true }),
          {
            decision: approved ? 'approve' : 'reject',
            itemId: 'workflow_review_gate:run:gate',
            reason: 'review',
          },
          { taskId, workflowId: 'wf' },
        );
        await expect(submit()).rejects.toThrow('already resolved');
        expect(tasksService.approve).not.toHaveBeenCalled();
        expect(tasksService.dismiss).not.toHaveBeenCalled();
        expect(tasksService.requestChanges).not.toHaveBeenCalled();
      },
    );

    it('routes reviewState=approved to the approve action', async () => {
      tasksService.approve.mockResolvedValue(task);

      const result = await controller.patch(mockRequest, mockUser, taskId, {
        reviewState: 'approved',
      } as UpdateTaskDto);

      expect(tasksService.approve).toHaveBeenCalledWith(
        taskId,
        organizationId,
        userId,
        { userId, organizationId, isApiKey: false, scopes: [] },
      );
      expect('data' in result ? result.data : result).toEqual(task);
    });

    it('routes reviewState=changes_requested with the reason', async () => {
      tasksService.requestChanges.mockResolvedValue(task);

      await controller.patch(mockRequest, mockUser, taskId, {
        reason: 'tighten the hook',
        reviewState: 'changes_requested',
      } as UpdateTaskDto);

      expect(tasksService.requestChanges).toHaveBeenCalledWith(
        taskId,
        organizationId,
        userId,
        'tighten the hook',
        { userId, organizationId, isApiKey: false, scopes: [] },
      );
    });

    it('routes reviewState=dismissed', async () => {
      tasksService.dismiss.mockResolvedValue(task);

      await controller.patch(mockRequest, mockUser, taskId, {
        reviewState: 'dismissed',
      } as UpdateTaskDto);

      expect(tasksService.dismiss).toHaveBeenCalledWith(
        taskId,
        organizationId,
        userId,
        undefined,
        { userId, organizationId, isApiKey: false, scopes: [] },
      );
    });

    describe('a task assigned to a reviewer', () => {
      const reviewerId = testId('reviewer');
      const requesterId = testId('requester');
      const assigned = {
        assigneeUserId: reviewerId,
        brandId,
        id: taskId,
        userId: requesterId,
      };
      const as = (id: string) =>
        ({ ...mockUser, id, userId: id }) as unknown as User;

      beforeEach(() => {
        taskRow.findFirst.mockResolvedValue(assigned);
        tasksService.approve.mockResolvedValue(task);
        tasksService.requestChanges.mockResolvedValue(task);
        tasksService.dismiss.mockResolvedValue(task);
        tasksService.patch.mockResolvedValue(task);
      });

      it('lets the reviewer approve and request changes', async () => {
        await expect(
          controller.patch(mockRequest, as(reviewerId), taskId, {
            reviewState: 'approved',
          } as UpdateTaskDto),
        ).resolves.toBeDefined();
        await expect(
          controller.patch(mockRequest, as(reviewerId), taskId, {
            reason: 'tighten the hook',
            reviewState: 'changes_requested',
          } as UpdateTaskDto),
        ).resolves.toBeDefined();
      });

      it('refuses another member, the requester included', async () => {
        for (const memberId of [testId('other'), requesterId]) {
          await expect(
            controller.patch(mockRequest, as(memberId), taskId, {
              reviewState: 'approved',
            } as UpdateTaskDto),
          ).rejects.toThrow(ForbiddenException);
          await expect(
            controller.patch(mockRequest, as(memberId), taskId, {
              reason: 'no',
              reviewState: 'changes_requested',
            } as UpdateTaskDto),
          ).rejects.toThrow(ForbiddenException);
        }
        expect(tasksService.approve).not.toHaveBeenCalled();
        expect(tasksService.requestChanges).not.toHaveBeenCalled();
      });

      it('refuses the reviewer once they no longer reach the brand', async () => {
        brandAccess.assert.mockRejectedValue(
          new ForbiddenException('Brand access denied'),
        );

        await expect(
          controller.patch(mockRequest, as(reviewerId), taskId, {
            reviewState: 'approved',
          } as UpdateTaskDto),
        ).rejects.toThrow(ForbiddenException);
      });

      it('lets an organization admin decide', async () => {
        brandAccess.resolve.mockResolvedValue({ role: MemberRole.ADMIN });

        await expect(
          controller.patch(mockRequest, as(testId('admin')), taskId, {
            reviewState: 'approved',
          } as UpdateTaskDto),
        ).resolves.toBeDefined();
      });

      it('lets the requester withdraw the request, but nobody else', async () => {
        await expect(
          controller.patch(mockRequest, as(requesterId), taskId, {
            reviewState: 'dismissed',
          } as UpdateTaskDto),
        ).resolves.toBeDefined();
        await expect(
          controller.patch(mockRequest, as(testId('other')), taskId, {
            reviewState: 'dismissed',
          } as UpdateTaskDto),
        ).rejects.toThrow(ForbiddenException);
      });

      it('keeps another member from reassigning the review to themselves', async () => {
        const other = testId('other');

        await expect(
          controller.patch(mockRequest, as(other), taskId, {
            assigneeUserId: other,
          } as UpdateTaskDto),
        ).rejects.toThrow(ForbiddenException);
        expect(tasksService.patch).not.toHaveBeenCalled();
      });
    });

    // The global pipe hands the controller a class instance on which fields
    // UpdateTaskDto declares itself exist as `undefined` when left out.
    describe('a body that went through the global validation pipe', () => {
      const parse = async (body: Record<string, unknown>) =>
        (await new ValidationPipe().transform(body, {
          metatype: UpdateTaskDto,
          type: 'body',
        })) as UpdateTaskDto;

      it.each([
        ['approved', 'approve', undefined],
        ['changes_requested', 'requestChanges', 'tighten the hook'],
        ['dismissed', 'dismiss', undefined],
        ['dismissed', 'dismiss', 'no longer needed'],
      ] as const)(
        'accepts reviewState=%s through %s (reason: %s)',
        async (reviewState, action, reason) => {
          tasksService[action].mockResolvedValue(task);
          const body = await parse({ reviewState, ...(reason && { reason }) });

          const result = await controller.patch(
            mockRequest,
            mockUser,
            taskId,
            body,
          );

          expect('data' in result ? result.data : result).toEqual(task);
          expect(tasksService[action]).toHaveBeenCalledOnce();
        },
      );

      it.each([{ title: 'also renaming' }, { isDeleted: false }])(
        'still rejects a transition combined with %o',
        async (extra) => {
          const body = await parse({ reviewState: 'dismissed', ...extra });

          await expect(
            controller.patch(mockRequest, mockUser, taskId, body),
          ).rejects.toThrow(BadRequestException);
          expect(tasksService.dismiss).not.toHaveBeenCalled();
        },
      );
    });

    it('rejects a reviewState transition mixed with other fields', async () => {
      await expect(
        controller.patch(mockRequest, mockUser, taskId, {
          reviewState: 'approved',
          title: 'also renaming',
        } as UpdateTaskDto),
      ).rejects.toThrow(BadRequestException);

      expect(tasksService.approve).not.toHaveBeenCalled();
    });
  });

  describe('output actions', () => {
    const taskId = testId('task');
    const outputId = testId('output');
    const task = {
      id: taskId,
      title: 'Review task',
    } as TaskDocument;

    it('keeps an output when isKept is true', async () => {
      tasksService.keepOutput.mockResolvedValue(task);

      const result = await controller.setOutputKept(
        mockRequest,
        mockUser,
        taskId,
        outputId,
        { isKept: true },
      );

      expect(tasksService.keepOutput).toHaveBeenCalledWith(
        taskId,
        outputId,
        organizationId,
        userId,
        { userId, organizationId, isApiKey: false, scopes: [] },
      );
      expect('data' in result ? result.data : result).toEqual(task);
    });

    it('un-keeps an output when isKept is false', async () => {
      tasksService.unkeepOutput.mockResolvedValue(task);

      await controller.setOutputKept(mockRequest, mockUser, taskId, outputId, {
        isKept: false,
      });

      expect(tasksService.unkeepOutput).toHaveBeenCalledWith(
        taskId,
        outputId,
        organizationId,
      );
    });

    it('passes the reviewer user id when trashing an output', async () => {
      tasksService.trashOutput.mockResolvedValue(task);

      const result = await controller.trashOutput(
        mockRequest,
        mockUser,
        taskId,
        outputId,
      );

      expect(tasksService.trashOutput).toHaveBeenCalledWith(
        taskId,
        outputId,
        organizationId,
        userId,
        { userId, organizationId, isApiKey: false, scopes: [] },
      );
      expect('data' in result ? result.data : result).toEqual(task);
    });
  });
});
