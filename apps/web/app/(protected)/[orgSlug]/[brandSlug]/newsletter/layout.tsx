import AppPageIntlProvider from '@app-i18n/AppPageIntlProvider';
import messages from '@app-i18n/page-scopes/publishing';
import type { LayoutProps } from '@props/layout/layout.props';
import { Suspense } from 'react';

export default function NewsletterLayout({ children }: LayoutProps) {
  return (
    <AppPageIntlProvider pages={messages}>
      <Suspense fallback={null}>{children}</Suspense>
    </AppPageIntlProvider>
  );
}
