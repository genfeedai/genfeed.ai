import type { PostEntity } from '@api/collections/posts/entities/post.entity';
import type { ActivityRecorderService } from '@api/services/activity-recording/activity-recorder.service';
import type { RecordActivityInput } from '@api/services/activity-recording/activity-recording.types';
import { TargetExecutionState } from '@genfeedai/contracts';
import { createMockLogger } from '@libs/logger/logger.mock';
import * as Sentry from '@sentry/nestjs';
import {
  SCHEDULED_POST_MISSED_CODE,
  SCHEDULED_POST_MISSED_MESSAGE,
} from '@workers/services/scheduled-post.constants';
import { ScheduledPostFailureService } from '@workers/services/scheduled-post-failure.service';
import type { SchedulerPublishStateService } from '@workers/services/scheduler-publish-state.service';

interface ChildTarget {
  error?: { code: string };
  groupId?: string;
  organizationId?: string;
  reason?: string;
  state: TargetExecutionState;
}

function createHarness() {
  const state = {
    activities: [] as RecordActivityInput[],
    errors: [] as Array<{ context: Record<string, unknown>; message: string }>,
    // Children by id. A transition only applies from one of the allowed prior
    // states, as the guarded update does in the database.
    children: new Map<string, ChildTarget>(),
    isActivityStoreDown: false,
    unreachableChildren: new Set<string>(),
  };
  const service = new ScheduledPostFailureService(
    createMockLogger({
      error: (message: string, context: Record<string, unknown>) => {
        state.errors.push({ context, message });
      },
    }),
    {
      record: async (activity: RecordActivityInput) => {
        if (state.isActivityStoreDown) {
          throw new Error('activity store unavailable');
        }
        state.activities.push(activity);
      },
    } as unknown as ActivityRecorderService,
    {
      transitionPost: async (
        target: { groupId?: string; id: string; organizationId: string },
        update: {
          error: { code: string };
          executionState: TargetExecutionState;
        },
        reason: string,
        guard: { priorExecutionStates: TargetExecutionState[] },
      ) => {
        if (state.unreachableChildren.has(target.id)) {
          throw new Error('transition failed');
        }
        const child = state.children.get(target.id);
        if (!child || !guard.priorExecutionStates.includes(child.state)) {
          return false;
        }
        state.children.set(target.id, {
          error: update.error,
          groupId: target.groupId,
          organizationId: target.organizationId,
          reason,
          state: update.executionState,
        });
        return true;
      },
    } as unknown as SchedulerPublishStateService,
  );
  return { service, state };
}

function parent(children: Array<{ groupId?: string; id: string }>): PostEntity {
  return {
    children,
    id: { toString: () => 'post-1' },
    organizationId: 'org-1',
  } as unknown as PostEntity;
}

vi.mock('@sentry/nestjs', () => ({ captureException: vi.fn() }));

