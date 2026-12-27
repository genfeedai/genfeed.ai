import { ButtonSize, ButtonVariant, ComponentSize } from '@genfeedai/contracts';
import type { DesktopCliAgentStartupPhase } from '@genfeedai/contracts/desktop';
import { Button } from '@ui/primitives/button';
import { InlineMessage } from '@ui/primitives/inline-message';
import Spinner from '@ui/primitives/spinner';
import { CornerUpLeft } from 'lucide-react';
import { useTranslations } from 'next-intl';
import type { ReactElement } from 'react';

const PHASE_KEYS = {
  configuring: 'phaseConfiguring',
  connecting: 'phaseConnecting',
  launching: 'phaseLaunching',
} as const;

interface AgentDesktopThreadStatusProps {
  onOpenParent: (threadId: string) => void;
  parentThreadId: string | null;
  startupPhase: Exclude<DesktopCliAgentStartupPhase, 'ready'> | null;
}

/** Above the composer: the CLI that is starting, and what a fork came from. */
export function AgentDesktopThreadStatus({
  onOpenParent,
  parentThreadId,
  startupPhase,
}: AgentDesktopThreadStatusProps): ReactElement {
  const translate = useTranslations('agent.studioThread');
  const phase = startupPhase ? translate(PHASE_KEYS[startupPhase]) : null;

  return (
    <div className="flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
      {phase ? (
        <InlineMessage
          as="span"
          className="flex items-center gap-2"
          data-testid="desktop-startup-phase"
          size="xs"
          tone="muted"
        >
          <Spinner ariaLabel={phase} size={ComponentSize.XS} />
          {phase}
        </InlineMessage>
      ) : null}
      {parentThreadId ? (
        <Button
          icon={<CornerUpLeft aria-hidden="true" className="size-3.5" />}
          onClick={() => onOpenParent(parentThreadId)}
          size={ButtonSize.SM}
          textTransform="none"
          variant={ButtonVariant.GHOST}
          withWrapper={false}
        >
          {translate('openParent')}
        </Button>
      ) : null}
    </div>
  );
}
