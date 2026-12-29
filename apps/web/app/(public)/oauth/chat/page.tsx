import { createPageMetadata } from '@helpers/media/metadata/page-metadata.helper';
import { Suspense } from 'react';
import ChatAccountLinkPage from './content';

export const generateMetadata = createPageMetadata('Connect chat account');

export default function ChatAccountLinkRoute() {
  return (
    <Suspense fallback={null}>
      <ChatAccountLinkPage />
    </Suspense>
  );
}