describe('ScheduledPostFailureService', () => {
  describe('notifyTerminalFailure', () => {
    function post(): PostEntity {
      return {
        ...parent([]),
        organizationId: 'org-1',
        platform: 'twitter',
        retryCount: 0,
      } as unknown as PostEntity;
    }

    beforeEach(() => {
      vi.mocked(Sentry.captureException).mockClear();
    });

    it('tells the owner a duplicate X post failed, without reporting it as a fault', async () => {
      const { service, state } = createHarness();

      await service.notifyTerminalFailure(
        post(),
        'duplicate_content',
        'Request failed with code 403 - You are not allowed to create a Tweet with duplicate content.',
      );

      expect(state.activities).toHaveLength(1);
      expect(Sentry.captureException).not.toHaveBeenCalled();
    });

    it('tells the owner a reply-restricted X post failed, without reporting it as a fault', async () => {
      const { service, state } = createHarness();

      await service.notifyTerminalFailure(
        post(),
        'reply_restricted',
        'Request failed with code 403 - Authorization Error: You can only reply to or quote posts where you are mentioned or are the author.',
      );

      expect(state.activities).toHaveLength(1);
      expect(Sentry.captureException).not.toHaveBeenCalled();
    });

    it('shows a missed post in the app only, and any other failure everywhere', async () => {
      const { service, state } = createHarness();

      for (const code of [
        SCHEDULED_POST_MISSED_CODE,
        'publish_validation_failed',
      ]) {
        await service.notifyTerminalFailure(
          post(),
          code,
          SCHEDULED_POST_MISSED_MESSAGE,
        );
      }

      expect(
        state.activities.map(({ alert, value }) => [value, alert?.channels]),
      ).toEqual([
        [SCHEDULED_POST_MISSED_MESSAGE, ['in_app']],
        [SCHEDULED_POST_MISSED_MESSAGE, undefined],
      ]);
      expect(Sentry.captureException).not.toHaveBeenCalled();
    });

    it('tells the owner and reports refused TikTok settings once', async () => {
      const { service, state } = createHarness();

      await service.notifyTerminalFailure(
        post(),
        'tiktok_settings_rejected',
        'TikTok does not allow "Everyone" for this account. It allows: Only me.',
      );

      expect(state.activities.map(({ value }) => value)).toEqual([
        'TikTok does not allow "Everyone" for this account. It allows: Only me.',
      ]);
      expect(Sentry.captureException).toHaveBeenCalledTimes(1);
      expect(state.errors).toEqual([]);
    });

    it('reports an exhausted provider balance once, under one fingerprint', async () => {
      const { service, state } = createHarness();

      await service.notifyTerminalFailure(
        post(),
        'provider_credits_depleted',
        'X API credits depleted or monthly spend cap reached. Add credits or raise the spend cap in the X developer account, then retry.',
      );
      await service.notifyTerminalFailure(
        post(),
        'provider_credits_depleted',
        'X API credits depleted or monthly spend cap reached. Add credits or raise the spend cap in the X developer account, then retry.',
      );

      expect(state.activities).toHaveLength(2);
      expect(Sentry.captureException).toHaveBeenCalledTimes(1);
      expect(Sentry.captureException).toHaveBeenCalledWith(
        expect.any(Error),
        expect.objectContaining({
          fingerprint: [
            'scheduled-post-publish-failed',
            'provider_credits_depleted',
          ],
        }),
      );
    });

    it.each([
      [
        'a typed cause',
        { code: 'provider_unavailable' },
        'provider_unavailable',
      ],
      ['a code we did not assign', { code: 'raw_provider_code' }, 'unknown'],
      ['no stored error', undefined, 'unknown'],
    ])(
      'reports spent retries with %s and no provider text',
      async (_name, targetError, cause) => {
        const { service, state } = createHarness();
        const failed = {
          ...post(),
          targetError: targetError && {
            ...targetError,
            message: 'raw provider response',
          },
        } as unknown as PostEntity;

        await service.notifyTerminalFailure(
          failed,
          'publish_retries_exhausted',
          'Provider publish retries exhausted. Last error: raw provider response',
        );

        expect(state.activities).toHaveLength(1);
        const [error, report] = vi.mocked(Sentry.captureException).mock
          .calls[0];
        expect((error as Error).message).toBe(
          `Provider publish retries exhausted (${cause})`,
        );
        expect(report).toMatchObject({
          fingerprint: [
            'scheduled-post-publish-failed',
            'publish_retries_exhausted',
            cause,
          ],
          tags: { 'publish.cause': cause },
        });
        expect(JSON.stringify(report)).not.toContain('raw provider response');
      },
    );

    it('reports each cause of spent retries separately', async () => {
      const { service } = createHarness();

      for (const code of ['provider_unavailable', 'outcome_unknown']) {
        await service.notifyTerminalFailure(
          { ...post(), targetError: { code } } as unknown as PostEntity,
          'publish_retries_exhausted',
          'Provider publish retries exhausted',
        );
      }

      expect(
        vi
          .mocked(Sentry.captureException)
          .mock.calls.map(([error]) => (error as Error).message),
      ).toEqual([
        'Provider publish retries exhausted (provider_unavailable)',
        'Provider publish retries exhausted (outcome_unknown)',
      ]);
    });
  });

  describe('notifyPublishFailed', () => {
    it('records the owner-facing failure activity', async () => {
      const { service, state } = createHarness();
      const activity = { key: 'POST_FAILED' } as unknown as RecordActivityInput;

      await service.notifyPublishFailed(parent([]), activity);

      expect(state.activities).toEqual([activity]);
    });

    it('logs instead of throwing when recording the activity fails', async () => {
      const { service, state } = createHarness();
      state.isActivityStoreDown = true;

      await expect(
        service.notifyPublishFailed(
          parent([]),
          {} as unknown as RecordActivityInput,
        ),
      ).resolves.toBeUndefined();

      expect(state.errors).toEqual([
        {
          context: { error: 'activity store unavailable', postId: 'post-1' },
          message: expect.stringContaining(
            'failed to record publish failure activity',
          ),
        },
      ]);
    });
  });

  describe('failChildren', () => {
    it('fails each pending child with the given code and reason', async () => {
      const { service, state } = createHarness();
      state.children.set('child-1', { state: TargetExecutionState.SCHEDULED });
      state.children.set('child-2', { state: TargetExecutionState.PUBLISHING });

      await service.failChildren(
        parent([{ groupId: 'group-1', id: 'child-1' }, { id: 'child-2' }]),
        'parent_failed',
        'Parent post failed',
      );

      expect(state.children.get('child-1')).toEqual({
        error: expect.objectContaining({ code: 'parent_failed' }),
        groupId: 'group-1',
        organizationId: 'org-1',
        reason: 'Parent post failed',
        state: TargetExecutionState.FAILED,
      });
      expect(state.children.get('child-2')?.state).toBe(
        TargetExecutionState.FAILED,
      );
    });

    it('leaves a child the provider already delivered untouched', async () => {
      const { service, state } = createHarness();
      state.children.set('child-1', { state: TargetExecutionState.PUBLISHED });

      await service.failChildren(
        parent([{ id: 'child-1' }]),
        'parent_failed',
        'reason',
      );

      expect(state.children.get('child-1')).toEqual({
        state: TargetExecutionState.PUBLISHED,
      });
    });

    it('logs and continues when a child transition throws', async () => {
      const { service, state } = createHarness();
      state.unreachableChildren.add('child-1');
      state.children.set('child-1', { state: TargetExecutionState.SCHEDULED });
      state.children.set('child-2', { state: TargetExecutionState.SCHEDULED });

      await service.failChildren(
        parent([{ id: 'child-1' }, { id: 'child-2' }]),
        'parent_failed',
        'reason',
      );

      expect(state.children.get('child-2')?.state).toBe(
        TargetExecutionState.FAILED,
      );
      expect(state.errors).toEqual([
        {
          context: {
            childPostId: 'child-1',
            error: 'transition failed',
            parentPostId: 'post-1',
          },
          message: expect.stringContaining('failed to mark child as failed'),
        },
      ]);
    });
  });
});
