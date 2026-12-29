import { WorkflowEngineConverterService } from '@api/collections/workflows/services/workflow-engine-converter.service';
import type {
  SystemWorkflowActionExecutor,
  SystemWorkflowGraphDefinition,
  SystemWorkflowRunnerService,
} from '@api/collections/workflows/system-workflow-runner.service';
import {
  buildActionExecutionInput,
  WorkflowEngine,
} from '@genfeedai/workflows/engine';

interface RunOptions {
  /** Runs only these steps, for a graph that continues in child workflows. */
  nodeIds?: string[];
  organizationId?: string;
  resultNodeId?: string;
  userId?: string;
}

/**
 * Registers system workflows on the real converter and engine, so a spec runs
 * the published graph with every node's input and output contract validated
 * exactly as in production. Specs stub only the I/O behind the actions.
 */
export function createSystemWorkflowEngine() {
  const engine = new WorkflowEngine({ maxConcurrency: 1 });
  const converter = new WorkflowEngineConverterService();
  const definitions = new Map<string, SystemWorkflowGraphDefinition>();
  const runner = {
    registerAction: (
      actionId: string,
      executor: SystemWorkflowActionExecutor,
    ) => {
      engine.registerExecutor(actionId, async (node, inputs, context) =>
        executor({
          context,
          input: buildActionExecutionInput(node.config, inputs),
          provenance: {
            executionId: context.runId,
            idempotencyKey: `workflow:${context.runId}:${node.id}`,
            nodeId: node.id,
            workflowId: context.workflowId,
            workflowLabel: context.workflowId,
          },
        }),
      );
    },
    registerWorkflow: (definition: SystemWorkflowGraphDefinition) => {
      definitions.set(definition.canonicalId, definition);
    },
    terminalFailures: { register: () => undefined },
  };

  return {
    definitions,
    runner: runner as unknown as SystemWorkflowRunnerService,
    async run(
      canonicalId: string,
      inputValues: Record<string, unknown>,
      options: RunOptions = {},
    ) {
      const registered = definitions.get(canonicalId);
      if (!registered) {
        throw new Error(`System workflow is not registered: ${canonicalId}`);
      }
      const { definition } = registered;
      const document = {
        edges: definition.edges,
        id: canonicalId,
        inputVariables: definition.inputVariables ?? [],
        nodes: definition.nodes,
        organizationId: options.organizationId ?? 'org-1',
        userId: options.userId ?? 'user-1',
        versionId: `${canonicalId}-version`,
      };
      const executable = converter.applyRuntimeInputValues(
        document,
        converter.convertToExecutableWorkflow(document),
        inputValues,
      );
      const { error, nodeResults } = await engine.execute(executable, {
        maxRetries: 0,
        ...(options.nodeIds ? { nodeIds: options.nodeIds } : {}),
      });
      return {
        errors: [
          ...(error ? [error] : []),
          ...[...nodeResults].flatMap(([nodeId, result]) =>
            result.error ? [`${nodeId}: ${result.error}`] : [],
          ),
        ],
        output: nodeResults.get(options.resultNodeId ?? registered.resultNodeId)
          ?.output,
      };
    },
  };
}
