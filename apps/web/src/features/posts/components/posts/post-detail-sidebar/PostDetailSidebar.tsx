'use client';

import type { IEvaluation } from '@genfeedai/client/models';
import { CredentialPlatform, PostCategory } from '@genfeedai/contracts';
import { isProviderDraftDelivered } from '@genfeedai/contracts/api-types/contracts/scheduler.contract';
import type { IImage, IVideo } from '@genfeedai/contracts/interfaces';
import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';
import {
  getBrowserTimezone,
  resolveTimeZone,
} from '@genfeedai/helpers/formatting/timezone/timezone.helper';
import {
  isImageIngredient,
  isVideoIngredient,
} from '@genfeedai/utils/media/ingredient-type.util';
import MediaLightbox from '@ui/layouts/lightbox/MediaLightbox';
import {
  LazyMasonryImage,
  LazyMasonryVideo,
} from '@ui/lazy/masonry/LazyMasonry';
import { BarChart3, CalendarClock, Info, ListChecks, Send } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useCallback, useMemo, useState } from 'react';
import EvaluationCard from '@/components/evaluation/card/EvaluationCard';
import SeoScorecard from '@/components/evaluation/seo-scorecard/SeoScorecard';
import InspectorSection from '@/components/posts/post-detail-sidebar/InspectorSection';
import SidebarViews from '@/components/sidebar-views/SidebarViews';
import TikTokPublishingSettings from '@/features/posts/components/posts/tiktok-publishing/TikTokPublishingSettings';
import YouTubePublishingSettings from '@/features/posts/components/posts/youtube-publishing/YouTubePublishingSettings';
import PublishedPostPerformance from '@/features/posts/detail/components/PublishedPostPerformance';
import { isPostPublished } from '@/features/posts/detail/post-published.helper';
import { useEvaluation } from '@/hooks/ui/evaluation/use-evaluation/use-evaluation';
import type {
  PostDetailSidebarProps,
  PostInspectorView,
} from '@/props/components/post-detail-sidebar.props';
import PostSidebarDestination from './PostSidebarDestination';
import PostSidebarLineage, { getReviewDecisionKey } from './PostSidebarLineage';
import PostSidebarLinkStats from './PostSidebarLinkStats';
import PostSidebarLinkTracking from './PostSidebarLinkTracking';
import PostSidebarPublishedDetails from './PostSidebarPublishedDetails';
import PostSidebarTypicalViews from './PostSidebarTypicalViews';
import PostSidebarWhenDock from './PostSidebarWhenDock';
import { useTypicalViews } from './use-typical-views';

