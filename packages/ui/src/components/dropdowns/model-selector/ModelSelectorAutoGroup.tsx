'use client';

import type { RouterPriority } from '@genfeedai/contracts';
import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';
import type { ModelSelectorAutoGroupProps } from '@genfeedai/props/ui/model-selector/model-selector.props';
import { AUTO_PRIORITY_LABELS } from '@ui/dropdowns/model-selector/model-selector.constants';
import { CommandGroup, CommandItem } from '@ui/primitives/command';
import { Check, Sparkles } from 'lucide-react';
import { memo, type PointerEvent, useCallback, useRef } from 'react';

const ModelSelectorAutoGroup = memo(function ModelSelectorAutoGroup({
  priorities,
  isAutoSelected,
  activePriority,
  onSelect,
  isDisabled = false,
}: ModelSelectorAutoGroupProps) {
  const pointerSelectedPriorityRef = useRef<RouterPriority | null>(null);

  const handleSelect = useCallback(
    (priority: RouterPriority) => {
      if (isDisabled) {
        return;
      }
      if (pointerSelectedPriorityRef.current === priority) {
        pointerSelectedPriorityRef.current = null;
        return;
      }
      onSelect(priority);
    },
    [isDisabled, onSelect],
  );

  const handlePointerDown = useCallback(
    (priority: RouterPriority) => (event: PointerEvent) => {
      if (isDisabled || event.pointerType === 'touch' || event.button !== 0) {
        return;
      }

      // cmdk can swallow the first mouse click inside a Radix popover before
      // onSelect fires. Commit mouse presses immediately and suppress the
      // follow-up onSelect from the same gesture; touch scrolls stay untouched.
      event.preventDefault();
      pointerSelectedPriorityRef.current = priority;
      onSelect(priority);
      queueMicrotask(() => {
        if (pointerSelectedPriorityRef.current === priority) {
          pointerSelectedPriorityRef.current = null;
        }
      });
    },
    [isDisabled, onSelect],
  );

  if (priorities.length === 0) {
    return null;
  }

  return (
    <CommandGroup heading="Auto" className="p-0.5">
      {priorities.map((priorityOption) => {
        const isRowSelected =
          isAutoSelected && priorityOption === activePriority;

        return (
          <CommandItem
            key={priorityOption}
            value={`auto ${AUTO_PRIORITY_LABELS[priorityOption]}`}
            disabled={isDisabled}
            aria-disabled={isDisabled || undefined}
            aria-selected={isRowSelected}
            onSelect={() => handleSelect(priorityOption)}
            onPointerDown={handlePointerDown(priorityOption)}
            className={cn(
              'flex min-h-9 cursor-pointer items-center gap-2 rounded-md px-2 py-1 text-xs text-foreground transition-colors data-[selected=true]:bg-accent data-[selected=true]:text-accent-foreground',
              isRowSelected && 'bg-tertiary',
            )}
          >
            <span className="flex size-6 shrink-0 items-center justify-center rounded-md border border-border bg-primary/10 text-primary">
              <Sparkles className="size-3.5" aria-hidden />
            </span>
            <span className="min-w-0 flex-1 truncate font-medium">
              {AUTO_PRIORITY_LABELS[priorityOption]}
            </span>
            {isRowSelected ? (
              <Check className="size-3.5 shrink-0 text-primary" aria-hidden />
            ) : null}
          </CommandItem>
        );
      })}
    </CommandGroup>
  );
});

export default ModelSelectorAutoGroup;
