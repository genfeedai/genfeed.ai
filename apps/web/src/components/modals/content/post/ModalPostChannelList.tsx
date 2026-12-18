'use client';

import {
  ButtonSize,
  ButtonVariant,
  formatPlatformLabel,
} from '@genfeedai/contracts';
import type {
  ICredential,
  IPostPlatformConfig,
} from '@genfeedai/contracts/interfaces';
import {
  formatAccountHandle,
  toConnectedAccount,
} from '@genfeedai/helpers/publisher/connected-account.helper';
import type { ModalPostChannelListProps } from '@genfeedai/props/modals/modal.props';
import ConnectedAccountAvatar from '@ui/display/connected-account/ConnectedAccountAvatar';
import { Button } from '@ui/primitives/button';
import { Switch } from '@ui/primitives/switch';
import { useTranslations } from 'next-intl';
import {
  getUnmetPostMediaRequirements,
  type PostMediaRequirement,
} from './post-media.helper';

function getChannelName(
  config: IPostPlatformConfig,
  credential: ICredential | undefined,
): string {
  return (
    credential?.externalName?.trim() ||
    credential?.label?.trim() ||
    formatAccountHandle(config.handle) ||
    formatPlatformLabel(config.platform) ||
    config.platform
  );
}

/** What the attached media still lacks for this channel, or null when it fits. */
function getChannelMediaGap(
  config: IPostPlatformConfig,
  media: ModalPostChannelListProps['media'],
): Exclude<PostMediaRequirement, 'none'> | null {
  return (
    getUnmetPostMediaRequirements([config.platform], media)[0]?.requirement ??
    null
  );
}

/** A connected channel whose connection is valid and that can take the post. */
export function isChannelSelectable(
  config: IPostPlatformConfig,
  media: ModalPostChannelListProps['media'],
): boolean {
  return (
    Boolean(config.credentialId) &&
    config.isCredentialValid !== false &&
    getChannelMediaGap(config, media) === null
  );
}

export default function ModalPostChannelList({
  platformConfigs,
  credentials,
  media,
  expandedCredentialId,
  isLoading,
  onToggle,
  onToggleAll,
  onToggleExpanded,
  onConnect,
  isConnecting,
  renderEditor,
}: ModalPostChannelListProps) {
  const translate = useTranslations('ui.postBatch.channels');
  const connectedConfigs = platformConfigs.filter((config) =>
    Boolean(config.credentialId),
  );
  if (connectedConfigs.length === 0) {
    return null;
  }
  const selectableCount = connectedConfigs.filter((config) =>
    isChannelSelectable(config, media),
  ).length;
  const activeCount = connectedConfigs.filter(
    (config) => isChannelSelectable(config, media) && config.enabled,
  ).length;
  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center justify-between gap-3 text-sm">
        <p>
          {translate('activeCount', {
            active: activeCount,
            total: selectableCount,
          })}
        </p>
        <div className="flex items-center gap-1">
          <span className="pr-1 text-foreground/60">
            {translate('toggleAll')}
          </span>
          <Button
            type="button"
            ariaLabel={translate('turnAllOff')}
            isDisabled={isLoading || activeCount === 0}
            label={translate('turnAllOffShort')}
            onClick={() => onToggleAll(false)}
            size={ButtonSize.XS}
            variant={ButtonVariant.GHOST}
          />
          <Button
            type="button"
            ariaLabel={translate('turnAllOn')}
            isDisabled={isLoading || activeCount === selectableCount}
            label={translate('turnAllOnShort')}
            onClick={() => onToggleAll(true)}
            size={ButtonSize.XS}
            variant={ButtonVariant.GHOST}
          />
        </div>
      </div>

      <ul
        aria-label={translate('listLabel')}
        className="divide-y divide-border"
      >
        {connectedConfigs.map((config) => {
          const credential = credentials.find(
            (item) => item.id === config.credentialId,
          );
          const name = getChannelName(config, credential);
          const hasCredential = Boolean(config.credentialId);
          const isCredentialValid = config.isCredentialValid !== false;
          const mediaGap = getChannelMediaGap(config, media);
          const isConnected = hasCredential && isCredentialValid;
          const isBlocked = isConnected && mediaGap !== null;
          const canToggle = isConnected && !isBlocked;
          const isOn = canToggle && config.enabled;
          const account = credential
            ? toConnectedAccount(credential)
            : { name, platform: config.platform, handle: config.handle };
          const handle = formatAccountHandle(account.handle);
          return (
            <li className="py-2" key={config.credentialId || config.platform}>
              <div className="flex items-center gap-2">
                <ConnectedAccountAvatar account={account} size="sm" />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium">{name}</p>
                  {handle && name !== handle ? (
                    <p className="truncate text-xs text-muted-foreground">
                      {handle}
                    </p>
                  ) : null}
                  {isBlocked && (
                    <p className="text-xs text-muted-foreground">
                      {translate(
                        mediaGap === 'video' ? 'needsVideo' : 'needsMedia',
                      )}
                    </p>
                  )}
                </div>
                {isConnected ? (
                  <>
                    {isOn && (
                      <Button
                        type="button"
                        ariaLabel={translate('editNamed', { name })}
                        isDisabled={isLoading}
                        label={translate('edit')}
                        onClick={() => onToggleExpanded(config.credentialId)}
                        size={ButtonSize.XS}
                        variant={ButtonVariant.GHOST}
                      />
                    )}
                    <Switch
                      aria-label={translate('publishTo', { name })}
                      isChecked={isOn}
                      isDisabled={isLoading || !canToggle}
                      onCheckedChange={() => onToggle(config.credentialId)}
                      size="sm"
                    />
                  </>
                ) : (
                  <Button
                    type="button"
                    ariaLabel={translate(
                      hasCredential ? 'reconnectNamed' : 'connectNamed',
                      { name },
                    )}
                    label={translate(hasCredential ? 'reconnect' : 'connect')}
                    isDisabled={isLoading || isConnecting}
                    onClick={() => onConnect(config)}
                    size={ButtonSize.XS}
                    variant={ButtonVariant.SECONDARY}
                  />
                )}
              </div>
              {isOn && config.credentialId === expandedCredentialId
                ? renderEditor(config)
                : null}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
