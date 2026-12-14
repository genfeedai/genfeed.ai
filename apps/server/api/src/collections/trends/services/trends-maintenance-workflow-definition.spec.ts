import {
  buildNicheTrendsRefreshWorkflowDefinition,
  buildScopedTrendsRefreshWorkflowDefinition,
  buildScopedTrendTaskWorkflowDefinition,
  buildTrendDatasetTaskWorkflowDefinition,
  buildTrendsRefreshWorkflowDefinition,
  NICHE_REFRESH_START_DELAY_MS,
  SCOPED_REFRESH_MAX_CONCURRENCY,
  SCOPED_REFRESH_START_DELAY_MS,
  TRENDS_MAINTENANCE_ACTION_IDS,
} from '@api/collections/trends/services/trends-maintenance-workflow-definition';

describe('trends maintenance workflow definitions', () => {
  it('builds refresh as action-backed steps including preview warmup', () => {
    const definition = buildTrendsRefreshWorkflowDefinition();
    const actionIds = definition.definition.nodes.flatMap((node) =>
      node.type === 'genfeedAction' &&
      typeof node.data.config.actionId === 'string'
        ? [node.data.config.actionId]
        : [],
    );
    expect(actionIds).toContain(
      TRENDS_MAINTENANCE_ACTION_IDS.PRECOMPUTE_PREVIEW,
    );
    expect(actionIds).toContain('workflow.for-each');
    expect(definition.definition.edges.length).toBeGreaterThan(1);
  });

  it('keeps each dataset fetch in its child workflow', () => {
    const definition = buildTrendDatasetTaskWorkflowDefinition();
    expect(definition.definition.nodes).toHaveLength(1);
    expect(definition.definition.nodes[0]).toEqual(
      expect.objectContaining({ type: 'genfeedAction' }),
    );
  });

  it('fans connected scopes into tenant-isolated native child workflows', () => {
    const sweep = buildScopedTrendsRefreshWorkflowDefinition();
    const task = buildScopedTrendTaskWorkflowDefinition();

    expect(sweep.definition.nodes).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          data: expect.objectContaining({
            config: expect.objectContaining({
              actionId: 'workflow.for-each-tenant',
              parameters: expect.objectContaining({ failureMode: 'collect' }),
            }),
          }),
        }),
      ]),
    );
    expect(SCOPED_REFRESH_MAX_CONCURRENCY).toBe(2);
    expect(SCOPED_REFRESH_START_DELAY_MS % (5 * 60 * 1000)).not.toBe(0);
    expect(sweep.definition.nodes).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          data: expect.objectContaining({
            config: expect.objectContaining({
              parameters: expect.objectContaining({
                maxConcurrency: SCOPED_REFRESH_MAX_CONCURRENCY,
              }),
            }),
          }),
        }),
      ]),
    );
    expect(task.definition.nodes).toEqual([
      expect.objectContaining({ type: 'genfeedAction' }),
    ]);
  });

  it('asks only the niche refresh for brand niche searches', () => {
    const discoverConfig = (
      definition: ReturnType<typeof buildScopedTrendsRefreshWorkflowDefinition>,
    ) =>
      definition.definition.nodes.find((node) => node.id === 'discover-scoped')
        ?.data.config;

    expect(
      discoverConfig(buildNicheTrendsRefreshWorkflowDefinition()),
    ).toMatchObject({
      actionId: TRENDS_MAINTENANCE_ACTION_IDS.DISCOVER_SCOPED,
      parameters: { dataset: 'niche-videos' },
    });
    expect(
      discoverConfig(buildScopedTrendsRefreshWorkflowDefinition()),
    ).toMatchObject({ parameters: {} });
    // Off the */5 ticks, and not in the minute the scoped refresh starts.
    expect(NICHE_REFRESH_START_DELAY_MS % (5 * 60 * 1000)).not.toBe(0);
    expect(NICHE_REFRESH_START_DELAY_MS).not.toBe(
      SCOPED_REFRESH_START_DELAY_MS,
    );
  });
});
