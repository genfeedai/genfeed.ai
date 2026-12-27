'use client';

import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import { isAdsOnlyConnection } from '@genfeedai/helpers/oauth/ads-only-connection.helper';
import type {
  AccountSettingsPageProps,
  AccountSettingsSection,
  AccountSettingsSectionsProps,
} from '@props/pages/brand-integrations.props';
import type { CollectionOverflowAction } from '@props/ui/collection/collection.props';
import CollectionItemActions from '@ui/collection/CollectionItemActions';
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
  getAccountConnectionStatus,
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
 * One connected account as a page inside the Settings modal, opened from
 * its row. The header holds the account, its status and its actions: Reconnect
 * is a visible button only when the account needs it, otherwise it sits in the
 * menu with Disconnect. Disconnect asks once, under the header, never in a
 * dialog over the modal.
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
  const status = getAccountConnectionStatus(connection);
  const needsReconnect = status === 'needsReconnect';
  // Also true once the login has lapsed: it still has no Page to post to.
  const isAdsOnly = isAdsOnlyConnection({
    externalId: connection.externalId,
    externalName: connection.name,
    platform: connection.platform,
  });
  // The open confirmation owns the next step, so the header actions wait.
  const isReconnectBlocked = isReconnectDisabled || isConfirmingDisconnect;
  const overflow: CollectionOverflowAction[] = [
    ...(needsReconnect
      ? []
      : [
          {
            icon: <RefreshCw aria-hidden="true" className="size-4" />,
            id: 'reconnect',
            isDisabled: isReconnectBlocked,
            label: translate('reconnect'),
            onSelect: () => sectionProps.onReconnect(connection),
          },
        ]),
    ...(onRequestDisconnect
      ? [
          {
            icon: <Unlink aria-hidden="true" className="size-4" />,
            id: 'disconnect',
            isDestructive: true,
            isDisabled: isConfirmingDisconnect,
            label: translate('disconnect'),
            onSelect: onRequestDisconnect,
          },
        ]
      : []),
  ];

  return (
    <div className="flex flex-col gap-6" data-testid="account-settings-page">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <AccountCell connection={connection} />
        <div className="flex flex-wrap items-center gap-2">
          <AccountStatusBadge connection={connection} health={health} />
          <CollectionItemActions
            overflow={overflow}
            primary={
              needsReconnect ? (
                <Button
                  icon={<RefreshCw aria-hidden="true" className="size-3.5" />}
                  isDisabled={isReconnectBlocked}
                  label={translate('reconnect')}
                  onClick={() => sectionProps.onReconnect(connection)}
                  size={ButtonSize.SM}
                />
              ) : undefined
            }
          />
        </div>
      </div>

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
      ) : null}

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

      {isAdsOnly ? (
        <p className="text-sm text-muted-foreground">
          {translate('adsOnlyDescription')}
        </p>
      ) : (
        <AccountSettingsSections
          key={connection.credentialId}
          connection={connection}
          health={health}
          {...sectionProps}
        />
      )}
    </div>
  );
}
