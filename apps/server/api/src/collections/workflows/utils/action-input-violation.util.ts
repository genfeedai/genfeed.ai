import type { RunSystemWorkflowInput } from '@api/collections/workflows/system-workflow-definition';
import { getActionDefinition } from '@genfeedai/actions';
import {
  type ActionContractJsonSchema,
  ActionContractValidationError,
  buildActionExecutionInput,
  compileActionContract,
} from '@genfeedai/workflows/engine';
import { BadRequestException } from '@nestjs/common';
import { toPlainJson } from '@serializers/helpers/plain-json.helper';

const NO_RUN = {
  nodeId: '',
  runId: '',
  workflowId: '',
  workflowVersionId: '',
};
const MAX_REASONS = 5;

/**
 * Why an action's closed input contract refuses these parameters, or undefined
 * when it accepts them. The engine checks the same contract, but only inside a
 * run; this answers before one exists, so the reason carries no run ids.
 */
export function findActionInputViolation(
  actionId: string,
  parameters: unknown,
): string | undefined {
  const action = getActionDefinition(actionId);
  if (!action) return undefined;

  const contract = compileActionContract(actionId, {
    inputSchema: action.inputSchema as ActionContractJsonSchema,
    outputSchema: action.outputSchema as ActionContractJsonSchema,
  });
  try {
    contract.validateInput(
      buildActionExecutionInput({ parameters: toPlainJson(parameters) }, {}),
      NO_RUN,
    );
    return undefined;
  } catch (error: unknown) {
    if (!(error instanceof ActionContractValidationError)) throw error;
    const reasons = error.issues
      .slice(0, MAX_REASONS)
      .map((issue) => `${issue.path}: ${issue.message}`)
      .join('; ');
    return `${actionId} did not run because its arguments are invalid. ${reasons}`;
  }
}

/** Refuses a run whose caller asked for its arguments to be checked first. */
export function assertParametersAccepted(
  input: Pick<
    RunSystemWorkflowInput,
    'actionType' | 'areParametersCheckedFirst' | 'inputValues'
  >,
): void {
  if (!input.areParametersCheckedFirst) return;
  const violation = findActionInputViolation(
    input.actionType,
    input.inputValues?.parameters,
  );
  if (violation) throw new BadRequestException(violation);
}
