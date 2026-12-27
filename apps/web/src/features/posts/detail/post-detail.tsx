'use client';

import {
  ContextSidebarPanel,
  useContextSidebar,
} from '@contexts/ui/context-sidebar-context';
import { useBrand } from '@contexts/user/brand-context/brand-context';
import { usePostRepurposeModal } from '@genfeedai/contexts/providers/global-modals/global-modals.hooks';
import { useRegisterBreadcrumbLeaf } from '@genfeedai/contexts/ui/breadcrumb-leaf-context';
import {
  ButtonSize,
  ButtonVariant,
  CredentialPlatform,
  normalizeReviewDecision,
  PageScope,
  PostRepurposeMode,
} from '@genfeedai/contracts';
import { isProviderDraftDelivered } from '@genfeedai/contracts/api-types/contracts/scheduler.contract';
import {
  APP_ROUTES,
  createPublishingApprovalsRoute,
  getPostEditCapability,
  isPostTextEditableOnPlatform,
  needsLiveCheck,
} from '@genfeedai/contracts/constants';
import type { IPost } from '@genfeedai/contracts/interfaces';
import { toConnectedAccount } from '@genfeedai/helpers/publisher/connected-account.helper';
import { useSettingsModalHref } from '@genfeedai/hooks/navigation/use-settings-href';
import {
  getPostsPlatformLabel,
  getPublishingPostHref,
} from '@helpers/content/posts.helper';
import { stripHtmlToPlainText } from '@helpers/security/strip-html.helper';
import { useOrgUrl } from '@hooks/navigation/use-org-url';
import { SkeletonCard } from '@ui/display/skeleton/skeleton';
import { Button } from '@ui/primitives/button';
import { InlineMessage } from '@ui/primitives/inline-message';
import {
  buildSourcePostVariationsHref,
  isSourcePostVariationPlatform,
} from '@utils/url/desktop-loop-url.util';
import { ExternalLink } from 'lucide-react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { type ReactNode, useCallback, useMemo, useRef, useState } from 'react';
import TargetPreview from '@/components/previews/TargetPreview';
import RecordFactLine from '@/components/record-detail/RecordFactLine';
import PostDetailSidebar from '@/features/posts/components/posts/post-detail-sidebar/PostDetailSidebar';
import PostDetailComments, {
  type PostDetailComment,
} from '@/features/posts/detail/components/PostDetailComments';
import PostDetailContent from '@/features/posts/detail/components/PostDetailContent';
import PostDetailHeader from '@/features/posts/detail/components/PostDetailHeader';
import PostDetailNeedsYou from '@/features/posts/detail/components/PostDetailNeedsYou';
import PostDetailPublished from '@/features/posts/detail/components/PostDetailPublished';
import PostDetailSkeleton from '@/features/posts/detail/components/PostDetailSkeleton';
import PostDetailThreadPreview from '@/features/posts/detail/components/PostDetailThreadPreview';
import PostDetailUnavailable from '@/features/posts/detail/components/PostDetailUnavailable';
import TikTokDeliveryDialog, {
  type TikTokDeliveryChoice,
} from '@/features/posts/detail/components/TikTokDeliveryDialog';
import { buildPostDetailFacts } from '@/features/posts/detail/post-detail-facts.helper';
import {
  buildPostMedia,
  buildPostTargetPreview,
} from '@/features/posts/detail/post-detail-preview.helpers';
import { needsTikTokDeliveryChoice } from '@/features/posts/detail/tiktok-delivery.helper';
import { usePostAgent } from '@/features/posts/hooks/use-post-agent/use-post-agent';
import { usePostDetail } from '@/features/posts/hooks/use-post-detail/use-post-detail';
import { usePostDetailFailedTargets } from '@/features/posts/hooks/use-post-detail/use-post-detail-failed-targets';
import { usePostTranslation } from '@/features/posts/hooks/use-post-translation/use-post-translation';
import { useProviderDraftLabel } from '@/features/posts/shared/use-provider-draft-label';
import type {
  PostReviewSummary,
  PostSidebarPublishedPage,
} from '@/props/components/post-detail-sidebar.props';
import DraftFeedback from './components/DraftFeedback';

