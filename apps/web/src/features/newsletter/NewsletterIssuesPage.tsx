'use client';

import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import { APP_ROUTES } from '@genfeedai/contracts/constants';
import { useAuthedQuery } from '@hooks/auth/use-authed-query/use-authed-query';
import { useCollectionScope } from '@hooks/navigation/use-collection-scope/use-collection-scope';
import { useOrgUrl } from '@hooks/navigation/use-org-url';
import { NewslettersService } from '@services/content/newsletters.service';
import Container from '@ui/layout/container/Container';
import Pagination from '@ui/navigation/pagination/Pagination';
import { Badge } from '@ui/primitives/badge';
import { Button } from '@ui/primitives/button';
import { EmptyState } from '@ui/primitives/empty-state';
import { InlineMessage } from '@ui/primitives/inline-message';
import { FileText, PenLine } from 'lucide-react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';

function createService(token: string) {
  return NewslettersService.getInstance(token);
}

export default function NewsletterIssuesPage() {
  const translate = useTranslations('pages.publishing.newsletter.module');
  const { brandId } = useCollectionScope();
  const { href } = useOrgUrl();
  const search = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const page = Math.max(1, Number(search.get('page')) || 1);
  const issues = useAuthedQuery({
    enabled: Boolean(brandId),
    service: createService,
    queryKey: ['newsletter-issues', brandId, page],
    queryFn: (service, signal) =>
      service.findAllPage({ brandId, page, limit: 25 }, signal),
  });
  return (
    <Container
      label={translate('issues')}
      icon={FileText}
      right={
        <Button asChild size={ButtonSize.SM} variant={ButtonVariant.DEFAULT}>
          <Link href={href(APP_ROUTES.NEWSLETTER.WRITE)}>
            <PenLine className="size-4" />
            {translate('writeIssue')}
          </Link>
        </Button>
      }
    >
      {issues.isLoading ? (
        <InlineMessage tone="muted">{translate('loadingIssues')}</InlineMessage>
      ) : issues.isError ? (
        <div role="alert">
          <EmptyState
            surface="card"
            title={translate('loadError')}
            action={{
              label: translate('retry'),
              onClick: () => void issues.refetch(),
            }}
          />
        </div>
      ) : issues.data?.items.length ? (
        <div className="divide-y divide-border">
          {issues.data.items.map((issue) => (
            <Link
              key={issue.id}
              href={href(`${APP_ROUTES.NEWSLETTER.ISSUES}/${issue.id}`)}
              className="flex items-center justify-between gap-4 py-4"
            >
              <div>
                <h2 className="font-medium">{issue.label}</h2>
                <p className="text-sm text-muted-foreground">
                  {issue.summary || issue.topic}
                </p>
              </div>
              <Badge status={issue.status}>
                {translate(`status.${issue.status}`)}
              </Badge>
            </Link>
          ))}
        </div>
      ) : (
        <EmptyState
          surface="card"
          title={translate('firstIssue')}
          description={translate('firstIssueDescription')}
          actions={
            <Button
              asChild
              size={ButtonSize.SM}
              variant={ButtonVariant.DEFAULT}
            >
              <Link href={href(APP_ROUTES.NEWSLETTER.WRITE)}>
                <PenLine className="size-4" />
                {translate('writeIssue')}
              </Link>
            </Button>
          }
        />
      )}
      {issues.data && issues.data.totalPages > 1 ? (
        <Pagination
          currentPage={page}
          totalPages={issues.data.totalPages}
          totalItems={issues.data.total}
          totalLabel={translate('issuesLabel')}
          onPageChange={(next) => {
            const params = new URLSearchParams(search.toString());
            params.set('page', String(next));
            router.replace(`${pathname}?${params}`);
          }}
        />
      ) : null}
    </Container>
  );
}
