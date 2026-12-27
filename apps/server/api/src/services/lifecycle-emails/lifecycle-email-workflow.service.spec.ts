import {
  buildLifecycleEmailWorkflowDefinition,
  LIFECYCLE_EMAIL_ACTION_IDS,
  LifecycleEmailWorkflowService,
} from '@api/services/lifecycle-emails/lifecycle-email-workflow.service';
import {
  getBrandLimit,
  runWithBrandLimit,
} from '@libs/prisma/brand-limit.context';
import { describe, expect, it } from 'vitest';

it('queues account mail outside the brands of the request', async () => {
  let limit: readonly string[] | undefined = ['not queued'];
  const queue = {
    queueSystemWorkflow: async () => {
      limit = getBrandLimit();
    },
  };
  const service = new LifecycleEmailWorkflowService(
    {} as never,
    queue as never,
    {} as never,
  );

  await runWithBrandLimit(['brand-1'], () =>
    service.scheduleEmail(
      { organizationId: 'org-1', userId: 'user-1' } as never,
      new Date(),
    ),
  );

  expect(limit).toBeUndefined();
});

describe('lifecycle email workflow definition', () => {
  it('models load, eligibility, render, delivery, and finalization explicitly', () => {
    const definition = buildLifecycleEmailWorkflowDefinition();
    expect(
      definition.definition.nodes.map((node) => node.data.config.actionId),
    ).toEqual([
      LIFECYCLE_EMAIL_ACTION_IDS.LOAD,
      LIFECYCLE_EMAIL_ACTION_IDS.CHECK,
      LIFECYCLE_EMAIL_ACTION_IDS.RENDER,
      LIFECYCLE_EMAIL_ACTION_IDS.DELIVER,
      LIFECYCLE_EMAIL_ACTION_IDS.FINALIZE,
    ]);
    const failures = definition.definition.edges.filter(
      (edge) => edge.sourceHandle === 'failure',
    );
    expect(failures).toHaveLength(3);
    expect(failures.every((edge) => edge.target === 'finalize-delivery')).toBe(
      true,
    );
  });
});
