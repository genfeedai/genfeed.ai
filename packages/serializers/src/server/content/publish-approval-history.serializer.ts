import { buildSerializer } from '@serializers/builders';
import { publishApprovalHistorySerializerConfig } from '@serializers/configs/content/publish-approval-history.config';

export const { PublishApprovalHistorySerializer } = buildSerializer(
  'server',
  publishApprovalHistorySerializerConfig,
);
