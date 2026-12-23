import {
  formatActivityMessage,
  getActivityMessageDescriptor,
} from '@genfeedai/contracts';
import type {
  INotificationInboxItem,
  NotificationTopic,
} from '@genfeedai/contracts/interfaces';
import { useRouter } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import {
  AppState,
  Linking,
  Pressable,
  RefreshControl,
  ScrollView,
  Switch,
  Text,
  View,
} from 'react-native';
import { ActionButton } from '@/components/ActionButton';
import { InlineNotice } from '@/components/InlineNotice';
import { createWorkflowScreenStyles } from '@/components/workflow-screen.styles';
import { useMobileAuth } from '@/contexts/auth-context';
import { useMobileTheme } from '@/contexts/theme-context';
import { getNotificationRoute } from '@/hooks/get-notification-route';
import { useAsyncAction, useAsyncList } from '@/hooks/use-async-data';
import { useThemedStyles } from '@/hooks/use-themed-styles';
import {
  notificationInboxService,
  type PushCategory,
} from '@/services/api/notification-inbox.service';
import {
  notificationsService,
  type PushPermission,
} from '@/services/notifications.service';
import { formatDay, formatTime } from '@/utils/format-date';

function notificationTitle(item: INotificationInboxItem): string {
  return item.activity
    ? formatActivityMessage(
        getActivityMessageDescriptor(item.activity.key, item.activity.value),
      )
    : (item.failure?.title ?? item.sourceLabel ?? 'New update');
}

function PermissionSection() {
  const styles = useThemedStyles(createWorkflowScreenStyles);
  const { getToken } = useMobileAuth();
  const [permission, setPermission] = useState<PushPermission | null>(null);

  // use-effect-audit: ignore re-reads the permission when the user returns from the phone's settings
  useEffect(() => {
    const read = () =>
      void notificationsService
        .getPermission()
        .then(setPermission)
        .catch(() => setPermission('blocked'));
    read();
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') read();
    });
    return () => subscription.remove();
  }, []);

  const turnOn = async () => {
    const next = await notificationsService.requestPermission();
    setPermission(next);
    const token = next === 'granted' ? await getToken() : null;
    if (token) await notificationsService.registerDevice(token);
  };

  if (!permission) return null;
  if (permission === 'granted') {
    return (
      <Text style={styles.meta}>Notifications are on for this phone.</Text>
    );
  }

  return (
    <View style={styles.card}>
      <Text style={styles.title}>Notifications are off</Text>
      <Text style={styles.body}>
        {permission === 'askable'
          ? 'Turn them on to hear about drafts and posts when the app is closed.'
          : "Allow them for Genfeed in your phone's settings."}
      </Text>
      <ActionButton
        label={
          permission === 'askable' ? 'Turn on notifications' : 'Open settings'
        }
        onPress={() =>
          void (permission === 'askable' ? turnOn() : Linking.openSettings())
        }
      />
    </View>
  );
}

const fetchCategories = (token: string) =>
  notificationInboxService.findPushCategories(token);

function CategorySection() {
  const { colors } = useMobileTheme();
  const styles = useThemedStyles(createWorkflowScreenStyles);
  const categories = useAsyncList<PushCategory>(
    fetchCategories,
    'notification settings',
  );
  const { error, execute } = useAsyncAction();
  const [changes, setChanges] = useState<
    Partial<Record<NotificationTopic, boolean>>
  >({});

  const change = async (topic: NotificationTopic, isEnabled: boolean) => {
    setChanges((current) => ({ ...current, [topic]: isEnabled }));
    const isSaved = await execute(async (token) => {
      await notificationInboxService.setPushCategory(token, topic, isEnabled);
      return true;
    }, 'The setting could not be saved.');
    if (!isSaved) {
      setChanges((current) => ({ ...current, [topic]: !isEnabled }));
    }
  };

  const problem = error ?? categories.error;

  return (
    <View style={styles.section}>
      <Text style={styles.sectionTitle}>Tell me about</Text>
      {problem ? <InlineNotice message={problem.message} tone="error" /> : null}
      {categories.error ? (
        <ActionButton
          label="Retry"
          onPress={() => void categories.refetch()}
          variant="secondary"
        />
      ) : null}
      {categories.data.map(({ description, isEnabled, label, topic }) => (
        <View
          key={topic}
          style={{ alignItems: 'center', flexDirection: 'row', gap: 16 }}
        >
          <View style={{ flex: 1, gap: 2 }}>
            <Text style={styles.title}>{label}</Text>
            <Text style={styles.meta}>{description}</Text>
          </View>
          <Switch
            accessibilityLabel={label}
            onValueChange={(value) => void change(topic, value)}
            trackColor={{ false: colors.bgBorder, true: colors.primary }}
            value={changes[topic] ?? isEnabled}
          />
        </View>
      ))}
    </View>
  );
}

