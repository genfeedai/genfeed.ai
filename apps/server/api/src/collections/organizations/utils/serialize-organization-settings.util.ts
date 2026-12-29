import { toPublicOrganizationSettings } from '@api/collections/organization-settings/utils/to-public-organization-settings.util';
import { serializeSingle } from '@api/helpers/utils/response/response.util';
import { OrganizationSettingSerializer } from '@genfeedai/serializers';

type SettingsRequest = Parameters<typeof serializeSingle>[0];
type StoredSettings = Parameters<typeof toPublicOrganizationSettings>[0];

export function serializeOrganizationSettings<T extends StoredSettings>(
  request: SettingsRequest,
  settings: T | null | undefined,
) {
  return serializeSingle(
    request,
    OrganizationSettingSerializer,
    settings && toPublicOrganizationSettings(settings),
  );
}
