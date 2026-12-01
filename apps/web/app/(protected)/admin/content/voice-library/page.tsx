import VoicesLibraryPage from '@protected/content/voice-library/voices-library-page';
import { Suspense } from 'react';
import { createAdminPageMetadata } from '@/server/admin-page-metadata.server';

export const generateMetadata = createAdminPageMetadata('voiceLibrary');

export default function AdminLibraryVoicesPage() {
  return (
    <Suspense fallback={null}>
      <VoicesLibraryPage />
    </Suspense>
  );
}
