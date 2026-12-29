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

  it('is what a member reads for each run in the list', async () => {
    const charge = (nodeId: string | null, credits: number) => ({
      credits,
      executionId: 'paid',
      nodeId,
    });
    const service = Object.assign(
      Object.create(WorkflowExecutionsService.prototype),
      {
        // The settlement of the second run is worked out, not yet charged.
        findAll: async () => ({
          docs: ['paid', 'settling'].map((id) => ({ ...run, id })),
        }),
        prisma: {
          $queryRaw: async () => [
            charge(null, 6),
            charge('lip-sync', 25),
            charge('voice', 5),
          ],
          ingredient: { findMany: async () => [] },
        },
      },
    ) as WorkflowExecutionsService;

    const page = await service.findCustomerPage('org-a', {}, {});

    expect(page.docs.map(({ creditsUsed }) => creditsUsed)).toEqual([36, 0]);
    expect(page.docs.map(credits)).toEqual([
      { image: 1, 'lip-sync': 25, video: 5, voice: 5 },
      { image: 0, 'lip-sync': 0, video: 0, voice: 0 },
    ]);
    // One run on its own reads the same, without the preview only lists carry.
    const [opened] = await service.withCharges('org-a', [
      { ...run, id: 'paid' },
    ]);
    expect({ ...opened, outputPreview: null }).toEqual(page.docs[0]);
  });
});
