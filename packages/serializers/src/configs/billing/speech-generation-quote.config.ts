import { speechGenerationQuoteAttributes } from '@serializers/attributes/billing/speech-generation-quote.attributes';
import { simpleConfig } from '@serializers/builders';

export const speechGenerationQuoteSerializerConfig = simpleConfig(
  'speech-generation-quote',
  speechGenerationQuoteAttributes,
);
