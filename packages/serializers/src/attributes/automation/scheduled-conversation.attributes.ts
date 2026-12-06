import { createEntityAttributes } from '@genfeedai/helpers';

export const scheduledConversationAttributes = createEntityAttributes([
  'agentType',
  'brandId',
  'isEnabled',
  'label',
  'lastError',
  'lastExecutionId',
  'lastRunAt',
  'lastStatus',
  'nextRunAt',
  'prompt',
  'schedule',
  'threadId',
  'timezone',
]);
