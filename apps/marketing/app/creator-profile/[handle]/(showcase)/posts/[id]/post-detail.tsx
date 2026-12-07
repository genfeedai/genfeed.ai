import ArticleContent from '@creator/(showcase)/articles/[slug]/article-content';
import { ArticleAbout } from '@creator/(showcase)/articles/[slug]/article-detail';
import ArticleOutline from '@creator/(showcase)/articles/[slug]/article-outline';
import { buildArticleSections } from '@creator/(showcase)/articles/[slug]/article-sections';
import { stringifyJsonLd } from '@data/json-ld';
import { postMediaRenditionPath } from '@data/post-media-rendition';
import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import {
  creatorPostPath,
  creatorPostsPath,
  creatorProfilePath,
} from '@genfeedai/contracts/constants';
import {
  getPostMedia,
  postPlatformLabel,
  postReadingMinutes,
  postTitle,
  toPlainPostText,
} from '@genfeedai/helpers/content/public-post.helper';
import { plainTextToHtml } from '@helpers/security/sanitize-html.helper';
import type { Post } from '@models/content/post.model';
import type { Brand } from '@models/organization/brand.model';
import { EnvironmentService } from '@services/core/environment.service';
import { Badge } from '@ui/primitives/badge';
import { BrandAvatar } from '@ui/primitives/brand-avatar';
import { Button } from '@ui/primitives/button';
import CopyLinkButton from '@web-components/creator/CopyLinkButton';
import CreatorPostMedia from '@web-components/creator/CreatorPostMedia';
import CreatorPostMetrics from '@web-components/creator/CreatorPostMetrics';
import MakeYourOwnBanner from '@web-components/creator/MakeYourOwnBanner';
import ProfileSubscribe from '@web-components/profile/ProfileSubscribe';
import { ArrowUpRight } from 'lucide-react';
import Link from 'next/link';

const postDateFormatter = new Intl.DateTimeFormat('en-US', {
  day: 'numeric',
  month: 'long',
  timeZone: 'UTC',
  year: 'numeric',
});

/** Where else the post went out: its own network link, then its cross-posts. */
function listNetworkLinks(post: Post): { label: string; url: string }[] {
  const links = [
    { platform: post.platform, url: post.postUrl },
    ...(post.crossPosts ?? []),
  ];
  const seen = new Set<string>();
  return links.flatMap(({ platform, url }) => {
    const label = postPlatformLabel(platform);
    if (!label || !url || seen.has(label)) {
      return [];
    }
    seen.add(label);
    return [{ label, url }];
  });
}

/**
 * The public post page, on the article page's grid: breadcrumb, header and
 * body in one reading column, the post's headings in an "On this page" outline
 * beside it. A post is author HTML (a long post carries headings, lists and
 * code) or plain text; both reach the page as sanitized markup.
 */
