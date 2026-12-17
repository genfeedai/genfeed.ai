import { getArticleResource } from '@data/article-resources.data';
import { ArticleCategory, CardPadding } from '@genfeedai/contracts';
import {
  creatorArticlePath,
  creatorArticlesPath,
  creatorProfilePath,
  GENFEED_BRAND_HANDLE,
} from '@genfeedai/contracts/constants';
import type { IconType } from '@genfeedai/contracts/interfaces/ui/icon.interface';
import { createMarkup } from '@genfeedai/helpers';
import {
  InstagramIcon,
  LinkedinIcon,
  TiktokIcon,
  TwitterIcon,
  YoutubeIcon,
} from '@genfeedai/helpers/ui/icons/brands';
import { buildAgentPromptHref } from '@genfeedai/utils/url/desktop-loop-url.util';
import { cdnAsset } from '@helpers/media/cdn/cdn.helper';
import { metadata } from '@helpers/media/metadata/metadata.helper';
import type { Article } from '@models/content/article.model';
import type { Brand } from '@models/organization/brand.model';
import type { ArticleGenerationBlockData } from '@props/content/public-article.props';
import { EnvironmentService } from '@services/core/environment.service';
import Card from '@ui/card/Card';
import { Alert } from '@ui/primitives/alert';
import { Badge } from '@ui/primitives/badge';
import { BrandAvatar } from '@ui/primitives/brand-avatar';
import { Heading } from '@ui/typography/heading';
import { MetaLine } from '@ui/typography/meta-line';
import { Text } from '@ui/typography/text';
import ArticleCover from '@web-components/creator/article-cover';
import ContentPageLayout from '@web-components/creator/ContentPageLayout';
import CopyLinkButton from '@web-components/creator/CopyLinkButton';
import MakeYourOwnBanner from '@web-components/creator/MakeYourOwnBanner';
import SupportCreatorButton from '@web-components/creator/SupportCreatorButton';
import ViewTracker from '@web-components/creator/ViewTracker';
import ProfileSubscribe from '@web-components/profile/ProfileSubscribe';
import { ArrowRight } from 'lucide-react';
import Link from 'next/link';
import { resolvePublicArticleAuthor } from './article-author';
import ArticleContent from './article-content';
import ArticleOutline from './article-outline';
import ArticleResource from './article-resource';
import { buildArticleSections } from './article-sections';
import GatedArticleBody from './gated-article-body';

/**
 * The "apply this guide" agent link. Built here so the app's route table stays
 * on the server instead of shipping with the article's client island.
 */
export function buildArticleApplyHref(articleLabel: string): string {
  const prompt = `Help me apply the guide "${articleLabel}" to my brand. Ask for any context you need, then turn the article into a concrete content plan and create the first asset.`;
  return `${EnvironmentService.apps.app}${buildAgentPromptHref(prompt)}`;
}

const articleDateFormatter = new Intl.DateTimeFormat('en-US', {
  day: 'numeric',
  month: 'long',
  timeZone: 'UTC',
  year: 'numeric',
});

export function formatArticlePublishedAt(dateString: string): string {
  return articleDateFormatter.format(new Date(dateString));
}

interface SocialLinkItemProps {
  url: string;
  icon: IconType;
  label: string;
}

function SocialLinkItem({
  url,
  icon: Icon,
  label,
}: SocialLinkItemProps): React.ReactElement {
  return (
    <a
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      className="flex items-center gap-2 py-1 text-xs text-foreground transition-colors active:scale-95 hover:text-muted-foreground md:text-sm"
    >
      <Icon className="size-4 flex-shrink-0" />
      <span className="truncate">{label}</span>
    </a>
  );
}

interface AboutSocialLink {
  icon: IconType;
  label: string;
  url?: string;
}

const GENFEED_SOCIAL_LINKS: readonly AboutSocialLink[] = [
  {
    icon: TwitterIcon,
    label: 'Twitter/X',
    url: EnvironmentService.social.twitter,
  },
  {
    icon: LinkedinIcon,
    label: 'LinkedIn',
    url: EnvironmentService.social.linkedin,
  },
  {
    icon: YoutubeIcon,
    label: 'YouTube',
    url: EnvironmentService.social.youtube,
  },
  {
    icon: InstagramIcon,
    label: 'Instagram',
    url: EnvironmentService.social.instagram,
  },
  {
    icon: TiktokIcon,
    label: 'TikTok',
    url: EnvironmentService.social.tiktok,
  },
] as const;

