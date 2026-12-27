import { costReportWorkflowRunAttributes } from '@serializers/attributes/billing/cost-report-workflow-run.attributes';
import { simpleConfig } from '@serializers/builders';

export const costReportWorkflowRunSerializerConfig = simpleConfig(
  'cost-report-workflow-run',
  costReportWorkflowRunAttributes,
);
