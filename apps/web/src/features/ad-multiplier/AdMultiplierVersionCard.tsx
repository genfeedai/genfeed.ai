'use client';

import { ButtonVariant } from '@genfeedai/contracts';
import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';
import { Button } from '@ui/primitives/button';
import { useTranslations } from 'next-intl';
import IngredientThumbnail from '@/components/ingredients/ingredient-thumbnail/IngredientThumbnail';
import type { AdMultiplierVersionCardProps } from '@/features/ad-multiplier/props/ad-multiplier.props';

/** One version in the list: what it is, where it stands and what it cost. */
export default function AdMultiplierVersionCard({
  asset,
  isSelected,
  onSelect,
  title,
  version,
}: AdMultiplierVersionCardProps) {
  const translate = useTranslations('pages.adMultiplier');
  const { billing, billingMode, credits, isKept, state } = version;
  const status = translate(isKept ? 'states.kept' : `states.${state}`);
  const cost =
    billing === 'settled'
      ? billingMode === 'byok'
        ? translate('billedByYou')
        : translate('credits', { credits })
      : billing === 'reserved' && credits > 0
        ? translate('held', { credits })
        : state === 'failed'
          ? translate('notCharged')
          : null;
  return (
    <Button
      aria-pressed={isSelected}
      className={cn(
        'flex min-w-0 items-center gap-3 rounded-lg border p-2 text-left transition-colors',
        isSelected ? 'border-primary bg-primary/10' : 'border-border',
      )}
      onClick={onSelect}
      variant={ButtonVariant.UNSTYLED}
      withWrapper={false}
    >
      <span className="relative h-14 w-8 shrink-0 overflow-hidden rounded-sm bg-foreground/5">
        {asset && state === 'ready' ? (
          <IngredientThumbnail
            alt=""
            className="object-cover"
            ingredient={asset}
            sizes="32px"
          />
        ) : null}
      </span>
      <span className="flex min-w-0 flex-col">
        <span className="truncate text-sm font-medium">{title}</span>
        <span
          className={cn(
            'truncate text-xs',
            state === 'failed'
              ? 'text-destructive'
              : isKept
                ? 'text-success'
                : 'text-muted-foreground',
          )}
        >
          {status}
        </span>
        {cost ? (
          <span className="truncate text-xs text-muted-foreground tabular-nums">
            {cost}
          </span>
        ) : null}
      </span>
    </Button>
  );
}
