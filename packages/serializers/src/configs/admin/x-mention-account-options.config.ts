import { xMentionAccountOptionsAttributes } from '@serializers/attributes/admin/x-mention-account-options.attributes';
import { simpleConfig } from '@serializers/builders';

export const xMentionAccountOptionsSerializerConfig = simpleConfig(
  'x-mention-account-options',
  xMentionAccountOptionsAttributes,
);
