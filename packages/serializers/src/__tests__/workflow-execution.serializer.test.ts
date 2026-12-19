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

  it('sends the workflow so the run page can show its name', () => {
    const serialized = WorkflowExecutionSerializer.serialize({
      id: 'run-1',
      workflow: { description: null, id: 'workflow-1', label: 'Podcast clips' },
      workflowId: 'workflow-1',
    });

    expect(serialized.included).toContainEqual(
      expect.objectContaining({
        attributes: expect.objectContaining({ label: 'Podcast clips' }),
        id: 'workflow-1',
      }),
    );
  });
});
