'use client';

import { CardPadding, Platform } from '@genfeedai/contracts';
import Card from '@ui/card/Card';
import { Input } from '@ui/primitives/input';
import { useTranslations } from 'next-intl';

import LivestreamAccountField from './LivestreamAccountField';

type LivestreamFormState = {
  contextTemplate: string;
  description: string;
  hostPromptTemplate: string;
  label: string;
  linkLabel: string;
  linkUrl: string;
  maxAutoPostsPerHour: number;
  minimumMessageGapSeconds: number;
  scheduledCadenceMinutes: number;
  transcriptEnabled: boolean;
  twitchChannelId: string;
  twitchCredentialId: string;
  twitchSenderId: string;
  youtubeChannelId: string;
  youtubeCredentialId: string;
  youtubeLiveChatId: string;
};

type Props = {
  allowManual?: boolean;
  form: LivestreamFormState;
  onFormChange: (patch: Partial<LivestreamFormState>) => void;
  youtubeLastPostedAt: string | undefined;
  twitchLastPostedAt: string | undefined;
};

export default function LivestreamPlatformTargets({
  form,
  allowManual,
  onFormChange,
  youtubeLastPostedAt,
  twitchLastPostedAt,
}: Props) {
  const translate = useTranslations('pages.livestreamBots.platformTargets');

  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <Card padding={CardPadding.XL}>
        <h2 className="text-lg font-semibold">{translate('youtubeLive')}</h2>
        <p className="mb-4 text-sm text-muted-foreground">
          {translate('youtubeSendNowOnly')}
        </p>
        <div className="grid gap-4">
          <Input
            label={translate('youtubeChannelId')}
            value={form.youtubeChannelId}
            onChange={(event) =>
              onFormChange({ youtubeChannelId: event.target.value })
            }
          />
          <LivestreamAccountField
            platform={Platform.YOUTUBE}
            allowManual={allowManual}
            value={form.youtubeCredentialId}
            onChange={(value) => onFormChange({ youtubeCredentialId: value })}
          />
          <Input
            label={translate('resolvedLiveChatId')}
            value={form.youtubeLiveChatId}
            onChange={(event) =>
              onFormChange({ youtubeLiveChatId: event.target.value })
            }
          />
          <p className="text-xs text-muted-foreground">
            {translate('lastYoutubeDelivery')}{' '}
            {youtubeLastPostedAt || translate('noneYet')}
          </p>
        </div>
      </Card>

      <Card padding={CardPadding.XL}>
        <h2 className="text-lg font-semibold">{translate('twitch')}</h2>
        <p className="mb-4 text-sm text-muted-foreground">
          {translate('secondaryDeliveryTargetForSimultaneous')}
        </p>
        <div className="grid gap-4">
          <Input
            label={translate('twitchBroadcasterId')}
            value={form.twitchChannelId}
            onChange={(event) =>
              onFormChange({ twitchChannelId: event.target.value })
            }
          />
          <LivestreamAccountField
            platform={Platform.TWITCH}
            allowManual={allowManual}
            value={form.twitchCredentialId}
            onChange={(value) => onFormChange({ twitchCredentialId: value })}
          />
          <Input
            label={translate('twitchSenderId')}
            value={form.twitchSenderId}
            onChange={(event) =>
              onFormChange({ twitchSenderId: event.target.value })
            }
          />
          <p className="text-xs text-muted-foreground">
            {translate('lastTwitchDelivery')}{' '}
            {twitchLastPostedAt || translate('noneYet')}
          </p>
        </div>
      </Card>
    </div>
  );
}
