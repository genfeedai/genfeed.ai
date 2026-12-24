import { providerBalanceReportAttributes } from '@serializers/attributes/billing/provider-balance-report.attributes';
import { simpleConfig } from '@serializers/builders';

export const providerBalanceReportSerializerConfig = simpleConfig(
  'provider-balance-report',
  providerBalanceReportAttributes,
);
