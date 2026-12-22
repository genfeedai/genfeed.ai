import { TASKS_SERVICE } from '@api/collections/tasks/tasks.tokens';
import { ReviewGateNotificationService } from '@api/collections/workflows/services/review-gate-notification.service';
import type { PendingReviewGateState } from '@api/collections/workflows/services/workflow-executor.types';
import { ActivityRecorderService } from '@api/services/activity-recording/activity-recorder.service';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import {
  ActivityKey,
  NotificationChannel,
  YOUTUBE_APP_ONLY_MESSAGE,
} from '@genfeedai/contracts';
import { LoggerService } from '@libs/logger/logger.service';
import { HttpService } from '@nestjs/axios';
import { ModuleRef } from '@nestjs/core';
import { Test, TestingModule } from '@nestjs/testing';
import { of } from 'rxjs';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const pinnedWebhookAgent = { options: { servername: 'example.com' } };
const assertSafeWebhookEndpoint = vi.fn().mockResolvedValue({
  addresses: [{ address: '93.184.216.34', family: 4 }],
  hostname: 'example.com',
  url: new URL('https://example.com/hook'),
});
const createPinnedWebhookAgent = vi.fn(
  (_endpoint: unknown) => pinnedWebhookAgent,
);
vi.mock('@api/services/webhook-client/webhook-endpoint.validator', () => ({
  assertSafeWebhookEndpoint: (url: string) => assertSafeWebhookEndpoint(url),
  createPinnedWebhookAgent: (endpoint: unknown) =>
    createPinnedWebhookAgent(endpoint),
}));

const CTX = {
  executionId: 'exec-1',
  organizationId: 'org-1',
  ownerUserId: 'user-1',
  workflowId: 'wf-1',
  workflowLabel: 'My Workflow',
};

function pending(
  overrides: Partial<PendingReviewGateState> = {},
): PendingReviewGateState {
  return {
    autoApproveIfNoResponse: false,
    inputCaption: 'A caption',
    inputMedia: null,
    nodeId: 'node-1',
    notifyChannels: [],
    rawCaption: 'A caption',
    rawMedia: null,
    requestedAt: new Date(0).toISOString(),
    timeoutHours: 24,
    ...overrides,
  };
}

