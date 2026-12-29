import { buildSerializer } from '@serializers/builders';
import { providerBalanceReportSerializerConfig } from '@serializers/configs';

export const { ProviderBalanceReportSerializer } = buildSerializer(
  'server',
  providerBalanceReportSerializerConfig,
);
