import { createEntityAttributes } from '@genfeedai/helpers';

export const costReportWorkflowRunAttributes = createEntityAttributes([
  'createdAt',
  'workflowLabel',
  'brandId',
  'brandLabel',
  'startedBy',
  'startedByName',
  'status',
  'isAwaitingApproval',
  'credits',
  'creditState',
  'canOpen',
]);
