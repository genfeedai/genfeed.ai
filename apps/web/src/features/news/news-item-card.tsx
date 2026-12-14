'use client';

import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import { createPublishingApprovalsRoute } from '@genfeedai/contracts/constants';
import type { NewsDraftKind } from '@genfeedai/contracts/interfaces';
import { getRelativeTime } from '@helpers/formatting/date/date.helper';
import { useOrgUrl } from '@hooks/navigation/use-org-url';
import Card from '@ui/card/Card';
import { Badge } from '@ui/primitives/badge';
import { Button } from '@ui/primitives/button';
import { MetaLine } from '@ui/typography/meta-line';
import { Text } from '@ui/typography/text';
import { FileText, ImageIcon, PenLine } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import type { NewsItemCardProps } from '@/features/news/news.types';
import { getSafeExternalUrl } from '@/features/trends/shared/safe-external-url';

const DRAFT_ACTIONS = [
  { icon: PenLine, kind: 'post', labelKey: 'draftPost', openKey: 'openPost' },
  {
    icon: FileText,
    kind: 'article',
    labelKey: 'draftArticle',
    openKey: 'openArticle',
  },
  {
    icon: ImageIcon,
    kind: 'image',
    labelKey: 'generateImage',
    openKey: 'openImage',
  },
] as const satisfies readonly { kind: NewsDraftKind; [key: string]: unknown }[];

/** One story, and the three drafts a click can make from it. */
export default function NewsItemCard({
  draftStateOf,
  item,
  onDraft,
}: NewsItemCardProps) {
  const translate = useTranslations('ui.discovery.news');
  const { href } = useOrgUrl();
  const sourceUrl = getSafeExternalUrl(item.url);

  return (
    <Card
      as="article"
      className="h-full"
      isHeaderInside
      isLabelWrapped
      label={
        sourceUrl ? (
          <a
            className="hover:underline"
            href={sourceUrl}
            rel="noopener noreferrer"
            target="_blank"
          >
            {item.title}
          </a>
        ) : (
          item.title
        )
      }
      actions={
        <div className="flex flex-wrap gap-2">
          {DRAFT_ACTIONS.map(({ icon: Icon, kind, labelKey, openKey }) => {
            const state = draftStateOf(item, kind);
            return state?.status === 'ready' ? (
              <Button
                key={kind}
                asChild
                size={ButtonSize.SM}
                variant={ButtonVariant.GHOST}
              >
                <Link
                  href={href(
                    createPublishingApprovalsRoute({ run: state.turboRunId }),
                  )}
                >
                  {translate(openKey)}
                </Link>
              </Button>
            ) : (
              <Button
                key={kind}
                icon={<Icon />}
                isLoading={state?.status === 'drafting'}
                onClick={() => onDraft(item, kind)}
                size={ButtonSize.SM}
                variant={ButtonVariant.SECONDARY}
              >
                {translate(labelKey)}
              </Button>
            );
          })}
        </div>
      }
    >
      <MetaLine
        items={[
          item.sourceName,
          item.publishedAt ? getRelativeTime(item.publishedAt) : null,
        ]}
      />
      {item.summary ? (
        <Text as="p" className="line-clamp-3" color="muted" size="sm">
          {item.summary}
        </Text>
      ) : null}
      {item.matchedTerms.length > 0 ? (
        <div className="flex flex-wrap gap-1">
          {item.matchedTerms.map((term) => (
            <Badge key={term}>{term}</Badge>
          ))}
        </div>
      ) : null}
    </Card>
  );
}
