import type { IIngredient } from '@genfeedai/contracts/interfaces';

export interface ChannelVideoChannel {
  credentialId: string;
  platform: string;
  /** The account's name, shown when two accounts share a platform. */
  name?: string;
}

export interface ChannelVideoAlertsProps {
  channels: readonly ChannelVideoChannel[];
  media: readonly IIngredient[];
  /** Shows what a post uses, without the actions that change it. */
  isReadOnly?: boolean;
}

export interface ChannelVideoAlertProps {
  assetId: string;
  channelLabel: string;
  credentialId: string;
  isReadOnly?: boolean;
  /** Names the video when the post carries more than one. */
  videoLabel?: string;
}

export interface ChannelVideoSettingToggleProps {
  credentialId: string;
}
