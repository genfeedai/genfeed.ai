import { describe, expect, it } from 'vitest';
import { ActivityKey } from '../../src/enums/activity.enum';
import {
  formatActivityMessage,
  getActivityLifecycleStatus,
  getActivityMessageDescriptor,
} from '../../src/enums/activity-key.catalog';
import {
  ACTIVITY_ALERT_POLICIES,
  ALERT_CHANNELS,
  getActivityAlertPolicy,
} from '../../src/interfaces/notifications/activity-alert-policy.interface';
import {
  NOTIFICATION_TOPICS,
  PUSH_NOTIFICATION_PREFERENCES,
} from '../../src/interfaces/notifications/notification-preference.interface';

describe('activity alert policy map (#5197)', () => {
  it('raises alerts only for keys that need attention', () => {
    expect(getActivityAlertPolicy(ActivityKey.IMAGE_FAILED)).toEqual(
      expect.objectContaining({
        severity: 'warning',
        topic: 'generation.status',
      }),
    );
    expect(getActivityAlertPolicy(ActivityKey.POST_FAILED)).toEqual(
      expect.objectContaining({
        recipients: [
          {
            channels: ['in_app', 'push', 'email', 'agent'],
            recipient: 'actor',
          },
        ],
        topic: 'publishing.status',
      }),
    );
    expect(getActivityAlertPolicy(ActivityKey.POST_MANUAL_POST_NEEDED)).toEqual(
      expect.objectContaining({
        recipients: [
          { channels: ['in_app', 'push', 'email'], recipient: 'actor' },
        ],
        topic: 'publishing.status',
      }),
    );
    expect(getActivityAlertPolicy(ActivityKey.POST_PUBLISH_UNVERIFIED)).toEqual(
      expect.objectContaining({
        recipients: [
          { channels: ['in_app', 'push', 'email'], recipient: 'actor' },
        ],
        topic: 'publishing.status',
      }),
    );
    // In the app only: no email and no push.
    expect(getActivityAlertPolicy(ActivityKey.POST_CHECK_FOUND)).toEqual({
      recipients: [{ channels: ['in_app'], recipient: 'actor' }],
      severity: 'warning',
      topic: 'publishing.status',
    });
    expect(
      getActivityAlertPolicy(ActivityKey.SOCIAL_INTEGRATION_DISCONNECTED),
    ).toEqual(
      expect.objectContaining({
        recipients: [{ channels: ['in_app', 'email'], recipient: 'actor' }],
        topic: 'integration.status',
      }),
    );
    expect(getActivityAlertPolicy(ActivityKey.MUSIC_GENERATED)).toBeNull();
    expect(getActivityAlertPolicy(ActivityKey.CREDITS_REMOVE)).toBeNull();
    expect(getActivityAlertPolicy('not-a-key')).toBeNull();
    expect(getActivityAlertPolicy(undefined)).toBeNull();
  });

  it('alerts a finished image or video only when it started outside the app', () => {
    for (const key of [
      ActivityKey.IMAGE_GENERATED,
      ActivityKey.VIDEO_GENERATED,
    ]) {
      expect(getActivityAlertPolicy(key)).toEqual({
        origins: ['agent', 'api', 'cli', 'mcp'],
        recipients: [{ channels: ['in_app'], recipient: 'actor' }],
        severity: 'success',
        topic: 'generation.status',
      });
    }
  });

  it('keeps the existing workflow, agent, reply and credit alerts', () => {
    expect(
      getActivityAlertPolicy(ActivityKey.WORKFLOW_EXECUTION_FAILED),
    ).toEqual({
      recipients: [{ channels: ['in_app', 'email'], recipient: 'actor' }],
      severity: 'critical',
      topic: 'workflow.status',
    });
    expect(
      getActivityAlertPolicy(ActivityKey.AGENT_RUN_COMPLETED)?.recipients[0]
        .channels,
    ).toEqual(['in_app', 'email', 'telegram', 'discord']);
    expect(
      getActivityAlertPolicy(ActivityKey.SOCIAL_REPLIES_RECEIVED)?.topic,
    ).toBe('social.reply');
    expect(
      getActivityAlertPolicy(ActivityKey.AGENT_PAUSED_LOW_CREDITS),
    ).toEqual({
      recipients: [{ channels: ['in_app'], recipient: 'organization-owner' }],
      severity: 'warning',
      topic: 'billing.credits',
    });
    expect(getActivityAlertPolicy(ActivityKey.CREDITS_LOW)?.recipients).toEqual(
      [
        { channels: ['in_app'], recipient: 'organization-owner' },
        { channels: ['discord'], recipient: 'operator' },
      ],
    );
  });

  it('tells the brand owner and the organization owner when a brand moves', () => {
    expect(getActivityAlertPolicy(ActivityKey.BRAND_RELOCATED)).toEqual({
      recipients: [
        { channels: ['in_app'], recipient: 'actor' },
        { channels: ['in_app'], recipient: 'organization-owner' },
      ],
      severity: 'info',
      topic: 'workflow.status',
    });
  });

  it('tells the person who recorded a digital twin once it settles', () => {
    expect(
      getActivityAlertPolicy(ActivityKey.AVATAR_TWIN_TRAINING_COMPLETED),
    ).toEqual({
      recipients: [{ channels: ['in_app'], recipient: 'actor' }],
      severity: 'success',
      topic: 'generation.status',
    });
    expect(
      getActivityAlertPolicy(ActivityKey.AVATAR_TWIN_TRAINING_FAILED)?.severity,
    ).toBe('warning');
  });

  it('pushes published posts and trends under topics of their own', () => {
    expect(getActivityAlertPolicy(ActivityKey.POST_PUBLISHED)).toEqual({
      recipients: [{ channels: ['in_app', 'push'], recipient: 'actor' }],
      severity: 'success',
      topic: 'publishing.published',
    });
    expect(getActivityAlertPolicy(ActivityKey.TREND_SUMMARY_READY)).toEqual({
      recipients: [{ channels: ['in_app', 'push'], recipient: 'actor' }],
      severity: 'info',
      topic: 'trends.summary',
    });
  });

  it('lists a push category for exactly the topics that reach a phone', () => {
    const pushed = Object.values(ACTIVITY_ALERT_POLICIES)
      .filter((policy) =>
        policy.recipients.some((route) =>
          (route.channels as readonly string[]).includes('push'),
        ),
      )
      .map((policy) => policy.topic);
    expect([...new Set(pushed)].sort()).toEqual(
      PUSH_NOTIFICATION_PREFERENCES.map((entry) => entry.topic).sort(),
    );
  });

  it("wakes a member's agent only for work that waits for that member", () => {
    const waking = Object.entries(ACTIVITY_ALERT_POLICIES).flatMap(
      ([key, policy]) =>
        policy.recipients
          .filter((route) =>
            (route.channels as readonly string[]).includes('agent'),
          )
          .map((route) => [key, route.recipient]),
    );
    expect(waking.sort()).toEqual(
      [
        [ActivityKey.DRAFTS_READY_FOR_REVIEW, 'actor'],
        [ActivityKey.MCP_APPROVAL_REQUESTED, 'actor'],
        [ActivityKey.POST_FAILED, 'actor'],
        [ActivityKey.WORKFLOW_REVIEW_REQUESTED, 'actor'],
      ].sort(),
    );
  });

  it('uses only known topics and channels', () => {
    for (const policy of Object.values(ACTIVITY_ALERT_POLICIES)) {
      expect(NOTIFICATION_TOPICS).toContain(policy.topic);
      for (const route of policy.recipients) {
        expect(route.channels.length).toBeGreaterThan(0);
        for (const channel of route.channels) {
          expect(ALERT_CHANNELS).toContain(channel);
        }
      }
    }
  });

  it('tells the member a review or mention is for, on the bell and by email', () => {
    for (const key of [
      ActivityKey.ASSET_REVIEW_REQUESTED,
      ActivityKey.ASSET_REVIEW_APPROVED,
      ActivityKey.ASSET_REVIEW_CHANGES_REQUESTED,
      ActivityKey.MENTIONED,
      ActivityKey.AGENT_HANDOFF_RECEIVED,
    ]) {
      expect(getActivityAlertPolicy(key)).toMatchObject({
        recipients: [{ channels: ['in_app', 'email'], recipient: 'actor' }],
        topic: 'collaboration.activity',
      });
    }
    expect(
      getActivityAlertPolicy(ActivityKey.ASSET_REVIEW_REQUESTED)?.severity,
    ).toBe('warning');
    expect(getActivityAlertPolicy(ActivityKey.MENTIONED)?.severity).toBe(
      'info',
    );
  });

  it('gives every new alert key customer-facing copy', () => {
    expect(
      [
        ActivityKey.ASSET_REVIEW_REQUESTED,
        ActivityKey.ASSET_REVIEW_APPROVED,
        ActivityKey.ASSET_REVIEW_CHANGES_REQUESTED,
        ActivityKey.MENTIONED,
        ActivityKey.AGENT_HANDOFF_RECEIVED,
      ].map((key) => formatActivityMessage(getActivityMessageDescriptor(key))),
    ).toEqual([
      'Asked to review',
      'Review approved',
      'Changes requested',
      'You were mentioned',
      'Handed you a task',
    ]);
    expect(
      formatActivityMessage(
        getActivityMessageDescriptor(ActivityKey.WORKFLOW_EXECUTION_COMPLETED),
      ),
    ).toBe('Workflow run completed');
    expect(
      formatActivityMessage(
        getActivityMessageDescriptor(ActivityKey.AGENT_RUN_FAILED),
      ),
    ).toBe('Agent run failed');
    expect(
      formatActivityMessage(
        getActivityMessageDescriptor(ActivityKey.AGENT_RUN_DELIVERY_FAILED),
      ),
    ).toBe("Couldn't deliver the agent run update");
    expect(
      formatActivityMessage(
        getActivityMessageDescriptor(ActivityKey.AGENT_INPUT_REQUESTED),
      ),
    ).toBe('Agent is waiting on your answer');
    expect(
      formatActivityMessage(
        getActivityMessageDescriptor(ActivityKey.AGENT_REVIEW_EXPIRED),
      ),
    ).toBe('Agent review expired');
    expect(
      formatActivityMessage(
        getActivityMessageDescriptor(ActivityKey.AGENT_PAUSED_LOW_CREDITS),
      ),
    ).toBe('Agent paused: not enough credits');
    expect(
      formatActivityMessage(
        getActivityMessageDescriptor(ActivityKey.SOCIAL_REPLIES_RECEIVED),
      ),
    ).toBe('New replies to your posts');
    expect(
      formatActivityMessage(
        getActivityMessageDescriptor(ActivityKey.CREDITS_LOW),
      ),
    ).toBe('Credits are running low');
    expect(
      formatActivityMessage(
        getActivityMessageDescriptor(
          ActivityKey.AVATAR_TWIN_TRAINING_COMPLETED,
        ),
      ),
    ).toBe('Completed digital twin training');
    expect(
      formatActivityMessage(
        getActivityMessageDescriptor(ActivityKey.AVATAR_TWIN_TRAINING_FAILED),
      ),
    ).toBe('Digital twin training failed');
    expect(getActivityAlertPolicy(ActivityKey.DRAFTS_READY_FOR_REVIEW)).toEqual(
      {
        recipients: [
          { channels: ['in_app', 'push', 'agent'], recipient: 'actor' },
          { channels: ['in_app', 'push'], recipient: 'organization-owner' },
        ],
        severity: 'info',
        topic: 'publishing.drafts_ready',
      },
    );
    expect(
      formatActivityMessage(
        getActivityMessageDescriptor(ActivityKey.DRAFTS_READY_FOR_REVIEW),
      ),
    ).toBe('Drafts ready for review');
    expect(getActivityLifecycleStatus(ActivityKey.AGENT_RUN_FAILED)).toBe(
      'failed',
    );
    expect(
      getActivityLifecycleStatus(ActivityKey.WORKFLOW_EXECUTION_COMPLETED),
    ).toBe('completed');
  });
});
