'use client';

import {
  type ChildThreadGroups,
  getThreadStatusMeta,
  resolveThreadListPreview,
} from '@genfeedai/agent/components/agent-thread-list.helpers';
import type { AgentThread } from '@genfeedai/agent/models/agent-chat.model';
import { useAgentChatStore } from '@genfeedai/agent/stores/agent-chat.store';
import { threadListDate } from '@genfeedai/agent/utils/sort-agent-threads.util';
import {
  AgentThreadOwnerFilter,
  AgentThreadShareScope,
  AgentThreadStatus,
  ButtonSize,
  ButtonVariant,
} from '@genfeedai/contracts';
import type { CollectionOverflowAction } from '@genfeedai/props/ui/collection/collection.props';
import type { ThreadListStatus } from '@genfeedai/props/ui/lists/thread-list.props';
import { NotificationsService } from '@services/core/notifications.service';
import SearchField from '@ui/content/search-field/SearchField';
import {
  ThreadListRow,
  ThreadListSection,
  ThreadListSubtitle,
} from '@ui/lists/thread-list/ThreadList';
import FilterMenu from '@ui/navigation/filter-menu/FilterMenu';
import { Avatar } from '@ui/primitives/avatar';
import { Button } from '@ui/primitives/button';
import { Checkbox } from '@ui/primitives/checkbox';
import { InlineMessage } from '@ui/primitives/inline-message';
import { Search } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { type ReactNode, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import {
  setThreadRowSize,
  useThreadRowSize,
} from '@/components/shell/app-sidebar/sidebar-pages.store';
import { NO_THREAD_SELECTION } from '@/components/workspace-shell/agent-thread-selection.constant';
import { isThreadSharedWithViewer } from '@/components/workspace-shell/is-thread-shared-with-viewer.util';
import type { AgentThreadsPanelViewProps } from '@/components/workspace-shell/props/agent-threads-panel.props';
import { useAgentThreadGroups } from '@/components/workspace-shell/use-agent-thread-groups';
import { useScrollToOpenThread } from '@/components/workspace-shell/use-scroll-to-open-thread';
import AgentThreadPicture from './AgentThreadPicture';
import {
  AgentThreadsLoadFailed,
  AgentThreadsLoadMore,
} from './AgentThreadsPaging';
import AgentThreadTime from './AgentThreadTime';
import AssistantPicture from './AssistantPicture';
import NewThreadButton from './NewThreadButton';

const LIST_GROUPS = [
  'needsYou',
  'working',
  'readyForReview',
  'recent',
] as const;

/**
 * Rows held at the foot of the panel, closed by default: what the operator put
 * aside, then what is done.
 */
const FOOT_GROUPS = ['snoozed', 'resolved'] as const;

/**
 * The one list of conversations, in the left column: the assistant pinned on
 * top, then every thread it (or the operator) started. What needs the operator,
 * what is running and what is ready for review comes first, then idle threads by date.
 * Snoozed and Resolved stay folded at the foot of the panel while
 * the list scrolls, and a search reaches them too. The brand is the topbar's, so
 * the list takes it as `brandId` and has no filter of its own. Picking a row
 * opens that conversation in the page, so what a thread offers besides its
 * conversation lives in the row's menu.
 *
 * It reads no account data: `AgentThreadsPanel` adds the members, the dialogs
 * and the filter in the URL, so it is the same signed out.
 */
export default function AgentThreadsPanelView({
  assistantHref,
  brandId = null,
  brands = [],
  getThreadHref,
  hasMoreResolved = false,
  isAssistantOpen = false,
  hasLoadFailed = false,
  isLoading = false,
  isLoadingMoreResolved = false,
  isLoadingResolved = false,
  isNewThreadOpen = false,
  membersById,
  newThreadHref,
  onLoadMoreResolved,
  onNewThread,
  onOpenDialog,
  onOpenThread,
  onOwnerFilterChange,
  onReopenThread,
  onRetryLoad,
  onResolveThread,
  onSelectionChange,
  openThreadId = null,
  ownerFilter,
  paging,
  pendingThreadIds,
  resolvedThreads,
  selection: { anchorId, ids: selectedIds } = NO_THREAD_SELECTION,
  threads,
}: AgentThreadsPanelViewProps) {
  const translate = useTranslations('common.agentThreads');
  const rowSize = useThreadRowSize();
  const isCompact = rowSize === 'compact';
  const pictureSize = isCompact ? 'sm' : 'lg';
  const [searchQuery, setSearchQuery] = useState('');
  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const openSearch = () => {
    // The field has to be there before it can take the focus.
    flushSync(() => setIsSearchOpen(true));
    searchInputRef.current?.focus();
  };
  const [isBulkPending, setIsBulkPending] = useState(false);

  // One list: the store's threads, plus resolved ones it never loaded. A thread
  // the store knows keeps the store's status, so a reopen shows at once.
  const allThreads = useMemo(() => {
    const known = new Set(threads.map((thread) => thread.id));
    return [
      ...threads,
      ...(resolvedThreads ?? []).filter((thread) => !known.has(thread.id)),
    ];
  }, [resolvedThreads, threads]);

  // What an owned thread is shared with, for its subtitle; private rows say nothing.
  const resolveShareScopeLabel = (thread: AgentThread): string | null => {
    if (!thread.shareScope) {
      return null;
    }
    const scope =
      thread.shareScope === AgentThreadShareScope.ORGANIZATION
        ? translate('share.scopeOrganization')
        : thread.shareScope === AgentThreadShareScope.BRAND
          ? thread.brandLabel?.trim() || translate('share.scopeBrand')
          : translate('share.scopePeople', { count: thread.shareCount ?? 1 });
    return translate('share.sharedScope', { scope });
  };
  const listedThreads = useMemo(
    () =>
      ownerFilter === AgentThreadOwnerFilter.ALL
        ? allThreads
        : allThreads.filter(
            (thread) =>
              (ownerFilter === AgentThreadOwnerFilter.SHARED) ===
              isThreadSharedWithViewer(thread),
          ),
    [allThreads, ownerFilter],
  );

  const { groups, threadUiBusyById, snoozedThreadIds } = useAgentThreadGroups(
    listedThreads,
    brandId,
    searchQuery,
  );
  const setThreadSnoozed = useAgentChatStore((state) => state.setThreadSnoozed);

  const isSelecting = selectedIds.size > 0;

  // The range selection traverses the same rows in the same order as the list.
  const mainThreads = LIST_GROUPS.flatMap((key) => groups[key]);
  const footThreads = FOOT_GROUPS.flatMap((key) => groups[key]);
  const orderedIds = [...mainThreads, ...footThreads].map(({ id }) => id);
  const visibleCount = orderedIds.length;
  const listRef = useScrollToOpenThread(
    openThreadId,
    mainThreads.some(({ id }) => id === openThreadId),
  );
  const footRef = useScrollToOpenThread(
    openThreadId,
    footThreads.some(({ id }) => id === openThreadId),
  );
  // The server cannot know this device's size. Mount the rows (and scroll
  // to the current one) only once their actual heights are known.
  if (rowSize === null) return null;
  const threadsById = new Map(allThreads.map((thread) => [thread.id, thread]));
  const selectedThreads = [...selectedIds]
    .map((id) => threadsById.get(id))
    .filter((thread): thread is AgentThread => thread !== undefined);
  const areAllSelectedResolved =
    selectedThreads.length > 0 &&
    selectedThreads.every(
      (thread) => thread.status === AgentThreadStatus.ARCHIVED,
    );
  const toggleThread = (threadId: string, isRange: boolean) => {
    const next = new Set(selectedIds);
    const anchorIndex = anchorId ? orderedIds.indexOf(anchorId) : -1;
    const targetIndex = orderedIds.indexOf(threadId);
    if (isRange && anchorIndex !== -1 && targetIndex !== -1) {
      const [from, to] =
        anchorIndex < targetIndex
          ? [anchorIndex, targetIndex]
          : [targetIndex, anchorIndex];
      for (const id of orderedIds.slice(from, to + 1)) {
        next.add(id);
      }
    } else if (next.has(threadId)) {
      next.delete(threadId);
    } else {
      next.add(threadId);
    }
    onSelectionChange?.({ anchorId: threadId, ids: next });
  };
  const toggleGroup = (threads: readonly AgentThread[]) => {
    const next = new Set(selectedIds);
    const isAllSelected = threads.every((thread) => next.has(thread.id));
    for (const thread of threads) {
      if (isAllSelected) {
        next.delete(thread.id);
      } else {
        next.add(thread.id);
      }
    }
    onSelectionChange?.({ anchorId, ids: next });
  };
  const groupSelection = (label: string, threads: readonly AgentThread[]) => {
    const selectedCount = threads.filter((thread) =>
      selectedIds.has(thread.id),
    ).length;
    return {
      isAllSelected: threads.length > 0 && selectedCount === threads.length,
      isSomeSelected: selectedCount > 0 && selectedCount < threads.length,
      label: translate('selection.selectGroup', { group: label }),
      onToggle: () => toggleGroup(threads),
    };
  };
  const mainSelection =
    isSelecting && mainThreads.length > 0
      ? groupSelection(translate('title'), mainThreads)
      : null;
  const runBulk = async () => {
    const handler = areAllSelectedResolved ? onReopenThread : onResolveThread;
    if (!handler) {
      return;
    }
    const targets = selectedThreads.filter(
      (thread) =>
        (thread.status === AgentThreadStatus.ARCHIVED) ===
        areAllSelectedResolved,
    );
    setIsBulkPending(true);
    const outcomes = await Promise.allSettled(
      targets.map((thread) => handler(thread.id)),
    );
    setIsBulkPending(false);
    // Threads that went through leave the selection; a failed one stays picked
    // so one click retries it, and picks made meanwhile are kept.
    const done = new Set(
      targets
        .filter((_, index) => outcomes[index]?.status === 'fulfilled')
        .map((thread) => thread.id),
    );
    const failedCount = targets.length - done.size;
    onSelectionChange?.((current) => {
      const next = new Set(current.ids);
      for (const id of done) {
        next.delete(id);
      }
      return { ...current, ids: next };
    });
    if (failedCount > 0) {
      NotificationsService.getInstance().error(
        translate('selection.bulkFailed', { count: failedCount }),
      );
    }
  };
  const isSearching = searchQuery.trim().length > 0;
  const canLoadMoreResolved = hasMoreResolved && Boolean(onLoadMoreResolved);
  const hasMoreThreads = paging?.hasMore ?? false;
  const isSearchIncomplete =
    isSearching &&
    (isLoading || isLoadingResolved || (paging?.isLoadingMore ?? false));
  // A failed read offers its retry where the operator asked for more threads.
  const isLoadMoreFailed =
    hasLoadFailed && hasMoreThreads && !isSearching && visibleCount > 0;
  const loadMoreRows: Partial<Record<keyof ChildThreadGroups, ReactNode>> = {
    recent: isLoadMoreFailed ? (
      <li>
        <AgentThreadsLoadFailed onRetry={onRetryLoad} />
      </li>
    ) : hasMoreThreads && !hasLoadFailed && !isSearchIncomplete ? (
      <AgentThreadsLoadMore
        isLoading={paging?.isLoadingMore ?? false}
        label={translate('loadMore')}
        onLoadMore={() => paging?.loadMore(brandId)}
      />
    ) : null,
    resolved: canLoadMoreResolved ? (
      <AgentThreadsLoadMore
        isLoading={isLoadingMoreResolved}
        label={translate('loadMoreResolved')}
        onLoadMore={() => void onLoadMoreResolved?.()}
      />
    ) : null,
  };
  const foldTitles = {
    resolved: translate('groups.resolved'),
    snoozed: translate('groups.snoozed'),
  };

  const describeStatus = (
    thread: AgentThread,
  ): { label: string; status: ThreadListStatus } => {
    if (thread.status === AgentThreadStatus.ARCHIVED) {
      return { label: translate('resolved'), status: 'resolved' };
    }
    const meta = getThreadStatusMeta(thread, {
      isLocallyBusy: threadUiBusyById[thread.id],
    });
    if (meta?.tone === 'warning') {
      return {
        label: isCompact
          ? translate('groups.needsYou')
          : translate(
              thread.runtimeState === 'awaiting_confirmation'
                ? 'statusNeedsApproval'
                : 'statusNeedsInput',
            ),
        status: 'attention',
      };
    }
    if (meta?.tone === 'running') {
      return { label: translate('groups.working'), status: 'running' };
    }
    if (meta?.tone === 'failed') {
      return { label: translate('statusFailed'), status: 'failed' };
    }
    if (thread.attentionState === 'updated') {
      return { label: translate('groups.readyForReview'), status: 'done' };
    }
    return thread.runStatus === 'completed'
      ? { label: translate('statusDone'), status: 'done' }
      : { label: translate('statusIdle'), status: 'idle' };
  };

  const renderRow = (thread: AgentThread) => {
    const { label, status } = describeStatus(thread);
    const title = thread.title?.trim() || translate('untitled');
    // Match the date the server paged on, even if the last reply is older.
    const movedAt = threadListDate(thread);
    const showStatus =
      isCompact &&
      (status === 'running' ||
        status === 'attention' ||
        (status === 'done' && thread.attentionState === 'updated'));
    const showTime = !showStatus && !Number.isNaN(Date.parse(movedAt));
    const isResolved = thread.status === AgentThreadStatus.ARCHIVED;
    const onToggleResolved = isResolved ? onReopenThread : onResolveThread;
    const actions: CollectionOverflowAction[] = [];
    // A selection resolves or reopens, so it needs one of those to act on.
    if (onToggleResolved && !selectedIds.has(thread.id)) {
      actions.push({
        id: 'select',
        label: translate('selection.start'),
        onSelect: () => toggleThread(thread.id, false),
      });
    }
    if (status === 'running') {
      const isSnoozed = snoozedThreadIds.has(thread.id);
      actions.push({
        id: isSnoozed ? 'unsnooze' : 'snooze',
        label: translate(isSnoozed ? 'unsnooze' : 'waitForGeneration'),
        onSelect: () => setThreadSnoozed(thread.id, !isSnoozed),
      });
    }
    if (onToggleResolved) {
      actions.push({
        id: isResolved ? 'reopen' : 'resolve',
        isDisabled: pendingThreadIds?.has(thread.id) ?? false,
        label: translate(isResolved ? 'reopen' : 'resolve'),
        onSelect: () => void onToggleResolved(thread.id),
      });
    }
    const isShared = isThreadSharedWithViewer(thread);
    if (thread.canManageShares) {
      actions.push({
        id: 'share',
        label: translate('share.action'),
        onSelect: () => onOpenDialog?.({ kind: 'share', threadId: thread.id }),
      });
    }
    if (!isShared) {
      actions.push({
        id: 'handoff',
        label: translate('handoff.action'),
        onSelect: () =>
          onOpenDialog?.({ kind: 'handoff', threadId: thread.id }),
      });
    }
    const owner =
      isShared && thread.userId ? membersById?.get(thread.userId) : undefined;
    const subtitleParts = [
      owner ? (
        <span className="inline-flex items-center gap-1" key="owner">
          <Avatar name={owner.name} size="2xs" src={owner.avatarUrl} />
          {owner.name}
        </span>
      ) : null,
      isShared ? null : resolveShareScopeLabel(thread),
      resolveThreadListPreview(thread),
      brandId ? null : thread.brandLabel,
    ];
    return (
      <ThreadListRow
        actions={actions}
        actionsLabel={translate('actions', { title })}
        data-testid={`agent-threads-panel-thread-${thread.id}`}
        href={getThreadHref(thread.id)}
        key={thread.id}
        isCurrent={thread.id === openThreadId}
        leading={
          <AgentThreadPicture
            isCompact={isCompact}
            brand={brands.find(({ id }) => id === thread.brandId)}
            status={status}
            thread={thread}
            title={title}
          />
        }
        pictureSize={pictureSize}
        onSelect={onOpenThread ? () => onOpenThread(thread.id) : undefined}
        selection={{
          isSelected: selectedIds.has(thread.id),
          isSelecting,
          label: translate('selection.select', { title }),
          onToggle: ({ isRange }) => toggleThread(thread.id, isRange),
        }}
        status={status}
        statusLabel={label}
        subtitle={
          subtitleParts.some(Boolean) ? (
            <ThreadListSubtitle parts={subtitleParts} />
          ) : undefined
        }
        time={showTime ? <AgentThreadTime value={movedAt} /> : undefined}
        title={title}
      />
    );
  };

  // A search unfolds every group, so a match is never hidden; clearing it
  // puts the groups back the way they start.
  const sectionKey = (key: string) => `${key}:${isSearching}`;

  const renderFoldedGroup = (key: (typeof FOOT_GROUPS)[number]) => {
    const loadMoreRow = loadMoreRows[key];
    const openThread = groups[key].find((thread) => thread.id === openThreadId);
    return (
      <ThreadListSection
        currentRow={openThread ? renderRow(openThread) : undefined}
        data-testid={`agent-threads-panel-group-${key}`}
        hasMore={Boolean(loadMoreRow)}
        hasTrailingCount
        isDefaultCollapsed={!isSearching && !openThread}
        itemCount={groups[key].length}
        // Remounts when the open thread enters or leaves the group, so opening
        // a thread unfolds it and the user can still fold.
        key={`${sectionKey(key)}:${openThread ? 'open' : 'rest'}`}
        selection={
          isSelecting ? groupSelection(foldTitles[key], groups[key]) : undefined
        }
        title={foldTitles[key]}
      >
        {groups[key].map(renderRow)}
        {loadMoreRow}
      </ThreadListSection>
    );
  };
  const hasFoot =
    visibleCount > 0 &&
    FOOT_GROUPS.some((key) => groups[key].length > 0 || loadMoreRows[key]);

  return (
    <div
      className="flex min-h-0 flex-1 flex-col"
      data-testid="agent-threads-panel"
    >
      <div className="flex h-10 shrink-0 items-center gap-0.5 px-2">
        {isSelecting ? (
          <div
            aria-label={translate('selection.toolbar')}
            className="flex min-w-0 flex-1 items-center gap-2 px-1"
            data-testid="agent-threads-panel-bulk-bar"
            role="toolbar"
          >
            {mainSelection ? (
              <Checkbox
                aria-label={mainSelection.label}
                checked={
                  mainSelection.isAllSelected
                    ? true
                    : mainSelection.isSomeSelected
                      ? 'indeterminate'
                      : false
                }
                className="border-muted-foreground"
                onClick={mainSelection.onToggle}
              />
            ) : null}
            <span className="min-w-0 flex-1 truncate text-sm text-foreground">
              {translate('selection.count', { count: selectedIds.size })}
            </span>
            {(areAllSelectedResolved ? onReopenThread : onResolveThread) ? (
              <Button
                isLoading={isBulkPending}
                onClick={() => void runBulk()}
                size={ButtonSize.SM}
                variant={ButtonVariant.SECONDARY}
                withWrapper={false}
              >
                {translate(areAllSelectedResolved ? 'reopen' : 'resolve')}
              </Button>
            ) : null}
            <Button
              isDisabled={isBulkPending}
              onClick={() => onSelectionChange?.(NO_THREAD_SELECTION)}
              size={ButtonSize.SM}
              variant={ButtonVariant.GHOST}
              withWrapper={false}
            >
              {translate('selection.clear')}
            </Button>
          </div>
        ) : (
          <>
            {isSearchOpen ? (
              <div
                className="min-w-0 flex-1"
                onBlur={() => {
                  if (!isSearching) setIsSearchOpen(false);
                }}
              >
                <SearchField
                  ariaLabel={translate('search')}
                  className="w-full"
                  inputRef={searchInputRef}
                  onChange={(event) => {
                    setSearchQuery(event.target.value);
                    if (event.target.value.trim()) paging?.loadAll();
                  }}
                  onKeyDown={(event) => {
                    if (event.key !== 'Escape') return;
                    setSearchQuery('');
                    setIsSearchOpen(false);
                  }}
                  placeholder={translate('search')}
                  value={searchQuery}
                />
              </div>
            ) : (
              <>
                <h2 className="min-w-0 flex-1 truncate px-2 text-xs font-medium text-muted-foreground">
                  {translate('title')}
                </h2>
                <Button
                  ariaLabel={translate('search')}
                  data-testid="agent-threads-panel-search"
                  icon={<Search aria-hidden="true" className="size-4" />}
                  onClick={openSearch}
                  size={ButtonSize.ICON}
                  tooltip={translate('search')}
                  type="button"
                  variant={ButtonVariant.GHOST}
                  withWrapper={false}
                />
              </>
            )}
            <FilterMenu
              facets={[
                {
                  defaultValue: AgentThreadOwnerFilter.ALL,
                  key: 'owner',
                  label: translate('filters.owner'),
                  onChange: (value) =>
                    onOwnerFilterChange(value as AgentThreadOwnerFilter),
                  options: [
                    {
                      label: translate('filters.ownerAll'),
                      value: AgentThreadOwnerFilter.ALL,
                    },
                    {
                      label: translate('filters.ownerMine'),
                      value: AgentThreadOwnerFilter.MINE,
                    },
                    {
                      label: translate('filters.ownerShared'),
                      value: AgentThreadOwnerFilter.SHARED,
                    },
                  ],
                  selection: 'single',
                  value: ownerFilter,
                },
                {
                  isCounted: false,
                  key: 'rowSize',
                  label: translate('filters.rowSize'),
                  onChange: (value) =>
                    setThreadRowSize(value === 'compact' ? 'compact' : 'large'),
                  options: [
                    { label: translate('filters.large'), value: 'large' },
                    { label: translate('filters.compact'), value: 'compact' },
                  ],
                  selection: 'single',
                  value: rowSize,
                },
              ]}
              isIconOnly
              onClear={() => onOwnerFilterChange(AgentThreadOwnerFilter.ALL)}
            />
          </>
        )}
        {newThreadHref || onNewThread ? (
          <NewThreadButton
            href={newThreadHref}
            isActive={isNewThreadOpen}
            onOpen={onNewThread}
          />
        ) : null}
      </div>

      {assistantHref ? (
        <ul className="shrink-0 px-1.5 pt-1 pb-1">
          <ThreadListRow
            data-testid="agent-threads-panel-assistant"
            href={assistantHref}
            isCurrent={isAssistantOpen}
            leading={<AssistantPicture isCompact={isCompact} />}
            pictureSize={pictureSize}
            status={null}
            subtitle={translate('assistantHint')}
            title={translate('assistant')}
          />
        </ul>
      ) : null}
      <div
        className="scroll-fade-y min-h-0 flex-1 space-y-0.5 overflow-y-auto px-1.5 pt-1"
        data-testid="agent-threads-panel-list"
        ref={listRef}
      >
        {hasLoadFailed && !isLoadMoreFailed ? (
          <AgentThreadsLoadFailed onRetry={onRetryLoad} />
        ) : null}
        {isSearchIncomplete ? (
          <InlineMessage className="px-2" tone="muted">
            {translate('searching')}
          </InlineMessage>
        ) : null}
        {visibleCount === 0 ? (
          isSearchIncomplete ? null : isLoading ? (
            <InlineMessage className="px-2" tone="muted">
              {translate('loading')}
            </InlineMessage>
          ) : loadMoreRows.recent || loadMoreRows.resolved ? (
            <ul>
              {loadMoreRows.recent}
              {loadMoreRows.resolved}
            </ul>
          ) : hasLoadFailed ? null : (
            <p className="px-2 text-sm text-muted-foreground">
              {isSearching ? translate('noMatches') : translate('empty')}
            </p>
          )
        ) : (
          <ul>
            {mainThreads.map(renderRow)}
            {loadMoreRows.recent}
          </ul>
        )}
      </div>
      {hasFoot ? (
        <div
          // Folded groups are two short rows that never scroll, so only an open
          // one fades out above the account row.
          className="max-h-[60%] shrink-0 overflow-y-auto px-1.5 py-1 has-[h3>button[aria-expanded=true]]:scroll-fade-y"
          data-testid="agent-threads-panel-foot"
          ref={footRef}
        >
          {FOOT_GROUPS.map(renderFoldedGroup)}
        </div>
      ) : null}
    </div>
  );
}
