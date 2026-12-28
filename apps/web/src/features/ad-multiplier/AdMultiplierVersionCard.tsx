'use client';

import { InlineMessage } from '@ui/primitives/inline-message';
import { OptionTile } from '@ui/primitives/option-tile';
import { useTranslations } from 'next-intl';
import IngredientThumbnail from '@/components/ingredients/ingredient-thumbnail/IngredientThumbnail';
import type { AdMultiplierVersionCardProps } from '@/features/ad-multiplier/props/ad-multiplier.props';

/** One version in the list: what it is, where it stands and what it cost. */
export default function AdMultiplierVersionCard({
  asset,
  title,
  value,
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
    <OptionTile
      icon={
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
      }
      size="sm"
      value={value}
    >
      <span className="flex min-w-0 flex-col">
        <span className="truncate text-sm font-medium">{title}</span>
        <InlineMessage
          as="span"
          className="truncate"
          role="none"
          size="xs"
          tone={state === 'failed' ? 'error' : isKept ? 'success' : 'muted'}
        >
          {status}
        </InlineMessage>
        {cost ? (
          <span className="truncate text-xs text-muted-foreground tabular-nums">
            {cost}
          </span>
        ) : null}
      </span>
    </OptionTile>
  );
}
