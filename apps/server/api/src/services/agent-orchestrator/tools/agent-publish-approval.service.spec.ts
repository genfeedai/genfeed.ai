import { buildArticleHeaderPromptWorkflowDefinition } from '@api/collections/articles/services/article-header-prompt-workflow-definition';
import {
  articleGenerationChildWorkflow,
  buildArticleGenerationWorkflowDefinition,
} from '@api/collections/articles/services/article-workflow-definitions';
import type { WorkflowsService } from '@api/collections/workflows/services/workflows.service';
import type { SystemWorkflowRunnerService } from '@api/collections/workflows/system-workflow-runner.service';
import { dailyPublishingAccountDefinition } from '@api/collections/workflows/templates/daily-publishing-workflow.template';
import { AgentPublishApprovalService } from '@api/services/agent-orchestrator/tools/agent-publish-approval.service';
import type { AgentWorkflowToolCreateService } from '@api/services/agent-orchestrator/tools/agent-workflow-tool-create.service';
import type { AutonomousPublishPolicyService } from '@api/services/autonomous-publishing/autonomous-publish-policy.service';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import {
  resolveMcpCatalogCall,
  toStandardWorkflowCall,
} from '@genfeedai/actions';

const ORGANIZATION = { organizationId: 'org-1' };
const publishStep = {
  data: { config: { actionId: 'publish', platforms: ['twitter'] } },
  id: 'publish',
  type: 'genfeedAction',
};

/** The arguments the API receives for a workflow tool of `/mcp/chatgpt`. */
function callOf(workflowKey: string, inputs: Record<string, unknown> = {}) {
  const call = toStandardWorkflowCall(workflowKey, {
    brandId: 'brand-1',
    inputs,
  });
  const resolved = resolveMcpCatalogCall(call.name, call.arguments);
  if (resolved?.executionName !== 'execute_workflow')
    throw new Error('A workflow tool must run execute_workflow');
  return resolved.arguments;
}

function build(
  definitions: ReadonlyArray<{ canonicalId: string; definition: object }> = [],
  installedCopy: Record<string, unknown> | null = null,
) {
  const graphs = new Map(definitions.map((item) => [item.canonicalId, item]));
  return new AgentPublishApprovalService(
    {} as PrismaService,
    {
      findOne: vi.fn().mockResolvedValue(installedCopy),
    } as unknown as WorkflowsService,
    {
      getWorkflow: (id: string) => graphs.get(id),
    } as unknown as SystemWorkflowRunnerService,
    {} as AgentWorkflowToolCreateService,
    {} as AutonomousPublishPolicyService,
  );
}

const isWaiting = async (
  service: AgentPublishApprovalService,
  parameters: Record<string, unknown>,
) =>
  (await service.resolve('execute_workflow', parameters, ORGANIZATION))?.run
    ?.isPublishing;

const effectOf = async (
  service: AgentPublishApprovalService,
  parameters: Record<string, unknown>,
) =>
  (await service.resolve('execute_workflow', parameters, ORGANIZATION))?.run
    ?.effect;

describe('what the copy a run would use does', () => {
  const copyOf = (...nodes: object[]) => ({ edges: [], name: 'Edited', nodes });
  const childStep = {
    data: {
      config: { actionId: 'workflow.run-child', childWorkflowId: 'child-1' },
    },
    id: 'child',
    type: 'genfeedAction',
  };
  const child = (...nodes: object[]) => ({
    canonicalId: 'child-1',
    definition: { edges: [], nodes },
  });

  it.each([
    ['untouched', [], null, 'internal'],
    ['edited to publish', [], copyOf(publishStep), 'external'],
    [
      'edited to start a child that publishes',
      [child(publishStep)],
      copyOf(childStep),
      'external',
    ],
    [
      'edited to start a child that only works inside',
      [child()],
      copyOf(childStep),
      'internal',
    ],
    [
      'edited with a step nobody can read',
      [],
      copyOf({ data: {}, id: 'x', type: 'genfeedAction' }),
      'unknown',
    ],
  ])('is read when it is %s', async (_what, definitions, copy, effect) => {
    await expect(
      effectOf(build(definitions, copy), callOf('image-series')),
    ).resolves.toBe(effect);
  });
});

describe('a workflow started from its own MCP tool', () => {
  it.each(['content-loop', 'release-x-post', 'provider-integration-post'])(
    'waits for approval when %s publishes',
    async (key) => {
      await expect(isWaiting(build(), callOf(key))).resolves.toBe(true);
    },
  );

  it.each([{}, { autoPublish: false }, { autoPublish: true }])(
    'waits when it publishes only with autoPublish on, given %j',
    async (inputs) => {
      const service = build([dailyPublishingAccountDefinition()]);
      await expect(
        isWaiting(service, callOf('daily-brand-social-publishing', inputs)),
      ).resolves.toBe(true);
    },
  );

  it('waits when only a workflow it starts publishes', async () => {
    const child = {
      canonicalId: 'article.generation',
      definition: { edges: [], nodes: [publishStep] },
    };
    await expect(
      isWaiting(build([child]), callOf('weekly-article-batch')),
    ).resolves.toBe(true);
  });

  it('waits when a workflow it starts cannot be read', async () => {
    await expect(
      isWaiting(build(), callOf('weekly-article-batch')),
    ).resolves.toBe(true);
  });

  it('waits when the brand edited its copy to publish', async () => {
    const copy = { edges: [], name: 'Edited', nodes: [publishStep] };
    await expect(
      isWaiting(build([], copy), callOf('image-series')),
    ).resolves.toBe(true);
  });

  it('starts at once when nothing leaves the workspace', async () => {
    await expect(isWaiting(build(), callOf('image-series'))).resolves.toBe(
      false,
    );
  });

  it('waits for the article batch, whose real children do not say what they do', async () => {
    const service = build([
      buildArticleGenerationWorkflowDefinition(),
      articleGenerationChildWorkflow(),
      buildArticleHeaderPromptWorkflowDefinition(),
    ]);
    await expect(
      isWaiting(service, callOf('weekly-article-batch')),
    ).resolves.toBe(true);
    await expect(
      effectOf(service, callOf('weekly-article-batch')),
    ).resolves.toBe('unknown');
  });
});
