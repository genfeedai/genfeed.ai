import { TaskFeedbackMemoryAdapterService } from '@api/collections/agent-memories/services/task-feedback-memory-adapter.service';
import { IngredientsService } from '@api/collections/ingredients/services/ingredients.service';
import type { TaskDocument } from '@api/collections/tasks/schemas/task.schema';
import type { TasksService } from '@api/collections/tasks/services/tasks.service';
import type {
  CollaborationAlertsService,
  ReviewDecidedAlert,
} from '@api/services/collaboration-alerts/collaboration-alerts.service';
import { NotificationsPublisherService } from '@api/services/notifications/publisher/notifications-publisher.service';
import { delegateFindOneSelect } from '@api-test/mocks/service.mocks';

import { TaskActionsService } from './task-actions.service';

describe('TaskActionsService', () => {
  const organizationId = 'org-1';
  const taskId = 'task-1';
  const reviewerUserId = 'reviewer-1';
  const assigneeUserId = 'assignee-1';
  const outputId = 'output-1';

  const baseTask = {
    id: taskId,
    approvedOutputIds: [],
    assigneeUserId,
    brandId: 'brand-1',
    eventStream: [],
    identifier: 'GENA-12',
    linkedApprovalIds: [],
    linkedOutputIds: [outputId],
    linkedExecutionIds: [],
    organizationId,
    outputType: 'post',
    platforms: ['x'],
    priority: 'medium',
    request: 'Draft the launch update.',
    reviewState: 'pending_approval',
    reviewTriggered: true,
    skillVariantIds: [],
    skillsUsed: [],
    status: 'in_review',
    title: 'Launch update',
  } as unknown as TaskDocument;

  let currentTask: TaskDocument;
  let tasksService: {
    patch: ReturnType<typeof vi.fn>;
    requireTask: ReturnType<typeof vi.fn>;
  };
  let ingredientsService: {
    findOne: ReturnType<typeof vi.fn>;
    findOneSelect: ReturnType<typeof vi.fn>;
    patch: ReturnType<typeof vi.fn>;
  };
  let notificationsPublisher: { emit: ReturnType<typeof vi.fn> };
  let taskFeedbackMemoryAdapter: {
    captureFromTaskReview: ReturnType<typeof vi.fn>;
  };
  let service: TaskActionsService;
  let memories: Record<string, unknown>[];
  let decisionAlerts: ReviewDecidedAlert[];

  beforeEach(() => {
    memories = [];
    decisionAlerts = [];
    currentTask = { ...baseTask, eventStream: [] };
    tasksService = {
      patch: vi.fn().mockImplementation((_id, data) => {
        currentTask = { ...currentTask, ...data };
        return Promise.resolve(currentTask);
      }),
      requireTask: vi
        .fn()
        .mockImplementation(() => Promise.resolve(currentTask)),
    };
    ingredientsService = {
      findOne: vi.fn().mockResolvedValue({ id: outputId }),
      findOneSelect: delegateFindOneSelect(),
      patch: vi.fn().mockResolvedValue(undefined),
    };
    notificationsPublisher = {
      emit: vi.fn().mockResolvedValue(undefined),
    };
    taskFeedbackMemoryAdapter = {
      captureFromTaskReview: vi.fn(async (input: Record<string, unknown>) => {
        memories.push(input);
        return true;
      }),
    };

    service = new TaskActionsService(
      tasksService as unknown as TasksService,
      ingredientsService as unknown as IngredientsService,
      notificationsPublisher as unknown as NotificationsPublisherService,
      taskFeedbackMemoryAdapter as unknown as TaskFeedbackMemoryAdapterService,
      {
        notifyReviewDecided: async (alert: ReviewDecidedAlert) => {
          decisionAlerts.push(alert);
        },
      } as unknown as CollaborationAlertsService,
    );
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it('addresses task events to the people who see the brand of the task', async () => {
    const audiences: unknown[] = [];
    notificationsPublisher.emit.mockImplementation(
      async (_path: string, _payload: unknown, audience: unknown) => {
        audiences.push(audience);
      },
    );

    currentTask = { ...baseTask, eventStream: [], userId: 'requester-1' };
    await service.approve(taskId, organizationId, reviewerUserId);

    expect(audiences).toEqual([
      { brandId: 'brand-1', organizationId, startedBy: 'requester-1' },
      { brandId: 'brand-1', organizationId, startedBy: 'requester-1' },
    ]);
  });

  it('captures approval feedback memory with the reviewer user id', async () => {
    await service.approve(taskId, organizationId, reviewerUserId);

    expect(currentTask).toMatchObject({
      reviewState: 'approved',
      status: 'done',
    });
    expect(memories).toEqual([
      expect.objectContaining({
        decision: 'approved',
        organizationId,
        task: expect.objectContaining({
          completedAt: expect.any(Date),
          reviewState: 'approved',
          status: 'done',
        }),
        userId: reviewerUserId,
      }),
    ]);
  });

  it('captures requested-change feedback memory with the reviewer note', async () => {
    await service.requestChanges(
      taskId,
      organizationId,
      reviewerUserId,
      'Tighten the hook.',
    );

    expect(memories).toEqual([
      expect.objectContaining({
        decision: 'changes_requested',
        note: 'Tighten the hook.',
        organizationId,
        task: expect.objectContaining({
          requestedChangesReason: 'Tighten the hook.',
          reviewState: 'changes_requested',
        }),
        userId: reviewerUserId,
      }),
    ]);
  });

  describe('review decisions on a Library asset (#9947)', () => {
    const requesterUserId = 'requester-1';
    const reviewTask = {
      ...baseTask,
      linkedEntities: [{ entityId: 'ingredient-1', entityModel: 'Ingredient' }],
      title: 'Review: Spring teaser',
      userId: requesterUserId,
    } as unknown as TaskDocument;

    it('tells the requester an approval', async () => {
      currentTask = reviewTask;

      await service.approve(taskId, organizationId, reviewerUserId);

      expect(decisionAlerts).toEqual([
        {
          actorUserId: reviewerUserId,
          brandId: 'brand-1',
          decision: 'approved',
          ingredientId: 'ingredient-1',
          label: 'Spring teaser',
          organizationId,
          reason: undefined,
          recipientUserId: requesterUserId,
          taskId,
        },
      ]);
    });

    it('tells the requester the changes asked for', async () => {
      currentTask = reviewTask;

      await service.requestChanges(
        taskId,
        organizationId,
        reviewerUserId,
        'Tighten the hook.',
      );

      expect(decisionAlerts).toEqual([
        expect.objectContaining({
          decision: 'changes_requested',
          reason: 'Tighten the hook.',
          recipientUserId: requesterUserId,
        }),
      ]);
    });

    it('tells nobody about a task that is not a review of an asset', async () => {
      currentTask = { ...baseTask, userId: requesterUserId } as TaskDocument;

      await service.approve(taskId, organizationId, reviewerUserId);

      expect(decisionAlerts).toEqual([]);
    });
  });

  it('captures kept output feedback memory with the output id', async () => {
    await service.keepOutput(taskId, outputId, organizationId, reviewerUserId);

    expect(memories).toEqual([
      expect.objectContaining({
        decision: 'output_kept',
        organizationId,
        outputId,
        task: expect.objectContaining({
          approvedOutputIds: [outputId],
        }),
        userId: reviewerUserId,
      }),
    ]);
  });

  it('falls back to the task assignee when approval actor is omitted', async () => {
    await service.approve(taskId, organizationId);

    expect(memories).toEqual([
      expect.objectContaining({
        decision: 'approved',
        userId: assigneeUserId,
      }),
    ]);
  });

  it('omits feedback memory user id when optional actor and assignee are missing', async () => {
    delete currentTask.assigneeUserId;

    await service.approve(taskId, organizationId);
    await service.keepOutput(taskId, outputId, organizationId);
    await service.trashOutput(taskId, outputId, organizationId);

    expect(memories).toEqual([
      expect.not.objectContaining({ userId: expect.anything() }),
      expect.not.objectContaining({ userId: expect.anything() }),
      expect.not.objectContaining({ userId: expect.anything() }),
    ]);
    expect(memories.map((memory) => 'userId' in memory)).toEqual([
      false,
      false,
      false,
    ]);
  });
});
