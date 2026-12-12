import {
  buildStreakOrganizationWorkflowDefinition,
  buildStreakRecordWorkflowDefinition,
  buildStreakSweepWorkflowDefinition,
} from '@workers/crons/streaks/streak-maintenance-workflow-definition';

describe('streak maintenance workflows', () => {
  it('uses organization and record fan-out', () => {
    expect(
      buildStreakSweepWorkflowDefinition().definition.nodes[1]?.data.config
        .actionId,
    ).toBe('workflow.for-each-tenant');
    expect(
      buildStreakOrganizationWorkflowDefinition().definition.nodes[1]?.data
        .config.actionId,
    ).toBe('workflow.for-each');
  });

  it('ends maintenance at the freeze or break without dispatching cards', () => {
    const { nodes, edges } = buildStreakRecordWorkflowDefinition().definition;
    expect(nodes.flatMap((node) => node.data.config.actionId ?? [])).toEqual([
      'streak.record.evaluate',
      'streak.record.apply-freeze',
      'streak.record.break',
    ]);
    expect(
      edges
        .filter((edge) => edge.sourceHandle === 'true')
        .map((edge) => edge.target),
    ).toEqual(['apply-freeze', 'break-streak']);
  });
});
