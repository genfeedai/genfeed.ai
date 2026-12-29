import { ButtonVariant } from '@genfeedai/contracts';
import { Button } from '@ui/primitives/button';
import { optionTileVariants } from '@ui/primitives/option-tile.variants';
import { ChevronRight } from 'lucide-react';
import type { OnboardingStartOptionProps } from '@/features/onboarding/props/first-drafts.props';

/** An answer that moves on with one tap. It looks like an `OptionTile`, but holds no selection. */
export default function OnboardingStartOption({
  description,
  icon,
  isDisabled,
  onClick,
  testId,
  title,
}: OnboardingStartOptionProps) {
  return (
    <Button
      className={optionTileVariants({ rowAlign: 'center' })}
      data-testid={testId}
      isDisabled={isDisabled}
      onClick={onClick}
      textTransform="none"
      variant={ButtonVariant.UNSTYLED}
      withWrapper={false}
    >
      {icon}
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="text-sm font-medium text-foreground">{title}</span>
        <span className="text-xs text-muted-foreground">{description}</span>
      </span>
      <ChevronRight
        aria-hidden="true"
        className="size-4 shrink-0 text-muted-foreground"
      />
    </Button>
  );
}
