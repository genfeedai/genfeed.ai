import { adMultiplierRunAttributes } from '@serializers/attributes/content/ad-multiplier-run.attributes';
import { simpleConfig } from '@serializers/builders';
export const adMultiplierRunSerializerConfig = simpleConfig(
  'ad-multiplier-run',
  adMultiplierRunAttributes,
);
