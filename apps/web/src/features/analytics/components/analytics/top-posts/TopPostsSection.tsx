'use client';

import { APP_ROUTES, EMPTY_STATES } from '@genfeedai/contracts/constants';
import { formatCompactNumber } from '@genfeedai/helpers/formatting/format/format.helper';
import { stripHtmlToPlainText } from '@genfeedai/helpers/security/strip-html.helper';
import { getPlatformIcon } from '@genfeedai/helpers/ui/platform-icon/platform-icon.helper';
import { EnvironmentService } from '@genfeedai/services/core/environment.service';
import VideoPlayer from '@ui/display/video-player/VideoPlayer';
import { Badge } from '@ui/primitives/badge';
import { Eye, Heart, ImageIcon, MessageSquare } from 'lucide-react';
import Image from 'next/image';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import LeaderboardCard from '@/features/analytics/components/leaderboard/LeaderboardCard';
import { analyticsDestinationKey } from '@/features/analytics/reporting-selection';

interface TopPost {
  postId: string;
  credentialId?: string;
  label?: string;
  description?: string;
  platform: string;
  brandName?: string;
  brandLogo?: string;
  totalViews: number | null;
  totalLikes: number;
  totalComments: number;
  thumbnailUrl?: string;
  ingredientUrl?: string;
  isVideo?: boolean;
}

export interface TopPostsSectionProps {
  posts: TopPost[];
  performanceQuery?: string;
  isLoading?: boolean;
  basePath?: string;
  className?: string;
  /** Where "View all" goes. */
  viewAllHref?: string;
}

export default function TopPostsSection({
  posts,
  performanceQuery,
  isLoading = false,
  basePath = APP_ROUTES.PUBLISHING.POSTS,
  className,
  viewAllHref,
}: TopPostsSectionProps) {
  const translate = useTranslations('pages.analytics.topPosts');

  if (isLoading && posts.length === 0) {
    return (
      <LeaderboardCard
        className={className}
        isLoading
        title={translate('topPosts')}
        viewAllHref={viewAllHref}
      >
        <div className="min-h-80" />
      </LeaderboardCard>
    );
  }

  if (!posts || posts.length === 0) {
    return (
      <LeaderboardCard
        className={className}
        title={translate('topPosts')}
        viewAllHref={viewAllHref}
      >
        <div className="flex flex-col items-center justify-center py-8 text-foreground/60">
          <ImageIcon className="size-12 mb-2 opacity-50" />
          <p className="text-sm">{EMPTY_STATES.POSTS_PERIOD}</p>
        </div>
      </LeaderboardCard>
    );
  }

  const [featuredPost, ...remainingPosts] = posts;
  const placeholderImage = `${EnvironmentService.assetsEndpoint}/placeholders/square.jpg`;

  return (
    <LeaderboardCard
      className={className}
      title={translate('topPosts')}
      viewAllHref={viewAllHref}
    >
      <div className="space-y-4">
        {/* Featured Post (#1) */}
        <Link
          href={`${basePath}/${featuredPost.postId}${performanceQuery ? `?${performanceQuery}` : ''}`}
          className="block"
        >
          <div className="relative overflow-hidden bg-muted aspect-video group">
            {featuredPost.isVideo && featuredPost.ingredientUrl ? (
              <VideoPlayer
                src={featuredPost.ingredientUrl}
                thumbnail={featuredPost.thumbnailUrl}
                config={{
                  controls: false,
                  loop: true,
                  muted: true,
                  playsInline: true,
                  preload: 'metadata',
                }}
              />
            ) : (
              <Image
                src={
                  featuredPost.thumbnailUrl ||
                  featuredPost.ingredientUrl ||
                  placeholderImage
                }
                alt={featuredPost.label || 'Top post'}
                fill
                sizes="(max-width: 768px) 100vw, 50vw"
                className="object-cover outline-media"
              />
            )}

            {/* Rank badge */}
            <div className="absolute top-3 left-3 bg-primary text-primary-foreground px-3 py-1 rounded-full text-sm font-semibold shadow-border">
              #1
            </div>

            {/* Platform icon */}
            <div
              className={
                'absolute right-3 top-3 rounded-full bg-black/50 p-1.5' /* design-system-allow-content-color -- media overlay */
              }
            >
              {getPlatformIcon(
                featuredPost.platform,
                'size-5 text-white', // design-system-allow-content-color -- media overlay
              )}
            </div>

            {/* KPIs overlay */}
            <div className="absolute bottom-0 left-0 right-0 bg-gradient-to-t from-black/80 via-black/40 to-transparent p-4">
              <h3
                className={
                  'mb-2 line-clamp-1 font-semibold text-white' /* design-system-allow-content-color -- media overlay */
                }
              >
                {featuredPost.label ||
                  stripHtmlToPlainText(featuredPost.description).slice(0, 50) ||
                  'Untitled'}
              </h3>
              <div
                className={
                  'flex items-center gap-4 text-sm text-white/90 tabular-nums' /* design-system-allow-content-color -- media overlay */
                }
              >
                <span className="flex items-center gap-1.5">
                  <Eye className="size-4" />
                  {featuredPost.totalViews == null
                    ? '—'
                    : formatCompactNumber(featuredPost.totalViews)}
                </span>
                <span className="flex items-center gap-1.5">
                  <Heart className="size-4" />
                  {formatCompactNumber(featuredPost.totalLikes)}
                </span>
                <span className="flex items-center gap-1.5">
                  <MessageSquare className="size-4" />
                  {formatCompactNumber(featuredPost.totalComments)}
                </span>
              </div>
            </div>
          </div>
        </Link>

        {/* Remaining Posts (2-10) */}
        {remainingPosts.length > 0 && (
          <div className="grid grid-cols-3 gap-2">
            {remainingPosts.map((post, index) => (
              <Link
                key={analyticsDestinationKey(post)}
                href={`${basePath}/${post.postId}${performanceQuery ? `?${performanceQuery}` : ''}`}
                className="relative group"
              >
                <div className="aspect-square overflow-hidden bg-muted relative">
                  <Image
                    src={
                      post.thumbnailUrl ||
                      post.ingredientUrl ||
                      placeholderImage
                    }
                    alt={post.label || `Post ${index + 2}`}
                    fill
                    sizes="(max-width: 768px) 33vw, 160px"
                    className="object-cover outline-media"
                  />
                  {/* Rank badge */}
                  <Badge
                    className="absolute left-1.5 top-1.5"
                    shape="pill"
                    size="lg"
                    value={`#${index + 2}`}
                    variant="overlay"
                  />
                  {/* Views badge */}
                  <Badge
                    className="absolute bottom-1.5 right-1.5"
                    icon={<Eye />}
                    shape="pill"
                    size="lg"
                    variant="overlay"
                  >
                    {post.totalViews == null
                      ? '—'
                      : formatCompactNumber(post.totalViews)}
                  </Badge>
                </div>
              </Link>
            ))}
          </div>
        )}
      </div>
    </LeaderboardCard>
  );
}
