import { publishApprovalHistoryAttributes } from '@serializers/attributes/content/publish-approval-history.attributes';
import { simpleConfig } from '@serializers/builders';

export const publishApprovalHistorySerializerConfig = simpleConfig(
  'publish-approval-history',
  publishApprovalHistoryAttributes,
);
