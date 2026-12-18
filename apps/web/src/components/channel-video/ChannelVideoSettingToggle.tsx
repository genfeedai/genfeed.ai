'use client';

import type { ChannelVideoSettingToggleProps } from '@genfeedai/props/publisher/channel-video.props';
import { Switch } from '@ui/primitives/switch';
import { useTranslations } from 'next-intl';
import {
  useChannelVideoActions,
  useChannelVideoSetting,
} from './use-channel-video';

/** The account's stored "always convert" value; the composer alert writes the same one. */
export default function ChannelVideoSettingToggle({
  credentialId,
}: ChannelVideoSettingToggleProps) {
  const translate = useTranslations('ui.channelVideo');
  const { data } = useChannelVideoSetting(credentialId);
  const { isSavingSetting, saveSetting } = useChannelVideoActions(credentialId);

  if (!data?.isAvailable) return null;

  return (
    <Switch
      description={translate('settingDescription')}
      isChecked={data.isAutoConvertEnabled}
      isDisabled={isSavingSetting}
      label={translate('settingLabel')}
      onCheckedChange={(isChecked) => void saveSetting(isChecked)}
    />
  );
}
