'use client';

import {
  ButtonSize,
  ButtonVariant,
  CardGap,
  CardPadding,
  formatEnumLabel,
  IngredientStatus,
} from '@genfeedai/contracts';
import { createLibraryAssetRoute } from '@genfeedai/contracts/constants';
import { useOrgUrl } from '@hooks/navigation/use-org-url';
import Card from '@ui/card/Card';
import { Button } from '@ui/primitives/button';
import { Download, Images, Send } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import RunMedia from '@/features/workflows/components/run-detail/RunMedia';
import type { RunResultCardProps } from '@/features/workflows/props/run-detail.props';

/** One result with what to do next: post it, download it, find it again. */
export default function RunResultCard({
  ingredient,
  isDownloading,
  isLoading,
  onDownload,
  onUseInPost,
  output,
}: RunResultCardProps) {
  const translate = useTranslations('pages.automation.workflows.runDetail');
  const { href } = useOrgUrl();
  const usable =
    ingredient &&
    !output.isDeleted &&
    ingredient.status !== IngredientStatus.FAILED &&
    ingredient.status !== IngredientStatus.PROCESSING
      ? ingredient
      : null;

  return (
    <Card
      className="overflow-hidden"
      gap={CardGap.NONE}
      padding={CardPadding.NONE}
    >
      <RunMedia ingredient={ingredient} isLoading={isLoading} output={output} />
      <div className="flex flex-wrap items-center justify-between gap-2 p-4">
        <p className="min-w-0 truncate text-sm font-medium text-foreground">
          {ingredient?.metadataLabel || formatEnumLabel(output.category)}
        </p>
        {usable ? (
          <div className="flex flex-wrap items-center gap-2">
            <Button
              icon={<Send aria-hidden="true" className="size-4" />}
              label={translate('useInPost')}
              onClick={() => onUseInPost(usable)}
              size={ButtonSize.SM}
              variant={ButtonVariant.SECONDARY}
              withWrapper={false}
            />
            <Button
              icon={<Download aria-hidden="true" className="size-4" />}
              isDisabled={isDownloading}
              label={translate('download')}
              onClick={() => onDownload(usable)}
              size={ButtonSize.SM}
              variant={ButtonVariant.GHOST}
              withWrapper={false}
            />
            <Button
              asChild
              size={ButtonSize.SM}
              variant={ButtonVariant.GHOST}
              withWrapper={false}
            >
              <Link
                href={href(createLibraryAssetRoute(usable.category, usable.id))}
              >
                <Images aria-hidden="true" className="size-4" />
                {translate('openInLibrary')}
              </Link>
            </Button>
          </div>
        ) : null}
      </div>
    </Card>
  );
}
