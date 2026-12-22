import { listInstallableSystemWorkflowCatalog } from '@api/collections/workflows/system-workflow-catalog';
import { WORKFLOW_TEMPLATES } from '@api/collections/workflows/templates/workflow-templates';
import {
  findTenantGraphViolation,
  listTenantRunnableSystemActionIds,
} from '@api/collections/workflows/utils/tenant-action-policy.util';
import { createGenfeedActionNode } from '@genfeedai/actions';
import { afterEach, describe, expect, it, vi } from 'vitest';

const added = vi.hoisted(() => ({ actionIds: [] as string[] }));

vi.mock(
  '@api/collections/workflows/system-workflow-catalog',
  async (importOriginal) => {
    const actual =
      await importOriginal<
        typeof import('@api/collections/workflows/system-workflow-catalog')
      >();
    return {
      ...actual,
      listInstallableSystemWorkflowCatalog: () => [
        ...actual.listInstallableSystemWorkflowCatalog(),
        {
          nodes: added.actionIds.map((actionId) => ({
            data: { config: { actionId } },
          })),
        },
      ],
    };
  },
);

function violation(actionId: string, parameters: Record<string, unknown> = {}) {
  return findTenantGraphViolation(
    [createGenfeedActionNode({ actionId, id: 'act', parameters })],
    'tenant',
  );
}

describe('tenant workflow action policy', () => {
  afterEach(() => {
    added.actionIds = [];
  });

  it.each([
    'review-gate.timeout.discover',
    'engagement.sweep.publish',
    'workflow.for-each-tenant',
  ])('refuses %s even when a catalog workflow uses it', (actionId) => {
    added.actionIds = [actionId];

    expect(listTenantRunnableSystemActionIds()).not.toContain(actionId);
    expect(violation(actionId, { items: [] })).toContain('not available');
  });

  // A catalog addition lands here. Before listing it, check that its executor
  // resolves every id and scope it takes from input inside the run's
  // organization.
  it('widens what a tenant graph may run only deliberately', () => {
    expect([...listTenantRunnableSystemActionIds()].sort()).toEqual([
      'ads.credentials.discover',
      'ads.optimization.analyze',
      'ads.optimization.finalize',
      'ads.optimization.load-config',
      'ads.optimization.persist-recommendations',
      'agent-campaign.orchestration.discover-due',
      'agent-campaign.triggers.discover-due',
      'agent.autopilot.begin',
      'agent.autopilot.discover',
      'agent.autopilot.discover-credit-resets',
      'agent.autopilot.fail',
      'agent.autopilot.finalize',
      'ai-influencer.daily.discover',
      'ai-influencer.daily.finalize',
      'analytics.collection.finalize',
      'analytics.generic.discover',
      'analytics.generic.resolve-window',
      'analytics.posts.discover',
      'campaign.dispatch.discover',
      'campaign.dispatch.finalize',
      'content-learning.account-rebuild',
      'content-learning.checkpoint',
      'content-learning.dataset-train',
      'content-learning.evaluate',
      'content-learning.reconcile',
      'content-learning.retention',
      'content.production.autopilot.begin',
      'content.production.autopilot.discover-personas',
      'content.production.autopilot.fail',
      'content.production.autopilot.finalize',
      'content.production.engine.begin',
      'content.production.engine.discover-brands',
      'content.production.engine.fail',
      'content.production.engine.finalize',
      'livestream.restream.finalize',
      'livestream.restream.load-bot',
      'livestream.restream.sync-chat',
      'livestream.sessions.begin',
      'livestream.sessions.discover',
      'livestream.sessions.fail',
      'livestream.sessions.finalize',
      'paid-creative.research.discover-advertisers',
      'paid-creative.research.finalize',
      'paid-creative.research.prepare',
      'reply.polling.bots.begin',
      'reply.polling.bots.discover-targets',
      'reply.polling.bots.fail',
      'reply.polling.bots.finalize',
      'reply.polling.social.begin',
      'reply.polling.social.discover-workflows',
      'reply.polling.social.fail',
      'reply.polling.social.finalize',
      'trends.notifications.deliver-email',
      'trends.notifications.deliver-in-app',
      'trends.notifications.deliver-telegram',
      'trends.notifications.finalize',
      'trends.notifications.prepare',
      'trends.notifications.read-hashtags',
      'trends.notifications.read-sounds',
      'trends.notifications.read-videos',
      'trends.notifications.render',
      'workflow.for-each',
      'workflow.run-child',
    ]);
  });

  it('accepts every graph an organization can install or start from', () => {
    const graphs = [
      ...listInstallableSystemWorkflowCatalog(),
      ...Object.values(WORKFLOW_TEMPLATES),
    ];
    expect(graphs.length).toBeGreaterThan(0);
    expect(
      graphs.flatMap(
        (graph) => findTenantGraphViolation(graph.nodes ?? [], 'tenant') ?? [],
      ),
    ).toEqual([]);
  });

  it.each(['review-gate.timeout.discover', 'review-gate.timeout.resolve'])(
    'refuses %s and names the node',
    (actionId) => {
      expect(violation(actionId)).toBe(
        `Workflow node act: Action ${actionId} is not available in this workflow`,
      );
    },
  );

  it.each([
    [{ organizationId: 'other' }],
    [{ request: { orgId: 'other' } }],
    [{ baseInput: { data: { organizationIds: ['tenant', 'other'] } } }],
    [{ itemInputKey: 'organizationId', items: ['other'] }],
  ])('holds a step to its own organization for %j', (parameters) => {
    expect(
      violation('workflow.for-each', {
        childWorkflowId: 'article.generation',
        ...parameters,
      }),
    ).toContain('own organization');
  });

  it('reads every nested value handed to a child run', () => {
    expect(
      violation('workflow.for-each', {
        childWorkflowId: 'article.generation',
        items: [{ workflow: { id: 'w', organizationId: 'other' } }],
      }),
    ).toContain('own organization');
  });

  it('accepts the organization itself and an unset value', () => {
    expect(
      violation('workflow.for-each', {
        childWorkflowId: 'article.generation',
        organizationId: 'tenant',
        request: { orgId: null },
      }),
    ).toBeUndefined();
  });

  it.each(['workflow.run-child', 'workflow.for-each'])(
    'refuses %s for a child the catalog does not start',
    (actionId) => {
      expect(
        violation(actionId, {
          childWorkflowId: 'review-gate-timeout-sweep',
        }),
      ).toContain('cannot start workflow review-gate-timeout-sweep');
    },
  );

  it('refuses the tenant fan-out step', () => {
    expect(violation('workflow.for-each-tenant', { items: [] })).toContain(
      'not available',
    );
  });
});
