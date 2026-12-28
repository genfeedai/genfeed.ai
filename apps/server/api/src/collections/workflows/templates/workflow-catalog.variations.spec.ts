import {
  prepareWorkflowRunGraph,
  WorkflowEngineConverterService,
} from '@api/collections/workflows/services/workflow-engine-converter.service';
import { WorkflowGenerationAdmissionPlanService } from '@api/collections/workflows/services/workflow-generation-admission-plan.service';
import type { WorkflowMediaAllocationInput } from '@api/collections/workflows/services/workflow-media-billing-plan.service';
import { WORKFLOW_TEMPLATES } from '@api/collections/workflows/templates/workflow-templates';
import { captureWorkflowGenerationAdmissionSource } from '@api/collections/workflows/utils/workflow-generation-admission-capture.util';
import { generationKindsWithOff } from '@api/shared/services/generation-kind-access/generation-kind-access.testing';
import type { Prisma } from '@genfeedai/prisma';
import { WorkflowEngine } from '@genfeedai/workflows/engine';
import { describe, expect, it, vi } from 'vitest';

const KEY = 'youtube-thumbnail-script';
const THUMBNAIL_NODES = [
  'ai-generate-youtube-thumbnail-v1',
  'ai-generate-youtube-thumbnail-v2',
  'ai-generate-youtube-thumbnail-v3',
];

function thumbnailDocument() {
  const template = WORKFLOW_TEMPLATES[KEY];
  if (!template) throw new Error(`${KEY} is not in the pinned catalog`);
  return {
    edges: template.edges as never,
    id: 'workflow',
    inputVariables: template.inputVariables as never,
    nodes: template.nodes as never,
    organizationId: 'org',
    userId: 'user',
    versionId: 'version',
  };
}

