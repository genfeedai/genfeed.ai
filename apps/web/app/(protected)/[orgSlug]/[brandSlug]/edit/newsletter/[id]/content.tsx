'use client';
import { useRegisterBreadcrumbLeaf } from '@genfeedai/contexts/ui/breadcrumb-leaf-context';
import { APP_ROUTES } from '@genfeedai/contracts/constants';
import { formatNewsletterStatusLabel } from '@helpers/content/newsletters.helper';
import { useOrgUrl } from '@hooks/navigation/use-org-url';
import { SkeletonCard } from '@ui/display/skeleton/skeleton';
import { Badge } from '@ui/primitives/badge';
import { useTranslations } from 'next-intl';
import NewsletterSendCard from '@/features/newsletter/send/NewsletterSendCard';
import PostDetailUnavailable from '@/features/posts/detail/components/PostDetailUnavailable';
import type { ArtifactEditorPageProps } from '@/props/content/artifact-editor.props';
import ArtifactEditorShell from '../../artifact-editor-shell';
import NewsletterContextReview from '../newsletter-context-review';
import NewsletterDeliveryCard from '../newsletter-delivery-card';
import NewsletterEditor, {
  NewsletterEditorActions,
} from '../newsletter-editor';
import { useNewsletterEditor } from '../useNewsletterEditor';

export default function NewsletterEditorContent({
  artifactId,
}: ArtifactEditorPageProps) {
  const {
    contextPreview,
    isEditorDirty,
    editorState,
    handleApprove,
    handleArchive,
    handleDelivered,
    handleEditorChange,
    handlePublish,
    handleRegenerate,
    handleSave,
    handleSaveExternalUrl,
    isLoading,
    isSavingExternalUrl,
    loadingAction,
    newsletter,
  } = useNewsletterEditor(artifactId);
  useRegisterBreadcrumbLeaf(artifactId ?? '', newsletter?.label);
  const { href } = useOrgUrl();
  const translate = useTranslations('pages.posts.desk');

  if (!newsletter) {
    if (isLoading) {
      return (
        <div className="container mx-auto flex flex-1 flex-col p-6">
          <SkeletonCard />
        </div>
      );
    }

    return (
      <div className="container mx-auto flex flex-1 flex-col p-6">
        <PostDetailUnavailable
          backLabel={translate('backToIssues')}
          description={translate('newsletterMissingDescription')}
          kind="not-found"
          postsListHref={href(APP_ROUTES.NEWSLETTER.ISSUES)}
          title={translate('newsletterMissingTitle')}
        />
      </div>
    );
  }

  return (
    <ArtifactEditorShell
      actions={
        <NewsletterEditorActions
          isEditorDirty={isEditorDirty}
          loadingAction={loadingAction}
          selectedNewsletter={newsletter}
          onApprove={handleApprove}
          onArchive={handleArchive}
          onPublish={handlePublish}
          onRegenerate={handleRegenerate}
          onSave={handleSave}
        />
      }
      artifactLabel="Newsletter"
      badges={
        <Badge status={newsletter.status}>
          {formatNewsletterStatusLabel(newsletter.status)}
        </Badge>
      }
      description="Draft, revise, approve, then publish when the issue is ready."
      isDirty={isEditorDirty}
      title={newsletter.label}
    >
      <div className="grid gap-6 xl:grid-cols-[1.35fr_0.65fr]">
        <NewsletterEditor
          editorState={editorState}
          onEditorChange={handleEditorChange}
        />

        <div className="space-y-6">
          <NewsletterSendCard isDirty={isEditorDirty} newsletter={newsletter} />
          <NewsletterDeliveryCard
            isDirty={isEditorDirty}
            isSavingExternalUrl={isSavingExternalUrl}
            newsletter={newsletter}
            onDelivered={handleDelivered}
            onSaveExternalUrl={handleSaveExternalUrl}
          />
          <NewsletterContextReview contextPreview={contextPreview} />
        </div>
      </div>
    </ArtifactEditorShell>
  );
}
