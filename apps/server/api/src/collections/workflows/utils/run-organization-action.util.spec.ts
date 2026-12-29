import type { SystemWorkflowActionExecutor } from '@api/collections/workflows/system-workflow-runner.service';
import { registerRunOrganizationActions } from '@api/collections/workflows/utils/run-organization-action.util';
import { describe, expect, it } from 'vitest';

function run(input: Record<string, unknown>): Promise<unknown> {
  let registered: SystemWorkflowActionExecutor | undefined;
  registerRunOrganizationActions(
    {
      registerAction: (_actionId, executor) => {
        registered = executor;
      },
    },
    [['demo.action', async () => 'ran']],
  );
  return Promise.resolve(
    registered?.({ context: { organizationId: 'org-1' }, input } as never),
  );
}

describe('registerRunOrganizationActions', () => {
  it.each([
    ['nothing', {}],
    ['the run organization', { request: { organizationId: 'org-1' } }],
  ])('runs an input that names %s', async (_name, input) => {
    await expect(run(input)).resolves.toBe('ran');
  });

  it.each([
    ['the input', { organizationId: 'org-2' }],
    ['the request', { request: { organizationId: 'org-2' } }],
    ['the state', { state: { organizationId: 'org-2' } }],
    ['an empty value', { request: { organizationId: '' } }],
  ])('refuses another organization named in %s', async (_name, input) => {
    await expect(run(input)).rejects.toThrow('own organization');
  });
});
