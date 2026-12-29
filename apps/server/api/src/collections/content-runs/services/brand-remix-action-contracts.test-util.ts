import { getActionDefinition } from '@genfeedai/actions';
import {
  type ActionContractJsonSchema,
  compileActionContract,
} from '@genfeedai/workflows/engine';

/** Holds an action to the closed input and output contract the engine enforces. */
export async function runUnderActionContract(
  actionId: string,
  input: Record<string, unknown>,
  run: () => Promise<unknown> | unknown,
): Promise<unknown> {
  const action = getActionDefinition(actionId);
  if (!action) throw new Error(`Missing action definition ${actionId}`);
  const contract = compileActionContract(actionId, {
    inputSchema: action.inputSchema as ActionContractJsonSchema,
    outputSchema: action.outputSchema as ActionContractJsonSchema,
  });
  const provenance = {
    nodeId: actionId,
    runId: 'run-1',
    workflowId: 'workflow-1',
    workflowVersionId: 'version-1',
  };
  contract.validateInput(input, provenance);
  const output = await run();
  contract.validateOutput(output, provenance);
  return output;
}
