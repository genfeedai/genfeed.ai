'use client';

import { PostCategory } from '@genfeedai/contracts';
import type { IPostPlatformConfig } from '@genfeedai/contracts/interfaces';
import { OptionTile, OptionTileGroup } from '@ui/primitives/option-tile';
import { useTranslations } from 'next-intl';
import ModalPostPlatformInstagramMusic from './ModalPostPlatformInstagramMusic';
import ModalPostPlatformInstagramTrial from './ModalPostPlatformInstagramTrial';

type Props = {
  config: IPostPlatformConfig;
  isEnabled: boolean;
  isLoading: boolean;
  updatePlatformConfig: (
    credentialId: string,
    updates: Partial<IPostPlatformConfig>,
  ) => void;
};

const POST_TYPE_OPTIONS = [
  { labelKey: 'image', value: 'image' },
  { labelKey: 'reelOnly', value: 'video-only' },
  { labelKey: 'reelFeed', value: 'video-feed' },
  { labelKey: 'story', value: 'story' },
] as const;

export default function ModalPostPlatformInstagram({
  config,
  isEnabled,
  isLoading,
  updatePlatformConfig,
}: Props) {
  const translate = useTranslations('ui.instagramPostType');
  const radioValue = config.isStory
    ? 'story'
    : config.category === PostCategory.IMAGE
      ? 'image'
      : config.isShareToFeedSelected
        ? 'video-feed'
        : 'video-only';

  function handleChange(value: string) {
    if (!isEnabled) {
      return;
    }

    // A Story keeps the media's own category: it is one image or one video.
    if (value === 'story') {
      updatePlatformConfig(config.credentialId, {
        isShareToFeedSelected: false,
        isStory: true,
        reelAudio: undefined,
        trialReel: undefined,
      });
      return;
    }

    if (value === 'image') {
      updatePlatformConfig(config.credentialId, {
        category: PostCategory.IMAGE,
        isShareToFeedSelected: false,
        isStory: false,
        reelAudio: undefined,
        trialReel: undefined,
      });
      return;
    }

    // Music and a Trial Reel need the reel-only placement, so a Reel that
    // also goes to the feed keeps neither.
    updatePlatformConfig(config.credentialId, {
      category: PostCategory.VIDEO,
      isShareToFeedSelected: value === 'video-feed',
      isStory: false,
      ...(value === 'video-feed'
        ? { reelAudio: undefined, trialReel: undefined }
        : {}),
    });
  }

  return (
    <div className="space-y-3">
      <p className="text-sm font-medium">{translate('heading')}</p>

      <OptionTileGroup
        ariaLabel={translate('heading')}
        columns={2}
        isDisabled={!isEnabled || isLoading}
        onValueChange={handleChange}
        value={radioValue}
      >
        {POST_TYPE_OPTIONS.map((option) => (
          <OptionTile
            key={option.value}
            size="sm"
            title={translate(option.labelKey)}
            value={option.value}
          />
        ))}
      </OptionTileGroup>

      {radioValue === 'video-only' && (
        <>
          <ModalPostPlatformInstagramTrial
            config={config}
            isEnabled={isEnabled}
            isLoading={isLoading}
            updatePlatformConfig={updatePlatformConfig}
          />
          <ModalPostPlatformInstagramMusic
            config={config}
            isEnabled={isEnabled}
            isLoading={isLoading}
            updatePlatformConfig={updatePlatformConfig}
          />
        </>
      )}
    </div>
  );
}
