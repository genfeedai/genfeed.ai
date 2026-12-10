import { buildSerializer } from '@serializers/builders';
import { eventOrdersReportSerializerConfig } from '@serializers/configs';

export const { EventOrdersReportSerializer } = buildSerializer(
  'server',
  eventOrdersReportSerializerConfig,
);
