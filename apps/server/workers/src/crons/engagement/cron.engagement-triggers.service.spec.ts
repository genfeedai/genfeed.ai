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

type SweepRequest = { after?: string; requestedAt: string };

type DiscoveredPage = { items: { organizationId: string; ruleId: string }[] };

type QueuedPage = {
  jobId: string;
  options: { delayMs?: number };
  request: SweepRequest;
};

const REQUESTED_AT = '2026-08-29T00:15:00.000Z';

/** The discovery action over an in-memory rule table and workflow queue. */
function discoveryOver(
  ruleCount: number,
  canStartWork: (organizationId: string) => Promise<boolean>,
) {
  const rules = Array.from({ length: ruleCount }, (_, index) => ({
    id: `rule-${String(index).padStart(3, '0')}`,
    organizationId: index < 100 ? 'org-first' : 'org-later',
    userId: 'user-1',
  }));
  const engagementRule = pagedDelegate(rules, 'id');
  const queued: QueuedPage[] = [];
  const actions = new Map<
    string,
    (context: { input: { request: SweepRequest } }) => Promise<DiscoveredPage>
  >();
  const service = new CronEngagementTriggersService(
    {} as never,
    { engagementRule } as never,
    {} as never,
    {} as never,
    {
      registerAction: (id: string, handler: never) => actions.set(id, handler),
      registerWorkflow: () => undefined,
    } as never,
    {
      queueSystemWorkflow: async (
        payload: { inputValues: { request: SweepRequest } },
        jobId: string,
        options: { delayMs?: number },
      ) => {
        queued.push({
          jobId,
          options,
          request: payload.inputValues.request,
        });
      },
    } as never,
    { canStartWork } as never,
  );
  service.onModuleInit();
  const discover = (request: SweepRequest) => {
    const action = actions.get(ENGAGEMENT_SWEEP_ACTION_IDS.DISCOVER);
    if (!action) throw new Error('Discovery action is not registered');
    return action({ input: { request } });
  };
  return { discover, engagementRule, queued, rules };
}

describe('engagement rule discovery', () => {
  it('returns one page per execution and reaches every armed rule in order', async () => {
    const { discover, engagementRule, queued, rules } = discoveryOver(
      250,
      async () => true,
    );

    const pages = [await discover({ requestedAt: REQUESTED_AT })];
    for (let next = 0; next < queued.length; next += 1) {
      const page = queued[next];
      if (page) pages.push(await discover(page.request));
    }

    expect(pages.map(({ items }) => items.length)).toEqual([100, 100, 50]);
    expect(
      pages.flatMap(({ items }) => items.map(({ ruleId }) => ruleId)),
    ).toEqual(rules.map(({ id }) => id));
    expect(Math.max(...engagementRule.pageSizes)).toBeLessThanOrEqual(100);
    expect(queued.map(({ jobId }) => jobId)).toEqual([
      'engagement-sweep-1986625-after-rule-099',
      'engagement-sweep-1986625-after-rule-199',
    ]);
    expect(queued.map(({ options }) => options.delayMs)).toEqual([
      60_000, 60_000,
    ]);
  });

  it('runs a later page when a tenant on an earlier page keeps failing', async () => {
    const { discover, queued } = discoveryOver(150, async (organizationId) => {
      if (organizationId === 'org-first') {
        throw new Error('entitlement lookup failed');
      }
      return true;
    });

    await expect(discover({ requestedAt: REQUESTED_AT })).rejects.toThrow(
      'entitlement lookup failed',
    );

    const [page] = queued;
    if (!page) throw new Error('The next page was not queued');
    const { items } = await discover(page.request);
    expect(items).toHaveLength(50);
    expect(items.every((item) => item.organizationId === 'org-later')).toBe(
      true,
    );
  });
});
