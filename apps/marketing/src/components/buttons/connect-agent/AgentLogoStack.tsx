import { getAgentClient } from '@data/agent-clients.data';
import { cn } from '@genfeedai/helpers';
import type { AgentLogoStackProps } from '@props/website/connect-agent-button.props';
import AgentClientLogo from '@web-components/content/AgentClientLogo';

/*
  The agents a visitor is most likely to have open, shown inside the Connect
  button so it reads as "any of these plugs in", not one vendor's integration.
  Decorative: the button label already says what it does.
*/
const STACK_SLUGS = ['claude', 'chatgpt', 'gemini', 'cursor'] as const;

export default function AgentLogoStack({ className }: AgentLogoStackProps) {
  return (
    <span
      aria-hidden="true"
      className={cn('flex items-center -space-x-2', className)}
      data-testid="agent-logo-stack"
    >
      {STACK_SLUGS.map((slug) => (
        <span
          key={slug}
          className="flex size-6 items-center justify-center rounded-full bg-black p-1 ring-1 ring-white/40" /* design-system-allow-content-color -- the agents' logos are made for a dark chip */
        >
          <AgentClientLogo
            className={cn(
              'size-full',
              slug === 'chatgpt' && 'brightness-0 invert',
            )}
            client={getAgentClient(slug)}
          />
        </span>
      ))}
    </span>
  );
}
