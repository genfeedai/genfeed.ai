'use client';

import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';
import type { ModelSelectorTriggerProps } from '@genfeedai/props/ui/model-selector/model-selector.props';
import {
  SHELL_CONTROL_HEIGHT_CLASS,
  SHELL_ICON_CLASS,
} from '@ui/constants/shell-chrome.constant';
import ModelSelectorCostBadge from '@ui/dropdowns/model-selector/ModelSelectorCostBadge';
import { formatModelCostLabel } from '@ui/dropdowns/model-selector/model-selector.utils';
import ModelAvatar from '@ui/models/ModelAvatar';
import { Button } from '@ui/primitives/button';
import { buttonVariants } from '@ui/primitives/button.variants';
import { ChevronsUpDown, Cpu, Sparkles } from 'lucide-react';
import { type ButtonHTMLAttributes, memo, type Ref } from 'react';

const ModelSelectorTrigger = memo(function ModelSelectorTrigger({
  ref,
  selectedModels,
  isAutoSelected = false,
  isOpen,
  shouldFlash,
  className,
  autoLabel,
  title: explicitTitle,
  ...buttonProps
}: ModelSelectorTriggerProps &
  ButtonHTMLAttributes<HTMLButtonElement> & { ref?: Ref<HTMLButtonElement> }) {
  const singleModel =
    !isAutoSelected && selectedModels.length === 1
      ? selectedModels[0]
      : undefined;
  const isEmpty = !isAutoSelected && selectedModels.length === 0;
  const costLabel = singleModel ? formatModelCostLabel(singleModel) : undefined;

  const label = isAutoSelected
    ? (autoLabel ?? 'Auto')
    : singleModel
      ? singleModel.label
      : selectedModels.length > 1
        ? `${selectedModels.length} models`
        : 'Select models…';

  const resolvedTitle =
    explicitTitle ??
    (singleModel && costLabel
      ? `${singleModel.label} · ${costLabel}`
      : !isAutoSelected && selectedModels.length > 1
        ? selectedModels.map((model) => model.label).join(', ')
        : undefined);

  return (
    <Button
      ref={ref}
      variant={ButtonVariant.UNSTYLED}
      withWrapper={false}
      data-state={isOpen ? 'open' : 'closed'}
      title={resolvedTitle}
      className={cn(
        buttonVariants({
          size: ButtonSize.SM,
          variant: ButtonVariant.GHOST,
        }),
        SHELL_CONTROL_HEIGHT_CLASS,
        'min-w-0 max-w-full flex-nowrap gap-1.5 overflow-hidden px-2.5 font-medium',
        isEmpty ? 'text-foreground/70' : 'text-foreground',
        isOpen && 'bg-hover text-foreground',
        isEmpty && shouldFlash && 'border-border-strong bg-hover',
        className,
      )}
      textTransform="none"
      {...buttonProps}
    >
      {isAutoSelected ? (
        <Sparkles
          className={cn(SHELL_ICON_CLASS, 'text-primary')}
          aria-hidden
        />
      ) : singleModel ? (
        <ModelAvatar
          isProviderVisible={false}
          model={singleModel}
          testId="model-trigger-provider-icon"
        />
      ) : (
        <Cpu className={SHELL_ICON_CLASS} aria-hidden />
      )}
      <span className="min-w-0 flex-1 truncate text-xs font-medium">
        {label}
      </span>
      {singleModel ? (
        <ModelSelectorCostBadge
          costLabel={costLabel}
          costTier={singleModel.costTier}
        />
      ) : null}
      <ChevronsUpDown
        aria-hidden
        className={cn(SHELL_ICON_CLASS, 'shrink-0 text-muted-foreground')}
      />
    </Button>
  );
});

export default ModelSelectorTrigger;