export function ArticleAbout({
  actions,
  brand,
  handle = GENFEED_BRAND_HANDLE,
}: {
  /** What a reader can do about this creator, set under the bio. */
  actions?: React.ReactNode;
  brand?: Brand | null;
  handle?: string;
}): React.ReactElement {
  const isGenfeed = !brand || handle === GENFEED_BRAND_HANDLE;
  const label = brand?.label?.trim() || 'Genfeed';
  const description =
    brand?.description?.trim() ||
    (isGenfeed
      ? metadata.description
      : `Explore more articles and updates published by ${label}.`);
  const logoUrl =
    brand?.logoUrl ||
    (isGenfeed ? cdnAsset('/assets/branding/logo.jpg') : undefined);
  const socialLinks: readonly AboutSocialLink[] = isGenfeed
    ? GENFEED_SOCIAL_LINKS
    : [
        { icon: TwitterIcon, label: 'Twitter/X', url: brand?.twitterUrl },
        { icon: LinkedinIcon, label: 'LinkedIn', url: brand?.linkedinUrl },
        { icon: YoutubeIcon, label: 'YouTube', url: brand?.youtubeUrl },
        { icon: InstagramIcon, label: 'Instagram', url: brand?.instagramUrl },
        { icon: TiktokIcon, label: 'TikTok', url: brand?.tiktokUrl },
      ];
  const visibleSocialLinks = socialLinks.filter(
    (socialLink): socialLink is AboutSocialLink & { url: string } =>
      Boolean(socialLink.url),
  );

  return (
    <Card actions={actions} padding={CardPadding.XL}>
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start">
        <BrandAvatar
          alt={`${label} logo`}
          name={label}
          size="xl"
          src={logoUrl}
        />
        <div className="min-w-0 flex-1 space-y-3">
          <Heading as="h2" className="md:text-lg" size="md">
            About {label}
          </Heading>
          <Text as="p" className="leading-6" color="muted" size="sm">
            {description}
          </Text>
          <Link
            className="inline-flex items-center gap-2 text-sm text-foreground hover:text-muted-foreground"
            href={creatorProfilePath(handle)}
          >
            <span>More from {label}</span>
            <ArrowRight className="size-4 flex-shrink-0" aria-hidden="true" />
          </Link>
          {visibleSocialLinks.length > 0 && (
            <div className="flex flex-wrap gap-x-4 gap-y-1 border-t border-border pt-3">
              {visibleSocialLinks.map((socialLink) => (
                <SocialLinkItem
                  icon={socialLink.icon}
                  key={socialLink.label}
                  label={socialLink.label}
                  url={socialLink.url}
                />
              ))}
            </div>
          )}
        </div>
      </div>
    </Card>
  );
}

/**
 * The article page: who wrote it and how to share it up top, then a centred
 * reading column with the outline parked beside it on wide screens.
 */
