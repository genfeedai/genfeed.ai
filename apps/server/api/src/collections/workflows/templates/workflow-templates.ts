import { DAILY_PUBLISHING_TEMPLATE } from '@api/collections/workflows/templates/daily-publishing-workflow.template';
import { DAILY_TRENDS_DIGEST_TEMPLATE } from '@api/collections/workflows/templates/daily-trends-digest.template';
import { RESEARCH_TO_CONTENT_WORKFLOW_TEMPLATE } from '@api/collections/workflows/templates/research-to-content-workflow.template';
import { SHOWCASE_WORKFLOW_TEMPLATE_IDS } from '@api/collections/workflows/templates/showcase-workflow-template-ids';
import { SOURCE_MAINTENANCE_WORKFLOW_TEMPLATE } from '@api/collections/workflows/templates/source-maintenance-workflow.template';
import { loadCatalogWorkflowTemplates } from '@api/collections/workflows/templates/workflow-catalog';
import { withExampleOutputs } from '@api/collections/workflows/templates/workflow-template-example-outputs';
import type { WorkflowTemplateExampleOutput } from '@genfeedai/contracts/interfaces';

type RoutineReviewDefaults = {
  autoApproveIfNoResponse: boolean;
  notifyChannels: string[];
  requireApproval: boolean;
  reviewState: 'pending_approval';
  timeoutHours: number;
};

type RoutineTrackingTask = {
  description: string;
  key: string;
  outputType: 'newsletter' | 'post';
  priority: 'critical' | 'high' | 'low' | 'medium';
  reviewState: 'pending_approval';
  status: 'in_review' | 'todo';
  title: string;
};

type RoutineOutputDestination = {
  key: string;
  label: string;
  required: boolean;
  type: 'email' | 'social_publish' | 'task' | 'workflow_output';
};

export type ProductizedRoutineMetadata = {
  cadence: 'daily';
  inputContract: Array<{
    defaultValue?: unknown;
    description?: string;
    key: string;
    label: string;
    required: boolean;
    type: 'boolean' | 'number' | 'select' | 'text';
  }>;
  kind: 'productized-daily-routine';
  outputDestinations: RoutineOutputDestination[];
  parentIssue: number;
  recommendedSkills: string[];
  requiredSkills: string[];
  reviewDefaults: RoutineReviewDefaults;
  sourceIssue: number;
  trackingTasks: RoutineTrackingTask[];
  version: number;
};

export interface WorkflowTemplate {
  id: string;
  name: string;
  description: string;
  category: string;
  changeSummary?: string;
  /**
   * What the template produces, shown as its catalog preview (#5498). Set
   * from `WORKFLOW_TEMPLATE_EXAMPLE_OUTPUTS`, never inline on a graph.
   */
  exampleOutput?: WorkflowTemplateExampleOutput;
  /**
   * Showcase order (#5510). 1 is first. Present only on
   * `SHOWCASE_WORKFLOW_TEMPLATE_IDS`. System catalog entries never carry it.
   */
  featuredRank?: number;
  icon?: string;
  isScheduleEnabled?: boolean;
  inputVariables?: Array<{
    key: string;
    type: string;
    label: string;
    description?: string;
    defaultValue?: unknown;
    required?: boolean;
    validation?: Record<string, unknown>;
  }>;
  routine?: ProductizedRoutineMetadata;
  schedule?: string;
  nodes?: Array<{
    id: string;
    type: string;
    position: { x: number; y: number };
    data: {
      label: string;
      config: Record<string, unknown>;
      inputVariableKeys?: string[];
    };
  }>;
  edges?: Array<{
    id: string;
    source: string;
    target: string;
    sourceHandle?: string;
    targetHandle?: string;
  }>;
  timezone?: string;
  version?: number;
}

/**
 * Code-owned system workflows: the daily publishing graph and the two
 * maintenance workflows keep their executors in code. Every other template is
 * data in the pinned catalog (genfeedai/catalog, `workflows/`).
 */
const CODE_OWNED_WORKFLOW_TEMPLATES: Record<string, WorkflowTemplate> = {
  'daily-brand-social-publishing': DAILY_PUBLISHING_TEMPLATE,
  'daily-trends-digest': DAILY_TRENDS_DIGEST_TEMPLATE,
  'research-to-content': RESEARCH_TO_CONTENT_WORKFLOW_TEMPLATE,
  'source-maintenance': SOURCE_MAINTENANCE_WORKFLOW_TEMPLATE,
};

const WORKFLOW_TEMPLATE_CATALOG: Record<string, WorkflowTemplate> = {
  ...loadCatalogWorkflowTemplates(),
  ...CODE_OWNED_WORKFLOW_TEMPLATES,
};

const SHOWCASE_RANK_BY_ID = new Map<string, number>(
  SHOWCASE_WORKFLOW_TEMPLATE_IDS.map((templateId, index) => [
    templateId,
    index + 1,
  ]),
);

/** Stamps `featuredRank` on the showcase set and leaves every other template unchanged. */
function withShowcaseRanks(
  templates: Record<string, WorkflowTemplate>,
): Record<string, WorkflowTemplate> {
  return Object.fromEntries(
    Object.entries(templates).map(([templateId, template]) => {
      const featuredRank = SHOWCASE_RANK_BY_ID.get(template.id);
      return [
        templateId,
        featuredRank === undefined ? template : { ...template, featuredRank },
      ];
    }),
  );
}

export const WORKFLOW_TEMPLATES: Record<string, WorkflowTemplate> =
  withShowcaseRanks(withExampleOutputs(WORKFLOW_TEMPLATE_CATALOG));
