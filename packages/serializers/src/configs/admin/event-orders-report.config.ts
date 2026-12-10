import { eventOrdersReportAttributes } from '@serializers/attributes/admin/event-orders-report.attributes';
import { simpleConfig } from '@serializers/builders';

export const eventOrdersReportSerializerConfig = simpleConfig(
  'event-orders-report',
  eventOrdersReportAttributes,
);
