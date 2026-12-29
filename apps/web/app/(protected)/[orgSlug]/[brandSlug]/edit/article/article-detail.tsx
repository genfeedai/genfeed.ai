import { useBrand } from '@contexts/user/brand-context/brand-context';
import {
  type AgentDraftSuggestionPayload,
  useAgentDraftContext,
} from '@genfeedai/agent';
import { useConfirmModal } from '@genfeedai/contexts/providers/global-modals/global-modals.hooks';
import { useRegisterBreadcrumbLeaf } from '@genfeedai/contexts/ui/breadcrumb-leaf-context';
import {
  ArticleCategory,
  ArticleStatus,
  ButtonVariant,
} from '@genfeedai/contracts';
import {
  APP_ROUTES,
  ARTICLE_SECTION_GUIDANCE,
  creatorArticlePath,
  GENFEED_BRAND_HANDLE,
  needsArticleSections,
  PUBLIC_ARTICLES_ORGANIZATION_SLUG,
  stripHtmlTags,
} from '@genfeedai/contracts/constants';
import { isPublicAssetScope } from '@genfeedai/helpers';
import { escapeHtml } from '@genfeedai/helpers/security/escape-html.helper';
import { useRouteParams } from '@genfeedai/hooks/navigation/use-route-params';
import type { Article } from '@genfeedai/models/content/article.model';
import { getPublishingPostHref } from '@helpers/content/posts.helper';
import { useAuthedService } from '@hooks/auth/use-authed-service/use-authed-service';
import { useOrgUrl } from '@hooks/navigation/use-org-url/use-org-url';
import { PostsService } from '@services/content/posts.service';
import { EnvironmentService } from '@services/core/environment.service';
import { logger } from '@services/core/logger.service';
import { NotificationsService } from '@services/core/notifications.service';
import { SkeletonCard } from '@ui/display/skeleton/skeleton';
import { Button } from '@ui/primitives/button';
import { EmptyState } from '@ui/primitives/empty-state';
import { InlineMessage } from '@ui/primitives/inline-message';
import { FileText } from 'lucide-react';
import Image from 'next/image';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useCallback, useMemo, useState } from 'react';
import XArticleAssetsBar from '@/features/studio/components/articles/x-article/XArticleAssetsBar';
import { useArticleDetail } from '@/hooks/pages/use-article-detail/use-article-detail';
import { useXArticleCompose } from '@/hooks/pages/use-x-article-compose/use-x-article-compose';
import type { ArticleEditorProps } from '@/props/content/article-editor.props';
import type { ArticlePublishDestination } from '@/props/edit/article-public-page.props';
import ArticleDetailHeader from './article-detail-header';
import ArticleEditForm from './article-edit-form';
import ArticleSidebar from './article-sidebar';

const PARAGRAPH_BREAKS_PATTERN = /\n{2,}/g;
const NEWLINES_PATTERN = /\n/g;

type TeaserFormat = 'post' | 'thread';

export function applyDraftSuggestionToHtml(
  currentContent: string,
  payload: AgentDraftSuggestionPayload,
): string {
  const suggestion = payload.text.trim();
  const selectedText = payload.selectedText?.trim();

  if (selectedText && currentContent.includes(selectedText)) {
    return currentContent.replace(selectedText, () => escapeHtml(suggestion));
  }

  const paragraph = `<p>${escapeHtml(suggestion)
    .replace(PARAGRAPH_BREAKS_PATTERN, '</p><p>')
    .replace(NEWLINES_PATTERN, '<br>')}</p>`;

  if (!currentContent.trim()) {
    return paragraph;
  }

  return `${currentContent}${paragraph}`;
}

function buildXArticleTeaserPrompt(
  article: Article,
  format: TeaserFormat,
): string {
  const sectionHeadings =
    article.xArticleMetadata?.sections
      ?.slice(0, 5)
      .flatMap((section) => (section.heading ? [section.heading] : []))
      .join(', ') || 'the article sections';
  const formatInstruction =
    format === 'thread'
      ? 'Create a short X thread teaser that invites people to read the full X Article.'
      : 'Create one publishable X post teaser that invites people to read the full X Article.';

  return [
    formatInstruction,
    `Title: ${article.label}`,
    article.summary ? `Summary: ${article.summary}` : undefined,
    `Key sections: ${sectionHeadings}`,
    'Do not exceed standard X post limits. Do not claim the article is already linked unless a URL is included.',
  ]
    .filter(Boolean)
    .join('\n');
}