describe('catalog workflow variations: youtube-thumbnail-script', () => {
  const converter = new WorkflowEngineConverterService();
  const inputs = {
    thumbnailConcept: 'Courtside style',
    titleText: 'Padel fashion',
  };

  it('declares the three thumbnail branches as variations 1 to 3', () => {
    const marked = (WORKFLOW_TEMPLATES[KEY]?.nodes ?? [])
      .filter((node) => node.data?.config?.variationIndex !== undefined)
      .map((node) => [node.id, node.data?.config?.variationIndex]);
    expect(marked).toEqual(THUMBNAIL_NODES.map((id, index) => [id, index + 1]));
  });

  it.each([
    { variations: undefined, ran: THUMBNAIL_NODES, skipped: [] },
    {
      variations: 1,
      ran: THUMBNAIL_NODES.slice(0, 1),
      skipped: THUMBNAIL_NODES.slice(1),
    },
  ])(
    'runs $ran.length thumbnail(s) and skips the rest (variations: $variations)',
    ({ variations, ran, skipped }) => {
      const plan = prepareWorkflowRunGraph(converter, thumbnailDocument(), {
        ...inputs,
        ...(variations === undefined ? {} : { variations }),
      });
      const planned = plan.workflow.nodes.map((node) => node.id);
      for (const id of ran) expect(planned).toContain(id);
      for (const id of skipped) expect(planned).not.toContain(id);
      expect(plan.skippedNodes.map((node) => node.id)).toEqual(
        expect.arrayContaining(skipped),
      );
      // The output collector of a skipped branch is skipped with it.
      expect(plan.skippedNodes.map((node) => node.id)).toEqual(
        expect.arrayContaining(
          skipped.map((id) => id.replace('ai-generate', 'workflow-output')),
        ),
      );
    },
  );

  it('rejects a count above the three branches with the allowed range', () => {
    expect(() =>
      prepareWorkflowRunGraph(converter, thumbnailDocument(), {
        ...inputs,
        variations: 4,
      }),
    ).toThrow('Workflow variations must be an integer from 1 to 3');
  });

  it.each([
    { variations: undefined, completed: 3 },
    { variations: 1, completed: 1 },
  ])(
    'the engine runs $completed thumbnail(s) and records the others as skipped (variations: $variations)',
    async ({ variations, completed }) => {
      const engine = new WorkflowEngine({
        creditCosts: { imageGen: 5 },
        retryConfig: {
          backoffMultiplier: 1,
          baseDelayMs: 0,
          maxDelayMs: 0,
          maxRetries: 0,
        },
      });
      let generated = 0;
      engine.registerExecutor('workflowInput', async (node) => ({
        value: node.config.inputName,
      }));
      engine.registerExecutor('promptConstructor', async () => 'a prompt');
      engine.registerExecutor('llm', async () => ({
        content: 'a script',
        model: 'm',
        text: 'a script',
      }));
      engine.registerExecutor('imageGen', async () => {
        generated += 1;
        return {
          id: `media-${generated}`,
          model: 'qwen/qwen-image',
          provider: 'replicate',
          status: 'succeeded',
        };
      });
      engine.registerExecutor('workflow.collect-output', async () => ({
        collected: true,
      }));

      const result = await engine.execute(
        converter.convertToExecutableWorkflow(thumbnailDocument()),
        { ...inputs, ...(variations === undefined ? {} : { variations }) },
      );

      const statusOf = (id: string) => result.nodeResults.get(id)?.status;
      expect(THUMBNAIL_NODES.map(statusOf)).toEqual(
        THUMBNAIL_NODES.map((_, index) =>
          index < completed ? 'completed' : 'skipped',
        ),
      );
      expect(generated).toBe(completed);
      expect(result.status).toBe('completed');
      expect(result.totalCreditsUsed).toBe(completed * 5);
    },
  );

  it.each([
    { data: {}, funded: THUMBNAIL_NODES, total: 21 },
    { data: { variations: 1 }, funded: THUMBNAIL_NODES.slice(0, 1), total: 7 },
  ])(
    'quotes $total credits and funds exactly the branches that run (data: $data)',
    async ({ data, funded, total }) => {
      const template = WORKFLOW_TEMPLATES[KEY];
      const version = {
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
      };
      const request = {
        actorUserId: 'actor',
        organizationId: 'org',
        selection: { mode: 'full' as const, respectLocks: false },
        trigger: {
          data: { ...inputs, ...data },
          platform: 'manual',
          type: 'manual',
        },
        workflowId: 'workflow',
        workflowVersionId: 'version',
      };
      const workflowVersion = { findFirst: vi.fn().mockResolvedValue(version) };
      const source = await captureWorkflowGenerationAdmissionSource(
        { workflowVersion } as unknown as Prisma.TransactionClient,
        request,
      );
      const generationBilling = {
        assertRunAffordable: vi.fn(),
        prepareFunding: vi.fn().mockResolvedValue({}),
        recoverPreparation: vi.fn().mockResolvedValue({}),
      };
      const service = new WorkflowGenerationAdmissionPlanService(
        generationKindsWithOff(),
        {
          workflowExecution: {
            findFirst: vi.fn().mockResolvedValue({
              generationAdmissionSource: source,
              generationBilling: null,
            }),
          },
          workflowVersion,
        } as never,
        {
          prepareAllocation: vi.fn(
            async ({ node }: WorkflowMediaAllocationInput) => ({
              allocation: {
                actionId: 'imageGen',
                nodeId: node.id,
                quote: { credits: 7 },
              },
            }),
          ),
        } as never,
        generationBilling as never,
        { assert: vi.fn() } as never,
        { estimateCredits: vi.fn() } as never,
      );

      const quote = await service.quoteVariations(request);
      await service.fundExecution('execution-1', 'org');

      expect(quote.totalCredits).toBe(total);
      expect(quote.oneVariationCredits).toBe(7);
      expect(quote.breakdown.map((line) => line.nodeId)).toEqual(funded);
      const billed = generationBilling.prepareFunding.mock.calls[0][0]
        .allocations as Array<{ nodeId: string; quote: { credits: number } }>;
      expect(billed.map((allocation) => allocation.nodeId)).toEqual(funded);
      expect(
        billed.reduce((sum, allocation) => sum + allocation.quote.credits, 0),
      ).toBe(quote.totalCredits);
    },
  );
});
