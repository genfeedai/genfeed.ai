import type { WorkflowExecutionDocument } from '@api/collections/workflow-executions/schemas/workflow-execution.schema';
import { settledMediaFunding } from '@api/helpers/utils/credits/workflow-generation-funding.fixture';
import type { WorkflowAccounting } from '@genfeedai/contracts/interfaces';
import { describe, expect, it, vi } from 'vitest';
import { readWorkflowAccounting } from './workflow-accounting';
import { withChargedStepCredits } from './workflow-charged-step-credits.util';
import { WorkflowExecutionsService } from './workflow-executions.service';

vi.unmock('@genfeedai/prisma');
vi.mock('./workflow-accounting', () => ({ readWorkflowAccounting: vi.fn() }));

const ledger = {
  knownActualCredits: 36,
  nodes: [
    // One settled hold pays for all media, so the ledger names no step for it.
    { knownActualCredits: 6, nodeId: '__unattributed__' },
    { knownActualCredits: 0, nodeId: 'voice' },
    { knownActualCredits: 30, nodeId: 'lip-sync' },
  ],
} as unknown as WorkflowAccounting;

const run = {
  creditsUsed: 15,
  generationBilling: settledMediaFunding(),
  id: 'run',
  nodeResults: ['image', 'video', 'voice', 'lip-sync'].map((nodeId) => ({
    // Catalog numbers, which are not what the run paid.
    creditsUsed: 10,
    nodeId,
  })),
} as unknown as WorkflowExecutionDocument;

const credits = (execution: WorkflowExecutionDocument) =>
  Object.fromEntries(
    execution.nodeResults.map(({ creditsUsed, nodeId }) => [
      nodeId,
      creditsUsed,
    ]),
  );

describe('withChargedStepCredits', () => {
  it('replaces catalog numbers with what each step was charged', () => {
    const charged = withChargedStepCredits(run, ledger);

    expect(charged.creditsUsed).toBe(36);
    expect(credits(charged)).toEqual({
      image: 1,
      'lip-sync': 30,
      video: 5,
      voice: 0,
    });
  });

  it('shows nothing charged for media whose hold is not settled yet', () => {
    const open = {
      ...run,
      generationBilling: { ...settledMediaFunding(), dispatchClosed: false },
    } as unknown as WorkflowExecutionDocument;

    expect(credits(withChargedStepCredits(open, ledger))).toMatchObject({
      image: 0,
      video: 0,
    });
  });

  it('is what a member reads when opening the run', async () => {
    vi.mocked(readWorkflowAccounting).mockResolvedValue(ledger);
    const opened =
      await WorkflowExecutionsService.prototype.findOneWithAccounting.call(
        { findOne: async () => run } as never,
        { id: 'run', organizationId: 'org-a' },
      );

    expect(opened?.creditsUsed).toBe(36);
    expect(opened && credits(opened)).toMatchObject({
      'lip-sync': 30,
      video: 5,
    });
    expect(opened?.accounting).toBe(ledger);
  });
});
