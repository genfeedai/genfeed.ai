import { buildSerializer } from '@serializers/builders';
import { xMentionAccountOptionsSerializerConfig } from '@serializers/configs';

export const { XMentionAccountOptionsSerializer } = buildSerializer(
  'server',
  xMentionAccountOptionsSerializerConfig,
);
