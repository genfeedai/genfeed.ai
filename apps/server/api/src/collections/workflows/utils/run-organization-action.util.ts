import type { SystemWorkflowActionRequest } from '@api/collections/workflows/system-workflow-runner.service';
import { readRecord } from '@genfeedai/utils/data/extract.util';

/**
 * An action whose input names an organization acts for the organization of its
 * run, never another one.
 */
export function holdToRunOrganization<Result>(
  actionId: string,
  execute: (action: SystemWorkflowActionRequest) => Promise<Result>,
): (action: SystemWorkflowActionRequest) => Promise<Result> {
  return async (action) => {
    const { input, context } = action;
    const isForeign = [
      input,
      readRecord(input.request),
      readRecord(input.state),
    ].some(
      ({ organizationId }) =>
        organizationId !== undefined &&
        organizationId !== context.organizationId,
    );
    if (isForeign) {
      throw new Error(
        `Action ${actionId} may only act for the workflow's own organization`,
      );
    }
    return execute(action);
  };
}
