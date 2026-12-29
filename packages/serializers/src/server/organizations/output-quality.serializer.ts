import { buildSerializer } from '@serializers/builders';
import { outputQualitySerializerConfig } from '@serializers/configs';

export const { OutputQualitySerializer } = buildSerializer(
  'server',
  outputQualitySerializerConfig,
);
