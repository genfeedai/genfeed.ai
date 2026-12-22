'use client';

import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import type {
  AccountSettingsPageProps,
  AccountSettingsSection,
  AccountSettingsSectionsProps,
} from '@props/pages/brand-integrations.props';
import { Alert } from '@ui/primitives/alert';
import { Button } from '@ui/primitives/button';
import { SegmentedControl } from '@ui/primitives/segmented-control';
import { RefreshCw, Unlink } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import ChannelVideoSettingToggle from '@/components/channel-video/ChannelVideoSettingToggle';
import AccountCell from '@/features/brands/components/integrations/AccountCell';
import AccountHistoryImportPanel from '@/features/brands/components/integrations/AccountHistoryImportPanel';
import AccountStatusBadge from '@/features/brands/components/integrations/AccountStatusBadge';
import {
  getConnectionLabel,
  hasHistoryImport,
  hasWarmupBlueprint,
  needsDirectMessageReconnect,
} from '@/features/brands/components/integrations/account-connection-status.util';
import CredentialPostingTimesEditor from '@/features/brands/components/sidebar/CredentialPostingTimesEditor';
import SocialWarmupProgram from '@/features/brands/components/sidebar/social-warmup/SocialWarmupProgram';
import DirectMessageReconnectNotice from '@/features/messages/components/DirectMessageReconnectNotice';

function AccountSettingsSections({
  brandId,
  connection,
  health,
  onReconnect,
}: AccountSettingsSectionsProps) {
  const translate = useTranslations('pages.brandSocialMedia');
  const sections: AccountSettingsSection[] = [
    'postingTimes',
    ...(hasHistoryImport(connection.platform)
      ? (['import'] as const)
      : ([] as const)),
    ...(hasWarmupBlueprint(connection.platform)
      ? (['health'] as const)
      : ([] as const)),
  ];
  const [activeSection, setActiveSection] =
    useState<AccountSettingsSection>('postingTimes');

  return (
    <div className="flex min-h-0 flex-col gap-4">
      {sections.length > 1 ? (
        <SegmentedControl
          ariaLabel={translate('settings')}
          className="shrink-0"
          onValueChange={setActiveSection}
          options={sections.map((section) => ({
            label: translate(`settingsSections.${section}`),
            value: section,
          }))}
          value={activeSection}
        />
      ) : null}

      <div className="min-h-0 overflow-y-auto">
        {activeSection === 'postingTimes' ? (
          <div className="flex flex-col gap-4">
            <CredentialPostingTimesEditor
              credentialId={connection.credentialId}
              initialTimes={connection.postingTimes}
            />
            <ChannelVideoSettingToggle credentialId={connection.credentialId} />
          </div>
        ) : null}
        {activeSection === 'import' ? (
          <AccountHistoryImportPanel
            brandId={brandId}
            connection={connection}
          />
        ) : null}
        {activeSection === 'health' ? (
          <SocialWarmupProgram
            connection={connection}
            health={health}
            onReconnect={() => onReconnect(connection)}
          />
        ) : null}
      </div>
    </div>
  );
}

/**
 * One connected account as a page inside the Connectors modal, opened from
 * its row: posting times, the import of its existing posts and warm-up
 * health, then Reconnect and Disconnect at the bottom. Disconnect asks once,
 * in place, never in a dialog over the modal.
 */
export default function AccountSettingsPage({
  connection,
  health,
  isConfirmingDisconnect,
  isDisconnecting,
  isReconnectDisabled,
  onCancelDisconnect,
  onConfirmDisconnect,
  onRequestDisconnect,
  ...sectionProps
}: AccountSettingsPageProps) {
  const translate = useTranslations('pages.brandSocialMedia');

  return (
    <div className="flex flex-col gap-6" data-testid="account-settings-page">
      <div className="flex items-center justify-between gap-3">
        <AccountCell connection={connection} />
        <AccountStatusBadge connection={connection} health={health} />
      </div>

      {needsDirectMessageReconnect(connection) ? (
        <DirectMessageReconnectNotice
          accounts={[
            {
              credentialId: connection.credentialId,
              label: getConnectionLabel(connection),
            },
          ]}
          isDisabled={isReconnectDisabled}
          onReconnect={() => sectionProps.onReconnect(connection)}
        />
      ) : null}

      <AccountSettingsSections
        key={connection.credentialId}
        connection={connection}
        health={health}
        {...sectionProps}
      />

      {isConfirmingDisconnect ? (
        <Alert variant="destructive">
          <div className="flex flex-col gap-3">
            <p className="text-sm">
              {translate('disconnectAccountDescription', {
                account: getConnectionLabel(connection),
                platform: connection.platform,
              })}
            </p>
            <div className="flex justify-end gap-2">
              <Button
                label={translate('cancel')}
                onClick={onCancelDisconnect}
                size={ButtonSize.SM}
                variant={ButtonVariant.GHOST}
              />
              <Button
                isLoading={isDisconnecting}
                label={translate('disconnect')}
                onClick={onConfirmDisconnect}
                size={ButtonSize.SM}
                variant={ButtonVariant.DESTRUCTIVE}
              />
            </div>
          </div>
        </Alert>
      ) : (
        <div className="flex justify-end gap-2 border-t border-border pt-4">
          <Button
            icon={<RefreshCw aria-hidden="true" className="size-3.5" />}
            isDisabled={isReconnectDisabled}
            label={translate('reconnect')}
            onClick={() => sectionProps.onReconnect(connection)}
            size={ButtonSize.SM}
            variant={ButtonVariant.SECONDARY}
          />
          {onRequestDisconnect ? (
            <Button
              icon={<Unlink aria-hidden="true" className="size-3.5" />}
              label={translate('disconnect')}
              onClick={onRequestDisconnect}
              size={ButtonSize.SM}
              variant={ButtonVariant.DESTRUCTIVE}
            />
          ) : null}
        </div>
      )}
    </div>
  );
}
