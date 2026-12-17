import { TargetExecutionState } from '@genfeedai/contracts';
import { postPlatformLabel } from '@genfeedai/helpers/content/public-post.helper';
import {
  stripHtmlToPlainText,
  stripHtmlToSingleLine,
} from '@genfeedai/helpers/security/strip-html.helper';
import {
  Linking,
  Pressable,
  RefreshControl,
  ScrollView,
  Text,
  View,
} from 'react-native';
import { InlineNotice } from '@/components/InlineNotice';
import { ErrorScreen, LoadingScreen } from '@/components/ScreenStates';
import { createWorkflowScreenStyles } from '@/components/workflow-screen.styles';
import { useRefreshOnFocus } from '@/hooks/use-refresh-on-focus';
import { RECENT_DAYS, UPCOMING_DAYS, useSchedule } from '@/hooks/use-schedule';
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
    state ? STATE_LABELS[state] : null,
  ]
    .filter(Boolean)
    .join(' · ');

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
          <Text style={styles.link}>View post</Text>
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
        <Text style={styles.meta}>
          Showing the first {SCHEDULE_PAGE_SIZE}. See the rest on the web.
        </Text>
      ) : null}
    </View>
  );
}

export default function Schedule() {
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
      <Text style={styles.meta}>Times are in your phone's time zone.</Text>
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
    </ScrollView>
  );
}
