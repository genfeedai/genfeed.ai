'use client';

import { useAgentDock } from '@contexts/ui/agent-dock-context';
import { useAgentChatStore } from '@genfeedai/agent';
import { AgentOAuthConnectMenu } from '@genfeedai/agent/components/AgentOAuthConnectMenu';
import { useBrand } from '@genfeedai/contexts/user/brand-context/brand-context';
import { getBrandEntityId } from '@genfeedai/contexts/user/brand-context/brand-context.helpers';
import {
  ButtonSize,
  ButtonVariant,
  ComponentSize,
  Platform,
  SocialConversationType,
} from '@genfeedai/contracts';
import {
  APP_ROUTES,
  MESSAGES_CONVERSATION_QUERY_PARAM,
  MESSAGES_STATUS_QUERY_PARAM,
  MESSAGES_TYPE_QUERY_PARAM,
  resolveOrganizationModulePresentationAccess,
} from '@genfeedai/contracts/constants';
import type {
  SocialConversationStatus,
  SocialInboxSyncRealtimeEvent,
  SocialPlatform,
} from '@genfeedai/contracts/interfaces';
import type { SocialMessageModel } from '@genfeedai/models/social/social-message.model';
import { cn } from '@helpers/formatting/cn/cn.util';
import { useAuthedService } from '@hooks/auth/use-authed-service/use-authed-service';
import { useOrgUrl } from '@hooks/navigation/use-org-url';
import { replaceSearchParams } from '@hooks/ui/use-selected-id-param/use-selected-id-param';
import { SocialMessagesService } from '@services/social/messages.service';
import CardIcon from '@ui/card/icon/CardIcon';
import PlatformBadge from '@ui/display/platform-badge/PlatformBadge';
import LazyLoadingFallback from '@ui/loading/fallback/LazyLoadingFallback';
import PaginationStepper from '@ui/navigation/pagination/PaginationStepper';
import { Alert, AlertActions, AlertDescription } from '@ui/primitives/alert';
import { Badge } from '@ui/primitives/badge';
import { Button } from '@ui/primitives/button';
import { InlineMessage } from '@ui/primitives/inline-message';
import { Text } from '@ui/typography/text';
import {
  Check,
  CircleCheck,
  ExternalLink,
  Flag,
  LinkIcon,
  LockKeyhole,
  MessageSquare,
  RotateCcw,
  Sparkles,
  X,
  Zap,
} from 'lucide-react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useCallback, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useRefreshInboxIndicators } from '@/components/shell/use-messages-unread-count';
import { useWorkspaceNavPanel } from '@/components/workspace-shell/WorkspaceNavPanelContext';
import DirectMessageReconnectNotice from '@/features/messages/components/DirectMessageReconnectNotice';
import { usePlatformOAuthConnect } from '@/hooks/auth/use-platform-oauth-connect/use-platform-oauth-connect';
import { useFeatureFlagContext } from '@/hooks/feature-flags/provider';
import type {
  MessagesInboxView,
  MessagesSurface,
} from '@/props/messages/messages-conversation-sidebar.props';
import {
  getParticipantLabel,
  MessagesConversationSidebar,
} from './messages-conversation-sidebar';
import {
  ALL_BRANDS_FILTER,
  formatMessageTime,
  getDirectMessageReconnectAccounts,
  getMessageProvenanceSummary,
  MESSAGE_CREDENTIAL_PLATFORMS,
  parseMessagesInboxView,
  parseMessagesSurface,
  STATUS_LABELS,
  STATUS_VARIANTS,
  SYNCABLE_MESSAGE_CREDENTIAL_PLATFORMS,
} from './messages-page.helpers';
import MessagesReplyComposer from './messages-reply-composer';
import { useMessagesSurfaceAdapter } from './messages-surface-adapter';
import MessagesSyncHealthModal from './messages-sync-health-modal';
import { useMessagesActions } from './use-messages-actions';
import { useMessagesConversations } from './use-messages-conversations';
import { useMessagesInboxFilters } from './use-messages-inbox-filters';

const LEADING_AT_PATTERN = /^@/;

function StatusPill({ status }: { status: string }) {
  return (
    <Badge variant={STATUS_VARIANTS[status] ?? 'secondary'}>
      {STATUS_LABELS[status] ?? status}
    </Badge>
  );
}

