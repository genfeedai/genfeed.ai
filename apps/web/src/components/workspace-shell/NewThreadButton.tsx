import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import { Button } from '@ui/primitives/button';
import { SquarePen } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import type { NewThreadButtonProps } from '@/components/workspace-shell/props/agent-threads-panel.props';

/**
 * New thread, at the end of a Threads header. A link where it opens a page, so
 * it also opens in a new tab; a button where it starts a thread in place.
 */
export default function NewThreadButton({
  href,
  isActive = false,
  onOpen,
}: NewThreadButtonProps) {
  const label = useTranslations('common.agentOutput')('newThread');
  const icon = <SquarePen aria-hidden="true" className="size-4" />;

  return (
    <Button
      ariaLabel={label}
      asChild={href !== undefined}
      data-testid="agent-threads-panel-new-thread"
      icon={icon}
      onClick={onOpen}
      size={ButtonSize.ICON}
      tooltip={label}
      variant={isActive ? ButtonVariant.SECONDARY : ButtonVariant.GHOST}
      withWrapper={false}
    >
      {href === undefined ? undefined : (
        <Link aria-current={isActive ? 'page' : undefined} href={href}>
          {icon}
        </Link>
      )}
    </Button>
  );
}