const PUBLISHING_ROUTE_SEGMENT = 'publishing';

export interface PostDetailProps {
  postId: string;
  scope: PageScope;
  /**
   * `page` is the full editor. `sidebar` is the compact detail shown in the
   * shell's right context sidebar when a row is selected in a list.
   */
  presentation?: 'page' | 'sidebar';
  /** Sidebar presentation only: called when the sidebar is closed. */
  onClose?: () => void;
  /**
   * When set, sidebar meta (schedule, quality, SEO, …) is handed to the host
   * (e.g. workspace Context rail) instead of rendering inline beside content.
   */
  renderContextSidebar?: (
    sidebar: ReactNode,
    contextLabel: string,
  ) => ReactNode;
}

export default function PostDetail({
  postId,
  scope,
  presentation = 'page',
  onClose,
  renderContextSidebar,
}: PostDetailProps) {
  const router = useRouter();
  const { href } = useOrgUrl();
  const { openPostRepurposeModal } = usePostRepurposeModal();
  const { openPostTranslation } = usePostTranslation();
  // A side panel closes over its list once the post is deleted; the full
  // page has nothing to show and leaves for Publishing.
  const hookData = usePostDetail({
    onDeleted: presentation === 'sidebar' ? onClose : undefined,
    postId,
    scope,
  });
  const translate = useTranslations('pages.posts.detail');
  const translateInspector = useTranslations('ui.postDetailInspector');
  const providerDraftLabel = useProviderDraftLabel();
  const postsListHref =
    scope === PageScope.SUPERADMIN
      ? APP_ROUTES.ADMIN.CONTENT.POSTS
      : href(APP_ROUTES.PUBLISHING.POSTS);

  const {
    post,
    sortedChildren,
    isLoading,
    error,
    credential,
    viewMode,
    focusedPostId,
    labelDraft,
    descriptionDraft,
    childDescriptions,
    scheduleDraft,
    selectedIngredients,
    isPublishBlocked,
    isSavingDescription,
    isSavingSchedule,
    isSavingIngredients,
    enhancingPostId,
    isTogglingGrok,
    isTogglingFirstComment,
    isExpandingToThread,
    isPublished,
    analyticsStats,
    carouselValidation,
    canAddThread,
    canAddFirstComment,
    firstCommentPost,
    isLastChildGrokTweet,
    hasChildren,
    publishedDisplay,
    isContentDirty,
    isScheduleDirty,
    draggedPostId,
    dragOverDividerIndex,
    handleContentSave,
    handleScheduleSave,
    handleApproveHeld,
    handlePublishNow,
    handleRetryPublish,
    handlePublishViaTikTokApp,
    handleAddReply,
    handleAddThreadPosts,
    handleDraftThread,
    handleSetGrokQuestion,
    handleDeletePost,
    handleAnswerLiveCheck,
    handleEditOnPlatform,
    handleDeleteChild,
    handleChangeMedia,
    handleSelectMedia,
    handleGenerateIllustration,
    handleQuickAction,
    handlePerTweetEnhance,
    handleDragStart,
    handleDragEnd,
    handleDrop,
    handleToggleGrokFeedback,
    handleToggleFirstComment,
    handleUpdateChild,
    handleExpandToThread,
    setViewMode,
    setFocusedPostId,
    setLabelDraft,
    setDescriptionDraft,
    setChildDescription,
    setScheduleDraft,
    setDragOverDividerIndex,
    autoSaveRefs,
    performAutoSaveForPost,
    getPostsService,
    notificationsService,
    refreshPost,
    updateActivePost,
  } = hookData;
  useRegisterBreadcrumbLeaf(
    postId,
    presentation === 'page' && post?.id === postId
      ? stripHtmlToPlainText(post.label).trim() ||
          stripHtmlToPlainText(post.description)
      : undefined,
  );
  const pathname = usePathname();
  // The editor page and a post selected on a Publishing list hand the agent
  // this post. Elsewhere (Library, Analytics) the page's own surface keeps it.
  const isAgentSubject =
    presentation === 'page' ||
    pathname.split('/').includes(PUBLISHING_ROUTE_SEGMENT);
  const applyAgentText = useCallback(
    (html: string) => {
      if (post) {
        autoSaveRefs.currentDescriptions.current.set(post.id, html);
      }
      setDescriptionDraft(html);
    },
    [autoSaveRefs, post, setDescriptionDraft],
  );
  const { onAskAgent } = usePostAgent({
    descriptionDraft,
    isEnabled: isAgentSubject && scope === PageScope.PUBLISHING,
    labelDraft,
    onApplyText: applyAgentText,
    post,
  });
  const [isScoringSeo, setIsScoringSeo] = useState(false);
  const [isTikTokPublishingReady, setIsTikTokPublishingReady] = useState(false);
  // Each release action waits for draft writes. Block repeat clicks immediately.
  const isPublishInFlightRef = useRef(false);
  const guardTikTokPublish = useCallback(
    (action: () => Promise<void>) => {
      return async () => {
        if (isPublishInFlightRef.current) {
          return;
        }
        if (
          post?.platform === CredentialPlatform.TIKTOK &&
          !isTikTokPublishingReady
        ) {
          notificationsService.error(
            'Review and save the TikTok publishing settings before posting.',
          );
          return;
        }
        isPublishInFlightRef.current = true;
        try {
          await action();
        } finally {
          isPublishInFlightRef.current = false;
        }
      };
    },
    [isTikTokPublishingReady, notificationsService, post?.platform],
  );
  const platformEditCapability = post
    ? getPostEditCapability(post.platform)
    : null;

  const publishNow = useMemo(
    () => guardTikTokPublish(handlePublishNow),
    [guardTikTokPublish, handlePublishNow],
  );
  const publishViaTikTokApp = useMemo(
    () => guardTikTokPublish(handlePublishViaTikTokApp),
    [guardTikTokPublish, handlePublishViaTikTokApp],
  );
  const saveSchedule = useMemo(
    () => guardTikTokPublish(handleScheduleSave),
    [guardTikTokPublish, handleScheduleSave],
  );
  const { failedTargets, retryingTargetId, retryTarget } =
    usePostDetailFailedTargets(post);
  const [isDeliveryDialogOpen, setIsDeliveryDialogOpen] = useState(false);
  // A failed TikTok video that has not recorded Inbox delivery asks how it
  // should go out; every other retry runs as before.
  const retryPublish = useCallback(() => {
    if (post && needsTikTokDeliveryChoice(post)) {
      setIsDeliveryDialogOpen(true);
      return;
    }
    void handleRetryPublish();
  }, [handleRetryPublish, post]);
  const chooseDelivery = useCallback(
    (choice: TikTokDeliveryChoice) => {
      setIsDeliveryDialogOpen(false);
      if (choice === 'inbox') {
        void publishViaTikTokApp();
        return;
      }
      void handleRetryPublish();
    },
    [handleRetryPublish, publishViaTikTokApp],
  );
  const deliveryDialog = (
    <TikTokDeliveryDialog
      isOpen={isDeliveryDialogOpen}
      onChoose={chooseDelivery}
      onOpenChange={setIsDeliveryDialogOpen}
    />
  );
  const contextSidebar = useContextSidebar();
  const isStandalonePage = presentation === 'page' && !renderContextSidebar;
  const reviewSummary: PostReviewSummary | undefined = post
    ? {
        generationId: (post as { generationId?: string }).generationId,
        promptUsed: (post as { promptUsed?: string }).promptUsed,
        reviewTurboRunId: (post as { reviewTurboRunId?: string })
          .reviewTurboRunId,
        reviewDecision: normalizeReviewDecision(post.reviewDecision),
        reviewEvents: post.reviewEvents,
        reviewedAt: (post as { reviewedAt?: string }).reviewedAt,
        reviewFeedback: (post as { reviewFeedback?: string }).reviewFeedback,
        reviewItemId: (post as { reviewItemId?: string }).reviewItemId,
        sourceActionId: (post as { sourceActionId?: string }).sourceActionId,
        sourceWorkflowId: (post as { sourceWorkflowId?: string })
          .sourceWorkflowId,
        sourceWorkflowName: (post as { sourceWorkflowName?: string })
          .sourceWorkflowName,
      }
    : undefined;

  // Published-post variations use the same setup and review path as Discovery.
  const remixHref =
    post?.platform && isSourcePostVariationPlatform(post.platform)
      ? href(
          buildSourcePostVariationsHref({
            platform: post.platform,
            postId: post.id,
          }),
        )
      : undefined;

  const handleTranslate = useCallback(() => {
    if (post) {
      openPostTranslation(post);
    }
  }, [openPostTranslation, post]);

  // Handler for repurposing the post to another channel (#2588)
  const handleRepurpose = useCallback(() => {
    if (!post) {
      return;
    }

    openPostRepurposeModal(
      { id: post.id, label: post.label, platform: post.platform },
      async (platform, mode) => {
        try {
          const service = await getPostsService();
          const draft = await service.repurpose(post.id, { mode, platform });
          if (mode === PostRepurposeMode.AGENT) {
            notificationsService.success(
              'Rewritten draft sent to the review queue',
            );
            router.push(
              href(
                createPublishingApprovalsRoute({
                  run: draft.reviewTurboRunId,
                  filter: draft.reviewTurboRunId ? 'ready' : undefined,
                }),
              ),
            );
          } else {
            notificationsService.success('Repurposed draft created');
            router.push(href(getPublishingPostHref(draft.id)));
          }
        } catch (error) {
          notificationsService.error('Failed to repurpose post');
          throw error;
        }
      },
    );
  }, [
    post,
    openPostRepurposeModal,
    getPostsService,
    notificationsService,
    router,
    href,
  ]);

  // Handler for duplicating a post (create copy as draft)
  const handleDuplicate = useCallback(async () => {
    if (!post) {
      return;
    }
    try {
      const service = await getPostsService();
      const duplicated = await service.duplicate(post.id);
      notificationsService.success('Post duplicated as draft');
      router.push(href(getPublishingPostHref(duplicated.id)));
    } catch {
      notificationsService.error('Failed to duplicate post');
    }
  }, [post, getPostsService, notificationsService, router, href]);

  const [isUpdatingProfileVisibility, setIsUpdatingProfileVisibility] =
    useState(false);
  const handleHiddenFromProfileChange = useCallback(
    async (isHidden: boolean) => {
      if (!post || isUpdatingProfileVisibility) {
        return;
      }

      setIsUpdatingProfileVisibility(true);

      try {
        const service = await getPostsService();
        await service.patch(post.id, { isHiddenFromProfile: isHidden });
        await refreshPost();
        notificationsService.success(
          isHidden
            ? 'Post hidden from your public profile'
            : 'Post shown on your public profile',
        );
      } catch {
        notificationsService.error('Failed to update profile visibility');
      } finally {
        setIsUpdatingProfileVisibility(false);
      }
    },
    [
      post,
      isUpdatingProfileVisibility,
      getPostsService,
      refreshPost,
      notificationsService,
    ],
  );

  const handleScoreSeo = useCallback(async () => {
    if (!post || isScoringSeo || isContentDirty) {
      return;
    }

    setIsScoringSeo(true);

    try {
      const service = await getPostsService();
      await service.scoreSeo(post.id);
      await refreshPost();
      notificationsService.success('SEO score updated');
    } catch {
      notificationsService.error('Failed to score SEO');
    } finally {
      setIsScoringSeo(false);
    }
  }, [
    post,
    isScoringSeo,
    isContentDirty,
    getPostsService,
    refreshPost,
    notificationsService,
  ]);

  const isPagePresentation = presentation === 'page';
  const wrapperClassName = isPagePresentation
    ? 'container mx-auto flex flex-1 flex-col p-6'
    : '';

  const handleScheduleChange = useCallback(
    (value: typeof scheduleDraft) => {
      setScheduleDraft(value);
    },
    [setScheduleDraft],
  );

  // The thread as each platform renders it. Shown in the sidebar's Preview tab
  // while composing, and in the page body once the post is published.
  const threadPreview = useMemo(() => {
    if (!post || !isStandalonePage) {
      return undefined;
    }
    const childText = (child: IPost) =>
      stripHtmlToPlainText(
        childDescriptions.get(child.id) ?? child.description ?? '',
      );
    // A published post's comments nest under it (`publishedComments`), so the
    // preview is the post alone.
    const replies = isPublished
      ? []
      : sortedChildren
          .filter((child) => child.id !== firstCommentPost?.id)
          .map((child) => ({
            caption: childText(child),
            id: child.id,
            media: buildPostMedia(child),
          }));
    const preview = buildPostTargetPreview(
      {
        ...post,
        description: descriptionDraft,
        ingredients: selectedIngredients,
        label: labelDraft,
      },
      descriptionDraft,
      credential,
      isPublished || !firstCommentPost ? '' : childText(firstCommentPost),
    );
    return preview ? (
      <PostDetailThreadPreview preview={preview} replies={replies} />
    ) : (
      <p className="text-sm text-muted-foreground">
        {translate('choosePlatform')}
      </p>
    );
  }, [
    childDescriptions,
    credential,
    descriptionDraft,
    firstCommentPost,
    isPublished,
    isStandalonePage,
    labelDraft,
    post,
    selectedIngredients,
    sortedChildren,
    translate,
  ]);

  // What a published post's thread replies and first comment look like under it.
  const publishedComments = useMemo<PostDetailComment[]>(
    () =>
      sortedChildren
        .map((child) => ({
          date: child.publicationDate ?? child.createdAt,
          id: child.id,
          kind:
            child.id === firstCommentPost?.id
              ? ('first-comment' as const)
              : ('reply' as const),
          text: stripHtmlToPlainText(
            childDescriptions.get(child.id) ?? child.description ?? '',
          ),
        }))
        .filter((comment) => comment.text.trim().length > 0),
    [childDescriptions, firstCommentPost, sortedChildren],
  );

  const editorHref = href(getPublishingPostHref(postId));
  const connectChannelHref = useSettingsModalHref()('brand/accounts');

  // A draft with no channel can be pointed at any connected account of the
  // brand; the server resolves the platform from the account.
  const { credentials } = useBrand();
  const channelOptions = useMemo(
    () => credentials.filter((item) => item.isConnected !== false),
    [credentials],
  );
  const selectChannel = useCallback(
    async (credentialId: string) => {
      await updateActivePost(
        { credentialId },
        translateInspector('channelSet'),
      );
      await refreshPost();
    },
    [refreshPost, translateInspector, updateActivePost],
  );

  // On a published post's own page the inspector holds the post's details.
  const publishedPage = useMemo<PostSidebarPublishedPage | undefined>(
    () =>
      isStandalonePage && isPublished && post
        ? {
            isHiddenFromProfile: Boolean(post.isHiddenFromProfile),
            isUpdatingProfileVisibility,
            onHiddenFromProfileChange: (isHidden) =>
              void handleHiddenFromProfileChange(isHidden),
            platformEdit:
              platformEditCapability &&
              post.externalId &&
              !post.removedFromPlatformAt
                ? {
                    description: post.description ?? '',
                    hasTitle: platformEditCapability.title,
                    isTextEditable: isPostTextEditableOnPlatform(
                      post.platform,
                      post.externalId,
                    ),
                    label: post.label ?? '',
                    onSave: handleEditOnPlatform,
                    platformLabel: getPostsPlatformLabel(
                      post.platform ?? 'all',
                    ),
                  }
                : undefined,
          }
        : undefined,
    [
      handleEditOnPlatform,
      handleHiddenFromProfileChange,
      isPublished,
      isStandalonePage,
      isUpdatingProfileVisibility,
      platformEditCapability,
      post,
    ],
  );

  // Stable node for workspace Context adapter registration — rebuilding this
  // JSX every keystroke was thrashing parent memos. Hooks stay above early returns.
  const sidebar = useMemo(() => {
    if (!post) {
      return null;
    }
    const targetPreview = buildPostTargetPreview(
      post,
      descriptionDraft,
      credential,
    );
    // The panel and the page body show the post as one platform renders it;
    // the standalone inspector shows the whole thread. A published post drops
    // the preview: its link to the live post is the Published tab.
    const preview = isPublished ? undefined : isStandalonePage ? (
      threadPreview
    ) : targetPreview ? (
      <TargetPreview
        {...targetPreview}
        hasAccountLinks
        presentation={presentation === 'sidebar' ? 'compact' : 'full'}
      />
    ) : undefined;
    return (
      <PostDetailSidebar
        publishedPage={publishedPage}
        onAnswerLiveCheck={handleAnswerLiveCheck}
        preview={preview}
        {...(presentation === 'sidebar'
          ? {
              headerAction: (
                <Button
                  asChild
                  ariaLabel={translate('openEditor')}
                  size={ButtonSize.ICON}
                  tooltip={translate('openEditor')}
                  variant={ButtonVariant.GHOST}
                  withWrapper={false}
                >
                  <Link href={editorHref}>
                    <ExternalLink className="size-4" />
                  </Link>
                </Button>
              ),
            }
          : {})}
        post={post}
        credential={credential}
        scheduleDraft={scheduleDraft}
        isPublishBlocked={isPublishBlocked}
        connectChannelHref={connectChannelHref}
        channelOptions={channelOptions}
        onSelectChannel={selectChannel}
        isSavingSchedule={isSavingSchedule}
        isScheduleDirty={isScheduleDirty}
        isScoringSeo={isScoringSeo}
        isSeoDirty={isContentDirty}
        analyticsStats={analyticsStats}
        reviewSummary={reviewSummary}
        onScheduleChange={handleScheduleChange}
        onScheduleSave={saveSchedule}
        onPublishNow={publishNow}
        onPublishViaTikTokApp={publishViaTikTokApp}
        onScoreSeo={handleScoreSeo}
        onSettingsSaved={() => refreshPost()}
        onTikTokReadinessChange={setIsTikTokPublishingReady}
      />
    );
  }, [
    analyticsStats,
    channelOptions,
    connectChannelHref,
    credential,
    descriptionDraft,
    threadPreview,
    handleAnswerLiveCheck,
    handleScheduleChange,
    handleScoreSeo,
    publishNow,
    publishViaTikTokApp,
    saveSchedule,
    selectChannel,
    isContentDirty,
    isPublished,
    isPublishBlocked,
    isSavingSchedule,
    isScheduleDirty,
    isScoringSeo,
    editorHref,
    isStandalonePage,
    post,
    presentation,
    publishedPage,
    refreshPost,
    reviewSummary,
    scheduleDraft,
    translate,
  ]);
  const usesShellSidebar = isStandalonePage && Boolean(contextSidebar);
  const usesContextSidebar = Boolean(renderContextSidebar) || usesShellSidebar;
  const contextLabel =
    labelDraft?.trim() || post?.label?.trim() || 'Untitled post';

  if (presentation === 'sidebar') {
    let panelBody: ReactNode;
    if (error) {
      panelBody = (
        <InlineMessage className="p-4" tone="error">
          {error}
        </InlineMessage>
      );
    } else if (!post && !isLoading) {
      panelBody = (
        <InlineMessage className="p-4" tone="error">
          {translate('notFound')}
        </InlineMessage>
      );
    } else if (!post) {
      panelBody = (
        <div className="p-4" data-testid="post-detail-skeleton">
          <SkeletonCard showImage={false} />
        </div>
      );
    } else {
      panelBody = (
        <div className="space-y-4 p-4">
          <PostDetailNeedsYou
            isPublished={isPublished}
            onApproveHeld={handleApproveHeld}
            onPublishNow={publishNow}
            failedTargets={failedTargets}
            onRetryPublish={retryPublish}
            onRetryTarget={(targetId) => void retryTarget(targetId)}
            retryingTargetId={retryingTargetId}
            onReviewHref={href(APP_ROUTES.PUBLISHING.APPROVALS)}
            onDelete={handleDeletePost}
            onOpenDraft={(id) => router.push(href(getPublishingPostHref(id)))}
            getPostHref={(id) => href(getPublishingPostHref(id))}
            isPublishing={isSavingSchedule || isPublishBlocked}
            post={post}
          />
          {sidebar}
        </div>
      );
    }

    return (
      <ContextSidebarPanel
        onClose={onClose}
        selection={{
          id: postId,
          kind: 'post',
          origin: 'user',
          title: post ? contextLabel : translate('title'),
        }}
      >
        <div className="flex flex-col" data-testid="post-detail-panel">
          {panelBody}
        </div>
        {deliveryDialog}
      </ContextSidebarPanel>
    );
  }

  // A failed load can be retried; a post the API cannot find cannot. Both
  // leave a way back to the list.
  if (error) {
    return (
      <div className={wrapperClassName}>
        <PostDetailUnavailable
          kind="error"
          onRetry={() => void refreshPost()}
          postsListHref={postsListHref}
        />
      </div>
    );
  }

  // Not-found state — distinct from "still loading" so the shell below can
  // keep rendering while the record is in flight.
  if (!isLoading && !post) {
    return (
      <div className={wrapperClassName}>
        <PostDetailUnavailable kind="not-found" postsListHref={postsListHref} />
      </div>
    );
  }

  const headerProps = post
    ? {
        hasChildren,
        headingLevel: isPagePresentation ? (1 as const) : (2 as const),
        isExpandingToThread,
        isPublished,
        isPublishBlocked,
        isSavingSchedule,
        isScheduleDirty: isScheduleDirty && scheduleDraft !== '',
        onDelete: handleDeletePost,
        onAskAgent,
        onDuplicate: handleDuplicate,
        onExpandToThread: handleExpandToThread,
        onPublishNow: publishNow,
        onRepurpose: handleRepurpose,
        onTranslate: handleTranslate,
        remixHref,
        onScheduleSave: saveSchedule,
        onViewModeChange: setViewMode,
        post,
        scope,
        showViewModeToggle: !isStandalonePage,
        viewMode,
      }
    : null;

  return (
    <>
      {renderContextSidebar && sidebar
        ? renderContextSidebar(sidebar, contextLabel)
        : null}
      {usesShellSidebar && post ? (
        <ContextSidebarPanel
          selection={{
            id: post.id,
            kind: 'post',
            origin: 'automatic',
            title: contextLabel,
          }}
        >
          <div className="p-4" data-testid="post-detail-context">
            {sidebar}
          </div>
        </ContextSidebarPanel>
      ) : null}
      {headerProps && isStandalonePage ? (
        <PostDetailHeader {...headerProps} placement="topbar" />
      ) : null}
      <div className={wrapperClassName}>
        {post ? (
          <>
            {headerProps && !isStandalonePage ? (
              <PostDetailHeader {...headerProps} />
            ) : null}

            {!isStandalonePage ? (
              <RecordFactLine
                className="mb-6"
                facts={buildPostDetailFacts(
                  post,
                  isPublished,
                  isProviderDraftDelivered(post)
                    ? providerDraftLabel(post.platform)
                    : undefined,
                )}
              />
            ) : null}

            <PostDetailNeedsYou
              className="mb-6"
              isPublished={isPublished}
              onApproveHeld={handleApproveHeld}
              onPublishNow={publishNow}
              failedTargets={failedTargets}
              onRetryPublish={retryPublish}
              onRetryTarget={(targetId) => void retryTarget(targetId)}
              retryingTargetId={retryingTargetId}
              onReviewHref={href(APP_ROUTES.PUBLISHING.APPROVALS)}
              onDelete={handleDeletePost}
              onOpenDraft={(id) => router.push(href(getPublishingPostHref(id)))}
              getPostHref={(id) => href(getPublishingPostHref(id))}
              isPublishing={isSavingSchedule || isPublishBlocked}
              post={post}
            />
          </>
        ) : null}

        {post ? (
          <div
            className={
              usesContextSidebar
                ? 'flex min-w-0 flex-1 flex-col'
                : 'grid min-w-0 flex-1 grid-cols-1 gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]'
            }
          >
            <section
              aria-label={translate('composerLabel')}
              className="flex min-w-0 flex-1 flex-col"
            >
              <div className="flex min-w-0 flex-1 flex-col">
                {isStandalonePage && isPublished ? (
                  <PostDetailPublished
                    postId={post.id}
                    comments={
                      publishedComments.length > 0 ? (
                        <PostDetailComments
                          author={
                            credential
                              ? {
                                  ...toConnectedAccount(credential),
                                  platform:
                                    post.platform ?? credential.platform,
                                }
                              : { platform: post.platform ?? '' }
                          }
                          comments={publishedComments}
                        />
                      ) : null
                    }
                    isProviderDraftDelivered={isProviderDraftDelivered(post)}
                    platform={post.platform}
                    post={threadPreview}
                    removedAt={post.removedFromPlatformAt}
                    onAnswerLiveCheck={
                      needsLiveCheck(post) ? handleAnswerLiveCheck : undefined
                    }
                    url={post.platformUrl}
                  />
                ) : (
                  <PostDetailContent
                    post={post}
                    sortedChildren={sortedChildren}
                    scope={scope}
                    viewMode={viewMode}
                    descriptionDraft={descriptionDraft}
                    labelDraft={labelDraft}
                    childDescriptions={childDescriptions}
                    selectedIngredients={selectedIngredients}
                    focusedPostId={focusedPostId}
                    draggedPostId={draggedPostId}
                    dragOverDividerIndex={dragOverDividerIndex}
                    enhancingPostId={enhancingPostId}
                    isSavingIngredients={isSavingIngredients}
                    isSavingDescription={isSavingDescription}
                    isTogglingGrok={isTogglingGrok}
                    isTogglingFirstComment={isTogglingFirstComment}
                    carouselValidation={carouselValidation}
                    publishedDisplay={publishedDisplay}
                    isContentDirty={isContentDirty}
                    canAddThread={canAddThread}
                    canAddFirstComment={canAddFirstComment}
                    firstCommentPost={firstCommentPost}
                    isLastChildGrokTweet={isLastChildGrokTweet}
                    setDescriptionDraft={setDescriptionDraft}
                    setLabelDraft={setLabelDraft}
                    setChildDescription={setChildDescription}
                    setFocusedPostId={setFocusedPostId}
                    setDragOverDividerIndex={setDragOverDividerIndex}
                    handleContentSave={handleContentSave}
                    handleAddReply={handleAddReply}
                    handleAddThreadPosts={handleAddThreadPosts}
                    handleDeleteChild={handleDeleteChild}
                    handleChangeMedia={handleChangeMedia}
                    handleSelectMedia={handleSelectMedia}
                    handleGenerateIllustration={handleGenerateIllustration}
                    handleQuickAction={handleQuickAction}
                    handlePerTweetEnhance={handlePerTweetEnhance}
                    handleDraftThread={handleDraftThread}
                    handleDragStart={handleDragStart}
                    handleDragEnd={handleDragEnd}
                    handleDrop={handleDrop}
                    handleToggleGrokFeedback={handleToggleGrokFeedback}
                    handleSetGrokQuestion={handleSetGrokQuestion}
                    handleToggleFirstComment={handleToggleFirstComment}
                    handleUpdateChild={handleUpdateChild}
                    onAskAgent={onAskAgent}
                    autoSaveRefs={autoSaveRefs}
                    performAutoSaveForPost={performAutoSaveForPost}
                    getPostsService={getPostsService}
                    notificationsService={notificationsService}
                  />
                )}
                {scope === PageScope.PUBLISHING && (
                  <DraftFeedback
                    key={post.id}
                    postId={post.id}
                    canIssue={
                      post.targetExecutionState === 'draft' &&
                      !isContentDirty &&
                      !isSavingDescription
                    }
                    getPostsService={getPostsService}
                  />
                )}
              </div>
            </section>

            {!usesContextSidebar ? (
              <div className="space-y-4">{sidebar}</div>
            ) : null}
          </div>
        ) : (
          <PostDetailSkeleton />
        )}
      </div>
      {deliveryDialog}
    </>
  );
}
