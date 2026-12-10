import { getAgentClient } from '@data/agent-clients.data';
import { cn } from '@genfeedai/helpers';
import type { AgentLogoStackProps } from '@props/website/connect-agent-button.props';
import AgentClientLogo from '@web-components/content/AgentClientLogo';

/*
  The agents a visitor is most likely to have open, shown inside the Connect
  button so it reads as "any of these plugs in", not one vendor's integration.
  One colour, the button's own, so the marks sit quietly beside the label.
  Decorative: the button label already says what it does.
*/
const STACK_SLUGS = ['claude', 'chatgpt', 'gemini'] as const;

export default function AgentLogoStack({ className }: AgentLogoStackProps) {
  return (
    <span
      aria-hidden="true"
      className={cn('flex items-center gap-1.5', className)}
      data-testid="agent-logo-stack"
    >
      {STACK_SLUGS.map((slug) => (
        <AgentClientLogo
          key={slug}
          className="size-3.5 brightness-0"
          client={getAgentClient(slug)}
        />
      ))}
    </span>
  );
}
