import { createPageMetadata } from '@helpers/media/metadata/page-metadata.helper';
import { Suspense } from 'react';
import LibraryPromptsPage from '@/features/library/prompts/library-prompts-page';

export const generateMetadata = createPageMetadata('Prompts');

export default function LibraryPromptsRoute() {
  return (
    <Suspense fallback={null}>
      <LibraryPromptsPage />
    </Suspense>
  );
}
