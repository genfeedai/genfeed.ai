'use client';

import { formatPlatformLabel, IngredientCategory } from '@genfeedai/contracts';
import type { ChannelVideoAlertsProps } from '@genfeedai/props/publisher/channel-video.props';
import ChannelVideoAlert from './ChannelVideoAlert';

/** One alert per selected channel and attached video that channel refuses. */
export default function ChannelVideoAlerts({
  channels,
  isReadOnly,
  media,
}: ChannelVideoAlertsProps) {
  const videos = media.filter(
    (item) => item.category === IngredientCategory.VIDEO,
  );

  return channels
    .filter((channel) => channel.credentialId)
    .flatMap(({ credentialId, name, platform }) => {
      const platformLabel = formatPlatformLabel(platform) ?? platform;
      const isShared =
        channels.filter((other) => other.platform === platform).length > 1;
      return videos.map((video, index) => (
        <ChannelVideoAlert
          assetId={video.id}
          channelLabel={
            isShared && name ? `${platformLabel} (${name})` : platformLabel
          }
          credentialId={credentialId}
          isReadOnly={isReadOnly}
          key={`${credentialId}:${video.id}`}
          videoLabel={
            videos.length > 1
              ? video.metadataLabel || `#${index + 1}`
              : undefined
          }
        />
      ));
    });
}
