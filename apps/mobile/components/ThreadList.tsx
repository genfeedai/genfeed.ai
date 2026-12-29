import { Image } from 'expo-image';
import { type SFSymbol, SymbolView } from 'expo-symbols';
import type { ReactNode } from 'react';
import {
  ActivityIndicator,
  Pressable,
  RefreshControl,
  ScrollView,
  Text,
  View,
} from 'react-native';
import { InlineNotice } from '@/components/InlineNotice';
import {
  AGENT_SUGGESTIONS,
  PromptSuggestions,
} from '@/components/PromptSuggestions';
import { ErrorScreen } from '@/components/ScreenStates';
import { createWorkflowScreenStyles } from '@/components/workflow-screen.styles';
import { useMobileTheme } from '@/contexts/theme-context';
import { useAsyncAction, useAsyncList } from '@/hooks/use-async-data';
import { useRefreshOnFocus } from '@/hooks/use-refresh-on-focus';
import { useThemedStyles } from '@/hooks/use-themed-styles';
import {
  type AgentThread,
  fetchAssistantThreadId,
  fetchThreads,
  THREADS_PAGE_SIZE,
  threadIsWorking,
  threadNeedsInput,
} from '@/services/api/threads';
import { formatRelativeDate } from '@/utils/format-date';
import { recoverableErrorCopy } from '@/utils/request-error';

function threadStatus(thread: AgentThread): string | null {
  if (threadNeedsInput(thread)) return 'Needs you';
  if (threadIsWorking(thread)) return 'Working';
  if (thread.lastAssistantPreview) return thread.lastAssistantPreview;
  return thread.lastActivityAt
    ? formatRelativeDate(thread.lastActivityAt)
    : null;
}

function ThreadRow({
  isDisabled,
  name,
  onPress,
  picture,
  status,
}: {
  isDisabled?: boolean;
  name: string;
  onPress: () => void;
  picture: ReactNode;
  status?: string | null;
}) {
  const styles = useThemedStyles(createWorkflowScreenStyles);

  return (
    <Pressable
      accessibilityLabel={status ? `${name}, ${status}` : name}
      accessibilityRole="button"
      disabled={isDisabled}
      onPress={onPress}
      style={({ pressed }) => ({
        alignItems: 'center',
        flexDirection: 'row',
        gap: 12,
        minHeight: 52,
        opacity: pressed || isDisabled ? 0.6 : 1,
      })}
    >
      {picture}
      <View style={{ flex: 1 }}>
        <Text numberOfLines={1} style={styles.title}>
          {name}
        </Text>
        {status ? (
          <Text numberOfLines={1} style={styles.meta}>
            {status}
          </Text>
        ) : null}
      </View>
    </Pressable>
  );
}

function ThreadPicture({
  icon = 'bubble.left',
  uri,
}: {
  icon?: SFSymbol;
  uri?: string | null;
}) {
  const { colors } = useMobileTheme();

  return (
    <View
      style={{
        alignItems: 'center',
        backgroundColor: colors.bgTertiary,
        borderRadius: 9,
        height: 38,
        justifyContent: 'center',
        overflow: 'hidden',
        width: 38,
      }}
    >
      <SymbolView name={icon} size={17} tintColor={colors.textMuted} />
      {uri ? (
        <Image
          source={{ uri }}
          cachePolicy="memory-disk"
          contentFit="cover"
          style={{ position: 'absolute', width: '100%', height: '100%' }}
        />
      ) : null}
    </View>
  );
}

/** Today's threads first. A thread without a date counts as earlier. */
function groupByDay(threads: AgentThread[], now = new Date()) {
  const today = now.toDateString();
  const isToday = ({ lastActivityAt }: AgentThread) =>
    Boolean(lastActivityAt) &&
    new Date(lastActivityAt as string).toDateString() === today;

  return [
    { label: 'Today', threads: threads.filter(isToday) },
    { label: 'Earlier', threads: threads.filter((t) => !isToday(t)) },
  ].filter((group) => group.threads.length > 0);
}

/** Home of the Agent: the brand's threads, or ideas when there are none yet. */
export function ThreadList({
  onOpen,
  onPick,
}: {
  onOpen: (thread: string, title: string) => void;
  onPick: (prompt: string) => void;
}) {
  const styles = useThemedStyles(createWorkflowScreenStyles);
  const { colors } = useMobileTheme();
  const { data, error, isLoading, isRefreshing, refetch, refresh } =
    useAsyncList(fetchThreads, 'threads');
  const assistant = useAsyncAction<string>();
  useRefreshOnFocus(() => void refetch(true));

  async function openAssistant() {
    const id = await assistant.execute(
      fetchAssistantThreadId,
      'The Assistant could not be opened.',
    );
    if (id) onOpen(id, 'Assistant');
  }

  if (isLoading) {
    return (
      <View style={{ flex: 1, justifyContent: 'center' }}>
        <ActivityIndicator color={colors.textMuted} />
      </View>
    );
  }

  if (error && data.length === 0) {
    const copy = recoverableErrorCopy(error);
    return (
      <ErrorScreen
        message={copy.message}
        onRetry={refresh}
        subMessage={copy.subMessage}
      />
    );
  }

  const waiting = data.filter(threadNeedsInput).length;

  return (
    <ScrollView
      contentContainerStyle={{
        flexGrow: 1,
        gap: 10,
        paddingBottom: 16,
        paddingHorizontal: 18,
      }}
      keyboardShouldPersistTaps="handled"
      refreshControl={
        <RefreshControl onRefresh={refresh} refreshing={isRefreshing} />
      }
      style={{ marginHorizontal: -18 }}
    >
      {error || assistant.error ? (
        <InlineNotice
          message={(assistant.error ?? error)?.message ?? ''}
          tone="error"
        />
      ) : null}
      <ThreadRow
        isDisabled={assistant.isSubmitting}
        name="Assistant"
        onPress={() => void openAssistant()}
        picture={<ThreadPicture icon="sparkles" />}
        status={
          waiting === 0
            ? 'Runs your threads'
            : waiting === 1
              ? '1 thread needs you'
              : `${waiting} threads need you`
        }
      />
      {data.length === 0 ? (
        <PromptSuggestions onPick={onPick} suggestions={AGENT_SUGGESTIONS} />
      ) : null}
      {groupByDay(data).map((group) => (
        <View key={group.label} style={{ gap: 10 }}>
          <Text
            accessibilityRole="header"
            style={[styles.meta, { marginTop: 12 }]}
          >
            {group.label}
          </Text>
          {group.threads.map((thread) => {
            const name = thread.title || 'Untitled thread';
            return (
              <ThreadRow
                key={thread.id}
                name={name}
                onPress={() => onOpen(thread.id, name)}
                picture={
                  <ThreadPicture
                    uri={
                      thread.lastGeneratedAssetThumbnailUrl ??
                      thread.lastGeneratedAssetUrl
                    }
                  />
                }
                status={threadStatus(thread)}
              />
            );
          })}
        </View>
      ))}
      {data.length >= THREADS_PAGE_SIZE ? (
        <Text style={styles.meta}>
          Showing the latest {THREADS_PAGE_SIZE} threads.
        </Text>
      ) : null}
    </ScrollView>
  );
}
