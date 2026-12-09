'use client';

import type { IEvaluation } from '@genfeedai/client/models';
import { CredentialPlatform, PostCategory, Status } from '@genfeedai/contracts';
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
import { PanelTabs } from '@ui/primitives/panel-tabs';
import { useTranslations } from 'next-intl';
import { useCallback, useMemo, useState } from 'react';
import EvaluationCard from '@/components/evaluation/card/EvaluationCard';
import SeoScorecard from '@/components/evaluation/seo-scorecard/SeoScorecard';
import InspectorSection from '@/components/posts/post-detail-sidebar/InspectorSection';
import EngagementPreview, {
  hasEngagementEstimate,
} from '@/features/posts/components/posts/engagement-preview/EngagementPreview';
import TikTokPublishingSettings from '@/features/posts/components/posts/tiktok-publishing/TikTokPublishingSettings';
import YouTubePublishingSettings from '@/features/posts/components/posts/youtube-publishing/YouTubePublishingSettings';
import { isPostPublished } from '@/features/posts/detail/post-published.helper';
import { useEvaluation } from '@/hooks/ui/evaluation/use-evaluation/use-evaluation';
import type { PostDetailSidebarProps } from '@/props/components/post-detail-sidebar.props';
import PostSidebarDestination from './PostSidebarDestination';
import PostSidebarLineage, { getReviewDecisionKey } from './PostSidebarLineage';
import PostSidebarPublishedDetails from './PostSidebarPublishedDetails';
import PostSidebarWhenDock from './PostSidebarWhenDock';

type InspectorTab = 'publish' | 'checks' | 'engagement' | 'details';

export default function PostDetailSidebar({
  post,
  credential,
  scheduleDraft,
  isPublishBlocked = false,
  connectChannelHref,
  channelOptions,
  onSelectChannel,
  isSavingSchedule,
  isScheduleDirty,
  isScoringSeo = false,
  isSeoDirty = false,
  analyticsStats,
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
  const [activeTab, setActiveTab] = useState<InspectorTab>('publish');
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

  if (!post) {
    return null;
  }

  // Use evaluation from post (fetched with post) or newly created evaluation from hook
  // Cast to client model type for compatibility with EvaluationCard
  const evaluation: IEvaluation | undefined =
    newEvaluation ?? (post.evaluation as IEvaluation | undefined);

  const isPublished = isPostPublished(post);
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

  const firstStat = analyticsStats[0];
  const hasDetails =
    hasReviewLineage || (isPublished && post.ingredients?.length > 0);
  const hasPerformance = isPublished && !publishedPage && Boolean(firstStat);
  const hasEstimate = !isPublished && hasEngagementEstimate(post.platform);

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

      {whenDock}
    </div>
  );

  const checksContent = (
    <div className="flex flex-col gap-4 py-4">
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

  const engagementContent = hasPerformance ? (
    <dl className="flex flex-wrap gap-x-5 gap-y-2 py-4">
      {analyticsStats.map((stat) => (
        <div key={stat.label} className="flex items-baseline gap-1.5">
          <dd className="text-sm font-semibold tabular-nums text-foreground">
            {stat.value}
          </dd>
          <dt className="text-xs text-muted-foreground">{stat.label}</dt>
        </div>
      ))}
    </dl>
  ) : (
    <div className="py-4">
      <EngagementPreview post={post} />
    </div>
  );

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
      {...(channelOptions ? { channelOptions } : {})}
      {...(onSelectChannel ? { onSelectChannel } : {})}
    />
  );

  // The published post's own page: its numbers are the page body, so the
  // inspector holds the post's details instead of the section tabs.
  if (isPublished && publishedPage) {
    return (
      <div className={cn('flex flex-col', className)}>
        {destination}
        <PostSidebarPublishedDetails
          category={post.category}
          platform={post.platform}
          published={publishedPage}
          sourceName={reviewSummary?.sourceWorkflowName}
        >
          {detailsContent}
        </PostSidebarPublishedDetails>
        {whenDock}
      </div>
    );
  }

  const tabItems = [
    {
      content: publishContent,
      id: 'publish',
      isOpen: true,
      // TikTok settings report readiness; unmounting them would block publishing.
      keepMounted: true,
      label: isPublished
        ? translate('tabs.published')
        : translate('tabs.publish'),
      testId: 'post-inspector-publish',
    },
    {
      content: checksContent,
      id: 'checks',
      isOpen: true,
      label: translate('tabs.checks'),
      testId: 'post-inspector-checks',
    },
    {
      content: engagementContent,
      id: 'engagement',
      isOpen: hasPerformance || hasEstimate,
      label: isPublished
        ? translate('tabs.performance')
        : translate('tabs.engagement'),
      testId: 'post-inspector-engagement',
    },
    {
      content: detailsContent,
      id: 'details',
      isOpen: hasDetails,
      label: translate('tabs.details'),
      testId: 'post-inspector-details',
    },
  ];
  const openTabs = tabItems.filter((item) => item.isOpen);
  const shownTab = openTabs.some((item) => item.id === activeTab)
    ? activeTab
    : (openTabs[0]?.id ?? 'publish');

  return (
    <div className={cn('flex flex-col', className)}>
      {destination}

      {preview ? (
        <div className="py-4" data-testid="post-inspector-preview">
          {preview}
        </div>
      ) : null}

      <PanelTabs
        activeTab={shownTab}
        ariaLabel={translate('tabsLabel')}
        className="h-auto flex-none"
        items={tabItems}
        onTabChange={(id) => setActiveTab(id as InspectorTab)}
        testId="post-inspector-tabs"
      />
    </div>
  );
}
