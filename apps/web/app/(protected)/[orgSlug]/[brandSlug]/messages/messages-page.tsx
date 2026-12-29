'use client';

import { useAgentDock } from '@contexts/ui/agent-dock-context';
import { useCurrentUser } from '@contexts/user/user-context/user-context';
import { useAgentChatStore } from '@genfeedai/agent';
import { AgentOAuthConnectMenu } from '@genfeedai/agent/components/AgentOAuthConnectMenu';
import { useBrand } from '@genfeedai/contexts/user/brand-context/brand-context';
import { getBrandEntityId } from '@genfeedai/contexts/user/brand-context/brand-context.helpers';
import {
  ButtonSize,
  ButtonVariant,
  CardGap,
  CardPadding,
  ComponentSize,
  MemberRole,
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
} from '@genfeedai/contracts/interfaces';
import { isAdsOnlyConnection } from '@genfeedai/helpers/oauth/ads-only-connection.helper';
import type { SocialMessageModel } from '@genfeedai/models/social/social-message.model';
import { useAuthedService } from '@hooks/auth/use-authed-service/use-authed-service';
import { useOrgUrl } from '@hooks/navigation/use-org-url';
import { useSettingsHref } from '@hooks/navigation/use-settings-href';
import { replaceSearchParams } from '@hooks/ui/use-selected-id-param/use-selected-id-param';
import { SocialMessagesService } from '@services/social/messages.service';
import BuyerOnly from '@ui/billing/buyer-only/BuyerOnly';
import Card from '@ui/card/Card';
import CardIcon from '@ui/card/icon/CardIcon';
import PlatformBadge from '@ui/display/platform-badge/PlatformBadge';
import LazyLoadingFallback from '@ui/loading/fallback/LazyLoadingFallback';
import PaginationStepper from '@ui/navigation/pagination/PaginationStepper';
import { Alert, AlertActions, AlertDescription } from '@ui/primitives/alert';
import { Badge } from '@ui/primitives/badge';
import { Button } from '@ui/primitives/button';
import { InlineMessage } from '@ui/primitives/inline-message';
import { MetaLine } from '@ui/typography/meta-line';
import { Text } from '@ui/typography/text';
import {
  BotMessageSquare,
  CircleCheck,
  ExternalLink,
  Flag,
  LockKeyhole,
  MessageSquare,
  RotateCcw,
  Zap,
} from 'lucide-react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useCallback, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  useMessagesUnreadCount,
  useRefreshInboxIndicators,
} from '@/components/shell/use-messages-unread-count';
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
import MessagesMessageBubble from './messages-message-bubble';
import {
  ALL_BRANDS_FILTER,
  getDirectMessageReconnectAccounts,
  isMessagesStatusTab,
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

export default function MessagesPage() {
  const translate = useTranslations('common.messages');
  const { brandSlug, href, orgHref } = useOrgUrl();
  const settingsHref = useSettingsHref();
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
  const { memberRole } = useCurrentUser();
  const canWrite = Boolean(
    scopedOrganizationId &&
      moduleAccess.isAllowed &&
      memberRole &&
      memberRole !== MemberRole.ANALYTICS &&
      memberRole !== MemberRole.SUPPORT,
  );

  const isViewOnlyMember = Boolean(
    !canWrite &&
      !settingsLoading &&
      moduleAccess.isAllowed &&
      scopedOrganizationId,
  );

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
            : isViewOnlyMember
              ? translate('conversation.viewOnlyAccess')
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
  const isSubscriptionRequired =
    !moduleAccess.isAllowed && moduleAccess.reason === 'subscription-required';
  const blockedSettingsHref = isSubscriptionRequired
    ? settingsHref(APP_ROUTES.SETTINGS.SUBSCRIPTION)
    : !moduleAccess.isAllowed && moduleAccess.reason === 'disabled'
      ? orgHref(APP_ROUTES.APPS.ORGANIZATION)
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
            !isAdsOnlyConnection(credential) &&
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
  const unreadCount = useMessagesUnreadCount(
    filters.brandFilter === ALL_BRANDS_FILTER ? undefined : filters.brandFilter,
    filters.query !== null,
  );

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
    canWrite,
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
      if (!isMessagesStatusTab(filters.inboxView)) {
        params.delete(MESSAGES_STATUS_QUERY_PARAM);
      }
    });
  }, [filters.clearFilters, filters.inboxView, selectConversation]);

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
    notice: actionNotice,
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
  // The composer reports action outcomes; without one the page has to.
  const hasComposer = Boolean(selectedConversation) && !isReadOnly;
  const pageError = loadError ?? (hasComposer ? null : actionError);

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

  const renderConversationNavPanel = (onClose?: () => void) => (
    <MessagesConversationSidebar
      accounts={filteredAccounts}
      automationState={filters.automationState}
      brandFilter={filters.brandFilter}
      brandOptions={brandOptions}
      busyAction={busyAction}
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
      onClose={onClose}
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
      unreadCount={unreadCount}
      view={filters.inboxView}
      writeBlockedReason={writeBlockedReason}
    />
  );
  const isConversationNavProjected = Boolean(
    workspaceNavPanel?.portalTargets.length,
  );
  const blockedSettingsLink = blockedSettingsHref ? (
    <Button asChild size={ButtonSize.SM} variant={ButtonVariant.LINK}>
      <Link href={blockedSettingsHref}>
        {translateModules(
          isSubscriptionRequired ? 'manageSubscription' : 'manageModules',
        )}
      </Link>
    </Button>
  ) : null;
  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden bg-background">
      <h1 className="sr-only">{translate('title')}</h1>
      {writeBlockedReason && !(isViewOnlyMember && selectedConversation) ? (
        <div className="mx-4 mt-3 shrink-0">
          <Alert data-testid="messages-module-notice" variant="info">
            <AlertDescription>
              <p>{writeBlockedReason}</p>
              {blockedHelp ? (
                <p className="mt-1 text-xs text-muted-foreground">
                  {blockedHelp}
                </p>
              ) : null}
            </AlertDescription>
            {blockedSettingsLink ? (
              <AlertActions>
                {isSubscriptionRequired ? (
                  <BuyerOnly>{blockedSettingsLink}</BuyerOnly>
                ) : (
                  blockedSettingsLink
                )}
              </AlertActions>
            ) : null}
          </Alert>
        </div>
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
        createPortal(
          renderConversationNavPanel(target.onClose),
          target.element,
          `messages-nav-${index}`,
        ),
      )}
      {pageError ? (
        <div className="mx-4 mt-3 shrink-0">
          <Alert variant="destructive">{pageError}</Alert>
        </div>
      ) : !hasComposer && actionNotice ? (
        <InlineMessage className="mx-4 mt-3 shrink-0" size="xs">
          {actionNotice}
        </InlineMessage>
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
            {renderConversationNavPanel()}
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
                        <Badge variant="secondary">
                          {translate('conversation.readSynced')}
                        </Badge>
                      ) : null}
                    </div>
                    <div className="flex flex-wrap items-baseline gap-2">
                      <h2 className="truncate text-base font-semibold text-foreground">
                        {getParticipantLabel(
                          selectedConversation,
                          translate('conversation.unknownSender'),
                        )}
                      </h2>
                      <MetaLine
                        items={[
                          selectedConversation.participantHandle
                            ? `@${selectedConversation.participantHandle.replace(LEADING_AT_PATTERN, '')}`
                            : null,
                          isDmThread ? 'Direct message' : 'Comment',
                        ]}
                        size="xs"
                      />
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-1">
                    {isAgentDockAvailable ? (
                      <Button
                        ariaLabel={translate('agent.askConversation')}
                        data-testid="messages-ask-agent"
                        icon={<BotMessageSquare className="size-4" />}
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

              <div className="scroll-fade-y min-h-0 flex-1 space-y-3 overflow-y-auto px-5 pt-4">
                {!isDmThread &&
                (selectedConversation.sourceContentTitle ||
                  selectedConversation.sourceContentUrl) ? (
                  <Card
                    className="flex flex-row items-start justify-between"
                    gap={CardGap.SM}
                    padding={CardPadding.SM}
                  >
                    <div className="min-w-0 flex-1">
                      <Text variant="eyebrow" className="mb-0.5">
                        {translate('conversation.replyingToPost')}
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
                          {translate('conversation.openExternal')}
                          <ExternalLink className="size-3.5" />
                        </a>
                      </Button>
                    ) : null}
                  </Card>
                ) : null}
                {isLoadingMessages ? (
                  <LazyLoadingFallback variant="minimal" />
                ) : messages.length === 0 ? (
                  <div className="flex h-full min-h-64 items-center justify-center text-sm text-muted-foreground">
                    {translate('empty.noMessages')}
                  </div>
                ) : (
                  messages.map((message) => (
                    <MessagesMessageBubble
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
                  <p className="text-sm text-foreground">
                    {availability.postReplyReason}
                  </p>
                </div>
              ) : (
                <MessagesReplyComposer
                  availability={availability}
                  busyAction={busyAction}
                  draft={draft}
                  error={actionError}
                  notice={actionNotice}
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
                    {translate('empty.connectAccountsBody')}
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
