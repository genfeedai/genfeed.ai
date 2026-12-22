'use client';

import { type AgentThread, useAgentChatStore } from '@genfeedai/agent';
import {
  type ChildThreadGroups,
  getThreadStatusMeta,
  resolveThreadListPreview,
} from '@genfeedai/agent/components/agent-thread-list.helpers';
import {
  AgentThreadAccessLevel,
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
import { InlineMessage } from '@ui/primitives/inline-message';
import { Search, SquarePen } from 'lucide-react';
import dynamic from 'next/dynamic';
import { useTranslations } from 'next-intl';
import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import type { AgentThreadsPanelProps } from '@/components/workspace-shell/props/agent-threads-panel.props';
import { useAgentThreadGroups } from '@/components/workspace-shell/use-agent-thread-groups';
import { useAgentThreadMembers } from '@/components/workspace-shell/use-agent-thread-members';
import { useAgentThreadOwnerFilter } from '@/components/workspace-shell/use-agent-thread-owner-filter';
import { useScrollToOpenThread } from '@/components/workspace-shell/use-scroll-to-open-thread';
import AgentThreadPicture from './AgentThreadPicture';
import {
  AgentThreadsLoadFailed,
  AgentThreadsLoadMore,
} from './AgentThreadsPaging';
import AgentThreadTime from './AgentThreadTime';
import AssistantPicture from './AssistantPicture';
import { reloadOpenThreadMessages } from './reload-open-thread-messages.util';

// The list is on every page, so each dialog's form controls load when it opens.
const LazyAgentThreadHandoffDialog = dynamic(
  () => import('./AgentThreadHandoffDialog'),
  { ssr: false },
);
const LazyAgentThreadShareActionDialog = dynamic(
  () => import('./AgentThreadShareActionDialog'),
  { ssr: false },
);

/** What needs the operator, what runs, what just finished. */
const OPEN_GROUPS = ['needsYou', 'working', 'readyForReview'] as const;

/** What scrolls: those groups, then idle threads under Earlier, all open. */
const LIST_GROUPS = [...OPEN_GROUPS, 'recent'] as const;

/**
 * Rows held at the foot of the panel, closed by default: what the operator put
 * aside, then what is done.
 */
const FOOT_GROUPS = ['snoozed', 'resolved'] as const;

/** Thread ids in the order the panel lists them, for a Shift-click range. */
function listedThreadIds(groups: ChildThreadGroups): string[] {
  return [...LIST_GROUPS, ...FOOT_GROUPS].flatMap((key) =>
    groups[key].map((thread) => thread.id),
  );
}

function countThreads(groups: ChildThreadGroups): number {
  return listedThreadIds(groups).length;
}

/**
 * The one list of conversations, in the left column: the assistant pinned on
 * top, then every thread it (or the operator) started. What needs the operator,
 * what is running and what is ready for review comes first, then idle threads
 * under Earlier. Snoozed and Resolved stay folded at the foot of the panel while
 * the list scrolls, and a search reaches them too. The brand is the topbar's, so
 * the list takes it as `brandId` and has no filter of its own. Picking a row
 * opens that conversation in the page, so what a thread offers besides its
 * conversation lives in the row's menu.
 */
export default function AgentThreadsPanel({
  apiService,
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
  onLoadMoreResolved,
  onNewThread,
  onOpenThread,
  onReopenThread,
  onRetryLoad,
  onResolveThread,
  openThreadId = null,
  paging,
  pendingThreadIds,
  resolvedThreads,
  threads,
}: AgentThreadsPanelProps) {
  const translate = useTranslations('common.agentThreads');
  const translateOutput = useTranslations('common.agentOutput');
  const [searchQuery, setSearchQuery] = useState('');
  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const openSearch = () => {
    // The field has to be there before it can take the focus.
    flushSync(() => setIsSearchOpen(true));
    searchInputRef.current?.focus();
  };
  const [selectedIds, setSelectedIds] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const [selectionAnchorId, setSelectionAnchorId] = useState<string | null>(
    null,
  );
  const [isBulkPending, setIsBulkPending] = useState(false);
  const { ownerFilter, setOwnerFilter } = useAgentThreadOwnerFilter();
  const [dialog, setDialog] = useState<{
    kind: 'handoff' | 'share';
    threadId: string;
  } | null>(null);

  // One list: the store's threads, plus resolved ones it never loaded. A thread
  // the store knows keeps the store's status, so a reopen shows at once.
  const allThreads = useMemo(() => {
    const known = new Set(threads.map((thread) => thread.id));
    return [
      ...threads,
      ...(resolvedThreads ?? []).filter((thread) => !known.has(thread.id)),
    ];
  }, [resolvedThreads, threads]);

  // A thread is the viewer's own unless a share reaches them. The list already
  // carries both, so the owner filter only narrows it.
  const isSharedWithViewer = (thread: AgentThread) =>
    thread.accessLevel !== undefined &&
    thread.accessLevel !== AgentThreadAccessLevel.OWNER;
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
  const hasSharedThreads = allThreads.some(isSharedWithViewer);
  const {
    isFailed: isMembersFailed,
    isLoading: isMembersLoading,
    members,
    membersById,
    retry: retryMembers,
  } = useAgentThreadMembers(hasSharedThreads || Boolean(dialog));
  const listedThreads = useMemo(
    () =>
      ownerFilter === AgentThreadOwnerFilter.ALL
        ? allThreads
        : allThreads.filter(
            (thread) =>
              (ownerFilter === AgentThreadOwnerFilter.SHARED) ===
              (thread.accessLevel !== undefined &&
                thread.accessLevel !== AgentThreadAccessLevel.OWNER),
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
  const clearSelection = () => {
    setSelectedIds(new Set());
    setSelectionAnchorId(null);
  };
  // use-effect-audit: ignore subscribes to document keydown while selecting
  useEffect(() => {
    if (!isSelecting) {
      return;
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setSelectedIds(new Set());
        setSelectionAnchorId(null);
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [isSelecting]);

  const dialogThread = dialog
    ? allThreads.find((thread) => thread.id === dialog.threadId)
    : undefined;
  const visibleCount = countThreads(groups);
  const orderedIds = listedThreadIds(groups);
  const isOpenThreadIn = (keys: readonly (keyof ChildThreadGroups)[]) =>
    openThreadId !== null &&
    keys.some((key) => groups[key].some(({ id }) => id === openThreadId));
  const listRef = useScrollToOpenThread(
    openThreadId,
    isOpenThreadIn(LIST_GROUPS),
  );
  const footRef = useScrollToOpenThread(
    openThreadId,
    isOpenThreadIn(FOOT_GROUPS),
  );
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
    const anchorIndex = selectionAnchorId
      ? orderedIds.indexOf(selectionAnchorId)
      : -1;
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
    setSelectedIds(next);
    setSelectionAnchorId(threadId);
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
    setSelectedIds(next);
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
    setSelectedIds((current) => {
      const next = new Set(current);
      for (const id of done) {
        next.delete(id);
      }
      return next;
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
    recent: translate('groups.earlier'),
    resolved: translate('groups.resolved'),
    snoozed: translate('groups.snoozed'),
  };
  const isQueueClear = OPEN_GROUPS.every((key) => groups[key].length === 0);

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
        label: translate(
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
    const movedAt = thread.lastActivityAt ?? thread.updatedAt;
    const hasMovedAt = !Number.isNaN(Date.parse(movedAt));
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
    const isShared = isSharedWithViewer(thread);
    if (thread.canManageShares) {
      actions.push({
        id: 'share',
        label: translate('share.action'),
        onSelect: () => setDialog({ kind: 'share', threadId: thread.id }),
      });
    }
    if (!isShared) {
      actions.push({
        id: 'handoff',
        label: translate('handoff.action'),
        onSelect: () => setDialog({ kind: 'handoff', threadId: thread.id }),
      });
    }
    const owner =
      isShared && thread.userId ? membersById.get(thread.userId) : undefined;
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
            brand={brands.find(({ id }) => id === thread.brandId)}
            status={status}
            thread={thread}
            title={title}
          />
        }
        pictureSize="lg"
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
        time={hasMovedAt ? <AgentThreadTime value={movedAt} /> : undefined}
        title={title}
      />
    );
  };

  // A search unfolds every group, so a match is never hidden; clearing it
  // puts the groups back the way they start.
  const sectionKey = (key: string) => `${key}:${isSearching}`;

  const renderFoldedGroup = (
    key: 'recent' | (typeof FOOT_GROUPS)[number],
    hasTrailingCount = false,
  ) => {
    const loadMoreRow = loadMoreRows[key];
    const openThread = groups[key].find((thread) => thread.id === openThreadId);
    return (
      <ThreadListSection
        currentRow={openThread ? renderRow(openThread) : undefined}
        data-testid={`agent-threads-panel-group-${key}`}
        hasMore={Boolean(loadMoreRow)}
        hasTrailingCount={hasTrailingCount}
        isDefaultCollapsed={key !== 'recent' && !isSearching && !openThread}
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
              onClick={clearSelection}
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
                  className="text-muted-foreground"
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
                    setOwnerFilter(value as AgentThreadOwnerFilter),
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
              ]}
              isIconOnly
              onClear={() => setOwnerFilter(AgentThreadOwnerFilter.ALL)}
            />
          </>
        )}
        {onNewThread ? (
          <Button
            ariaLabel={translateOutput('newThread')}
            data-testid="agent-threads-panel-new-thread"
            icon={<SquarePen className="size-4" />}
            onClick={onNewThread}
            size={ButtonSize.SM}
            tooltip={translateOutput('newThread')}
            variant={ButtonVariant.GHOST}
            withWrapper={false}
          />
        ) : null}
      </div>

      <div
        className="min-h-0 flex-1 space-y-0.5 overflow-y-auto px-1.5 pb-2 pt-1"
        data-testid="agent-threads-panel-list"
        ref={listRef}
      >
        {assistantHref ? (
          <ul className="pb-1">
            <ThreadListRow
              data-testid="agent-threads-panel-assistant"
              href={assistantHref}
              isCurrent={isAssistantOpen}
              leading={<AssistantPicture />}
              pictureSize="lg"
              status={null}
              subtitle={translate('assistantHint')}
              title={translate('assistant')}
            />
          </ul>
        ) : null}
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
          <>
            {isQueueClear && !isSearching ? (
              <p className="px-2 pt-2 text-sm text-muted-foreground">
                {translate('nothingNeedsYou')}
              </p>
            ) : null}
            {OPEN_GROUPS.map((key) => (
              <ThreadListSection
                data-testid={`agent-threads-panel-group-${key}`}
                itemCount={groups[key].length}
                key={sectionKey(key)}
                selection={
                  isSelecting
                    ? groupSelection(translate(`groups.${key}`), groups[key])
                    : undefined
                }
                title={translate(`groups.${key}`)}
              >
                {groups[key].map(renderRow)}
              </ThreadListSection>
            ))}
            {renderFoldedGroup('recent')}
          </>
        )}
      </div>
      {hasFoot ? (
        <div
          className="max-h-[60%] shrink-0 overflow-y-auto px-1.5 py-1"
          data-testid="agent-threads-panel-foot"
          ref={footRef}
        >
          {FOOT_GROUPS.map((key) => renderFoldedGroup(key, true))}
        </div>
      ) : null}
      {dialogThread && dialog?.kind === 'share' ? (
        <LazyAgentThreadShareActionDialog
          apiService={apiService}
          isMembersFailed={isMembersFailed}
          isMembersLoading={isMembersLoading}
          key={dialogThread.id}
          members={members}
          onClose={() => setDialog(null)}
          onRetryMembers={retryMembers}
          thread={dialogThread}
        />
      ) : null}
      {dialogThread && dialog?.kind === 'handoff' ? (
        <LazyAgentThreadHandoffDialog
          apiService={apiService}
          isOpen
          key={dialogThread.id}
          members={members}
          onOpenChange={(isOpen) => {
            if (!isOpen) {
              setDialog(null);
            }
          }}
          onSent={(name) => {
            NotificationsService.getInstance().success(
              translate('handoff.sent', { name }),
            );
            void reloadOpenThreadMessages(apiService, dialogThread.id);
          }}
          thread={dialogThread}
        />
      ) : null}
    </div>
  );
}
