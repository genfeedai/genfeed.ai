'use client';

import { APP_ROUTES } from '@genfeedai/contracts/constants';
import { useAuthedQuery } from '@hooks/auth/use-authed-query/use-authed-query';
import { useCollectionScope } from '@hooks/navigation/use-collection-scope/use-collection-scope';
import { useOrgUrl } from '@hooks/navigation/use-org-url';
import { NewslettersService } from '@services/content/newsletters.service';
import Container from '@ui/layout/container/Container';
import Pagination from '@ui/navigation/pagination/Pagination';
import { Badge } from '@ui/primitives/badge';
import { Button } from '@ui/primitives/button';
import { FileText } from 'lucide-react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';

function createService(token: string) {
  return NewslettersService.getInstance(token);
}

export default function NewsletterIssuesPage() {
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
      label="Issues"
      icon={FileText}
      right={<Link href={href(APP_ROUTES.NEWSLETTER.WRITE)}>Write issue</Link>}
    >
      {issues.isLoading ? (
        <p role="status">Loading issues…</p>
      ) : issues.isError ? (
        <div role="alert">
          <p>Could not load newsletter issues.</p>
          <Button label="Try again" onClick={() => void issues.refetch()} />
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
              <Badge status={issue.status}>{issue.status}</Badge>
            </Link>
          ))}
        </div>
      ) : (
        <div className="space-y-3 py-12 text-center">
          <h2 className="text-lg font-semibold">Write your first issue</h2>
          <p>
            Start with a blank page. Save your draft, then preview and approve
            it before sending.
          </p>
          <Link href={href(APP_ROUTES.NEWSLETTER.WRITE)}>Write issue</Link>
        </div>
      )}
      {issues.data && issues.data.totalPages > 1 ? (
        <Pagination
          currentPage={page}
          totalPages={issues.data.totalPages}
          totalItems={issues.data.total}
          totalLabel="issues"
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
