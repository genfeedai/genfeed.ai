import { buildSerializer } from '@serializers/builders';
import { postFollowUpSerializerConfig } from '@serializers/configs';

export const { PostFollowUpSerializer } = buildSerializer(
  'server',
  postFollowUpSerializerConfig,
);
