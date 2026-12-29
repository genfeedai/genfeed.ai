import { getActionDefinition } from '@genfeedai/actions';
import { compileActionContract } from '@genfeedai/workflows/engine';

const PROVENANCE = {
  nodeId: 'node',
  runId: 'run',
  workflowId: 'workflow',
  workflowVersionId: 'version',
};

/** The closed input and output contract the workflow engine enforces. */
export function actionContractFor(actionId: string) {
  const action = getActionDefinition(actionId);
  if (!action) throw new Error(`Missing action ${actionId}`);
  const contract = compileActionContract(actionId, {
    inputSchema: action.inputSchema as Readonly<Record<string, unknown>>,
    outputSchema: action.outputSchema as Readonly<Record<string, unknown>>,
  });
  return {
    validateInput: (value: unknown) =>
      contract.validateInput(value, PROVENANCE),
    validateOutput: (value: unknown) =>
      contract.validateOutput(value, PROVENANCE),
  };
}