describe('ReviewGateNotificationService', () => {
  let service: ReviewGateNotificationService;
  let logger: {
    error: ReturnType<typeof vi.fn>;
    warn: ReturnType<typeof vi.fn>;
  };
  let activityRecorder: { record: ReturnType<typeof vi.fn> };
  let httpService: { post: ReturnType<typeof vi.fn> };
  let tasksService: {
    closeReviewed: ReturnType<typeof vi.fn>;
    create: ReturnType<typeof vi.fn>;
  };
  let prisma: { user: { findUnique: ReturnType<typeof vi.fn> } };

  beforeEach(async () => {
    assertSafeWebhookEndpoint.mockClear();
    createPinnedWebhookAgent.mockClear();
    logger = { error: vi.fn(), warn: vi.fn() };
    activityRecorder = {
      record: vi.fn().mockResolvedValue({ id: 'activity-1' }),
    };
    httpService = { post: vi.fn().mockReturnValue(of({ data: {} })) };
    tasksService = {
      closeReviewed: vi.fn().mockResolvedValue(undefined),
      create: vi.fn().mockResolvedValue({ id: 'task-1' }),
    };
    prisma = {
      user: {
        findUnique: vi.fn().mockResolvedValue({ email: 'owner@example.com' }),
      },
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ReviewGateNotificationService,
        { provide: LoggerService, useValue: logger },
        { provide: PrismaService, useValue: prisma },
        { provide: ActivityRecorderService, useValue: activityRecorder },
        { provide: HttpService, useValue: httpService },
        {
          provide: ModuleRef,
          useValue: { get: vi.fn().mockImplementation(() => tasksService) },
        },
        { provide: TASKS_SERVICE, useValue: tasksService },
      ],
    }).compile();

    service = module.get(ReviewGateNotificationService);
  });

  function recordedDestinations(): unknown {
    const [input] = activityRecorder.record.mock.calls[0] ?? [];
    return input?.alert?.destinations;
  }

  it('records the bell alert with no external channel when none is configured', async () => {
    const result = await service.dispatchPendingNotifications(pending(), CTX);
    expect(result).toEqual({});
    expect(activityRecorder.record).toHaveBeenCalledWith(
      expect.objectContaining({
        alert: expect.objectContaining({
          deduplicationKey: 'workflow-review-requested/exec-1/node-1',
          destinations: [],
        }),
        entityId: 'exec-1',
        key: ActivityKey.WORKFLOW_REVIEW_REQUESTED,
        organizationId: 'org-1',
        userId: 'user-1',
        value: 'My Workflow',
      }),
    );
    expect(httpService.post).not.toHaveBeenCalled();
    expect(tasksService.create).not.toHaveBeenCalled();
  });

  it('emails the owner when the email channel is configured with no explicit recipient', async () => {
    await service.dispatchPendingNotifications(
      pending({ notifyChannels: [NotificationChannel.EMAIL] }),
      CTX,
    );

    expect(prisma.user.findUnique).toHaveBeenCalled();
    expect(recordedDestinations()).toEqual([
      {
        destination: 'owner@example.com',
        message: expect.objectContaining({
          action: 'review_gate_pending',
          payload: expect.objectContaining({
            to: 'owner@example.com',
            workflowId: 'wf-1',
          }),
          type: 'email',
        }),
      },
    ]);
  });

  it('prefers the explicit notifyEmail over the owner email', async () => {
    await service.dispatchPendingNotifications(
      pending({
        notifyChannels: [NotificationChannel.EMAIL],
        notifyEmail: 'reviewer@example.com',
      }),
      CTX,
    );

    expect(prisma.user.findUnique).not.toHaveBeenCalled();
    expect(recordedDestinations()).toEqual([
      expect.objectContaining({ destination: 'reviewer@example.com' }),
    ]);
  });

  it('posts to the configured webhook url only after the SSRF guard passes', async () => {
    await service.dispatchPendingNotifications(
      pending({
        notifyChannels: [NotificationChannel.WEBHOOK],
        webhookUrl: 'https://example.com/hook',
      }),
      CTX,
    );

    expect(assertSafeWebhookEndpoint).toHaveBeenCalledWith(
      'https://example.com/hook',
    );
    expect(httpService.post).toHaveBeenCalledWith(
      'https://example.com/hook',
      expect.objectContaining({ event: 'review_gate.pending' }),
      expect.objectContaining({
        headers: { Host: 'example.com' },
        httpsAgent: pinnedWebhookAgent,
        maxRedirects: 0,
        timeout: 8000,
      }),
    );
    expect(createPinnedWebhookAgent).toHaveBeenCalledWith(
      expect.objectContaining({
        addresses: [{ address: '93.184.216.34', family: 4 }],
        hostname: 'example.com',
      }),
    );
  });

  it('does not post when the SSRF guard rejects the url', async () => {
    assertSafeWebhookEndpoint.mockRejectedValueOnce(new Error('blocked host'));

    await service.dispatchPendingNotifications(
      pending({
        notifyChannels: [NotificationChannel.WEBHOOK],
        webhookUrl: 'http://169.254.169.254/latest',
      }),
      CTX,
    );

    expect(httpService.post).not.toHaveBeenCalled();
  });

  it('sends a slack message to the configured channel', async () => {
    await service.dispatchPendingNotifications(
      pending({
        notifyChannels: [NotificationChannel.SLACK],
        slackChannel: '#content-review',
      }),
      CTX,
    );

    expect(recordedDestinations()).toEqual([
      {
        destination: '#content-review',
        message: {
          action: 'send_message',
          payload: {
            chatId: '#content-review',
            message: expect.stringContaining('My Workflow'),
          },
          type: 'slack',
        },
      },
    ]);
  });

  it('creates a task-inbox task and returns its id', async () => {
    const result = await service.dispatchPendingNotifications(
      pending({ notifyChannels: [NotificationChannel.TASK_INBOX] }),
      CTX,
    );

    expect(tasksService.create).toHaveBeenCalledWith(
      expect.objectContaining({
        organizationId: 'org-1',
        reviewState: 'pending_approval',
        status: 'in_review',
      }),
    );
    expect(result.taskId).toBe('task-1');
  });

  it('still opens the task-inbox task when recording the request fails', async () => {
    activityRecorder.record.mockRejectedValueOnce(new Error('db down'));

    await expect(
      service.dispatchPendingNotifications(
        pending({
          notifyChannels: [
            NotificationChannel.EMAIL,
            NotificationChannel.TASK_INBOX,
          ],
        }),
        CTX,
      ),
    ).resolves.toEqual({ taskId: 'task-1' });
  });

  describe('resolvePendingTask', () => {
    it.each([
      { isApproved: true, outcome: 'approved' },
      { isApproved: false, outcome: 'rejected' },
      { isApproved: false, outcome: 'timeout' },
    ] as const)(
      'closes the task in its organization when the gate is $outcome',
      async ({ isApproved, outcome }) => {
        await service.resolvePendingTask('org-1', 'task-1', outcome);
        expect(tasksService.closeReviewed).toHaveBeenCalledWith(
          'org-1',
          'task-1',
          isApproved,
        );
      },
    );

    it('never throws into the resolution path', async () => {
      tasksService.closeReviewed.mockRejectedValue(new Error('unavailable'));
      await expect(
        service.resolvePendingTask('org-1', 'task-1', 'approved'),
      ).resolves.toBeUndefined();
      expect(logger.error).toHaveBeenCalledOnce();
    });

    it('is a no-op when no task id is present', async () => {
      await service.resolvePendingTask('org-1', undefined, 'approved');
      expect(tasksService.closeReviewed).not.toHaveBeenCalled();
    });
  });

  describe('drafts of a YouTube workflow', () => {
    const draft = {
      inputCaption: 'My next video',
      inputMedia: 'https://cdn/video.mp4',
    };
    const webhook = {
      ...draft,
      notifyChannels: [NotificationChannel.WEBHOOK],
      webhookUrl: 'https://example.com/hook',
    };

    it('tells the webhook a review waits without sending the draft', async () => {
      await service.dispatchPendingNotifications(pending(webhook), {
        ...CTX,
        isYoutubeWorkflow: true,
      });
      const [, body] = httpService.post.mock.calls[0];
      expect(body).toMatchObject({
        event: 'review_gate.pending',
        notice: YOUTUBE_APP_ONLY_MESSAGE,
      });
      expect(JSON.stringify(body)).not.toContain('My next video');
      expect(JSON.stringify(body)).not.toContain('video.mp4');
    });

    it('still sends the draft of any other workflow', async () => {
      await service.dispatchPendingNotifications(pending(webhook), CTX);
      const [, body] = httpService.post.mock.calls[0];
      expect(body).toMatchObject(draft);
      expect(body).not.toHaveProperty('notice');
    });

    it('replaces the caption in Slack', async () => {
      await service.dispatchPendingNotifications(
        pending({
          ...draft,
          notifyChannels: [NotificationChannel.SLACK],
          slackChannel: '#content-review',
        }),
        { ...CTX, isYoutubeWorkflow: true },
      );
      const sent = JSON.stringify(recordedDestinations());
      expect(sent).toContain(YOUTUBE_APP_ONLY_MESSAGE);
      expect(sent).not.toContain('My next video');
    });
  });
});