export default function ArticleDetail({
  articleId,
  credentialId,
}: ArticleEditorProps) {
  const { openConfirm } = useConfirmModal();
  const params = useRouteParams<{ brandSlug?: string; orgSlug?: string }>();
  const { push } = useRouter();
  const translate = useTranslations('common.articleDetail');
  const { href } = useOrgUrl();
  const [generatingTeaserFormat, setGeneratingTeaserFormat] =
    useState<TeaserFormat | null>(null);
  const notificationsService = useMemo(
    () => NotificationsService.getInstance(),
    [],
  );
  const getPostsService = useAuthedService(
    useCallback((token: string) => PostsService.getInstance(token), []),
  );

  const {
    article,
    isLoading,
    isSaving,
    isScoringSeo,
    isDirty,
    error,
    form,
    setFormField,
    handleSave,
    handlePublish,
    handleArchive,
    handleDelete,
    handleScoreSeo,
    handleArticleDelivered,
    handleSaveExternalUrl,
    isSavingExternalUrl,
    handleSaveAccess,
    isSavingAccess,
  } = useArticleDetail({ articleId });
  useRegisterBreadcrumbLeaf(articleId ?? '', article?.label);

  const hasXArticleSections =
    !!article?.xArticleMetadata?.sections &&
    article.xArticleMetadata.sections.length > 0;
  const isXArticle =
    hasXArticleSections || form.category === ArticleCategory.X_ARTICLE;
  const {
    handleCopyFullArticle,
    handleDownloadImage,
    handleGenerateHeaderImage,
    isGeneratingImage,
  } = useXArticleCompose(article);

  const isNew = !articleId && !article;
  const isPublished = form.status === ArticleStatus.PUBLISHED;
  const missingSections = needsArticleSections(form.content);
  const canPublish =
    !!article &&
    !missingSections &&
    !isXArticle &&
    !isPublished &&
    form.label.trim().length > 0;
  const canArchive = !!article && isPublished;
  const plainTextContent = stripHtmlTags(form.content).trim();
  const canGenerateTeaser = !!article && hasXArticleSections && !!credentialId;
  // UX hint only: the API decides what genfeed.ai serves. It hosts the
  // articles of a public brand at its handle, and Genfeed's own at @genfeedai.
  const { selectedBrand } = useBrand();
  const publicBrandHandle = isPublicAssetScope(selectedBrand?.scope)
    ? selectedBrand?.slug
    : undefined;
  const isHostedOnWebsite =
    Boolean(publicBrandHandle) ||
    params?.orgSlug === PUBLIC_ARTICLES_ORGANIZATION_SLUG;
  const destination = useMemo<ArticlePublishDestination>(
    () => ({
      isHostedOnWebsite,
      publicUrl:
        isHostedOnWebsite && article?.slug
          ? `${EnvironmentService.apps.website}${creatorArticlePath(
              publicBrandHandle ?? GENFEED_BRAND_HANDLE,
              article.slug,
            )}`
          : undefined,
    }),
    [article?.slug, isHostedOnWebsite, publicBrandHandle],
  );

  const handleApplyDraftSuggestion = useCallback(
    (payload: AgentDraftSuggestionPayload) => {
      setFormField(
        'content',
        applyDraftSuggestionToHtml(form.content, payload),
      );
    },
    [form.content, setFormField],
  );

  useAgentDraftContext({
    body: form.content,
    contentFormat: isXArticle ? 'X Article' : 'Article',
    draftType: 'article',
    onApplySuggestion: handleApplyDraftSuggestion,
    selectionRootId: 'article-compose-workspace',
    summary: form.summary,
    title: form.label,
  });

  const handleGenerateTeaser = useCallback(
    async (format: TeaserFormat) => {
      if (!article || !credentialId || generatingTeaserFormat) {
        return;
      }

      setGeneratingTeaserFormat(format);

      try {
        const postsService = await getPostsService();
        const drafts = await postsService.generateAccountContent({
          count: format === 'thread' ? 3 : 1,
          credentialId,
          format,
          tone: 'professional',
          topic: buildXArticleTeaserPrompt(article, format),
        });
        const rootDraft = drafts[0];

        notificationsService.success(
          format === 'thread'
            ? 'X thread teaser draft created'
            : 'X post teaser draft created',
        );

        if (rootDraft?.id && params?.orgSlug && params?.brandSlug) {
          push(
            `/${params.orgSlug}/${params.brandSlug}${getPublishingPostHref(rootDraft.id)}`,
          );
        }
      } catch (err) {
        logger.error('Failed to generate X Article teaser draft', err);
        notificationsService.error('Failed to generate X teaser');
      } finally {
        setGeneratingTeaserFormat(null);
      }
    },
    [
      article,
      credentialId,
      generatingTeaserFormat,
      getPostsService,
      notificationsService,
      params?.brandSlug,
      params?.orgSlug,
      push,
    ],
  );

  if (!isLoading && error && !article) {
    return (
      <div className="container mx-auto p-6">
        <EmptyState
          actions={
            <Button asChild variant={ButtonVariant.SECONDARY}>
              <Link href={href(APP_ROUTES.PUBLISHING.POSTS)}>
                {translate('backToPosts')}
              </Link>
            </Button>
          }
          icon={FileText}
          title={translate('loadFailed')}
        />
      </div>
    );
  }

  return (
    <div id="article-compose-workspace" className="container mx-auto p-6">
      {isLoading ? (
        <div className="mb-6 flex items-center gap-3">
          <h2 className="text-2xl font-semibold text-foreground/60">
            {translate('loadingTitle')}
          </h2>
        </div>
      ) : (
        <ArticleDetailHeader
          state={{ isNew, hasXArticleSections, isDirty, isSaving }}
          permissions={{ canPublish, canArchive }}
          destination={destination}
          formLabel={form.label}
          plainTextContent={plainTextContent}
          openConfirm={openConfirm}
          onPublish={handlePublish}
          onArchive={handleArchive}
          onDelete={handleDelete}
          onSave={handleSave}
          onCopyFullArticle={handleCopyFullArticle}
        />
      )}

      {!isLoading && missingSections ? (
        <InlineMessage className="mb-4" tone="muted">
          {ARTICLE_SECTION_GUIDANCE}
        </InlineMessage>
      ) : null}
      {/* Main content */}
      <div className="grid gap-6 lg:grid-cols-[2fr_1fr]">
        {/* Left column: Editor */}
        <div className="space-y-4">
          {isLoading ? (
            <div
              className="space-y-6"
              data-testid="article-detail-body-skeleton"
            >
              <SkeletonCard showImage={false} />
              <SkeletonCard showImage={false} />
            </div>
          ) : (
            <>
              {/* X Article assets bar */}
              {hasXArticleSections && article?.xArticleMetadata && (
                <XArticleAssetsBar
                  article={article}
                  metadata={article.xArticleMetadata}
                  onCopyFullArticle={handleCopyFullArticle}
                  onDownloadImage={handleDownloadImage}
                  onGenerateHeaderImage={handleGenerateHeaderImage}
                  onGenerateTeaserPost={
                    canGenerateTeaser
                      ? () => void handleGenerateTeaser('post')
                      : undefined
                  }
                  onGenerateTeaserThread={
                    canGenerateTeaser
                      ? () => void handleGenerateTeaser('thread')
                      : undefined
                  }
                  isGeneratingImage={isGeneratingImage}
                  isGeneratingTeaser={!!generatingTeaserFormat}
                />
              )}

              {article?.coverImageUrl ? (
                <div
                  className="relative aspect-[1200/630] w-full overflow-hidden rounded-lg bg-muted"
                  data-testid="article-cover-preview"
                >
                  <Image
                    src={article.coverImageUrl}
                    alt={form.label || 'Article cover'}
                    fill
                    unoptimized
                    className="object-cover"
                  />
                </div>
              ) : null}

              <ArticleEditForm form={form} setFormField={setFormField} />
            </>
          )}
        </div>

        {/* Right column */}
        <ArticleSidebar
          form={form}
          article={article}
          destination={destination}
          isDirty={isDirty}
          isScoringSeo={isScoringSeo}
          onScoreSeo={handleScoreSeo}
          access={
            isXArticle
              ? undefined
              : { isSaving: isSavingAccess, onSave: handleSaveAccess }
          }
          delivery={{
            isSavingExternalUrl,
            onDelivered: handleArticleDelivered,
            onSaveExternalUrl: handleSaveExternalUrl,
          }}
        />
      </div>
    </div>
  );
}
