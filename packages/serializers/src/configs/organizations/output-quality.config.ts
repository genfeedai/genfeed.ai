import { outputQualityAttributes } from '@serializers/attributes/organizations/output-quality.attributes';
import { simpleConfig } from '@serializers/builders';

export const outputQualitySerializerConfig = simpleConfig(
  'output-quality',
  outputQualityAttributes,
);
