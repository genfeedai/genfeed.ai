import { buildSerializer } from '@serializers/builders';
import { costReportWorkflowRunSerializerConfig } from '@serializers/configs';

export const { CostReportWorkflowRunSerializer } = buildSerializer(
  'server',
  costReportWorkflowRunSerializerConfig,
);