export default function ArticleDetail({
  article,
  brand = null,
  generations = {},
  handle = GENFEED_BRAND_HANDLE,
  isPreview,
  referralCode = null,
}: {
  article: Article;
  brand?: Brand | null;
  generations?: Record<string, ArticleGenerationBlockData>;
  handle?: string;
  isPreview: boolean;
  referralCode?: string | null;
}) {
  // The free skills belong to Genfeed's own guides, never to a customer's
  // article that happens to share a slug.
  const resource =
    !isPreview && handle === GENFEED_BRAND_HANDLE
      ? getArticleResource(article.slug)
      : null;
  const applyHref =
    !resource &&
    (article.category === ArticleCategory.GUIDE ||
      article.category === ArticleCategory.TUTORIAL)
      ? buildArticleApplyHref(article.label)
      : undefined;
  const authorLabel = resolvePublicArticleAuthor(article);
  const brandLabel = brand?.label?.trim() || 'Genfeed';
  const articleUrl = `${EnvironmentService.apps.website}${creatorArticlePath(handle, article.slug || article.id)}`;
  // Sanitized here, on the server: the sanitizer never ships to readers, and
  // the client island only receives markup that already went through it.
  // The API sent only the preview of a paid article (#9718); readers with
  // access load the rest in the browser.
  const isGated =
    !isPreview &&
    Boolean(article.accessLevel) &&
    article.accessLevel !== 'public';
  const { html, sections } = buildArticleSections(
    createMarkup(article.content || '').__html,
  );

  return (
    <ContentPageLayout
      aside={
        <>
          <ArticleOutline sections={sections} />
          {isPreview ? null : (
            <MakeYourOwnBanner
              handle={handle}
              layout="rail"
              referralCode={referralCode}
            />
          )}
        </>
      }
      header={
        <>
          <nav
            aria-label="Breadcrumb"
            className="mb-8 flex min-w-0 items-center gap-1.5 text-sm text-muted-foreground"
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
              href={creatorArticlesPath(handle)}
            >
              articles
            </Link>
            <span aria-hidden="true">/</span>
            <span aria-current="page" className="truncate text-foreground">
              {article.label}
            </span>
          </nav>

          <header className="mb-8">
            {article.category && (
              <Badge className="mb-4" size="lg" variant="secondary">
                {article.category}
              </Badge>
            )}
            <Heading
              as="h1"
              className="mb-4 md:text-5xl md:leading-tight"
              size="3xl"
            >
              {article.label}
            </Heading>
            {article.summary && (
              <Text as="p" className="mb-6 md:text-lg" color="muted">
                {article.summary}
              </Text>
            )}
            <div className="flex flex-wrap items-center justify-between gap-4 border-y border-border py-4">
              <Link
                className="flex min-w-0 items-center gap-3"
                href={creatorProfilePath(handle)}
              >
                <BrandAvatar
                  alt={`${brandLabel} logo`}
                  name={brandLabel}
                  size="md"
                  src={
                    brand?.logoUrl ||
                    (handle === GENFEED_BRAND_HANDLE
                      ? cdnAsset('/assets/branding/logo.jpg')
                      : undefined)
                  }
                />
                <span className="min-w-0">
                  <span className="block truncate text-sm font-semibold text-foreground">
                    <MetaLine
                      isInline
                      items={[
                        ...(authorLabel
                          ? [authorLabel, brandLabel]
                          : [brandLabel]),
                      ]}
                    />
                  </span>
                  <MetaLine
                    className="block"
                    items={[
                      <span key="handle">@{handle}</span>,
                      article.publishedAt ? (
                        <time dateTime={article.publishedAt} key="published">
                          {formatArticlePublishedAt(article.publishedAt)}
                        </time>
                      ) : null,
                      article.readingTime
                        ? `${article.readingTime} min read`
                        : null,
                    ]}
                  />
                </span>
              </Link>
              <div className="flex items-center gap-4">
                {isPreview ? null : (
                  <ViewTracker id={article.id} target="article" />
                )}
                <CopyLinkButton url={articleUrl} />
              </div>
            </div>
          </header>

          <ArticleCover
            category={article.category}
            coverImageUrl={article.coverImageUrl}
            label={article.label}
            seed={article.slug || article.id}
          />

          {isPreview && (
            <Alert className="mb-8" variant="warning">
              You are viewing a preview of this article. This article may not be
              published or publicly visible yet.
            </Alert>
          )}
        </>
      }
    >
      <div>
        {isGated ? (
          <GatedArticleBody
            applyHref={applyHref}
            articleId={article.id}
            generations={generations}
            referralCode={referralCode}
            handle={handle}
            preview={{ html, sections }}
            slug={article.slug}
            unlockPriceCredits={article.unlockPriceCredits ?? null}
          />
        ) : (
          <ArticleContent
            applyHref={applyHref}
            generations={generations}
            referralCode={referralCode}
            sanitizedHtml={html}
            sections={sections}
            slug={article.slug}
          />
        )}
        {resource ? (
          <ArticleResource
            key={article.slug}
            slug={article.slug}
            resource={resource}
          />
        ) : null}
      </div>

      <footer className="space-y-6">
        {isPreview ? null : (
          <MakeYourOwnBanner handle={handle} referralCode={referralCode} />
        )}
        <ArticleAbout
          actions={
            brand ? (
              <>
                <ProfileSubscribe
                  handle={handle}
                  layout="compact"
                  source="article"
                  sourceRef={article.id}
                />
                {!isPreview && handle !== GENFEED_BRAND_HANDLE ? (
                  <SupportCreatorButton
                    articleId={article.id}
                    handle={handle}
                    logoUrl={brand.logoUrl}
                  />
                ) : null}
              </>
            ) : undefined
          }
          brand={brand}
          handle={handle}
        />
      </footer>
    </ContentPageLayout>
  );
}
