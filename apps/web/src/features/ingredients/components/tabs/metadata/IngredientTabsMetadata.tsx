'use client';

import {
  ButtonSize,
  ButtonVariant,
  formatEnumLabel,
} from '@genfeedai/contracts';
import type { IUser } from '@genfeedai/contracts/interfaces';
import type { IngredientTabsMetadataProps } from '@genfeedai/contracts/interfaces/components/ingredient-tabs.interface';
import { formatShortDate } from '@genfeedai/helpers/formatting/date/short-date.helper';
import { useAuthedService } from '@genfeedai/hooks/auth/use-authed-service/use-authed-service';
import { IngredientsService } from '@genfeedai/services/content/ingredients.service';
import { logger } from '@genfeedai/services/core/logger.service';
import { NotificationsService } from '@genfeedai/services/core/notifications.service';
import { Alert } from '@ui/primitives/alert';
import { Badge } from '@ui/primitives/badge';
import { Button } from '@ui/primitives/button';
import { RefreshCw } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';

function formatValue(
  value: number,
  formatter: (val: number) => string,
): string {
  if (value === 0) {
    return '-';
  }
  return formatter(value);
}

export default function IngredientTabsMetadata({
  ingredient,
  onRefresh,
}: IngredientTabsMetadataProps) {
  const translate = useTranslations('pages.ingredientTabs');

  const [isRefreshing, setIsRefreshing] = useState(false);
  const notificationsService = NotificationsService.getInstance();

  const getIngredientsService = useAuthedService((token: string) =>
    IngredientsService.getInstance(token),
  );

  const user = ingredient.user as IUser;

  // Check if metadata object exists and get values directly from ingredient.metadata
  const metadataExists =
    typeof ingredient.metadata === 'object' && ingredient.metadata !== null;

  // Access metadata properties directly if it's an object
  const metadataObj = metadataExists ? ingredient.metadata : null;
  const metadataWidth =
    metadataObj && typeof metadataObj === 'object' && 'width' in metadataObj
      ? (metadataObj as { width?: number }).width
      : null;

  const metadataHeight =
    metadataObj && typeof metadataObj === 'object' && 'height' in metadataObj
      ? (metadataObj as { height?: number }).height
      : null;

  const metadataDuration =
    metadataObj && typeof metadataObj === 'object' && 'duration' in metadataObj
      ? (metadataObj as { duration?: number }).duration
      : null;

  // Default values indicate missing/invalid metadata
  // Defaults: width=1080, height=1920, duration=8, size=0
  // If metadata doesn't exist OR values match defaults, treat as invalid
  const hasZeroOrUnknownWidth =
    !metadataExists ||
    ingredient.metadataWidth === 0 ||
    (ingredient.metadataWidth === 1080 && metadataWidth == null);

  const hasZeroOrUnknownHeight =
    !metadataExists ||
    ingredient.metadataHeight === 0 ||
    (ingredient.metadataHeight === 1920 && metadataHeight == null);

  const hasZeroOrUnknownDuration =
    !metadataExists ||
    ingredient.metadataDuration === 0 ||
    (ingredient.metadataDuration === 8 && metadataDuration == null);

  const hasZeroOrUnknownSize = !metadataExists || ingredient.metadataSize === 0;

  const hasInvalidMetadata =
    hasZeroOrUnknownWidth ||
    hasZeroOrUnknownHeight ||
    hasZeroOrUnknownDuration ||
    hasZeroOrUnknownSize;

  const metadataRows = [
    // Dimensions: always show, use '-' for zero/unknown, otherwise use getters
    {
      label: translate('dimensions'),
      value:
        hasZeroOrUnknownWidth || hasZeroOrUnknownHeight
          ? `${formatValue(ingredient.metadataWidth ?? 0, (w) => w.toString())}x${formatValue(ingredient.metadataHeight ?? 0, (h) => h.toString())}`
          : `${ingredient.metadataWidth ?? 0}x${ingredient.metadataHeight ?? 0}`,
    },
    // Duration: always show, use '-' for zero/unknown, otherwise use getter
    {
      label: translate('duration'),
      value: hasZeroOrUnknownDuration
        ? formatValue(
            ingredient.metadataDuration ?? 0,
            (d) => `${Math.round(d)}s`,
          )
        : `${Math.round(ingredient.metadataDuration ?? 0)}s`,
    },
    // File Size: always show, use '-' for zero/unknown, otherwise use getter
    {
      label: translate('fileSize'),
      value: hasZeroOrUnknownSize
        ? formatValue(
            ingredient.metadataSize ?? 0,
            (s) => `${(s / 1024 / 1024).toFixed(2)} MB`,
          )
        : `${((ingredient.metadataSize ?? 0) / 1024 / 1024).toFixed(2)} MB`,
    },
    ingredient.metadataModel
      ? {
          label: translate('model'),
          value: ingredient.metadataModelLabel || ingredient.metadataModel,
        }
      : null,
    ingredient.metadataStyle
      ? {
          label: translate('style'),
          value: ingredient.metadataStyle,
        }
      : null,
    ingredient.metadataTags && ingredient.metadataTags.length > 0
      ? {
          label: translate('tags'),
          value: (
            <div className="flex flex-wrap gap-2 mt-1">
              {ingredient.metadataTags.map((tag) => {
                const tagKey = typeof tag === 'string' ? tag : tag.id;
                const tagLabel =
                  typeof tag === 'string' ? tag : tag.label || tag.id;
                return (
                  <Badge key={tagKey} variant="secondary">
                    {tagLabel}
                  </Badge>
                );
              })}
            </div>
          ),
        }
      : null,
    ingredient.status
      ? {
          label: translate('status'),
          value: (
            <span className="uppercase">
              {formatEnumLabel(ingredient.status)}
            </span>
          ),
        }
      : null,
    ingredient.ingredientFormat
      ? {
          label: translate('format'),
          value: (
            <span className="uppercase">{ingredient.ingredientFormat}</span>
          ),
        }
      : null,
    ingredient.createdAt
      ? {
          label: translate('createdAt'),
          value: formatShortDate(ingredient.createdAt),
        }
      : null,
    ingredient.updatedAt
      ? {
          label: translate('updatedAt'),
          value: formatShortDate(ingredient.updatedAt),
        }
      : null,
    ingredient.user
      ? {
          label: translate('createdBy'),
          value: user.handle || user.email || 'Unknown',
        }
      : null,
  ].filter(Boolean);

  const handleRefreshMetadata = async () => {
    if (!ingredient?.id) {
      return;
    }

    setIsRefreshing(true);
    try {
      const service = await getIngredientsService();
      await service.refreshMetadata(ingredient.id);

      if (onRefresh) {
        await onRefresh();
      }
    } catch (error) {
      logger.error('Failed to refresh metadata', error);
      notificationsService.error('Failed to refresh metadata');
    } finally {
      setIsRefreshing(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Alert when metadata is zero or unknown */}
      {hasInvalidMetadata && (
        <Alert variant="warning">
          <p>{translate('someMetadataValuesAreMissing')}</p>
        </Alert>
      )}

      {/* Metadata */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {metadataRows.map((row) => (
          <div key={row?.label} className="flex flex-col">
            <span className="font-semibold opacity-50">{row?.label}</span>
            <span className="mt-0.5 text-foreground tabular-nums">
              {row?.value}
            </span>
          </div>
        ))}
      </div>

      <Button
        icon={
          // ui-guard-allow:loading-spinner -- refresh icon rotates while refetching, not a loading placeholder
          <RefreshCw
            className={`size-4 ${isRefreshing ? 'animate-spin' : ''}`}
          />
        }
        tooltip={translate('refreshMetadata')}
        variant={ButtonVariant.SECONDARY}
        size={ButtonSize.SM}
        onClick={handleRefreshMetadata}
        isDisabled={isRefreshing}
        ariaLabel={translate('refreshMetadata')}
      />
    </div>
  );
}
