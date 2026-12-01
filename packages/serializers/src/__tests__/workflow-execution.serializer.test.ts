import { describe, expect, it } from 'vitest';
import { WorkflowExecutionSerializer } from '../server/automation/workflow-execution.serializer';

describe('workflow execution serializer', () => {
  it("sends the organization's name so the admin failure feed shows it instead of its id", () => {
    const serialized = WorkflowExecutionSerializer.serialize({
      id: 'run-1',
      organization: { id: 'org-1', label: 'Acme Studio' },
      organizationId: 'org-1',
      workflow: { id: 'workflow-1', label: 'Execute Agent Turn' },
      workflowId: 'workflow-1',
    });

    expect(serialized.included).toContainEqual({
      attributes: { label: 'Acme Studio' },
      id: 'org-1',
      type: 'organization',
    });
  });
});
