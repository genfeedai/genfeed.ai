import NewsletterEditorContent from '@app/(protected)/[orgSlug]/[brandSlug]/edit/newsletter/[id]/content';
import type { DetailPageProps } from '@/props/pages/page.props';

export default async function NewsletterIssueContent({
  params,
}: DetailPageProps) {
  const { id } = await params;
  return <NewsletterEditorContent artifactId={id} />;
}
