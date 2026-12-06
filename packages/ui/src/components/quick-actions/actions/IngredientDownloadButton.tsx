'use client';

import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import { WATERMARK_EXPORT_ERROR_NAME } from '@genfeedai/contracts/constants';
import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';
import { useAuthedService } from '@genfeedai/hooks/auth/use-authed-service/use-authed-service';
import type { IngredientDownloadButtonProps } from '@genfeedai/props/content/quick-actions.props';
import { IngredientsService } from '@genfeedai/services/content/ingredients.service';
import { NotificationsService } from '@genfeedai/services/core/notifications.service';
import { Button } from '@ui/primitives/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@ui/primitives/dropdown-menu';
import {
  QUICK_ACTION_COMPACT_TRIGGER_CLASS,
  QUICK_ACTION_TRIGGER_CLASS,
} from '@ui/quick-actions/quick-actions.constants';
import { ChevronDown, Download } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useRef, useState } from 'react';

export default function IngredientDownloadButton({
  ingredientId,
  disabled,
  onDownloadOriginal,
  isCompact = false,
}: IngredientDownloadButtonProps) {
  const translate = useTranslations('ui.watermarkDownload');
  const [isDownloading, setIsDownloading] = useState(false);
  const inFlight = useRef(false);
  const getService = useAuthedService((token) =>
    IngredientsService.getInstance(token),
  );

  async function download(watermark: boolean) {
    if (inFlight.current) return;
    inFlight.current = true;
    setIsDownloading(true);
    try {
      if (watermark) {
        const service = await getService();
        await service.downloadWatermarked(ingredientId);
      } else {
        await onDownloadOriginal();
      }
    } catch (error) {
      // The API says why a watermark export was refused (no watermark set up,
      // brand missing, ...); show that instead of a generic failure, and keep
      // the toast up long enough to read.
      const reason =
        watermark &&
        error instanceof Error &&
        error.name === WATERMARK_EXPORT_ERROR_NAME
          ? error.message
          : null;
      NotificationsService.getInstance().error(translate('errorTitle'), {
        description:
          reason ?? translate(watermark ? 'watermarkError' : 'error'),
        duration: 10_000,
      });
    } finally {
      inFlight.current = false;
      setIsDownloading(false);
    }
  }

  const isBusyOrDisabled = disabled || isDownloading;

  const menuContent = (
    <DropdownMenuContent
      align="end"
      collisionPadding={8}
      data-quick-actions-dropdown="true"
      onClick={(event) => event.stopPropagation()}
      onPointerDown={(event) => event.stopPropagation()}
    >
      <DropdownMenuItem
        className="text-xs font-medium"
        disabled={isBusyOrDisabled}
        onSelect={() => void download(false)}
      >
        {translate('original')}
      </DropdownMenuItem>
      <DropdownMenuItem
        className="text-xs font-medium"
        disabled={isBusyOrDisabled}
        onSelect={() => void download(true)}
      >
        {translate('branded')}
      </DropdownMenuItem>
    </DropdownMenuContent>
  );

  if (isCompact) {
    return (
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            variant={ButtonVariant.UNSTYLED}
            withWrapper={false}
            className={cn(
              QUICK_ACTION_TRIGGER_CLASS,
              QUICK_ACTION_COMPACT_TRIGGER_CLASS,
            )}
            ariaLabel={translate('options')}
            tooltip={translate('options')}
            tooltipPosition="top"
            isDisabled={isBusyOrDisabled}
            isLoading={isDownloading}
            icon={<Download aria-hidden="true" className="size-4" />}
          />
        </DropdownMenuTrigger>
        {menuContent}
      </DropdownMenu>
    );
  }

  return (
    <div
      className="flex items-center"
      role="group"
      aria-label={translate('options')}
    >
      <Button
        variant={ButtonVariant.GHOST}
        size={ButtonSize.SM}
        withWrapper={false}
        className="justify-center rounded-r-none px-2"
        ariaLabel={translate('original')}
        tooltip={translate('original')}
        tooltipPosition="top"
        isDisabled={isBusyOrDisabled}
        isLoading={isDownloading}
        icon={<Download aria-hidden="true" className="size-4" />}
        onClick={() => void download(false)}
      />
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            variant={ButtonVariant.GHOST}
            size={ButtonSize.SM}
            withWrapper={false}
            className="justify-center rounded-l-none border-l border-border px-1.5"
            ariaLabel={translate('options')}
            tooltip={translate('options')}
            tooltipPosition="top"
            isDisabled={isBusyOrDisabled}
          >
            <ChevronDown aria-hidden="true" className="size-4" />
          </Button>
        </DropdownMenuTrigger>
        {menuContent}
      </DropdownMenu>
    </div>
  );
}
