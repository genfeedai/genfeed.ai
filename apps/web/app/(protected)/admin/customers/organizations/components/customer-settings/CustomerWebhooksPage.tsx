import { webhookSettingsSchema } from '@genfeedai/client/schemas/integrations/webhook.schema';
import { Badge } from '@ui/primitives/badge';
import SettingsRow from '@ui/settings/SettingsRow';
import SettingsSection from '@ui/settings/SettingsSection';
import SettingsToggleRow from '@ui/settings/SettingsToggleRow';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import type { CustomerSettingsPageProps } from '@/features/admin/props/customer-settings.props';
import SavedInputRow from './SavedInputRow';

/**
 * Where the customer's events go. The signing secret is the customer's own:
 * staff see whether one is set, never its value.
 */
export default function CustomerWebhooksPage({
  onChange,
  settings,
}: CustomerSettingsPageProps) {
  const translate = useTranslations('pages.adminOrganizationReleases.webhooks');
  const [isUrlMissing, setIsUrlMissing] = useState(false);
  const endpoint = settings.webhookEndpoint ?? '';
  const isUsable = (webhookEndpoint: string) =>
    webhookSettingsSchema.safeParse({ isWebhookEnabled: true, webhookEndpoint })
      .success;

  return (
    <SettingsSection title={translate('title')}>
      <SettingsToggleRow
        description={translate('sendEventsDescription')}
        error={isUrlMissing ? translate('urlMissing') : undefined}
        isChecked={settings.isWebhookEnabled === true}
        label={translate('sendEvents')}
        onCheckedChange={(isOn) => {
          const isBlocked = isOn && !isUsable(endpoint);
          setIsUrlMissing(isBlocked);
          if (!isBlocked) {
            void onChange({ isWebhookEnabled: isOn });
          }
        }}
      />
      <SavedInputRow
        id="customer-webhook-url"
        inputMode="url"
        label={translate('url')}
        onSave={(value) => {
          setIsUrlMissing(false);
          void onChange({ webhookEndpoint: value });
        }}
        placeholder={translate('urlPlaceholder')}
        validate={(value) => (isUsable(value) ? null : translate('urlInvalid'))}
        value={endpoint}
      />
      <SettingsRow isInline label={translate('secret')}>
        <Badge variant={settings.hasWebhookSecret ? 'success' : 'secondary'}>
          {translate(settings.hasWebhookSecret ? 'secretSet' : 'secretNotSet')}
        </Badge>
      </SettingsRow>
    </SettingsSection>
  );
}
