import NewsletterEditorContent from '@app/(protected)/[orgSlug]/[brandSlug]/edit/newsletter/[id]/content';
import { Suspense } from 'react';
import type { DetailPageProps } from '@/props/pages/page.props';

async function Editor({ params }: DetailPageProps) {
  const { id } = await params;
  return <NewsletterEditorContent artifactId={id} />;
}
export default function Page(props: DetailPageProps) {
  return (
    <Suspense fallback={null}>
      <Editor {...props} />
    </Suspense>
  );
}
