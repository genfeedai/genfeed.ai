'use client';

import { AppPublishingCatalogBoundary } from '@app-i18n/AppGlobalModalIntlBoundary';
import {
  ContextSidebarOutlet,
  useContextSidebar,
} from '@contexts/ui/context-sidebar-context';
import { PageScope } from '@genfeedai/contracts';
import { useOrgUrl } from '@genfeedai/hooks/navigation/use-org-url';
import { getPublishingPostHref } from '@helpers/content/posts.helper';
import { ErrorBoundary } from '@ui/display/error-boundary/ErrorBoundary';
import { useTranslations } from 'next-intl';
import type { ReactElement } from 'react';
import PostDetailPanel from '@/features/posts/detail/PostDetailPanel';
import ResultDetailsFrame from './ResultDetailsFrame';

/** The name the panel gives the post it shows. */
function PostTitle(): string {
  const translate = useTranslations('agent.resultModal');

  return useContextSidebar()?.selection?.title || translate('title');
}

/** A saved or scheduled post, as Publishing shows it beside its list. */
export default function PostResultDetails({
  onClose,
  postId,
}: {
  onClose: () => void;
  postId: string;
}): ReactElement {
  const translate = useTranslations('agent.resultModal');
  const { href } = useOrgUrl();

  return (
    <ResultDetailsFrame
      onClose={onClose}
      page={{
        href: href(getPublishingPostHref(postId)),
        label: translate('openPost'),
      }}
      title={<PostTitle />}
    >
      <ContextSidebarOutlet />
      <AppPublishingCatalogBoundary>
        <ErrorBoundary presentation="inline">
          <PostDetailPanel
            onClose={onClose}
            postId={postId}
            scope={PageScope.PUBLISHING}
          />
        </ErrorBoundary>
      </AppPublishingCatalogBoundary>
    </ResultDetailsFrame>
  );
}
