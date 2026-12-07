import { ButtonSize, ButtonVariant, ComponentSize } from '@genfeedai/contracts';
import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';
import type { QuickActionButtonProps } from '@genfeedai/props/content/quick-actions.props';
import { Button } from '@ui/primitives/button';
import { QUICK_ACTION_BUTTON_SIZE_MAP } from '@ui/quick-actions/quick-actions.constants';

const VARIANT_MAP: Record<string, ButtonVariant> = {
  error: ButtonVariant.DESTRUCTIVE,
  primary: ButtonVariant.DEFAULT,
};

export default function QuickActionButton({
  action,
  size = ComponentSize.SM,
  showLabel = false,
  onClick,
  className,
}: QuickActionButtonProps) {
  const buttonVariant =
    VARIANT_MAP[action.variant ?? ''] ?? ButtonVariant.GHOST;
  const labelText = typeof action.label === 'string' ? action.label : undefined;
  const tooltipText = action.tooltip || labelText;
  const isIconOnly = !showLabel && Boolean(action.icon);
  const buttonSize =
    isIconOnly && size === ComponentSize.SM
      ? ButtonSize.ICON
      : QUICK_ACTION_BUTTON_SIZE_MAP[size];

  return (
    <Button
      ariaLabel={isIconOnly ? tooltipText : undefined}
      data-testid={`quick-action-${action.id}`}
      icon={action.icon}
      tooltip={tooltipText}
      tooltipPosition={action.tooltipPosition || 'top'}
      variant={buttonVariant}
      size={buttonSize}
      className={cn(
        // Default Button radius (md) — never force a pill on product chrome.
        'transition-[background-color,color,border-color] duration-300 motion-reduce:transition-none',
        isIconOnly && 'justify-center',
        className,
      )}
      isDisabled={action.isDisabled}
      isLoading={action.isLoading}
      withWrapper={true}
      onClick={() => onClick(action)}
      label={showLabel || !action.icon ? action.label : undefined}
    />
  );
}
