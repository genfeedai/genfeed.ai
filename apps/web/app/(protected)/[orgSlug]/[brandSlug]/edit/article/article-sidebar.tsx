import { ArticleStatus, formatEnumLabel } from '@genfeedai/contracts';
import { MetaLine } from '@ui/typography/meta-line';
import SeoScorecard from '@/components/evaluation/seo-scorecard/SeoScorecard';
import InspectorSection from '@/components/posts/post-detail-sidebar/InspectorSection';
import type { ArticleSidebarProps } from '@/features/studio/props/article-sidebar.props';
import ArticleAccessCard from './article-access-card';
import ArticleDeliveryCard from './article-delivery-card';
import ArticlePublicPageCard from './article-public-page-card';

export default function ArticleSidebar({
  form,
  article,
  destination,
  isDirty = false,
  isScoringSeo = false,
  onScoreSeo,
  access,
  delivery,
}: ArticleSidebarProps) {
  const isPublished = form.status === ArticleStatus.PUBLISHED;
  const seoScore = article?.seoScore ?? article?.seoBreakdown?.score;
  const facts = article
    ? [
        formatEnumLabel(form.status),
        `${article.wordCount || 0} words`,
        `${article.readingTime || 0} min read`,
        form.category,
      ]
    : [];

  return (
    <div className="space-y-4">
      {article && (
        <MetaLine
          as="p"
          data-testid="article-facts"
          className="capitalize"
          items={facts}
        />
      )}

      {article && (
        <ArticlePublicPageCard
          article={article}
          destination={destination}
          isPublished={isPublished}
          summary={form.summary}
          title={form.label}
        />
      )}

      {article && access && destination.isHostedOnWebsite && (
        <ArticleAccessCard
          article={article}
          isSaving={access.isSaving}
          onSave={access.onSave}
        />
      )}

      {article && delivery && (
        <ArticleDeliveryCard
          article={article}
          content={form.content}
          isDirty={isDirty}
          isSavingExternalUrl={delivery.isSavingExternalUrl}
          onDelivered={delivery.onDelivered}
          onSaveExternalUrl={delivery.onSaveExternalUrl}
        />
      )}

      {article && (
        <InspectorSection
          key={isPublished ? 'published' : 'draft'}
          title="SEO"
          summary={
            typeof seoScore === 'number'
              ? `${Math.round(seoScore)}/100`
              : 'Not scored'
          }
          isDefaultOpen={!isPublished}
          testId="article-seo"
        >
          <SeoScorecard
            variant="embedded"
            score={article.seoScore}
            scorecard={article.seoBreakdown}
            contentTypeLabel="article"
            isScoring={isScoringSeo}
            hasUnsavedChanges={isDirty}
            onScore={onScoreSeo}
          />
        </InspectorSection>
      )}
    </div>
  );
}