function MessageBubble({
  busyAction,
  canAttachReference,
  canWrite,
  isReferenced,
  message,
  onApproveDraft,
  onRejectDraft,
  onToggleReference,
}: {
  busyAction: string | null;
  canAttachReference?: boolean;
  canWrite: boolean;
  isReferenced?: boolean;
  message: SocialMessageModel;
  onApproveDraft: (messageId: string) => void;
  onRejectDraft: (messageId: string) => void;
  /** Only offered where an agent conversation can consume the reference. */
  onToggleReference?: (message: SocialMessageModel) => void;
}) {
  const translate = useTranslations('common.messages');
  const isOutbound = message.direction === 'outbound';
  const isDraft = isOutbound && message.status === 'draft';
  const provenanceSummary = getMessageProvenanceSummary(message);
  // A delivered message needs no status word; only a draft or a failure does.
  const showStatus = message.status !== 'sent' && message.status !== 'received';

  return (
    <div className={cn('flex', isOutbound ? 'justify-end' : 'justify-start')}>
      {/* ui-guard-allow:hand-built-card -- a chat bubble, aligned by direction; not a content card */}
      <div
        className={cn(
          'max-w-[78%] rounded border px-3 py-2',
          isOutbound
            ? 'border-primary/20 bg-primary/10 text-foreground'
            : 'border-border bg-tertiary text-foreground',
        )}
      >
        <Text
          as="div"
          variant="eyebrow"
          className="mb-1 flex items-center gap-2"
        >
          <span>{isOutbound ? 'Manager' : message.senderName || 'Sender'}</span>
          <span>{formatMessageTime(message.createdAt)}</span>
          {showStatus ? <span>{message.status}</span> : null}
        </Text>
        <p className="whitespace-pre-wrap text-sm leading-relaxed">
          {message.body}
        </p>
        {provenanceSummary ? (
          <p className="mt-2 text-2xs text-muted-foreground">
            {provenanceSummary}
          </p>
        ) : null}
        {isDraft ? (
          <div className="mt-3 flex flex-wrap justify-end gap-2">
            <Button
              ariaLabel={translate('actions.approve')}
              icon={<Check className="size-4" />}
              isDisabled={!canWrite || Boolean(busyAction)}
              isLoading={busyAction === `approve:${message.id}`}
              onClick={() => onApproveDraft(message.id)}
              size={ButtonSize.ICON}
              tooltip={translate('actions.approve')}
              variant={ButtonVariant.DEFAULT}
              withWrapper={false}
            />
            <Button
              ariaLabel={translate('actions.reject')}
              icon={<X className="size-4" />}
              isDisabled={!canWrite || Boolean(busyAction)}
              isLoading={busyAction === `reject:${message.id}`}
              onClick={() => onRejectDraft(message.id)}
              size={ButtonSize.ICON}
              tooltip={translate('actions.reject')}
              variant={ButtonVariant.GHOST}
              withWrapper={false}
            />
          </div>
        ) : null}
        {onToggleReference ? (
          <div className="mt-2 flex justify-end">
            <Button
              ariaLabel={
                isReferenced
                  ? translate('agent.removeMessage')
                  : translate('agent.attachMessage')
              }
              icon={<LinkIcon className="size-3.5" />}
              isDisabled={!canAttachReference}
              onClick={() => onToggleReference(message)}
              size={ButtonSize.ICON}
              tooltip={
                isReferenced
                  ? translate('agent.removeMessage')
                  : translate('agent.askMessage')
              }
              variant={
                isReferenced ? ButtonVariant.SECONDARY : ButtonVariant.GHOST
              }
              withWrapper={false}
            />
          </div>
        ) : null}
      </div>
    </div>
  );
}

