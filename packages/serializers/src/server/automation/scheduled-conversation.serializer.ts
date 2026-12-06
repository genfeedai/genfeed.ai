import { buildSerializer } from '@serializers/builders';
import { scheduledConversationSerializerConfig } from '@serializers/configs';

export const { ScheduledConversationSerializer } = buildSerializer(
  'server',
  scheduledConversationSerializerConfig,
);
