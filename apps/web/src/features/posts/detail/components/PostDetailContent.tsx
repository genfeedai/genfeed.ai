'use client';

import {
  CredentialPlatform,
  PageScope,
  type Platform,
  TargetExecutionState,
} from '@genfeedai/contracts';
import { isXArticleTargetSettings } from '@genfeedai/contracts/api-types/contracts';
import { needsScheduleRecovery } from '@genfeedai/contracts/api-types/contracts/scheduler.contract';
import type {
  IIngredient,
  IPost,
  PostQuickActionKey,
} from '@genfeedai/contracts/interfaces';
import { articleBodyToHtml } from '@helpers/content/article-body.helper';
import { getPostsPlatformLabel } from '@helpers/content/posts.helper';
import { plainTextToHtml } from '@helpers/security/sanitize-html.helper';
import type { PostsService } from '@services/content/posts.service';
import type { NotificationsService } from '@services/core/notifications.service';
import type React from 'react';
import { useMemo, useState } from 'react';
import ChannelVideoAlerts from '@/components/channel-video/ChannelVideoAlerts';
import PostComposerActions from '@/features/posts/components/composer-actions/PostComposerActions';
import type { TweetTone } from '@/features/posts/components/composer-actions/PostComposerActions.props';
import ThreadPreviewPanel from '@/features/posts/components/posts/preview/thread-preview-panel/ThreadPreviewPanel';
import PostDetailPostList from '@/features/posts/detail/components/PostDetailPostList';
import PostDetailThreadFooter from '@/features/posts/detail/components/PostDetailThreadFooter';
import { isPostPublished } from '@/features/posts/detail/post-published.helper';

export interface PostDetailContentProps {
  post: IPost;
  sortedChildren: IPost[];
  scope: PageScope;
  viewMode: 'edit' | 'preview';

  // Draft values
  descriptionDraft: string;
  labelDraft: string;
  childDescriptions: Map<string, string>;
  selectedIngredients: IIngredient[];

  // State
  focusedPostId: string | null;
  draggedPostId: string | null;
  dragOverDividerIndex: number | null;
  enhancingPostId: string | null;
  isSavingIngredients: boolean;
  isSavingDescription: boolean;
  isTogglingGrok: boolean;
  isTogglingFirstComment: boolean;

  // Computed
  carouselValidation: { valid: boolean; errors: string[] };
  publishedDisplay: string;
  isContentDirty: boolean;
  canAddThread: boolean;
  canAddFirstComment: boolean;
  firstCommentPost: IPost | null;
  isLastChildGrokTweet: boolean;

  setDescriptionDraft: (value: string) => void;
  setLabelDraft: (value: string) => void;
  setChildDescription: (childId: string, value: string) => void;
  setFocusedPostId: (id: string | null) => void;
  setDragOverDividerIndex: (index: number | null) => void;
  handleContentSave: () => Promise<void>;
  handleAddReply: (text: string) => Promise<void>;
  handleAddThreadPosts: (descriptions: string[]) => Promise<void>;
  handleDeleteChild: (childId: string) => void;
  handleChangeMedia: (
    targetPostId: string,
    ingredients: IIngredient[],
  ) => Promise<void>;
  handleSelectMedia: (
    targetPostId: string,
    currentIngredients: IIngredient[],
  ) => void;
  handleGenerateIllustration: (
    postId: string,
    prompt: string,
    platform?: Platform,
  ) => void;
  handleQuickAction: (
    postId: string,
    prompt: string,
    actionKey: PostQuickActionKey,
    tone?: TweetTone,
  ) => Promise<string | null>;
  handlePerTweetEnhance: (
    postId: string,
    prompt: string,
    tone?: TweetTone,
  ) => Promise<string | null>;
  handleDraftThread: (
    postId: string,
    tone?: TweetTone,
  ) => Promise<string[] | null>;
  handleDragStart: (postId: string) => void;
  handleDragEnd: () => void;
  handleDrop: (targetPostId: string, targetOrder: number) => Promise<void>;
  handleToggleGrokFeedback: (
    checked: boolean,
    question?: string,
  ) => Promise<void>;
  handleSetGrokQuestion: (question: string) => Promise<void>;
  handleToggleFirstComment: (checked: boolean) => Promise<void>;
  handleUpdateChild: (childId: string, updates: Partial<IPost>) => void;
  /** Opens the agent on this post's own conversation; absent when none can open. */
  onAskAgent?: () => void;

