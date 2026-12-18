'use client';

import { ButtonSize, ButtonVariant, CardPadding } from '@genfeedai/contracts';
import { createPublishingApprovalsRoute } from '@genfeedai/contracts/constants';
import type { NewsDraftKind } from '@genfeedai/contracts/interfaces';
import { getRelativeTime } from '@helpers/formatting/date/date.helper';
import { useOrgUrl } from '@hooks/navigation/use-org-url';
import Card from '@ui/card/Card';
import { MASONRY_MEDIA_HOVER_CLASS } from '@ui/masonry/shared/masonry-hover-motion';
import { Badge } from '@ui/primitives/badge';
import { Button } from '@ui/primitives/button';
import { MetaLine } from '@ui/typography/meta-line';
import { Text } from '@ui/typography/text';
import { FileText, ImageIcon, PenLine } from 'lucide-react';
import Image from 'next/image';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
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
  const imageUrl = getSafeExternalUrl(item.imageUrl);
  const [failedImage, setFailedImage] = useState<string | null>(null);
  const headline = (
    <>
      {imageUrl?.startsWith('https://') && imageUrl !== failedImage ? (
        <span className="-mx-3 -mt-3 mb-3 block overflow-hidden">
          <Image
            alt=""
            className={`h-auto max-h-96 w-full object-cover ${MASONRY_MEDIA_HOVER_CLASS}`}
            data-motion="allow"
            height={450}
            width={800}
            onError={() => setFailedImage(imageUrl)}
            referrerPolicy="no-referrer"
            src={imageUrl}
            unoptimized
          />
        </span>
      ) : null}
      {item.title}
    </>
  );

  return (
    <Card
      as="article"
      className="overflow-hidden"
      padding={CardPadding.SM}
      isHeaderInside
      isLabelWrapped
      label={
        sourceUrl ? (
          <a
            className="group/tile block hover:underline"
            href={sourceUrl}
            rel="noopener noreferrer"
            target="_blank"
          >
            {headline}
          </a>
        ) : (
          headline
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
