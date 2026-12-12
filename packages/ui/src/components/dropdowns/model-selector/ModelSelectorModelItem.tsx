'use client';

import { ButtonVariant } from '@genfeedai/contracts';
import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';
import type { ModelSelectorModelItemProps } from '@genfeedai/props/ui/model-selector/model-selector.props';
import ModelSelectorCostBadge from '@ui/dropdowns/model-selector/ModelSelectorCostBadge';
import ModelSelectorModelSpec from '@ui/dropdowns/model-selector/ModelSelectorModelSpec';
import { getModelRowCapabilities } from '@ui/dropdowns/model-selector/model-selector.utils';
import ModelAvatar from '@ui/models/ModelAvatar';
import { Badge } from '@ui/primitives/badge';
import { Button } from '@ui/primitives/button';
import { CommandItem } from '@ui/primitives/command';
import { InlineMessage } from '@ui/primitives/inline-message';
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@ui/primitives/tooltip';
import { Check, Star } from 'lucide-react';
import type { MouseEvent, PointerEvent } from 'react';
import { memo, useCallback, useRef } from 'react';

/**
 * Clean, scannable model row: brand avatar, model label (with inline credit-lock
 * reason when unavailable), compact capability icons, cost tier, favorite star,
 * and selection state. Full specs live in the hover spec card so the row stays
 * readable inside narrow 360–380px popovers.
 */
const ModelSelectorModelItem = memo(function ModelSelectorModelItem({
  option,
  isSelected,
  onToggle,
  onFavoriteToggle,
  selectionMode = 'multi',
  isLocked = false,
  lockReason,
  isCategoryVisible = true,
  isLegacyBadgeVisible = true,
}: ModelSelectorModelItemProps) {
  const { model, brandLabel, costTier, isFavorite } = option;
  const isSingleSelect = selectionMode === 'single';
  const capabilities = getModelRowCapabilities(model);
  const didSelectOnPointerDownRef = useRef(false);

  const handleSelect = useCallback(() => {
    if (isLocked) {
      return;
    }
    if (didSelectOnPointerDownRef.current) {
      didSelectOnPointerDownRef.current = false;
      return;
    }
    onToggle(model.key);
  }, [isLocked, onToggle, model.key]);

  const handleFavoriteClick = useCallback(
    (event: MouseEvent) => {
      event.stopPropagation();
      onFavoriteToggle(model.key);
    },
    [onFavoriteToggle, model.key],
  );

  const handlePointerDown = useCallback(
    (event: PointerEvent) => {
      if (
        !isSingleSelect ||
        isLocked ||
        event.pointerType === 'touch' ||
        event.button !== 0
      ) {
        return;
      }

      // cmdk can swallow the first mouse click inside a Radix popover before
      // its onSelect fires. Commit mouse clicks on pointerdown and suppress the
      // duplicate follow-up onSelect; touch scrolling stays unaffected.
      event.preventDefault();
      didSelectOnPointerDownRef.current = true;
      onToggle(model.key);
      queueMicrotask(() => {
        didSelectOnPointerDownRef.current = false;
      });
    },
    [isLocked, isSingleSelect, model.key, onToggle],
  );

  const handleFavoritePointerDown = useCallback((event: PointerEvent) => {
    event.stopPropagation();
  }, []);

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <CommandItem
          value={`${model.label} ${brandLabel} ${model.description ?? ''}`}
          onSelect={handleSelect}
          onPointerDown={handlePointerDown}
          disabled={isLocked}
          aria-disabled={isLocked || undefined}
          aria-selected={isSelected}
          className={cn(
            'group/model-row flex min-h-9 cursor-pointer items-center gap-2 rounded-md px-2 py-1 text-xs text-foreground transition-colors data-[selected=true]:bg-accent data-[selected=true]:text-accent-foreground',
            isSelected && 'bg-tertiary',
            isLocked && 'cursor-not-allowed opacity-60',
          )}
        >
          {!isSingleSelect ? (
            <span
              aria-hidden
              className={cn(
                'flex size-3.5 shrink-0 items-center justify-center rounded-sm border transition-colors',
                isSelected
                  ? 'border-foreground bg-foreground text-background'
                  : 'border-border bg-transparent',
              )}
            >
              {isSelected ? <Check className="size-2.5 stroke-[3]" /> : null}
            </span>
          ) : null}

          <ModelAvatar
            isCategoryVisible={isCategoryVisible}
            isProviderVisible={false}
            model={model}
            testId="model-row-provider-icon"
          />

          <span className="flex min-w-0 flex-1 flex-col">
            <span className="truncate font-medium">{model.label}</span>
            {isLocked && lockReason ? (
              <InlineMessage
                as="span"
                className="truncate"
                role="none"
                size="xs"
                tone="error"
              >
                {lockReason}
              </InlineMessage>
            ) : null}
          </span>

          {capabilities.map((capability) => {
            const CapabilityIcon = capability.icon;

            return (
              <span
                key={capability.id}
                role="img"
                aria-label={capability.label}
                className="shrink-0 text-muted-foreground"
              >
                <CapabilityIcon className="size-3.5" aria-hidden />
              </span>
            );
          })}

          <ModelSelectorCostBadge costTier={costTier} />

          {isLocked ? (
            <Badge className="shrink-0" variant="destructive">
              Credits
            </Badge>
          ) : null}

          {option.isDeprecated && isLegacyBadgeVisible ? (
            <Badge className="shrink-0" variant="warning">
              Legacy
            </Badge>
          ) : null}

          <Button
            ariaLabel={`${isFavorite ? 'Remove' : 'Add'} ${model.label} ${isFavorite ? 'from' : 'to'} favorites`}
            variant={ButtonVariant.UNSTYLED}
            withWrapper={false}
            onClick={handleFavoriteClick}
            onPointerDown={handleFavoritePointerDown}
            className={cn(
              '-my-1 flex size-8 shrink-0 items-center justify-center rounded-sm transition-colors hover:bg-hover lg:my-0 lg:size-6',
              isFavorite
                ? 'text-foreground'
                : 'text-muted-foreground/40 hover:text-foreground',
            )}
          >
            <Star
              aria-hidden
              className={cn('size-3.5', isFavorite && 'fill-current')}
            />
          </Button>

          {isSingleSelect && isSelected ? (
            <Check className="size-3.5 shrink-0 text-primary" aria-hidden />
          ) : null}
        </CommandItem>
      </TooltipTrigger>

      <TooltipContent
        side="right"
        align="start"
        sideOffset={12}
        collisionPadding={12}
        className="max-w-none p-2.5 font-normal"
      >
        <ModelSelectorModelSpec
          option={option}
          lockReason={isLocked ? undefined : lockReason}
        />
      </TooltipContent>
    </Tooltip>
  );
});

export default ModelSelectorModelItem;
