'use client';

import {
  formatPlatformLabel,
  PublishApprovalMethod,
} from '@genfeedai/contracts';
import type { IPublishApprovalHistoryItem } from '@genfeedai/contracts/interfaces';
import { getPublishingPostHref } from '@helpers/content/posts.helper';
import { useOrgUrl } from '@hooks/navigation/use-org-url';
import type { TableColumn } from '@props/ui/display/table.props';
import CollectionSection from '@ui/collection/CollectionSection';
import AppTable from '@ui/display/table/Table';
import TableDateCell from '@ui/display/table/TableDateCell';
import { Badge } from '@ui/primitives/badge';
import NextLink from 'next/link';
import { useTranslations } from 'next-intl';
import { useMemo } from 'react';
import type { PublishApprovalHistorySectionProps } from '@/props/publishing/publish-approval-history.props';

/** The ways of saying yes Genfeed saw for itself. */
const WITNESSED_METHODS: readonly PublishApprovalMethod[] = [
  PublishApprovalMethod.APP,
  PublishApprovalMethod.CARD,
];

/**
 * Recent publish approvals and how each was given, so a post that went out on a
 * yes an agent reported is as visible as one approved here (#12622).
 */
export default function PublishApprovalHistorySection({
  error,
  items,
}: PublishApprovalHistorySectionProps) {
  const translate = useTranslations('pages.publishing.review');
  const { href } = useOrgUrl();

  const columns = useMemo<TableColumn<IPublishApprovalHistoryItem>[]>(
    () => [
      {
        header: translate('approvalHistory.post'),
        key: 'postLabel',
        render: (item) => (
          <NextLink
            className="line-clamp-1 font-medium hover:underline"
            href={href(getPublishingPostHref(item.postId))}
          >
            {item.postLabel}
          </NextLink>
        ),
        subtext: (item) =>
          item.platforms
            .map((platform) => formatPlatformLabel(platform) ?? platform)
            .join(', '),
      },
      {
        header: translate('approvalHistory.method'),
        key: 'method',
        render: (item) => (
          <Badge
            variant={
              WITNESSED_METHODS.includes(item.method) ? 'success' : 'secondary'
            }
          >
            {translate(`approvalMethod.${item.method}`)}
          </Badge>
        ),
      },
      {
        header: translate('approvalHistory.account'),
        key: 'actorLabel',
        render: (item) => item.actorLabel ?? '-',
      },
      {
        header: translate('approvalHistory.approvedAt'),
        key: 'approvedAt',
        render: (item) => <TableDateCell value={item.approvedAt} />,
      },
      {
        header: translate('approvalHistory.scheduledAt'),
        key: 'scheduledAt',
        render: (item) => (
          <TableDateCell
            emptyLabel={translate('approval.publishNow')}
            value={item.scheduledAt}
          />
        ),
      },
      {
        header: translate('approval.status'),
        key: 'status',
        render: (item) => translate(`approvalStatus.${item.status}`),
      },
    ],
    [href, translate],
  );

  return (
    <CollectionSection
      className="mt-8"
      data-testid="publish-approval-history"
      description={translate('approvalHistory.description')}
      error={error ? translate('approvalHistory.loadFailed') : undefined}
      itemCount={items.length}
      title={translate('approvalHistory.title')}
    >
      <AppTable
        ariaLabel={translate('approvalHistory.title')}
        columns={columns}
        getRowKey={(item) => item.id}
        items={items}
      />
    </CollectionSection>
  );
}
