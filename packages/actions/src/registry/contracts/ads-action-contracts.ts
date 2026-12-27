import type { ActionContractSchemas } from './action-contract.interface';
import {
  arraySchema,
  closedObjectSchema,
  enumSchema,
  INTEGER_SCHEMA,
  JSON_DOCUMENT_SCHEMA,
  NUMBER_SCHEMA,
  STRING_SCHEMA,
} from './schema-builders';

const CREDENTIAL_REFERENCE = closedObjectSchema(
  {
    brandId: STRING_SCHEMA,
    credentialId: STRING_SCHEMA,
    externalHandle: STRING_SCHEMA,
  },
  ['brandId', 'credentialId'],
);
const PROVIDER_ROWS = (provider: 'google' | 'meta' | 'tiktok') =>
  closedObjectSchema(
    {
      provider: enumSchema([provider] as const),
      rows: arraySchema(JSON_DOCUMENT_SCHEMA),
    },
    ['provider', 'rows'],
  );
const PERFORMANCE_RECORD = closedObjectSchema(
  {
    bodyText: STRING_SCHEMA,
    campaignName: STRING_SCHEMA,
    campaignObjective: STRING_SCHEMA,
    campaignStatus: STRING_SCHEMA,
    clicks: NUMBER_SCHEMA,
    conversions: NUMBER_SCHEMA,
    cpa: NUMBER_SCHEMA,
    cpc: NUMBER_SCHEMA,
    cpm: NUMBER_SCHEMA,
    ctaText: STRING_SCHEMA,
    ctr: NUMBER_SCHEMA,
    currency: STRING_SCHEMA,
    dataConfidence: NUMBER_SCHEMA,
    date: STRING_SCHEMA,
    externalAccountId: STRING_SCHEMA,
    externalAdId: STRING_SCHEMA,
    externalAdSetId: STRING_SCHEMA,
    externalCampaignId: STRING_SCHEMA,
    granularity: enumSchema(['account', 'ad', 'adset', 'campaign'] as const),
    headlineText: STRING_SCHEMA,
    impressions: NUMBER_SCHEMA,
    platform: enumSchema(['google-ads', 'meta', 'tiktok'] as const),
    revenue: NUMBER_SCHEMA,
    roas: NUMBER_SCHEMA,
    spend: NUMBER_SCHEMA,
  },
  [
    'clicks',
    'cpc',
    'cpm',
    'ctr',
    'currency',
    'dataConfidence',
    'date',
    'externalAccountId',
    'granularity',
    'impressions',
    'platform',
    'spend',
  ],
);
const PERFORMANCE_ENVELOPE = closedObjectSchema(
  {
    brandId: STRING_SCHEMA,
    credentialId: STRING_SCHEMA,
    organizationId: STRING_SCHEMA,
    records: arraySchema(PERFORMANCE_RECORD),
  },
  ['brandId', 'credentialId', 'organizationId', 'records'],
);
const NORMALIZED_PERFORMANCE = closedObjectSchema(
  { performance: arraySchema(PERFORMANCE_ENVELOPE) },
  ['performance'],
);
const CONTRACTS: Readonly<Record<string, ActionContractSchemas>> = {
  'ads.credentials.discover': {
    inputSchema: closedObjectSchema(
      { platform: enumSchema(['facebook', 'google_ads', 'tiktok'] as const) },
      ['platform'],
    ),
    outputSchema: closedObjectSchema(
      { credentials: arraySchema(CREDENTIAL_REFERENCE) },
      ['credentials'],
    ),
  },
  'ads.google.performance.fetch': {
    inputSchema: closedObjectSchema({ item: CREDENTIAL_REFERENCE }, ['item']),
    outputSchema: PROVIDER_ROWS('google'),
  },
  'ads.google.performance.normalize': {
    inputSchema: closedObjectSchema({ providerData: PROVIDER_ROWS('google') }, [
      'providerData',
    ]),
    outputSchema: NORMALIZED_PERFORMANCE,
  },
  'ads.meta.performance.fetch': {
    inputSchema: closedObjectSchema({ item: CREDENTIAL_REFERENCE }, ['item']),
    outputSchema: PROVIDER_ROWS('meta'),
  },
  'ads.meta.performance.normalize': {
    inputSchema: closedObjectSchema({ providerData: PROVIDER_ROWS('meta') }, [
      'providerData',
    ]),
    outputSchema: NORMALIZED_PERFORMANCE,
  },
  'ads.performance.persist': {
    inputSchema: closedObjectSchema({ performance: NORMALIZED_PERFORMANCE }, [
      'performance',
    ]),
    outputSchema: closedObjectSchema({ persisted: INTEGER_SCHEMA }, [
      'persisted',
    ]),
  },
  'ads.tiktok.performance.fetch': {
    inputSchema: closedObjectSchema({ item: CREDENTIAL_REFERENCE }, ['item']),
    outputSchema: PROVIDER_ROWS('tiktok'),
  },
  'ads.tiktok.performance.normalize': {
    inputSchema: closedObjectSchema({ providerData: PROVIDER_ROWS('tiktok') }, [
      'providerData',
    ]),
    outputSchema: NORMALIZED_PERFORMANCE,
  },
};

export function getAdsActionContract(
  id: string,
): ActionContractSchemas | undefined {
  return CONTRACTS[id];
}
