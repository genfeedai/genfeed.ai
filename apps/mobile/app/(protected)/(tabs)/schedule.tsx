import { TargetExecutionState } from '@genfeedai/contracts';
import { describeProviderDraft } from '@genfeedai/contracts/api-types/contracts/scheduler.contract';
import { postPlatformLabel } from '@genfeedai/helpers/content/public-post.helper';
import {
  stripHtmlToPlainText,
  stripHtmlToSingleLine,
} from '@genfeedai/helpers/security/strip-html.helper';
import { useRouter } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import { useState } from 'react';
import {
  Linking,
  Pressable,
  RefreshControl,
  ScrollView,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { InlineNotice } from '@/components/InlineNotice';
import { MonthGrid } from '@/components/MonthGrid';
import { ErrorScreen, LoadingScreen } from '@/components/ScreenStates';
import { createWorkflowScreenStyles } from '@/components/workflow-screen.styles';
import { useMobileTheme } from '@/contexts/theme-context';
import { useRefreshOnFocus } from '@/hooks/use-refresh-on-focus';
import {
  RECENT_DAYS,
  UPCOMING_DAYS,
  useMonth,
  useSchedule,
} from '@/hooks/use-schedule';
import { useThemedStyles } from '@/hooks/use-themed-styles';
import {
  SCHEDULE_PAGE_SIZE,
  type SchedulePost,
} from '@/services/api/posts.service';
import { formatDay, formatTime } from '@/utils/format-date';
import { recoverableErrorCopy } from '@/utils/request-error';

const STATE_LABELS: Record<TargetExecutionState, string> = {
  [TargetExecutionState.CANCELLED]: 'Cancelled',
  [TargetExecutionState.DRAFT]: 'Draft',
  [TargetExecutionState.FAILED]: 'Failed',
  [TargetExecutionState.PAUSED]: 'Paused',
  [TargetExecutionState.PUBLISHED]: 'Published',
  [TargetExecutionState.PUBLISHING]: 'Publishing',
  [TargetExecutionState.SCHEDULED]: 'Scheduled',
  [TargetExecutionState.SKIPPED]: 'Skipped',
};

interface DayGroup {
  day: string;
  posts: SchedulePost[];
}

function groupByDay(posts: SchedulePost[]): DayGroup[] {
  const groups: DayGroup[] = [];
  for (const post of posts) {
    const day = post.scheduledDate ? formatDay(post.scheduledDate) : 'No date';
    const last = groups.at(-1);
    if (last?.day === day) {
      last.posts.push(post);
    } else {
      groups.push({ day, posts: [post] });
    }
  }

  return groups;
}

function PostCard({ post }: { post: SchedulePost }) {
  const styles = useThemedStyles(createWorkflowScreenStyles);
  const state = post.targetExecutionState;
  const isFailed = state === TargetExecutionState.FAILED;
  const text = stripHtmlToPlainText(post.description ?? '');
  const url = post.url?.startsWith('https://') ? post.url : null;
  const heading = [
    post.scheduledDate ? formatTime(post.scheduledDate) : null,
    postPlatformLabel(post.platform) ?? post.platform,
    post.isProviderDraft
      ? describeProviderDraft(post.platform)
      : state
        ? STATE_LABELS[state]
        : null,
  ]
    .filter(Boolean)
    .join(', ');

  return (
    <View style={styles.card}>
      <Text style={isFailed ? styles.errorText : styles.meta}>{heading}</Text>
      {post.label ? (
        <Text style={styles.title}>{stripHtmlToSingleLine(post.label)}</Text>
      ) : null}
      {text ? (
        <Text numberOfLines={6} style={styles.body}>
          {text}
        </Text>
      ) : null}
      {isFailed ? (
        <Text style={styles.errorText}>
          {post.targetError?.message || 'This post was not published.'}
        </Text>
      ) : null}
      {url ? (
        <Pressable
          accessibilityRole="link"
          onPress={() => void Linking.openURL(url)}
        >
          <Text style={styles.link}>
            {post.isProviderDraft ? 'Open draft' : 'View post'}
          </Text>
        </Pressable>
      ) : null}
    </View>
  );
}

interface ScheduleSectionProps {
  emptyMessage: string;
  posts: SchedulePost[];
  title: string;
}

function ScheduleSection({ emptyMessage, posts, title }: ScheduleSectionProps) {
  const styles = useThemedStyles(createWorkflowScreenStyles);

  return (
    <View style={styles.section}>
      <Text accessibilityRole="header" style={styles.sectionTitle}>
        {title}
      </Text>
      {posts.length === 0 ? (
        <Text style={styles.meta}>{emptyMessage}</Text>
      ) : null}
      {groupByDay(posts).map((group) => (
        <View key={group.day} style={styles.section}>
          <Text style={styles.meta}>{group.day}</Text>
          {group.posts.map((post) => (
            <PostCard key={post.id} post={post} />
          ))}
        </View>
      ))}
      {posts.length >= SCHEDULE_PAGE_SIZE ? (
        <Text style={styles.meta}>Showing the first {SCHEDULE_PAGE_SIZE}.</Text>
      ) : null}
    </View>
  );
}

function Agenda({
  day,
  select,
  filtered,
  reset,
}: {
  day: Date;
  select: (date: Date) => void;
  filtered: boolean;
  reset: () => void;
}) {
  const styles = useThemedStyles(createWorkflowScreenStyles);
  const { error, isLoading, isRefreshing, recent, refresh, upcoming } =
    useSchedule();
  useRefreshOnFocus(refresh);

  if (isLoading) {
    return <LoadingScreen message="Loading schedule..." />;
  }

  if (error && upcoming.length === 0 && recent.length === 0) {
    const copy = recoverableErrorCopy(error);
    return (
      <ErrorScreen
        message={copy.message}
        onRetry={refresh}
        subMessage={copy.subMessage}
      />
    );
  }

  return (
    <ScrollView
      contentContainerStyle={styles.contentContainer}
      refreshControl={
        <RefreshControl onRefresh={refresh} refreshing={isRefreshing} />
      }
      style={styles.container}
    >
      {error ? (
        <InlineNotice
          message={`Part of your schedule could not be loaded. ${error.message}`}
          tone="error"
        />
      ) : null}
      <MonthGrid
        week
        day={day}
        select={select}
        posts={[...recent, ...upcoming]}
      />
      {filtered ? (
        <View style={styles.section}>
          <Pressable onPress={reset} accessibilityRole="button">
            <Text style={styles.link}>Show all upcoming posts</Text>
          </Pressable>
          <ScheduleSection
            title="Selected day"
            emptyMessage="No posts this day."
            posts={[...recent, ...upcoming].filter(
              (p) =>
                p.scheduledDate &&
                new Date(p.scheduledDate).toDateString() === day.toDateString(),
            )}
          />
        </View>
      ) : (
        <>
          <ScheduleSection
            emptyMessage={`Nothing is scheduled in the next ${UPCOMING_DAYS} days.`}
            posts={upcoming}
            title="Upcoming"
          />
          <ScheduleSection
            emptyMessage={`Nothing went out in the last ${RECENT_DAYS} days.`}
            posts={recent}
            title={`Last ${RECENT_DAYS} days`}
          />
        </>
      )}
    </ScrollView>
  );
}

function Month({ day, select }: { day: Date; select: (date: Date) => void }) {
  const styles = useThemedStyles(createWorkflowScreenStyles);
  const { data, error, isLoading, refresh, isRefreshing } = useMonth(
    day.getFullYear(),
    day.getMonth(),
  );
  useRefreshOnFocus(refresh);
  const posts = data.filter(
    (p) =>
      p.scheduledDate &&
      new Date(p.scheduledDate).toDateString() === day.toDateString(),
  );
  if (error) return <ErrorScreen message={error.message} onRetry={refresh} />;
  return (
    <ScrollView
      contentContainerStyle={styles.contentContainer}
      refreshControl={
        <RefreshControl refreshing={isRefreshing} onRefresh={refresh} />
      }
    >
      <MonthGrid day={day} select={select} posts={data} />
      {data.length >= SCHEDULE_PAGE_SIZE && (
        <Text style={styles.meta}>
          Only the first {SCHEDULE_PAGE_SIZE} posts are shown.
        </Text>
      )}
      <Text style={styles.sectionTitle}>{formatDay(day.toISOString())}</Text>
      {isLoading ? (
        <Text style={styles.meta}>Loading posts…</Text>
      ) : posts.length ? (
        posts.map((post) => <PostCard key={post.id} post={post} />)
      ) : (
        <Text style={styles.meta}>No posts this day.</Text>
      )}
    </ScrollView>
  );
}

export default function Schedule() {
  const styles = useThemedStyles(createWorkflowScreenStyles);
  const router = useRouter();
  const [day, select] = useState(new Date());
  const { colors } = useMobileTheme();
  const [filtered, filter] = useState(false);
  const [monthly, toggle] = useState(false);
  function reset() {
    select(new Date());
    filter(false);
    toggle(false);
  }
  const shift = (by: number) =>
    select(new Date(day.getFullYear(), day.getMonth() + by, 1));
  return (
    <SafeAreaView edges={['top']} style={styles.container}>
      <View
        style={{
          paddingHorizontal: 22,
          flexDirection: 'row',
          alignItems: 'center',
          gap: 12,
        }}
      >
        {monthly && (
          <Pressable
            accessibilityLabel="Previous month"
            onPress={() => shift(-1)}
            hitSlop={10}
          >
            <Text style={styles.title}>‹</Text>
          </Pressable>
        )}
        <Text
          accessibilityRole="header"
          style={[styles.sectionTitle, { flex: 1 }]}
        >
          {day.toLocaleDateString(undefined, {
            month: 'short',
            year: 'numeric',
          })}
        </Text>
        {monthly && (
          <Pressable
            accessibilityLabel="Next month"
            onPress={() => shift(1)}
            hitSlop={10}
          >
            <Text style={styles.title}>›</Text>
          </Pressable>
        )}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={monthly ? 'Show current week' : 'Show month'}
          hitSlop={8}
          style={{ padding: 8 }}
          onPress={() => (monthly ? reset() : toggle(true))}
        >
          <SymbolView
            name={monthly ? 'calendar.day.timeline.left' : 'calendar'}
            size={22}
            tintColor={colors.primary}
          />
        </Pressable>
        <Pressable
          accessibilityRole="button"
          onPress={() =>
            router.push({
              pathname: '/compose',
              params: { day: String(day.getTime()) },
            })
          }
        >
          <Text style={styles.link}>＋ New post</Text>
        </Pressable>
      </View>
      <Pressable
        accessibilityLabel="Review posts"
        accessibilityRole="button"
        onPress={() => router.push('/review')}
        style={{
          alignItems: 'center',
          flexDirection: 'row',
          gap: 10,
          paddingHorizontal: 22,
        }}
      >
        <SymbolView
          name="checkmark.circle"
          size={20}
          tintColor={colors.primary}
        />
        <Text style={[styles.link, { flex: 1 }]}>Review posts</Text>
        <SymbolView
          name="chevron.right"
          size={14}
          tintColor={colors.textMuted}
        />
      </Pressable>
      {monthly ? (
        <Month
          key={`${day.getFullYear()}-${day.getMonth()}`}
          day={day}
          select={select}
        />
      ) : (
        <Agenda
          day={day}
          filtered={filtered}
          reset={reset}
          select={(date) => {
            select(date);
            filter(true);
          }}
        />
      )}
    </SafeAreaView>
  );
}
