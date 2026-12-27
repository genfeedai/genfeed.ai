import { buildWorkflowOutcomeActivity } from '@api/services/notifications/workflow-notifications/workflow-outcome-activity';
import {
  buildHiddenSystemWorkflowMetadata,
  HIDDEN_SYSTEM_WORKFLOW_SOURCE_TYPE,
} from '@genfeedai/contracts/interfaces';
import {
  buildWorkflowOutcomeInput,
  suppressWorkflowOutcomeNotification,
} from './workflow-execution-outcome.util';

const hidden = {
  sourceType: HIDDEN_SYSTEM_WORKFLOW_SOURCE_TYPE,
  systemWorkflow: buildHiddenSystemWorkflowMetadata({
    canonicalId: 'agent.turn.execute',
  }),
};
const metadata = {
  source: 'proactive',
  canonicalId: 'agent.turn.execute',
  strategyId: 'strategy',
  agentReport: {
    summary: 'Two drafts ready',
    strategyId: 'strategy',
    label: 'Daily',
    sourcePath: '/acme/main/automation/agents/strategy',
  },
};
describe('workflow outcome classification', () => {
  it('shows proactive success but suppresses interactive hidden success', () => {
    expect(
      suppressWorkflowOutcomeNotification(hidden, false, { metadata }),
    ).toBe(false);
    expect(
      suppressWorkflowOutcomeNotification(hidden, false, {
        metadata: { ...metadata, source: 'interactive' },
      }),
    ).toBe(true);
    expect(suppressWorkflowOutcomeNotification(hidden, true)).toBe(false);
  });
  it('keeps internal lifecycle email outcomes suppressed', () => {
    const email = {
      sourceType: HIDDEN_SYSTEM_WORKFLOW_SOURCE_TYPE,
      systemWorkflow: buildHiddenSystemWorkflowMetadata({
        canonicalId: 'lifecycle-email.delivery',
      }),
    };
    expect(suppressWorkflowOutcomeNotification(email, true, { metadata })).toBe(
      true,
    );
  });
  it('routes the trusted report to the execution actor and does not trust interactive report metadata', () => {
    const execution = {
      organizationId: 'org',
      userId: 'actor',
      workflowId: 'workflow',
      startedAt: null,
      estimatedDurationMs: null,
      retentionPolicy: null,
      trigger: 'scheduled',
      workflow: { label: 'Internal', metadata: hidden, userId: 'system' },
    };
    expect(
      buildWorkflowOutcomeInput(execution, 'run', new Date(), null, undefined, {
        metadata,
      }),
    ).toMatchObject({
      isAgentRun: true,
      summary: 'Two drafts ready',
      strategyId: 'strategy',
      workflowLabel: 'Daily',
      workflowOwnerUserId: 'actor',
    });
    expect(
      buildWorkflowOutcomeInput(execution, 'run', new Date(), null, undefined, {
        metadata: { ...metadata, source: 'interactive' },
      }),
    ).not.toHaveProperty('summary');
  });

  it('tells the person a paused schedule ran for and the owner, not the author', () => {
    const outcome = (isSchedulePause?: boolean) =>
      buildWorkflowOutcomeActivity(
        buildWorkflowOutcomeInput(
          {
            organizationId: 'org',
            userId: 'member',
            workflowId: 'workflow',
            startedAt: null,
            estimatedDurationMs: null,
            retentionPolicy: null,
            trigger: 'scheduled',
            workflow: { label: 'Morning post', metadata: {}, userId: 'author' },
          },
          'run',
          new Date(),
          null,
          'The schedule was paused',
          undefined,
          isSchedulePause,
        ),
      );

    expect(outcome(true)).toMatchObject({
      alert: {
        isOwnerAlerted: true,
        payload: {
          error: 'The schedule was paused',
          workflowLabel: 'Morning post',
        },
      },
      userId: 'member',
      value: 'The schedule was paused',
    });
    expect(outcome()).toMatchObject({
      alert: { isOwnerAlerted: false },
      userId: 'author',
      value: 'Morning post',
    });
  });

  it('shows a stand-in’s failed run as the owner’s, in hidden workflows only (#14652)', () => {
    const outcome = (workflowMetadata: unknown) =>
      buildWorkflowOutcomeInput(
        {
          organizationId: 'org',
          userId: 'stand-in',
          workflowId: 'workflow',
          startedAt: null,
          estimatedDurationMs: null,
          retentionPolicy: null,
          trigger: 'scheduled',
          workflow: {
            label: 'Analytics',
            metadata: workflowMetadata,
            userId: 'author',
          },
        },
        'run',
        new Date(),
        null,
        'The platform refused',
        { metadata: { actingForOwnerUserId: 'owner' } },
      );

    expect(outcome(hidden)).toMatchObject({
      actorUserId: 'owner',
      workflowOwnerUserId: 'owner',
    });
    expect(outcome({})).toMatchObject({
      actorUserId: 'stand-in',
      workflowOwnerUserId: 'author',
    });
  });
});