  autoSaveRefs: {
    currentDescriptions: React.MutableRefObject<Map<string, string>>;
    lastSavedDescriptions: React.MutableRefObject<Map<string, string>>;
    currentLabels: React.MutableRefObject<Map<string, string>>;
    lastSavedLabels: React.MutableRefObject<Map<string, string>>;
    timeouts: React.MutableRefObject<Map<string, NodeJS.Timeout>>;
  };
  performAutoSaveForPost: (postId: string) => Promise<void>;

  // Services
  getPostsService: () => Promise<PostsService>;
  notificationsService: NotificationsService;
}

function contentLabel(platform: IPost['platform']): string {
  switch (platform) {
    case CredentialPlatform.TIKTOK:
    case CredentialPlatform.INSTAGRAM:
      return 'Caption';
    case CredentialPlatform.YOUTUBE:
      return 'Description';
    default:
      return 'Post';
  }
}

export default function PostDetailContent({
  post,
  sortedChildren,
  scope,
  viewMode,
  descriptionDraft,
  labelDraft,
  childDescriptions,
  selectedIngredients,
  focusedPostId,
  dragOverDividerIndex,
  enhancingPostId,
  isSavingIngredients,
  isSavingDescription,
  isTogglingGrok,
  isTogglingFirstComment,
  carouselValidation,
  publishedDisplay,
  isContentDirty,
  canAddThread,
  canAddFirstComment,
  firstCommentPost,
  isLastChildGrokTweet,
  setDescriptionDraft,
  setLabelDraft,
  setChildDescription,
  setFocusedPostId,
  setDragOverDividerIndex,
  handleContentSave,
  handleAddReply,
  handleAddThreadPosts,
  handleDeleteChild,
  handleChangeMedia,
  handleSelectMedia,
  handleGenerateIllustration,
  handleQuickAction,
  handlePerTweetEnhance,
  handleDraftThread,
  handleDragStart,
  handleDragEnd,
  handleDrop,
  handleToggleGrokFeedback,
  handleSetGrokQuestion,
  handleToggleFirstComment,
  handleUpdateChild,
  onAskAgent,
  autoSaveRefs,
  performAutoSaveForPost,
  getPostsService,
  notificationsService,
}: PostDetailContentProps) {
  const isPublished = isPostPublished(post);
  const isEditable = scope === PageScope.PUBLISHING;
  const isTwitter = post.platform === CredentialPlatform.TWITTER;

  // The first comment hangs off the thread footer, not the post list.
  const threadChildren = useMemo(
    () =>
      firstCommentPost
        ? sortedChildren.filter((child) => child.id !== firstCommentPost.id)
        : sortedChildren,
    [sortedChildren, firstCommentPost],
  );
  const threadPosts = useMemo(
    () => [post, ...threadChildren],
    [post, threadChildren],
  );

  // The prompt bar acts on the post you last worked in; focusing the bar
  // itself clears `focusedPostId`, so remember the last post separately.
  const [targetPostId, setTargetPostId] = useState(post.id);
  if (
    focusedPostId &&
    focusedPostId !== targetPostId &&
    threadPosts.some((item) => item.id === focusedPostId)
  ) {
    setTargetPostId(focusedPostId);
  }

  const targetIndex = Math.max(
    0,
    threadPosts.findIndex((item) => item.id === targetPostId),
  );
  const target = threadPosts[targetIndex] ?? post;
  const isTargetParent = targetIndex === 0;
  const targetContent = isTargetParent
    ? descriptionDraft
    : (childDescriptions.get(target.id) ?? target.description ?? '');
  const targetLabel = isTwitter
    ? `Post ${targetIndex + 1}`
    : contentLabel(post.platform);

  const lastChild = sortedChildren.at(-1);
  const grokQuestion =
    isLastChildGrokTweet && lastChild
      ? (childDescriptions.get(lastChild.id) ?? lastChild.description ?? null)
      : null;

  const applyRewrite = (text: string) => {
    const html = isXArticleTargetSettings(
      target.platform,
      target.targetSettings,
    )
      ? articleBodyToHtml(text)
      : plainTextToHtml(text);
    autoSaveRefs.currentDescriptions.current.set(target.id, html);
    if (isTargetParent) {
      setDescriptionDraft(html);
    } else {
      setChildDescription(target.id, html);
    }
  };

  // Preview mode - clean read-only view
  if (viewMode === 'preview') {
    return (
      <ThreadPreviewPanel
        parent={{
          content: descriptionDraft,
          id: post.id,
          media: selectedIngredients,
        }}
        replies={threadChildren.map((c) => ({
          content: c.description || '',
          id: c.id,
          media: (c.ingredients ?? []) as IIngredient[],
        }))}
      />
    );
  }

  const isComposing = isEditable && !isPublished;

  return (
    <div className="flex flex-1 flex-col gap-4">
      {post.credentialId &&
      post.platform &&
      ((post.isConvertingVideo &&
        post.targetExecutionState === TargetExecutionState.SCHEDULED) ||
        !needsScheduleRecovery(post, Date.now())) ? (
        <ChannelVideoAlerts
          channels={[
            { credentialId: post.credentialId, platform: post.platform },
          ]}
          isReadOnly={!isComposing}
          media={selectedIngredients}
        />
      ) : null}
      <PostDetailPostList
        post={post}
        sortedChildren={threadChildren}
        scope={scope}
        descriptionDraft={descriptionDraft}
        labelDraft={labelDraft}
        childDescriptions={childDescriptions}
        selectedIngredients={selectedIngredients}
        focusedPostId={focusedPostId}
        dragOverDividerIndex={dragOverDividerIndex}
        isSavingIngredients={isSavingIngredients}
        isSavingDescription={isSavingDescription}
        carouselValidation={carouselValidation}
        publishedDisplay={publishedDisplay}
        isContentDirty={isContentDirty}
        setDescriptionDraft={setDescriptionDraft}
        setLabelDraft={setLabelDraft}
        setChildDescription={setChildDescription}
        setFocusedPostId={setFocusedPostId}
        setDragOverDividerIndex={setDragOverDividerIndex}
        handleContentSave={handleContentSave}
        handleDeleteChild={handleDeleteChild}
        handleChangeMedia={handleChangeMedia}
        handleSelectMedia={handleSelectMedia}
        handleGenerateIllustration={handleGenerateIllustration}
        handleDragStart={handleDragStart}
        handleDragEnd={handleDragEnd}
        handleDrop={handleDrop}
        handleUpdateChild={handleUpdateChild}
        autoSaveRefs={autoSaveRefs}
        performAutoSaveForPost={performAutoSaveForPost}
        getPostsService={getPostsService}
        notificationsService={notificationsService}
      />

      {isComposing ? (
        <PostDetailThreadFooter
          canAddThread={canAddThread}
          canAddFirstComment={canAddFirstComment}
          nextPosition={
            threadPosts.length > 1 ? threadPosts.length + 1 : undefined
          }
          isLastChildGrokTweet={isLastChildGrokTweet}
          grokQuestion={grokQuestion}
          isTogglingGrok={isTogglingGrok}
          isTogglingFirstComment={isTogglingFirstComment}
          firstCommentPost={firstCommentPost}
          childDescriptions={childDescriptions}
          handleAddReply={handleAddReply}
          handleToggleGrokFeedback={handleToggleGrokFeedback}
          handleSetGrokQuestion={handleSetGrokQuestion}
          handleToggleFirstComment={handleToggleFirstComment}
          handleUpdateChild={handleUpdateChild}
          setChildDescription={setChildDescription}
          performAutoSaveForPost={performAutoSaveForPost}
          autoSaveRefs={autoSaveRefs}
        />
      ) : null}

      {isComposing ? (
        <PostComposerActions
          targetLabel={targetLabel}
          targetContent={targetContent}
          platformLabel={
            post.platform ? getPostsPlatformLabel(post.platform) : 'social'
          }
          platform={post.platform ?? undefined}
          isBusy={enhancingPostId !== null}
          canDraftThread={isTwitter && threadChildren.length === 0}
          onRewrite={(prompt, actionKey, tone) =>
            actionKey
              ? handleQuickAction(target.id, prompt, actionKey, tone)
              : handlePerTweetEnhance(target.id, prompt, tone)
          }
          onApplyRewrite={applyRewrite}
          onDraftThread={(tone) => handleDraftThread(post.id, tone)}
          onAddThreadPosts={handleAddThreadPosts}
          onAskAgent={onAskAgent}
        />
      ) : null}
    </div>
  );
}
