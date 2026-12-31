import { WorkflowGenerationAdmissionPlanService } from '@api/collections/workflows/services/workflow-generation-admission-plan.service';
import type { WorkflowMediaAllocationInput } from '@api/collections/workflows/services/workflow-media-billing-plan.service';
import { WORKFLOW_TEMPLATES } from '@api/collections/workflows/templates/workflow-templates';
import { captureWorkflowGenerationAdmissionSource } from '@api/collections/workflows/utils/workflow-generation-admission-capture.util';
import type { LipSyncEstimateBasis } from '@api/collections/workflows/utils/workflow-lip-sync-estimate.util';
import { assertWorkflowRunAffordable } from '@api/helpers/utils/credits/workflow-generation-settlement.util';
import { generationKindsWithOff } from '@api/shared/services/generation-kind-access/generation-kind-access.testing';
import type { WorkflowGenerationNodeAllocation } from '@genfeedai/contracts/interfaces/billing';
import type { Prisma } from '@genfeedai/prisma';
import { describe, expect, it, vi } from 'vitest';

vi.unmock('@genfeedai/prisma');

const LIP_SYNC_CREDITS_PER_SECOND = 10;

/** A catalog workflow whose media steps cost 50 credits each. */
async function setup(
  key: string,
  data: Record<string, unknown>,
  availableCredits = 1000,
) {
  const template = WORKFLOW_TEMPLATES[key];
  const workflowVersion = {
    findFirst: vi.fn().mockResolvedValue({
      contentHash: `sha256:v1:${'b'.repeat(64)}`,
      graph: { edges: template.edges, nodes: template.nodes },
      id: 'version',
      inputSchema: template.inputVariables,
      organizationId: 'org',
      userId: 'actor',
      version: 1,
      workflow: {
        brandId: 'brand',
        id: 'workflow',
        isDeleted: false,
        organizationId: 'org',
        userId: 'actor',
      },
    }),
  };
  const request = {
    actorUserId: 'actor',
    organizationId: 'org',
    selection: { mode: 'full' as const, respectLocks: false },
    trigger: { data, platform: 'manual', type: 'manual' },
    workflowId: 'workflow',
    workflowVersionId: 'version',
  };
  const source = await captureWorkflowGenerationAdmissionSource(
    { workflowVersion } as unknown as Prisma.TransactionClient,
    request,
  );
  const funded: string[] = [];
  const bases: LipSyncEstimateBasis[] = [];
  const service = new WorkflowGenerationAdmissionPlanService(
    generationKindsWithOff(),
    {
      workflowExecution: {
        findFirst: async () => ({
          generationAdmissionSource: source,
          generationBilling: null,
        }),
      },
      workflowVersion,
    } as never,
    {
      prepareAllocation: async ({ node }: WorkflowMediaAllocationInput) => ({
        allocation: {
          billingMode: 'credits',
          nodeId: node.id,
          quote: { credits: 50 },
        },
      }),
    } as never,
    {
      assertRunAffordable: async (
        _organizationId: string,
        allocations: WorkflowGenerationNodeAllocation[],
        lipSyncCredits: number,
      ) =>
        assertWorkflowRunAffordable(
          allocations,
          lipSyncCredits,
          availableCredits,
        ),
      prepareFunding: async ({ executionId }: { executionId: string }) => {
        funded.push(executionId);
      },
    } as never,
    { assert: async () => undefined } as never,
    {
      estimateCredits: async (basis: LipSyncEstimateBasis) => {
        bases.push(basis);
        return basis.seconds === undefined
          ? null
          : basis.seconds * LIP_SYNC_CREDITS_PER_SECOND;
      },
    } as never,
  );
  return { bases, funded, request, service };
}

// 36 characters: 3 seconds at the estimated speaking rate.
const SCRIPT = 'This one is my favourite so far now.';
const SWAP_INPUTS = {
  brandId: 'brand',
  character: 'creator-photo',
  referenceVideo: 'reference-video',
  script: SCRIPT,
  voiceId: 'voice',
};

describe('lip-sync in the price of a run (#14643)', () => {
  it('prices the lip-sync of a creator swap from the script, before the voice exists', async () => {
    const { bases, request, service } = await setup(
      'ugc-creator-swap',
      SWAP_INPUTS,
    );

    const quote = await service.quoteRun(request);

    expect(quote.breakdown).toEqual([
      { credits: 50, nodeId: 'still' },
      { credits: 50, nodeId: 'motion' },
      { credits: 30, estimatedCredits: 30, nodeId: 'lip-sync' },
    ]);
    expect(quote).toMatchObject({ estimatedCredits: 130, totalCredits: 130 });
    expect(bases).toEqual([
      {
        // The swapped clip keeps the length of the reference video.
        clip: { source: 'reference-video' },
        isVideo: true,
        model: 'sync/lipsync-2',
        seconds: 3,
      },
    ]);
  });

  it('measures the source video when the voice is dubbed over it', async () => {
    const { bases, request, service } = await setup('localize-existing-ad', {
      brandId: 'brand',
      sourceVideo: 'saved-ad',
      targetLanguage: 'es',
      voiceId: 'voice',
    });

    const quote = await service.quoteRun(request);

    expect(bases).toEqual([
      {
        clip: { source: 'saved-ad' },
        isVideo: true,
        model: 'sync/lipsync-2',
        source: 'saved-ad',
      },
    ]);
    // Nothing measured it here, so its price stays open instead of free.
    expect(quote.breakdown).toContainEqual({ credits: null, nodeId: 'lips' });
  });

  it('refuses a run that can pay for its media but not its lip-sync', async () => {
    const short = await setup('ugc-creator-swap', SWAP_INPUTS, 129.87);
    await expect(short.service.fundExecution('run', 'org')).rejects.toThrow(
      /about 130 credits: 100 for images and video, and about 30 for lip-sync\. You have 129\.87\./,
    );
    expect(short.funded).toEqual([]);

    const enough = await setup('ugc-creator-swap', SWAP_INPUTS, 130);
    await enough.service.fundExecution('run', 'org');
    expect(enough.funded).toEqual(['run']);
  });
});
