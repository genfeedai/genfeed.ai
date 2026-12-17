import { createEntityAttributes } from '@genfeedai/helpers';

export const speechGenerationQuoteAttributes: string[] = createEntityAttributes(
  ['billingMode', 'characters', 'credits', 'modelKey'],
);
