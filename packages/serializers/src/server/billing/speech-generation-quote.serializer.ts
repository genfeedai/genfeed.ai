import { buildSerializer } from '@serializers/builders';
import { speechGenerationQuoteSerializerConfig } from '@serializers/configs/billing/speech-generation-quote.config';

const speechGenerationQuoteSerializers = buildSerializer(
  'server',
  speechGenerationQuoteSerializerConfig,
);

export const { SpeechGenerationQuoteSerializer } =
  speechGenerationQuoteSerializers;
