import {
  ButtonSize,
  ButtonVariant,
  Platform,
  SocialConversationType,
} from '@genfeedai/contracts';
import type { SocialPlatform } from '@genfeedai/contracts/interfaces';
import { formatElapsedTime } from '@genfeedai/helpers/formatting/date/date.helper';
import type { SocialConversationModel } from '@genfeedai/models/social/social-conversation.model';
import { conversationSidebarRowClassName } from '@genfeedai/ui';
import { cn } from '@helpers/formatting/cn/cn.util';
import SearchField from '@ui/content/search-field/SearchField';
import PlatformBadge from '@ui/display/platform-badge/PlatformBadge';
import { ThreadListSection } from '@ui/lists/thread-list/ThreadList';
import LazyLoadingFallback from '@ui/loading/fallback/LazyLoadingFallback';
import PaginationStepper from '@ui/navigation/pagination/PaginationStepper';
import { Avatar } from '@ui/primitives/avatar';
import { Badge } from '@ui/primitives/badge';
import { Button } from '@ui/primitives/button';
import { InlineMessage } from '@ui/primitives/inline-message';
import { Toggle } from '@ui/primitives/toggle';
import { MetaLine } from '@ui/typography/meta-line';
import { Text } from '@ui/typography/text';
import {
  AlertTriangle,
  CheckCheck,
  MessageSquare,
  RefreshCw,
} from 'lucide-react';
import { useTranslations } from 'next-intl';
import { memo, useCallback, useMemo } from 'react';
import type {
  MessagesBrandFilterOption,
  MessagesConversationSidebarProps,
  MessagesInboxView,
  MessagesSurface,
  PaginationState,
} from '@/props/messages/messages-conversation-sidebar.props';
import MessagesFilterMenu from './messages-filter-menu';

export type { MessagesInboxView, MessagesSurface };

export function getParticipantLabel(
  conversation: SocialConversationModel,
): string {
  return (
    conversation.participantName ||
    conversation.participantHandle ||
    conversation.participantExternalId ||
    'Unknown sender'
  );
}

export function groupMessageConversations(
  conversations: SocialConversationModel[],
): {
  inbox: SocialConversationModel[];
  needsYou: SocialConversationModel[];
} {
  const needsYou: SocialConversationModel[] = [];
  const inbox: SocialConversationModel[] = [];

  for (const conversation of conversations) {
    if (
      conversation.unreadCount > 0 ||
      conversation.needsReview ||
      conversation.status === 'needs_review'
    ) {
      needsYou.push(conversation);
    } else {
      inbox.push(conversation);
    }
  }

  return { inbox, needsYou };
}

// Memoized: a selection switch re-renders only the two rows it changes.
const ConversationRow = memo(function ConversationRow({
  brandLabel,
  conversation,
  isDisabled,
  isSelected,
  onPrefetch,
  onSelect,
}: {
  brandLabel?: string;
  conversation: SocialConversationModel;
  isDisabled: boolean;
  isSelected: boolean;
  onPrefetch: (conversationId: string | null) => void;
  onSelect: (conversationId: string) => void;
}) {
  const translate = useTranslations('common.messages');
  const relativeTime = formatElapsedTime(
    conversation.latestMessageAt,
    'compact',
  );
  const needsReview =
    conversation.needsReview || conversation.status === 'needs_review';
  const participantLabel = getParticipantLabel(conversation);
  const isReadOnly = conversation.platform === Platform.TIKTOK;

  return (
    <Button
      aria-pressed={isSelected}
      ariaLabel={`Open social conversation with ${getParticipantLabel(conversation)}`}
      isDisabled={isDisabled}
      // The row quotes what other people wrote; buttons title-case by default.
      textTransform="none"
      variant={ButtonVariant.UNSTYLED}
      withWrapper={false}
      className={cn(
        conversationSidebarRowClassName({ isSelected }),
        'flex min-h-[4.5rem] items-start gap-2.5 px-2.5 py-2 text-left',
      )}
      onBlur={() => onPrefetch(null)}
      onClick={() => onSelect(conversation.id)}
      onFocus={() => onPrefetch(conversation.id)}
      onPointerEnter={() => onPrefetch(conversation.id)}
      onPointerLeave={() => onPrefetch(null)}
    >
      <Avatar
        alt={`${participantLabel} profile picture`}
        badge={
          <PlatformBadge
            platform={conversation.platform}
            showLabel={false}
            variant="solid"
          />
        }
        className="mt-0.5"
        name={participantLabel}
        size="md"
        src={conversation.participantAvatarUrl}
      />
      <span className="min-w-0 flex-1">
        <span className="flex min-w-0 items-center gap-1.5">
          <span
            aria-hidden="true"
            className={cn(
              'size-1.5 shrink-0 rounded-full',
              needsReview
                ? 'bg-warning'
                : conversation.unreadCount > 0
                  ? 'bg-info'
                  : 'bg-foreground/10',
            )}
          />
          <span className="min-w-0 flex-1 truncate text-sm font-medium text-foreground/90">
            {participantLabel}
          </span>
          {relativeTime ? (
            <span className="shrink-0 text-2xs tabular-nums text-muted-foreground">
              {relativeTime}
            </span>
          ) : null}
        </span>
        <span className="mt-0.5 flex min-w-0 items-center gap-2">
          <span className="min-w-0 flex-1 truncate text-2xs text-muted-foreground">
            {conversation.latestMessageText || 'No message preview available'}
          </span>
          {conversation.unreadCount > 0 ? (
            <Badge className="shrink-0 tabular-nums" variant="info">
              {conversation.unreadCount}
            </Badge>
          ) : null}
        </span>
        <MetaLine
          className="mt-1 flex min-w-0 items-center gap-1.5 font-medium"
          items={[
            <Text
              key="type"
              variant="eyebrow"
              color="inherit"
              className="shrink-0"
            >
              {conversation.conversationType === SocialConversationType.DM
                ? 'DM'
                : 'Comment'}
            </Text>,
            brandLabel ? (
              <span className="min-w-0 truncate" key="brand">
                {brandLabel}
              </span>
            ) : null,
            isReadOnly ? (
              <InlineMessage
                as="span"
                className="shrink-0"
                key="read-only"
                role="none"
                size="xs"
                tone="warning"
              >
                {translate('conversation.readOnly')}
              </InlineMessage>
            ) : needsReview ? (
              <InlineMessage
                as="span"
                className="shrink-0"
                key="review"
                role="none"
                size="xs"
                tone="warning"
              >
                {translate('conversation.needsReviewCompact')}
              </InlineMessage>
            ) : null,
          ]}
          size="2xs"
        />
      </span>
    </Button>
  );
});

