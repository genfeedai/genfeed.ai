import { Image } from 'expo-image';
import { useRouter } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import type { ReactNode } from 'react';
import {
  Pressable,
  RefreshControl,
  ScrollView,
  Text,
  View,
} from 'react-native';
import { InlineNotice } from '@/components/InlineNotice';
import { ErrorScreen, LoadingScreen } from '@/components/ScreenStates';
import { createWorkflowScreenStyles } from '@/components/workflow-screen.styles';
import { useMobileTheme } from '@/contexts/theme-context';
import { useAsyncAction, useAsyncList } from '@/hooks/use-async-data';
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

function ThreadPicture({ uri }: { uri?: string | null }) {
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
      <SymbolView name="bubble.left" size={17} tintColor={colors.textMuted} />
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

export default function Threads() {
  const styles = useThemedStyles(createWorkflowScreenStyles);
  const { colors } = useMobileTheme();
  const router = useRouter();
  const { data, error, isLoading, isRefreshing, refresh } = useAsyncList(
    fetchThreads,
    'threads',
  );
  const assistant = useAsyncAction<string>();

  // A new `fresh` value makes the Agent tab load the thread again.
  function open(thread: string, title: string) {
    router.dismissTo({
      pathname: '/agent',
      params: { fresh: String(Date.now()), thread, title },
    });
  }

  async function openAssistant() {
    const id = await assistant.execute(
      fetchAssistantThreadId,
      'The Assistant could not be opened.',
    );
    if (id) open(id, 'Assistant');
  }

  if (isLoading) {
    return <LoadingScreen message="Loading threads..." />;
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
      contentContainerStyle={[styles.contentContainer, { gap: 10 }]}
      refreshControl={
        <RefreshControl onRefresh={refresh} refreshing={isRefreshing} />
      }
      style={styles.container}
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
        picture={
          <View
            style={{
              alignItems: 'center',
              backgroundColor: colors.textPrimary,
              borderRadius: 19,
              height: 38,
              justifyContent: 'center',
              width: 38,
            }}
          >
            <Text
              style={{
                color: colors.bgPrimary,
                fontSize: 17,
                fontWeight: '700',
              }}
            >
              G
            </Text>
          </View>
        }
        status={
          waiting === 0
            ? 'Runs your threads'
            : waiting === 1
              ? '1 thread needs you'
              : `${waiting} threads need you`
        }
      />
      <ThreadRow
        name="New thread"
        onPress={() => open('', '')}
        picture={
          <View style={{ alignItems: 'center', width: 38 }}>
            <SymbolView name="plus" size={20} tintColor={colors.textPrimary} />
          </View>
        }
      />
      <Text
        accessibilityRole="header"
        style={[styles.sectionTitle, { marginTop: 14 }]}
      >
        Threads
      </Text>
      {data.length === 0 ? (
        <Text style={styles.meta}>Your threads show up here.</Text>
      ) : null}
      {data.map((thread) => {
        const name = thread.title || 'Untitled thread';
        return (
          <ThreadRow
            key={thread.id}
            name={name}
            onPress={() => open(thread.id, name)}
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
      {data.length >= THREADS_PAGE_SIZE ? (
        <Text style={styles.meta}>
          Showing the latest {THREADS_PAGE_SIZE} threads.
        </Text>
      ) : null}
    </ScrollView>
  );
}