export default function MessagesPage() {
  const translate = useTranslations('common.messages');
  const { brandSlug, href, orgHref } = useOrgUrl();
  const translateModules = useTranslations(
    'common.settings.organizationModules',
  );
  const {
    brandId,
    brands,
    credentialsLoading,
    isBrandScopeResolved,
    organizationId: scopedOrganizationId,
    settings,
    settingsLoading,
  } = useBrand();
  const { flags: platformFlags } = useFeatureFlagContext();
  const moduleAccess = resolveOrganizationModulePresentationAccess(
    settingsLoading ? null : settings,
    'messages',
    platformFlags,
  );
  const canWrite = Boolean(scopedOrganizationId && moduleAccess.isAllowed);
  const writeBlockedReason = canWrite
    ? undefined
    : settingsLoading
      ? translateModules('loading')
      : !moduleAccess.isAllowed && moduleAccess.reason === 'unreleased'
        ? translateModules('unreleasedTitle', {
            module: translateModules('modules.messages.label'),
          })
        : !moduleAccess.isAllowed && moduleAccess.reason === 'disabled'
          ? translateModules('disabledTitle', {
              module: translateModules('modules.messages.label'),
            })
          : !moduleAccess.isAllowed &&
              moduleAccess.reason === 'subscription-required'
            ? translateModules('subscriptionTitle', {
                module: translateModules('modules.messages.label'),
              })
            : translateModules('unavailable');
  const blockedHelp =
    !moduleAccess.isAllowed && moduleAccess.reason === 'disabled'
      ? translateModules('disabledHelp')
      : !moduleAccess.isAllowed &&
          moduleAccess.reason === 'subscription-required'
        ? translateModules('subscriptionHelp')
        : !moduleAccess.isAllowed && moduleAccess.reason === 'unreleased'
          ? translateModules('unreleasedHelp')
          : undefined;
  const blockedSettingsHref =
    !moduleAccess.isAllowed && moduleAccess.reason === 'subscription-required'
      ? orgHref(APP_ROUTES.SETTINGS.SUBSCRIPTION)
      : !moduleAccess.isAllowed && moduleAccess.reason === 'disabled'
        ? orgHref(APP_ROUTES.SETTINGS.MODULES)
        : undefined;
  const workspaceNavPanel = useWorkspaceNavPanel();
  const searchParams = useSearchParams();
  const getMessagesService = useAuthedService((token: string) =>
    SocialMessagesService.getInstance(token),
  );
  const activeThreadId = useAgentChatStore((state) => state.activeThreadId);
  const activeThread = useAgentChatStore((state) =>
    state.threads.find((thread) => thread.id === state.activeThreadId),
  );

  const routeBrandId = useMemo(() => {
    if (!brandSlug) {
      return undefined;
    }

    const routeBrand = brands.find((brand) => brand.slug === brandSlug);
    return getBrandEntityId(routeBrand) || undefined;
  }, [brandSlug, brands]);

  const brandOptions = useMemo(
    () =>
      brands
        .map((brand) => ({
          id: getBrandEntityId(brand),
          label: brand.label || brand.slug || getBrandEntityId(brand),
        }))
        .filter((brand) => Boolean(brand.id)),
    [brands],
  );

  const filters = useMessagesInboxFilters({
    brandSlug,
    initialConversationType: parseMessagesSurface(
      searchParams.get(MESSAGES_TYPE_QUERY_PARAM),
    ),
    initialInboxView: parseMessagesInboxView(
      searchParams.get(MESSAGES_STATUS_QUERY_PARAM),
    ),
    isBrandScopeResolved: isBrandScopeResolved !== false,
    routeBrandId,
  });

  const inboxBrands = useMemo(
    () =>
      filters.brandFilter === ALL_BRANDS_FILTER
        ? brands
        : brands.filter(
            (brand) => getBrandEntityId(brand) === filters.brandFilter,
          ),
    [brands, filters.brandFilter],
  );
  const connectedAccounts = useMemo(
    () =>
      inboxBrands.flatMap((brand) =>
        (brand.credentials ?? []).filter(
          (credential) =>
            credential.isConnected === true &&
            !credential.isDeleted &&
            MESSAGE_CREDENTIAL_PLATFORMS.has(
              String(credential.platform).toLowerCase() as Platform,
            ),
        ),
      ),
    [inboxBrands],
  );
  const filteredAccounts = useMemo(
    () =>
      connectedAccounts.filter(
        (credential) =>
          filters.platform === 'all' ||
          String(credential.platform).toLowerCase() === filters.platform,
      ),
    [connectedAccounts, filters.platform],
  );
  const syncCredentials = useMemo(
    () =>
      filteredAccounts.filter(
        (credential) =>
          !filters.credentialId || credential.id === filters.credentialId,
      ),
    [filteredAccounts, filters.credentialId],
  );
  const hasConnectedAccounts = connectedAccounts.length > 0;
  const connectedPlatforms = useMemo(() => {
    const seen = new Set<SocialPlatform>();
    const list: SocialPlatform[] = [];
    for (const credential of connectedAccounts) {
      const normalized = String(
        credential.platform,
      ).toLowerCase() as SocialPlatform;
      if (normalized !== Platform.UNIPILE && !seen.has(normalized)) {
        seen.add(normalized);
        list.push(normalized);
      }
    }
    return list;
  }, [connectedAccounts]);
  const markAllReadFilter = useMemo(
    () => ({
      ...(filters.brandFilter === ALL_BRANDS_FILTER
        ? { allBrands: true }
        : { brandId: filters.brandFilter }),
      ...(filters.platform !== 'all' ? { platform: filters.platform } : {}),
      ...(filters.conversationType !== 'all'
        ? { conversationType: filters.conversationType }
        : {}),
      ...(filters.credentialId ? { credentialId: filters.credentialId } : {}),
    }),
    [
      filters.brandFilter,
      filters.conversationType,
      filters.credentialId,
      filters.platform,
    ],
  );
  const [isSyncHealthOpen, setIsSyncHealthOpen] = useState(false);
  const hasSyncableAccounts = syncCredentials.some((credential) => {
    const platform = String(credential.platform).toLowerCase() as Platform;
    return (
      SYNCABLE_MESSAGE_CREDENTIAL_PLATFORMS.has(platform) &&
      (filters.conversationType !== SocialConversationType.DM ||
        platform !== Platform.YOUTUBE)
    );
  });
  const isAccountsLoading =
    credentialsLoading || isBrandScopeResolved === false;
  const connectionBrandId =
    filters.brandFilter !== ALL_BRANDS_FILTER
      ? filters.brandFilter
      : (routeBrandId ??
        (brandOptions.length === 1 ? brandOptions[0]?.id : undefined));

  // The status filter is shareable: `?status=` follows it, Inbox (the default)
  // is omitted, and the open conversation stays selected.
  const handleViewChange = useCallback(
    (view: MessagesInboxView) => {
      filters.setInboxView(view);
      replaceSearchParams((params) => {
        if (view === 'inbox') {
          params.delete(MESSAGES_STATUS_QUERY_PARAM);
        } else {
          params.set(MESSAGES_STATUS_QUERY_PARAM, view);
        }
      });
    },
    [filters.setInboxView],
  );

  const requestedConversationId =
    searchParams.get(MESSAGES_CONVERSATION_QUERY_PARAM) ?? null;

  const refreshInboxIndicators = useRefreshInboxIndicators();

  const syncResultHandlerRef = useRef<
    ((event: SocialInboxSyncRealtimeEvent) => void) | null
  >(null);
  const {
    conversationPagination,
    conversations,
    isLoadingConversations,
    isLoadingMessages,
    isRealtimeConnected,
    loadConversations,
    loadError,
    messagePagination,
    messages,
    prefetchConversation,
    refreshSelectedThread,
    selectedConversation,
    selectedId,
    setLoadError,
    selectConversation,
    setMessagePage,
  } = useMessagesConversations({
    getMessagesService,
    // The actions hook owns the notice, but it is created after this one.
    onSyncResult: (event) => syncResultHandlerRef.current?.(event),
    onUnreadStateChange: refreshInboxIndicators,
    query: filters.query,
    requestedConversationId,
    scopedOrganizationId,
  });

  const handleBrandFilterChange = useCallback(
    (value: string) => {
      filters.setBrandFilter(value);
      selectConversation(null);
    },
    [filters.setBrandFilter, selectConversation],
  );

  // The type filter is shareable, so `?type=` follows it; All is omitted.
  const handleConversationTypeChange = useCallback(
    (value: MessagesSurface) => {
      filters.setConversationType(value);
      selectConversation(null);
      replaceSearchParams((params) => {
        if (value === 'all') {
          params.delete(MESSAGES_TYPE_QUERY_PARAM);
        } else {
          params.set(MESSAGES_TYPE_QUERY_PARAM, value);
        }
      });
    },
    [filters.setConversationType, selectConversation],
  );

  const handleClearFilters = useCallback(() => {
    filters.clearFilters();
    selectConversation(null);
    replaceSearchParams((params) => {
      params.delete(MESSAGES_TYPE_QUERY_PARAM);
      params.delete(MESSAGES_STATUS_QUERY_PARAM);
    });
  }, [filters.clearFilters, selectConversation]);

  // Social references ride the dock conversation: an existing thread must be
  // bound to the conversation's brand; a new one binds to the selected brand.
  const agentDock = useAgentDock();
  const isAgentDockAvailable = agentDock?.isAvailable === true;
  const referenceBrandId = activeThreadId ? activeThread?.brandId : brandId;
  const canAttachReferences = Boolean(
    isAgentDockAvailable &&
      referenceBrandId &&
      selectedConversation?.brandId === referenceBrandId,
  );

  const {
    busyAction,
    draft,
    error: actionError,
    handleAction,
    handleApproveDraft,
    handleDraftChange,
    handleMarkAllRead,
    handleSuggestedReply,
    handleRejectDraft,
    handleStatusChange,
    handleSync,
    handleSyncResult,
    handleToggleConversationReference,
    handleToggleMessageReference,
    isConversationReferenced,
    isMessageReferenced,
    references,
    syncError,
    syncEvents,
    syncNotice,
  } = useMessagesActions({
    canAttachReferences,
    canWrite,
    conversationType: filters.conversationType,
    getMessagesService,
    isRealtimeConnected,
    loadConversations,
    markAllReadFilter,
    onInboxReadStateChange: refreshInboxIndicators,
    onLoadError: setLoadError,
    refreshSelectedThread,
    selectedConversation,
    selectedId,
    syncCredentials,
  });

  syncResultHandlerRef.current = handleSyncResult;

  const hasSyncIssue =
    Boolean(syncError) ||
    syncEvents.some((event) => event.kind === 'sync-failed');
  const hasSyncStatus = Boolean(
    syncError || syncNotice || syncEvents.length > 0,
  );

  const automationHref = useMemo(() => {
    if (!selectedConversation) {
      return href(APP_ROUTES.AUTOMATION.WORKFLOWS_NEW);
    }

    const params = new URLSearchParams({
      conversationId: selectedConversation.id,
      platform: String(selectedConversation.platform),
      source: 'messages',
      trigger: 'commentTrigger',
    });

    if (selectedConversation.sourceContentId) {
      params.set('sourceContentId', selectedConversation.sourceContentId);
    }
    if (selectedConversation.credentialId) {
      params.set('credentialId', selectedConversation.credentialId);
    }

    return href(`${APP_ROUTES.AUTOMATION.WORKFLOWS_NEW}?${params.toString()}`);
  }, [href, selectedConversation]);

  useMessagesSurfaceAdapter({ references });

  // Asking attaches the typed selector (never the message body) and opens the
  // dock; asking about something already attached only reopens the dock.
  const openAgentDock = agentDock?.open;
  const handleAskAgentAboutConversation = useCallback(() => {
    if (!isConversationReferenced) {
      handleToggleConversationReference();
    }
    openAgentDock?.();
  }, [
    handleToggleConversationReference,
    isConversationReferenced,
    openAgentDock,
  ]);
  const handleAskAgentAboutMessage = useCallback(
    (message: SocialMessageModel) => {
      const isAttaching = !isMessageReferenced(message);
      handleToggleMessageReference(message);
      if (isAttaching) {
        openAgentDock?.();
      }
    },
    [handleToggleMessageReference, isMessageReferenced, openAgentDock],
  );

  // A DM has no post or comment behind it, so the thread reads top-to-bottom
  // on its own instead of hanging off a source-content anchor.
  const isDmThread =
    selectedConversation?.conversationType === SocialConversationType.DM;
  const isTikTokReadOnly = selectedConversation?.platform === Platform.TIKTOK;
  const isReadOnly = !canWrite || isTikTokReadOnly;

  const availability = !canWrite
    ? {
        canPostReply: false,
        canSendDm: false,
        postReplyReason: writeBlockedReason,
        sendDmReason: writeBlockedReason,
      }
    : isTikTokReadOnly
      ? {
          canPostReply: false,
          canSendDm: false,
          postReplyReason: 'TikTok conversations are read-only in Genfeed',
          sendDmReason: 'TikTok conversations are read-only in Genfeed',
        }
      : (selectedConversation?.availability ?? {
          canPostReply: false,
          canSendDm: false,
          postReplyReason: 'Select a conversation before replying.',
          sendDmReason: 'Select a conversation before sending a DM.',
        });
  // In-place OAuth connect — return to this messages surface after verify.
  const handleOAuthConnect = usePlatformOAuthConnect({
    brandId: connectionBrandId ?? null,
  });
  const availableOAuthConnect = connectionBrandId
    ? handleOAuthConnect
    : undefined;
  const dmReconnectAccounts = useMemo(
    () =>
      getDirectMessageReconnectAccounts(
        connectedAccounts,
        filters.conversationType,
      ),
    [connectedAccounts, filters.conversationType],
  );
  const [reconnectingCredentialId, setReconnectingCredentialId] = useState<
    string | null
  >(null);
  const handleDmReconnect = useCallback(
    (credentialId: string) => {
      const account = dmReconnectAccounts.find(
        (candidate) => candidate.credentialId === credentialId,
      );
      setReconnectingCredentialId(credentialId);
      // The hook logs the failure; release the button so the user can retry.
      handleOAuthConnect(Platform.TWITTER, {
        brandId: account?.brandId,
        credentialId,
      }).catch(() => setReconnectingCredentialId(null));
    },
    [dmReconnectAccounts, handleOAuthConnect],
  );

  const conversationNavPanel = (
    <MessagesConversationSidebar
      onOAuthConnect={availableOAuthConnect}
      accounts={filteredAccounts}
      automationState={filters.automationState}
      brandFilter={filters.brandFilter}
      brandOptions={brandOptions}
      busyAction={busyAction}
      connectedPlatforms={connectedPlatforms}
      conversations={conversations}
      conversationType={filters.conversationType}
      credentialId={filters.credentialId}
      defaultBrandFilter={routeBrandId ?? ALL_BRANDS_FILTER}
      hasConnectedAccounts={hasConnectedAccounts}
      hasSyncableAccounts={hasSyncableAccounts}
      hasSyncIssue={hasSyncIssue}
      hasSyncStatus={hasSyncStatus}
      isAccountsLoading={isAccountsLoading}
      isLoading={isLoadingConversations}
      onAutomationStateChange={filters.setAutomationState}
      onBrandFilterChange={handleBrandFilterChange}
      onClearFilters={handleClearFilters}
      onConversationTypeChange={handleConversationTypeChange}
      onCredentialIdChange={filters.setCredentialId}
      onMarkAllRead={handleMarkAllRead}
      onNextPage={() => filters.stepConversationPage(1)}
      onOpenSyncHealth={() => setIsSyncHealthOpen(true)}
      onPlatformChange={filters.setPlatform}
      onPrefetch={prefetchConversation}
      onPreviousPage={() => filters.stepConversationPage(-1)}
      onSearchChange={filters.setSearch}
      onSelect={selectConversation}
      onSync={handleSync}
      onViewChange={handleViewChange}
      pagination={conversationPagination}
      platform={filters.platform}
      search={filters.search}
      selectedId={selectedId}
      view={filters.inboxView}
      writeBlockedReason={writeBlockedReason}
    />
  );
  const isConversationNavProjected = Boolean(
    workspaceNavPanel?.portalTargets.length,
  );
  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden bg-background">
      <h1 className="sr-only">{translate('title')}</h1>
      {writeBlockedReason ? (
        <Alert
          className="mx-4 mt-3 shrink-0"
          data-testid="messages-module-notice"
          variant="info"
        >
          <AlertDescription>
            <p>{writeBlockedReason}</p>
            {blockedHelp ? (
              <p className="mt-1 text-xs text-muted-foreground">
                {blockedHelp}
              </p>
            ) : null}
          </AlertDescription>
          {blockedSettingsHref ? (
            <AlertActions>
              <Button asChild size={ButtonSize.SM} variant={ButtonVariant.LINK}>
                <Link href={blockedSettingsHref}>
                  {translateModules(
                    !moduleAccess.isAllowed &&
                      moduleAccess.reason === 'subscription-required'
                      ? 'manageSubscription'
                      : 'manageModules',
                  )}
                </Link>
              </Button>
            </AlertActions>
          ) : null}
        </Alert>
      ) : null}
      {dmReconnectAccounts.length > 0 ? (
        <div className="mx-4 mt-3 shrink-0">
          <DirectMessageReconnectNotice
            accounts={dmReconnectAccounts}
            isDisabled={!canWrite}
            onReconnect={handleDmReconnect}
            reconnectingCredentialId={reconnectingCredentialId}
          />
        </div>
      ) : null}
      {workspaceNavPanel?.portalTargets.map((target, index) =>
        createPortal(conversationNavPanel, target, `messages-nav-${index}`),
      )}
      {loadError ? (
        <Alert className="mx-4 mt-3 shrink-0" variant="destructive">
          {loadError}
        </Alert>
      ) : null}
      <MessagesSyncHealthModal
        isOpen={isSyncHealthOpen}
        isSyncing={busyAction === 'sync'}
        onClose={() => setIsSyncHealthOpen(false)}
        onSync={handleSync}
        syncError={syncError}
        syncEvents={syncEvents}
        syncNotice={syncNotice}
      />

      <div
        className="flex min-h-0 flex-1 overflow-hidden"
        data-testid="messages-surface-layout"
      >
        {!isConversationNavProjected ? (
          <div className="w-[20rem] shrink-0 border-r border-border">
            {conversationNavPanel}
          </div>
        ) : null}

        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          {selectedConversation ? (
            <>
              <div className="border-b border-border px-5 py-4">
                <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
                  <div className="min-w-0">
                    <div className="mb-2 flex flex-wrap items-center gap-2">
                      <PlatformBadge
                        platform={selectedConversation.platform}
                        size={ComponentSize.SM}
                      />
                      <StatusPill status={selectedConversation.status} />
                      {isReadOnly ? (
                        <Badge
                          icon={<LockKeyhole className="size-3.5" />}
                          variant="warning"
                        >
                          {translate('conversation.readOnly')}
                        </Badge>
                      ) : null}
                      {selectedConversation.needsReview ? (
                        <Badge variant="warning">
                          {translate('conversation.review')}
                        </Badge>
                      ) : null}
                      {isDmThread &&
                      selectedConversation.platform === Platform.INSTAGRAM ? (
                        <Badge variant="secondary">Read synced</Badge>
                      ) : null}
                    </div>
                    <div className="flex flex-wrap items-baseline gap-2">
                      <h2 className="truncate text-base font-semibold text-foreground">
                        {getParticipantLabel(selectedConversation)}
                      </h2>
                      <span className="text-xs text-muted-foreground">
                        {selectedConversation.participantHandle
                          ? `@${selectedConversation.participantHandle.replace(LEADING_AT_PATTERN, '')} · `
                          : ''}
                        {isDmThread ? 'Direct message' : 'Comment'}
                      </span>
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-1">
                    {isAgentDockAvailable ? (
                      <Button
                        ariaLabel={translate('agent.askConversation')}
                        data-testid="messages-ask-agent"
                        icon={<Sparkles className="size-4" />}
                        isDisabled={!canAttachReferences}
                        onClick={handleAskAgentAboutConversation}
                        size={ButtonSize.ICON}
                        tooltip={translate('agent.askConversation')}
                        variant={ButtonVariant.GHOST}
                        withWrapper={false}
                      />
                    ) : null}
                    <Button
                      ariaLabel={translate('actions.automation')}
                      asChild
                      size={ButtonSize.ICON}
                      tooltip={translate('actions.automation')}
                      variant={ButtonVariant.GHOST}
                      withWrapper={false}
                    >
                      <Link href={automationHref}>
                        <Zap className="size-4" />
                      </Link>
                    </Button>
                    {selectedConversation.status === 'resolved' ? (
                      <Button
                        ariaLabel={translate('actions.reopen')}
                        icon={<RotateCcw className="size-4" />}
                        isDisabled={!canWrite || Boolean(busyAction)}
                        isLoading={busyAction === 'status'}
                        onClick={() =>
                          handleStatusChange(
                            'open' satisfies SocialConversationStatus,
                          )
                        }
                        size={ButtonSize.ICON}
                        tooltip={translate('actions.reopen')}
                        variant={ButtonVariant.GHOST}
                        withWrapper={false}
                      />
                    ) : (
                      <Button
                        ariaLabel={translate('actions.resolve')}
                        icon={<CircleCheck className="size-4" />}
                        isDisabled={!canWrite || Boolean(busyAction)}
                        isLoading={busyAction === 'status'}
                        onClick={() =>
                          handleStatusChange(
                            'resolved' satisfies SocialConversationStatus,
                          )
                        }
                        size={ButtonSize.ICON}
                        tooltip={translate('actions.resolve')}
                        variant={ButtonVariant.GHOST}
                        withWrapper={false}
                      />
                    )}
                    {selectedConversation.status !== 'needs_review' ? (
                      <Button
                        ariaLabel={translate('conversation.needsReview')}
                        icon={<Flag className="size-4" />}
                        isDisabled={!canWrite || Boolean(busyAction)}
                        isLoading={busyAction === 'status'}
                        onClick={() =>
                          handleStatusChange(
                            'needs_review' satisfies SocialConversationStatus,
                          )
                        }
                        size={ButtonSize.ICON}
                        tooltip={translate('conversation.needsReview')}
                        variant={ButtonVariant.GHOST}
                        withWrapper={false}
                      />
                    ) : null}
                  </div>
                </div>
              </div>

              <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-5 py-4">
                {!isDmThread &&
                (selectedConversation.sourceContentTitle ||
                  selectedConversation.sourceContentUrl) ? (
                  <div className="flex items-start justify-between gap-3 rounded-lg border border-border bg-card px-3.5 py-2.5">
                    <div className="min-w-0 flex-1">
                      <Text variant="eyebrow" className="mb-0.5">
                        Replying to post
                      </Text>
                      <p className="line-clamp-2 text-xs text-muted-foreground">
                        {selectedConversation.sourceContentTitle ||
                          selectedConversation.sourceContentUrl}
                      </p>
                    </div>
                    {selectedConversation.sourceContentUrl ? (
                      <Button
                        asChild
                        className="shrink-0"
                        size={ButtonSize.XS}
                        variant={ButtonVariant.SECONDARY}
                        withWrapper={false}
                      >
                        <a
                          href={selectedConversation.sourceContentUrl}
                          rel="noreferrer"
                          target="_blank"
                        >
                          Open
                          <ExternalLink className="size-3" />
                        </a>
                      </Button>
                    ) : null}
                  </div>
                ) : null}
                {isLoadingMessages ? (
                  <LazyLoadingFallback variant="minimal" />
                ) : messages.length === 0 ? (
                  <div className="flex h-full min-h-64 items-center justify-center text-sm text-muted-foreground">
                    {translate('empty.noMessages')}
                  </div>
                ) : (
                  messages.map((message) => (
                    <MessageBubble
                      busyAction={busyAction}
                      canAttachReference={canAttachReferences}
                      isReferenced={isMessageReferenced(message)}
                      key={message.id}
                      message={message}
                      onApproveDraft={handleApproveDraft}
                      onRejectDraft={handleRejectDraft}
                      canWrite={canWrite}
                      onToggleReference={
                        isAgentDockAvailable
                          ? handleAskAgentAboutMessage
                          : undefined
                      }
                    />
                  ))
                )}
                {messagePagination.totalPages > 1 ? (
                  <PaginationStepper
                    className="pt-3"
                    hasNext={messagePagination.hasNext}
                    hasPrevious={messagePagination.hasPrevious}
                    nextLabel="Next messages page"
                    onNext={() => setMessagePage((page) => page + 1)}
                    onPrevious={() =>
                      setMessagePage((page) => Math.max(1, page - 1))
                    }
                    previousLabel="Previous messages page"
                    status={translate('pagination.messagePage', {
                      page: messagePagination.page,
                      pages: messagePagination.totalPages,
                    })}
                  />
                ) : null}
              </div>

              {isReadOnly ? (
                <div
                  className="flex shrink-0 items-center gap-3 bg-card px-5 py-4"
                  data-testid="messages-read-only-notice"
                >
                  <CardIcon
                    tone="warning"
                    size="md"
                    isBordered
                    icon={LockKeyhole}
                  />
                  <div>
                    <p className="text-sm font-medium text-foreground">
                      {translate('conversation.readOnly')}
                    </p>
                    <p className="mt-0.5 text-xs text-muted-foreground">
                      {availability.postReplyReason}
                    </p>
                  </div>
                </div>
              ) : (
                <MessagesReplyComposer
                  availability={availability}
                  busyAction={busyAction}
                  draft={draft}
                  error={actionError}
                  onAction={handleAction}
                  onDraftChange={handleDraftChange}
                  onSuggestedReply={handleSuggestedReply}
                />
              )}
            </>
          ) : (
            <div
              className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 px-6 text-center"
              data-testid="messages-empty-state"
            >
              <MessageSquare
                aria-hidden="true"
                className="size-10 text-gray-800"
              />
              <div className="space-y-1">
                <p className="text-sm font-medium text-muted-foreground">
                  {hasConnectedAccounts
                    ? 'Select a conversation'
                    : 'Connect accounts to start your inbox'}
                </p>
                {hasConnectedAccounts ? null : (
                  <p className="max-w-sm text-xs leading-5 text-muted-foreground">
                    Comments and direct messages from your connected social
                    channels will appear in the conversation list.
                  </p>
                )}
              </div>
              {!hasConnectedAccounts && availableOAuthConnect ? (
                <AgentOAuthConnectMenu
                  hideIcon
                  onOAuthConnect={availableOAuthConnect}
                  triggerLabel="Connect accounts"
                  triggerSize={ButtonSize.SM}
                  triggerVariant={ButtonVariant.DEFAULT}
                />
              ) : null}
              {!hasConnectedAccounts && !availableOAuthConnect ? (
                <InlineMessage
                  className="leading-4"
                  role="none"
                  size="xs"
                  tone="warning"
                >
                  {translate('empty.chooseBrandToConnect')}
                </InlineMessage>
              ) : null}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
