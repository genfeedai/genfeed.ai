import type {
  SystemWorkflowActionExecutor,
  SystemWorkflowRunnerService,
} from '@api/collections/workflows/system-workflow-runner.service';
import { readRecord } from '@genfeedai/utils/data/extract.util';

/**
 * Registers actions whose input names an organization. Each one acts for the
 * organization of its run, never another one.
 */
export function registerRunOrganizationActions(
  runner: Pick<SystemWorkflowRunnerService, 'registerAction'>,
  actions: ReadonlyArray<readonly [string, SystemWorkflowActionExecutor]>,
): void {
  for (const [actionId, execute] of actions) {
    runner.registerAction(actionId, async (action) => {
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
    });
  }
}
