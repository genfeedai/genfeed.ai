import {
  AgentThreadAccessLevel,
  AgentThreadOwnerFilter,
  AgentThreadStatus,
} from '@genfeedai/contracts';
import { SymbolView } from 'expo-symbols';
import {
  type ReactNode,
  useCallback,
  useState,
  useSyncExternalStore,
} from 'react';
import {
  ActivityIndicator,
  Alert,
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
import { ThreadListFilters } from '@/components/ThreadListFilters';
import { ThreadRow } from '@/components/ThreadRow';
import { createWorkflowScreenStyles } from '@/components/workflow-screen.styles';
import { useMobileTheme } from '@/contexts/theme-context';
import { useAsyncAction, useAsyncList } from '@/hooks/use-async-data';
import { useRefreshOnFocus } from '@/hooks/use-refresh-on-focus';
import { useThemedStyles } from '@/hooks/use-themed-styles';
import {
  type AgentThread,
  fetchAssistantThreadId,
  fetchThreads,
  setThreadResolved,
  THREADS_PAGE_SIZE,
  threadIsWorking,
  threadNeedsInput,
} from '@/services/api/threads';
import { threadListSettings } from '@/services/thread-list-settings';
import { formatRelativeDate } from '@/utils/format-date';
import { groupThreads, matchesSearch } from '@/utils/group-threads';
import { recoverableErrorCopy } from '@/utils/request-error';

/** A search reads every page, up to this many. */
const MAX_PAGES = 100;

function threadStatus(thread: AgentThread, isCompact: boolean): string | null {
  if (threadNeedsInput(thread)) return 'Needs you';
  if (threadIsWorking(thread)) return 'Working';
  if (thread.runStatus === 'failed') return 'Failed';
  if (thread.lastAssistantPreview && !isCompact)
    return thread.lastAssistantPreview;
  return thread.lastActivityAt
    ? formatRelativeDate(thread.lastActivityAt)
    : null;
}

/** Threads of one status. `isAll` reads every page, for a search. */
function useThreads(
  status: AgentThreadStatus,
  owner: AgentThreadOwnerFilter,
  isAll: boolean,
  enabled: boolean,
) {
  const [pages, setPages] = useState(1);
  const fetchPages = useCallback(
    async (token: string, _options?: unknown, signal?: AbortSignal) => {
      const result = await fetchThreads(
        token,
        { owner, pages: isAll ? MAX_PAGES : pages, status },
        signal,
      );
      if (status === AgentThreadStatus.ACTIVE) {
        threadListSettings.wake(
          result.data.filter((t) => !threadIsWorking(t)).map(({ id }) => id),
        );
      }
      return result;
    },
    [isAll, owner, pages, status],
  );
  const list = useAsyncList(fetchPages, 'threads', { enabled });

  return {
    ...list,
    hasMore: !isAll && list.data.length >= pages * THREADS_PAGE_SIZE,
    loadMore: () => setPages(pages + 1),
  };
}

function Fold({
  children,
  isOpen,
  label,
  onToggle,
}: {
  children: ReactNode;
  isOpen: boolean;
  label: string;
  onToggle: () => void;
}) {
  const styles = useThemedStyles(createWorkflowScreenStyles);
  const { colors } = useMobileTheme();

  return (
    <View style={{ gap: 8 }}>
      <Pressable
        accessibilityLabel={label}
        accessibilityRole="button"
        accessibilityState={{ expanded: isOpen }}
        onPress={onToggle}
        style={{
          alignItems: 'center',
          flexDirection: 'row',
          gap: 8,
          minHeight: 44,
        }}
      >
        <Text style={styles.meta}>{label}</Text>
        <SymbolView
          name={isOpen ? 'chevron.down' : 'chevron.right'}
          size={11}
          tintColor={colors.textMuted}
        />
      </Pressable>
      {isOpen ? children : null}
    </View>
  );
}

function MoreButton({
  isLoading,
  label,
  onPress,
}: {
  isLoading: boolean;
  label: string;
  onPress: () => void;
}) {
  const styles = useThemedStyles(createWorkflowScreenStyles);

  return (
    <Pressable
      accessibilityRole="button"
      disabled={isLoading}
      onPress={onPress}
      style={{ opacity: isLoading ? 0.6 : 1 }}
    >
      <Text style={styles.link}>{label}</Text>
    </Pressable>
  );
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
  const settings = useSyncExternalStore(
    threadListSettings.subscribe,
    threadListSettings.getSnapshot,
  );
  const [search, setSearch] = useState('');
  const [isSnoozedOpen, setIsSnoozedOpen] = useState(false);
  const [isResolvedOpen, setIsResolvedOpen] = useState(false);
  const isSearching = search.trim() !== '';
  const { owner } = settings;
  const isCompact = settings.rowSize === 'compact';
  const active = useThreads(AgentThreadStatus.ACTIVE, owner, isSearching, true);
  const resolved = useThreads(
    AgentThreadStatus.ARCHIVED,
    owner,
    isSearching,
    isResolvedOpen || isSearching,
  );
  const assistant = useAsyncAction<string>();
  const resolution = useAsyncAction<boolean>();

  async function refresh() {
    await Promise.all([active.refresh(), resolved.refresh()]);
  }
  useRefreshOnFocus(() => void refresh());

  async function openAssistant() {
    const id = await assistant.execute(
      fetchAssistantThreadId,
      'The Assistant could not be opened.',
    );
    if (id) onOpen(id, 'Assistant');
  }

  async function setResolved(thread: AgentThread, isResolved: boolean) {
    const isSaved = await resolution.execute(
      async (token) => {
        await setThreadResolved(token, thread.id, isResolved);
        return true;
      },
      isResolved
        ? 'The thread could not be resolved.'
        : 'The thread could not be reopened.',
    );
    if (isSaved) await refresh();
  }

  function actionsFor(thread: AgentThread, isResolved: boolean) {
    const actions: { label: string; run: () => void }[] = [];
    if (threadIsWorking(thread) && !threadNeedsInput(thread) && !isResolved) {
      const isSnoozed = settings.snoozed.has(thread.id);
      actions.push({
        label: isSnoozed ? 'Unsnooze' : 'Snooze until it finishes',
        run: () => threadListSettings.setSnoozed(thread.id, !isSnoozed),
      });
    }
    // Only its owner can resolve a shared thread.
    if (
      !thread.accessLevel ||
      thread.accessLevel === AgentThreadAccessLevel.OWNER
    ) {
      actions.push({
        label: isResolved ? 'Reopen' : 'Resolve',
        run: () => void setResolved(thread, !isResolved),
      });
    }
    return actions;
  }

  function row(thread: AgentThread, isResolved = false) {
    const name = thread.title || 'Untitled thread';
    const actions = actionsFor(thread, isResolved);
    return (
      <ThreadRow
        isCompact={isCompact}
        isDisabled={resolution.isSubmitting}
        key={thread.id}
        name={name}
        onActions={
          actions.length
            ? () =>
                Alert.alert(name, undefined, [
                  ...actions.map(({ label, run }) => ({
                    onPress: run,
                    text: label,
                  })),
                  { style: 'cancel', text: 'Cancel' },
                ])
            : undefined
        }
        onPress={() => onOpen(thread.id, name)}
        picture={
          thread.lastGeneratedAssetThumbnailUrl ?? thread.lastGeneratedAssetUrl
        }
        status={threadStatus(thread, isCompact)}
      />
    );
  }

  if (active.isLoading && active.data.length === 0 && !isSearching) {
    return (
      <View style={{ flex: 1, justifyContent: 'center' }}>
        <ActivityIndicator color={colors.textMuted} />
      </View>
    );
  }

  if (active.error && active.data.length === 0) {
    const copy = recoverableErrorCopy(active.error);
    return (
      <ErrorScreen
        message={copy.message}
        onRetry={active.refresh}
        subMessage={copy.subMessage}
      />
    );
  }

  const isUnfiltered = !isSearching && owner === AgentThreadOwnerFilter.ALL;
  const waiting = active.data.filter(threadNeedsInput).length;
  const matches = active.data.filter((t) => matchesSearch(t, search));
  const resolvedMatches = resolved.data.filter((t) => matchesSearch(t, search));
  const groups = groupThreads(matches, settings.snoozed);
  const isReading = active.isLoading || resolved.isLoading;
  const error =
    assistant.error ?? resolution.error ?? active.error ?? resolved.error;

  return (
    <ScrollView
      contentContainerStyle={{
        flexGrow: 1,
        gap: 8,
        paddingBottom: 16,
        paddingHorizontal: 18,
        paddingTop: 8,
      }}
      keyboardDismissMode="on-drag"
      keyboardShouldPersistTaps="handled"
      refreshControl={
        <RefreshControl
          onRefresh={() => void refresh()}
          refreshing={active.isRefreshing}
        />
      }
      style={{ marginHorizontal: -18 }}
    >
      <ThreadListFilters
        onSearch={setSearch}
        search={search}
        settings={settings}
      />
      {error ? <InlineNotice message={error.message} tone="error" /> : null}
      {isSearching ? null : (
        <ThreadRow
          icon="sparkles"
          isCompact={isCompact}
          isDisabled={assistant.isSubmitting}
          name="Assistant"
          onPress={() => void openAssistant()}
          status={
            waiting === 0
              ? 'Runs your threads'
              : waiting === 1
                ? '1 thread needs you'
                : `${waiting} threads need you`
          }
        />
      )}
      {active.data.length === 0 && isUnfiltered ? (
        <PromptSuggestions onPick={onPick} suggestions={AGENT_SUGGESTIONS} />
      ) : null}
      {[
        { label: 'Needs you', threads: groups.needsYou },
        { label: 'Working', threads: groups.working },
        { label: 'Ready for review', threads: groups.readyForReview },
        { label: 'Recent', threads: groups.recent },
      ].map(({ label, threads }) =>
        threads.length ? (
          <View key={label} style={{ gap: 8 }}>
            <Text
              accessibilityRole="header"
              style={[styles.meta, { marginTop: 12 }]}
            >
              {label}
            </Text>
            {threads.map((thread) => row(thread))}
          </View>
        ) : null,
      )}
      {active.hasMore ? (
        <MoreButton
          isLoading={active.isLoading}
          label="Load more"
          onPress={active.loadMore}
        />
      ) : null}
      {isSearching && isReading ? (
        <Text style={styles.meta}>Searching all your threads…</Text>
      ) : null}
      {!isUnfiltered &&
      !isReading &&
      matches.length + (isSearching ? resolvedMatches.length : 0) === 0 ? (
        <Text style={styles.meta}>
          {isSearching ? 'No threads match.' : 'No active threads.'}
        </Text>
      ) : null}
      {groups.snoozed.length ? (
        <Fold
          isOpen={isSnoozedOpen || isSearching}
          label={`Snoozed, ${groups.snoozed.length}`}
          onToggle={() => setIsSnoozedOpen(!isSnoozedOpen)}
        >
          {groups.snoozed.map((thread) => row(thread))}
        </Fold>
      ) : null}
      {isSearching && resolvedMatches.length === 0 ? null : (
        <Fold
          isOpen={isResolvedOpen || isSearching}
          label="Resolved"
          onToggle={() => setIsResolvedOpen(!isResolvedOpen)}
        >
          {resolvedMatches.map((thread) => row(thread, true))}
          {resolvedMatches.length === 0 ? (
            <Text style={styles.meta}>
              {resolved.isLoading ? 'Loading…' : 'Nothing resolved yet.'}
            </Text>
          ) : null}
          {resolved.hasMore ? (
            <MoreButton
              isLoading={resolved.isLoading}
              label="Load more resolved"
              onPress={resolved.loadMore}
            />
          ) : null}
        </Fold>
      )}
    </ScrollView>
  );
}
