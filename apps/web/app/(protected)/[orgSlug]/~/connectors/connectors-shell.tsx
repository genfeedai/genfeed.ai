'use client';

import type { LayoutProps } from '@props/layout/layout.props';
import { ErrorBoundary } from '@ui/display/error-boundary/ErrorBoundary';
import Container from '@ui/layout/container/Container';
import { Plug } from 'lucide-react';
import { usePathname } from 'next/navigation';
import { useTranslations } from 'next-intl';

/**
 * What an organization connects (#9905): agents, AI providers, API keys and
 * webhooks. It lives at `/:org/~/connectors/*` and, so the brand stays
 * selected, at `/:org/:brand/connectors/*`. The sections are rows in the
 * Connectors sidebar, never a tab strip or a menu in the page. A section that
 * fails to load shows its own error and leaves the sidebar, and so the other
 * sections, usable.
 *
 * The shell adds no page chrome of its own: a section with controls (the
 * Genfeed API keys list has search, filters and Create in the sub-bar) owns its
 * `Container`, and the others wrap themselves in `ConnectorsSection`.
 */
export default function ConnectorsShell({ children }: LayoutProps) {
  const translate = useTranslations('pages.connectors');
  const pathname = usePathname();

  return (
    <ErrorBoundary
      description={translate('sectionErrorDescription')}
      key={pathname}
      presentation="inline"
      title={translate('sectionErrorTitle')}
    >
      {children}
    </ErrorBoundary>
  );
}

/** A section with no controls: a padded body and a screen-reader title, no sub-bar (an empty bar under the topbar is just a line). */
export function ConnectorsSection({ children }: LayoutProps) {
  const translate = useTranslations('pages.connectors');

  return (
    <Container
      icon={Plug}
      label={translate('title')}
      moduleChrome={false}
      titleVisibility="sr-only"
    >
      {children}
    </Container>
  );
}
