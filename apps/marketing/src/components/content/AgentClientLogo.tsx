import { cn } from '@genfeedai/helpers';
import type { AgentClientLogoProps } from '@props/agent-client.props';
import AgentLogoMark from '@web-components/content/AgentLogoMark';

export default function AgentClientLogo({
  client,
  className,
}: AgentClientLogoProps) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        'flex size-8 shrink-0 items-center justify-center',
        className,
      )}
    >
      <AgentLogoMark className="size-full" logo={client.logo} />
    </span>
  );
}
