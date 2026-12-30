import type { ClientService } from '@mcp/services/client.service';
import type { WorkflowTemplate } from '@mcp/shared/interfaces/workflow.interface';

export const WORKFLOW_STATUS_TOOL_NAMES: ReadonlySet<string> = new Set<string>([
  'get_workflow_status',
  'get_workflow_templates',
]);

/** A template without the fields only `/mcp/chatgpt` builds its hints from. */
export function toTemplateAnswer({
  effect: _effect,
  isDestructive: _isDestructive,
  isOpenWorld: _isOpenWorld,
  ...template
}: WorkflowTemplate): Omit<
  WorkflowTemplate,
  'effect' | 'isDestructive' | 'isOpenWorld'
> {
  return template;
}

function describeTemplate(template: WorkflowTemplate): string {
  const inputs = template.inputs
    .map(
      (input) =>
        `${input.key} (${input.type}${input.required ? ', required' : ''})`,
    )
    .join(', ');
  const { credits, status } = template.estimate;
  const price =
    credits === null
      ? 'Credits: price depends on the run'
      : `Credits: ${credits}${status === 'partial' ? ' or more' : ''}`;
  return [
    `- ${template.name} (${template.id})`,
    `  ${template.description}`,
    `  Category: ${template.category}`,
    `  Inputs: ${inputs || 'none'}`,
    `  Outputs: ${template.outputs.join(', ') || 'none'}`,
    `  ${price}`,
  ].join('\n');
}

export async function handleWorkflowStatusTool(
  client: ClientService,
  name: string,
  args: Record<string, unknown>,
  runnableWorkflows?: ReadonlySet<string>,
) {
  switch (name) {
    case 'get_workflow_status': {
      if (!args?.workflowId) {
        throw new Error('workflowId required');
      }
      const workflow = await client.getWorkflowStatus(
        args.workflowId as string,
      );

      return {
        structuredContent: { data: workflow },
        content: [
          {
            text: `Workflow Status: ${workflow.name}\n\nStatus: ${workflow.status}\nVersion: ${workflow.version ?? 'N/A'}\nNodes: ${workflow.nodeCount ?? 0}\nLast Run: ${workflow.lastRunAt || 'Never'}\nNext Run: ${workflow.nextRunAt || 'Not scheduled'}`,
            type: 'text' as const,
          },
        ],
      };
    }
    case 'get_workflow_templates': {
      const query =
        typeof args.query === 'string' && args.query.trim()
          ? args.query.trim()
          : undefined;
      const catalog = await client.listWorkflowTemplates(query);
      const templates = runnableWorkflows
        ? catalog.filter(({ id }) => runnableWorkflows.has(id))
        : catalog;

      return {
        structuredContent: { data: templates.map(toTemplateAnswer) },
        content: [
          {
            text:
              templates.length > 0
                ? `Available Workflow Templates:\n\n${templates.map(describeTemplate).join('\n\n')}`
                : query
                  ? `No catalog workflow matches "${query}". Generate it directly.`
                  : 'No workflow templates available.',
            type: 'text' as const,
          },
        ],
      };
    }
    default:
      throw new Error(`Unknown workflow-status tool: ${name}`);
  }
}
