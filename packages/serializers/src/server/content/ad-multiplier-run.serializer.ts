import { buildSerializer } from '@serializers/builders';
import { adMultiplierRunSerializerConfig } from '@serializers/configs/content/ad-multiplier-run.config';
export const { AdMultiplierRunSerializer } = buildSerializer(
  'server',
  adMultiplierRunSerializerConfig,
);
