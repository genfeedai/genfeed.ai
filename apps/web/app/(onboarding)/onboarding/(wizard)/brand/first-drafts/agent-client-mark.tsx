import { cn } from '@helpers/formatting/cn/cn.util';
import ConnectClientMarks from '@ui/feedback/connect-client-marks/ConnectClientMarks';
import { Bot, SquareTerminal } from 'lucide-react';
import type { FirstDraftsAgentClientMarkProps } from '@/features/onboarding/props/first-drafts.props';

/**
 * An agent's coloured mark in a bordered square, the way the Connectors agent
 * list shows it. Clients without a mark get a generic icon.
 */
export default function AgentClientMark({
  client,
  isLarge = false,
}: FirstDraftsAgentClientMarkProps) {
  if (client.marks.length > 0)
    return (
      <ConnectClientMarks
        className={cn(
          'w-fit shrink-0 [&>span]:border [&>span]:border-border',
          isLarge
            ? '[&>span]:size-12 [&>span]:rounded-lg [&_img]:size-8'
            : '[&>span]:size-9 [&>span]:rounded-md [&_img]:size-6',
        )}
        marks={client.marks}
      />
    );
  const Fallback = client.id === 'agent-prompt' ? SquareTerminal : Bot;
  return (
    <span
      aria-hidden="true"
      className={cn(
        'inline-grid shrink-0 place-items-center border border-border bg-background',
        isLarge ? 'size-12 rounded-lg' : 'size-9 rounded-md',
      )}
    >
      <Fallback className={isLarge ? 'size-6' : 'size-5'} />
    </span>
  );
}
