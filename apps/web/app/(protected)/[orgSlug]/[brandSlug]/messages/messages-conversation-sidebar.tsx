import {
  ButtonSize,
  ButtonVariant,
  CardEmptySize,
  Platform,
  SocialConversationType,
} from '@genfeedai/contracts';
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
import { EmptyState } from '@ui/primitives/empty-state';
import { InlineMessage } from '@ui/primitives/inline-message';
import { SegmentedControl } from '@ui/primitives/segmented-control';
import { StatusDot } from '@ui/primitives/status-dot';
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
import {
  isMessagesStatusTab,
  MESSAGES_STATUS_TABS,
} from './messages-page.helpers';

export type { MessagesInboxView, MessagesSurface };

export function getParticipantLabel(
  conversation: SocialConversationModel,
  unknownSenderLabel: string,
): string {
  return (
    conversation.participantName ||
    conversation.participantHandle ||
    conversation.participantExternalId ||
    unknownSenderLabel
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
  const participantLabel = getParticipantLabel(
    conversation,
    translate('conversation.unknownSender'),
  );
  const isReadOnly = conversation.platform === Platform.TIKTOK;

  return (
    <Button
      aria-pressed={isSelected}
      ariaLabel={translate('conversation.openAria', {
        name: participantLabel,
      })}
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
        alt={translate('conversation.avatarAlt', { name: participantLabel })}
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
          {needsReview || conversation.unreadCount > 0 ? (
            <StatusDot size="xs" tone={needsReview ? 'warning' : 'info'} />
          ) : null}
          <Text className="min-w-0 flex-1 truncate" size="sm" weight="medium">
            {participantLabel}
          </Text>
          {relativeTime ? (
            <Text className="shrink-0 tabular-nums" color="muted" size="2xs">
              {relativeTime}
            </Text>
          ) : null}
        </span>
        <span className="mt-0.5 flex min-w-0 items-center gap-2">
          <Text className="min-w-0 flex-1 truncate" color="muted" size="2xs">
            {conversation.latestMessageText ||
              translate('conversation.noPreview')}
          </Text>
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
                ? translate('actions.dm')
                : translate('conversation.comment')}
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
  unreadCount,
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
      ? translate('sidebar.sync.inbox')
      : isDmSurface
        ? translate('sidebar.sync.dms')
        : translate('sidebar.sync.comments');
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
  // Nothing unread, to review, resolved or archived is normal in an inbox that
  // has conversations, so those views never claim that it has none.
  const emptyStatusView = view === 'inbox' || view === 'all' ? null : view;
  const emptyStateTitle = !hasConnectedAccounts
    ? translate('sidebar.empty.connectTitle')
    : emptyStatusView
      ? translate(`sidebar.empty.views.${emptyStatusView}.title`)
      : conversationType === 'all'
        ? translate('sidebar.empty.inboxTitle')
        : isDmSurface
          ? translate('sidebar.empty.dmsTitle')
          : translate('sidebar.empty.commentsTitle');
  // DMs are polled rather than pushed, so an empty DM surface is the expected
  // state until the first sync — say so instead of implying something is wrong.
  const emptyStateBody =
    writeBlockedReason ??
    (!hasConnectedAccounts
      ? translate('sidebar.empty.connectBody')
      : emptyStatusView
        ? translate(`sidebar.empty.views.${emptyStatusView}.body`)
        : !hasSyncableAccounts
          ? translate('sidebar.empty.unsupportedBody')
          : conversationType === 'all'
            ? translate('sidebar.empty.inboxBody')
            : isDmSurface
              ? translate('sidebar.empty.dmsBody')
              : brandFilter === 'all'
                ? translate('sidebar.empty.commentsBody')
                : translate('sidebar.empty.brandCommentsBody'));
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
            <Text className="tabular-nums" color="muted" size="2xs">
              {pagination.total}
            </Text>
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
      <div className="flex flex-col gap-2 px-2 pb-2">
        <SearchField
          ariaLabel={translate('sidebar.searchAria')}
          className="w-full"
          onChange={(event) => onSearchChange(event.target.value)}
          placeholder={translate('sidebar.searchPlaceholder')}
          value={search}
        >
          {filterAction}
        </SearchField>
        {/* ui-guard-allow:view-tabs -- the product owner approved status tabs for this header */}
        <SegmentedControl
          ariaLabel={translate('sidebar.status')}
          isFullWidth
          onValueChange={onViewChange}
          options={MESSAGES_STATUS_TABS.map((tab) => ({
            badge:
              tab === 'unread' && unreadCount > 0 ? (
                <Text className="tabular-nums" color="muted" size="2xs">
                  {unreadCount}
                </Text>
              ) : undefined,
            label: translate(`sidebar.views.${tab}`),
            value: tab,
          }))}
          value={isMessagesStatusTab(view) ? view : undefined}
        />
      </div>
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
          <EmptyState
            actions={
              hasSyncableAccounts ? (
                <Button
                  ariaLabel={syncLabel}
                  className="mt-2"
                  icon={<RefreshCw className="size-3.5" />}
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
                  {translate('sidebar.syncNow')}
                </Button>
              ) : undefined
            }
            description={emptyStateBody}
            icon={MessageSquare}
            size={CardEmptySize.SM}
            title={emptyStateTitle}
          />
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
