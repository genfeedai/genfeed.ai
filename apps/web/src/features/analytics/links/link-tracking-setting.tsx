'use client';

import { MemberRole } from '@genfeedai/contracts';
import { logger } from '@services/core/logger.service';
import { InlineMessage } from '@ui/primitives/inline-message';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import SettingSwitch from '@/components/ui/setting-switch';
import { useUserRole } from '@/hooks/auth/use-user-role/use-user-role';
import { useOrganization } from '@/hooks/data/organization/use-organization/use-organization';

/** Whether posts get short links by default, for the whole organization. */
export default function LinkTrackingSetting() {
  const translate = useTranslations('pages.analytics.links');
  const { isLoading, settings, updateSettings } = useOrganization();
  const role = useUserRole();
  const canManage = role === MemberRole.OWNER || role === MemberRole.ADMIN;
  const [isSaving, setIsSaving] = useState(false);
  const [hasError, setHasError] = useState(false);

  async function handleChange(isChecked: boolean) {
    setHasError(false);
    setIsSaving(true);
    try {
      await updateSettings('isLinkTrackingEnabled', isChecked);
    } catch (error) {
      logger.error('Failed to save the link tracking setting', error);
      setHasError(true);
    } finally {
      setIsSaving(false);
    }
  }

  return (
    <div className="space-y-2">
      <SettingSwitch
        description={translate('autoWrapHelp')}
        isChecked={settings?.isLinkTrackingEnabled !== false}
        isDisabled={!canManage || isSaving}
        isLoading={isLoading || !settings}
        label={translate('autoWrap')}
        onCheckedChange={(isChecked) => void handleChange(isChecked)}
      />
      {hasError ? (
        <InlineMessage tone="error">{translate('autoWrapError')}</InlineMessage>
      ) : null}
    </div>
  );
}