const fetchLatest = (token: string) =>
  notificationInboxService.findLatest(token);

function RecentSection({
  inbox,
}: {
  inbox: ReturnType<typeof useAsyncList<INotificationInboxItem>>;
}) {
  const router = useRouter();
  const { colors } = useMobileTheme();
  const styles = useThemedStyles(createWorkflowScreenStyles);
  const { error, execute, isSubmitting } = useAsyncAction();
  const { data: items, isLoading, refresh } = inbox;

  const markRead = useCallback(
    async (action: (token: string) => Promise<number>) => {
      const unread = await execute(
        action,
        'The notification could not be marked as read.',
      );
      if (unread === null) return;
      await notificationsService.setBadgeCount(unread);
      await refresh();
    },
    [execute, refresh],
  );

  const open = (item: INotificationInboxItem) => {
    if (!item.readAt) {
      void markRead((token) =>
        notificationInboxService.markRead(token, item.id),
      );
    }
    const route = getNotificationRoute(item.topic);
    if (!route) return;
    if ('url' in route) void Linking.openURL(route.url);
    else router.push(route.path);
  };

  const problem = error ?? inbox.error;

  return (
    <View style={styles.section}>
      <Text style={styles.sectionTitle}>Recent</Text>
      {problem ? <InlineNotice message={problem.message} tone="error" /> : null}
      {items.some((item) => !item.readAt) ? (
        <ActionButton
          isLoading={isSubmitting}
          label="Mark all as read"
          onPress={() =>
            void markRead((token) =>
              notificationInboxService.markAllRead(token),
            )
          }
          variant="secondary"
        />
      ) : null}
      {!isLoading && !problem && items.length === 0 ? (
        <Text style={styles.meta}>Nothing yet.</Text>
      ) : null}
      {items.map((item) => (
        <Pressable
          accessibilityLabel={`${item.readAt ? '' : 'Unread: '}${notificationTitle(item)}`}
          accessibilityRole="button"
          key={item.id}
          onPress={() => open(item)}
          style={styles.card}
        >
          <View style={{ alignItems: 'center', flexDirection: 'row', gap: 8 }}>
            {item.readAt ? null : (
              <View
                style={{
                  backgroundColor: colors.primary,
                  borderRadius: 4,
                  height: 8,
                  width: 8,
                }}
              />
            )}
            <Text style={[styles.title, { flex: 1 }]}>
              {notificationTitle(item)}
            </Text>
          </View>
          {item.activity?.value ? (
            <Text numberOfLines={3} style={styles.body}>
              {item.activity.value}
            </Text>
          ) : null}
          <Text style={styles.meta}>
            {formatDay(item.occurredAt)}, {formatTime(item.occurredAt)}
          </Text>
        </Pressable>
      ))}
    </View>
  );
}

export default function Notifications() {
  const styles = useThemedStyles(createWorkflowScreenStyles);
  const inbox = useAsyncList<INotificationInboxItem>(
    fetchLatest,
    'notifications',
  );

  return (
    <ScrollView
      contentContainerStyle={styles.contentContainer}
      refreshControl={
        <RefreshControl
          onRefresh={() => void inbox.refresh()}
          refreshing={inbox.isRefreshing}
        />
      }
      style={styles.container}
    >
      <PermissionSection />
      <CategorySection />
      <RecentSection inbox={inbox} />
    </ScrollView>
  );
}
