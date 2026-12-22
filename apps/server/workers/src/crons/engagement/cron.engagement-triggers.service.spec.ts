import { CronEngagementTriggersService } from '@workers/crons/engagement/cron.engagement-triggers.service';
import {
  buildEngagementRuleWorkflowDefinition,
  buildEngagementSweepWorkflowDefinition,
  ENGAGEMENT_SWEEP_ACTION_IDS,
} from '@workers/crons/engagement/engagement-sweep-workflow-definition';
import { pagedDelegate } from '@workers/testing/paged-delegate';

describe('engagement sweep workflows', () => {
  it('fans discovery into child rule workflows', () => {
    const sweep = buildEngagementSweepWorkflowDefinition();
    expect(sweep.definition.nodes).toHaveLength(2);
    expect(sweep.definition.nodes[1]?.data.config.actionId).toBe(
      'workflow.for-each-tenant',
    );
  });

  it('uses executable outcome and publish conditions', () => {
    const child = buildEngagementRuleWorkflowDefinition();
    expect(
      child.definition.nodes.filter((node) => node.type === 'condition'),
    ).toHaveLength(4);
    expect(child.definition.edges).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ sourceHandle: 'true' }),
        expect.objectContaining({ sourceHandle: 'false' }),
      ]),
    );
  });
});

describe('engagement rule discovery', () => {
  it('discovers every armed rule without reading more than a page at once', async () => {
    const rules = Array.from({ length: 250 }, (_, index) => ({
      id: `rule-${String(index).padStart(3, '0')}`,
      organizationId: `org-${index % 3}`,
      userId: 'user-1',
    }));
    const engagementRule = pagedDelegate(rules, 'id');
    const actions = new Map<string, () => Promise<unknown>>();
    const service = new CronEngagementTriggersService(
      {} as never,
      { engagementRule } as never,
      {} as never,
      {} as never,
      {
        registerAction: (id: string, handler: () => Promise<unknown>) =>
          actions.set(id, handler),
        registerWorkflow: () => undefined,
      } as never,
      {} as never,
      { canStartWork: async () => true } as never,
    );
    service.onModuleInit();

    const result = (await actions.get(
      ENGAGEMENT_SWEEP_ACTION_IDS.DISCOVER,
    )?.()) as {
      items: { ruleId: string }[];
    };

    expect(result.items.map(({ ruleId }) => ruleId)).toEqual(
      rules.map(({ id }) => id),
    );
    expect(Math.max(...engagementRule.pageSizes)).toBeLessThanOrEqual(100);
  });
});
