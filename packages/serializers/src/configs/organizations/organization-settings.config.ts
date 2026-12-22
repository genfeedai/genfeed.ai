import { organizationSettingsAttributes } from '@serializers/attributes/organizations/organization-settings.attributes';
import { simpleConfig } from '@serializers/builders';

export const organizationSettingsSerializerConfig = simpleConfig(
  'organization-setting',
  // `webhookSecret` is write-only: clients serialize it into a PATCH body and the
  // API strips it from every response.
  [...organizationSettingsAttributes, 'webhookSecret'],
);
