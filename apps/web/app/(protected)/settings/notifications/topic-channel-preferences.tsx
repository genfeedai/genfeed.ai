'use client';

import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import {
  ANALYTICS_DAILY_BRIEF_NOTIFICATION_TOPIC,
  DISCOVERY_NEWS_NOTIFICATION_TOPIC,
  GROWTH_DESK_CHANNEL_PREFERENCES,
  type GrowthDeskNotificationTopic,
  type NotificationChannel,
  PUBLISHING_DRAFTS_READY_NOTIFICATION_TOPIC,
  USER_NOTIFICATION_CHANNELS,
} from '@genfeedai/contracts/interfaces';
import { useAuthedQuery } from '@hooks/auth/use-authed-query/use-authed-query';
import { useAuthedService } from '@hooks/auth/use-authed-service/use-authed-service';
import { logger } from '@services/core/logger.service';
import { UsersService } from '@services/organization/users.service';
import { useQueryClient } from '@tanstack/react-query';
import { Alert } from '@ui/primitives/alert';
import { Button } from '@ui/primitives/button';
import SettingsSection from '@ui/settings/SettingsSection';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import SettingSwitch from '@/components/ui/setting-switch';

type TopicChannelCellKey =
  `${GrowthDeskNotificationTopic}:${NotificationChannel}`;
type TopicChannelMatrix = Partial<Record<TopicChannelCellKey, boolean>>;

const TOPIC_CHANNELS_QUERY_KEY = [
  'users',
  'notification-preferences',
  'topics',
] as const;

const TOPIC_MESSAGE_KEYS: Readonly<
  Record<
    GrowthDeskNotificationTopic,
    'publishingDraftsReady' | 'discoveryNews' | 'analyticsDailyBrief'
  >
> = {
  [ANALYTICS_DAILY_BRIEF_NOTIFICATION_TOPIC]: 'analyticsDailyBrief',
  [DISCOVERY_NEWS_NOTIFICATION_TOPIC]: 'discoveryNews',
  [PUBLISHING_DRAFTS_READY_NOTIFICATION_TOPIC]: 'publishingDraftsReady',
};

function cellKey(
  topic: GrowthDeskNotificationTopic,
  channel: NotificationChannel,
): TopicChannelCellKey {
  return `${topic}:${channel}`;
}

export default function TopicChannelPreferences() {
  const translate = useTranslations('pages.notificationChannels');
  const queryClient = useQueryClient();
  const getService = useAuthedService((token: string) =>
    UsersService.getInstance(token),
  );
  const [savingCells, setSavingCells] = useState<
    readonly TopicChannelCellKey[]
  >([]);
  const [saveError, setSaveError] = useState<string | null>(null);

  const preferencesQuery = useAuthedQuery({
    queryFn: async (service, signal): Promise<TopicChannelMatrix> => {
      try {
        const rows =
          await service.findTopicChannelNotificationPreferences(signal);
        const matrix: TopicChannelMatrix = {};
        for (const row of rows) {
          if (row.topic in TOPIC_MESSAGE_KEYS) {
            matrix[
              cellKey(row.topic as GrowthDeskNotificationTopic, row.channel)
            ] = row.isEnabled;
          }
        }
        return matrix;
      } catch (cause) {
        if (!signal.aborted) {
          logger.error(
            'Failed to load per-topic notification channel preferences',
            cause,
          );
        }
        throw cause;
      }
    },
    queryKey: TOPIC_CHANNELS_QUERY_KEY,
    service: (token: string) => UsersService.getInstance(token),
  });

  const { isError, isPending, refetch } = preferencesQuery;
  const matrix = preferencesQuery.data ?? {};
  const error = saveError ?? (isError ? translate('loadError') : null);

  async function save(
    topic: GrowthDeskNotificationTopic,
    channel: NotificationChannel,
    isEnabled: boolean,
  ) {
    const key = cellKey(topic, channel);
    const previous = matrix[key];
    setSavingCells((current) => [...current, key]);
    setSaveError(null);
    queryClient.setQueriesData<TopicChannelMatrix>(
      { queryKey: TOPIC_CHANNELS_QUERY_KEY },
      (current) => ({ ...current, [key]: isEnabled }),
    );
    try {
      const service = await getService();
      const updated = await service.patchTopicChannelNotificationPreference(
        topic,
        channel,
        isEnabled,
      );
      queryClient.setQueriesData<TopicChannelMatrix>(
        { queryKey: TOPIC_CHANNELS_QUERY_KEY },
        (current) => ({ ...current, [key]: updated.isEnabled }),
      );
    } catch (cause) {
      logger.error('Failed to update notification channel preference', cause);
      queryClient.setQueriesData<TopicChannelMatrix>(
        { queryKey: TOPIC_CHANNELS_QUERY_KEY },
        (current) => ({ ...current, [key]: previous }),
      );
      setSaveError(translate('saveError'));
    } finally {
      setSavingCells((current) => current.filter((item) => item !== key));
    }
  }

  function retry() {
    setSaveError(null);
    void refetch();
  }

  return (
    <SettingsSection
      description={translate('description')}
      title={translate('title')}
    >
      <div className="flex flex-col gap-6" aria-busy={isPending}>
        {error ? (
          <Alert variant="warning">
            <div className="flex items-center justify-between gap-3">
              <span>{error}</span>
              <Button
                label={translate('retry')}
                onClick={retry}
                size={ButtonSize.SM}
                variant={ButtonVariant.SECONDARY}
              />
            </div>
          </Alert>
        ) : null}

        {GROWTH_DESK_CHANNEL_PREFERENCES.map(({ topic }) => {
          const messageKey = TOPIC_MESSAGE_KEYS[topic];
          const topicLabel = translate(`topics.${messageKey}.label`);
          const topicDescription = translate(
            `topics.${messageKey}.description`,
          );

          return (
            <div
              key={topic}
              className="flex flex-col gap-3 border-b border-border pb-5 last:border-b-0 last:pb-0"
            >
              <div className="flex flex-col gap-0.5">
                <h3 className="text-sm font-medium text-foreground">
                  {topicLabel}
                </h3>
                <p className="text-xs text-muted-foreground">
                  {topicDescription}
                </p>
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                {USER_NOTIFICATION_CHANNELS.map((channel) => {
                  const key = cellKey(topic, channel);
                  const channelLabel = translate(`channels.${channel}`);
                  const value = matrix[key];
                  return (
                    <SettingSwitch
                      key={key}
                      isChecked={value ?? false}
                      isDisabled={
                        savingCells.includes(key) || value === undefined
                      }
                      isLoading={isPending}
                      label={`${topicLabel} — ${channelLabel}`}
                      onCheckedChange={(checked) => {
                        void save(topic, channel, checked);
                      }}
                    />
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>
    </SettingsSection>
  );
}