export default function PostDetailSidebar({
  post,
  credential,
  scheduleDraft,
  isPublishBlocked = false,
  connectChannelHref,
  channelOptions,
  onAnswerLiveCheck,
  onSelectChannel,
  isSavingSchedule,
  isScheduleDirty,
  isScoringSeo = false,
  isSeoDirty = false,
  reviewSummary,
  preview,
  headerAction,
  publishedPage,
  onScheduleChange,
  onScheduleSave,
  onPublishNow,
  onPublishViaTikTokApp,
  onScoreSeo,
  onSettingsSaved,
  onTikTokReadinessChange,
  className = '',
}: PostDetailSidebarProps) {
  const translate = useTranslations('ui.postDetailInspector');
  // Get browser timezone for consistent date display
  const browserTimezone = useMemo(() => getBrowserTimezone(), []);
  const scheduleTimezone = resolveTimeZone(post?.timezone, browserTimezone);
  const contentId = post?.id ?? '';
  const [activeView, setActiveView] =
    useState<PostInspectorView['id']>('publish');
  const [isTikTokReady, setIsTikTokReady] = useState(false);
  // A draft may target no account on purpose; it cannot publish or schedule
  // until one is connected (#12102).
  const hasChannel = Boolean(post?.credential || post?.credentialId);
  const isChannelReconnectNeeded =
    hasChannel && post?.credential?.isConnected === false;
  const isChannelConnected = hasChannel && !isChannelReconnectNeeded;
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);
  const viewableIngredients = useMemo(
    () =>
      (post?.ingredients ?? []).filter(
        (ing) => isImageIngredient(ing) || isVideoIngredient(ing),
      ),
    [post?.ingredients],
  );

  const {
    evaluation: newEvaluation,
    isEvaluating,
    evaluate,
  } = useEvaluation({
    autoFetch: false,
    contentId,
    contentType: 'post',
  });

  // Track readiness locally (the dock gates publishing on it) and forward it
  // to the page, which guards the publish handlers with the same signal.
  const handleTikTokReadinessChange = useCallback(
    (isReady: boolean) => {
      setIsTikTokReady(isReady);
      onTikTokReadinessChange?.(isReady);
    },
    [onTikTokReadinessChange],
  );

  const typicalViews = useTypicalViews(
    post,
    post ? !isPostPublished(post) : false,
  );

  if (!post) {
    return null;
  }

  // Use evaluation from post (fetched with post) or newly created evaluation from hook
  // Cast to client model type for compatibility with EvaluationCard
  const evaluation: IEvaluation | undefined =
    newEvaluation ?? (post.evaluation as IEvaluation | undefined);

  const isPublished = isPostPublished(post);
  // Nothing is left to schedule once the network has the post or its draft.
  const isDelivered = isPublished || isProviderDraftDelivered(post);
  const hasReviewLineage =
    Boolean(reviewSummary?.reviewTurboRunId) ||
    Boolean(reviewSummary?.reviewItemId) ||
    Boolean(reviewSummary?.sourceWorkflowName) ||
    Boolean(reviewSummary?.sourceActionId) ||
    Boolean(reviewSummary?.generationId);
  const isTikTok = post.platform === CredentialPlatform.TIKTOK;
  const isYouTube = post.platform === CredentialPlatform.YOUTUBE;
  const canPublishViaTikTokApp =
    Boolean(onPublishViaTikTokApp) &&
    isTikTok &&
    (post.category === PostCategory.VIDEO ||
      post.category === PostCategory.REEL) &&
    post.ingredients.length > 0;

  const hasDetails =
    hasReviewLineage || (isPublished && post.ingredients?.length > 0);
  const hasPerformance = isPublished && !publishedPage;

  const whenDock = (
    <PostSidebarWhenDock
      post={post}
      scheduleDraft={scheduleDraft}
      isPublishBlocked={isPublishBlocked}
      isSavingSchedule={isSavingSchedule}
      isScheduleDirty={isScheduleDirty}
      isPublished={isPublished}
      browserTimezone={scheduleTimezone}
      isTikTokReady={isTikTokReady}
      isChannelConnected={isChannelConnected}
      isChannelReconnectNeeded={isChannelReconnectNeeded}
      {...(connectChannelHref ? { connectChannelHref } : {})}
      onScheduleChange={onScheduleChange}
      onScheduleSave={onScheduleSave}
      onPublishNow={onPublishNow}
      {...(canPublishViaTikTokApp ? { onPublishViaTikTokApp } : {})}
    />
  );

  const publishContent = (
    <div className="flex flex-col">
      {preview ? (
        <div className="py-4" data-testid="post-inspector-preview">
          {preview}
        </div>
      ) : null}

      {!isPublished && isYouTube ? (
        <InspectorSection
          title={translate('youtubeSettings')}
          isDefaultOpen
          testId="inspector-youtube"
        >
          <YouTubePublishingSettings
            key={post.id}
            post={post}
            isEmbedded
            onSaved={onSettingsSaved}
          />
        </InspectorSection>
      ) : null}

      {!isPublished && isTikTok ? (
        <InspectorSection
          title={translate('tiktokSettings')}
          summary={
            isTikTokReady
              ? translate('tiktokReady')
              : translate('tiktokNeedsSettings')
          }
          isDefaultOpen
          isMountedWhenClosed
          testId="inspector-tiktok"
        >
          <TikTokPublishingSettings
            key={post.id}
            post={post}
            isEmbedded
            onSaved={onSettingsSaved}
            onReadinessChange={handleTikTokReadinessChange}
          />
        </InspectorSection>
      ) : null}

      {isDelivered ? (
        whenDock
      ) : (
        <PostSidebarLinkTracking
          key={post.id}
          onSaved={onSettingsSaved}
          post={post}
        />
      )}
    </div>
  );

  const checksContent = (
    <div className="flex flex-col">
      <EvaluationCard
        variant="embedded"
        contentId={post.id}
        contentType="post"
        evaluation={evaluation ?? undefined}
        isEvaluating={isEvaluating}
        isPublished={isPublished}
        onEvaluate={async () => {
          await evaluate();
        }}
      />

      <SeoScorecard
        variant="embedded"
        score={post.seoScore}
        scorecard={post.seoBreakdown}
        contentTypeLabel={translate('postLabel')}
        isScoring={isScoringSeo}
        hasUnsavedChanges={isSeoDirty}
        onScore={onScoreSeo}
      />
    </div>
  );

  const performanceContent = hasPerformance ? (
    <div className="flex flex-col gap-4 py-4">
      <PublishedPostPerformance postId={post.id} />
      <PostSidebarLinkStats post={post} />
    </div>
  ) : typicalViews ? (
    <PostSidebarTypicalViews {...typicalViews} />
  ) : null;

  const detailsContent = (
    <div className="flex flex-col">
      {hasReviewLineage && reviewSummary ? (
        <InspectorSection
          title={translate('lineage')}
          summary={
            reviewSummary.reviewDecision
              ? translate(
                  `decisions.${getReviewDecisionKey(reviewSummary.reviewDecision)}`,
                )
              : (reviewSummary.sourceWorkflowName ?? undefined)
          }
          testId="inspector-lineage"
        >
          <PostSidebarLineage reviewSummary={reviewSummary} />
        </InspectorSection>
      ) : null}

      {isPublished && post.ingredients?.length > 0 ? (
        <InspectorSection
          title={translate('ingredients')}
          summary={String(post.ingredients.length)}
          testId="inspector-ingredients"
        >
          <div className="grid grid-cols-2 gap-4">
            {viewableIngredients.map((ing, index) =>
              isImageIngredient(ing) ? (
                <div key={ing.id}>
                  <LazyMasonryImage
                    image={ing as IImage}
                    isActionsEnabled={false}
                    isContainerHovered={true}
                    onClickIngredient={() => setLightboxIndex(index)}
                  />
                </div>
              ) : (
                <div key={ing.id}>
                  <LazyMasonryVideo
                    video={ing as IVideo}
                    isActionsEnabled={false}
                    isContainerHovered={true}
                    onClickIngredient={() => setLightboxIndex(index)}
                  />
                </div>
              ),
            )}
          </div>
          <MediaLightbox
            items={viewableIngredients}
            startIndex={lightboxIndex ?? 0}
            open={lightboxIndex !== null}
            onClose={() => setLightboxIndex(null)}
          />
        </InspectorSection>
      ) : null}
    </div>
  );

  const destination = (
    <PostSidebarDestination
      action={headerAction}
      post={post}
      credential={credential}
      isPublished={isPublished}
      onAnswerLiveCheck={onAnswerLiveCheck}
      {...(channelOptions ? { channelOptions } : {})}
      {...(onSelectChannel ? { onSelectChannel } : {})}
    />
  );

  // The published post's own page: its numbers are the page body, so the
  // inspector holds the post's details instead of the section icons.
  if (isPublished && publishedPage) {
    return (
      <div className={cn('flex flex-col', className)}>
        {destination}
        <PostSidebarPublishedDetails
          category={post.category}
          isProviderDraft={isProviderDraftDelivered(post)}
          isRemovedFromPlatform={Boolean(post.removedFromPlatformAt)}
          platform={post.platform}
          published={publishedPage}
          sourceName={reviewSummary?.sourceWorkflowName}
        >
          <PostSidebarLinkStats post={post} />
          {detailsContent}
        </PostSidebarPublishedDetails>
        {whenDock}
      </div>
    );
  }

  const views: PostInspectorView[] = [
    {
      content: publishContent,
      icon: Send,
      id: 'publish',
      isOpen: true,
      // TikTok settings report readiness; unmounting them would block publishing.
      isKeptMounted: true,
      label: isPublished
        ? translate('tabs.published')
        : translate('tabs.publish'),
      testId: 'post-inspector-publish',
    },
    {
      content: whenDock,
      icon: CalendarClock,
      id: 'schedule',
      isOpen: !isDelivered,
      label: translate('tabs.schedule'),
      testId: 'post-inspector-schedule',
    },
    {
      content: checksContent,
      icon: ListChecks,
      id: 'checks',
      isOpen: true,
      label: translate('tabs.checks'),
      testId: 'post-inspector-checks',
    },
    {
      content: performanceContent,
      icon: BarChart3,
      id: 'performance',
      isOpen: hasPerformance || Boolean(typicalViews),
      label: isPublished
        ? translate('tabs.performance')
        : translate('tabs.typicalViews'),
      testId: 'post-inspector-performance',
    },
    {
      content: detailsContent,
      icon: Info,
      id: 'details',
      isOpen: hasDetails,
      label: translate('tabs.details'),
      testId: 'post-inspector-details',
    },
  ];
  const openViews = views.filter((view) => view.isOpen);
  const shownView = openViews.some((view) => view.id === activeView)
    ? activeView
    : 'publish';

  return (
    <div className={cn('flex flex-col', className)}>
      <SidebarViews
        activeView={shownView}
        label={translate('tabsLabel')}
        onViewChange={setActiveView}
        testId="post-inspector-views"
        views={openViews}
      />

      {destination}

      {openViews
        .filter((view) => view.id === shownView || view.isKeptMounted)
        .map((view) => (
          <div
            data-testid={view.testId}
            hidden={view.id !== shownView}
            key={view.id}
          >
            {view.content}
          </div>
        ))}
    </div>
  );
}
