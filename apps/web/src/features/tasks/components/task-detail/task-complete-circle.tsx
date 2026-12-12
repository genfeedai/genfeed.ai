import { ButtonVariant } from '@genfeedai/contracts';
import type { TaskPriority } from '@genfeedai/contracts/interfaces';
import { cn } from '@helpers/formatting/cn/cn.util';
import { Button } from '@ui/primitives/button';
import { Check } from 'lucide-react';

const PRIORITY_RING: Record<TaskPriority, string> = {
  critical: 'text-destructive',
  high: 'text-warning',
  low: 'text-muted-foreground',
  medium: 'text-info',
};

interface TaskCompleteCircleProps {
  ariaLabel: string;
  isChecked: boolean;
  onToggle: () => void;
  priority: TaskPriority;
  size?: 'md' | 'sm';
}

/** The circle in front of a task: tap it to complete the task, tap again to reopen it. */
export default function TaskCompleteCircle({
  ariaLabel,
  isChecked,
  onToggle,
  priority,
  size = 'md',
}: TaskCompleteCircleProps) {
  return (
    // ui-guard-allow:colorless-border -- the ring is drawn in currentColor, which PRIORITY_RING sets per priority
    <Button // ui-guard-allow:unstyled-look -- the priority-coloured completion circle is a bespoke control no variant covers
      aria-checked={isChecked}
      ariaLabel={ariaLabel}
      className={cn(
        'mt-0.5 flex shrink-0 items-center justify-center rounded-full border-2 transition-colors focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring',
        size === 'md' ? 'size-5' : 'size-[18px]',
        PRIORITY_RING[priority],
        isChecked ? 'bg-current' : 'bg-transparent hover:bg-current/10',
      )}
      onClick={onToggle}
      role="checkbox"
      textTransform="none"
      variant={ButtonVariant.UNSTYLED}
      withWrapper={false}
    >
      {isChecked ? (
        <Check aria-hidden="true" className="size-3.5 text-background" />
      ) : null}
    </Button>
  );
}