export type { MessagesBrandFilterOption, PaginationState };

export function MessagesConversationSidebar({
  accounts,
  automationState,
  brandFilter,
  brandOptions,
  busyAction,
  connectedPlatforms,
  conversations,
  conversationType,
  credentialId,
  defaultBrandFilter,
  hasConnectedAccounts,
  hasSyncableAccounts,
  hasSyncIssue,
  hasSyncStatus,
  isAccountsLoading,
  isLoading,
  onAutomationStateChange,
  onBrandFilterChange,
  onClearFilters,
  onClose,
  onConversationTypeChange,
  onCredentialIdChange,
  onMarkAllRead,
  onNextPage,
  onOpenSyncHealth,
  onPlatformChange,
  onPrefetch,
  onPreviousPage,
  onSearchChange,
  onSelect,
  onSync,
  onViewChange,
  pagination,
  platform,
  search,
  selectedId,
  view,
  writeBlockedReason,
}: MessagesConversationSidebarProps) {
  const translate = useTranslations('common.messages');
  const groups = useMemo(
    () => groupMessageConversations(conversations),
    [conversations],
  );
  const brandLabels = useMemo(
    () => new Map(brandOptions.map((option) => [option.id, option.label])),
    [brandOptions],
  );
  const isBusy = Boolean(busyAction);
  // Stable, so the memoized rows do not all render again with the page.
  const handleSelect = useCallback(
    (conversationId: string) => {
      onSelect(conversationId);
      onClose?.();
    },
    [onClose, onSelect],
  );
  const handleOpenSyncHealth = () => {
    onOpenSyncHealth?.();
    onClose?.();
  };
  const renderRow = (conversation: SocialConversationModel) => (
    <li key={conversation.id}>
      <ConversationRow
        brandLabel={
          conversation.brandId
            ? brandLabels.get(conversation.brandId)
            : undefined
        }
        conversation={conversation}
        isDisabled={isBusy}
        isSelected={conversation.id === selectedId}
        onPrefetch={onPrefetch}
        onSelect={handleSelect}
      />
    </li>
  );
  // A reload keeps the rows on screen; the skeleton is only for a list that
  // has nothing to show yet.
  const isListPending =
    conversations.length === 0 && (isLoading || isAccountsLoading);
  const isDmSurface = conversationType === SocialConversationType.DM;
  const syncLabel =
    conversationType === 'all'
      ? 'Sync inbox'
      : isDmSurface
        ? 'Sync direct messages'
        : 'Sync comments';
  const syncAction =
    hasSyncableAccounts && conversations.length > 0 ? (
      <Button
        ariaLabel={syncLabel}
        className="shrink-0"
        icon={<RefreshCw className="size-3.5" />}
        isDisabled={
          Boolean(writeBlockedReason) ||
          (Boolean(busyAction) && busyAction !== 'sync')
        }
        isLoading={busyAction === 'sync'}
        size={ButtonSize.MICRO}
        tooltip={writeBlockedReason ?? syncLabel}
        variant={ButtonVariant.SECONDARY}
        withWrapper={false}
        onClick={onSync}
      />
    ) : null;
  const hasUnreadConversations = conversations.some(
    (conversation) => conversation.unreadCount > 0,
  );
  const quickPlatforms: readonly SocialPlatform[] = connectedPlatforms ?? [];
  const emptyStateTitle = !hasConnectedAccounts
    ? 'Connect your social accounts'
    : conversationType === 'all'
      ? 'No conversations yet'
      : isDmSurface
        ? 'No direct messages yet'
        : 'No comments yet';
  // DMs are polled rather than pushed, so an empty DM surface is the expected
  // state until the first sync — say so instead of implying something is wrong.
  const emptyStateBody =
    writeBlockedReason ??
    (!hasConnectedAccounts
      ? 'Bring comments and direct messages from every connected channel into one place.'
      : !hasSyncableAccounts
        ? 'Your connected accounts do not support syncing this conversation type. Conversations will appear here when available.'
        : conversationType === 'all'
          ? 'Your accounts are connected. Sync now to collect the latest comments and direct messages.'
          : isDmSurface
            ? 'Direct messages are pulled in by sync. Sync now to fill this conversation list.'
            : brandFilter === 'all'
              ? 'Sync your connected accounts to pull comments into this inbox.'
              : 'No comments for this brand yet. Sync or switch brands.');
  const singleSectionLabel =
    view === 'resolved'
      ? translate('sidebar.views.resolved')
      : view === 'archived'
        ? translate('sidebar.views.archived')
        : view === 'review'
          ? translate('conversation.needsReviewCompact')
          : view === 'unread'
            ? translate('sidebar.views.unread')
            : null;
  const filterAction = (
    <MessagesFilterMenu
      accounts={accounts}
      automationState={automationState}
      brandFilter={brandFilter}
      brandOptions={brandOptions}
      conversationType={conversationType}
      credentialId={credentialId}
      defaultBrandFilter={defaultBrandFilter}
      platform={platform}
      view={view}
      onAutomationStateChange={onAutomationStateChange}
      onBrandFilterChange={onBrandFilterChange}
      onClear={onClearFilters}
      onConversationTypeChange={onConversationTypeChange}
      onCredentialIdChange={onCredentialIdChange}
      onPlatformChange={onPlatformChange}
      onViewChange={onViewChange}
    />
  );

  return (
    <nav
      aria-label={translate('sidebar.navAria')}
      className="flex h-full min-h-0 flex-col pt-1"
    >
      <div className="flex items-center justify-between gap-2 px-3 py-1.5">
        <div className="flex items-center gap-1.5">
          <Text variant="eyebrow">{translate('title')}</Text>
          {pagination.total > 0 ? (
            <span className="text-2xs tabular-nums text-muted-foreground">
              {pagination.total}
            </span>
          ) : null}
        </div>
        <div className="flex items-center gap-1">
          {onMarkAllRead && hasUnreadConversations ? (
            <Button
              ariaLabel={translate('sidebar.markAllRead')}
              icon={<CheckCheck className="size-3.5" />}
              isDisabled={
                Boolean(writeBlockedReason) ||
                (Boolean(busyAction) && busyAction !== 'mark-all-read')
              }
              isLoading={busyAction === 'mark-all-read'}
              onClick={onMarkAllRead}
              size={ButtonSize.MICRO}
              tooltip={writeBlockedReason ?? translate('sidebar.markAllRead')}
              variant={ButtonVariant.GHOST}
              withWrapper={false}
            />
          ) : null}
          {hasSyncStatus && onOpenSyncHealth ? (
            <Button
              ariaLabel={
                hasSyncIssue
                  ? translate('sidebar.syncIssuesAria')
                  : translate('sidebar.syncStatusAria')
              }
              icon={<AlertTriangle className="size-3.5" />}
              onClick={handleOpenSyncHealth}
              size={ButtonSize.MICRO}
              tooltip={
                hasSyncIssue
                  ? translate('sidebar.syncIssuesTooltip')
                  : translate('sidebar.syncStatusTooltip')
              }
              variant={
                hasSyncIssue ? ButtonVariant.WARNING : ButtonVariant.GHOST
              }
              withWrapper={false}
            />
          ) : null}
          {syncAction}
        </div>
      </div>
      <div className="px-2 pb-2">
        <SearchField
          ariaLabel={translate('sidebar.searchAria')}
          className="w-full"
          onChange={(event) => onSearchChange(event.target.value)}
          placeholder={translate('sidebar.searchPlaceholder')}
          value={search}
        >
          {filterAction}
        </SearchField>
      </div>
      {quickPlatforms.length > 0 ? (
        <div
          className="flex items-center justify-between gap-1.5 border-b border-border px-3 pb-2"
          data-testid="messages-platform-filter-bar"
        >
          <div className="flex min-w-0 items-center gap-1 overflow-x-auto scrollbar-none">
            <Toggle
              aria-label={translate('sidebar.platforms.all')}
              className="shrink-0 whitespace-nowrap"
              onPressedChange={() => onPlatformChange('all')}
              pressed={platform === 'all'}
              size="sm"
              title={translate('sidebar.platforms.all')}
              variant="outline"
            >
              {translate('sidebar.views.all')}
            </Toggle>
            {quickPlatforms.map((connectedPlatform) => {
              const isActive = platform === connectedPlatform;
              return (
                <Toggle
                  aria-label={translate(
                    `sidebar.platforms.${connectedPlatform}`,
                  )}
                  className="shrink-0"
                  key={connectedPlatform}
                  onPressedChange={(pressed) =>
                    onPlatformChange(pressed ? connectedPlatform : 'all')
                  }
                  pressed={isActive}
                  size="sm"
                  title={translate(`sidebar.platforms.${connectedPlatform}`)}
                  variant="outline"
                >
                  <PlatformBadge
                    platform={connectedPlatform}
                    showLabel={false}
                    variant="solid"
                  />
                </Toggle>
              );
            })}
          </div>
          <Toggle
            className="shrink-0 gap-1.5 whitespace-nowrap"
            onPressedChange={(pressed) =>
              onViewChange(pressed ? 'unread' : 'inbox')
            }
            pressed={view === 'unread'}
            size="sm"
            variant="outline"
          >
            <span
              aria-hidden="true"
              className="size-1.5 rounded-full bg-info"
            />
            {translate('sidebar.views.unread')}
          </Toggle>
        </div>
      ) : null}
      <div
        aria-busy={isLoading}
        className={cn(
          'scroll-fade-bottom min-h-0 flex-1 overflow-y-auto px-1.5 scrollbar-thin transition-opacity',
          isLoading && conversations.length > 0 && 'opacity-60',
        )}
      >
        {isListPending ? (
          <div className="p-4">
            <LazyLoadingFallback variant="minimal" />
          </div>
        ) : conversations.length === 0 ? (
          <div
            className="flex flex-col items-center justify-center gap-3 px-5 py-10 text-center"
            data-testid="messages-sidebar-empty"
          >
            <MessageSquare
              aria-hidden="true"
              className="size-8 text-foreground/20"
            />
            <div className="space-y-1">
              <p className="text-sm font-medium text-foreground/60">
                {emptyStateTitle}
              </p>
              <p className="text-xs leading-5 text-muted-foreground">
                {emptyStateBody}
              </p>
            </div>
            <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
              {hasSyncableAccounts ? (
                <Button
                  ariaLabel={syncLabel}
                  isDisabled={
                    Boolean(writeBlockedReason) ||
                    (Boolean(busyAction) && busyAction !== 'sync')
                  }
                  isLoading={busyAction === 'sync'}
                  onClick={onSync}
                  size={ButtonSize.SM}
                  variant={ButtonVariant.DEFAULT}
                  withWrapper={false}
                >
                  <RefreshCw aria-hidden="true" className="size-3.5" />
                  {translate('sidebar.syncNow')}
                </Button>
              ) : null}
            </div>
          </div>
        ) : singleSectionLabel ? (
          <ThreadListSection
            itemCount={conversations.length}
            key={view}
            title={singleSectionLabel}
          >
            {conversations.map(renderRow)}
          </ThreadListSection>
        ) : (
          <div className="flex flex-col gap-2">
            {groups.needsYou.length > 0 ? (
              <ThreadListSection
                itemCount={groups.needsYou.length}
                title={translate('sidebar.needsYou')}
              >
                {groups.needsYou.map(renderRow)}
              </ThreadListSection>
            ) : null}
            {groups.inbox.length > 0 ? (
              <ThreadListSection
                itemCount={groups.inbox.length}
                title={
                  view === 'all'
                    ? translate('sidebar.other')
                    : translate('sidebar.views.inbox')
                }
              >
                {groups.inbox.map(renderRow)}
              </ThreadListSection>
            ) : null}
          </div>
        )}
      </div>

      {pagination.totalPages > 1 ? (
        <PaginationStepper
          className="shrink-0 border-t border-border px-3 py-2"
          hasNext={pagination.hasNext}
          hasPrevious={pagination.hasPrevious}
          nextLabel={translate('sidebar.nextPage')}
          onNext={onNextPage}
          onPrevious={onPreviousPage}
          previousLabel={translate('sidebar.previousPage')}
          status={translate('pagination.conversationPage', {
            page: pagination.page,
            pages: pagination.totalPages,
          })}
        />
      ) : null}
    </nav>
  );
}