export default function PostDetail({
  brand,
  handle,
  post,
  referralCode,
}: {
  brand: Brand;
  handle: string;
  post: Post;
  referralCode: string | null;
}): React.ReactElement {
  const text = toPlainPostText(post.description);
  const title = postTitle(post.label, text);
  // A post that is only its title has no body to repeat.
  const bodyHtml = text === title ? '' : plainTextToHtml(post.description);
  const { html, sections } = buildArticleSections(bodyHtml);
  const media = getPostMedia(post.ingredients);
  const images = media.filter((item) => item.kind === 'image');
  const networkLinks = listNetworkLinks(post);
  const platformLabel = postPlatformLabel(post.platform);
  const publishedAt = post.publishedAt ?? post.createdAt;
  const url = `${EnvironmentService.apps.website}${creatorPostPath(handle, post.id)}`;
  const name = brand.label?.trim() || `@${handle}`;
  const jsonLd = {
    '@context': 'https://schema.org',
    '@type': 'SocialMediaPosting',
    author: {
      '@type': 'Organization',
      ...(brand.logoUrl ? { logo: brand.logoUrl } : {}),
      name,
      url: `${EnvironmentService.apps.website}${creatorProfilePath(handle)}`,
    },
    ...(publishedAt ? { datePublished: publishedAt } : {}),
    headline: title,
    ...(text ? { articleBody: text } : {}),
    ...(images.length > 0
      ? {
          image: images.map((item) => ({
            '@type': 'ImageObject',
            caption: title,
            contentUrl: `${EnvironmentService.apps.website}${postMediaRenditionPath(handle, post.id, item.id, 1280)}`,
            ...(item.width ? { width: item.width } : {}),
            ...(item.height ? { height: item.height } : {}),
          })),
        }
      : {}),
    ...(networkLinks.length > 0
      ? { sameAs: networkLinks.map((link) => link.url) }
      : {}),
    url,
  };

  return (
    <div className="flex min-h-screen flex-col px-4 pb-16 pt-10">
      <script type="application/ld+json">{stringifyJsonLd(jsonLd)}</script>
      <div className="mx-auto grid w-full max-w-5xl grid-cols-1 gap-x-16 lg:grid-cols-[minmax(0,44rem)_13rem] lg:justify-center">
        <div className="min-w-0 lg:col-start-1">
          <nav
            aria-label="Breadcrumb"
            className="mb-8 flex min-w-0 items-center gap-1.5 text-sm text-foreground/60"
          >
            <Link
              className="shrink-0 hover:text-foreground"
              href={creatorProfilePath(handle)}
            >
              @{handle}
            </Link>
            <span aria-hidden="true">/</span>
            <Link
              className="shrink-0 hover:text-foreground"
              href={creatorPostsPath(handle)}
            >
              posts
            </Link>
            <span aria-hidden="true">/</span>
            <span aria-current="page" className="truncate text-foreground/80">
              {title}
            </span>
          </nav>

          <header className="mb-8">
            <Badge className="mb-4" size="lg" variant="secondary">
              {platformLabel ? `Post · ${platformLabel}` : 'Post'}
            </Badge>
            <h1 className="mb-6 text-3xl font-semibold text-foreground md:text-5xl md:leading-tight">
              {title}
            </h1>
            <div className="flex flex-wrap items-center justify-between gap-4 border-y border-foreground/10 py-4">
              <Link
                className="flex min-w-0 items-center gap-3"
                href={creatorProfilePath(handle)}
              >
                <BrandAvatar
                  alt={`${name} logo`}
                  name={name}
                  size="md"
                  src={brand.logoUrl}
                />
                <span className="min-w-0">
                  <span className="block truncate text-sm font-semibold text-foreground">
                    {name}
                  </span>
                  <span className="block text-xs text-foreground/60">
                    @{handle}
                    {publishedAt ? (
                      <>
                        {' · '}
                        <time dateTime={publishedAt}>
                          {postDateFormatter.format(new Date(publishedAt))}
                        </time>
                      </>
                    ) : null}
                    {bodyHtml
                      ? ` · ${postReadingMinutes(text)} min read`
                      : null}
                  </span>
                </span>
              </Link>
              <div className="flex items-center gap-2">
                {networkLinks.map((link) => (
                  <Button
                    asChild
                    key={link.label}
                    size={ButtonSize.SM}
                    variant={ButtonVariant.GHOST}
                    withWrapper={false}
                  >
                    <a
                      href={link.url}
                      rel="noopener noreferrer"
                      target="_blank"
                    >
                      View on {link.label}
                      <ArrowUpRight className="size-4" aria-hidden="true" />
                    </a>
                  </Button>
                ))}
                <CopyLinkButton url={url} />
              </div>
            </div>
          </header>

          {media.length > 0 ? (
            <div className="mb-8">
              <CreatorPostMedia
                alt={title}
                media={media}
                rendition={{ handle, postId: post.id }}
              />
            </div>
          ) : null}
        </div>

        <div className="min-w-0 space-y-12 lg:col-start-1">
          <div>
            {bodyHtml ? (
              <div data-testid="post-body">
                <ArticleContent
                  applyHref=""
                  hasGuideBar={false}
                  sanitizedHtml={html}
                  sections={sections}
                  slug={post.id}
                />
              </div>
            ) : null}
            <div className="mt-6 text-sm text-foreground/60">
              <CreatorPostMetrics post={post} />
            </div>
          </div>

          <footer className="space-y-6">
            <MakeYourOwnBanner handle={handle} referralCode={referralCode} />
            <ArticleAbout
              actions={
                <ProfileSubscribe
                  handle={handle}
                  layout="compact"
                  source="post"
                  sourceRef={post.id}
                />
              }
              brand={brand}
              handle={handle}
            />
          </footer>
        </div>

        <aside className="hidden lg:col-start-2 lg:row-span-2 lg:row-start-1 lg:block">
          {/* Public topbar is h-20; top-24 keeps a 1rem gap, matching heading scroll-mt-24. */}
          <div className="space-y-8 lg:sticky lg:top-24 lg:mt-[3.25rem] lg:self-start">
            <ArticleOutline sections={sections} />
            <MakeYourOwnBanner
              handle={handle}
              layout="rail"
              referralCode={referralCode}
            />
          </div>
        </aside>
      </div>
    </div>
  );
}
